// A minimal PeerJS signalling client: just enough to open data connections to a ScreenLink host.
// Wire format from PeerJS 1.5 (the client ScreenLink apps ship): JSON over one WebSocket,
// messages OPEN / ERROR / ID-TAKEN / INVALID-KEY / OFFER / ANSWER / CANDIDATE / EXPIRE / LEAVE,
// and a HEARTBEAT from the client every 5 s.

export const PEERJS_CLIENT_VERSION = '1.5.5'

export class DialError extends Error {
  /** @param {'HOST_OFFLINE'|'BROKER_UNREACHABLE'|'BROKER_REFUSED'|'TIMEOUT'|'ICE_FAILED'|'CLOSED'} code */
  constructor(code, message) {
    super(message)
    this.name = 'DialError'
    this.code = code
  }
}

export function brokerUrl(config, id, token) {
  const scheme = config.secure ? 'wss' : 'ws'
  const path = config.path.endsWith('/') ? config.path : `${config.path}/`
  const q = new URLSearchParams({ key: config.key, id, token, version: PEERJS_CLIENT_VERSION })
  return `${scheme}://${config.host}:${config.port}${path}peerjs?${q.toString()}`
}

const token = () => Math.random().toString(36).slice(2)

/** One broker session: one peer id, kept open across a phone's many connections. */
export class BrokerSession {
  /**
   * @param {object} p
   * @param {{host:string,port:number,path:string,secure:boolean,key:string}} p.config
   * @param {string} p.id  PeerJS id: letters, digits and inner dashes
   * @param {typeof WebSocket} [p.WebSocketImpl]
   */
  constructor({ config, id, WebSocketImpl = globalThis.WebSocket, heartbeatMs = 5_000 }) {
    this.config = config
    this.id = id
    this.WebSocketImpl = WebSocketImpl
    this.heartbeatMs = heartbeatMs
    this.ws = null
    this.opening = null
    this.listeners = new Set()
    this.timer = null
    this.closed = false
  }

  get isOpen() {
    return this.ws !== null && this.ws.readyState === 1 && this.opening === null
  }

  /** Resolves once the broker says OPEN; reuses a live session. */
  open(timeoutMs = 10_000) {
    if (this.closed) return Promise.reject(new DialError('CLOSED', 'broker session closed'))
    if (this.isOpen) return Promise.resolve()
    if (this.opening) return this.opening
    this.opening = new Promise((resolve, reject) => {
      let settled = false
      let timeout = null
      let ws = null
      const settle = (err) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        this.opening = null
        if (!err) return resolve()
        try {
          ws?.close()
        } catch {
          // already closed
        }
        if (this.ws === ws) this.ws = null
        reject(err)
      }
      try {
        ws = new this.WebSocketImpl(brokerUrl(this.config, this.id, token()))
      } catch (err) {
        settle(new DialError('BROKER_UNREACHABLE', `cannot open a socket to the pairing server: ${err.message}`))
        return
      }
      this.ws = ws
      timeout = setTimeout(
        () => settle(new DialError('TIMEOUT', `the pairing server ${this.config.host} did not answer in ${timeoutMs / 1000}s`)),
        timeoutMs,
      )
      ws.onmessage = (event) => {
        let msg
        try {
          msg = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
        } catch {
          return
        }
        if (!settled) {
          if (msg.type === 'OPEN') return settle()
          if (msg.type === 'ID-TAKEN') return settle(new DialError('BROKER_REFUSED', 'the pairing server says this peer id is taken'))
          if (msg.type === 'INVALID-KEY') return settle(new DialError('BROKER_REFUSED', 'the pairing server rejected the broker key'))
          if (msg.type === 'ERROR') {
            return settle(new DialError('BROKER_REFUSED', `the pairing server refused: ${msg.payload?.msg ?? 'error'}`))
          }
        }
        for (const listener of this.listeners) listener(msg)
      }
      ws.onerror = () => settle(new DialError('BROKER_UNREACHABLE', `cannot reach the pairing server ${this.config.host}`))
      ws.onclose = () => {
        settle(new DialError('BROKER_UNREACHABLE', `the pairing server ${this.config.host} closed the connection`))
        if (this.ws === ws) this.ws = null
        for (const listener of this.listeners) listener({ type: 'SOCKET-CLOSED' })
      }
    })
    if (!this.timer) {
      this.timer = setInterval(() => this.send({ type: 'HEARTBEAT' }), this.heartbeatMs)
      this.timer.unref?.()
    }
    return this.opening
  }

  send(msg) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg))
  }

  /** Every broker message after OPEN; returns an unsubscribe function. */
  onMessage(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  close() {
    this.closed = true
    clearInterval(this.timer)
    this.timer = null
    this.listeners.clear()
    try {
      this.ws?.close()
    } catch {
      // already closed
    }
    this.ws = null
  }
}
