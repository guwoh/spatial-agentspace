# Spatial AgentSpace v0.1 — Operations & Recovery Runbook

## 1. Overview & Safety Boundaries
Spatial AgentSpace v0.1 is a local-first isometric office dashboard and deterministic Control Plane for managing real local PTY sessions and zero-token DAG task missions.

**Hard operational invariants:**
- **Zero-token Control Plane:** The Engine, Gateway, State Machine, Resource Guard, DAG Scheduler, and Dashboard NEVER call, embed, prompt, or pay any LLM. Any optional model calls belong strictly to the Execution Plane (explicitly started real CLI sessions).
- **Loopback-only binding:** Binds strictly to `127.0.0.1` (default port `47831`). Never binds to `0.0.0.0` or exposes terminals over the network.
- **Same-origin authenticated API & WebSocket:** Each Engine boot generates an unguessable session token (never printed to stdout/logs or saved in `server.pid.json`). Browser access uses a `SameSite=Strict; HttpOnly` session cookie bootstrap; Host and Origin headers are strictly validated.
- **No automatic permission approval:** Known agent prompts enter `WAITING_INPUT` and require explicit operator confirmation via `prompt.respond` (validated against `roomId`, `runId`, `promptId`, `expectedVersion`, and exact option). Unknown prompts must be answered manually in the terminal. Permission/sandbox bypass flags (`--yolo`, `--dangerously-skip-permissions`, `--dangerously-bypass-approvals-and-sandbox`, etc.) are rejected before spawn.
- **No privilege elevation:** Always runs as the normal user account. Never uses `sudo` or global package installs.

---

## 2. Prerequisites & Preflight Doctor
Verified baseline host: Linux `x86_64`, Node `v22.22.3`, npm `12.2.1`, `g++`, `make`, `python3`.

```sh
cd ~/Documents/tools/spatial-agentspace
npm run doctor
```

Fresh install, full production build, and test verification:
```sh
npm ci
npm run build
npm run typecheck
npm run test
python3 -B mission/supervise.py check-all
```

---

## 3. Launch, Status, Stop & Port Override

### 3.1 Single-command Demo Launch
Starts the built Engine + Dashboard on `127.0.0.1:47831` with 3 live local PTY fixture rooms (`room-001` Interactive Shell, `room-002` Build Worker, `room-003` Approval Gate):
```sh
npm run start:demo
```
The process prints the exact loopback URL (default `http://127.0.0.1:47831`) and writes PID + Linux `/proc/<pid>/stat` start-time identity to `runtime/server.pid.json`.

To launch without auto-starting the 3 demo rooms:
```sh
node scripts/launch/start-demo.mjs --no-demo
```

### 3.2 Port Override & Safe Conflict Handling
If port `47831` is already occupied by another process, `start-demo.mjs` **refuses to kill unrelated processes** and exits with code `2` plus override instructions.

Override with an explicit alternate loopback port:
```sh
SAS_PORT=47832 npm run start:demo
```
Or bind an ephemeral loopback port (OS-assigned, exact URL printed):
```sh
SAS_PORT=0 npm run start:demo
```
To run an isolated second local instance (e.g., for testing), set both `SAS_PORT` and `SAS_RUNTIME_DIR`:
```sh
SAS_PORT=47835 SAS_RUNTIME_DIR=/tmp/sas-test-runtime npm run start:demo
```

### 3.3 Check Status
Probes `runtime/server.pid.json`, verifies Linux `/proc/<pid>/stat` identity, and queries `GET /api/health`:
```sh
npm run status:local
# Machine-readable JSON output:
node scripts/launch/status.mjs --json
```
Exit codes: `0` = running & healthy, `1` = running but health probe failed, `3` = stopped or stale PID file.

### 3.4 Clean Stop
Stops only the verified owned Spatial AgentSpace PID (using `/proc/<pid>/stat` start-time matching so a reused PID is never killed), terminates all managed child PTYs, and removes `runtime/server.pid.json`:
```sh
npm run stop:local
```
Never use broad `pkill node` or `killall` commands.

