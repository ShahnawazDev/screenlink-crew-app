// Exactly-once accounting for duplicate vote packets.
//
// A ScreenLink room answers a vote in one of three ways: silently counts it, refuses it with
// DUPLICATE_VOTE (this phone already voted), or refuses it with BALLOT_CLOSED / QA_CLOSED. The
// harness only sends votes for ballots and options taken from the phone's own manifest, so a
// silent answer means "counted". Every burst ends with a heartbeat whose PONG comes back after
// the room has answered every packet before it, so the notices for a burst are all in by then.
//
// For one phone and one ballot, over the whole run:  counted = sent - duplicate - closed.
// It must be exactly 1, or 0 when the ballot closed before the first copy arrived.

/** Judges one phone's packets for one ballot. */
export function judge({ sent, duplicate, closed }) {
  const counted = sent - duplicate - closed
  if (counted > 1) return { ok: false, counted, reason: `counted ${counted} times from ${sent} packets` }
  if (counted < 0) return { ok: false, counted, reason: `${duplicate + closed} refusals for only ${sent} packets` }
  if (counted === 0 && duplicate > 0) {
    return { ok: false, counted, reason: `refused ${duplicate} as duplicates, yet no copy was counted` }
  }
  return { ok: true, counted, reason: counted === 1 ? 'counted once' : 'ballot closed before the first copy' }
}

export class VoteLedger {
  constructor() {
    /** key `${phone}|${ballotKey}` -> entry */
    this.entries = new Map()
  }

  /** Adds one finished burst. `kind` is poll, cards or upvote; `target` the ballot or question id. */
  add(phone, kind, target, burst) {
    const key = `${phone}|${kind}:${target}`
    const entry = this.entries.get(key) ?? {
      phone,
      kind,
      target,
      sent: 0,
      duplicate: 0,
      closed: 0,
      bursts: 0,
      inconclusive: false,
    }
    if (!entry.inconclusive) {
      entry.sent += burst.sent
      entry.duplicate += burst.duplicate
      entry.closed += burst.closed
      entry.bursts += 1
    }
    this.entries.set(key, entry)
    return entry
  }

  /** A burst whose answers may be lost (its link dropped before the barrier): stop judging this ballot. */
  markInconclusive(phone, kind, target) {
    const key = `${phone}|${kind}:${target}`
    const entry = this.entries.get(key) ?? { phone, kind, target, sent: 0, duplicate: 0, closed: 0, bursts: 0 }
    this.entries.set(key, { ...entry, inconclusive: true })
  }

  summary() {
    let judged = 0
    let inconclusive = 0
    let packets = 0
    const failures = []
    for (const e of this.entries.values()) {
      if (e.inconclusive) {
        inconclusive++
        continue
      }
      if (e.sent === 0) continue
      judged++
      packets += e.sent
      const verdict = judge(e)
      if (!verdict.ok) failures.push({ ...e, ...verdict })
    }
    return { judged, inconclusive, packets, failures }
  }
}
