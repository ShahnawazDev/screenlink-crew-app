// One chaos run: connect the phones, run the chaos plan, settle, probe, report.
// The same engine serves the dashboard backend and the CLI; only the dialer and the sink differ.
import { attachAutopilot, attachPresenterDriver } from './autopilot.mjs'
import { evaluateChecks, verdictOf } from './checks.mjs'
import { publicOptions } from './options.mjs'
import { SimPhone } from './phone.mjs'
import { planChaos, planCounts } from './plan.mjs'
import { hostPeerId } from './protocol.mjs'
import { createRng, shortId } from './random.mjs'
import { Recorder } from './recorder.mjs'
import { summarize } from './stats.mjs'
import { DEFAULT_TIMING } from './timing.mjs'

export const REPORT_VERSION = 1

export function makeRunId(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
  return `run-${stamp}-${shortId(4)}`
}

const realClock = { now: () => performance.now() }

class Aborted extends Error {
  constructor() {
    super('stopped')
    this.name = 'Aborted'
  }
}

function explainNoSeat(all, options) {
  const errors = all.map((p) => p.lastDialError).filter(Boolean)
  const where = `room ${options.room} in ${options.appLabel}`
  if (errors.some((e) => e.code === 'HOST_OFFLINE')) {
    return `No ScreenLink host is online for ${where}. Open the app's host screen, check the room code, and check the app.`
  }
  const broker = errors.find((e) => e.code === 'BROKER_UNREACHABLE' || e.code === 'BROKER_REFUSED')
  if (broker) return `Could not use the pairing server ${options.broker.host}: ${broker.message}.`
  if (all.length > 0 && all.every((p) => p.status === 'full')) return `Room ${options.room} is full: every seat is taken.`
  const network = errors.find((e) => e.code === 'TIMEOUT' || e.code === 'ICE_FAILED')
  if (network) return `The pairing server answered, but no data channel opened to ${where}: ${network.message}.`
  return `No phone got a seat in ${where}: the host did not answer JOIN.`
}

/**
 * @param {object} options  `parseRunOptions(...).value`
 * @param {object} deps
 * @param {(index: number) => { dial: Function, close: Function }} deps.dialerFor  one dialer per phone
 * @param {(snapshot: object, meta: { final: boolean }) => void} [deps.onUpdate]
 */
