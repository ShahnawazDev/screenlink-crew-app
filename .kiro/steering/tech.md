---
inclusion: always
---
# Tech

- **Runtime**: Node.js >= 22, ES modules. `harness/`, `backend/` and `bin/` are plain JavaScript (`.mjs`) with JSDoc: Kiro Crew starts `backend/server.mjs` as-is, so nothing there may need a build step.
- **WebRTC**: `werift` 0.29 (pure JavaScript, nothing to compile on Windows). Signalling is our own minimal PeerJS 1.5 client (`harness/broker.mjs`) against PeerJS's free public broker `0.peerjs.com`, the one ScreenLink apps use.
- **Protocol**: Zod 4 strict schemas in `harness/protocol.mjs`, a copy of `@screenlink/core`'s `src/schema` (protocol v1). Decode never throws; encode throws on a packet the host would refuse.
- **UI**: React 18 and `@kirocrew/app-sdk` / `@kirocrew/app-sdk/ui`, all provided by the dashboard at runtime and typed in `ui/src/kirocrew-sdk.d.ts`. Vite 8 library build to `ui/dist/index.mjs`, unminified and committed. Own CSS in `ui/src/styles.ts` on the host's theme variables (`--bg`, `--text`, `--card`, `--border`, `--muted`, `--accent`, `--ok`, `--warn`, `--danger`, `--mono`).
- **Tests**: Vitest 5 and fast-check (1,000 runs per property); jsdom and Testing Library for the page.

## Commands

- `npm test`: every test, about 15 s. `test/real-room.test.mjs` also runs the real ScreenLink `RoomHost` when a ScreenLink checkout sits next to this folder.
- `npm run typecheck`, `npm run build:ui` (commit `ui/dist`), `npm run dev:backend` (port 5491, no signature check), `npm run chaos -- --app <slug> --room <CODE>`.

## Rules

- Never bundle a host module: `react`, `react-dom`, `react/jsx-runtime`, `lucide-react`, `@tanstack/react-query`, `@kirocrew/app-sdk`, `@kirocrew/app-sdk/ui`. Import only names the host's vendor shims export.
- Every `/api` route verifies the gateway's HMAC (`backend/auth.mjs`); `/health` stays unsigned. The backend binds 127.0.0.1 only.
- No secrets in code or reports. A Stage Pulse presenter key lives in memory for one run; it is never logged or written to disk.
- In `agents/*.json`, the only brace tokens allowed are Kiro Crew's placeholders `{APP_ROOT}`, `{APP_DATA}`, `{UV_BIN}`, `{HOST_PATH}` and `{PATH_SEP}`: any other `{UPPER_CASE}` token stops the agent from registering.
- Timing constants live in `harness/timing.mjs`; tests pass a faster set instead of sleeping longer.
- A new check needs a test that a correct room passes it and a test that the bug it targets fails it.