---

## 4. Demo Fixture Rooms & Testing Room States
The default demo launches 3 real local OS processes (zero LLM calls, zero internet required):
1. **`room-001` (`Interactive Shell`, `demo-shell`):** Real `/bin/bash --noprofile --norc -i` in `runtime/workspaces/room-shell`. Starts in `IDLE`. Click the room in the isometric office or room list to type real shell commands in xterm.js.
2. **`room-002` (`Build Worker`, `demo-work`):** Deterministic `fixtures/agents/mock-agent.mjs --mode work` in `runtime/workspaces/room-worker`. Demonstrates `WORKING` progress updates and transitions to `DONE` while staying alive.
3. **`room-003` (`Approval Gate`, `demo-prompt`):** Deterministic `fixtures/agents/mock-agent.mjs --mode prompt` in `runtime/workspaces/room-prompt`. Enters `WAITING_INPUT` with explicit `yes`/`no` buttons. Click **Approve (`yes`)** or **Reject (`no`)** in the room drawer to test validated manual approval.

To test `ERROR`, `DONE`, or `STALLED` states locally, launch `fixtures/agents/mock-agent.mjs` with `--mode error`, `--mode done`, or `--mode stall` via a configured profile in `config/agents.example.json`. Note that fixtures are real local OS processes, not language models.

---

## 5. Zero-Token DAG Mission Scheduler
The Engine includes a deterministic DAG scheduler (`apps/engine/src/orchestration/dag-scheduler.ts`) with:
- Declarative mission profiles (see `config/missions/demo.json`: `job1 -> job2`, plus independent `job3`).
- Strict DAG validation: unique IDs, existing dependencies, cycle rejection (Kahn topological sort), explicit allowlisted profiles, canonical workspace validation inside allowed roots, and allowlisted acceptance gate executables (`shell: false`).
- Deterministic ordering (`priority DESC, id ASC`), hard concurrency cap `<= 3`, and **one writer per canonical workspace** (disjoint workspaces run in parallel).
- Bounded retries (default `1`, max `3`) with backoff, bounded task timeouts, downstream `CANCELLED` cascade on failure while independent branches continue.
- Persisted in SQLite (`missions` and `mission_tasks` tables) and exposed over WebSocket (`mission.start`, `mission.status`, `mission.patch`) and authenticated HTTP (`GET /api/missions`, `POST /api/missions/start`, `POST /api/missions/:id/cancel`).

---

## 6. Resource Guard & Throttling Policy
Adapted from AgentSpace's Linux `resource-guard` without mutating external repositories (`apps/engine/src/orchestration/resource-guard.ts`).

| Metric | Source | Default Threshold | Action |
|---|---|---|---|
| Available RAM | `/proc/meminfo` (`MemAvailable`) | `< 2 GiB` | Fail-closed pause (`allowedWorkers = 0`) |
| Free Disk | `statfs` on runtime dir | `< 20 GiB` | Fail-closed pause (`allowedWorkers = 0`) |
| 1m Load / CPU | `/proc/loadavg` | `> 2.0` / `>= 3.0` | Throttle to 1 worker / pause dispatch |
| CPU Thermal | `/sys/class/hwmon` (`k10temp`, `coretemp`, `zenpower`, `acpitz`) | `>= 85°C` pause, `<= 75°C` resume, `>= 80°C` throttle | Hysteresis cooling pause; does not alter firmware/fans |
| AC Power (opt-in) | `/sys/class/power_supply` | `requireAc: false` (default) | If enabled, pause when off AC |

If thermal sensors are unavailable on the host, the guard logs `sensorUnavailable: true` and falls back to bounded concurrency (`min(2, maxWorkers)`) unless `failClosedOnUnavailableTemp: true` is configured. Memory and disk read failures always fail closed. Inspect live telemetry via `GET /api/resources` (authenticated).

