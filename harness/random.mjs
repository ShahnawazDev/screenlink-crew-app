// A small seeded PRNG, so a chaos plan can be replayed from its seed.

/** mulberry32: fast, 32-bit state, good enough for test scheduling. Returns floats in [0, 1). */
export function createRng(seed) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    /** Integer in [min, max], both inclusive. */
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    /** Float in [min, max). */
    between: (min, max) => min + next() * (max - min),
    chance: (p) => next() < p,
    pick: (items) => (items.length === 0 ? undefined : items[Math.floor(next() * items.length)]),
    shuffle: (items) => {
      const out = [...items]
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1))
        ;[out[i], out[j]] = [out[j], out[i]]
      }
      return out
    },
    /** A child generator, so one consumer's draws never shift another's. */
    fork: () => createRng(Math.floor(next() * 4294967296)),
  }
}

export const randomSeed = () => Math.floor(Math.random() * 2 ** 31)

/** Short random token for ids (not for secrets). */
export const shortId = (n = 6) => Math.random().toString(36).slice(2, 2 + n).padEnd(n, '0')
