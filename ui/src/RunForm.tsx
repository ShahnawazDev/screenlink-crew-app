import { Btn, Card, CardTitle, Input, SegmentedControl } from '@kirocrew/app-sdk/ui'
import { useState } from 'react'
import { cleanRoom, roomLooksValid } from './format'
import type { Defaults, Intensity, StartRequest } from './types'

const FORM_KEY = 'slch:form:v1'
const OTHER = 'other'

interface Saved {
  app: string
  customApp: string
  room: string
  phones: string
  duration: string
  intensity: Intensity
}

function loadSaved(): Partial<Saved> {
  try {
    return JSON.parse(localStorage.getItem(FORM_KEY) ?? '{}') as Partial<Saved>
  } catch {
    return {}
  }
}

const INTENSITY_LABEL: Record<Intensity, { label: string; tooltip: string }> = {
  gentle: { label: 'Gentle', tooltip: 'About 2 drops per phone per minute' },
  rowdy: { label: 'Rowdy', tooltip: 'About 4 drops and 1.5 bursts per phone per minute' },
  brutal: { label: 'Brutal', tooltip: 'About 8 drops and 3 bursts per phone per minute' },
}

export function RunForm({
  defaults,
  busy,
  onStart,
  compact = false,
}: {
  defaults: Defaults
  busy: boolean
  onStart: (req: StartRequest) => void
  /** Beside a report: the person has run one before, so the long explanations step aside. */
  compact?: boolean
}) {
  const saved = loadSaved()
  const appKeys = Object.keys(defaults.apps)
  const [app, setApp] = useState(saved.app && (appKeys.includes(saved.app) || saved.app === OTHER) ? saved.app : appKeys[0] ?? OTHER)
  const [customApp, setCustomApp] = useState(saved.customApp ?? '')
  const [room, setRoom] = useState(saved.room ?? '')
  const [phones, setPhones] = useState(saved.phones ?? '')
  const [duration, setDuration] = useState(saved.duration ?? '60')
  const [intensity, setIntensity] = useState<Intensity>(saved.intensity ?? 'rowdy')
  const [presenterLink, setPresenterLink] = useState('')
  const [seed, setSeed] = useState('')
  const [takeover, setTakeover] = useState(true)
  const [stalls, setStalls] = useState(true)
  const [rttP95, setRttP95] = useState('')
  const [rejoinP95, setRejoinP95] = useState('')

  const slug = app === OTHER ? customApp.trim().toLowerCase() : app
  const known = defaults.apps[slug]
  const phonesValue = phones === '' ? (known?.defaultPhones ?? 6) : Number(phones)
  const [minPhones, maxPhones] = defaults.limits.phones
  const [minDuration, maxDuration] = defaults.limits.durationSec
  const durationValue = Number(duration)
  const problems: string[] = []
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)) problems.push('Name the ScreenLink app (its slug, such as stage-pulse).')
  if (!roomLooksValid(room)) problems.push('Type the room code shown on the big screen.')
  if (!Number.isInteger(phonesValue) || phonesValue < minPhones || phonesValue > maxPhones) {
    problems.push(`Phones must be ${minPhones} to ${maxPhones}.`)
  }
  if (!Number.isInteger(durationValue) || durationValue < minDuration || durationValue > maxDuration) {
    problems.push(`Duration must be ${minDuration} to ${maxDuration} seconds.`)
  }

  function submit() {
    if (problems.length > 0 || busy) return
    try {
      localStorage.setItem(FORM_KEY, JSON.stringify({ app, customApp, room, phones, duration, intensity } satisfies Saved))
    } catch {
      // storage is a convenience
    }
    const bounds = {
      ...(rttP95 ? { rttP95Ms: Number(rttP95) } : {}),
      ...(rejoinP95 ? { rejoinP95Ms: Number(rejoinP95) } : {}),
    }
    onStart({
      app: slug,
      room,
      phones: phonesValue,
      durationSec: durationValue,
      intensity,
      ...(presenterLink.trim() && slug === 'stage-pulse' ? { presenterLink: presenterLink.trim() } : {}),
      ...(seed.trim() ? { seed: Number(seed) } : {}),
      ...(takeover ? {} : { takeover: false }),
      ...(stalls ? {} : { stalls: false }),
      ...(Object.keys(bounds).length ? { bounds } : {}),
    })
  }

  const segments = [
    ...appKeys.map((key) => ({ key, label: defaults.apps[key]!.label })),
    { key: OTHER, label: 'Other app' },
  ]

  return (
    <Card>
      <CardTitle>New chaos run</CardTitle>
      <form
        className="slch-form"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="slch-field is-wide">
          <span className="slch-label" id="slch-app-label">
            ScreenLink app
          </span>
          <SegmentedControl segments={segments} value={app} onChange={setApp} ariaLabel="ScreenLink app" collapse={false} />
          {app === OTHER ? (
            <Input
              aria-label="App slug"
              placeholder="app slug, e.g. my-quiz"
              value={customApp}
              onChange={(e) => setCustomApp(e.target.value)}
            />
          ) : null}
        </div>
        <label className="slch-field">
          <span className="slch-label">Room code</span>
          <Input
            value={room}
            onChange={(e) => setRoom(cleanRoom(e.target.value))}
            placeholder="e.g. CDKRX"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={compact ? undefined : 'slch-room-hint'}
          />
        </label>
        <label className="slch-field">
          <span className="slch-label">Phones</span>
          <Input
            type="number"
            min={minPhones}
            max={maxPhones}
            value={phones}
            placeholder={String(known?.defaultPhones ?? 6)}
            onChange={(e) => setPhones(e.target.value)}
          />
        </label>
        <label className="slch-field">
          <span className="slch-label">Chaos for (seconds)</span>
          <Input type="number" min={minDuration} max={maxDuration} value={duration} onChange={(e) => setDuration(e.target.value)} />
        </label>
        <div className="slch-field">
          <span className="slch-label">Chaos level</span>
          <SegmentedControl
            segments={defaults.intensities.map((key) => ({ key, ...INTENSITY_LABEL[key] }))}
            value={intensity}
            onChange={setIntensity}
            ariaLabel="Chaos level"
            collapse={false}
          />
        </div>
        {compact ? null : (
          <p className="slch-hint slch-field is-wide" id="slch-room-hint">
            {known
              ? `${known.label} holds ${known.seats} seats; phones past that get ROOM_FULL, which the run expects. `
              : ''}
            Keep the host screen visible in its own window: browsers slow down timers in hidden tabs.
          </p>
        )}
        {slug === 'stage-pulse' ? (
          <label className="slch-field is-wide">
            <span className="slch-label">Presenter link (optional)</span>
            <Input
              value={presenterLink}
              onChange={(e) => setPresenterLink(e.target.value)}
              placeholder="lets the harness open a poll and Q&A itself"
              autoComplete="off"
              spellCheck={false}
            />
            {compact ? null : (
              <span className="slch-hint">
                On the Stage Pulse screen, choose Open Presenter Phone and copy the address of the window it opens. Without
                it, press P (poll) and Q (Q&A) on the big screen during the run so the duplicate-vote check has ballots to
                test.
              </span>
            )}
          </label>
        ) : null}
        {slug === 'couch-arena' && !compact ? (
          <p className="slch-hint slch-field is-wide">
            Couch Arena opens its vote after each 45-second race. The phones pick colors and ready up on their own, so run for
            at least 75 seconds to reach a vote.
          </p>
        ) : null}
        <details className="slch-details">
          <summary>Advanced</summary>
          <div className="slch-form">
            <label className="slch-field">
              <span className="slch-label">Seed (replays a plan)</span>
              <Input type="number" min={0} value={seed} placeholder="random" onChange={(e) => setSeed(e.target.value)} />
            </label>
            <label className="slch-field">
              <span className="slch-label">Heartbeat p95 bound (ms)</span>
              <Input type="number" min={1} value={rttP95} placeholder={String(defaults.bounds.rttP95Ms)} onChange={(e) => setRttP95(e.target.value)} />
            </label>
            <label className="slch-field">
              <span className="slch-label">Rejoin p95 bound (ms)</span>
              <Input
                type="number"
                min={1}
                value={rejoinP95}
                placeholder={String(defaults.bounds.rejoinP95Ms)}
                onChange={(e) => setRejoinP95(e.target.value)}
              />
            </label>
            <label className="slch-checkbox">
              <input type="checkbox" checked={takeover} onChange={(e) => setTakeover(e.target.checked)} />
              Seat takeovers (second connection)
            </label>
            <label className="slch-checkbox">
              <input type="checkbox" checked={stalls} onChange={(e) => setStalls(e.target.checked)} />
              Silent stalls
            </label>
          </div>
        </details>
        <div className="slch-actions">
          <Btn primary type="submit" disabled={problems.length > 0} busy={busy}>
            Start chaos run
          </Btn>
          <span className="slch-hint">{problems[0] ?? `Phones connect through ${defaults.broker}, the pairing server ScreenLink apps use.`}</span>
        </div>
      </form>
    </Card>
  )
}
