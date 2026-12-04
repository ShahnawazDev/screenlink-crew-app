import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { VoteLedger, judge } from '../harness/ledger.mjs'

describe('judge', () => {
  it.each([
    [{ sent: 1, duplicate: 0, closed: 0 }, true],
    [{ sent: 4, duplicate: 3, closed: 0 }, true],
    [{ sent: 3, duplicate: 1, closed: 1 }, true], // counted, one copy refused, then the ballot closed
    [{ sent: 2, duplicate: 0, closed: 2 }, true], // closed before the first copy arrived
    [{ sent: 3, duplicate: 1, closed: 0 }, false], // counted twice
    [{ sent: 2, duplicate: 2, closed: 0 }, false], // "duplicate", yet never counted
    [{ sent: 1, duplicate: 1, closed: 1 }, false], // more refusals than packets
  ])('%o -> ok=%s', (burst, ok) => {
    expect(judge(burst).ok).toBe(ok)
  })
})

/**
 * Model of a correct room for one voter and one ballot: the first copy that arrives while the
 * ballot is open is counted, later copies get DUPLICATE_VOTE, and copies after the close get
 * BALLOT_CLOSED. Packets arrive in bursts; the ballot may close between any two packets.
 */
function correctRoom(bursts, closeAfter) {
  let counted = false
  let seen = 0
  return bursts.map((size) => {
    const out = { sent: size, duplicate: 0, closed: 0 }
    for (let i = 0; i < size; i++, seen++) {
      if (seen >= closeAfter) out.closed++
      else if (counted) out.duplicate++
      else counted = true
    }
    return out
  })
}

const scenario = fc.record({
  bursts: fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 1, maxLength: 6 }),
  closeAfter: fc.integer({ min: 0, max: 40 }),
})

describe('VoteLedger', () => {
  it('passes every run of a correct room (property)', () => {
    fc.assert(
      fc.property(scenario, ({ bursts, closeAfter }) => {
        const ledger = new VoteLedger()
        for (const b of correctRoom(bursts, closeAfter)) ledger.add('Ghost 1', 'poll', 'poll-1', b)
        expect(ledger.summary().failures).toEqual([])
      }),
      { numRuns: 1_000 },
    )
  })

  it('catches a room that counts a duplicate copy (property)', () => {
    fc.assert(
      fc.property(scenario, fc.nat(), ({ bursts, closeAfter }, pick) => {
        const answers = correctRoom(bursts, closeAfter)
        const withDuplicate = answers.map((a, i) => ({ ...a, i })).filter((a) => a.duplicate > 0)
        fc.pre(withDuplicate.length > 0)
        // The bug: one DUPLICATE_VOTE is never sent, so that copy was counted too.
        const victim = withDuplicate[pick % withDuplicate.length].i
        answers[victim] = { ...answers[victim], duplicate: answers[victim].duplicate - 1 }
        const ledger = new VoteLedger()
        for (const b of answers) ledger.add('Ghost 1', 'poll', 'poll-1', b)
        expect(ledger.summary().failures).toHaveLength(1)
      }),
      { numRuns: 1_000 },
    )
  })

  it('stops judging a ballot once a burst lost its answers', () => {
    const ledger = new VoteLedger()
    ledger.add('Ghost 1', 'poll', 'poll-1', { sent: 2, duplicate: 1, closed: 0 })
    ledger.markInconclusive('Ghost 1', 'poll', 'poll-1')
    ledger.add('Ghost 1', 'poll', 'poll-1', { sent: 3, duplicate: 0, closed: 0 })
    expect(ledger.summary()).toMatchObject({ judged: 0, inconclusive: 1, failures: [] })
  })
})
