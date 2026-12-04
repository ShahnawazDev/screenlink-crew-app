// A small, in-memory ScreenLink room that follows the protocol rules the harness checks:
// the room reducer and RoomHost of packages/screenlink-core, reduced to one role and the
// messages the harness sends. Tests run the harness against it, then against tampered copies.
import { PROTOCOL_VERSION, decodePhoneMessage, encodeHostMessage } from '../../harness/protocol.mjs'

const TEXT = {
  WELCOME: 'You are in.',
  WELCOME_BACK: 'Welcome back.',
  ROOM_FULL: 'The room is full.',
  SEAT_EXPIRED: 'Your seat expired. Join again.',
  SEAT_MOVED: 'Your seat moved to another tab.',
  DUPLICATE_VOTE: 'Nice try, phantom voter.',
  BALLOT_CLOSED: 'Voting is closed.',
  QA_CLOSED: 'Q&A is closed.',
  QUESTION_RECEIVED: 'Question received.',
  RATE_LIMITED: 'Slow down.',
  ROLE_DENIED: 'Seated in the audience.',
}

export class FakeRoom {
  constructor({ maxSeats = 50, heartbeatTimeoutMs = 200, graceMs = 3_000, tickMs = 20, role = 'audience' } = {}) {
    this.config = { maxSeats, heartbeatTimeoutMs, graceMs, role }
    this.seats = new Map()
    this.bindings = new Map()
    this.playerBinding = new Map()
    this.revision = 0
    this.manifest = null
    this.ballots = new Map()
    this.questions = []
    this.dropped = 0
    this.timer = setInterval(() => this.tick(), tickMs)
  }

  close() {
    clearInterval(this.timer)
  }

  // ------------------------------------------------------------------ host side API

  /** Shows `manifest` on every seat (role-wide), stamped with the next room revision. */
  morph(manifest) {
    const stamped = { ...manifest, revision: ++this.revision }
    if (stamped.mode === 'poll') this.upsertBallot(stamped.pollId, stamped.options.map((o) => o.id), stamped.locked)
    if (stamped.mode === 'choice-cards') this.upsertBallot(stamped.roundId, stamped.cards.map((c) => c.id), false)
    if (stamped.mode === 'qa') stamped.questions = this.qaView()
    this.manifest = stamped
    for (const seat of this.seats.values()) if (seat.status === 'active') this.sendManifest(seat.id)
  }

  lockBallot(id) {
    const ballot = this.ballots.get(id)
    if (!ballot || ballot.locked) return
    ballot.locked = true
    if (this.manifest?.mode === 'poll' && this.manifest.pollId === id) this.morph({ ...this.manifest, locked: true })
  }

  openPoll(id = 'poll-1') {
    this.morph({
      mode: 'poll',
      manifestId: id,
      revision: 0,
      pollId: id,
      question: 'Best ghost?',
      options: [
        { id: 'o1', label: 'Boo' },
        { id: 'o2', label: 'Wisp' },
        { id: 'o3', label: 'Banshee' },
      ],
      locked: false,
    })
  }

  openQa(id = 'qa-1') {
    this.morph({ mode: 'qa', manifestId: id, revision: 0, sessionId: id, prompt: 'Ask anything', canSubmit: true, questions: [] })
  }

  follow(title = 'Slide') {
    this.morph({ mode: 'follow', manifestId: 'follow', revision: 0, slideIndex: 0, slideCount: 3, title })
  }

  // ------------------------------------------------------------------ transport side

  /** A new connection; `send(raw)` delivers to that phone. Returns the room's end of it. */
  attach(linkId, send) {
    this.bindings.set(linkId, { linkId, send, playerId: null, displaced: false })
    return {
      receive: (raw) => this.receive(linkId, raw),
      close: () => this.peerClosed(linkId),
    }
  }

  receive(linkId, raw) {
    const binding = this.bindings.get(linkId)
    if (!binding) return
    const decoded = decodePhoneMessage(raw)
    if (!decoded.ok || binding.displaced) {
      this.dropped++
      return
    }
    const m = decoded.value
    if (m.type === 'JOIN' || m.type === 'REJOIN') {
      if (binding.playerId !== null && binding.playerId !== m.playerId) return void this.dropped++
      if (binding.playerId === null) {
        const previous = this.playerBinding.get(m.playerId)
        const old = previous !== undefined && previous !== linkId ? this.bindings.get(previous) : undefined
        if (old) {
          old.playerId = null
          old.displaced = true
          this.noticeTo(old, 'SEAT_MOVED')
        }
        binding.playerId = m.playerId
        this.playerBinding.set(m.playerId, linkId)
      }
    } else if (binding.playerId !== m.playerId) {
      this.dropped++
      if (binding.playerId === null && m.type === 'HEARTBEAT') this.noticeTo(binding, 'SEAT_EXPIRED')
      return
    }
    this.onPhone(m)
  }

  peerClosed(linkId) {
    const binding = this.bindings.get(linkId)
    this.bindings.delete(linkId)
    const id = binding?.playerId
    if (id && this.playerBinding.get(id) === linkId) {
      this.playerBinding.delete(id)
      this.ghost(id)
    }
  }

  // ------------------------------------------------------------------ the reducer, in brief

