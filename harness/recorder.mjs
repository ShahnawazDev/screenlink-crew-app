// Everything a run observes: the event log, check violations, latency samples and counters.
import { VoteLedger } from './ledger.mjs'

export const CHECKS = Object.freeze([
  {
    id: 'schema',
    title: 'Packets match the protocol',
    explain: 'Every packet from the host decodes under ScreenLink protocol v1, with its strict schemas.',
  },
  {
    id: 'seat-continuity',
    title: 'Rejoins keep the same seat',
    explain:
      'A phone that comes back within the grace period gets WELCOME_BACK or its controller, never WELCOME, ROOM_FULL or SEAT_EXPIRED.',
  },
  {
    id: 'no-phantom-ghosts',
    title: 'Live phones are never ghosted',
    explain: 'A phone that keeps heartbeating never gets a WELCOME_BACK it did not ask for.',
  },
  {
    id: 'stall-detection',
    title: 'Silent phones are ghosted, then welcomed back',
    explain: 'A phone silent for longer than the host timeout gets WELCOME_BACK before the PONG of its next heartbeat.',
  },
  {
    id: 'seat-takeover',
    title: 'A second connection takes the seat cleanly',
    explain: 'When a new connection claims a seat, the old one gets SEAT_MOVED and is ignored from then on.',
  },
  {
    id: 'revision-order',
    title: 'Controller revisions never go backwards',
    explain: 'Within one seat, every MANIFEST revision is at least the last one the phone received.',
  },
  {
    id: 'exactly-once-votes',
    title: 'Duplicate votes count once',
    explain: 'Repeated POLL_VOTE, CARD_VOTE and QA_UPVOTE packets are counted once; the copies get DUPLICATE_VOTE.',
  },
  {
    id: 'convergence',
    title: 'Every phone ends on the latest controller',
    explain: 'After the chaos, a REJOIN returns the same controller the phone already shows.',
  },
  {
    id: 'heartbeat-latency',
    title: 'Heartbeat round trip within bounds',
    explain: 'HEARTBEAT to PONG stays under the p95 and max bounds, and no heartbeat goes unanswered.',
  },
  {
    id: 'rejoin-latency',
    title: 'Rejoins finish within bounds',
    explain: 'From redial to restored seat stays under the p95 bound, and every rejoin finishes.',
  },
])

const MAX_EVENTS = 400
const MAX_SAMPLES_PER_CHECK = 8

export class Recorder {
  constructor(clock) {
    this.clock = clock
    this.t0 = clock.now()
    this.events = []
    this.violations = Object.fromEntries(CHECKS.map((c) => [c.id, { count: 0, samples: [] }]))
    this.notes = Object.fromEntries(CHECKS.map((c) => [c.id, []]))
    this.samples = { rtt: [], rejoin: [], connect: [] }
    this.counters = {
      packetsOut: 0,
      packetsIn: 0,
      invalid: 0,
      haptics: 0,
      drops: 0,
      bursts: 0,
      blips: 0,
      stalls: 0,
      takeovers: 0,
      rejoins: 0,
      failedRejoins: 0,
      voteBursts: 0,
      duplicatePackets: 0,
      lostHeartbeats: 0,
      questions: 0,
      inputs: 0,
    }
    this.stall = { attempts: 0, detected: 0 }
    this.takeover = { attempts: 0, clean: 0 }
    this.convergence = { probed: 0, stale: 0, inconclusive: 0, done: false }
    this.seats = { seated: 0, full: 0, denied: 0, failed: 0 }
    this.ledger = new VoteLedger()
    this.ballotsSeen = new Set()
    this.manifests = 0
  }

  elapsed() {
    return Math.max(0, Math.round(this.clock.now() - this.t0))
  }

  event(phone, kind, text, level = 'info') {
    this.events.push({ t: this.elapsed(), phone: phone ?? null, kind, text, level })
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS)
  }

  /** A broken expectation. It fails its check and lands in the event log. */
  violation(checkId, phone, text) {
    const v = this.violations[checkId]
    v.count += 1
    if (v.samples.length < MAX_SAMPLES_PER_CHECK) v.samples.push({ t: this.elapsed(), phone: phone ?? null, text })
    this.event(phone, checkId, text, 'fail')
  }

  /** Context for a check that is not a failure (e.g. the harness itself lagged). */
  note(checkId, phone, text) {
    const notes = this.notes[checkId]
    if (notes.length < MAX_SAMPLES_PER_CHECK) notes.push({ t: this.elapsed(), phone: phone ?? null, text })
    this.event(phone, checkId, text, 'warn')
  }

  sample(kind, ms) {
    if (Number.isFinite(ms) && ms >= 0) this.samples[kind].push(ms)
  }
}
