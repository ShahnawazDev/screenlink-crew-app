# Design: ScreenLink Protocol Chaos Harness

## Overview

One engine (`harness/`), four ways in: the dashboard page through the app backend, the CLI, the agent and the skill. The engine runs simulated phones that behave like `PhoneSession` in `@screenlink/core/src/phone/session.ts` and check every answer against what `room/reducer.ts` and `room/host.ts` promise.

```
Chaos Harness page --signed proxy--> backend/app.mjs --createLiveRun--> harness/run.mjs
agent / skill ----> bin/chaos.mjs  --createLiveRun--> harness/run.mjs --save-dir--> <data>/runs/<id>.json <-- backend lists
harness/run.mjs: SimPhone x N --(rtc.mjs: werift + broker.mjs)--> PeerJS broker --> ScreenLink host (browser)
```

## Decisions

- **Phones live in Node, not in the dashboard page.** The dashboard's CSP blocks the broker's WebSocket, and a page cannot hold 40 WebRTC links for a minute reliably. BroadcastChannel cannot cross origins. Headless browsers per phone were rejected as heavy and unavailable on many machines.
- **werift for WebRTC**: pure JavaScript, works on Windows without a compiler. A spike against Stage Pulse in Chrome opened a data channel in about 1.2 s and measured 1.5 to 3.4 ms heartbeat round trips. `node-datachannel` (native) stays the fallback.
- **Own PeerJS signalling client** (`broker.mjs`): PeerJS itself expects a browser. The wire format is PeerJS 1.5's (`OPEN`, `OFFER` with `type: "data"`, `serialization: "raw"`, `CANDIDATE`, `ANSWER`, `EXPIRE`). One broker session per phone, kept across that phone's links.
- **Protocol copy** (`protocol.mjs`): npm cannot install `@screenlink/core` out of the ScreenLink monorepo, so the schemas are copied (commit `4b9a24b`) and pinned by tests, including a run against the real `RoomHost` when a checkout is present.
- **Agent tools**: third-party apps cannot declare `agentTools`, so the agent and the skill drive the CLI. Runs reach the page through report files in the app's data directory, not through the backend (an agent cannot sign gateway requests).
- **Barrier-based judging**: the host answers each link in order, so a HEARTBEAT's PONG means every packet before it has been answered. Votes, Q&A answers, stalls and the final probe are all judged at a barrier, never on timers alone.

## Components

- `SimPhone` (`phone.mjs`): link lifecycle (`start`, `redial`, `helloAndWait`), chaos actions (`drop`, `burst`, `stall`, `takeover`, `voteBurst`, `submitQuestion`, `settleProbe`, `leave`), and the per-packet checks in `onPacket` / `onNotice` / `onManifestPacket` / `onPong`. Actions run one at a time through `enqueue`.
- `planChaos` (`plan.mjs`): pure, seeded by `createRng` (mulberry32).
- `VoteLedger` and `judge` (`ledger.mjs`): exactly-once accounting per `(phone, ballot)`.
- `Recorder` (`recorder.mjs`) and `evaluateChecks` / `verdictOf` (`checks.mjs`): violations, notes, samples, counters into ten check results.
- `createRun` (`run.mjs`): phases `connecting -> chaos -> settling -> finished` (or `stopped` / `error`), `snapshot()` as the report.
- Backend (`backend/app.mjs`): `GET /health`, `GET /api/status`, `GET /api/runs/:id`, `POST /api/runs`, `POST /api/runs/:id/stop`; `verifyGatewayRequest` on every `/api` call.

## Correctness properties

1. *Plan determinism*: for any seed, phone count, window and intensity, `planChaos` returns the same events, sorted by time, every event inside the window, every phone index real, every stall ending inside the window. (`test/plan.test.mjs`, 1,000 runs.)
2. *Ledger soundness*: for any sequence of vote bursts against a correct room (the first copy counted, later copies `DUPLICATE_VOTE`, copies after the close `BALLOT_CLOSED`), the ledger reports no failure. (`test/ledger.test.mjs`, 1,000 runs.)
3. *Ledger completeness*: for any such sequence where the room skips one `DUPLICATE_VOTE` (a counted duplicate), the ledger reports exactly one failure. (1,000 runs.)
4. *Every check can fail*: for each check there is a room bug that fails it while a correct room passes it. (`test/harness.integration.test.mjs`.)
5. *Agreement with the real room*: against `RoomHost` from `@screenlink/core`, every check passes and every seat is freed at the end. (`test/real-room.test.mjs`.)
6. *Report safety*: for any run options, the stored report contains no presenter key. (`test/options.test.mjs`.)

## Error handling

- `DialError` codes (`HOST_OFFLINE`, `BROKER_UNREACHABLE`, `BROKER_REFUSED`, `TIMEOUT`, `ICE_FAILED`) become one sentence when no phone gets a seat.
- A burst whose link drops before its barrier is marked inconclusive, not judged; late notices for it are absorbed.
- After `SEAT_EXPIRED`, pending heartbeats on that link are abandoned (the host answers them with `SEAT_EXPIRED`, not `PONG`), so round-trip matching stays aligned.
- A phone's own late timer (machine busy) is recorded as a note, not blamed on the host.
