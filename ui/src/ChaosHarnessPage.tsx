import { useAppApi, useChatLauncher, useNotify } from '@kirocrew/app-sdk'
import { Btn, EmptyState, ErrorNotice, PageHeader } from '@kirocrew/app-sdk/ui'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AGENT_NAME, harnessApi } from './api'
import { isLive } from './format'
import { ChecksCard, EventsCard, HistoryCard, MetricsCard, PhonesCard, VerdictCard } from './Report'
import { RunForm } from './RunForm'
import { CSS } from './styles'
import type { Report, StartRequest, Status } from './types'

const LIVE_POLL_MS = 1_000
const IDLE_POLL_MS = 4_000

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export default function ChaosHarnessPage() {
  const sdkApi = useAppApi()
  const api = useMemo(() => harnessApi(sdkApi), [sdkApi])
  const { openChat } = useChatLauncher()
  const notify = useNotify()

  const [status, setStatus] = useState<Status | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Report | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const liveRef = useRef(false)
  const lastLiveId = useRef<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const s = await api.status()
      setStatus(s)
      setLoadError(null)
      return s
    } catch (e) {
      setLoadError(message(e))
      return null
    }
  }, [api])

  // Poll fast while a run is live, slowly otherwise.
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      const s = await refresh()
      if (!alive) return
      liveRef.current = !!s?.current
      setNow(Date.now())
      timer = setTimeout(tick, liveRef.current ? LIVE_POLL_MS : IDLE_POLL_MS)
    }
    void tick()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [refresh])

  const current = status?.current ?? null

  // When a live run ends, show its final report and say how it went.
  useEffect(() => {
    if (current) {
      lastLiveId.current = current.id
      return
    }
    const ended = lastLiveId.current
    if (!ended) return
    lastLiveId.current = null
    setSelectedId(ended)
    const summary = status?.runs.find((r) => r.id === ended)
    if (summary?.verdict === 'pass') notify('Chaos run passed: the room stayed consistent.', { type: 'success' })
    else if (summary?.verdict === 'fail') notify('Chaos run failed: see the checks for what the host did.', { type: 'error' })
  }, [current, status, notify])

  // With nothing chosen, show the newest report.
  const shownId = current ? current.id : (selectedId ?? status?.runs[0]?.id ?? null)
  const shownUpdatedAt = status?.runs.find((r) => r.id === shownId)?.updatedAt
  useEffect(() => {
    if (current || !shownId) {
      setSelected(null)
      return
    }
    let alive = true
    api
      .report(shownId)
      .then((r) => alive && setSelected(r))
      .catch((e) => alive && setActionError(message(e)))
    return () => {
      alive = false
    }
  }, [api, current, shownId, shownUpdatedAt])

  const report = current ?? (selected && selected.id === shownId ? selected : null)

  async function start(req: StartRequest) {
    setStarting(true)
    setActionError(null)
    try {
      await api.start(req)
      setSelectedId(null)
      await refresh()
    } catch (e) {
      setActionError(message(e))
    } finally {
      setStarting(false)
    }
  }

  async function stop() {
    if (!current) return
    setStopping(true)
    try {
      await api.stop(current.id)
      await refresh()
    } catch (e) {
      setActionError(message(e))
    } finally {
      setStopping(false)
    }
  }

  const askAgent = () =>
    openChat({
      agent: AGENT_NAME,
      message: report
        ? `Chaos-test my ScreenLink room again: ${report.app}, room ${report.room}. Explain any failing check.`
        : 'Chaos-test my ScreenLink room. Ask me for the app and the room code shown on the big screen.',
      autoSend: false,
    })

  return (
    <>
      <style>{CSS}</style>
      <PageHeader
        title="Chaos Harness"
        subtitle="Throw simulated phones at a live ScreenLink room and watch its protocol health."
        actions={<Btn onClick={askAgent}>Ask the chaos agent</Btn>}
      />
      <div className="slch-root">
        {loadError ? <ErrorNotice title="Cannot reach the harness backend" message={loadError} /> : null}
        {actionError ? <ErrorNotice message={actionError} onDismiss={() => setActionError(null)} /> : null}
        {!status ? (
          loadError ? null : <p className="slch-muted">Loading…</p>
        ) : (
          // With a report on screen, the report leads (left) and the form for the next run sits at the
          // top of the right column, so the verdict and checks are above the fold on a laptop.
          <div className={`slch-grid${report ? ' is-split' : ''}`}>
            <div className="slch-stack">
              {report ? (
                <>
                  <VerdictCard report={report} now={now} onStop={stop} stopping={stopping} />
                  <ChecksCard report={report} />
                </>
              ) : (
                <>
                  <RunForm defaults={status.defaults} busy={starting} onStart={start} />
                  <EmptyState
                    icon={<span aria-hidden="true">👻</span>}
                    title="No chaos runs yet"
                    subtitle="Open Couch Arena or Stage Pulse, read the room code off the big screen, and start a run above."
                  />
                </>
              )}
            </div>
            {report ? (
              <div className="slch-stack">
                {current ? null : <RunForm defaults={status.defaults} busy={starting} onStart={start} compact />}
                <MetricsCard report={report} />
                <PhonesCard report={report} />
                <EventsCard report={report} />
                {status.runs.length > 0 ? (
                  <HistoryCard
                    runs={status.runs}
                    selectedId={shownId}
                    now={now}
                    onSelect={(id) => {
                      if (!isLive(current)) setSelectedId(id)
                    }}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </>
  )
}
