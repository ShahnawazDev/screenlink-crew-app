// The ScreenLink wire protocol (version 1), as Zod schemas.
//
// Ported from ShahnawazDev/screenlink, packages/screenlink-core/src/schema (commit 4b9a24b).
// The harness is a separate repository, so it carries its own copy: npm cannot install a
// workspace package straight out of a monorepo. Keep this file in step with the source schemas;
// `test/protocol.test.mjs` pins the behaviour the harness relies on.
import { z } from 'zod'

export const PROTOCOL_VERSION = 1
export const MAX_PACKET_BYTES = 16 * 1024

// ------------------------------------------------------------------ primitives

export const Id = z.string().min(1).max(64)

const refused = (c) => (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0x7f
const isHigh = (c) => c >= 0xd800 && c <= 0xdbff
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff

/** Free text may not carry C0 controls (other than tab, LF, CR), DEL, or unpaired surrogates. */
export function isCleanText(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (isHigh(c)) {
      if (!isLow(s.charCodeAt(i + 1))) return false
      i++
    } else if (isLow(c) || refused(c)) {
      return false
    }
  }
  return true
}

const text = (max, min = 0) =>
  z.string().min(min).max(max).refine(isCleanText, { message: 'text contains control characters or unpaired surrogates' })
const label = (max) => text(max, 1)

const SignedUnit = z.number().min(-1).max(1)
const UnitInterval = z.number().min(0).max(1)
const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const Seq = z.number().int().min(0)
const Timestamp = z.number().int().min(0)
const hasUniqueIds = (items) => new Set(items.map((i) => i.id)).size === items.length

// ------------------------------------------------------------------ manifests (host -> phone)

const base = { manifestId: Id, revision: Seq }
const slideBounds = [
  (m) => m.slideIndex < m.slideCount,
  { message: 'slideIndex must be less than slideCount', path: ['slideIndex'] },
]

const JoystickManifest = z
  .strictObject({
    mode: z.literal('joystick'),
    ...base,
    stick: z.strictObject({ deadzone: z.number().min(0).lt(1) }),
    buttons: z
      .array(z.strictObject({ id: Id, label: label(24), kind: z.enum(['action', 'boost']).optional() }))
      .min(1)
      .max(4),
    tilt: z.strictObject({ enabled: z.boolean() }).optional(),
  })
  .refine((m) => hasUniqueIds(m.buttons), { message: 'button ids must be unique', path: ['buttons'] })

const PollManifest = z
  .strictObject({
    mode: z.literal('poll'),
    ...base,
    pollId: Id,
    question: label(200),
    options: z.array(z.strictObject({ id: Id, label: label(60) })).min(2).max(6),
    locked: z.boolean(),
  })
  .refine((m) => hasUniqueIds(m.options), { message: 'option ids must be unique', path: ['options'] })

const LaserPadManifest = z
  .strictObject({
    mode: z.literal('laser-pad'),
    ...base,
    slideIndex: Seq,
    slideCount: z.number().int().min(1),
    showPrevNext: z.boolean(),
    haptics: z.strictObject({ pulseMs: z.number().int().min(0).max(500) }),
    actions: z.array(z.strictObject({ id: Id, label: label(24) })).max(3).optional(),
  })
  .refine(...slideBounds)
  .refine((m) => m.actions === undefined || hasUniqueIds(m.actions), {
    message: 'action ids must be unique',
    path: ['actions'],
  })

const ChoiceCardsManifest = z
  .strictObject({
    mode: z.literal('choice-cards'),
    ...base,
    roundId: Id,
    purpose: z.enum(['modifier', 'qa-upvote']),
    cards: z
      .array(z.strictObject({ id: Id, title: label(40), body: text(140).optional() }))
      .min(2)
      .max(4),
  })
  .refine((m) => hasUniqueIds(m.cards), { message: 'card ids must be unique', path: ['cards'] })

const LobbyManifest = z
  .strictObject({
    mode: z.literal('lobby'),
    ...base,
    title: label(60),
    colors: z
      .array(z.strictObject({ id: Id, label: label(24), hex: HexColor, taken: z.boolean() }))
      .min(2)
      .max(8),
    selectedColorId: Id.nullable(),
    ready: z.boolean(),
  })
  .refine((m) => hasUniqueIds(m.colors), { message: 'color ids must be unique', path: ['colors'] })
  .refine((m) => m.selectedColorId === null || m.colors.some((c) => c.id === m.selectedColorId), {
    message: 'selectedColorId must be one of colors',
    path: ['selectedColorId'],
  })

