// One simulated ScreenLink phone. It behaves like the real phone client (JOIN, 1 s heartbeats,
// REJOIN after a drop, stale manifests ignored) and, on top, checks every answer the host gives
// against what the protocol promises. Chaos actions (drop, burst, stall, takeover, duplicate
// votes) run one at a time through the phone's action queue.
import { judge } from './ledger.mjs'
import { PROTOCOL_VERSION, decodeHostMessage, encodePhoneMessage } from './protocol.mjs'

const secs = (ms) => `${(ms / 1000).toFixed(1)}s`

const describe = (m) =>
  m.type === 'NOTICE' ? `NOTICE ${m.code}` : m.type === 'MANIFEST' ? `MANIFEST ${m.manifest.mode} r${m.manifest.revision}` : m.type

class LinkState {
  constructor(link, purpose, dialStartedAt, now) {
    this.link = link
    this.id = link.id
    this.purpose = purpose
    this.dialStartedAt = dialStartedAt
    this.openedAt = now
    this.lastHostAt = now
    /** HEARTBEATs waiting for their PONG, oldest first (the host answers in order). */
    this.pings = []
    this.closed = false
    /** Set once the host has moved this seat to another of our connections. */
    this.expectMove = false
    this.sawMoved = false
    this.servedAfterMove = false
    /** A JOIN sent after SEAT_EXPIRED, not yet answered with WELCOME. */
    this.rejoining = false
  }

  /** Pending heartbeats the host will never PONG (it answered SEAT_EXPIRED, or the link is gone). */
  abandonPings() {
    for (const ping of this.pings) ping.resolve?.(false)
    this.pings = []
  }
}

export class SimPhone {
  /**
   * @param {object} p
   * @param {string} p.name         display name, also the label in reports
   * @param {string} p.playerId
   * @param {string} [p.role]
   * @param {string} [p.key]
   * @param {(opts:{timeoutMs:number}) => Promise<object>} p.dial  opens one link to the host
   * @param {import('./recorder.mjs').Recorder} p.rec
   * @param {object} p.timing
   * @param {{ now(): number }} p.clock
   */
  constructor({ name, playerId, role, key, dial, rec, timing, clock }) {
    this.name = name
    this.playerId = playerId
    this.role = role ?? null
    this.key = key ?? null
    this.dial = dial
    this.rec = rec
    this.timing = timing
    this.clock = clock

    this.seq = Math.floor(Date.now())
    this.status = 'idle'
    this.link = null
    this.linkCount = 0
    this.seated = false
    this.everSeated = false
    this.full = false
    this.roleDenied = false
    this.epoch = 0
    this.manifest = null
    this.maxRevision = -1
    this.lastHostAt = 0
    this.lastBeatAt = 0
    this.lagUntil = 0
    this.lastRtt = null
    this.drops = 0
    this.silent = false
    this.stopped = false

    this.restore = null
    this.stallCheck = null
    this.voting = null
    /** Notices for a burst whose barrier timed out still trickle in for a while; absorb them. */
    this.lateBurst = null
    this.question = null
    this.probe = null

    this.queue = Promise.resolve()
    this.queued = 0
    this.manifestListeners = []
    this.restoreListeners = []
    this.timer = null
  }

  now() {
    return this.clock.now()
  }

  // ------------------------------------------------------------------ public

