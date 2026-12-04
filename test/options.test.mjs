import { describe, expect, it } from 'vitest'
import { summarize } from '../harness/stats.mjs'
import { DEFAULT_BOUNDS, parseRunOptions, publicOptions } from '../harness/options.mjs'

describe('parseRunOptions', () => {
  it('fills in defaults per app', () => {
    const sp = parseRunOptions({ app: 'stage-pulse', room: 'cdkrx' })
    expect(sp).toMatchObject({ ok: true, value: { room: 'CDKRX', phones: 8, durationSec: 60, intensity: 'rowdy', bounds: DEFAULT_BOUNDS } })
    const ca = parseRunOptions({ app: 'couch-arena', room: 'ZHCEU' })
    expect(ca).toMatchObject({ ok: true, value: { phones: 4, capacity: 4, appLabel: 'Couch Arena' } })
  })

  it('takes the room from a pasted phone link', () => {
    const r = parseRunOptions({ app: 'stage-pulse', room: 'http://192.168.1.5:5175/?phone=1&room=CDKRX&t=rtc' })
    expect(r).toMatchObject({ ok: true, value: { room: 'CDKRX' } })
  })

  it('takes the room and the key from a presenter link, and keeps the key out of reports', () => {
    const r = parseRunOptions({
      app: 'stage-pulse',
      presenterLink: 'http://localhost:5175/?phone=1&room=CDKRX&t=bc&role=presenter&key=0123456789abcdef01234567',
    })
    expect(r.ok).toBe(true)
    expect(r.value.room).toBe('CDKRX')
    expect(r.value.presenter).toEqual({ role: 'presenter', key: '0123456789abcdef01234567' })
    expect(JSON.stringify(publicOptions(r.value))).not.toContain('0123456789abcdef01234567')
  })

  it('refuses a presenter link for another room', () => {
    const r = parseRunOptions({
      app: 'stage-pulse',
      room: 'ABCDE',
      presenterLink: 'http://localhost:5175/?phone=1&room=CDKRX&role=presenter&key=k',
    })
    expect(r).toEqual({ ok: false, error: 'The presenter link is for room CDKRX, not ABCDE.' })
  })

  it('explains what is wrong in one sentence', () => {
    expect(parseRunOptions({ app: 'stage-pulse' })).toMatchObject({ ok: false, error: expect.stringContaining('room code') })
    expect(parseRunOptions({ app: 'Stage Pulse!', room: 'CDKRX' })).toMatchObject({ ok: false, error: expect.stringContaining('app') })
    expect(parseRunOptions({ app: 'stage-pulse', room: 'CDKRX', phones: 500 })).toMatchObject({ ok: false })
    expect(parseRunOptions({ app: 'stage-pulse', room: 'CDKRX', surprise: 1 })).toMatchObject({ ok: false })
  })
})

describe('summarize', () => {
  it('reports nearest-rank percentiles', () => {
    const s = summarize([5, 1, 4, 2, 3, 6, 7, 8, 9, 10])
    expect(s).toEqual({ count: 10, p50: 5, p95: 10, max: 10, mean: 5.5 })
    expect(summarize([])).toEqual({ count: 0, p50: null, p95: null, max: null, mean: null })
  })
})