  onPhone(m) {
    const id = m.playerId
    if (m.type === 'JOIN') return this.onJoin(m)
    const seat = this.seats.get(id)
    if (!seat) {
      if (m.type === 'HEARTBEAT' || m.type === 'REJOIN') this.notice(id, 'SEAT_EXPIRED')
      return
    }
    if (m.type === 'DISCONNECT') {
      if (m.reason === 'user') this.seats.delete(id)
      else this.ghost(id)
      return
    }
    seat.lastSeenAt = Date.now()
    const wasGhost = seat.status === 'ghost'
    if (wasGhost) this.reactivate(seat)
    switch (m.type) {
      case 'REJOIN':
        if (!wasGhost) this.sendManifest(id)
        return
      case 'HEARTBEAT':
        return this.send(id, { v: PROTOCOL_VERSION, ts: Date.now(), type: 'PONG' })
      case 'POLL_VOTE':
        return this.vote(id, m.pollId, m.optionId)
      case 'CARD_VOTE':
        return this.vote(id, m.roundId, m.cardId)
      case 'QA_SUBMIT':
        return this.submit(id, m.text)
      case 'QA_UPVOTE':
        return this.upvote(id, m.questionId)
      default:
        return
    }
  }

  onJoin(m) {
    const id = m.playerId
    const existing = this.seats.get(id)
    if (existing) {
      existing.lastSeenAt = Date.now()
      if (existing.status === 'ghost') this.reactivate(existing)
      else {
        this.notice(id, 'WELCOME_BACK')
        this.sendManifest(id)
      }
      return
    }
    if (this.seats.size >= this.config.maxSeats) return this.notice(id, 'ROOM_FULL')
    this.seats.set(id, { id, status: 'active', lastSeenAt: Date.now(), ghostSince: null })
    this.notice(id, 'WELCOME')
    this.sendManifest(id)
  }

  vote(id, ballotId, optionId) {
    const ballot = this.ballots.get(ballotId)
    if (!ballot) return
    if (ballot.locked) return this.notice(id, 'BALLOT_CLOSED')
    if (!ballot.optionIds.includes(optionId)) return
    if (ballot.voters.has(id)) return this.notice(id, 'DUPLICATE_VOTE')
    ballot.voters.set(id, optionId)
  }

  submit(id, textValue) {
    if (this.manifest?.mode !== 'qa' || !this.manifest.canSubmit) return this.notice(id, 'QA_CLOSED')
    if (this.questions.filter((q) => q.authorId === id).length >= 3) return this.notice(id, 'RATE_LIMITED')
    this.questions.push({ id: `q${this.questions.length + 1}`, authorId: id, text: textValue.trim(), upvoters: new Set() })
    this.notice(id, 'QUESTION_RECEIVED')
    this.morph({ ...this.manifest })
  }

  upvote(id, questionId) {
    if (this.manifest?.mode !== 'qa') return this.notice(id, 'QA_CLOSED')
    const q = this.questions.find((x) => x.id === questionId)
    if (!q) return
    if (q.upvoters.has(id)) return this.notice(id, 'DUPLICATE_VOTE')
    q.upvoters.add(id)
    this.morph({ ...this.manifest })
  }

  qaView() {
    return [...this.questions]
      .sort((a, b) => b.upvoters.size - a.upvoters.size)
      .slice(0, 10)
      .map((q) => ({ id: q.id, text: q.text, votes: q.upvoters.size }))
  }

  upsertBallot(id, optionIds, locked) {
    const existing = this.ballots.get(id)
    if (existing && existing.optionIds.join() === optionIds.join()) {
      existing.locked = locked
      return
    }
    this.ballots.set(id, { optionIds, voters: new Map(), locked })
  }

  tick() {
    const now = Date.now()
    for (const seat of [...this.seats.values()]) {
      if (seat.status === 'active') {
        if (now - seat.lastSeenAt > this.config.heartbeatTimeoutMs) this.ghost(seat.id)
      } else if (now - seat.ghostSince >= this.config.graceMs) {
        this.seats.delete(seat.id)
      }
    }
  }

  ghost(id) {
    const seat = this.seats.get(id)
    if (!seat || seat.status === 'ghost') return
    seat.status = 'ghost'
    seat.ghostSince = Date.now()
  }

  reactivate(seat) {
    seat.status = 'active'
    seat.ghostSince = null
    this.notice(seat.id, 'WELCOME_BACK')
    this.sendManifest(seat.id)
  }

  // ------------------------------------------------------------------ delivery

  sendManifest(id) {
    if (this.manifest) this.send(id, { v: PROTOCOL_VERSION, ts: Date.now(), type: 'MANIFEST', manifest: this.manifest })
  }

  notice(id, code) {
    this.send(id, { v: PROTOCOL_VERSION, ts: Date.now(), type: 'NOTICE', code, tone: 'info', text: TEXT[code] })
  }

  noticeTo(binding, code) {
    binding.send(encodeHostMessage({ v: PROTOCOL_VERSION, ts: Date.now(), type: 'NOTICE', code, tone: 'info', text: TEXT[code] }))
  }

  send(id, message) {
    const linkId = this.playerBinding.get(id)
    const binding = linkId === undefined ? undefined : this.bindings.get(linkId)
    if (binding) binding.send(encodeHostMessage(message))
  }
}
