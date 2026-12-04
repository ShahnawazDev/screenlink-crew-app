// Latency summaries.

/** Nearest-rank percentile of an ascending array; null for an empty one. */
export function percentile(sorted, p) {
  if (sorted.length === 0) return null
  const rank = Math.ceil((p / 100) * sorted.length)
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]
}

const round1 = (n) => (n === null ? null : Math.round(n * 10) / 10)

/** `{ count, p50, p95, max, mean }` in milliseconds, one decimal place. */
export function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b)
  const count = sorted.length
  const mean = count === 0 ? null : sorted.reduce((sum, v) => sum + v, 0) / count
  return {
    count,
    p50: round1(percentile(sorted, 50)),
    p95: round1(percentile(sorted, 95)),
    max: round1(count === 0 ? null : sorted[count - 1]),
    mean: round1(mean),
  }
}
