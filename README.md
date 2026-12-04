<p align="center"><img src="assets/icon.png" width="96" height="96" alt="App icon: a purple phone outline with a green pulse line running through it"></p>

# ScreenLink Protocol Chaos Harness

A [Kiro Crew](https://kiro.dev/docs/crew/apps/) app that chaos-tests a live [ScreenLink](https://github.com/ShahnawazDev/screenlink) room. Once it is on, Kiro Crew gets a **Chaos Harness** page, a `screenlink-chaos` agent and a reusable `screenlink-chaos` skill. You give it a room code; simulated phones join that room over WebRTC, then drop and rejoin in bursts, go silent, hand their seat to a second connection and send duplicate vote packets, while ten protocol checks and two latency bounds fill in a live pass/fail report.

**Get started:** run `kirocrew app install https://github.com/ShahnawazDev/screenlink-crew-app.git`, then turn on **ScreenLink Protocol Chaos Harness** under **Apps → Library**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/chaos-harness-dark.png">
  <img src="docs/media/chaos-harness-light.png" alt="The Chaos Harness page after a Stage Pulse run: a green Pass verdict, all ten protocol checks marked Pass, the form for the next run, and latency cards showing a heartbeat p95 of 8 ms and a rejoin p95 of 889 ms over 78 rejoins">
</picture>

## The problem it solves

You are about to run a talk with Stage Pulse, or a game night with Couch Arena, and the phones in the room will misbehave: Wi-Fi drops, a phone hops from Wi-Fi to mobile data, someone reloads the page, someone double-taps a vote. ScreenLink promises that a phone coming back keeps its seat, that a vote counts once however many times it arrives, and that every phone ends up on the controller the big screen is showing. Checking those promises by hand takes a pile of phones and a lot of airplane-mode toggling, and you still cannot see whether a repeated vote was counted twice. This app does it with up to 40 simulated phones in about a minute, and tells you which promise broke, on which phone, and when.

## Top 3 use cases

### 1. Rehearse a talk before you go on stage

Open your Stage Pulse deck, read the room code off the screen, and start a 60-second run with the presenter link pasted in. The harness's presenter phone opens a poll, closes it, opens Q&A and closes it, while eight audience phones vote, ask questions, upvote, drop out and come back. A green **Pass** means the room kept every phone in its seat and counted every vote once under the abuse.

![A Stage Pulse run in progress: "Injecting chaos, 36s of chaos left", seven checks already passing and three still watching, a grid of nine simulated phones (some reconnecting, one stalled) and an event log of drops and rejoins](docs/media/stage-pulse-live.png)

### 2. Check that a Couch Arena match survives a flaky couch

Start a 90-second run against the Couch Arena lobby. Four phones pick colours, ready up and race, losing their connection every few seconds; after the 45-second race they vote on the next modifier with duplicate packets. The report shows whether rejoining racers kept their seat, whether the vote counted each racer once, and how long a rejoin took.

![A finished Couch Arena run: Pass, 55 rejoins every one back in the same seat, 12 vote packets on 4 ballots each counted once, 53 links dropped](docs/media/couch-arena-report.png)

### 3. Catch a regression after changing ScreenLink's room code

You changed how the room handles reconnects. Ask the `screenlink-chaos` agent in chat to test the room; it runs the harness, the run appears live on the Chaos Harness page, and the agent explains each failing check and where in the room code to look. After your fix, it replays the same chaos plan from the seed the report printed.

![A run started from the command line, the way the agent starts one, shown on the page as "started by the agent or CLI": Fail, with "Heartbeat round trip within bounds" failing because p95 7.9 ms is over a 2 ms bound](docs/media/cli-run-failing-check.png)

In this picture the heartbeat bound was set to 2 ms on purpose (`--rtt-p95 2`), so one check fails and you can see how a failure reads: the check, what the host did, and the bound it broke.

## How to use it

### Install

The app is not in the Kiro Crew App Store yet, so it installs from this repository:

1. Run `kirocrew app install https://github.com/ShahnawazDev/screenlink-crew-app.git` (or the path of a local copy of this folder).
2. In Kiro Crew, open **Apps → Library** and turn the app on. Kiro Crew asks you to trust it, because it runs a backend on your machine.
3. **Chaos Harness** appears in the sidebar. The first start takes a little longer while Kiro Crew installs the backend's two dependencies.

### Run a chaos test

1. Open the ScreenLink app's host screen (Couch Arena or Stage Pulse) in its own browser window and keep it visible. Browsers slow down timers in hidden tabs, which the harness would report as a slow host. No ScreenLink checkout? Use the live demo: [Stage Pulse](https://screenlink-stage-pulse.vercel.app) or [Couch Arena](https://screenlink-couch-arena.vercel.app).
2. Open **Chaos Harness**. The first time, the page is the run form and a "No chaos runs yet" note:

   ![The first visit to the Chaos Harness page: the New chaos run form with Stage Pulse selected, empty room code, 8 phones, 60 seconds, Rowdy, an empty presenter link field, and a disabled Start chaos run button that says "Type the room code shown on the big screen"](docs/media/first-run.png)

3. Under **New chaos run**, choose the **ScreenLink app** (**Stage Pulse**, **Couch Arena**, or **Other app** with its name), type the **Room code** from the big screen, and pick **Phones**, **Chaos for (seconds)** and a **Chaos level** (**Gentle**, **Rowdy** or **Brutal**).
4. For Stage Pulse, paste the **Presenter link** so the harness can open a poll and Q&A itself: on the Stage Pulse screen choose **Open Presenter Phone** and copy the address of the window it opens. Without it, press **P** (poll) and **Q** (Q&A) on the big screen during the run.
5. Select **Start chaos run**. The page now shows the run live: the verdict, each check as it is proven or broken, latency, every simulated phone, and the event log. **Stop run** ends it early.
6. When the run ends, the verdict reads **Pass** or **Fail**. Each failing check lists its evidence: when it happened, which phone, and what the host did. Earlier runs stay under **Recent runs**; select one to read its report again.

To hand a room to the agent instead, select **Ask the chaos agent**. It opens a chat with a draft message; add the room code if it asks for one and send it.

### What it checks

| Check | Passes when |
| --- | --- |
| Packets match the protocol | Every packet from the host decodes under ScreenLink protocol v1. |
| Rejoins keep the same seat | A phone that comes back within the 30-second grace period gets its seat back, never a new one. |
| Live phones are never ghosted | A phone that keeps sending heartbeats is never treated as gone. |
| Silent phones are ghosted, then welcomed back | A phone silent for longer than the host's timeout is marked gone, then welcomed back on its next packet. |
| A second connection takes the seat cleanly | When a second connection claims a seat, the first is told and ignored from then on. |
| Controller revisions never go backwards | A phone never receives an older controller after a newer one. |
| Duplicate votes count once | Repeated vote packets count once per phone; the copies are refused as duplicates. |
| Every phone ends on the latest controller | After the chaos, every phone shows the controller the host holds for it. |
| Heartbeat round trip within bounds | Heartbeat round trips stay under 250 ms at the 95th percentile and 1.5 s at worst, and none goes unanswered. |
| Rejoins finish within bounds | 95% of rejoins finish within 8 seconds, and all of them finish. |

A check that had nothing to test shows **Skipped** and says why, for example when no poll was opened during the run.

### Limits

- 1 to 40 simulated phones per run, and a chaos window of 20 to 600 seconds. One run at a time from the page.
- Phones past a room's capacity are refused with "room full", which the run expects. Couch Arena seats four.
- The phones pair through the free public PeerJS server, like the ScreenLink apps. A host that uses its own pairing server needs the harness's command line, which can point at it.
- The harness tests the room's protocol behaviour as a phone sees it. It does not look at the host's screen, and it is not a load test of the pairing server.
- It only connects to the room you name. It never changes the host's settings or files.

About the pictures: they were taken from a throwaway Kiro Crew 0.14.1 gateway on Windows, with this app installed from this repository. Every run in them was real, against the Stage Pulse and Couch Arena host screens from the ScreenLink repository's dev servers; the numbers are from those runs.

### Your data

- Reports are kept on this machine in Kiro Crew's data folder for the app (`~/.kiro/crew/apps/screenlink-chaos-harness/data/runs/`), the newest 30 runs.
- What leaves the machine: pairing messages through `0.peerjs.com`, an address lookup through Google's public STUN server, and the test traffic itself, which goes straight to the ScreenLink host (or through the host's relay server when no direct path exists). No account, no API key, no telemetry.
- A presenter link carries the room's presenter key. The harness uses it in memory for that run and never writes it to a report.
- Turning the app off stops its backend. `kirocrew app uninstall screenlink-chaos-harness` removes it and keeps its reports unless you ask Kiro Crew to delete the data too.

