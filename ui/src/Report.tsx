import { Badge, Btn, Card, CardTitle, StatCard } from '@kirocrew/app-sdk/ui'
import {
  CHECK_BADGE,
  EVENT_LEVEL_CLASS,
  STATUS_DOT,
  VERDICT_BADGE,
  headline,
  isLive,
  ms,
  offset,
  phaseWords,
  plural,
  whenText,
} from './format'
import type { Check, Report, RunSummary } from './types'

export function VerdictCard({ report, now, onStop, stopping }: { report: Report; now: number; onStop: () => void; stopping: boolean }) {
  const live = isLive(report)
  const word = live ? phaseWords(report.phase) : VERDICT_BADGE[report.verdict].label
  const total = report.chaosStartedAt && report.chaosEndsAt ? report.chaosEndsAt - report.chaosStartedAt : 0
  const done =
    report.phase === 'chaos' && total > 0 && report.chaosStartedAt
      ? Math.min(100, Math.max(0, ((now - report.chaosStartedAt) / total) * 100))
      : report.phase === 'settling'
        ? 100
        : 0
  const o = report.options
  return (
    <Card aria-live="polite">
      <div className="slch-verdict">
        <div className="slch-verdict-main">
          <div className={`slch-verdict-word is-${report.verdict}`}>{word}</div>
          <div>{headline(report, now)}</div>
          <div className="slch-meta">
            <span>
              <strong>{report.appLabel}</strong> room <strong>{report.room}</strong>
            </span>
            <span>
              {o.phones} phones{o.presenter ? ' + presenter' : ''}
            </span>
            <span>
              {o.durationSec}s {o.intensity}
            </span>
            <span>seed {o.seed}</span>
            <span>{report.source === 'cli' ? 'started by the agent or CLI' : 'started here'}</span>
            <span>{whenText(report.startedAt, now)}</span>
          </div>
          {live ? (
            <div className="slch-progress" role="progressbar" aria-label="Chaos window" aria-valuenow={Math.round(done)} aria-valuemin={0} aria-valuemax={100}>
              <span style={{ width: `${done}%` }} />
            </div>
          ) : null}
        </div>
        {live ? (
          <Btn danger onClick={onStop} busy={stopping}>
            Stop run
          </Btn>
        ) : null}
      </div>
    </Card>
  )
}

