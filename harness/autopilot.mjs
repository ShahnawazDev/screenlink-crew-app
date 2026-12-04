// What a simulated phone does with each controller, so the room has real traffic to keep straight:
// vote on polls and vote cards (with duplicate packets), ask and upvote Q&A questions, pick a
// colour and ready up in a lobby, and steer while racing.

const QUESTIONS = [
  'Does the ghost in the slides have a name?',
  'How many phones can one room hold?',
  'What happens when my Wi-Fi drops mid-vote?',
  'Is the laser pointer haunted?',
  'Can two screens share one room?',
  'Will the demo survive a power cut?',
]

/**
 * @param {import('./phone.mjs').SimPhone} phone
 * @param {{ rng: object, timing: object }} deps
 * @returns {{ stop(): void }}
 */
export function attachAutopilot(phone, { rng, timing }) {
  const timers = new Set()
  const choices = new Map() // ballot key -> the option this phone picked
  const upvoted = new Set()
  let asked = false
  let stopped = false
  let lobbyAt = 0
  let stick = null
  let stickPos = { x: 0, y: 0 }
  let boostAt = 0

  const later = (ms, fn) => {
    const t = setTimeout(() => {
      timers.delete(t)
      if (!stopped) fn()
    }, ms)
    t.unref?.()
    timers.add(t)
  }
  const delay = () => rng.int(...timing.voteDelayMs)

  const vote = (kind, target, choice, copies, retry = false) =>
    phone.enqueue(() => phone.voteBurst({ kind, target, choice, copies, retry }), 'vote')

  function stopStick() {
    if (stick) clearInterval(stick)
    stick = null
  }

  function steer(manifest) {
    if (stick) return
    const boost = manifest.buttons.find((b) => b.kind === 'boost') ?? manifest.buttons[0]
    stick = setInterval(() => {
      if (stopped || phone.manifest?.mode !== 'joystick') return stopStick()
      if (!phone.isLive) return
      // A wandering thumb: small random steps, clamped to the unit square.
      stickPos = {
        x: Math.max(-1, Math.min(1, stickPos.x + rng.between(-0.35, 0.35))),
        y: Math.max(-1, Math.min(1, stickPos.y + rng.between(-0.35, 0.35))),
      }
      phone.sendInput({ type: 'JOYSTICK', x: Math.round(stickPos.x * 100) / 100, y: Math.round(stickPos.y * 100) / 100 })
      const now = Date.now()
      if (boost && now - boostAt > 3_000 && rng.chance(0.05)) {
        boostAt = now
        phone.sendInput({ type: 'BUTTON', buttonId: boost.id, pressed: true })
        later(120, () => phone.sendInput({ type: 'BUTTON', buttonId: boost.id, pressed: false }))
      }
    }, Math.round(1_000 / timing.joystickHz))
    stick.unref?.()
  }

  function react(m, { afterRejoin = false } = {}) {
    if (stopped) return
    if (m.mode !== 'joystick') stopStick()
    switch (m.mode) {
      case 'poll':
      case 'choice-cards': {
        if (m.mode === 'poll' && m.locked) return
        const kind = m.mode === 'poll' ? 'poll' : 'cards'
        const target = m.mode === 'poll' ? m.pollId : m.roundId
        const options = m.mode === 'poll' ? m.options : m.cards
        const key = `${kind}:${target}`
        if (!choices.has(key)) {
          const choice = rng.pick(options).id
          choices.set(key, choice)
          later(delay(), () => vote(kind, target, choice, rng.int(2, 4)))
        } else if (afterRejoin && rng.chance(0.6)) {
          // A client that is not sure its vote got through before the drop sends it again.
          later(rng.int(50, 400), () => vote(kind, target, choices.get(key), 1, true))
        }
        return
      }
      case 'qa': {
        if (m.canSubmit && !asked && rng.chance(0.4)) {
          asked = true
          const textValue = `${rng.pick(QUESTIONS)} (${phone.name})`
          later(delay(), () => phone.enqueue(() => phone.submitQuestion(textValue), 'question'))
        }
        for (const q of m.questions) {
          if (upvoted.size >= 2) break
          if (upvoted.has(q.id) || !rng.chance(0.5)) continue
          upvoted.add(q.id)
          later(delay(), () => vote('upvote', q.id, null, rng.int(2, 3)))
        }
        if (afterRejoin && upvoted.size > 0 && rng.chance(0.4)) {
          const again = rng.pick([...upvoted])
          if (m.questions.some((q) => q.id === again)) later(rng.int(50, 400), () => vote('upvote', again, null, 1, true))
        }
        return
      }
      case 'lobby': {
        if (m.selectedColorId !== null && m.ready) return
        const now = Date.now()
        if (now - lobbyAt < 1_500) return
        lobbyAt = now
        const mine = m.colors.find((c) => c.id === m.selectedColorId)
        const color = mine ?? rng.pick(m.colors.filter((c) => !c.taken))
        if (color) later(rng.int(100, 800), () => phone.sendInput({ type: 'LOBBY_UPDATE', colorId: color.id, ready: true }))
        return
      }
      case 'joystick':
        steer(m)
        return
      default:
        return
    }
  }

  phone.onManifest((m) => react(m))
  phone.onRestored(() => {
    if (phone.manifest) react(phone.manifest, { afterRejoin: true })
  })
  if (phone.manifest) react(phone.manifest)

  return {
    stop() {
      stopped = true
      stopStick()
      for (const t of timers) clearTimeout(t)
      timers.clear()
    },
  }
}

/**
 * Drives a Stage Pulse show from a presenter phone: opens a poll, closes it, opens Q&A, closes it,
 * at fixed points of the chaos window. Each press only happens if the presenter controller offers
 * that button right then.
 */
export function attachPresenterDriver(phone, { windowMs, rec }) {
  const timers = []
  let stopped = false
  const press = (buttonId, what) => {
    if (stopped || !phone.isLive) return
    const m = phone.manifest
    const button = m?.mode === 'laser-pad' ? m.actions?.find((a) => a.id === buttonId) : undefined
    if (!button) {
      rec.event(phone.name, 'presenter', `wanted to ${what}, but the presenter controller has no such button now`, 'warn')
      return
    }
    phone.sendInput({ type: 'BUTTON', buttonId, pressed: true })
    setTimeout(() => phone.sendInput({ type: 'BUTTON', buttonId, pressed: false }), 80).unref?.()
    rec.event(phone.name, 'presenter', `pressed "${button.label}"`, 'info')
  }
  const at = (ms, fn) => {
    const t = setTimeout(fn, Math.max(0, ms))
    t.unref?.()
    timers.push(t)
  }
  at(1_500, () => press('launch-poll', 'launch a poll'))
  if (windowMs >= 25_000) {
    at(windowMs * 0.45, () => press('close-poll', 'close the poll'))
    at(windowMs * 0.5, () => press('open-qa', 'open Q&A'))
    at(windowMs - 2_500, () => press('close-qa', 'close Q&A'))
  } else {
    at(windowMs - 2_500, () => press('close-poll', 'close the poll'))
  }
  return {
    stop() {
      stopped = true
      for (const t of timers) clearTimeout(t)
    },
  }
}
