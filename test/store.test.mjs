import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { STALE_MS, createStore, resolveDataDir, summaryOf } from '../harness/store.mjs'

const dirs = []
const tempStore = () => {
  const dir = mkdtempSync(join(tmpdir(), 'chaos-store-'))
  dirs.push(dir)
  return createStore(dir)
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const snap = (id, over = {}) => ({ id, phase: 'finished', verdict: 'pass', updatedAt: Date.now(), options: { durationSec: 60 }, ...over })

describe('store', () => {
  it('saves, lists newest first, and reads back', async () => {
    const store = tempStore()
    await store.save(snap('run-20260101-100000-aaaa'))
    await store.save(snap('run-20260101-110000-bbbb'))
    await store.save(snap('run-20260101-110000-bbbb', { verdict: 'fail' }))
    const list = await store.list()
    expect(list.map((s) => s.id)).toEqual(['run-20260101-110000-bbbb', 'run-20260101-100000-aaaa'])
    expect((await store.read('run-20260101-110000-bbbb')).verdict).toBe('fail')
  })

  it('refuses ids that are not run ids', async () => {
    const store = tempStore()
    expect(await store.read('../../etc/passwd')).toBeNull()
    await expect(store.save(snap('../escape'))).rejects.toThrow(/not a run id/)
    await expect(store.requestStop('x')).rejects.toThrow(/not a run id/)
  })

  it('passes a stop request to the process running a report', async () => {
    const store = tempStore()
    const id = 'run-20260101-100000-cccc'
    expect(store.stopRequested(id)).toBe(false)
    await store.requestStop(id)
    expect(store.stopRequested(id)).toBe(true)
    await store.clearStop(id)
    expect(store.stopRequested(id)).toBe(false)
  })

  it('keeps only the newest reports', async () => {
    const store = tempStore()
    for (let i = 0; i < 5; i++) await store.save(snap(`run-20260101-10000${i}-aaaa`))
    await store.prune(2)
    expect((await store.list()).map((s) => s.id)).toEqual(['run-20260101-100004-aaaa', 'run-20260101-100003-aaaa'])
  })

  it('marks a live report nobody updates as abandoned', () => {
    const old = snap('run-20260101-100000-dddd', { phase: 'chaos', verdict: 'running', updatedAt: Date.now() - STALE_MS - 1 })
    expect(summaryOf(old)).toMatchObject({ phase: 'abandoned', verdict: 'error' })
  })

  it('finds the Kiro Crew data dir', () => {
    expect(resolveDataDir({ KIROCREW_APP_DATA_DIR: '/x' })).toBe('/x')
    expect(resolveDataDir({ KIROCREW_HOME: '/home/k', KIROCREW_APP_NAME: 'app' })).toBe(join('/home/k', 'apps', 'app', 'data'))
    expect(resolveDataDir({}, '/fallback')).toBe('/fallback')
  })
})
