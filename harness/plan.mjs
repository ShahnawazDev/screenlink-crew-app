// The chaos plan: which phone drops, bursts, stalls or hands its seat over, and when.
// Pure and seeded, so the same seed and phone count always give the same plan.

/** Expected events per phone per minute (drop, burst, stall) and per room per minute (blip). */
export const RATES = Object.freeze({
  gentle: { drop: 2, burst: 0.6, stall: 0.4, blip: 1, takeovers: 1 },
  rowdy: { drop: 4, burst: 1.5, stall: 0.8, blip: 2.4, takeovers: 2 },
  brutal: { drop: 8, burst: 3, stall: 1.5, blip: 5, takeovers: 3 },
})

/** Rounds an expected count up or down at random, so 0.4 events per run happen 40% of the time. */
const draw = (rng, expected) => {
  const whole = Math.floor(expected)
  return whole + (rng.chance(expected - whole) ? 1 : 0)
}

const rejoinKind = (rng) => (rng.chance(0.7) ? 'REJOIN' : 'JOIN')

/**
 * @param {object} p
 * @param {number} p.phones      seated phones taking part (indices 0..phones-1)
 * @param {number} p.windowMs    length of the chaos window
 * @param {'gentle'|'rowdy'|'brutal'} p.intensity
 * @param {ReturnType<import('./random.mjs').createRng>} p.rng
 * @param {import('./timing.mjs').DEFAULT_TIMING} p.timing
 * @param {boolean} p.takeover   include seat takeovers
 * @param {boolean} p.stalls     include silent stalls
 * @returns {Array<object>} events sorted by `at` (ms from the start of the window)
 */
export function planChaos({ phones, windowMs, intensity, rng, timing, takeover = true, stalls = true }) {
  const rate = RATES[intensity] ?? RATES.rowdy
  // The first second belongs to the room: phones vote and settle in before the chaos starts.
  const START_MS = Math.min(1_000, Math.round(windowMs * 0.1))
  const end = windowMs - timing.chaosTailMs
  if (phones < 1 || end <= START_MS) return []
  const minutes = (end - START_MS) / 60_000
  const at = (latest = end) => Math.round(rng.between(START_MS, Math.max(START_MS + 1, latest)))
  const events = []

  const drop = (phone) => ({ kind: 'drop', phones: [phone], gapMs: rng.int(...timing.dropGapMs), rejoin: rejoinKind(rng) })
  const burst = (phone) => {
    const cycles = rng.int(...timing.burstCycles)
    return {
      kind: 'burst',
      phones: [phone],
      gapsMs: Array.from({ length: cycles }, () => rng.int(...timing.burstGapMs)),
      rejoins: Array.from({ length: cycles }, () => rejoinKind(rng)),
    }
  }
  const stallFits = end - START_MS > timing.stallMs[1] * 1.5
  const stall = (phone) => ({ kind: 'stall', phones: [phone], ms: rng.int(...timing.stallMs) })
  // A stall must finish inside the window.
  const stallLatest = end - timing.stallMs[1]

  for (let phone = 0; phone < phones; phone++) {
    for (let i = draw(rng, rate.drop * minutes); i > 0; i--) events.push({ at: at(), ...drop(phone) })
    for (let i = draw(rng, rate.burst * minutes); i > 0; i--) events.push({ at: at(), ...burst(phone) })
    if (stalls && stallFits) {
      for (let i = draw(rng, rate.stall * minutes); i > 0; i--) events.push({ at: at(stallLatest), ...stall(phone) })
    }
  }

  const blip = () => {
    const share = rng.between(...timing.blipShare)
    const count = Math.max(1, Math.round(share * phones))
    const hit = rng.shuffle([...Array(phones).keys()]).slice(0, count).sort((a, b) => a - b)
    return {
      kind: 'blip',
      phones: hit,
      gapsMs: hit.map(() => rng.int(...timing.blipSpreadMs)),
      rejoins: hit.map(() => rejoinKind(rng)),
    }
  }
  for (let i = draw(rng, rate.blip * minutes); i > 0; i--) events.push({ at: at(), ...blip() })

  if (takeover) {
    const count = Math.min(phones, rate.takeovers)
    for (const phone of rng.shuffle([...Array(phones).keys()]).slice(0, count)) {
      events.push({ at: at(), kind: 'takeover', phones: [phone], rejoin: rejoinKind(rng) })
    }
  }

  // Every enabled scenario happens at least once, so every check gets evidence.
  const has = (kind) => events.some((e) => e.kind === kind)
  const anyPhone = () => rng.int(0, phones - 1)
  if (!has('drop')) events.push({ at: at(), ...drop(anyPhone()) })
  if (!has('burst')) events.push({ at: at(), ...burst(anyPhone()) })
  if (!has('blip')) events.push({ at: at(), ...blip() })
  if (stalls && stallFits && !has('stall')) events.push({ at: at(stallLatest), ...stall(anyPhone()) })

  return events.sort((a, b) => a.at - b.at || a.phones[0] - b.phones[0])
}

/** How many of each kind a plan holds, for the report. */
export function planCounts(events) {
  const counts = { drop: 0, burst: 0, blip: 0, stall: 0, takeover: 0 }
  for (const e of events) counts[e.kind] = (counts[e.kind] ?? 0) + 1
  return counts
}