export function createRun(options, { dialerFor, timing = DEFAULT_TIMING, clock = realClock, onUpdate = () => {}, source = 'panel', id = makeRunId() }) {
  const rec = new Recorder(clock)
  const rng = createRng(options.seed)
  const runTag = shortId(4)
  const startedAt = Date.now()
  let phase = 'connecting'
  let error = null
  let plan = []
  let chaosStartedAt = null
  let chaosEndsAt = null
  let endedAt = null
  let stopRequested = false
  let running = null

  const phones = []
  let presenter = null
  const all = () => (presenter ? [presenter, ...phones] : phones)
  const dialers = []
  const pilots = []
  let driver = null
  const eventTimers = new Set()
  let publishTimer = null

  let abortRun
  const aborted = new Promise((_, reject) => (abortRun = reject))
  aborted.catch(() => {})
  const guard = (promise) => Promise.race([promise, aborted])
  const pause = (ms) =>
    guard(
      new Promise((resolve) => {
        const t = setTimeout(resolve, ms)
        t.unref?.()
      }),
    )

  function makePhone(index, name, extra = {}) {
    const dialer = dialerFor(index)
    dialers.push(dialer)
    const tag = extra.role ? 'p' : String(index + 1)
    return new SimPhone({
      name,
      playerId: `chaos-${runTag}-${tag}-${shortId(4)}`,
      ...extra,
      dial: dialer.dial,
      rec,
      timing,
      clock,
    })
  }

  function snapshot() {
    const checks = evaluateChecks(rec, { phase, options })
    const counts = { pass: 0, fail: 0, skip: 0, pending: 0 }
    for (const c of checks) counts[c.status]++
    const votes = rec.ledger.summary()
    return {
      version: REPORT_VERSION,
      id,
      source,
      app: options.app,
      appLabel: options.appLabel,
      room: options.room,
      hostPeerId: hostPeerId(options.app, options.room),
      phase,
      verdict: verdictOf(checks, phase),
      error,
      startedAt,
      updatedAt: Date.now(),
      endedAt,
      chaosStartedAt,
      chaosEndsAt,
      options: publicOptions(options),
      counts,
      checks,
      metrics: {
        rtt: summarize(rec.samples.rtt),
        rejoin: summarize(rec.samples.rejoin),
        connect: summarize(rec.samples.connect),
        counters: { ...rec.counters },
        seats: { ...rec.seats },
        stall: { ...rec.stall },
        takeover: { ...rec.takeover },
        convergence: { ...rec.convergence },
        votes: { judged: votes.judged, inconclusive: votes.inconclusive, packets: votes.packets },
        plan: planCounts(plan),
      },
      phones: all().map((p) => p.view()),
      events: rec.events.slice(-200),
    }
  }

  function publish(final = false) {
    try {
      onUpdate(snapshot(), { final })
    } catch {
      // a failing sink must not stop the run
    }
  }

  function schedule(seated) {
    for (const e of plan) {
      const t = setTimeout(() => {
        eventTimers.delete(t)
        if (phase !== 'chaos') return
        if (e.kind === 'blip') {
          rec.counters.blips++
          rec.event(null, 'chaos', `blip: ${e.phones.length} phones lose the network at once`, 'chaos')
          e.phones.forEach((index, j) => {
            const p = seated[index]
            if (p && p.queued < 3) p.enqueue(() => p.drop(e.gapsMs[j], e.rejoins[j], 'blip'), 'blip')
          })
          return
        }
        const p = seated[e.phones[0]]
        if (!p || p.queued >= 3) return // this phone is still busy with earlier chaos
        if (e.kind === 'drop') p.enqueue(() => p.drop(e.gapMs, e.rejoin), 'drop')
        else if (e.kind === 'burst') p.enqueue(() => p.burst(e.gapsMs, e.rejoins), 'burst')
        else if (e.kind === 'stall') p.enqueue(() => p.stall(e.ms), 'stall')
        else if (e.kind === 'takeover') p.enqueue(() => p.takeover(e.rejoin), 'takeover')
      }, e.at)
      t.unref?.()
      eventTimers.add(t)
    }
  }

  async function drain(list) {
    const until = Date.now() + timing.settleDrainMs
    while (list.some((p) => p.queued > 0) && Date.now() < until) await pause(200)
  }

  async function main() {
    publishTimer = setInterval(() => publish(), timing.publishMs)
    publishTimer.unref?.()
    try {
      rec.event(null, 'run', `connecting ${options.phones} phones to ${options.appLabel} room ${options.room}`, 'info')
      for (let i = 0; i < options.phones; i++) phones.push(makePhone(i, `Ghost ${i + 1}`))
      if (options.presenter) {
        presenter = makePhone(options.phones, 'Presenter', { role: options.presenter.role, key: options.presenter.key })
      }
      publish()
      const starting = all().map(async (p, i) => {
        await new Promise((r) => setTimeout(r, i * timing.connectStaggerMs))
        if (!stopRequested) await p.start()
      })
      await guard(
        Promise.race([
          Promise.allSettled(starting),
          new Promise((r) => setTimeout(r, timing.connectPhaseMs).unref?.()),
        ]),
      )
      const seated = phones.filter((p) => p.status === 'live')
      if (seated.length === 0 && !(presenter?.status === 'live')) throw new Error(explainNoSeat(all(), options))
      const full = phones.filter((p) => p.status === 'full').length
      rec.event(
        null,
        'run',
        `${seated.length} of ${phones.length} phones seated${full ? `; ${full} told the room is full` : ''}`,
        'info',
      )
      for (const p of seated) pilots.push(attachAutopilot(p, { rng: rng.fork(), timing }))

      phase = 'chaos'
      const windowMs = options.durationSec * 1_000
      chaosStartedAt = Date.now()
      chaosEndsAt = chaosStartedAt + windowMs
      plan = planChaos({
        phones: seated.length,
        windowMs,
        intensity: options.intensity,
        rng: rng.fork(),
        timing,
        takeover: options.takeover,
        stalls: options.stalls,
      })
      const counts = planCounts(plan)
      rec.event(
        null,
        'run',
        `chaos for ${options.durationSec}s: ${counts.drop} drops, ${counts.burst} bursts, ${counts.blip} blips, ${counts.stall} stalls, ${counts.takeover} takeovers (seed ${options.seed})`,
        'info',
      )
      schedule(seated)
      if (presenter?.status === 'live' && !presenter.roleDenied) driver = attachPresenterDriver(presenter, { windowMs, rec })
      publish()
      await pause(windowMs)

      phase = 'settling'
      for (const t of eventTimers) clearTimeout(t)
      eventTimers.clear()
      driver?.stop()
      rec.event(null, 'run', 'chaos over: waiting for the last actions, then probing every phone', 'info')
      publish()
      const members = all().filter((p) => p.everSeated)
      await drain(members)
      for (const pilot of pilots) pilot.stop()
      for (const p of members) {
        if (p.status !== 'live' && !p.stopped) p.enqueue(() => p.redial('REJOIN'), 'settle redial')
      }
      await drain(members)
      await pause(timing.settleQuietMs)
      const results = await guard(Promise.all(members.map(async (p) => ({ p, r: await p.settleProbe() }))))
      for (const { p, r } of results) {
        if (r.result === 'skipped') continue
        rec.convergence.probed++
        if (r.result === 'stale') {
          rec.convergence.stale++
          rec.violation('convergence', p.name, r.text)
        } else if (r.result === 'inconclusive') {
          rec.convergence.inconclusive++
          rec.note('convergence', p.name, r.text)
        }
      }
      rec.convergence.done = true
      phase = 'finished'
    } catch (err) {
      if (err instanceof Aborted || stopRequested) {
        phase = 'stopped'
        rec.event(null, 'run', 'stopped by request', 'warn')
      } else {
        phase = 'error'
        error = err?.message ?? String(err)
        rec.event(null, 'run', error, 'fail')
      }
    } finally {
      clearInterval(publishTimer)
      for (const t of eventTimers) clearTimeout(t)
      eventTimers.clear()
      driver?.stop()
      for (const pilot of pilots) pilot.stop()
      await Promise.allSettled(all().map((p) => p.leave()))
      for (const dialer of dialers) {
        try {
          dialer.close()
        } catch {
          // already closed
        }
      }
      endedAt = Date.now()
    }
    const final = snapshot()
    rec.event(null, 'run', `verdict: ${final.verdict.toUpperCase()}`, final.verdict === 'pass' ? 'info' : 'fail')
    const report = snapshot()
    publish(true)
    return report
  }

  return {
    id,
    /** Starts the run once; resolves to the final report. */
    start() {
      running ??= main()
      return running
    },
    /** Ends the run early; the phones leave the room and the report says "stopped". */
    stop() {
      if (stopRequested) return
      stopRequested = true
      abortRun(new Aborted())
    },
    snapshot,
    get phase() {
      return phase
    },
  }
}
