import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { planChaos, planCounts } from '../harness/plan.mjs'
import { createRng } from '../harness/random.mjs'
import { DEFAULT_TIMING } from '../harness/timing.mjs'

const make = (seed, over = {}) =>
  planChaos({
    phones: 6,
    windowMs: 60_000,
    intensity: 'rowdy',
    rng: createRng(seed),
    timing: DEFAULT_TIMING,
    ...over,
  })

describe('planChaos', () => {
  it('is reproducible from its seed', () => {
    expect(make(42)).toEqual(make(42))
    expect(make(42)).not.toEqual(make(43))
  })

  it('includes every enabled scenario at least once', () => {
    const counts = planCounts(make(7, { intensity: 'gentle', phones: 2, windowMs: 20_000 }))
    expect(counts.drop).toBeGreaterThan(0)
    expect(counts.burst).toBeGreaterThan(0)
    expect(counts.blip).toBeGreaterThan(0)
    expect(counts.stall).toBeGreaterThan(0)
    expect(counts.takeover).toBeGreaterThan(0)
  })

  it('leaves out what is turned off', () => {
    const counts = planCounts(make(7, { takeover: false, stalls: false }))
    expect(counts.takeover).toBe(0)
    expect(counts.stall).toBe(0)
  })

  it('scales with the intensity', () => {
    const total = (intensity) => make(11, { intensity }).length
    expect(total('gentle')).toBeLessThan(total('rowdy'))
    expect(total('rowdy')).toBeLessThan(total('brutal'))
  })

  it('keeps every event inside the window and on real phones (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 31 - 1 }),
        fc.integer({ min: 1, max: 40 }),
        fc.integer({ min: 20, max: 600 }),
        fc.constantFrom('gentle', 'rowdy', 'brutal'),
        (seed, phones, seconds, intensity) => {
          const windowMs = seconds * 1_000
          const plan = make(seed, { phones, windowMs, intensity })
          const end = windowMs - DEFAULT_TIMING.chaosTailMs
          let last = -1
          // Plain checks (no expect per event): a long brutal plan holds thousands of events.
          for (const e of plan) {
            if (e.at < 0 || e.at > end || e.at < last) return false
            last = e.at
            if (new Set(e.phones).size !== e.phones.length) return false
            if (e.phones.some((p) => p < 0 || p >= phones)) return false
            if (e.kind === 'stall' && e.at + e.ms > end) return false
          }
          return true
        },
      ),
      { numRuns: 1_000 },
    )
  })

  it('plans nothing for an empty room or a window too short to use', () => {
    expect(make(1, { phones: 0 })).toEqual([])
    expect(make(1, { windowMs: 2_000 })).toEqual([])
  })
})
