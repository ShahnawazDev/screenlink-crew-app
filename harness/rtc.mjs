// WebRTC links from Node to a ScreenLink host, using werift (pure JavaScript WebRTC, no native
// build) and the PeerJS broker. The host side is the PeerJS 1.5 client inside the ScreenLink app:
// it answers an OFFER for a `data` connection with `serialization: "raw"`, then trades strings.
import { RTCPeerConnection } from 'werift'
import { BrokerSession, DialError } from './broker.mjs'
import { MAX_PACKET_BYTES, hostPeerId } from './protocol.mjs'

/** STUN only. The ScreenLink host gathers relay candidates of its own when it needs them. */
export const DEFAULT_ICE_SERVERS = Object.freeze([{ urls: 'stun:stun.l.google.com:19302' }])

const rand = (n) => {
  let out = ''
  while (out.length < n) out += Math.random().toString(36).slice(2)
  return out.slice(0, n)
}

let linkCounter = 0

/** One open data channel to the host. Strings in, strings out. */
class RtcLink {
  constructor({ pc, dc, detach }) {
    this.id = `L${++linkCounter}`
    this.pc = pc
    this.dc = dc
    this.detach = detach
    this.closed = false
    this.messageListeners = []
    this.closeListeners = []
    dc.onMessage.subscribe((data) => {
      if (this.closed) return
      const raw = typeof data === 'string' ? data : Buffer.from(data).toString('utf8')
      if (raw.length > MAX_PACKET_BYTES * 2) return // the host never sends more than 16 KiB
      for (const listener of this.messageListeners) listener(raw)
    })
    dc.stateChanged.subscribe((state) => {
      if (state === 'closed') this.finish('the host closed the data channel')
    })
    pc.connectionStateChange.subscribe((state) => {
      if (state === 'failed' || state === 'closed') this.finish(`the WebRTC connection ${state}`)
    })
  }

  get isOpen() {
    return !this.closed && this.dc.readyState === 'open'
  }

  send(raw) {
    if (!this.isOpen) return false
    try {
      this.dc.send(raw)
      return true
    } catch {
      return false
    }
  }

  onMessage(listener) {
    this.messageListeners.push(listener)
  }

  onClose(listener) {
    this.closeListeners.push(listener)
  }

  /** Drops the link at once, the way a phone losing Wi-Fi would: no goodbye packet. */
  close() {
    this.finish('closed by the harness')
  }

  finish(reason) {
    if (this.closed) return
    this.closed = true
    this.detach()
    this.pc.close().catch(() => {})
    for (const listener of this.closeListeners) listener(reason)
    this.messageListeners = []
    this.closeListeners = []
  }
}

/**
 * The dialer for one simulated phone: one broker session (one PeerJS id), and a fresh
 * RTCPeerConnection for every link it opens.
 */
export function createRtcDialer({ app, room, broker, iceServers = DEFAULT_ICE_SERVERS, PeerConnection = RTCPeerConnection }) {
  const target = hostPeerId(app, room)
  const session = new BrokerSession({ config: broker, id: `slchaos${rand(12)}` })
  const links = new Set()

  async function dial({ timeoutMs = 20_000 } = {}) {
    const started = Date.now()
    await session.open(Math.min(timeoutMs, 12_000))
    const connectionId = `dc_${rand(12)}`
    const pc = new PeerConnection({ iceServers: iceServers.map((s) => ({ ...s })) })
    const dc = pc.createDataChannel(connectionId, { ordered: true })

    return new Promise((resolve, reject) => {
      let done = false
      let link = null
      const unsubscribe = session.onMessage((msg) => {
        if (msg.type === 'SOCKET-CLOSED') {
          if (!done) fail(new DialError('BROKER_UNREACHABLE', 'lost the pairing server while connecting'))
          return
        }
        if (msg.type === 'EXPIRE' && msg.src === target) {
          if (!done) fail(new DialError('HOST_OFFLINE', `no ScreenLink host is online for room ${room} in ${app}`))
          return
        }
        const payload = msg.payload
        if (!payload || payload.connectionId !== connectionId) return
        if (msg.type === 'ANSWER' && payload.sdp) {
          pc.setRemoteDescription(payload.sdp).catch((err) => {
            if (!done) fail(new DialError('ICE_FAILED', `the host's answer was not usable: ${err.message}`))
          })
        } else if (msg.type === 'CANDIDATE' && payload.candidate) {
          pc.addIceCandidate(payload.candidate).catch(() => {}) // one bad candidate is not fatal
        }
      })
      const timer = setTimeout(
        () => fail(new DialError('TIMEOUT', `no data channel to room ${room} after ${Math.round(timeoutMs / 1000)}s`)),
        Math.max(1_000, timeoutMs - (Date.now() - started)),
      )
      const fail = (err) => {
        if (done) return
        done = true
        clearTimeout(timer)
        unsubscribe()
        pc.close().catch(() => {})
        reject(err)
      }

      pc.onIceCandidate.subscribe((candidate) => {
        if (!candidate || done) return
        session.send({ type: 'CANDIDATE', payload: { candidate: candidate.toJSON(), type: 'data', connectionId }, dst: target })
      })
      pc.connectionStateChange.subscribe((state) => {
        if (state === 'failed' && !done) fail(new DialError('ICE_FAILED', `no network path to the host of room ${room}`))
      })
      dc.stateChanged.subscribe((state) => {
        if (state !== 'open' || done) return
        done = true
        clearTimeout(timer)
        link = new RtcLink({
          pc,
          dc,
          detach: () => {
            unsubscribe()
            links.delete(link)
          },
        })
        links.add(link)
        resolve(link)
      })

      ;(async () => {
        try {
          await pc.setLocalDescription(await pc.createOffer())
          const local = pc.localDescription
          session.send({
            type: 'OFFER',
            payload: {
              sdp: { type: local.type, sdp: local.sdp },
              type: 'data',
              connectionId,
              label: connectionId,
              reliable: true,
              serialization: 'raw',
            },
            dst: target,
          })
        } catch (err) {
          fail(new DialError('ICE_FAILED', `could not create a WebRTC offer: ${err.message}`))
        }
      })()
    })
  }

  return {
    dial,
    /** Closes every link and the broker session. */
    close() {
      for (const link of [...links]) link.close()
      session.close()
    },
  }
}