function CheckRow({ check }: { check: Check }) {
  const badge = CHECK_BADGE[check.status]
  const showExplain = check.status === 'fail' || check.status === 'skip'
  return (
    <li className={`slch-check is-${check.status}`}>
      <div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      <div>
        <div className="slch-check-title" title={check.explain}>
          {check.title}
        </div>
        <div className="slch-check-summary">{check.summary}</div>
        {showExplain ? <div className="slch-explain">{check.explain}</div> : null}
        {check.evidence.length > 0 ? (
          <div className="slch-evidence">
            {check.evidence.slice(0, 4).map((e, i) => (
              <div key={i}>
                {offset(e.t)} {e.phone ? `${e.phone}: ` : ''}
                {e.text}
              </div>
            ))}
          </div>
        ) : null}
        {check.status !== 'fail' && check.notes.length > 0 ? (
          <div className="slch-evidence is-note">
            {check.notes.slice(0, 2).map((e, i) => (
              <div key={i}>
                {e.phone ? `${e.phone}: ` : ''}
                {e.text}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </li>
  )
}

export function ChecksCard({ report }: { report: Report }) {
  const live = isLive(report)
  return (
    <Card>
      <div className="slch-cardhead">
        <CardTitle>Protocol health</CardTitle>
        <span className="slch-muted">{live ? 'Live: a check fails the moment the host breaks it' : `${report.checks.length} checks`}</span>
      </div>
      <ul className="slch-checks">
        {report.checks.map((c) => (
          <CheckRow key={c.id} check={c} />
        ))}
      </ul>
    </Card>
  )
}

export function MetricsCard({ report }: { report: Report }) {
  const m = report.metrics
  const k = m.counters
  const b = report.options.bounds
  return (
    <Card>
      <CardTitle>Latency and chaos</CardTitle>
      {/* The host's StatCard upper-cases its label, so labels stay short; the bounds go in the line below. */}
      <div className="slch-stats">
        <StatCard label="Heartbeat p95" value={ms(m.rtt.p95)} accent title={`Over ${plural(m.rtt.count, 'heartbeat')}`} />
        <StatCard label="Heartbeat max" value={ms(m.rtt.max)} />
        <StatCard label="Rejoin p95" value={ms(m.rejoin.p95)} title={`Over ${plural(m.rejoin.count, 'rejoin')}`} />
        <StatCard label="Links dropped" value={k.drops ?? 0} title={`${plural(k.bursts ?? 0, 'burst')}, ${plural(k.blips ?? 0, 'room-wide blip')}`} />
        <StatCard label="Duplicate votes" value={k.duplicatePackets ?? 0} title={`Repeated vote packets, over ${plural(m.votes.judged, 'ballot')}`} />
        <StatCard label="Packets out / in" value={`${k.packetsOut ?? 0} / ${k.packetsIn ?? 0}`} />
      </div>
      <p className="slch-hint" style={{ marginTop: 10 }}>
        Bounds: heartbeat p95 {ms(b.rttP95Ms)}, max {ms(b.rttMaxMs)}; rejoin p95 {ms(b.rejoinP95Ms)}.{' '}
        {plural(k.stalls ?? 0, 'stall')}, {plural(k.takeovers ?? 0, 'seat takeover')}, {plural(k.rejoins ?? 0, 'rejoin')},{' '}
        {plural(k.questions ?? 0, 'Q&A question')}.{' '}
        {m.seats.full > 0 ? `${plural(m.seats.full, 'phone was', 'phones were')} told the room is full. ` : ''}
        {m.seats.failed > 0 ? `${plural(m.seats.failed, 'phone')} could not connect. ` : ''}
      </p>
    </Card>
  )
}

export function PhonesCard({ report }: { report: Report }) {
  return (
    <Card>
      <CardTitle>Simulated phones</CardTitle>
      <div className="slch-phones">
        {report.phones.map((p) => (
          <div className="slch-phone" key={p.name} title={`${plural(p.links, 'connection')} opened`}>
            <div className="slch-phone-name">
              <span className={`slch-dot is-${STATUS_DOT[p.status] ?? 'muted'}`} aria-hidden="true" />
              {p.name}
            </div>
            <div className="slch-phone-line">
              {p.status}
              {p.mode ? ` · ${p.mode} r${p.revision}` : ''}
            </div>
            <div className="slch-phone-line">
              {plural(p.drops, 'drop')}
              {p.rttMs !== null ? ` · ${ms(p.rttMs)}` : ''}
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}

export function EventsCard({ report }: { report: Report }) {
  const events = [...report.events].reverse().slice(0, 150)
  return (
    <Card>
      <div className="slch-cardhead">
        <CardTitle>Event log</CardTitle>
        <span className="slch-muted">newest first</span>
      </div>
      <ul className="slch-log" aria-label="Event log">
        {events.map((e, i) => (
          <li key={`${e.t}-${i}`} className={EVENT_LEVEL_CLASS[e.level]}>
            <span className="t">{offset(e.t)}</span>
            <span className="who">{e.phone ?? 'run'}</span>
            <span className="what">{e.text}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function HistoryCard({
  runs,
  selectedId,
  now,
  onSelect,
}: {
  runs: RunSummary[]
  selectedId: string | null
  now: number
  onSelect: (id: string) => void
}) {
  return (
    <Card>
      <CardTitle>Recent runs</CardTitle>
      <ul className="slch-history">
        {runs.map((r) => {
          const badge = VERDICT_BADGE[r.verdict] ?? VERDICT_BADGE.error
          return (
            <li key={r.id}>
              <button type="button" aria-current={r.id === selectedId} onClick={() => onSelect(r.id)}>
                <span>
                  <Badge variant={badge.variant}>{badge.label}</Badge>
                </span>
                <span className="what">
                  {r.appLabel} · {r.room} · {r.phones ?? '?'} phones · {r.intensity ?? ''}
                  {r.source === 'cli' ? ' · agent' : ''}
                </span>
                <span className="when">{whenText(r.startedAt, now)}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
