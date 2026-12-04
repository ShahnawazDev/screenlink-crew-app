# Tasks: ScreenLink Protocol Chaos Harness

- [x] 1. Spike: one werift phone joins a Stage Pulse room in Chrome through the public PeerJS broker, gets `WELCOME` and a `MANIFEST`, and measures heartbeat round trips. _Requirements 1.1, 1.2_
- [x] 2. Protocol copy with strict decode and encode, room codes, host ids and phone links (`harness/protocol.mjs`, `test/protocol.test.mjs`). _1.5, 3.1_
- [x] 3. Broker session and werift dialer with `DialError` codes (`harness/broker.mjs`, `harness/rtc.mjs`). _1.1, 1.4_
- [x] 4. `SimPhone`: join, heartbeats, redial, REJOIN, stale-manifest rule, and the per-packet checks. _1.2, 1.3, 3.1-3.7_
- [x] 5. Chaos actions: drop, burst, stall, takeover, duplicate vote bursts with barriers, Q&A. _2.3-2.6_
- [x] 6. Seeded chaos plan with minimum coverage, and its properties (`harness/plan.mjs`, `test/plan.test.mjs`). _2.1, 2.2, 2.7_
- [x] 7. Exactly-once ledger and its properties (`harness/ledger.mjs`, `test/ledger.test.mjs`). _3.7_
- [x] 8. Run orchestration, settle probe, verdicts, report snapshot (`harness/run.mjs`, `harness/checks.mjs`). _3.8-3.12_
- [x] 9. In-memory room, tamper hooks, and one failing test per check; run against the real `RoomHost`. _Design properties 4, 5_
- [x] 10. Store, CLI and text report; stop files for CLI runs. _4.5, 5.3_
- [x] 11. Backend with gateway signature verification and routes (`backend/`, `test/backend.test.mjs`). _6.1, 6.3_
- [x] 12. Dashboard page, built bundle, page tests on real reports (`ui/`, `test/ui.test.tsx`). _4.1-4.4_
- [x] 13. Agent, skill and launcher; `app.json`; icon. _5.1, 5.2_
- [x] 14. Live runs against Stage Pulse (with the presenter driving a poll and Q&A) and Couch Arena (lobby, race, vote). _All_
- [x] 15. README, MIT license, steering. _6.2_
