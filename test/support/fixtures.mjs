// Shared settings for tests that run the whole harness.
import { DEFAULT_BOUNDS, PUBLIC_BROKER } from '../../harness/options.mjs'
import { resolveTiming } from '../../harness/timing.mjs'

/** Everything ten to twenty times faster than real time. */
export const FAST = resolveTiming({
  heartbeatMs: 40,
  pongTimeoutMs: 400,
  hostHeartbeatTimeoutMs: 200,
  graceMs: 4_000,
  harnessLagMs: 400,
  hostSilenceMs: 1_500,
  dialTimeoutMs: 1_000,
  helloTimeoutMs: 800,
  connectStaggerMs: 5,
  connectPhaseMs: 3_000,
  dropGapMs: [20, 80],
  burstCycles: [2, 3],
  burstGapMs: [10, 40],
  blipShare: [0.4, 0.6],
  blipSpreadMs: [20, 100],
  stallMs: [450, 550],
  takeoverProbeMs: 150,
  seatMovedTimeoutMs: 600,
  voteDelayMs: [10, 80],
  joystickHz: 20,
  settleQuietMs: 120,
  settleDrainMs: 4_000,
  publishMs: 200,
  chaosTailMs: 400,
})

/** Parsed run options (what `parseRunOptions` returns), with a 4-second chaos window. */
export function testOptions(over = {}) {
  return {
    app: 'fake-room',
    appLabel: 'Fake Room',
    room: 'ABCDE',
    phones: 5,
    durationSec: 4,
    intensity: 'rowdy',
    seed: 20_261,
    presenter: null,
    takeover: true,
    stalls: true,
    bounds: { ...DEFAULT_BOUNDS },
    broker: { ...PUBLIC_BROKER },
    capacity: null,
    ...over,
  }
}
