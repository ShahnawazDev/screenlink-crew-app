// The whole harness against an in-memory room: a correct room passes every check, and each
// kind of protocol bug, injected into the traffic, fails the check that exists to catch it.
import { describe, expect, it } from 'vitest'
import { DialError } from '../harness/broker.mjs'
import { DEFAULT_BOUNDS } from '../harness/options.mjs'
import { createRun } from '../harness/run.mjs'
import { createFakeNetwork } from './support/fake-net.mjs'
import { FakeRoom } from './support/fake-room.mjs'
import { FAST, testOptions } from './support/fixtures.mjs'

/** The show the fake room puts on: a slide, a poll, Q&A, and a final slide. */
function script(room) {
  const timers = [
    setTimeout(() => room.follow('Welcome'), 150),
    setTimeout(() => room.openPoll('poll-1'), 500),
    setTimeout(() => {
      room.lockBallot('poll-1')
      room.openQa('qa-1')
    }, 2_200),
    setTimeout(() => room.follow('Final'), 3_400),
  ]
  return () => timers.forEach(clearTimeout)
}

async function runAgainst({ room = new FakeRoom(), net = createFakeNetwork(room), options = testOptions() } = {}) {
  const stop = script(room)
  const run = createRun(options, { dialerFor: net.dialerFor, timing: FAST, source: 'test' })
  try {
    return await run.start()
  } finally {
    stop()
    room.close()
  }
}

const check = (report, id) => report.checks.find((c) => c.id === id)

const rewrite = (raw, fn) => {
  const m = JSON.parse(raw)
  const out = fn(m)
  return out === null ? null : JSON.stringify(out)
}

describe.concurrent('a room that keeps the protocol', () => {
  it('passes every check', async () => {
    const report = await runAgainst()
    const failing = report.checks.filter((c) => c.status !== 'pass').map((c) => `${c.id}: ${c.status} ${c.summary}`)
    expect(failing).toEqual([])
    expect(report.verdict).toBe('pass')
    expect(report.metrics.counters.voteBursts).toBeGreaterThan(0)
    expect(report.metrics.counters.drops).toBeGreaterThan(0)
  })

  it('refuses phones past capacity with ROOM_FULL and carries on', async () => {
    const report = await runAgainst({ room: new FakeRoom({ maxSeats: 3 }), options: testOptions({ phones: 5 }) })
    expect(report.metrics.seats).toMatchObject({ seated: 3, full: 2 })
    expect(report.verdict).toBe('pass')
  })
})

