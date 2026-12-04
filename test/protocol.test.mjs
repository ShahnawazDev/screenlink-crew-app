import { describe, expect, it } from 'vitest'
import {
  MAX_PACKET_BYTES,
  decodeHostMessage,
  encodePhoneMessage,
  hostPeerId,
  normalizeRoomCode,
  readPhoneLink,
} from '../harness/protocol.mjs'

const poll = {
  mode: 'poll',
  manifestId: 'poll-1',
  revision: 3,
  pollId: 'poll-1',
  question: 'Best ghost?',
  options: [
    { id: 'o1', label: 'Boo' },
    { id: 'o2', label: 'Wisp' },
  ],
  locked: false,
}

describe('decodeHostMessage', () => {
  it('accepts the packets a ScreenLink host sends', () => {
    for (const m of [
      { v: 1, ts: 1, type: 'PONG' },
      { v: 1, ts: 1, type: 'NOTICE', code: 'WELCOME_BACK', tone: 'success', text: 'Welcome back.' },
      { v: 1, ts: 1, type: 'MANIFEST', manifest: poll },
      { v: 1, ts: 1, type: 'HAPTIC', pattern: [30, 20, 30] },
    ]) {
      const decoded = decodeHostMessage(JSON.stringify(m))
      expect(decoded.ok, JSON.stringify(decoded)).toBe(true)
    }
  })

  it('is strict: an unknown field fails the whole packet', () => {
    const decoded = decodeHostMessage(JSON.stringify({ v: 1, ts: 1, type: 'PONG', extra: true }))
    expect(decoded).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } })
  })

  it('names the reason for a refusal and never throws', () => {
    expect(decodeHostMessage(42)).toMatchObject({ ok: false, error: { code: 'NOT_A_STRING' } })
    expect(decodeHostMessage('{nope')).toMatchObject({ ok: false, error: { code: 'INVALID_JSON' } })
    expect(decodeHostMessage(JSON.stringify({ v: 2, ts: 1, type: 'PONG' }))).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED_VERSION' },
    })
    expect(decodeHostMessage(JSON.stringify({ v: 1, ts: 1, type: 'BOO' }))).toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_TYPE' },
    })
    expect(decodeHostMessage('x'.repeat(MAX_PACKET_BYTES + 1))).toMatchObject({
      ok: false,
      error: { code: 'PACKET_TOO_LARGE' },
    })
  })

  it('applies the manifest refinements (unique ids, slide bounds)', () => {
    const dupOptions = { ...poll, options: [poll.options[0], poll.options[0]] }
    expect(decodeHostMessage(JSON.stringify({ v: 1, ts: 1, type: 'MANIFEST', manifest: dupOptions })).ok).toBe(false)
    const follow = { mode: 'follow', manifestId: 'f', revision: 0, slideIndex: 3, slideCount: 3, title: 'x' }
    expect(decodeHostMessage(JSON.stringify({ v: 1, ts: 1, type: 'MANIFEST', manifest: follow })).ok).toBe(false)
  })

  it('refuses control characters in notice text', () => {
    const m = { v: 1, ts: 1, type: 'NOTICE', code: 'INFO', tone: 'info', text: 'bad\u0007bell' }
    expect(decodeHostMessage(JSON.stringify(m)).ok).toBe(false)
  })
})

describe('encodePhoneMessage', () => {
  it('encodes valid phone packets', () => {
    const raw = encodePhoneMessage({ v: 1, ts: 5, playerId: 'p1', seq: 7, type: 'POLL_VOTE', pollId: 'poll-1', optionId: 'o1' })
    expect(JSON.parse(raw)).toMatchObject({ type: 'POLL_VOTE', seq: 7 })
  })

  it('throws rather than send a packet the host would drop', () => {
    expect(() => encodePhoneMessage({ v: 1, ts: 5, playerId: '', type: 'HEARTBEAT' })).toThrow()
    expect(() => encodePhoneMessage({ v: 1, ts: 5, playerId: 'p', type: 'JOYSTICK', seq: 1, x: 2, y: 0 })).toThrow()
  })
})

describe('rooms and links', () => {
  it('normalizes room codes like the apps do', () => {
    expect(normalizeRoomCode(' cdkrx ')).toBe('CDKRX')
    expect(normalizeRoomCode('ABC')).toBeNull()
    expect(normalizeRoomCode('ABCDI')).toBeNull() // I is not in the alphabet
  })

  it('builds the host broker id', () => {
    expect(hostPeerId('stage-pulse', 'CDKRX')).toBe('screenlink-stage-pulse-CDKRX')
    expect(hostPeerId('my_app', 'ABCDE')).toBe('screenlink-my-app-ABCDE')
  })

  it('reads a presenter link', () => {
    const link = readPhoneLink('http://192.168.1.5:5175/?phone=1&room=cdkrx&t=rtc&role=presenter&key=abc123')
    expect(link).toEqual({ room: 'CDKRX', role: 'presenter', key: 'abc123' })
    expect(readPhoneLink('https://example.com/?room=CDKRX')).toBeNull()
    expect(readPhoneLink('not a url')).toBeNull()
  })
})