## Development

### Layout

```
app.json                  Kiro Crew manifest: backend, UI page, agent, skill, permissions
backend/server.mjs        backend entry (Node): loopback only, verifies the gateway's signature
backend/app.mjs           routes: /health, /api/status, /api/runs, /api/runs/:id, /api/runs/:id/stop
backend/auth.mjs          X-KiroCrew-Proxy (v1) and X-KiroCrew-Proxy-V2 HMAC verification
harness/                  the engine, shared by the backend, the CLI, the agent and the skill
  protocol.mjs            ScreenLink protocol v1 as Zod schemas (copied from @screenlink/core)
  broker.mjs, rtc.mjs     PeerJS signalling client and werift WebRTC data channels
  phone.mjs               one simulated phone: the real client's behaviour plus every check
  autopilot.mjs           what a phone does per controller (votes, Q&A, lobby, joystick); presenter driver
  plan.mjs                the seeded chaos plan
  ledger.mjs              exactly-once vote accounting
  checks.mjs, recorder.mjs  check verdicts, event log, latency samples
  run.mjs                 one run: connect, chaos, settle, probe, report
  store.mjs               reports on disk; options.mjs, cli.mjs, format.mjs
bin/chaos.mjs             command line (`node bin/chaos.mjs --help`)
agents/screenlink-chaos.json             the ACP agent
skills/screenlink-chaos/SKILL.md         the reusable skill, with scripts/chaos.mjs as its launcher
ui/src/                   dashboard page (React 18, host SDK components); ui/dist/index.mjs is committed
test/                     Vitest: unit, property-based (fast-check), integration, backend and UI tests
docs/media/               README screenshots (1600 px PNG)
.kiro/                    steering, the spec this app was built from, and hooks
```

