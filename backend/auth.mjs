// Verifies that a request came through the Kiro Crew gateway.
//
// The gateway signs every request it forwards to an app backend with the app's own secret
// (KIROCREW_PROXY_SECRET), see kiro_crew/apps/proxy_auth.py:
//
//   X-KiroCrew-Proxy:       <ts>:<hex hmac_sha256(secret, "<ts>:<METHOD>:<target>:<sha256hex(body)>")>
//   X-KiroCrew-Proxy-Nonce: <32 lowercase hex>
//   X-KiroCrew-Proxy-V2:    <ts>:<hex hmac_sha256(secret, "v2:<ts>:<nonce>:<METHOD>:<target>:<sha256hex(body)>")>
//
// `target` is the request-target exactly as received (path plus query). Without this check any
// local process could call the backend directly and start runs against someone's room.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export const MAX_SKEW_SECONDS = 60
const NONCE = /^[0-9a-f]{32}$/
const TS = /^[0-9]{1,12}$/

const sha256hex = (body) => createHash('sha256').update(body ?? Buffer.alloc(0)).digest('hex')
const hmacHex = (secret, message) => createHmac('sha256', secret).update(message, 'utf8').digest('hex')

function safeEqual(expected, given) {
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(String(given), 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

function splitHeader(value) {
  if (typeof value !== 'string') return null
  const i = value.indexOf(':')
  if (i <= 0) return null
  const ts = value.slice(0, i)
  const sig = value.slice(i + 1)
  return TS.test(ts) && sig ? { ts, sig } : null
}

const fresh = (ts, nowSeconds) => Math.abs(nowSeconds - Number(ts)) <= MAX_SKEW_SECONDS

export function signV1(secret, { ts, method, target, body }) {
  return `${ts}:${hmacHex(secret, `${ts}:${method}:${target}:${sha256hex(body)}`)}`
}

export function signV2(secret, { ts, nonce, method, target, body }) {
  return `${ts}:${hmacHex(secret, `v2:${ts}:${nonce}:${method}:${target}:${sha256hex(body)}`)}`
}

/** Remembers each accepted v2 nonce until its freshness window closes. */
export class ReplayCache {
  constructor(maxEntries = 4_096) {
    this.maxEntries = maxEntries
    this.seen = new Map()
  }

  accept(nonce, expiresAt, now) {
    for (const [key, expiry] of this.seen) if (expiry < now) this.seen.delete(key)
    if (this.seen.has(nonce) || this.seen.size >= this.maxEntries) return false
    this.seen.set(nonce, expiresAt)
    return true
  }
}

/**
 * @param {object} p
 * @param {string} p.secret
 * @param {Record<string, string|string[]|undefined>} p.headers  lower-cased, as Node gives them
 * @param {string} p.method
 * @param {string} p.target
 * @param {Buffer} p.body
 * @param {ReplayCache} p.replay
 * @param {number} [p.nowSeconds]
 * @returns {boolean}
 */
export function verifyGatewayRequest({ secret, headers, method, target, body, replay, nowSeconds = Date.now() / 1000 }) {
  if (!secret) return false
  const v1 = splitHeader(headers['x-kirocrew-proxy'])
  if (!v1 || !fresh(v1.ts, nowSeconds)) return false
  if (!safeEqual(signV1(secret, { ts: v1.ts, method, target, body }).slice(v1.ts.length + 1), v1.sig)) return false

  // The replay-proof v2 signature, when the gateway sends one (every current gateway does).
  const nonce = headers['x-kirocrew-proxy-nonce']
  const v2header = headers['x-kirocrew-proxy-v2']
  if (nonce === undefined && v2header === undefined) return true
  const v2 = splitHeader(v2header)
  if (typeof nonce !== 'string' || !NONCE.test(nonce) || !v2 || !fresh(v2.ts, nowSeconds)) return false
  if (!safeEqual(signV2(secret, { ts: v2.ts, nonce, method, target, body }).slice(v2.ts.length + 1), v2.sig)) return false
  return replay.accept(nonce, Number(v2.ts) + MAX_SKEW_SECONDS, nowSeconds)
}
