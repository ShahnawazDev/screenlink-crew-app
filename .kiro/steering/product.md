---
inclusion: always
---
# Product

The ScreenLink Protocol Chaos Harness is a Kiro Crew app. It chaos-tests a live ScreenLink room: simulated phones join the room over the same pairing server and WebRTC data channels real phones use, then the harness breaks their connections on purpose and checks that the room keeps the protocol's promises.

ScreenLink (github.com/ShahnawazDev/screenlink) turns phones into controllers for a shared screen. Its apps are Couch Arena (a party game: lobby, joystick races, modifier votes) and Stage Pulse (a talk companion: polls, a laser pad, Q&A). Any app built on `@screenlink/core` can be tested by its slug.

What the app contributes to Kiro Crew:
- **Chaos Harness page**: start a run (app, room code, phones, duration, chaos level, optional Stage Pulse presenter link), watch it live, read past reports. One primary action per state: **Start chaos run** when idle, **Stop run** while live.
- **Backend**: runs the harness in-process and serves reports to the page through the gateway's signed proxy.
- **`screenlink-chaos` agent** and **`screenlink-chaos` skill**: run the same harness from chat through its CLI; their runs appear on the page.

The ten checks, in report order: packets match the protocol; rejoins keep the same seat; live phones are never ghosted; silent phones are ghosted, then welcomed back; a second connection takes the seat cleanly; controller revisions never go backwards; duplicate votes count once; every phone ends on the latest controller; heartbeat round trip within bounds; rejoins finish within bounds.

Voice: plain and specific. A failing check says what the host did, to which phone, and when. A skipped check says why and how to cover it next time.
