// The command line: what the agent and the skill run, and a handy tool on its own.
import { parseArgs } from 'node:util'
import { formatProgress, formatReport } from './format.mjs'
import { createLiveRun } from './live.mjs'
import { INTENSITIES, KNOWN_APPS, LIMITS, parseRunOptions } from './options.mjs'
import { createStore, resolveDataDir } from './store.mjs'

export const USAGE = `Usage: node bin/chaos.mjs --app <slug> --room <CODE> [options]

Chaos-tests a running ScreenLink room with simulated phones and reports protocol health.

Required:
  --app, -a <slug>          ScreenLink app: ${Object.keys(KNOWN_APPS).join(' or ')} (any slug works)
  --room, -r <CODE>         room code shown on the host screen, or a phone link

Run:
  --phones, -n <n>          simulated phones, ${LIMITS.phones[0]}-${LIMITS.phones[1]} (default: 8, or 4 for couch-arena)
  --duration, -d <seconds>  length of the chaos window, ${LIMITS.durationSec[0]}-${LIMITS.durationSec[1]} (default 60)
  --intensity, -i <level>   ${INTENSITIES.join(' | ')} (default rowdy)
  --seed <n>                replay a chaos plan
  --presenter-link <url>    Stage Pulse presenter link: the harness opens a poll and Q&A itself
  --no-takeover             skip second-connection takeovers
  --no-stalls               skip silent stalls

Bounds:
  --rtt-p95 <ms>            heartbeat round trip p95 (default 250)
  --rtt-max <ms>            heartbeat round trip max (default 1500)
  --rejoin-p95 <ms>         redial to restored seat p95 (default 8000)

Pairing server (default: PeerJS's free public broker, as ScreenLink apps use):
  --broker-host <host>  --broker-port <port>  --broker-path <path>  --broker-key <key>  --broker-insecure

Output:
  --json                    print the final report as JSON
  --save-dir <dir>          save the report under <dir>/runs (the dashboard reads it from there)
  --quiet                   no progress lines on stderr
  --help, -h

Exit code: 0 pass, 1 fail, 2 could not run, 130 stopped.`

const num = (v) => (v === undefined ? undefined : Number(v))

export function optionsFromArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      app: { type: 'string', short: 'a' },
      room: { type: 'string', short: 'r' },
      phones: { type: 'string', short: 'n' },
      duration: { type: 'string', short: 'd' },
      intensity: { type: 'string', short: 'i' },
      seed: { type: 'string' },
      'presenter-link': { type: 'string' },
      'no-takeover': { type: 'boolean' },
      'no-stalls': { type: 'boolean' },
      'rtt-p95': { type: 'string' },
      'rtt-max': { type: 'string' },
      'rejoin-p95': { type: 'string' },
      'broker-host': { type: 'string' },
      'broker-port': { type: 'string' },
      'broker-path': { type: 'string' },
      'broker-key': { type: 'string' },
      'broker-insecure': { type: 'boolean' },
      json: { type: 'boolean' },
      'save-dir': { type: 'string' },
      quiet: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const bounds = Object.fromEntries(
    [
      ['rttP95Ms', num(values['rtt-p95'])],
      ['rttMaxMs', num(values['rtt-max'])],
      ['rejoinP95Ms', num(values['rejoin-p95'])],
    ].filter(([, v]) => v !== undefined),
  )
  const broker = Object.fromEntries(
    [
      ['host', values['broker-host']],
      ['port', num(values['broker-port'])],
      ['path', values['broker-path']],
      ['key', values['broker-key']],
      ['secure', values['broker-insecure'] ? false : undefined],
    ].filter(([, v]) => v !== undefined),
  )
  const input = {
    app: values.app ?? '',
    room: values.room,
    phones: num(values.phones),
    durationSec: num(values.duration),
    intensity: values.intensity,
    seed: num(values.seed),
    presenterLink: values['presenter-link'],
    takeover: values['no-takeover'] ? false : undefined,
    stalls: values['no-stalls'] ? false : undefined,
    ...(Object.keys(bounds).length ? { bounds } : {}),
    ...(Object.keys(broker).length ? { broker } : {}),
  }
  for (const k of Object.keys(input)) if (input[k] === undefined) delete input[k]
  return { values, input }
}

export async function main(argv = process.argv.slice(2), { stdout = process.stdout, stderr = process.stderr, env = process.env } = {}) {
  let parsedArgs
  try {
    parsedArgs = optionsFromArgs(argv)
  } catch (err) {
    stderr.write(`${err.message}\n\n${USAGE}\n`)
    return 2
  }
  const { values, input } = parsedArgs
  if (values.help) {
    stdout.write(`${USAGE}\n`)
    return 0
  }
  const parsed = parseRunOptions(input)
  if (!parsed.ok) {
    stderr.write(`${parsed.error}\n\n${USAGE}\n`)
    return 2
  }
  const options = parsed.value
  const dataDir = values['save-dir'] ?? resolveDataDir(env)
  const store = dataDir ? createStore(dataDir) : null
  const say = (line) => {
    if (!values.quiet) stderr.write(`${line}\n`)
  }

  let lastPhase = null
  let lastProgress = 0
  let seenEvents = 0
  const { run, flush } = createLiveRun(options, {
    source: 'cli',
    store,
    onUpdate: (s) => {
      if (s.phase !== lastPhase) {
        lastPhase = s.phase
        say(`phase: ${s.phase}`)
      }
      // Failures as they happen, so an agent watching the stream can react early.
      const fresh = s.events.filter((e) => e.t >= seenEvents && e.level === 'fail')
      for (const e of fresh) say(`  FAIL ${e.phone ? `${e.phone}: ` : ''}${e.text}`)
      if (s.events.length > 0) seenEvents = s.events[s.events.length - 1].t + 1
      if (Date.now() - lastProgress > 10_000) {
        lastProgress = Date.now()
        say(formatProgress(s))
      }
    },
  })
  say(
    `ScreenLink chaos harness: ${options.phones} phones -> ${options.appLabel} room ${options.room}, ${options.durationSec}s ${options.intensity} chaos, seed ${options.seed}`,
  )
  if (store) say(`report: ${store.dir}`)

  let interrupted = false
  const onSignal = () => {
    if (interrupted) process.exit(130)
    interrupted = true
    say('stopping: the phones are leaving the room (Ctrl+C again to quit at once)')
    run.stop()
  }
  process.once('SIGINT', onSignal)
  const stopPoll = store
    ? setInterval(() => {
        if (store.stopRequested(run.id)) {
          say('stop requested from the dashboard')
          run.stop()
        }
      }, 1_000)
    : null

  const report = await run.start()
  clearInterval(stopPoll)
  process.removeListener('SIGINT', onSignal)
  await flush()
  if (store) {
    await store.clearStop(run.id).catch(() => {})
    await store.prune().catch(() => {})
  }
  stdout.write(values.json ? `${JSON.stringify(report, null, 2)}\n` : `${formatReport(report)}\n`)
  if (report.verdict === 'pass') return 0
  if (report.verdict === 'fail') return 1
  if (report.verdict === 'stopped') return 130
  return 2
}
