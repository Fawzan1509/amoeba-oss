# Amoeba OSS

Open-source local-first variant of **Amoeba (`0.1.53`)** preserving the exact Onboarding, Mission Control, Orchestrator, Session Room, Terminal, Browser, Settings, and Code-OSS (`1.130.0-beta`) workbench UI while replacing the proprietary cloud backend (`https://api.useamoeba.com`) with an embedded open-source Local Brain HTTP & WebSocket server.

## Architecture

- **`app/`** — Standalone Electron (`42.6.0`) + MIT Code-OSS (`1.130.0-beta`) application bundle, front-door UI (`app/resources/app/out/vs/code/electron-browser/onboarding/`), and `@coord/connector` / `@coord/mcp` daemon runtime (`app/resources/app/amoeba-runtime/`).
  - Proprietary update URLs and the `#brain-test-strip` localhost warning banner are removed for an identical production UI.
  - `app/resources/app/out/main.js` automatically starts the local Brain server in-process on `127.0.0.1:48621` (falling back to an ephemeral port if occupied) and isolates state under `~/.amoeba-oss` (`COORD_HOME`).
- **`brain/`** — Open-source Node.js ESM Local Brain server (`server.mjs`, `store.mjs`, `ws.mjs`, `routes/{auth,workspaces,sessions,swarm,learning,managed}.mjs`):
  - Local Auth & Profiles (`/v1/auth/*`, `/v1/me*`) with `scrypt` password hashing, HMAC-SHA256 JWTs, local Git identity reading, offline GitHub/Google OAuth & GitHub device flow completion.
  - Workspaces, Members, Invites, Activity Ledger, Board, Alerts, History, Messages (`/v1/workspaces*`, `/v1/board*`, `/v1/activity`, `/v1/history`).
  - Sessions, Participants, Plan Steps, File Locks, Turns, Transcripts, Usage, Checkpoints, Subagents, Lane Takeovers, Approvals, Guidance (`/v1/sessions*`, `/v1/turns*`, `/v1/transcripts`).
  - Hive/Swarm Orchestration (`/v1/agent-runs*`, `/v1/sessions/:id/swarm*`).
  - Workspace Knowledge, Memories, Builder Profile & Graph Revisions (`/v1/memories*`, `/v1/workspace-context*`, `/v1/context`).
  - Managed Model Catalog & Optional BYOK Inference Proxy (`/v1/managed/*`).
  - Resumable Realtime WebSocket Hub (`/v1/ws`, Protocol v4).
- **`scripts/run-tests.mjs`** — End-to-end automated contract, WebSocket, daemon health, and Electron boot verification suite.

## Usage

### Launch Amoeba OSS
```powershell
.\launch.ps1
```
Or run directly:
```powershell
.\app\Amoeba.exe
```

### Run Local Brain Standalone
```powershell
npm run brain
```

### Run Verification Tests
```powershell
npm test
```

### Environment Variables
- `COORD_HOME` — Override state directory (defaults to `~/.amoeba-oss`).
- `COORD_BRAIN_URL` — Point to an external/custom Brain URL instead of auto-starting the embedded local Brain.
- `AMOEBA_BRAIN_PORT` — Preferred local Brain port (defaults to `48621`).
- `AMOEBA_OSS_INFERENCE_BASE_URL` / `AMOEBA_OSS_INFERENCE_API_KEY` — Optional BYOK endpoint for `/v1/managed/inference/*`.
