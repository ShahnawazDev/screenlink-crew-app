// Run options: one schema for the dashboard backend and the CLI, validated at both doors.
import { z } from 'zod'
import { normalizeRoomCode, readPhoneLink } from './protocol.mjs'
import { randomSeed } from './random.mjs'

export const KNOWN_APPS = Object.freeze({
  'stage-pulse': { label: 'Stage Pulse', seats: 300, defaultPhones: 8 },
  'couch-arena': { label: 'Couch Arena', seats: 4, defaultPhones: 4 },
})

export const INTENSITIES = ['gentle', 'rowdy', 'brutal']
export const LIMITS = Object.freeze({ phones: [1, 40], durationSec: [20, 600] })
export const DEFAULT_BOUNDS = Object.freeze({ rttP95Ms: 250, rttMaxMs: 1_500, rejoinP95Ms: 8_000 })
/** PeerJS's free public broker: the one ScreenLink apps use unless `VITE_PEERJS_*` says otherwise. */
export const PUBLIC_BROKER = Object.freeze({ host: '0.peerjs.com', port: 443, path: '/', secure: true, key: 'peerjs' })

const ms = (max) => z.coerce.number().int().min(1).max(max)

const Broker = z.strictObject({
  host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9.-]+$/, 'broker host must be a host name'),
  port: z.coerce.number().int().min(1).max(65_535),
  path: z.string().trim().max(200).regex(/^\/[A-Za-z0-9/_.-]*$/, 'broker path must start with /'),
  secure: z.boolean(),
  key: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'broker key must be letters, digits, - or _'),
})

const RunOptionsInput = z.strictObject({
  app: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'app must be a ScreenLink app slug such as stage-pulse or couch-arena'),
  room: z.string().max(2_048).optional(),
  phones: z.coerce.number().int().min(LIMITS.phones[0]).max(LIMITS.phones[1]).optional(),
  durationSec: z.coerce.number().int().min(LIMITS.durationSec[0]).max(LIMITS.durationSec[1]).optional(),
  intensity: z.enum(INTENSITIES).optional(),
  seed: z.coerce.number().int().min(0).max(2_147_483_647).optional(),
  presenterLink: z.string().max(2_048).optional(),
  takeover: z.boolean().optional(),
  stalls: z.boolean().optional(),
  bounds: z
    .strictObject({ rttP95Ms: ms(60_000), rttMaxMs: ms(60_000), rejoinP95Ms: ms(120_000) })
    .partial()
    .optional(),
  broker: Broker.partial().optional(),
})

const firstIssue = (error) => {
  const issue = error.issues[0]
  if (!issue) return 'invalid options'
  const where = issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''
  return `${where}${issue.message}`
}

/**
 * Validates and fills in run options. Returns `{ ok: true, value }` or `{ ok: false, error }`, where
 * `error` is one sentence a person can act on.
 */
export function parseRunOptions(input) {
  const parsed = RunOptionsInput.safeParse(input ?? {})
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  const o = parsed.data

  // A pasted phone link works as well as a bare room code.
  const roomText = (o.room ?? '').trim()
  const fromLink = roomText.includes('?') ? readPhoneLink(roomText) : null
  let room = fromLink?.room ?? (roomText ? normalizeRoomCode(roomText) : null)

  let presenter = null
  const linkText = (o.presenterLink ?? '').trim()
  if (linkText) {
    const link = readPhoneLink(linkText)
    if (!link || link.role !== 'presenter' || !link.key) {
      return { ok: false, error: 'The presenter link must be a ScreenLink phone link with role=presenter and a key.' }
    }
    if (room && link.room !== room) {
      return { ok: false, error: `The presenter link is for room ${link.room}, not ${room}.` }
    }
    room ??= link.room
    presenter = { role: 'presenter', key: link.key }
  }
  if (!room) {
    return {
      ok: false,
      error: 'Enter the room code shown on the ScreenLink screen (4 to 8 letters and digits, no I, L, O, 0 or 1).',
    }
  }

  const known = KNOWN_APPS[o.app]
  const phones = o.phones ?? known?.defaultPhones ?? 6
  return {
    ok: true,
    value: {
      app: o.app,
      appLabel: known?.label ?? o.app,
      room,
      phones,
      durationSec: o.durationSec ?? 60,
      intensity: o.intensity ?? 'rowdy',
      seed: o.seed ?? randomSeed(),
      presenter,
      takeover: o.takeover ?? true,
      stalls: o.stalls ?? true,
      bounds: { ...DEFAULT_BOUNDS, ...(o.bounds ?? {}) },
      broker: { ...PUBLIC_BROKER, ...(o.broker ?? {}) },
      capacity: known?.seats ?? null,
    },
  }
}

/** The options as stored in a report: the presenter key is a credential for that room, so it never leaves memory. */
export function publicOptions(options) {
  const { presenter, broker, ...rest } = options
  return {
    ...rest,
    presenter: presenter ? { role: presenter.role } : null,
    broker: { host: broker.host, port: broker.port, path: broker.path, secure: broker.secure },
  }
}
