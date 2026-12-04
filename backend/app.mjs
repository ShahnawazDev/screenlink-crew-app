// The backend's routes. Every /api route is reached through the Kiro Crew gateway, which signs
// each request; /health stays unsigned because the gateway probes it directly.
//
//   GET  /health                 liveness
//   GET  /api/status             the live run (if any), recent runs, form defaults
//   GET  /api/runs/:id           one full report
//   POST /api/runs               start a run (one at a time)
//   POST /api/runs/:id/stop      stop a run (ours, or a CLI run through its stop file)
import { DEFAULT_BOUNDS, INTENSITIES, KNOWN_APPS, LIMITS, PUBLIC_BROKER, parseRunOptions } from '../harness/options.mjs'
import { RUN_ID, isLive, summaryOf } from '../harness/store.mjs'
import { ReplayCache, verifyGatewayRequest } from './auth.mjs'

const MAX_BODY_BYTES = 16 * 1024

const DEFAULTS = Object.freeze({
  apps: KNOWN_APPS,
  intensities: INTENSITIES,
  limits: LIMITS,
  bounds: DEFAULT_BOUNDS,
  broker: PUBLIC_BROKER.host,
})

function send(res, status, body) {
  const json = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(json)
}

const fail = (res, status, error, code) => send(res, status, { error, ...(code ? { code } : {}) })

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('request body too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/**
 * @param {object} p
 * @param {string} p.secret           KIROCREW_PROXY_SECRET; empty refuses every /api request unless `dev`
 * @param {boolean} [p.dev]           local development: skip the gateway signature
 * @param {ReturnType<import('../harness/store.mjs').createStore>} p.store
 * @param {(options: object) => { run: object, flush: () => Promise<void> }} p.startRun
 */
export function createApp({ secret, dev = false, store, startRun, log = console }) {
  const replay = new ReplayCache()
  /** The run this process is executing: `{ run, flush, latest }`. */
  let active = null

  async function statusBody() {
    const now = Date.now()
    const saved = await store.list(20)
    const runs = saved.map((s) => summaryOf(s, now))
    // Our own run first (it is fresher than its file), else a live CLI run found on disk.
    let current = active ? (active.latest ?? active.run.snapshot()) : (saved.find((s) => isLive(s, now)) ?? null)
    if (current && active && current.id === active.run.id) {
      const i = runs.findIndex((r) => r.id === current.id)
      if (i >= 0) runs[i] = summaryOf(current, now)
      else runs.unshift(summaryOf(current, now))
    }
    if (current && !LIVE.has(current.phase)) current = null
    return { current, runs, defaults: DEFAULTS }
  }

  const activeLive = () => active !== null && LIVE.has(active.run.phase)

  async function startRunRoute(body) {
    if (activeLive()) return [409, { error: 'A chaos run is already going. Stop it or wait for it to finish.', code: 'run_active' }]
    let input
    try {
      input = body.length === 0 ? {} : JSON.parse(body.toString('utf8'))
    } catch {
      return [400, { error: 'The request body is not valid JSON.', code: 'bad_json' }]
    }
    const parsed = parseRunOptions(input)
    if (!parsed.ok) return [400, { error: parsed.error, code: 'bad_options' }]
    const { run, flush } = startRun(parsed.value)
    const entry = { run, flush, latest: null }
    active = entry
    log.info?.(`chaos run ${run.id} started: ${parsed.value.app} room ${parsed.value.room}, ${parsed.value.phones} phones`)
    run
      .start()
      .then(async (report) => {
        entry.latest = report
        await flush()
        await store.prune().catch(() => {})
        log.info?.(`chaos run ${run.id} finished: ${report.verdict}`)
      })
      .catch((err) => log.error?.(`chaos run ${run.id} crashed: ${err?.message ?? err}`))
      .finally(() => {
        if (active === entry) active = null
      })
    return [202, { id: run.id }]
  }

  async function stopRoute(id) {
    if (active && active.run.id === id) {
      if (!activeLive()) return [409, { error: 'That run has already ended.', code: 'run_ended' }]
      active.run.stop()
      return [202, { id, stopping: true }]
    }
    const s = await store.read(id)
    if (!s) return [404, { error: 'No run with that id.', code: 'not_found' }]
    if (!isLive(s)) return [409, { error: 'That run has already ended.', code: 'run_ended' }]
    await store.requestStop(id)
    return [202, { id, stopping: true }]
  }

  async function route(method, path, body) {
    if (path === '/api/status') {
      if (method !== 'GET') return [405, { error: 'Use GET.' }]
      return [200, await statusBody()]
    }
    if (path === '/api/runs') {
      if (method !== 'POST') return [405, { error: 'Use POST.' }]
      return startRunRoute(body)
    }
    const match = /^\/api\/runs\/([^/]+)(\/stop)?$/.exec(path)
    if (match && RUN_ID.test(match[1])) {
      const id = match[1]
      if (match[2]) {
        if (method !== 'POST') return [405, { error: 'Use POST.' }]
        return stopRoute(id)
      }
      if (method !== 'GET') return [405, { error: 'Use GET.' }]
      if (active?.run.id === id) return [200, active.latest ?? active.run.snapshot()]
      const s = await store.read(id)
      return s ? [200, s] : [404, { error: 'No run with that id.', code: 'not_found' }]
    }
    return [404, { error: 'Not found.', code: 'not_found' }]
  }

  async function handle(req, res) {
    const target = req.url ?? '/'
    const path = target.split('?')[0]
    try {
      if (path === '/health') return send(res, 200, { ok: true })
      if (!path.startsWith('/api/')) return fail(res, 404, 'Not found.', 'not_found')
      const body = await readBody(req)
      if (!dev) {
        const ok = verifyGatewayRequest({ secret, headers: req.headers, method: req.method ?? 'GET', target, body, replay })
        if (!ok) return fail(res, 401, 'This request did not come through Kiro Crew.', 'unsigned')
      }
      const [status, payload] = await route(req.method ?? 'GET', path, body)
      return send(res, status, payload)
    } catch (err) {
      if (err?.status === 413) return fail(res, 413, 'The request body is too large.', 'too_large')
      log.error?.(`request failed: ${err?.message ?? err}`)
      return fail(res, 500, 'The chaos harness backend hit an internal error.', 'internal')
    }
  }

  return {
    handle,
    get active() {
      return active
    },
    /** Stops the live run and waits (briefly) for its phones to leave the room. */
    async shutdown(timeoutMs = 4_000) {
      const entry = active
      if (!entry) return
      entry.run.stop()
      await Promise.race([entry.run.start().then(() => entry.flush()), new Promise((r) => setTimeout(r, timeoutMs))])
    },
  }
}

const LIVE = new Set(['connecting', 'chaos', 'settling'])