const FollowManifest = z
  .strictObject({
    mode: z.literal('follow'),
    ...base,
    slideIndex: Seq,
    slideCount: z.number().int().min(1),
    title: text(120),
    caption: text(200).optional(),
  })
  .refine(...slideBounds)

const QaManifest = z
  .strictObject({
    mode: z.literal('qa'),
    ...base,
    sessionId: Id,
    prompt: label(120),
    canSubmit: z.boolean(),
    questions: z.array(z.strictObject({ id: Id, text: label(280), votes: Seq })).max(10),
  })
  .refine((m) => hasUniqueIds(m.questions), { message: 'question ids must be unique', path: ['questions'] })

export const ControllerManifest = z.discriminatedUnion('mode', [
  JoystickManifest,
  PollManifest,
  LaserPadManifest,
  ChoiceCardsManifest,
  LobbyManifest,
  FollowManifest,
  QaManifest,
])

export const NOTICE_CODES = [
  'WELCOME',
  'WELCOME_BACK',
  'ROOM_FULL',
  'SEAT_EXPIRED',
  'DUPLICATE_VOTE',
  'BALLOT_CLOSED',
  'QA_CLOSED',
  'QUESTION_RECEIVED',
  'RATE_LIMITED',
  'ROLE_DENIED',
  'SEAT_MOVED',
  'INFO',
]
const NoticeCode = z.enum(NOTICE_CODES)
const NoticeTone = z.enum(['info', 'success', 'warn', 'error'])

export const HOST_MESSAGE_TYPES = ['MANIFEST', 'NOTICE', 'HAPTIC', 'PONG']
const hostEnv = { v: z.literal(PROTOCOL_VERSION), ts: Timestamp }

export const HostMessage = z.discriminatedUnion('type', [
  z.strictObject({ ...hostEnv, type: z.literal('MANIFEST'), manifest: ControllerManifest }),
  z.strictObject({ ...hostEnv, type: z.literal('NOTICE'), code: NoticeCode, tone: NoticeTone, text: label(160) }),
  z.strictObject({
    ...hostEnv,
    type: z.literal('HAPTIC'),
    pattern: z.array(z.number().int().min(0).max(1000)).min(1).max(10),
  }),
  z.strictObject({ ...hostEnv, type: z.literal('PONG') }),
])

// ------------------------------------------------------------------ events (phone -> host)

const env = { v: z.literal(PROTOCOL_VERSION), ts: Timestamp, playerId: Id }
const input = { ...env, seq: Seq }

export const PHONE_MESSAGE_TYPES = [
  'JOYSTICK',
  'BUTTON',
  'POLL_VOTE',
  'LASER_MOVE',
  'SLIDE_NAV',
  'QA_SUBMIT',
  'QA_UPVOTE',
  'CARD_VOTE',
  'LOBBY_UPDATE',
  'JOIN',
  'HEARTBEAT',
  'DISCONNECT',
  'REJOIN',
]

const InputEvent = z.discriminatedUnion('type', [
  z.strictObject({ ...input, type: z.literal('JOYSTICK'), x: SignedUnit, y: SignedUnit }),
  z.strictObject({ ...input, type: z.literal('BUTTON'), buttonId: Id, pressed: z.boolean() }),
  z.strictObject({ ...input, type: z.literal('POLL_VOTE'), pollId: Id, optionId: Id }),
  z.strictObject({
    ...input,
    type: z.literal('LASER_MOVE'),
    x: UnitInterval,
    y: UnitInterval,
    active: z.boolean().optional(),
  }),
  z.strictObject({ ...input, type: z.literal('SLIDE_NAV'), direction: z.enum(['prev', 'next']) }),
  z.strictObject({ ...input, type: z.literal('QA_SUBMIT'), text: label(280) }),
  z.strictObject({ ...input, type: z.literal('QA_UPVOTE'), questionId: Id }),
  z.strictObject({ ...input, type: z.literal('CARD_VOTE'), roundId: Id, cardId: Id }),
  z.strictObject({ ...input, type: z.literal('LOBBY_UPDATE'), colorId: Id, ready: z.boolean() }),
])

