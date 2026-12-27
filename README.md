# Spatial AgentSpace v0.1

Local-first 2D isometric office dashboard and deterministic **zero-token Control Plane** for orchestrating and supervising real local CLI agent PTY sessions.

## Key Capabilities
- **Zero-Token Control Plane:** The Engine, Realtime Gateway, Room State Machine, Resource Guard, DAG Scheduler, and Dashboard never call, embed, prompt, or pay any LLM. Any optional model calls happen strictly in the Execution Plane when an operator explicitly starts a real CLI session.
- **Real Local PTYs (`node-pty`):** Manages 3+ concurrent local OS processes in isolated workspaces with Linux `/proc/<pid>/stat` identity verification, process-group cleanup, and 256 KiB bounded terminal ring buffers.
- **Deterministic State Machine & SQLite WAL Persistence:** Separates Process, Task, and Room states (`CLOSED`, `STARTING`, `IDLE`, `WORKING`, `WAITING_INPUT`, `STALLED`, `DONE`, `ERROR`), persists transitions/runs/missions in Node 22 built-in `node:sqlite` (WAL mode), and safely marks stale runs `INTERRUPTED` on Engine restart without reattaching orphaned PTYs.
- **Loopback-Only Authenticated Realtime Gateway (Protocol v1):** Binds strictly to `127.0.0.1`, validates `Host`/`Origin` headers, bootstraps same-origin `HttpOnly; SameSite=Strict` session cookies, validates every WS command with TypeBox + Ajv, deduplicates `requestId`, enforces rate/frame limits, and scopes `terminal.output` strictly to subscribed rooms (zero overview leaks).
- **Original 2D Isometric Office UI (React + PixiJS + xterm.js):** Locally authored procedural isometric rooms, desks, monitors, and animated low-poly characters (zero remote CDN assets), pan/zoom/reset, keyboard-accessible room list, live xterm.js terminal drill-down drawer, Start/Stop/Restart controls, explicit manual Approve/Reject buttons for validated known prompts, and responsive `390px` narrow layout.
- **Adapters:** Deterministic fixture (`adapter-mock`), interactive local shell (`adapter-shell`), and versioned real CLI adapters (`adapter-gemini`, `adapter-claude`, `adapter-codex`) with forbidden permission/sandbox bypass guards.
- **Zero-Token DAG Scheduler & Linux Resource Guard:** Declarative dependency graphs (`priority DESC, id ASC`), cycle rejection, max 3 concurrent tasks, canonical workspace locks, allowlisted `shell: false` acceptance gates, bounded retries/timeouts, and fail-closed memory/disk/load/thermal resource gating.

## Prerequisites
- Linux `x86_64`
- Node.js `22.22.3` (pinned in `package.json`)
- npm `12.2.1`
- Native build toolchain (`g++`, `make`, `python3`) for `node-pty`

## Quickstart

```sh
# 1. Clean install from pinned lockfile
npm ci

# 2. Build all workspace packages, Engine, and Dashboard
npm run build

# 3. Launch the local demo (127.0.0.1:47831, 3 live PTY fixture rooms, 0 LLM calls)
npm run start:demo
```

Open the printed loopback URL (default `http://127.0.0.1:47831`) in your browser.

If port `47831` is already occupied, override the port (the launcher refuses to kill unrelated processes):
```sh
SAS_PORT=47832 npm run start:demo
```

### Status & Clean Stop
```sh
npm run status:local
npm run stop:local
```

## Testing & Verification

```sh
# Preflight host/toolchain/CLI discovery (no secrets)
npm run doctor

# Strict TypeScript typecheck across all workspaces
npm run typecheck

# Full automated test suite (Vitest unit + integration + Playwright Chromium E2E)
npm run test

# Individual phase gate checks (P0–P6)
npm run check:p0
npm run check:p1
npm run check:p2
npm run check:p3
npm run check:p4
npm run check:p5
npm run check:p6

# Deterministic supervisor full re-verification (P0 through P6 in order)
python3 -B mission/supervise.py check-all
```

## Monorepo Architecture

```
apps/
  engine/       # PTY manager, state machine, SQLite WAL DB, DAG scheduler, ResourceGuard, HTTP/WS gateway
  dashboard/    # React 19 + PixiJS 8 isometric office + xterm.js terminal drawer (offline bundle)
packages/
  protocol/     # Canonical Protocol v1 TypeBox + Ajv schemas and validators
  agent-sdk/    # Adapter contracts, StreamNormalizer, CLI discovery & forbidden-flag guards
  adapter-mock/ # Structured deterministic fixture adapter
  adapter-shell/# Real local interactive shell adapter
  adapter-gemini/, adapter-claude/, adapter-codex/  # Versioned real CLI adapters
config/         # Example engine/office/agent configs + declarative demo DAG mission
fixtures/       # Deterministic fixture agent + sanitized versioned CLI transcripts
scripts/        # doctor, launch/start-demo, status, stop, stage-checks (P0–P6 + metrics)
tests/          # Integration suites (PTY, Engine, Gateway, CLI adapters, Scheduler/Ops) & Playwright E2E
deployment/     # Opt-in systemd --user unit example (not installed/enabled by default)
docs/           # Architecture, Protocol, Implementation Plan, Acceptance, Operations, Runbook
```

## Documentation
- [docs/RUNBOOK.md](docs/RUNBOOK.md) — Launch, port override, status/stop, SQLite backup/recovery, opt-in `systemd --user`
- [RELEASE_NOTES.md](RELEASE_NOTES.md) — v0.1 release summary, verified capabilities, and known limitations
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System invariants and component design
- [docs/PROTOCOL.md](docs/PROTOCOL.md) — Canonical Protocol v1 wire contract
- [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) — Frozen v0.1 acceptance matrix (A01–A20)
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — Resource bounds, local safety, and supervisor workflow
