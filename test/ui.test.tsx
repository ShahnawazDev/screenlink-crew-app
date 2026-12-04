// @vitest-environment jsdom
// The dashboard page, rendered with stand-ins for the host SDK, fed reports the real harness
// produced against the in-memory room (so the page and the report format cannot drift apart).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createRun } from '../harness/run.mjs'
import { summaryOf } from '../harness/store.mjs'
import ChaosHarnessPage from '../ui/src/ChaosHarnessPage'
import { cleanRoom, headline, ms, roomLooksValid } from '../ui/src/format'
import type { Report, Status } from '../ui/src/types'
import { createFakeNetwork } from './support/fake-net.mjs'
import { FakeRoom } from './support/fake-room.mjs'
import { FAST, testOptions } from './support/fixtures.mjs'
import { resetStubSdk, stubApi, stubCalls } from './stubs/app-sdk'

const DEFAULTS: Status['defaults'] = {
  apps: {
    'stage-pulse': { label: 'Stage Pulse', seats: 300, defaultPhones: 8 },
    'couch-arena': { label: 'Couch Arena', seats: 4, defaultPhones: 4 },
  },
  intensities: ['gentle', 'rowdy', 'brutal'],
  limits: { phones: [1, 40], durationSec: [20, 600] },
  bounds: { rttP95Ms: 250, rttMaxMs: 1_500, rejoinP95Ms: 8_000 },
  broker: '0.peerjs.com',
}

let finished: Report
let live: Report

beforeAll(async () => {
  const room = new FakeRoom()
  setTimeout(() => room.openPoll('poll-1'), 300)
  const net = createFakeNetwork(room)
  let mid: Report | null = null
  const run = createRun(testOptions({ app: 'stage-pulse', appLabel: 'Stage Pulse', durationSec: 3 }), {
    dialerFor: net.dialerFor,
    timing: FAST,
    onUpdate: (s: Report) => {
      if (!mid && s.phase === 'chaos' && s.metrics.rtt.count > 5) mid = s
    },
  })
  finished = (await run.start()) as Report
  room.close()
  live = { ...(mid ?? finished), phase: 'chaos', verdict: 'running', chaosEndsAt: Date.now() + 20_000 }
}, 30_000)

afterEach(() => {
  cleanup()
  resetStubSdk()
  localStorage.clear()
})

function serve(status: Status, reports: Record<string, Report> = {}) {
  const posts: { path: string; body: unknown }[] = []
  stubApi.get = (async (path: string) => {
    if (path.endsWith('/status')) return status
    const id = decodeURIComponent(path.split('/runs/')[1] ?? '')
    if (reports[id]) return reports[id]
    throw Object.assign(new Error('not found'), { status: 404, body: '{"error":"No run with that id."}' })
  }) as typeof stubApi.get
  stubApi.post = (async (path: string, body?: unknown) => {
    posts.push({ path, body })
    if (path.endsWith('/runs')) return { id: 'run-20260101-000000-abcd' }
    return { id: 'x', stopping: true }
  }) as typeof stubApi.post
  return posts
}