  /** First connection: dial, JOIN, wait for a seat. Resolves to the phone's status. */
  async start() {
    this.status = 'connecting'
    this.timer = setInterval(() => this.beat(), this.timing.heartbeatMs)
    this.timer.unref?.()
    let ls = null
    for (let attempt = 1; attempt <= 2 && !ls && !this.stopped; attempt++) {
      const dialStartedAt = this.now()
      try {
        ls = await this.openLink('main', dialStartedAt)
      } catch (err) {
        this.lastDialError = err
        this.rec.event(this.name, 'dial', `could not connect: ${err.message}`, 'warn')
        if (err.code === 'HOST_OFFLINE') break
        await this.sleep(800)
      }
    }
    if (!ls) {
      this.status = 'failed'
      this.rec.seats.failed++
      return this.status
    }
    this.link = ls
    const result = await this.helloAndWait(ls, 'JOIN', ls.dialStartedAt, { first: true, awayFrom: 0 })
    if (result === 'full') {
      this.status = 'full'
      this.rec.seats.full++
      this.closeLink(ls)
      this.link = null
    } else if (result === 'restored' && this.seated) {
      this.status = 'live'
      this.rec.seats.seated++
      if (this.roleDenied) this.rec.seats.denied++
    } else {
      this.status = 'failed'
      this.rec.seats.failed++
      this.rec.event(this.name, 'join', `the host did not answer JOIN within ${secs(this.timing.helloTimeoutMs)}`, 'warn')
    }
    return this.status
  }

  get isLive() {
    return !this.stopped && this.seated && this.link !== null && !this.link.closed && !this.silent && this.status === 'live'
  }

  /** Runs `action` after every earlier one; errors are logged, never thrown. */
  enqueue(action, label = 'action') {
    this.queued++
    const run = async () => {
      try {
        if (!this.stopped) await action()
      } catch (err) {
        this.rec.event(this.name, 'error', `${label} failed: ${err?.message ?? err}`, 'warn')
      } finally {
        this.queued--
      }
    }
    this.queue = this.queue.then(run)
    return this.queue
  }

  onManifest(listener) {
    this.manifestListeners.push(listener)
  }

  onRestored(listener) {
    this.restoreListeners.push(listener)
  }

  /** An input stamped like the real client stamps it. Dropped unless the phone is live. */
  sendInput(draft) {
    if (!this.isLive) return false
    this.seq += 1
    const sent = this.post(this.link, { v: PROTOCOL_VERSION, ts: Date.now(), playerId: this.playerId, seq: this.seq, ...draft })
    if (sent) this.rec.counters.inputs++
    return sent
  }

  // ------------------------------------------------------------------ chaos actions

  /** Lose the link without a goodbye, stay away `gapMs`, then come back with REJOIN or JOIN. */
  async drop(gapMs, rejoinKind, reason = 'drop') {
    if (!this.isLive) return false
    this.drops++
    this.rec.counters.drops++
    this.rec.event(this.name, 'chaos', `${reason}: link cut, back in ${gapMs} ms (${rejoinKind})`, 'chaos')
    this.closeLink(this.link)
    this.link = null
    this.status = 'reconnecting'
    await this.sleep(gapMs)
    return this.redial(rejoinKind)
  }

  /** Several drops in quick succession, like a phone flapping between Wi-Fi and mobile data. */
  async burst(gapsMs, rejoins) {
    if (!this.isLive) return
    this.rec.counters.bursts++
    this.rec.event(this.name, 'chaos', `burst: ${gapsMs.length} drop/rejoin cycles`, 'chaos')
    for (let i = 0; i < gapsMs.length && !this.stopped; i++) {
      const ok = await this.drop(gapsMs[i], rejoins[i] ?? 'REJOIN', `burst ${i + 1}/${gapsMs.length}`)
      if (!ok) return
    }
  }

  /** Keep the link but say nothing for `ms`: the host must ghost the seat, then welcome it back. */
  async stall(ms) {
    if (!this.isLive) return
    this.rec.counters.stalls++
    this.rec.event(this.name, 'chaos', `stall: silent for ${secs(ms)}, link kept open`, 'chaos')
    this.silent = true
    this.status = 'stalled'
    await this.sleep(ms)
    this.silent = false
    const ls = this.link
    if (this.stopped) return
    if (!ls || ls.closed) {
      this.rec.event(this.name, 'stall', 'the link closed during the stall; redialling', 'warn')
      await this.redial('REJOIN')
      return
    }
    this.status = 'live'
    this.rec.stall.attempts++
    this.lastBeatAt = this.now()
    this.stallCheck = { ms, sawWelcomeBack: false, judged: false }
    const answered = await this.barrier(ls, 'post-stall')
    if (!answered && !this.stallCheck.judged && !ls.closed) {
      this.rec.violation('stall-detection', this.name, `no answer at all to the first heartbeat after a ${secs(ms)} stall`)
    }
    this.stallCheck = null
  }

