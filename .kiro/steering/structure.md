---
inclusion: always
---
# Structure

```
app.json                 Kiro Crew manifest (name screenlink-chaos-harness)
backend/
  server.mjs             entry: PORT, KIROCREW_PROXY_SECRET, data dir; --dev for local work
  app.mjs                routes; one in-process run at a time; CLI runs read from disk
  auth.mjs               gateway signature (v1 + v2 with a nonce replay cache)
harness/
  protocol.mjs           ScreenLink protocol v1 (copy of @screenlink/core/src/schema)
  broker.mjs             PeerJS signalling session (one per simulated phone)
  rtc.mjs                werift data channel per link; DialError codes
  phone.mjs              SimPhone: client behaviour, chaos actions, every per-packet check
  autopilot.mjs          per-controller behaviour; Stage Pulse presenter driver
  plan.mjs               seeded chaos plan (drop, burst, blip, stall, takeover)
  ledger.mjs             exactly-once vote accounting
  recorder.mjs           CHECKS list, event log, violations, samples, counters
  checks.mjs             verdict per check and overall
  run.mjs                createRun: connect -> chaos -> settle -> probe -> report
  live.mjs               createRun over real WebRTC, saving to the store
  store.mjs              reports under <data dir>/runs, stop files, pruning
  options.mjs            run options schema and defaults (shared by API and CLI)
  cli.mjs, format.mjs    command line and its text report
bin/chaos.mjs            CLI entry
agents/screenlink-chaos.json
skills/screenlink-chaos/ SKILL.md and scripts/chaos.mjs (launcher into harness/cli.mjs)
ui/src/                  ChaosHarnessPage, RunForm, Report cards, api, format, styles, types
ui/dist/index.mjs        built page bundle (committed)
test/                    *.test.mjs / *.test.tsx; support/ (fake room, fake network, fixtures); stubs/ (host SDK)
assets/                  icon.svg and icon.png (512 px)
```

- The engine is one code path: the page, the CLI, the agent and the skill all run `createRun` from `harness/run.mjs`. Only the dialer (real WebRTC or the in-memory test network) and the report sink differ.
- A report's shape is defined once, by `snapshot()` in `harness/run.mjs`; `ui/src/types.ts` mirrors it, and `test/ui.test.tsx` renders reports the harness really produced so the two cannot drift.
