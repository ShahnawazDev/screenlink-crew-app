// The app backend Kiro Crew starts (`backend.entryPoint` in app.json). It binds loopback only,
// on the port the gateway assigns (PORT), and refuses any /api request the gateway did not sign.
//
// Local development without Kiro Crew: `npm run dev:backend` (adds --dev: no signature check,
// port 5491, reports under ./data).
import http from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLiveRun } from '../harness/live.mjs'
import { createStore, resolveDataDir } from '../harness/store.mjs'
import { createApp } from './app.mjs'

const appRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const dev = process.argv.includes('--dev')
const port = Number(process.env.PORT || (dev ? 5491 : 0))
const secret = process.env.KIROCREW_PROXY_SECRET ?? ''

if (!secret && !dev) {
  console.warn('[chaos-harness] KIROCREW_PROXY_SECRET is not set: every /api request will be refused. Use --dev to develop locally.')
}

const store = createStore(resolveDataDir(process.env, join(appRoot, 'data')))
const app = createApp({
  secret,
  dev,
  store,
  startRun: (options) => createLiveRun(options, { source: 'panel', store }),
})

const server = http.createServer((req, res) => {
  app.handle(req, res)
})
server.keepAliveTimeout = 5_000

server.listen({ port, host: '127.0.0.1' }, () => {
  const address = server.address()
  console.log(`[chaos-harness] listening on http://127.0.0.1:${address.port}${dev ? ' (dev mode: no gateway signature check)' : ''}`)
  console.log(`[chaos-harness] reports in ${store.dir}`)
})

let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  // Let the phones of a live run leave the room, so the host frees their seats at once.
  await app.shutdown().catch(() => {})
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1_500).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