  /** Open a second connection for the same seat while the first is still up. */
  async takeover(rejoinKind) {
    if (!this.isLive) return
    const old = this.link
    this.rec.counters.takeovers++
    this.rec.event(this.name, 'chaos', `takeover: a second connection claims this seat (${rejoinKind})`, 'chaos')
    let ls
    try {
      ls = await this.openLink('takeover', this.now())
    } catch (err) {
      this.rec.event(this.name, 'takeover', `second connection failed to open: ${err.message}`, 'warn')
      return
    }
    if (this.stopped || old.closed) {
      this.closeLink(ls)
      return
    }
    this.rec.takeover.attempts++
    old.expectMove = true
    this.link = ls
    this.status = 'live'
    const restored = await this.helloAndWait(ls, rejoinKind, ls.dialStartedAt, { first: false, awayFrom: this.lastHostAt })
    if (restored === 'timeout' && !this.stopped) {
      this.rec.counters.failedRejoins++
      this.rec.violation('rejoin-latency', this.name, `the second connection got no answer to ${rejoinKind} within ${secs(this.timing.helloTimeoutMs)}`)
    }
    const moved = await this.waitFor(() => old.sawMoved || old.closed, this.timing.seatMovedTimeoutMs)
    if (!old.sawMoved) {
      if (old.closed) {
        this.rec.event(this.name, 'takeover', 'the old connection closed before SEAT_MOVED could arrive', 'warn')
      } else {
        this.rec.violation(
          'seat-takeover',
          this.name,
          `the old connection never got SEAT_MOVED (waited ${secs(this.timing.seatMovedTimeoutMs)})`,
        )
      }
      this.closeLink(old)
      return moved
    }
    // The host must now ignore the old connection: a heartbeat on it gets nothing back.
    this.sendHeartbeat(old, 'probe')
    await this.sleep(this.timing.takeoverProbeMs)
    if (!old.servedAfterMove) {
      this.rec.takeover.clean++
      this.rec.event(this.name, 'takeover', 'old connection got SEAT_MOVED, then silence: clean handover', 'info')
    }
    this.closeLink(old)
  }

  /**
   * Send `copies` identical vote packets (same seq: true network duplicates), or one retry with a
   * fresh seq, then wait for the room to answer all of them.
   */
  async voteBurst({ kind, target, choice, copies, retry = false }) {
    if (!this.isLive) return false
    const ls = this.link
    this.seq += 1
    const body =
      kind === 'poll'
        ? { type: 'POLL_VOTE', pollId: target, optionId: choice }
        : kind === 'cards'
          ? { type: 'CARD_VOTE', roundId: target, cardId: choice }
          : { type: 'QA_UPVOTE', questionId: target }
    const raw = encodePhoneMessage({ v: PROTOCOL_VERSION, ts: Date.now(), playerId: this.playerId, seq: this.seq, ...body })
    this.voting = { kind, target, linkId: ls.id, sent: 0, duplicate: 0, closed: 0 }
    for (let i = 0; i < copies; i++) {
      if (ls.link.send(raw)) {
        this.voting.sent++
        this.rec.counters.packetsOut++
      }
    }
    this.rec.counters.voteBursts++
    this.rec.counters.duplicatePackets += Math.max(0, this.voting.sent - 1)
    const answered = await this.barrier(ls, 'vote-barrier')
    const b = this.voting
    this.voting = null
    if (!answered) {
      this.lateBurst = { linkId: ls.id, until: this.now() + 10_000 }
      this.rec.ledger.markInconclusive(this.name, kind, target)
      this.rec.event(this.name, 'vote', `${kind} ${target}: link dropped before the room answered; not judged`, 'warn')
      return false
    }
    const before = this.rec.ledger.entries.get(`${this.name}|${kind}:${target}`)
    const wasOk = before ? judge(before).ok : true
    const entry = this.rec.ledger.add(this.name, kind, target, b)
    const verdict = judge(entry)
    const what = retry ? 'retry after rejoin' : `${b.sent} identical packets`
    if (!verdict.ok && wasOk) {
      this.rec.violation('exactly-once-votes', this.name, `${kind} ${target}: ${verdict.reason}`)
    } else {
      this.rec.event(
        this.name,
        'vote',
        `${kind} ${target}: ${what}, ${b.duplicate} DUPLICATE_VOTE, ${b.closed} closed`,
        verdict.ok ? 'info' : 'fail',
      )
    }
    return true
  }

