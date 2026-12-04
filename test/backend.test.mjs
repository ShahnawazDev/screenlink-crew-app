import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../backend/app.mjs'
import { ReplayCache, signV1, signV2, verifyGatewayRequest } from '../backend/auth.mjs'
import { createRun } from '../harness/run.mjs'
import { createStore } from '../harness/store.mjs'
import { createFakeNetwork } from './support/fake-net.mjs'
import { FakeRoom } from './support/fake-room.mjs'
import { FAST } from './support/fixtures.mjs'

const SECRET = 'test-secret-not-a-real-one'

describe('verifyGatewayRequest', () => {
  const base = { method: 'POST', target: '/api/runs?x=1', body: Buffer.from('{"a":1}') }
  const now = 1_800_000_000
  const headersFor = (over = {}) => {
    const ts = String(over.ts ?? now)
    const nonce = over.nonce ?? '0123456789abcdef0123456789abcdef'
    return {
      'x-kirocrew-proxy': signV1(SECRET, { ...base, ts, ...over.v1 }),
      'x-kirocrew-proxy-nonce': nonce,
      'x-kirocrew-proxy-v2': signV2(SECRET, { ...base, ts, nonce, ...over.v2 }),
    }
  }
  const verify = (headers, over = {}) =>
    verifyGatewayRequest({ secret: SECRET, headers, ...base, replay: new ReplayCache(), nowSeconds: now, ...over })

  it('accepts a request the gateway signed', () => {
    expect(verify(headersFor())).toBe(true)
  })

  it('accepts a v1-only signature from an older gateway', () => {
    expect(verify({ 'x-kirocrew-proxy': headersFor()['x-kirocrew-proxy'] })).toBe(true)
  })

  it('refuses a missing, stale, or mismatched signature', () => {
    expect(verify({})).toBe(false)
    expect(verify(headersFor({ ts: now - 120 }))).toBe(false)
    expect(verify(headersFor(), { body: Buffer.from('{"a":2}') })).toBe(false)
    expect(verify(headersFor(), { target: '/api/runs?x=2' })).toBe(false)
    expect(verify(headersFor(), { method: 'GET' })).toBe(false)
    expect(verify(headersFor(), { secret: 'another-secret' })).toBe(false)
    expect(verify(headersFor(), { secret: '' })).toBe(false)
    expect(verify({ ...headersFor(), 'x-kirocrew-proxy-nonce': 'not-hex' })).toBe(false)
  })

  it('accepts each v2 nonce once', () => {
    const replay = new ReplayCache()
    const headers = headersFor()
    expect(verify(headers, { replay })).toBe(true)
    expect(verify(headers, { replay })).toBe(false)
  })
})

describe('backend routes', () => {
  let dir
  let server
  let port
  let room
  const call = (method, target, body, { sign = true } = {}) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body))
      const ts = String(Math.floor(Date.now() / 1000))
      const headers = { 'content-type': 'application/json', 'content-length': payload.length }
      if (sign) headers['x-kirocrew-proxy'] = signV1(SECRET, { ts, method, target, body: payload })
      const req = http.request({ host: '127.0.0.1', port, method, path: target, headers }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }))
      })
      req.on('error', reject)
      req.end(payload)
    })

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'chaos-backend-'))
    const store = createStore(dir)
    room = new FakeRoom()
    setTimeout(() => room.openPoll('poll-1'), 300)
    const net = createFakeNetwork(room)
    const app = createApp({
      secret: SECRET,
      store,
      log: {},
      // A real run, but over the in-memory network and with fast timing.
      startRun: (options) => {
        let saving = Promise.resolve()
        const run = createRun(
          { ...options, durationSec: 3 },
          { dialerFor: net.dialerFor, timing: FAST, onUpdate: (s) => (saving = saving.then(() => store.save(s))) },
        )
        return { run, flush: () => saving }
      },
    })
    server = http.createServer(app.handle)
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })

  afterAll(() => {
    server?.close()
    room?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('answers the unsigned health probe', async () => {
    expect(await call('GET', '/health', undefined, { sign: false })).toEqual({ status: 200, body: { ok: true } })
  })

  it('refuses an unsigned API call', async () => {
    const r = await call('GET', '/api/status', undefined, { sign: false })
    expect(r.status).toBe(401)
  })

  it('refuses bad options with a sentence', async () => {
    const r = await call('POST', '/api/runs', { app: 'stage-pulse', room: 'NO' })
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/room code/)
  })

  it('runs one chaos run at a time, live, then keeps its report', async () => {
    const started = await call('POST', '/api/runs', { app: 'stage-pulse', room: 'ABCDE', phones: 3, durationSec: 20 })
    expect(started.status).toBe(202)
    const id = started.body.id
    const second = await call('POST', '/api/runs', { app: 'stage-pulse', room: 'ABCDE' })
    expect(second.status).toBe(409)

    const live = await call('GET', '/api/status')
    expect(live.status).toBe(200)
    expect(live.body.current?.id).toBe(id)
    expect(live.body.defaults.apps['stage-pulse'].label).toBe('Stage Pulse')

    let report
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 200))
      const s = await call('GET', '/api/status')
      if (!s.body.current) {
        report = (await call('GET', `/api/runs/${id}`)).body
        break
      }
    }
    expect(report?.phase).toBe('finished')
    expect(report.verdict).toBe('pass')
    const after = await call('GET', '/api/status')
    expect(after.body.runs[0]).toMatchObject({ id, verdict: 'pass', source: 'panel' })
    expect((await call('GET', '/api/runs/run-20000101-000000-zzzz')).status).toBe(404)
    expect((await call('POST', `/api/runs/${id}/stop`)).status).toBe(409)
  })
})
