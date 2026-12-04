// Plain-text report for terminals and agents.

const MARK = { pass: '[pass]', fail: '[FAIL]', skip: '[skip]', pending: '[ .. ]' }

const ms = (v) => (v === null || v === undefined ? '-' : v >= 1_000 ? `${(v / 1_000).toFixed(2)} s` : `${v} ms`)

export function formatReport(s) {
  const lines = []
  lines.push(`ScreenLink chaos run ${s.id}: ${s.appLabel} room ${s.room}`)
  const c = s.counts
  lines.push(
    `Verdict: ${s.verdict.toUpperCase()} (${s.checks.length} checks: ${c.pass} pass, ${c.fail} fail, ${c.skip} skipped${c.pending ? `, ${c.pending} pending` : ''})`,
  )
  if (s.error) lines.push(`Error: ${s.error}`)
  lines.push('')
  for (const check of s.checks) {
    lines.push(`${MARK[check.status] ?? check.status} ${check.title}: ${check.summary}`)
    for (const e of check.evidence.slice(0, 3)) lines.push(`         ${e.phone ? `${e.phone}: ` : ''}${e.text}`)
  }
  const m = s.metrics
  lines.push('')
  lines.push(
    `Heartbeat RTT: p50 ${ms(m.rtt.p50)}, p95 ${ms(m.rtt.p95)}, max ${ms(m.rtt.max)} over ${m.rtt.count} heartbeats (bounds: p95 ${ms(s.options.bounds.rttP95Ms)}, max ${ms(s.options.bounds.rttMaxMs)})`,
  )
  lines.push(
    `Rejoin time:   p50 ${ms(m.rejoin.p50)}, p95 ${ms(m.rejoin.p95)}, max ${ms(m.rejoin.max)} over ${m.rejoin.count} rejoins (bound: p95 ${ms(s.options.bounds.rejoinP95Ms)})`,
  )
  const k = m.counters
  lines.push(
    `Chaos: ${k.drops} drops, ${k.bursts} bursts, ${k.blips} blips, ${k.stalls} stalls, ${k.takeovers} takeovers, ${k.voteBursts} vote bursts with ${k.duplicatePackets} duplicate packets`,
  )
  lines.push(
    `Seats: ${m.seats.seated} seated, ${m.seats.full} refused as room full, ${m.seats.failed} could not connect; packets ${k.packetsOut} out / ${k.packetsIn} in`,
  )
  lines.push(`Seed ${s.options.seed}: pass --seed ${s.options.seed} to replay the same chaos plan.`)
  return lines.join('\n')
}

/** One line for live progress. */
export function formatProgress(s) {
  const c = s.counts
  const left = s.chaosEndsAt && s.phase === 'chaos' ? `, ${Math.max(0, Math.round((s.chaosEndsAt - Date.now()) / 1_000))}s left` : ''
  const live = s.phones.filter((p) => p.status === 'live').length
  return `[${s.phase}${left}] ${live}/${s.phones.length} phones live, ${c.fail} failing, rtt p95 ${ms(s.metrics.rtt.p95)}`
}
