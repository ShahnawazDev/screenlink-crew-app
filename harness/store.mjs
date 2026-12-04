// Run reports on disk: one JSON file per run under `<data dir>/runs`, rewritten while the run is
// live. The dashboard backend and the CLI both write here, so a run the agent starts from a
// terminal shows up on the dashboard too.
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const RUN_ID = /^run-\d{8}-\d{6}-[a-z0-9]{4}$/
/** A live report not rewritten for this long belongs to a process that died. */
export const STALE_MS = 15_000
export const KEEP_RUNS = 30

const LIVE_PHASES = new Set(['connecting', 'chaos', 'settling'])

/** Where Kiro Crew keeps this app's data, or `fallback` outside Kiro Crew. */
export function resolveDataDir(env = process.env, fallback = null) {
  if (env.KIROCREW_APP_DATA_DIR) return env.KIROCREW_APP_DATA_DIR
  if (env.KIROCREW_APP_DATA) return env.KIROCREW_APP_DATA
  if (env.KIROCREW_HOME && env.KIROCREW_APP_NAME) return join(env.KIROCREW_HOME, 'apps', env.KIROCREW_APP_NAME, 'data')
  return fallback
}

export const isLive = (s, now = Date.now()) => LIVE_PHASES.has(s.phase) && now - (s.updatedAt ?? 0) <= STALE_MS
export const isAbandoned = (s, now = Date.now()) => LIVE_PHASES.has(s.phase) && now - (s.updatedAt ?? 0) > STALE_MS

/** The fields the run history needs. */
export function summaryOf(s, now = Date.now()) {
  return {
    id: s.id,
    source: s.source,
    app: s.app,
    appLabel: s.appLabel,
    room: s.room,
    phase: isAbandoned(s, now) ? 'abandoned' : s.phase,
    verdict: isAbandoned(s, now) ? 'error' : s.verdict,
    error: isAbandoned(s, now) ? 'The process running this report stopped updating it.' : s.error,
    startedAt: s.startedAt,
    updatedAt: s.updatedAt,
    endedAt: s.endedAt,
    counts: s.counts,
    durationSec: s.options?.durationSec ?? null,
    phones: s.options?.phones ?? null,
    intensity: s.options?.intensity ?? null,
    rttP95: s.metrics?.rtt?.p95 ?? null,
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function createStore(dir) {
  const runsDir = join(dir, 'runs')
  const fileOf = (id) => {
    if (!RUN_ID.test(id)) throw new Error(`not a run id: ${id}`)
    return join(runsDir, `${id}.json`)
  }
  // The dashboard polls every second while a run is live; parse a report again only when it changed.
  const cache = new Map()

  return {
    dir: runsDir,

    async save(snapshot) {
      await mkdir(runsDir, { recursive: true })
      const file = fileOf(snapshot.id)
      const tmp = `${file}.${process.pid}.tmp`
      const body = JSON.stringify(snapshot)
      await writeFile(tmp, body)
      try {
        await rename(tmp, file)
      } catch {
        // Windows refuses to replace a file another process is reading; try once more, then write in place.
        await sleep(60)
        try {
          await rename(tmp, file)
        } catch {
          await writeFile(file, body)
          await rm(tmp, { force: true })
        }
      }
    },

    async read(id) {
      if (!RUN_ID.test(id)) return null
      const file = fileOf(id)
      try {
        const info = await stat(file)
        const hit = cache.get(id)
        if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) return hit.snapshot
        const snapshot = JSON.parse(await readFile(file, 'utf8'))
        cache.set(id, { mtimeMs: info.mtimeMs, size: info.size, snapshot })
        return snapshot
      } catch {
        cache.delete(id)
        return null
      }
    },

    /** Newest first. Unreadable files are skipped. */
    async list(limit = 20) {
      let names
      try {
        names = await readdir(runsDir)
      } catch {
        return []
      }
      const ids = names
        .filter((n) => n.endsWith('.json'))
        .map((n) => n.slice(0, -5))
        .filter((id) => RUN_ID.test(id))
        .sort()
        .reverse()
        .slice(0, limit)
      const out = []
      for (const id of ids) {
        const s = await this.read(id)
        if (s) out.push(s)
      }
      return out
    },

    /** Asks the process running `id` (the CLI) to stop: it polls for this file. */
    async requestStop(id) {
      if (!RUN_ID.test(id)) throw new Error(`not a run id: ${id}`)
      await mkdir(runsDir, { recursive: true })
      await writeFile(join(runsDir, `${id}.stop`), String(Date.now()))
    },

    stopRequested(id) {
      return RUN_ID.test(id) && existsSync(join(runsDir, `${id}.stop`))
    },

    async clearStop(id) {
      if (RUN_ID.test(id)) await rm(join(runsDir, `${id}.stop`), { force: true })
    },

    /** Keeps the newest `keep` reports. */
    async prune(keep = KEEP_RUNS) {
      let names
      try {
        names = await readdir(runsDir)
      } catch {
        return
      }
      const ids = names
        .filter((n) => n.endsWith('.json'))
        .map((n) => n.slice(0, -5))
        .filter((id) => RUN_ID.test(id))
        .sort()
      for (const id of ids.slice(0, Math.max(0, ids.length - keep))) {
        cache.delete(id)
        await rm(join(runsDir, `${id}.json`), { force: true })
        await rm(join(runsDir, `${id}.stop`), { force: true })
      }
    },
  }
}
