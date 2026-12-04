// In-memory links between simulated phones and a room, with hooks to tamper with the traffic.
// Delivery is asynchronous and in order per direction, like an ordered data channel.

const later = (ms, fn) => {
  const t = setTimeout(fn, ms)
  t.unref?.()
}

/**
 * @param {{ attach(linkId: string, send: (raw: string) => void): { receive(raw: string): void, close(): void } }} room
 * @param {object} [opts]
 * @param {number} [opts.latencyMs]       one-way delay
 * @param {number} [opts.extraHostLatencyMs]  added to every host -> phone packet (keeps order)
 * @param {(raw: string, link: { id: string }) => string | string[] | null} [opts.tamperOut]  host -> phone
 */
export function createFakeNetwork(room, { latencyMs = 1, extraHostLatencyMs = 0, tamperOut = null } = {}) {
  let counter = 0
  const links = new Set()

  async function dial() {
    await new Promise((r) => later(latencyMs * 2, r))
    const id = `F${++counter}`
    const messageListeners = []
    const closeListeners = []
    let closed = false
    const link = {
      id,
      get isOpen() {
        return !closed
      },
      send(raw) {
        if (closed) return false
        later(latencyMs, () => port.receive(raw))
        return true
      },
      onMessage: (l) => messageListeners.push(l),
      onClose: (l) => closeListeners.push(l),
      close() {
        if (closed) return
        closed = true
        links.delete(link)
        later(latencyMs, () => port.close())
      },
      /** The room side hangs up (e.g. the host tab closed). */
      hangUp(reason = 'the host closed the data channel') {
        if (closed) return
        closed = true
        links.delete(link)
        port.close()
        for (const l of closeListeners) l(reason)
      },
    }
    const deliver = (raw) => {
      later(latencyMs + extraHostLatencyMs, () => {
        if (!closed) for (const l of messageListeners) l(raw)
      })
    }
    const port = room.attach(id, (raw) => {
      if (closed) return
      const out = tamperOut ? tamperOut(raw, link) : raw
      if (out === null || out === undefined) return
      for (const r of Array.isArray(out) ? out : [out]) deliver(r)
    })
    links.add(link)
    return link
  }

  return {
    dial,
    dialerFor: () => ({ dial, close() {} }),
    links,
  }
}