  /** Ask a Q&A question; the room answers QUESTION_RECEIVED, RATE_LIMITED or QA_CLOSED. */
  async submitQuestion(textValue) {
    if (!this.isLive) return false
    const ls = this.link
    this.question = { linkId: ls.id, answer: null }
    this.sendInput({ type: 'QA_SUBMIT', text: textValue })
    await this.barrier(ls, 'question-barrier')
    const answer = this.question?.answer
    this.question = null
    if (answer === 'QUESTION_RECEIVED') this.rec.counters.questions++
    this.rec.event(this.name, 'qa', `asked a question: ${answer ?? 'no answer'}`, 'info')
    return answer
  }

  /**
   * The convergence probe: REJOIN on a live seat makes the room re-send the controller it holds
   * for this phone, which must be the one the phone already shows.
   */
  async settleProbe() {
    if (!this.isLive) return { result: 'skipped' }
    const ls = this.link
    const held = this.manifest ? { revision: this.manifest.revision, mode: this.manifest.mode } : null
    this.probe = { manifests: [] }
    this.post(ls, { v: PROTOCOL_VERSION, ts: Date.now(), playerId: this.playerId, type: 'REJOIN', lastSeq: this.seq })
    const answered = await this.barrier(ls, 'probe-barrier')
    const got = this.probe?.manifests ?? []
    this.probe = null
    if (!answered) return { result: 'inconclusive', text: 'the link dropped during the probe' }
    const shown = held ? `r${held.revision} (${held.mode})` : 'no controller'
    if (got.length === 0) {
      return held ? { result: 'stale', text: `REJOIN brought no controller back, yet the phone shows ${shown}` } : { result: 'ok' }
    }
    const first = got[0]
    if (got.length > 1 && (!held || first.revision >= held.revision)) {
      return { result: 'inconclusive', text: 'the host changed the controller during the probe' }
    }
    if (!held || first.revision > held.revision) {
      return { result: 'stale', text: `showed ${shown}, but the host holds r${first.revision} (${first.mode})` }
    }
    if (first.revision < held.revision) {
      return { result: 'stale', text: `REJOIN returned r${first.revision}, older than the r${held.revision} on screen` }
    }
    return { result: 'ok' }
  }

  /** Leave for good (DISCONNECT user frees the seat at once), then close every link. */
  async leave() {
    const ls = this.link
    const seated = this.seated
    // Stop first: a heartbeat sent after the DISCONNECT would rightly get SEAT_EXPIRED back.
    this.stopped = true
    clearInterval(this.timer)
    this.timer = null
    if (ls && !ls.closed && seated) {
      this.post(ls, { v: PROTOCOL_VERSION, ts: Date.now(), playerId: this.playerId, type: 'DISCONNECT', reason: 'user' }, true)
      await new Promise((r) => setTimeout(r, 250))
    }
    this.shutdown('left')
  }

  shutdown(status = 'left') {
    this.stopped = true
    clearInterval(this.timer)
    this.timer = null
    if (this.link) this.closeLink(this.link)
    this.link = null
    if (this.status !== 'full' && this.status !== 'failed') this.status = status
    this.restore?.resolve('closed')
  }