describe.concurrent('a room with a protocol bug fails the check that guards it', () => {
  it('counting duplicate votes fails "exactly-once-votes"', async () => {
    const room = new FakeRoom()
    const net = createFakeNetwork(room, {
      tamperOut: (raw) => rewrite(raw, (m) => (m.type === 'NOTICE' && m.code === 'DUPLICATE_VOTE' ? null : m)),
    })
    const report = await runAgainst({ room, net })
    expect(check(report, 'exactly-once-votes').status).toBe('fail')
    expect(report.verdict).toBe('fail')
  })

  it('handing out a new seat on rejoin fails "seat-continuity"', async () => {
    const room = new FakeRoom()
    const net = createFakeNetwork(room, {
      tamperOut: (raw) => rewrite(raw, (m) => (m.type === 'NOTICE' && m.code === 'WELCOME_BACK' ? { ...m, code: 'WELCOME' } : m)),
    })
    const report = await runAgainst({ room, net })
    expect(check(report, 'seat-continuity').status).toBe('fail')
  })

  it('sending older revisions fails "revision-order"', async () => {
    const room = new FakeRoom()
    let n = 0
    const net = createFakeNetwork(room, {
      tamperOut: (raw) =>
        rewrite(raw, (m) => {
          if (m.type !== 'MANIFEST' || m.manifest.revision < 3 || ++n % 4 !== 0) return m
          return { ...m, manifest: { ...m.manifest, revision: m.manifest.revision - 2 } }
        }),
    })
    const report = await runAgainst({ room, net })
    expect(check(report, 'revision-order').status).toBe('fail')
  })

  it('never ghosting a silent phone fails "stall-detection"', async () => {
    // Without WELCOME_BACK the phone cannot tell it was ghosted, which is what a room that never
    // ghosts looks like from the outside.
    const room = new FakeRoom()
    const net = createFakeNetwork(room, {
      tamperOut: (raw) => rewrite(raw, (m) => (m.type === 'NOTICE' && m.code === 'WELCOME_BACK' ? null : m)),
    })
    const report = await runAgainst({ room, net })
    expect(check(report, 'stall-detection').status).toBe('fail')
  })

  it('a takeover without SEAT_MOVED fails "seat-takeover"', async () => {
    const room = new FakeRoom()
    const net = createFakeNetwork(room, {
      tamperOut: (raw) => rewrite(raw, (m) => (m.type === 'NOTICE' && m.code === 'SEAT_MOVED' ? null : m)),
    })
    const report = await runAgainst({ room, net })
    expect(check(report, 'seat-takeover').status).toBe('fail')
  })

  it('a malformed packet fails "schema"', async () => {
    const room = new FakeRoom()
    let n = 0
    const net = createFakeNetwork(room, {
      tamperOut: (raw) => rewrite(raw, (m) => (m.type === 'PONG' && ++n % 25 === 0 ? { ...m, debug: true } : m)),
    })
    const report = await runAgainst({ room, net })
    expect(check(report, 'schema').status).toBe('fail')
    expect(check(report, 'schema').evidence[0].text).toContain('INVALID_PAYLOAD')
  })

  it('slow answers fail "heartbeat-latency"', async () => {
    const room = new FakeRoom()
    const net = createFakeNetwork(room, { extraHostLatencyMs: 120 })
    const report = await runAgainst({ room, net, options: testOptions({ bounds: { ...DEFAULT_BOUNDS, rttP95Ms: 60 } }) })
    expect(check(report, 'heartbeat-latency').status).toBe('fail')
    expect(check(report, 'heartbeat-latency').summary).toContain('p95')
  })

  it('a lost controller update fails "convergence"', async () => {
    const room = new FakeRoom()
    const missed = new Set()
    const net = createFakeNetwork(room, {
      // The first delivery of the final slide to each connection goes missing; a re-send gets through.
      tamperOut: (raw, link) =>
        rewrite(raw, (m) => {
          if (m.type !== 'MANIFEST' || m.manifest.title !== 'Final' || missed.has(link.id)) return m
          missed.add(link.id)
          return null
        }),
    })
    const report = await runAgainst({ room, net })
    expect(check(report, 'convergence').status).toBe('fail')
  })

  it('ghosting a live phone fails "no-phantom-ghosts"', async () => {
    const room = new FakeRoom()
    let n = 0
    const net = createFakeNetwork(room, {
      tamperOut: (raw) => {
        const m = JSON.parse(raw)
        if (m.type !== 'PONG' || ++n % 40 !== 0) return raw
        const welcomeBack = { v: 1, ts: m.ts, type: 'NOTICE', code: 'WELCOME_BACK', tone: 'success', text: 'Welcome back.' }
        return [JSON.stringify(welcomeBack), raw]
      },
    })
    const report = await runAgainst({ room, net })
    expect(check(report, 'no-phantom-ghosts').status).toBe('fail')
  })
})

describe.concurrent('runs that cannot happen', () => {
  it('says plainly when no host is online', async () => {
    const offline = () => ({
      dial: async () => {
        throw new DialError('HOST_OFFLINE', 'no ScreenLink host is online for room ABCDE in fake-room')
      },
      close() {},
    })
    const run = createRun(testOptions(), { dialerFor: offline, timing: FAST, source: 'test' })
    const report = await run.start()
    expect(report.verdict).toBe('error')
    expect(report.error).toContain('No ScreenLink host is online')
  })

  it('stops early on request and lets the phones leave', async () => {
    const room = new FakeRoom()
    const net = createFakeNetwork(room)
    const stop = script(room)
    const run = createRun(testOptions({ durationSec: 30 }), { dialerFor: net.dialerFor, timing: FAST, source: 'test' })
    const done = run.start()
    await new Promise((r) => setTimeout(r, 800))
    run.stop()
    const report = await done
    stop()
    // DISCONNECT user frees the seats at once.
    await new Promise((r) => setTimeout(r, 50))
    expect(report.verdict).toBe('stopped')
    expect(room.seats.size).toBe(0)
    room.close()
  })
})
