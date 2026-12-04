// A run over real WebRTC links, saving its report as it goes.
import { createRtcDialer } from './rtc.mjs'
import { createRun } from './run.mjs'

/**
 * @param {object} options  `parseRunOptions(...).value`
 * @param {{ source: 'panel'|'cli', store?: ReturnType<import('./store.mjs').createStore>,
 *           onUpdate?: (snapshot: object, meta: { final: boolean }) => void, timing?: object }} deps
 */
export function createLiveRun(options, { source, store = null, onUpdate, timing } = {}) {
  let saving = Promise.resolve()
  const run = createRun(options, {
    source,
    ...(timing ? { timing } : {}),
    dialerFor: () => createRtcDialer({ app: options.app, room: options.room, broker: options.broker }),
    onUpdate: (snapshot, meta) => {
      onUpdate?.(snapshot, meta)
      // Writes are chained, so two snapshots never race each other onto disk.
      if (store) saving = saving.then(() => store.save(snapshot)).catch(() => {})
    },
  })
  return { run, flush: () => saving }
}
