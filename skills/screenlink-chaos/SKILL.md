---
name: screenlink-chaos
app: screenlink-chaos-harness
description: Chaos-test a live ScreenLink room (Couch Arena, Stage Pulse or any ScreenLink app) with simulated phones over WebRTC, then read the protocol health report. Load when asked to stress, chaos-test, load-test or verify a ScreenLink room, its disconnect and rejoin handling, duplicate votes, or its latency.
triggers: screenlink, chaos test, chaos harness, stress test room, couch arena, stage pulse, room code, duplicate votes, rejoin, disconnect test, protocol health
---
# ScreenLink chaos harness

ScreenLink turns phones into controllers for a shared screen. A host page (Couch Arena, Stage
Pulse, or any app built on `@screenlink/core`) owns a room; phones join it by room code over
WebRTC data channels, paired through the free public PeerJS broker. This skill runs simulated
phones against such a room, breaks their connections on purpose, and checks that the room keeps
its promises.

## Run it

```
node <skill-dir>/scripts/chaos.mjs --app <slug> --room <CODE> [options]
```

From the app's own folder the same command is `node bin/chaos.mjs`. Inside Kiro Crew, add
`--save-dir <app data dir>` so the run shows up live on the Chaos Harness page; the
`screenlink-chaos` agent does this for you.

| Option | Meaning |
| --- | --- |
| `--app`, `-a` | App slug: `stage-pulse`, `couch-arena`, or another ScreenLink app's slug. The host's broker id is `screenlink-<slug>-<ROOM>`. |
| `--room`, `-r` | Room code from the host screen (4 to 8 of `ABCDEFGHJKMNPQRSTUVWXYZ23456789`), or a pasted phone link. |
| `--phones`, `-n` | Simulated phones, 1 to 40. Default 8 (Couch Arena: 4, its seat count). |
| `--duration`, `-d` | Chaos window in seconds, 20 to 600. Default 60. The whole run adds about 15 s. |
| `--intensity`, `-i` | `gentle`, `rowdy` (default) or `brutal`. |
| `--seed` | Replays a chaos plan. Every report prints its seed. |
| `--presenter-link` | Stage Pulse only: the presenter phone link (`...&role=presenter&key=...`). The harness then launches and closes a poll and Q&A itself. Quote it: it contains `&`. |
| `--no-takeover`, `--no-stalls` | Skip seat takeovers or silent stalls. |
| `--rtt-p95`, `--rtt-max`, `--rejoin-p95` | Latency bounds in ms (defaults 250, 1500, 8000). |
| `--json` | Print the full report as JSON instead of text. |

Exit codes: `0` PASS, `1` a check failed, `2` could not run (usage, no host online, broker
unreachable), `130` stopped with Ctrl+C or from the dashboard.

Needs Node.js 22 or newer and outbound internet (the broker at `0.peerjs.com` and STUN). The
app's dependencies (`werift`, `zod`) are installed when Kiro Crew first starts its backend;
outside Kiro Crew run `npm install` in the app folder first.

## What a run does

1. **Connect.** Each phone opens a broker session and a WebRTC data channel to the host, sends
   `JOIN` and waits for `WELCOME`. Phones past the room's capacity get `ROOM_FULL`; that is
   expected and they sit the run out.
2. **Chaos** for the chosen duration, from a seeded plan:
   - *drop*: the link dies without a goodbye; the phone redials after 0.25 to 2.5 s and sends
     `REJOIN` (or `JOIN`, like a reloaded tab);
   - *burst*: 2 to 4 drops in quick succession;
   - *blip*: 30 to 70% of the phones drop at once;
   - *stall*: the link stays open but the phone says nothing for 5 to 6.5 s, past the host's
     3.5 s heartbeat timeout;
   - *takeover*: a second connection claims the same seat while the first is still open;
   - *duplicate votes*: every open poll, vote-card round and Q&A question gets 2 to 4 identical
     vote packets per phone, and phones resend a vote after a rejoin.
   Between chaos events the phones behave: 1 s heartbeats, colour pick and ready in a lobby,
   joystick input while racing, questions and upvotes in Q&A.
