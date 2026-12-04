// The report the backend serves: the snapshot `harness/run.mjs` builds, as JSON.

export type Phase = 'connecting' | 'chaos' | 'settling' | 'finished' | 'stopped' | 'error' | 'abandoned'
export type Verdict = 'running' | 'pass' | 'fail' | 'stopped' | 'error'
export type CheckStatus = 'pass' | 'fail' | 'skip' | 'pending'
export type Intensity = 'gentle' | 'rowdy' | 'brutal'

export interface Evidence {
  t: number | null
  phone: string | null
  text: string
}

export interface Check {
  id: string
  title: string
  explain: string
  status: CheckStatus
  summary: string
  evidence: Evidence[]
  notes: Evidence[]
}

export interface Latency {
  count: number
  p50: number | null
  p95: number | null
  max: number | null
  mean: number | null
}

export interface PhoneView {
  name: string
  role: string
  status: string
  mode: string | null
  revision: number | null
  seats: number
  links: number
  drops: number
  rttMs: number | null
}

export interface RunEvent {
  t: number
  phone: string | null
  kind: string
  text: string
  level: 'info' | 'chaos' | 'warn' | 'fail'
}

export interface Bounds {
  rttP95Ms: number
  rttMaxMs: number
  rejoinP95Ms: number
}

export interface Report {
  version: number
  id: string
  source: 'panel' | 'cli' | string
  app: string
  appLabel: string
  room: string
  phase: Phase
  verdict: Verdict
  error: string | null
  startedAt: number
  updatedAt: number
  endedAt: number | null
  chaosStartedAt: number | null
  chaosEndsAt: number | null
  options: {
    phones: number
    durationSec: number
    intensity: Intensity
    seed: number
    presenter: { role: string } | null
    takeover: boolean
    stalls: boolean
    bounds: Bounds
    broker: { host: string }
  }
  counts: Record<CheckStatus, number>
  checks: Check[]
  metrics: {
    rtt: Latency
    rejoin: Latency
    connect: Latency
    counters: Record<string, number>
    seats: { seated: number; full: number; denied: number; failed: number }
    votes: { judged: number; inconclusive: number; packets: number }
    plan: Record<string, number>
  }
  phones: PhoneView[]
  events: RunEvent[]
}

export interface RunSummary {
  id: string
  source: string
  app: string
  appLabel: string
  room: string
  phase: Phase
  verdict: Verdict
  error: string | null
  startedAt: number
  updatedAt: number
  endedAt: number | null
  counts?: Record<CheckStatus, number>
  durationSec: number | null
  phones: number | null
  intensity: Intensity | null
  rttP95: number | null
}

export interface AppDefaults {
  label: string
  seats: number
  defaultPhones: number
}

export interface Defaults {
  apps: Record<string, AppDefaults>
  intensities: Intensity[]
  limits: { phones: [number, number]; durationSec: [number, number] }
  bounds: Bounds
  broker: string
}

export interface Status {
  current: Report | null
  runs: RunSummary[]
  defaults: Defaults
}

export interface StartRequest {
  app: string
  room: string
  phones: number
  durationSec: number
  intensity: Intensity
  presenterLink?: string
  seed?: number
  takeover?: boolean
  stalls?: boolean
  bounds?: Partial<Bounds>
}
