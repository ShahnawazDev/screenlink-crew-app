// Every delay the harness uses, in milliseconds. Tests pass a faster set.
// The room-side values mirror ScreenLink's defaults (packages/screenlink-core/src/room/reducer.ts).

export const DEFAULT_TIMING = Object.freeze({
  /** How often a simulated phone heartbeats; the real phone client uses 1 s. */
  heartbeatMs: 1_000,
  /** A heartbeat with no PONG after this long, on a link that stayed open, counts as lost. */
  pongTimeoutMs: 3_000,
  /** The room ghosts a seat after this much silence (ScreenLink: 3.5 s). */
  hostHeartbeatTimeoutMs: 3_500,
  /** The room frees a ghost seat after this long (ScreenLink: 30 s). */
  graceMs: 30_000,
  /** A phone's own heartbeat gap above this means the harness itself lagged. */
  harnessLagMs: 2_500,
  /** With no word from the host for this long, a live phone redials (the real client uses 4 s). */
  hostSilenceMs: 8_000,
  /** Opening a WebRTC link: broker round trip, ICE, DTLS and SCTP. */
  dialTimeoutMs: 20_000,
  /** After JOIN or REJOIN, the host must answer within this long. */
  helloTimeoutMs: 8_000,
  /** Gap between first connections, to be gentle with the public broker. */
  connectStaggerMs: 150,
  /** Give up on the first connection round after this long. */
  connectPhaseMs: 45_000,
  /** A single drop: offline for this long before redialling. */
  dropGapMs: [250, 2_500],
  /** A burst: this many drop/rejoin cycles, this far apart. */
  burstCycles: [2, 4],
  burstGapMs: [150, 700],
  /** A room-wide blip takes down this share of the phones; they come back over this spread. */
  blipShare: [0.3, 0.7],
  blipSpreadMs: [300, 3_000],
  /** A stall: the link stays up but the phone goes silent for longer than the host's timeout. */
  stallMs: [5_000, 6_500],
  /** After a takeover, how long the old link is watched to prove the host ignores it. */
  takeoverProbeMs: 1_500,
  /** Wait for SEAT_MOVED on the old link this long. */
  seatMovedTimeoutMs: 4_000,
  /** Delay before a phone reacts to a new ballot. */
  voteDelayMs: [200, 2_500],
  /** Joystick packets per second while racing. */
  joystickHz: 10,
  /** Settle: let the room go quiet before the convergence probe. */
  settleQuietMs: 1_500,
  /** Settle: how long to wait for phones to finish their last action. */
  settleDrainMs: 15_000,
  /** How often the run publishes a snapshot. */
  publishMs: 1_000,
  /** Leave the chaos window this early so the last actions can finish. */
  chaosTailMs: 3_000,
})

export function resolveTiming(overrides = {}) {
  return Object.freeze({ ...DEFAULT_TIMING, ...overrides })
}