  view() {
    return {
      name: this.name,
      role: this.role ?? 'default',
      status: this.status,
      mode: this.manifest?.mode ?? null,
      revision: this.manifest?.revision ?? null,
      seats: this.epoch,
      links: this.linkCount,
      drops: this.drops,
      rttMs: this.lastRtt === null ? null : Math.round(this.lastRtt * 10) / 10,
    }
  }

  // ------------------------------------------------------------------ links

  async openLink(purpose, dialStartedAt) {
    const link = await this.dial({ timeoutMs: this.timing.dialTimeoutMs })
    const ls = new LinkState(link, purpose, dialStartedAt, this.now())
    this.linkCount++
    this.rec.sample('connect', ls.openedAt - dialStartedAt)
    link.onMessage((raw) => this.onPacket(ls, raw))
    link.onClose((reason) => this.onLinkClosed(ls, reason))
    if (this.stopped) {
      this.closeLink(ls)
      throw new Error('phone stopped')
    }
    return ls
  }

  closeLink(ls) {
    if (!ls || ls.closed) return
    ls.closed = true
    ls.abandonPings()
    if (this.restore?.linkId === ls.id && !this.restore.done) this.restore.resolve('closed')
    ls.link.close()
  }

  onLinkClosed(ls, reason) {
    if (ls.closed) return // we closed it
    ls.closed = true
    ls.abandonPings()
    if (this.restore?.linkId === ls.id) this.restore.resolve('closed')
    if (ls !== this.link || this.stopped) return
    this.rec.event(this.name, 'link', `link lost: ${reason}; redialling`, 'warn')
    this.link = null
    this.status = 'reconnecting'
    this.enqueue(() => this.redial('REJOIN'), 'redial')
  }

  async redial(kind) {
    if (this.stopped) return false
    // A redial queued behind an action that already reconnected has nothing left to do.
    if (this.link && !this.link.closed) return true
    const dialStartedAt = this.now()
    const awayFrom = this.lastHostAt
    this.status = 'reconnecting'
    let ls = null
    for (let attempt = 1; attempt <= 3 && !ls && !this.stopped; attempt++) {
      try {
        ls = await this.openLink('main', dialStartedAt)
      } catch (err) {
        if (this.stopped) return false
        this.rec.event(this.name, 'dial', `redial ${attempt}/3 failed: ${err.message}`, 'warn')
        await this.sleep(600 * attempt)
      }
    }
    if (!ls) {
      if (this.stopped) return false
      this.rec.counters.failedRejoins++
      this.rec.violation('rejoin-latency', this.name, 'could not reconnect after 3 tries')
      this.status = 'failed'
      return false
    }
    this.link = ls
    this.status = 'live'
    const result = await this.helloAndWait(ls, this.seated ? kind : 'JOIN', dialStartedAt, { first: false, awayFrom })
    if (result === 'timeout' && !this.stopped) {
      this.rec.counters.failedRejoins++
      this.rec.violation('rejoin-latency', this.name, `no answer to ${kind} within ${secs(this.timing.helloTimeoutMs)}`)
    }
    return result === 'restored'
  }

  /**
   * Say hello (JOIN or REJOIN) plus a heartbeat barrier, and wait for the seat to come back.
   * `awayFrom` is when the host last heard from this phone, to judge an expired seat fairly.
   */
  async helloAndWait(ls, kind, dialStartedAt, { first, awayFrom }) {
    let resolve
    const promise = new Promise((r) => (resolve = r))
    const restore = { linkId: ls.id, kind, dialStartedAt, first, done: false, resolve: (v) => resolve(v), awayFrom }
    this.restore = restore
    this.hello(ls, kind)
    this.sendHeartbeat(ls, 'hello-barrier')
    const timer = setTimeout(() => resolve('timeout'), this.timing.helloTimeoutMs)
    const result = await promise
    clearTimeout(timer)
    restore.done = true
    if (this.restore === restore) this.restore = null
    return result
  }

