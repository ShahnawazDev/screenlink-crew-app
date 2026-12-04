// Small pure helpers the page renders with; tested on their own.
import type { CheckStatus, Phase, Report, RunEvent, Verdict } from './types'

export type BadgeVariant = 'ok' | 'err' | 'warn' | 'aim' | 'muted'

export const LIVE_PHASES: ReadonlySet<Phase> = new Set(['connecting', 'chaos', 'settling'])
export const isLive = (r: { phase: Phase } | null | undefined): boolean => !!r && LIVE_PHASES.has(r.phase)

export const CHECK_BADGE: Record<CheckStatus, { variant: BadgeVariant; label: string }> = {
  pass: { variant: 'ok', label: 'Pass' },
  fail: { variant: 'err', label: 'Fail' },
  skip: { variant: 'muted', label: 'Skipped' },
  pending: { variant: 'aim', label: 'Watching' },
}

export const VERDICT_BADGE: Record<Verdict, { variant: BadgeVariant; label: string }> = {
  running: { variant: 'aim', label: 'Running' },
  pass: { variant: 'ok', label: 'Pass' },
  fail: { variant: 'err', label: 'Fail' },
  stopped: { variant: 'warn', label: 'Stopped' },
  error: { variant: 'err', label: 'Could not run' },
}

const PHASE_WORDS: Record<Phase, string> = {
  connecting: 'Connecting phones',
  chaos: 'Injecting chaos',
  settling: 'Settling and probing',
  finished: 'Finished',
  stopped: 'Stopped',
  error: 'Could not run',
  abandoned: 'Abandoned',
}
export const phaseWords = (p: Phase): string => PHASE_WORDS[p] ?? p

/** "1 phone", "3 phones". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** "12 ms", "1.4 s", or "-" when there is no sample. */
export function ms(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-'
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)} s`
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`
}

/** "+12.3s" from the start of the run. */
export const offset = (t: number | null): string => (t === null ? '' : `+${(t / 1_000).toFixed(1)}s`)

export function secondsLeft(r: Pick<Report, 'phase' | 'chaosEndsAt'>, now = Date.now()): number | null {
  if (r.phase !== 'chaos' || !r.chaosEndsAt) return null
  return Math.max(0, Math.round((r.chaosEndsAt - now) / 1_000))
}

export function whenText(epochMs: number, now = Date.now()): string {
  const s = Math.round((now - epochMs) / 1_000)
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return new Date(epochMs).toLocaleDateString()
}

/** The one-line headline over a report. */
export function headline(r: Report, now = Date.now()): string {
  if (r.verdict === 'error') return r.error ?? 'The run could not start.'
  if (isLive(r)) {
    // The phase itself is the big word above this line, so this says what is happening in it.
    const failing = r.counts.fail === 0 ? 'No check has failed so far.' : `${plural(r.counts.fail, 'check')} failing so far.`
    if (r.phase === 'connecting') return `Phones are joining room ${r.room}.`
    if (r.phase === 'settling') return `Chaos over: every phone reconnects and must show the latest controller. ${failing}`
    const left = secondsLeft(r, now)
    return `${left !== null ? `${left}s of chaos left. ` : ''}${failing}`
  }
  const { pass, fail, skip } = r.counts
  if (r.verdict === 'stopped') return `Stopped early: ${pass} passed, ${fail} failed, ${skip + r.counts.pending} not reached.`
  if (fail > 0) return `${fail} of ${r.checks.length} checks failed. The evidence under each one says what the host did.`
  return `All ${pass} checks passed${skip ? `, ${skip} skipped` : ''}. The room stayed consistent under chaos.`
}

export const STATUS_DOT: Record<string, 'ok' | 'warn' | 'err' | 'muted' | 'aim'> = {
  live: 'ok',
  connecting: 'aim',
  reconnecting: 'warn',
  stalled: 'warn',
  full: 'muted',
  failed: 'err',
  left: 'muted',
  idle: 'muted',
}

export const EVENT_LEVEL_CLASS: Record<RunEvent['level'], string> = {
  info: 'is-info',
  chaos: 'is-chaos',
  warn: 'is-warn',
  fail: 'is-fail',
}

/** A typed room code, upper-cased and stripped to the alphabet the apps use. A pasted phone link is kept as is. */
export function cleanRoom(input: string): string {
  if (input.includes('?')) return input.trim()
  return input.toUpperCase().replace(/[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]/g, '').slice(0, 8)
}

export const roomLooksValid = (room: string): boolean =>
  room.includes('?') || /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4,8}$/.test(room)
