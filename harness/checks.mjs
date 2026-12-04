// Turns what a run recorded into pass / fail / skip per check, and an overall verdict.
import { CHECKS } from './recorder.mjs'
import { summarize } from './stats.mjs'

/** Latency is judged once there are enough samples for a p95 to mean something. */
const MIN_RTT_SAMPLES = 10

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function voteHint(options) {
  if (options.app === 'stage-pulse') {
    return options.presenter
      ? 'No ballot opened: the presenter phone could not launch a poll or Q&A.'
      : 'No ballot opened. Press P (poll) or Q (Q&A) on the Stage Pulse screen during the run, or paste the presenter link so the harness opens them itself.'
  }
  if (options.app === 'couch-arena') {
    return 'No vote round started. Couch Arena opens its vote after each 45-second race: run for at least 75 seconds with two or more racers.'
  }
  return 'No poll, vote cards or Q&A opened during the run.'
}

/**
 * @param {import('./recorder.mjs').Recorder} rec
 * @param {{ phase: string, options: object }} ctx
 */
export function evaluateChecks(rec, { phase, options }) {
  const done = phase === 'finished'
  const live = phase === 'connecting' || phase === 'chaos' || phase === 'settling'
  const bounds = options.bounds
  const rtt = summarize(rec.samples.rtt)
  const rejoin = summarize(rec.samples.rejoin)
  const votes = rec.ledger.summary()
  const c = rec.counters

  // `waiting` is what an unproven check shows: pending while the run can still prove it, skip after.
  const waiting = (reason) => ({ status: live ? 'pending' : 'skip', summary: reason })

  const verdicts = {
    schema: () =>
      c.invalid > 0
        ? { status: 'fail', summary: `${plural(c.invalid, 'packet')} out of ${c.packetsIn} broke the protocol schema` }
        : c.packetsIn > 0
          ? { status: 'pass', summary: `${c.packetsIn} host packets decoded cleanly` }
          : waiting('No host packets yet'),
    'seat-continuity': () => {
      const n = rec.violations['seat-continuity'].count
      if (n > 0) return { status: 'fail', summary: `${plural(n, 'rejoin')} lost or replaced the seat` }
      return c.rejoins > 0
        ? { status: 'pass', summary: `${plural(c.rejoins, 'rejoin')}, every one back in the same seat` }
        : waiting('No rejoin has happened yet')
    },
    'no-phantom-ghosts': () => {
      const n = rec.violations['no-phantom-ghosts'].count
      if (n > 0) return { status: 'fail', summary: `${plural(n, 'live phone')} got an unprompted WELCOME_BACK` }
      return rtt.count > 0
        ? { status: 'pass', summary: 'No live, heartbeating phone was ghosted' }
        : waiting('No phone has heartbeated yet')
    },
    'stall-detection': () => {
      const n = rec.violations['stall-detection'].count
      if (n > 0) return { status: 'fail', summary: `${n} of ${rec.stall.attempts} silent phones were not ghosted in time` }
      if (!options.stalls) return { status: 'skip', summary: 'Stalls are turned off for this run' }
      return rec.stall.detected > 0
        ? { status: 'pass', summary: `${plural(rec.stall.detected, 'silent phone')} ghosted and welcomed back` }
        : waiting('No stall has finished yet')
    },
    'seat-takeover': () => {
      const n = rec.violations['seat-takeover'].count
      if (n > 0) return { status: 'fail', summary: `${plural(n, 'takeover problem')} out of ${rec.takeover.attempts} takeovers` }
      if (!options.takeover) return { status: 'skip', summary: 'Takeovers are turned off for this run' }
      return rec.takeover.clean > 0
        ? { status: 'pass', summary: `${plural(rec.takeover.clean, 'takeover')}: old connection told SEAT_MOVED, then ignored` }
        : waiting('No takeover has finished yet')
    },
    'revision-order': () => {
      const n = rec.violations['revision-order'].count
      if (n > 0) return { status: 'fail', summary: `${plural(n, 'controller')} arrived with an older revision` }
      return rec.manifests > 0
        ? { status: 'pass', summary: `${plural(rec.manifests, 'controller')} received, revisions in order` }
        : waiting('The host has sent no controller yet')
    },
    'exactly-once-votes': () => {
      if (votes.failures.length > 0) {
        return { status: 'fail', summary: `${plural(votes.failures.length, 'ballot')} counted a phone's vote more or less than once` }
      }
      const extra = votes.inconclusive > 0 ? ` (${votes.inconclusive} cut short by a drop)` : ''
      return votes.judged > 0
        ? { status: 'pass', summary: `${votes.packets} vote packets on ${plural(votes.judged, 'ballot')}, each counted once${extra}` }
        : waiting(voteHint(options))
    },
    convergence: () => {
      const k = rec.convergence
      if (k.stale > 0) return { status: 'fail', summary: `${k.stale} of ${k.probed} phones were showing an outdated controller` }
      if (k.done && k.probed > 0) {
        const extra = k.inconclusive > 0 ? ` (${k.inconclusive} changed during the probe)` : ''
        return { status: 'pass', summary: `${plural(k.probed, 'phone')} match the host's latest controller${extra}` }
      }
      return phase === 'stopped' ? { status: 'skip', summary: 'The run stopped before the final probe' } : waiting('Probed after the chaos ends')
    },
    'heartbeat-latency': () => {
      const problems = []
      if (c.lostHeartbeats > 0) problems.push(`${plural(c.lostHeartbeats, 'heartbeat')} unanswered`)
      if (rtt.count >= MIN_RTT_SAMPLES || (done && rtt.count > 0)) {
        if (rtt.p95 > bounds.rttP95Ms) problems.push(`p95 ${rtt.p95} ms is over ${bounds.rttP95Ms} ms`)
        if (rtt.max > bounds.rttMaxMs) problems.push(`max ${rtt.max} ms is over ${bounds.rttMaxMs} ms`)
      }
      if (problems.length > 0) return { status: 'fail', summary: problems.join('; ') }
      return rtt.count >= MIN_RTT_SAMPLES || (done && rtt.count > 0)
        ? { status: 'pass', summary: `p50 ${rtt.p50} ms, p95 ${rtt.p95} ms, max ${rtt.max} ms over ${rtt.count} heartbeats` }
        : waiting('Collecting heartbeat samples')
    },
    'rejoin-latency': () => {
      const problems = []
      if (c.failedRejoins > 0) problems.push(`${plural(c.failedRejoins, 'rejoin')} never finished`)
      if (rejoin.count > 0 && rejoin.p95 > bounds.rejoinP95Ms) problems.push(`p95 ${rejoin.p95} ms is over ${bounds.rejoinP95Ms} ms`)
      if (problems.length > 0) return { status: 'fail', summary: problems.join('; ') }
      return rejoin.count > 0
        ? { status: 'pass', summary: `p50 ${rejoin.p50} ms, p95 ${rejoin.p95} ms over ${plural(rejoin.count, 'rejoin')}` }
        : waiting('No rejoin has finished yet')
    },
  }

  return CHECKS.map((check) => {
    const result = verdicts[check.id]()
    const evidence =
      check.id === 'exactly-once-votes'
        ? votes.failures.slice(0, 8).map((f) => ({ t: null, phone: f.phone, text: `${f.kind} ${f.target}: ${f.reason}` }))
        : rec.violations[check.id].samples
    return { ...check, ...result, evidence, notes: rec.notes[check.id] }
  })
}

export function verdictOf(checks, phase) {
  if (phase === 'error') return 'error'
  if (phase === 'stopped') return 'stopped'
  if (phase !== 'finished') return 'running'
  return checks.some((c) => c.status === 'fail') ? 'fail' : 'pass'
}