  hello(ls, kind) {
    const base = { v: PROTOCOL_VERSION, ts: Date.now(), playerId: this.playerId }
    if (kind === 'REJOIN' && this.seated) {
      this.post(ls, { ...base, type: 'REJOIN', lastSeq: this.seq }, true)
    } else {
      this.post(
        ls,
        {
          ...base,
          type: 'JOIN',
          displayName: this.name.slice(0, 24),
          ...(this.role ? { role: this.role } : {}),
          ...(this.key ? { key: this.key } : {}),
        },
        true,
      )
    }
  }

  markRestored(ls, how) {
    const r = this.restore
    if (!r || r.done || r.linkId !== ls.id) return
    r.done = true
    const ms = this.now() - r.dialStartedAt
    if (!r.first) {
      this.rec.counters.rejoins++
      this.rec.sample('rejoin', ms)
      this.rec.event(this.name, 'rejoin', `back in ${Math.round(ms)} ms (${r.kind} -> ${how})`, 'info')
    }
    r.resolve('restored')
    for (const listener of this.restoreListeners) listener()
  }

  // ------------------------------------------------------------------ sending

  post(ls, message, force = false) {
    if (!ls || ls.closed || (this.silent && !force)) return false
    const raw = encodePhoneMessage(message)
    const ok = ls.link.send(raw)
    if (ok) this.rec.counters.packetsOut++
    return ok
  }

  sendHeartbeat(ls, tag = 'beat') {
    const ping = { at: this.now(), tag, resolve: null, lost: false }
    if (!this.post(ls, { v: PROTOCOL_VERSION, ts: Date.now(), playerId: this.playerId, type: 'HEARTBEAT' }, tag !== 'beat')) {
      return null
    }
    ls.pings.push(ping)
    return ping
  }