const LifecycleEvent = z.discriminatedUnion('type', [
  z.strictObject({
    ...env,
    type: z.literal('JOIN'),
    displayName: label(24),
    role: Id.optional(),
    key: text(128, 1).optional(),
  }),
  z.strictObject({ ...env, type: z.literal('HEARTBEAT') }),
  z.strictObject({ ...env, type: z.literal('DISCONNECT'), reason: z.enum(['user', 'timeout', 'transport']) }),
  z.strictObject({ ...env, type: z.literal('REJOIN'), lastSeq: Seq }),
])

export const PhoneMessage = z.union([InputEvent, LifecycleEvent])

// ------------------------------------------------------------------ codec

const encoder = new TextEncoder()
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const fail = (code, message, issues = []) => ({ ok: false, error: { code, message, issues } })

function decodeWith(raw, schema, knownTypes) {
  try {
    if (typeof raw !== 'string') return fail('NOT_A_STRING', 'packet must be a string')
    if (
      raw.length > MAX_PACKET_BYTES ||
      (raw.length * 3 > MAX_PACKET_BYTES && encoder.encode(raw).byteLength > MAX_PACKET_BYTES)
    ) {
      return fail('PACKET_TOO_LARGE', `packet exceeds ${MAX_PACKET_BYTES} bytes`)
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return fail('INVALID_JSON', 'packet is not valid JSON')
    }
    if (isRecord(parsed)) {
      if (Object.hasOwn(parsed, 'v') && parsed.v !== PROTOCOL_VERSION) {
        return fail('UNSUPPORTED_VERSION', `expected protocol version ${PROTOCOL_VERSION}`)
      }
      const type = Object.hasOwn(parsed, 'type') ? parsed.type : undefined
      if (typeof type === 'string' && !knownTypes.includes(type)) return fail('UNKNOWN_TYPE', 'unknown packet type')
    }
    const result = schema.safeParse(parsed)
    if (!result.success) {
      return fail(
        'INVALID_PAYLOAD',
        'packet does not match the protocol schema',
        result.error.issues.map((i) => ({ path: i.path.map((p) => (typeof p === 'number' ? p : String(p))), message: i.message })),
      )
    }
    return { ok: true, value: result.data }
  } catch {
    return fail('INVALID_PAYLOAD', 'internal validation error')
  }
}

/** Never throws: `{ ok: true, value }` or `{ ok: false, error: { code, message, issues } }`. */
export const decodeHostMessage = (raw) => decodeWith(raw, HostMessage, HOST_MESSAGE_TYPES)

/** For tests and fakes: what a ScreenLink host would accept from a phone. */
export const decodePhoneMessage = (raw) => decodeWith(raw, PhoneMessage, PHONE_MESSAGE_TYPES)

/** Throws on a message the host would refuse: the harness never sends malformed packets by accident. */
export function encodePhoneMessage(message) {
  const raw = JSON.stringify(PhoneMessage.parse(message))
  if (raw.length * 3 > MAX_PACKET_BYTES && encoder.encode(raw).byteLength > MAX_PACKET_BYTES) {
    throw new RangeError(`packet exceeds ${MAX_PACKET_BYTES} bytes`)
  }
  return raw
}

/** For the fake room in tests. */
export function encodeHostMessage(message) {
  return JSON.stringify(HostMessage.parse(message))
}

// ------------------------------------------------------------------ rooms and links

/** No I, L, O, 0 or 1. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function normalizeRoomCode(input) {
  const code = String(input ?? '').trim().toUpperCase()
  return code.length >= 4 && code.length <= 8 && [...code].every((c) => ROOM_CODE_ALPHABET.includes(c)) ? code : null
}

/** The PeerJS broker id a ScreenLink host registers for a room. */
export const hostPeerId = (app, room) => `screenlink-${app}-${room}`.replace(/[^A-Za-z0-9-]/g, '-')

/**
 * Reads a phone link (`?phone=1&room=CODE&role=presenter&key=...`), e.g. the Stage Pulse
 * presenter link. Returns null when the text is not one.
 */
export function readPhoneLink(textValue) {
  let url
  try {
    url = new URL(String(textValue).trim())
  } catch {
    return null
  }
  const q = url.searchParams
  if (q.get('phone') !== '1') return null
  const room = normalizeRoomCode(q.get('room') ?? '')
  if (!room) return null
  const role = q.get('role')
  const key = q.get('key')
  return {
    room,
    ...(role && role.length <= 64 ? { role } : {}),
    ...(key && key.length <= 128 && isCleanText(key) ? { key } : {}),
  }
}
