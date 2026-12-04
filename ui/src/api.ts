// The backend API through the host's permission-scoped client (`useAppApi()`), confined to the
// `permissions.api` prefix in app.json: the gateway's signed proxy to this app's own backend.
import type { AppApi } from '@kirocrew/app-sdk'
import type { Report, StartRequest, Status } from './types'

export const APP_NAME = 'screenlink-chaos-harness'
export const API_BASE = `/apps/${APP_NAME}/api`
/** The agent this app ships (agents/screenlink-chaos.json). */
export const AGENT_NAME = 'screenlink-chaos'

/** A refusal with the backend's own sentence, the one a person can act on. */
export class HarnessApiError extends Error {
  readonly status: number
  readonly code: string | undefined
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = 'HarnessApiError'
    this.status = status
    this.code = code
  }
}

function toHarnessError(e: unknown): Error {
  if (typeof e === 'object' && e !== null && typeof (e as { status?: unknown }).status === 'number') {
    const status = (e as { status: number }).status
    const body = String((e as { body?: unknown }).body ?? '')
    try {
      const parsed = JSON.parse(body) as { error?: unknown; code?: unknown }
      if (typeof parsed.error === 'string' && parsed.error) {
        return new HarnessApiError(status, parsed.error, typeof parsed.code === 'string' ? parsed.code : undefined)
      }
    } catch {
      // not JSON: fall through
    }
    if (status === 404) return new HarnessApiError(status, 'The chaos harness backend is not running. Turn the app off and on in Kiro Crew.')
    if (status === 502 || status === 503) return new HarnessApiError(status, 'The chaos harness backend is starting or has stopped. Try again in a moment.')
    return new HarnessApiError(status, `The backend answered HTTP ${status}.`)
  }
  return e instanceof Error ? e : new Error(String(e))
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    throw toHarnessError(e)
  }
}

export function harnessApi(api: AppApi) {
  return {
    status: () => call(() => api.get<Status>(`${API_BASE}/status`)),
    report: (id: string) => call(() => api.get<Report>(`${API_BASE}/runs/${encodeURIComponent(id)}`)),
    start: (req: StartRequest) => call(() => api.post<{ id: string }>(`${API_BASE}/runs`, req)),
    stop: (id: string) => call(() => api.post<{ id: string }>(`${API_BASE}/runs/${encodeURIComponent(id)}/stop`)),
  }
}

export type HarnessApi = ReturnType<typeof harnessApi>