  /** Heartbeat and wait for its PONG: by then the room has answered everything sent before it. */
  barrier(ls, tag) {
    if (!ls || ls.closed) return Promise.resolve(false)
    const ping = this.sendHeartbeat(ls, tag)
    if (!ping) return Promise.resolve(false)
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), this.timing.pongTimeoutMs + 2_000)
      ping.resolve = (answered) => {
        clearTimeout(timer)
        resolve(answered)
      }
    })
  }

  beat() {
    if (this.stopped) return
    const now = this.now()
    const ls = this.link
    if (!ls || ls.closed) {
      this.lastBeatAt = 0
      return
    }
    for (const ping of ls.pings) {
      if (!ping.lost && ping.tag !== 'probe' && now - ping.at > this.timing.pongTimeoutMs) {
        ping.lost = true
        this.rec.counters.lostHeartbeats++
        this.rec.event(this.name, 'heartbeat-latency', `no PONG after ${secs(now - ping.at)}`, 'fail')
      }
    }
    if (this.silent || !this.seated || this.status !== 'live') {
      this.lastBeatAt = 0
      return
    }
    if (this.lastBeatAt > 0 && now - this.lastBeatAt > this.timing.harnessLagMs) {
      // Our own timer fired late: the machine running the harness is overloaded.
      this.lagUntil = now + this.timing.hostHeartbeatTimeoutMs + 2_000
      this.rec.note('no-phantom-ghosts', this.name, `the harness paused for ${secs(now - this.lastBeatAt)} (machine busy)`)
    }
    this.lastBeatAt = now
    if (now - ls.lastHostAt > this.timing.hostSilenceMs) {
      this.rec.event(this.name, 'link', `the host said nothing for ${secs(now - ls.lastHostAt)}; redialling`, 'warn')
      ls.lastHostAt = now
      this.enqueue(async () => {
        if (this.link !== ls) return
        this.closeLink(ls)
        this.link = null
        await this.redial('REJOIN')
      }, 'redial')
      return
    }
    this.sendHeartbeat(ls)
  }

  // ------------------------------------------------------------------ receiving

  onPacket(ls, raw) {
    if (ls.closed || this.stopped) return
    const rec = this.rec
    rec.counters.packetsIn++
    const decoded = decodeHostMessage(raw)
    if (!decoded.ok) {
      rec.counters.invalid++
      const issue = decoded.error.issues[0]
      const where = issue ? ` at ${issue.path.join('.') || '(root)'}: ${issue.message}` : ''
      rec.violation('schema', this.name, `${decoded.error.code}${where} in ${raw.slice(0, 140)}`)
      return
    }
    const m = decoded.value
    this.lastHostAt = this.now()
    ls.lastHostAt = this.lastHostAt

    if (ls.sawMoved) {
      ls.servedAfterMove = true
      rec.violation('seat-takeover', this.name, `the replaced connection still received ${describe(m)} after SEAT_MOVED`)
      return
    }

    switch (m.type) {
      case 'PONG':
        return this.onPong(ls)
      case 'MANIFEST':
        return this.onManifestPacket(ls, m.manifest)
      case 'NOTICE':
        return this.onNotice(ls, m)
      case 'HAPTIC':
        rec.counters.haptics++
        return
    }
  }

  onPong(ls) {
    const ping = ls.pings.shift()
    if (!ping) {
      this.rec.note('heartbeat-latency', this.name, 'a PONG arrived with no heartbeat waiting for it')
      return
    }
    const rtt = this.now() - ping.at
    this.rec.sample('rtt', rtt)
    this.lastRtt = rtt
    if (ping.tag === 'post-stall') this.judgeStall()
    if (ping.tag === 'hello-barrier') this.markRestored(ls, 'PONG')
    ping.resolve?.(true)
  }

  judgeStall() {
    const s = this.stallCheck
    if (!s || s.judged) return
    s.judged = true
    if (s.sawWelcomeBack) {
      this.rec.stall.detected++
      this.rec.event(this.name, 'stall', `ghosted while silent for ${secs(s.ms)}, then WELCOME_BACK`, 'info')
    } else {
      this.rec.violation(
        'stall-detection',
        this.name,
        `silent for ${secs(s.ms)} (host timeout ${secs(this.timing.hostHeartbeatTimeoutMs)}), yet the next heartbeat got a plain PONG: the seat was never ghosted`,
      )
    }
  }

  onManifestPacket(ls, manifest) {
    const rec = this.rec
    rec.manifests++
    if (manifest.mode === 'poll' || manifest.mode === 'choice-cards' || manifest.mode === 'qa') {
      rec.ballotsSeen.add(manifest.mode === 'poll' ? manifest.pollId : manifest.mode === 'qa' ? manifest.sessionId : manifest.roundId)
    }
    if (this.maxRevision >= 0 && manifest.revision < this.maxRevision) {
      rec.violation('revision-order', this.name, `got ${manifest.mode} r${manifest.revision} after r${this.maxRevision} in the same seat`)
    }
    this.maxRevision = Math.max(this.maxRevision, manifest.revision)
    this.probe?.manifests.push({ revision: manifest.revision, mode: manifest.mode })
    this.seated = true
    this.everSeated = true
    const fresh = !this.manifest || manifest.revision >= this.manifest.revision
    if (fresh) this.manifest = manifest
    this.markRestored(ls, 'MANIFEST')
    if (fresh) for (const listener of this.manifestListeners) listener(manifest)
  }

  onNotice(ls, m) {
    const rec = this.rec
    const awayMs = () => this.now() - (this.restore?.awayFrom || this.lastHostAt)
    switch (m.code) {
      case 'WELCOME': {
        if (this.everSeated && this.restore?.linkId === ls.id && !this.restore.first) {
          const away = awayMs()
          if (away < this.timing.graceMs - 2_000) {
            rec.violation('seat-continuity', this.name, `got WELCOME (a brand-new seat) after only ${secs(away)} away`)
          } else {
            rec.note('seat-continuity', this.name, `seat expired after ${secs(away)} away, as the grace period allows`)
          }
        }
        this.seated = true
        this.everSeated = true
        this.epoch++
        this.manifest = null
        this.maxRevision = -1
        ls.rejoining = false
        this.markRestored(ls, 'WELCOME')
        return
      }
      case 'WELCOME_BACK': {
        const restoring = this.restore && !this.restore.done && this.restore.linkId === ls.id
        if (this.stallCheck && !this.stallCheck.sawWelcomeBack) {
          this.stallCheck.sawWelcomeBack = true
        } else if (!restoring) {
          if (this.now() < this.lagUntil) {
            rec.note('no-phantom-ghosts', this.name, 'WELCOME_BACK after the harness itself paused (not counted)')
          } else {
            rec.violation('no-phantom-ghosts', this.name, 'got WELCOME_BACK while heartbeating normally: the host ghosted a live seat')
          }
        }
        this.seated = true
        this.everSeated = true
        if (this.epoch === 0) this.epoch = 1
        this.markRestored(ls, 'WELCOME_BACK')
        return
      }
      case 'SEAT_EXPIRED': {
        if (this.seated) {
          const away = awayMs()
          if (away < this.timing.graceMs - 2_000) {
            rec.violation('seat-continuity', this.name, `SEAT_EXPIRED after only ${secs(away)} away`)
          } else {
            rec.note('seat-continuity', this.name, `seat expired after ${secs(away)} away`)
          }
        }
        // Like the real client: forget the seat and JOIN again. Every heartbeat already in flight
        // will be answered with SEAT_EXPIRED rather than a PONG, so stop waiting for those.
        this.seated = false
        this.manifest = null
        this.maxRevision = -1
        ls.abandonPings()
        if (!ls.rejoining) {
          ls.rejoining = true
          this.hello(ls, 'JOIN')
        }
        return
      }
      case 'ROOM_FULL': {
        if (this.seated) {
          rec.violation('seat-continuity', this.name, 'got ROOM_FULL while holding a seat')
        } else {
          this.full = true
          rec.event(this.name, 'join', 'room is full (expected once every seat is taken)', 'info')
        }
        if (this.restore?.linkId === ls.id && !this.restore.done) {
          this.restore.done = true
          this.restore.resolve('full')
        }
        return
      }
      case 'ROLE_DENIED': {
        this.roleDenied = true
        rec.event(this.name, 'join', `the host refused the ${this.role ?? 'requested'} role; seated in the audience`, 'warn')
        this.seated = true
        this.everSeated = true
        this.epoch++
        this.markRestored(ls, 'ROLE_DENIED')
        return
      }
      case 'SEAT_MOVED': {
        if (ls.expectMove) {
          ls.sawMoved = true
          return
        }
        rec.violation('seat-takeover', this.name, 'got SEAT_MOVED though no other connection of ours claimed the seat')
        ls.sawMoved = true
        if (ls === this.link) {
          this.link = null
          this.status = 'reconnecting'
          this.enqueue(async () => {
            this.closeLink(ls)
            await this.redial('REJOIN')
          }, 'redial')
        }
        return
      }
      case 'DUPLICATE_VOTE':
      case 'BALLOT_CLOSED':
      case 'QA_CLOSED': {
        const b = this.voting
        if (b && b.linkId === ls.id) {
          if (m.code === 'DUPLICATE_VOTE') b.duplicate++
          else b.closed++
          return
        }
        if (this.question && this.question.linkId === ls.id && m.code === 'QA_CLOSED') {
          this.question.answer = m.code
          return
        }
        if (this.lateBurst && this.lateBurst.linkId === ls.id && this.now() < this.lateBurst.until) return
        rec.violation('exactly-once-votes', this.name, `got ${m.code} with no vote of ours in flight`)
        return
      }
      case 'QUESTION_RECEIVED':
      case 'RATE_LIMITED':
        if (this.question) this.question.answer = m.code
        return
      default:
        return // INFO: the host app talking to its audience
    }
  }

  // ------------------------------------------------------------------ helpers

  sleep(ms) {
    return new Promise((resolve) => {
      const t = setTimeout(resolve, ms)
      t.unref?.()
    })
  }

  async waitFor(predicate, timeoutMs, stepMs = 50) {
    const until = this.now() + timeoutMs
    while (!predicate()) {
      if (this.now() >= until || this.stopped) return false
      await this.sleep(stepMs)
    }
    return true
  }
}