---

## 7. Real CLI Adapters & Credential Policy
Supported real CLI adapters: `@spatial-agentspace/adapter-gemini`, `@spatial-agentspace/adapter-claude`, `@spatial-agentspace/adapter-codex` (see `config/agents.example.json`).
- **Control Plane:** 0 tokens, never reads provider token stores, never logs `Authorization` headers, cookies, or `*_API_KEY`/`*_TOKEN` values.
- **Execution Plane:** Real CLIs run inside isolated disposable workspaces with sanitized environment allowlists. Optional model usage requires the user's pre-existing local CLI authentication and is billed solely by the CLI provider.
- **Safety:** Never pass `--yolo`, `--dangerously-skip-permissions`, or `--dangerously-bypass-approvals-and-sandbox`; the Engine rejects these flags before spawning any PTY.

---

## 8. SQLite Persistence, Backup & Crash Recovery
- **Database path:** `runtime/engine.sqlite` (WAL mode, parameterized queries, transactional schema migrations, UTC ISO timestamps). Raw terminal dumps are NOT persisted by default.
- **Backup (while stopped or using SQLite online backup):**
  ```sh
  cp runtime/engine.sqlite "runtime/engine.sqlite.bak.$(date -u +%Y%m%dT%H%M%SZ)"
  ```
- **Crash / Engine Restart Recovery:**
  - Engine restarts **cannot reattach** to old PTY file descriptors.
  - On boot, `EngineDatabase.recoverStaleRunsOnBoot()` marks any previously `STARTING`/`RUNNING` runs as `INTERRUPTED`, resets live-looking rooms to `CLOSED` (`pid = null`, task `INTERRUPTED`), and marks previously `PENDING`/`RUNNING` missions as `INTERRUPTED`.
  - Interrupted tasks and missions are **never automatically restarted**. Inspect status in the UI/API and explicitly start or restart when ready.

---

## 9. Opt-in `systemd --user` Unit (Not Installed by Default)
An example unit is provided at `deployment/systemd/spatial-agentspace.service.example`. It is **NOT** installed or enabled automatically.

### Opt-in Installation
1. Find your absolute Node binary path:
   ```sh
   which node
   ```
2. Copy and edit the unit file (verify `ExecStart` Node path and `WorkingDirectory`):
   ```sh
   mkdir -p ~/.config/systemd/user
   cp deployment/systemd/spatial-agentspace.service.example \
      ~/.config/systemd/user/spatial-agentspace.service
   # Edit ~/.config/systemd/user/spatial-agentspace.service if your paths differ
   ```
3. Reload and start:
   ```sh
   systemctl --user daemon-reload
   systemctl --user start spatial-agentspace.service
   systemctl --user status spatial-agentspace.service
   ```
4. (Optional) Enable on login:
   ```sh
   systemctl --user enable spatial-agentspace.service
   ```

### Rollback / Removal
```sh
systemctl --user stop spatial-agentspace.service
systemctl --user disable spatial-agentspace.service
rm -f ~/.config/systemd/user/spatial-agentspace.service
systemctl --user daemon-reload
```

---

## 10. Troubleshooting & Safe Cleanup
- **Build artifacts missing:** Run `npm run build` before `npm run start:demo`.
- **Port 47831 already in use:** Run `SAS_PORT=47832 npm run start:demo` (never kill unrelated listeners).
- **Dashboard shows "Disconnected":** Check `npm run status:local`; when the Engine restarts, the dashboard automatically resyncs a fresh snapshot and displays updated state.
- **Stale `runtime/server.pid.json` after hard crash:** `npm run stop:local` or the next `npm run start:demo` safely verifies PID identity and removes stale PID files without signalling unrelated processes.
- **Safe local cleanup:** Stop the service first (`npm run stop:local`), back up `runtime/engine.sqlite` if needed, then remove only project-local `runtime/` or `artifacts/` directories. Never modify sibling repositories (`agentspace` or `devspace-gui`).