3. **Settle.** Chaos stops, every phone reconnects, and each sends `REJOIN` on its live seat:
   the room must re-send the controller the phone already shows.
4. **Report.** Ten checks, latency, counters, the plan's seed. Phones leave with
   `DISCONNECT user`, so the host frees their seats at once.

Votes need a ballot. Stage Pulse opens one when the presenter presses P (poll) or Q (Q&A) on the
big screen, or when you pass `--presenter-link`. Couch Arena opens its vote after each 45 s race,
so give it `--duration 75` or more; the phones ready up on their own and the match starts by itself.
Without a ballot the vote check reports *skipped*, not passed.

## Reading the report

Each check is `[pass]`, `[FAIL]` (with evidence lines: run time, phone, what happened) or
`[skip]` (with the reason). Where to look in ScreenLink when one fails, all under
`packages/screenlink-core/src/`:

| Check | It means | Look at |
| --- | --- | --- |
| Packets match the protocol | A host packet failed the strict v1 schemas. | `schema/manifest.ts`, `schema/codec.ts`; the app code building that manifest |
| Rejoins keep the same seat | A phone back within the 30 s grace got `WELCOME` (a new seat), `ROOM_FULL` or `SEAT_EXPIRED`. | `room/reducer.ts` `onJoin`, `reactivate`, the `REJOIN` case; `room/host.ts` `receive` |
| Live phones are never ghosted | A heartbeating phone got an unasked-for `WELCOME_BACK`: the host ghosted a live seat. | `room/host.ts` `peerClosed` (a stale close must not ghost the new connection), `reducer.ts` `onTick` |
| Silent phones are ghosted, then welcomed back | After a stall, the next heartbeat got a plain `PONG`: the seat was never ghosted. | `reducer.ts` `onTick` and `heartbeatTimeoutMs`; the `RoomHost` tick timer. A host tab in the background has its timers slowed. |
| A second connection takes the seat cleanly | The old connection never got `SEAT_MOVED`, or kept being served after it. | `room/host.ts` `receive`: the `displaced` binding |
| Controller revisions never go backwards | A `MANIFEST` arrived with a lower revision than one already shown, in the same seat. | `reducer.ts` `nextRevision`, `storeRoleManifest`, `storeSeatManifest`, `pushManifest` |
| Duplicate votes count once | For one phone and one ballot, sent − `DUPLICATE_VOTE` − closed notices was not 1. | `reducer.ts` `vote` and `upvote` (the `voters` / `upvoters` keys) |
| Every phone ends on the latest controller | After the chaos, `REJOIN` returned a newer controller than the phone showed: an update was lost. | `reducer.ts` `reactivate` / `pushManifest`, morph broadcasts skipping ghost seats |
| Heartbeat round trip within bounds | `HEARTBEAT` to `PONG` p95 or max over the bound, or unanswered. | The host's main thread (rendering, physics), the network |
| Rejoins finish within bounds | Redial to restored seat p95 over the bound, or a rejoin never finished. | Broker and WebRTC set-up time; the host's transport |

Notes under a check (warnings, not failures) flag harness-side trouble, such as the harness's
own timers firing late on a busy machine.

## Troubleshooting

- *No ScreenLink host is online for room X*: the host page is closed, the room code or the app
  slug is wrong, or the host uses its own broker (`VITE_PEERJS_*`): pass the same broker with
  `--broker-host/--broker-port/--broker-path/--broker-key`.
- *Could not use the pairing server*: no internet, or the public broker is busy. Retry, or use
  fewer phones.
- *No data channel opened*: a firewall blocks WebRTC (UDP). Run on the same network as the host.
- Many lost heartbeats with tiny RTTs elsewhere: the host tab was hidden or asleep. Keep the
  host screen visible in its own window.
