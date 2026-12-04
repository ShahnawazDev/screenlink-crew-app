// The harness against the real ScreenLink room (RoomHost and its reducer), loaded from a
// checkout of the ScreenLink repository next to this one, or from SCREENLINK_CORE. Skipped when
// neither is there, so this repository's own tests never depend on the other one.
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createRun } from '../harness/run.mjs'
import { createFakeNetwork } from './support/fake-net.mjs'
import { FAST, testOptions } from './support/fixtures.mjs'

const CORE = process.env.SCREENLINK_CORE ?? fileURLToPath(new URL('../../screenlink/packages/screenlink-core/src/index.ts', import.meta.url))
const available = existsSync(CORE)

/** A HostTransport (screenlink-core/src/transport/types.ts) over the in-memory network. */
function bridge() {
  const onMessage = new Set()
  const onClose = new Set()
  const sends = new Map()
  const transport = {
    id: 'harness-test',
    status: 'open',
    error: null,
    onMessage: (h) => (onMessage.add(h), () => onMessage.delete(h)),
    onPeerClose: (h) => (onClose.add(h), () => onClose.delete(h)),
    onStatus: () => () => {},
    send: (peerId, raw) => sends.get(peerId)?.(raw),
    close: () => {},
  }
  const room = {
    attach(peerId, send) {
      sends.set(peerId, send)
      return {
        receive: (raw) => onMessage.forEach((h) => h(peerId, raw)),
        close: () => {
          sends.delete(peerId)
          onClose.forEach((h) => h(peerId))
        },
      }
    },
  }
  return { transport, room }
}

const follow = (title) => ({ mode: 'follow', manifestId: 'follow', revision: 0, slideIndex: 0, slideCount: 3, title })
const poll = {
  mode: 'poll',
  manifestId: 'poll-1',
  revision: 0,
  pollId: 'poll-1',
  question: 'Best ghost?',
  options: [
    { id: 'o1', label: 'Boo' },
    { id: 'o2', label: 'Wisp' },
  ],
  locked: false,
}
const qa = { mode: 'qa', manifestId: 'qa-1', revision: 0, sessionId: 'qa-1', prompt: 'Ask anything', canSubmit: true, questions: [] }

describe.skipIf(!available)('against the real ScreenLink RoomHost', () => {
  it('passes every check', async () => {
    const { RoomHost } = await import(pathToFileURL(CORE).href)
    const { transport, room } = bridge()
    const host = new RoomHost({
      config: { maxSeats: 50, defaultRole: 'audience', heartbeatTimeoutMs: FAST.hostHeartbeatTimeoutMs, graceMs: FAST.graceMs },
      transports: [transport],
      tickMs: 20,
    })
    const timers = [
      setTimeout(() => host.morph('audience', follow('Welcome')), 150),
      setTimeout(() => host.morph('audience', poll), 500),
      setTimeout(() => {
        host.lockBallot('poll-1', true)
        host.morph('audience', qa)
      }, 2_200),
      setTimeout(() => host.morph('audience', follow('Final')), 3_400),
    ]
    const net = createFakeNetwork(room)
    const run = createRun(testOptions({ app: 'real-room', appLabel: 'ScreenLink RoomHost' }), {
      dialerFor: net.dialerFor,
      timing: FAST,
      source: 'test',
    })
    try {
      const report = await run.start()
      const failing = report.checks.filter((c) => c.status !== 'pass').map((c) => `${c.id}: ${c.status} ${c.summary}`)
      expect(failing).toEqual([])
      expect(report.verdict).toBe('pass')
      // The phones left with DISCONNECT user, so the real room freed every seat.
      expect(host.state.seats).toHaveLength(0)
    } finally {
      timers.forEach(clearTimeout)
      host.close()
    }
  })
})
