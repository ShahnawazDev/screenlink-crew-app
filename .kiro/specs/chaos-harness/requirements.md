# Requirements: ScreenLink Protocol Chaos Harness

## Introduction

A Kiro Crew app that connects simulated phones to a running ScreenLink room (Couch Arena, Stage Pulse, or any app on `@screenlink/core`), injects randomized disconnect/rejoin bursts and duplicate vote packets, verifies that the room state stays consistent and latency stays within bounds, and shows a live pass/fail protocol health dashboard. It ships an ACP agent and a reusable skill that run the same harness from chat.

## Glossary

- **Host**: the ScreenLink app page that owns a room (`RoomHost` in `@screenlink/core`).
- **Link**: one WebRTC data channel from a simulated phone to the host.
- **Seat**: the host's record of one `playerId`; *active* or *ghost* (kept for the 30 s grace period).
- **Ballot**: a poll, a vote-card round, or one Q&A question being upvoted.
- **Barrier**: a HEARTBEAT whose PONG proves the host has answered every packet sent before it on that link.

## Requirement 1: Connect simulated phones

**User story**: As someone about to run a ScreenLink session, I want simulated phones to join my real room, so the test exercises the same path real phones take.

1. WHEN a run starts THE SYSTEM SHALL open one PeerJS broker session per simulated phone on the broker the ScreenLink apps use (default `0.peerjs.com`) and a WebRTC data channel to the host id `screenlink-<app>-<ROOM>` with `serialization: "raw"`.
2. WHEN a link opens THE SYSTEM SHALL send `JOIN` and treat `WELCOME`, `ROLE_DENIED` or a `MANIFEST` as seated.
3. IF the host answers `ROOM_FULL` to a phone that never had a seat THEN THE SYSTEM SHALL record the phone as refused, keep it out of the chaos, and not count it as a failure.
4. IF no phone gets a seat THEN THE SYSTEM SHALL end the run with verdict `error` and one sentence naming the cause (no host online, broker unreachable, room full, or no data channel).
5. THE SYSTEM SHALL send only packets the ScreenLink protocol v1 schemas accept, and SHALL heartbeat every second like the real phone client.

## Requirement 2: Inject chaos

**User story**: As a tester, I want the phones to fail the ways real phones do, at random but reproducibly.

1. WHEN the chaos window runs THE SYSTEM SHALL follow a plan generated from a seed, containing per-phone drops, drop/rejoin bursts, silent stalls, room-wide blips and seat takeovers, scaled by the chosen intensity (gentle, rowdy, brutal).
2. THE SYSTEM SHALL include every enabled scenario at least once in any plan whose window can hold it.
3. WHEN a phone drops THE SYSTEM SHALL close its link without a goodbye packet, wait the planned gap, redial and send `REJOIN` (or `JOIN`, as a reloaded tab would).
4. WHEN a phone stalls THE SYSTEM SHALL keep its link open and send nothing for longer than the host's 3.5 s heartbeat timeout.
5. WHEN a takeover runs THE SYSTEM SHALL open a second link for the same `playerId` while the first is still open.
6. WHILE a ballot is open on a phone's controller THE SYSTEM SHALL send 2 to 4 identical vote packets for it, followed by a barrier, and MAY resend the vote once after a rejoin.
7. WHEN the same seed and seated-phone count are given THE SYSTEM SHALL produce the same plan.

## Requirement 3: Verify consistency and latency

**User story**: As a ScreenLink developer, I want each promise of the protocol checked, so a failure points at the code that broke it.

1. THE SYSTEM SHALL fail *Packets match the protocol* WHEN any host packet fails strict decoding.
2. THE SYSTEM SHALL fail *Rejoins keep the same seat* WHEN a phone away for less than the grace period receives `WELCOME`, `ROOM_FULL` or `SEAT_EXPIRED` in reply to its rejoin.
3. THE SYSTEM SHALL fail *Live phones are never ghosted* WHEN a phone receives `WELCOME_BACK` without having rejoined or stalled, unless its own heartbeat timer was late.
4. THE SYSTEM SHALL fail *Silent phones are ghosted, then welcomed back* WHEN the first heartbeat after a stall gets a `PONG` with no `WELCOME_BACK` before it.
5. THE SYSTEM SHALL fail *A second connection takes the seat cleanly* WHEN the old link of a takeover gets no `SEAT_MOVED`, or receives any packet after it.
6. THE SYSTEM SHALL fail *Controller revisions never go backwards* WHEN, within one seat, a `MANIFEST` revision is lower than one the phone already received.
7. THE SYSTEM SHALL fail *Duplicate votes count once* WHEN, for one phone and one ballot, packets sent minus `DUPLICATE_VOTE` minus closed-ballot refusals is not 1, or is 0 while a `DUPLICATE_VOTE` was received.
8. WHEN the chaos window ends THE SYSTEM SHALL reconnect every seated phone, let the room go quiet, send `REJOIN` on each live seat, and fail *Every phone ends on the latest controller* WHEN the host returns a newer controller than the phone shows.
9. THE SYSTEM SHALL fail *Heartbeat round trip within bounds* WHEN the HEARTBEAT to PONG p95 or maximum exceeds its bound (defaults 250 ms and 1500 ms) or a heartbeat on an open link goes unanswered for 3 s.
10. THE SYSTEM SHALL fail *Rejoins finish within bounds* WHEN redial-to-restored p95 exceeds its bound (default 8 s) or a rejoin never finishes.
11. IF a check had nothing to test THEN THE SYSTEM SHALL mark it skipped with the reason and how to cover it, never passed.
12. WHEN a run ends THE SYSTEM SHALL send `DISCONNECT user` from every seated phone, so the host frees the seats at once.

## Requirement 4: Live dashboard

**User story**: As the person running the test, I want to watch the room's health as it happens.

1. THE SYSTEM SHALL add a **Chaos Harness** page to the Kiro Crew dashboard.
2. WHILE no run is live THE SYSTEM SHALL show the run form with one primary action, **Start chaos run**, disabled until the app slug, room code, phone count and duration are valid.
3. WHILE a run is live THE SYSTEM SHALL refresh about once a second and show the phase, time left, every check's status, latency, each phone's state and the event log, with **Stop run** as the only action.
4. WHEN a run ends THE SYSTEM SHALL show its verdict and keep the report under **Recent runs** (newest 30).
5. WHEN a run is started from the CLI with `--save-dir` set to the app's data directory THE SYSTEM SHALL show it on the page while it runs.

## Requirement 5: Agent and skill

1. THE SYSTEM SHALL ship an ACP agent `screenlink-chaos` that asks for a missing app or room code, runs the harness CLI with `--save-dir` set to the app's data directory, and explains failing checks and where to look.
2. THE SYSTEM SHALL ship a skill `screenlink-chaos` that documents the CLI, the scenarios, the checks and the ScreenLink code each check guards, with a launcher at `scripts/chaos.mjs`.
3. THE CLI SHALL exit 0 on pass, 1 on a failed check, 2 when it could not run, and 130 when stopped.

## Requirement 6: Safety

1. THE SYSTEM SHALL reject every backend `/api` request that does not carry a valid Kiro Crew gateway signature, and SHALL bind the backend to loopback only.
2. THE SYSTEM SHALL contain no API keys or secrets, and SHALL never write or log a presenter key.
3. THE SYSTEM SHALL validate run options at the API and the CLI with one schema, and answer invalid input with one sentence a person can act on.