### Commands

```
npm install
npm test                  all tests (about 15 s)
npm run typecheck         TypeScript check of the UI
npm run build:ui          rebuild ui/dist/index.mjs (commit it)
npm run dev:backend       backend on http://127.0.0.1:5491 without the gateway signature check
npm run chaos -- --app stage-pulse --room CDKRX --duration 60
```

The CLI exits 0 on pass, 1 on a failed check, 2 when it could not run and 130 when stopped. `--save-dir <dir>` writes the live report to `<dir>/runs`, which is how agent runs reach the dashboard; `--json` prints the full report.

### How a simulated phone talks to the room

A ScreenLink host registers `screenlink-<app>-<ROOM>` with the PeerJS broker and accepts PeerJS `data` connections with `serialization: "raw"`. Each simulated phone keeps one broker session and opens a fresh `RTCPeerConnection` from [werift](https://github.com/shinyoshiaki/werift-webrtc) (pure JavaScript, so nothing to compile on Windows) for every link: it sends the PeerJS `OFFER`, trades `CANDIDATE`s, and then speaks the ScreenLink protocol over the data channel. Every host packet is decoded with strict schemas, and the harness only sends packets the host's schemas accept.

Votes are judged with a barrier: after a burst of identical vote packets the phone sends a heartbeat, and the host's ordered answers mean every reply to the burst has arrived before that heartbeat's `PONG`. For one phone and one ballot, packets sent minus `DUPLICATE_VOTE` minus closed-ballot refusals must be exactly 1 (or 0 if the ballot closed first).

### Tests

- `test/harness.integration.test.mjs` runs the whole harness against an in-memory room that follows ScreenLink's rules, then against copies with one bug injected each (a counted duplicate vote, a new seat on rejoin, an older revision, no ghosting, no `SEAT_MOVED`, a malformed packet, slow answers, a lost update, a ghosted live phone). Each bug must fail exactly the check built to catch it.
- `test/real-room.test.mjs` runs it against the real `RoomHost` from a ScreenLink checkout next to this folder (or `SCREENLINK_CORE=<path to packages/screenlink-core/src/index.ts>`), and is skipped without one.
- `test/ledger.test.mjs` and `test/plan.test.mjs` hold the fast-check properties, 1,000 cases each.
- `test/backend.test.mjs` covers the gateway signature and the routes; `test/ui.test.tsx` renders the page from reports the harness produced.

`harness/protocol.mjs` is a copy of `packages/screenlink-core/src/schema` from ScreenLink commit `4b9a24b`. When the protocol changes, update it and run the tests.

## License

[MIT](LICENSE)