describe('the chaos harness page', () => {
  it('shows the newest report with every check, its latency and history', async () => {
    serve({ current: null, runs: [summaryOf(finished)], defaults: DEFAULTS }, { [finished.id]: finished })
    render(<ChaosHarnessPage />)
    expect(await screen.findByText('Protocol health')).toBeTruthy()
    for (const check of finished.checks) expect(screen.getByText(check.title)).toBeTruthy()
    expect(screen.getByText('Recent runs')).toBeTruthy()
    expect(screen.getByText('Heartbeat p95')).toBeTruthy()
    expect(screen.getByText(/^Bounds: heartbeat p95 250 ms/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Start chaos run' })).toBeTruthy()
    expect(finished.verdict).toBe('pass')
    expect(screen.getAllByText('Pass').length).toBeGreaterThan(1)
  })

  it('offers one action while a run is live: stop it', async () => {
    const posts = serve({ current: live, runs: [summaryOf(live)], defaults: DEFAULTS })
    render(<ChaosHarnessPage />)
    const stop = await screen.findByRole('button', { name: 'Stop run' })
    expect(screen.queryByRole('button', { name: 'Start chaos run' })).toBeNull()
    expect(screen.getByText('Injecting chaos')).toBeTruthy()
    await act(async () => fireEvent.click(stop))
    expect(posts).toEqual([{ path: `/apps/screenlink-chaos-harness/api/runs/${live.id}/stop`, body: undefined }])
  })

  it('starts a run with what the form says', async () => {
    const posts = serve({ current: null, runs: [], defaults: DEFAULTS })
    render(<ChaosHarnessPage />)
    expect(await screen.findByText('No chaos runs yet')).toBeTruthy()
    const start = screen.getByRole('button', { name: 'Start chaos run' })
    expect((start as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('e.g. CDKRX'), { target: { value: 'cdk-rx' } })
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Chaos level' })).getByRole('radio', { name: 'Brutal' }))
    expect((start as HTMLButtonElement).disabled).toBe(false)
    await act(async () => fireEvent.click(start))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({
      path: '/apps/screenlink-chaos-harness/api/runs',
      body: { app: 'stage-pulse', room: 'CDKRX', phones: 8, durationSec: 60, intensity: 'brutal' },
    })
  })

  it("explains the backend's refusal in its own words", async () => {
    serve({ current: null, runs: [], defaults: DEFAULTS })
    stubApi.post = (async () => {
      throw Object.assign(new Error('400'), { status: 400, body: '{"error":"Enter the room code shown on the ScreenLink screen.","code":"bad_options"}' })
    }) as typeof stubApi.post
    render(<ChaosHarnessPage />)
    fireEvent.change(await screen.findByPlaceholderText('e.g. CDKRX'), { target: { value: 'ABCDE' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start chaos run' })))
    expect((await screen.findByRole('alert')).textContent).toContain('Enter the room code shown on the ScreenLink screen.')
  })

  it('hands the room to the chaos agent as a draft', async () => {
    serve({ current: null, runs: [summaryOf(finished)], defaults: DEFAULTS }, { [finished.id]: finished })
    render(<ChaosHarnessPage />)
    await screen.findByText('Protocol health')
    fireEvent.click(screen.getByRole('button', { name: 'Ask the chaos agent' }))
    expect(stubCalls.chats[0]).toMatchObject({ agent: 'screenlink-chaos', autoSend: false })
    expect(stubCalls.chats[0]?.message).toContain(`room ${finished.room}`)
  })
})

describe('format helpers', () => {
  it('formats latency', () => {
    expect(ms(null)).toBe('-')
    expect(ms(3.25)).toBe('3.3 ms')
    expect(ms(42.4)).toBe('42 ms')
    expect(ms(1_500)).toBe('1.5 s')
  })

  it('cleans room codes but keeps pasted links', () => {
    expect(cleanRoom('cdk-rx0')).toBe('CDKRX')
    expect(cleanRoom(' http://x/?phone=1&room=CDKRX ')).toBe('http://x/?phone=1&room=CDKRX')
    expect(roomLooksValid('CDKRX')).toBe(true)
    expect(roomLooksValid('CDL')).toBe(false)
    expect(roomLooksValid('ABCDL')).toBe(false)
  })

  it('writes a headline a person can read', () => {
    expect(headline(finished)).toMatch(/All \d+ checks passed/)
    expect(headline({ ...finished, verdict: 'error', phase: 'error', error: 'No host.' })).toBe('No host.')
    const t = Date.now()
    expect(headline({ ...live, chaosEndsAt: t + 12_000 }, t)).toBe('12s of chaos left. No check has failed so far.')
    expect(headline({ ...live, counts: { ...live.counts, fail: 1 }, chaosEndsAt: t + 1_000 }, t)).toBe('1s of chaos left. 1 check failing so far.')
  })
})
