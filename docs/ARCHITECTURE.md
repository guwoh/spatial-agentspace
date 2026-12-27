# Architecture baseline v0.1

## Invariants
1. Execution Plane runs CLI processes. Control Plane NEVER calls, embeds, prompts or pays an LLM for state classification, watchdog, summaries, scheduling or acceptance. UI cannot fabricate process state. Dependency scheduling is deterministic from config, events and exit codes.
2. Engine owns sessions independently of browser; disconnect/reload never kills or duplicates a session. Engine restart cannot promise PTY reattachment in MVP; mark stale runs CLOSED/interrupted and require explicit restart; never resurrect automatically. Only engine-managed processes are controlled.
3. Local-first localhost dashboard. No arbitrary remote terminal or browser scraping. New private repo independent of AgentSpace and DevSpace GUI; future connector optional. Do not attach to already-running arbitrary Gemini/Claude tabs; support only new managed sessions in this MVP.
4. Each room stable ID, each invocation new runId, versioned state; separate process/task/room status. Logs and status are not identical. A stalled suspicion is reversible, not justification to kill.
5. Approval is an application feature: matching prompt ID, run ID, valid option, current snapshot. Never send a blanket yes or bypass agent permission rules.
6. All source and docs local; coherent original visual design, accessible alternate room list and keyboard focus.

## Data flow
```mermaid
flowchart LR
  A[Local CLI Agent] <-->|PTY write/read/exit| P[PTY manager]
  P --> B[Bounded transcript/screen]
  P --> N[Stream normalizer and adapter]
  F[Filesystem and process monitor] --> S[State reducer]
  N --> S
  S --> Q[Deterministic DAG scheduler]
  Q --> P
  S --> D[(SQLite metadata)]
  S --> W[WS gateway]
  B --> W
  W <-->|Snapshot patches and selected terminal| U[React + PixiJS + xterm.js]
  U -->|Validated commands| W
```

## Packages / modules
```
apps/engine/src/{process,state,monitoring,terminal,orchestration,database,gateway,main.ts}
apps/dashboard/src/{spatial,terminal,components,stores,hooks,App.tsx}
packages/protocol/{src,tests}
packages/agent-sdk/{src,tests}
packages/adapter-{mock,shell,gemini,claude,codex}/{src,tests}
config/{agents.example.json,office.example.json,engine.example.json,missions/demo.json}
fixtures/{agents,workspaces,transcripts}
scripts/{doctor,launch,stop,stage-checks}/
tests/{integration,e2e}
deployment/systemd/
artifacts/ (generated; ignored)
mission/ (baseline plan + local supervision)
docs/
```
Equivalent layouts permissible only if mapped in DECISIONS.md and all package APIs/gates preserved.

## Stack and dependency choices
TypeScript strict + Node 22 LTS (host 22.22.3), npm workspaces, pinned exact dependency versions and lockfile. Fastify (or documented lightweight HTTP alternative) + ws, node-pty, chokidar, TypeBox + Ajv/shared runtime validation; SQLite with Node built-in node:sqlite if verified or compatible local library. Use SQLite WAL and parameterized queries, transactions, schema version, UTC timestamps; JSON only as documented temporary fallback if SQLite unavailable (MVP final must use SQLite). React/Vite + PixiJS 2D (not R3F), Zustand or minimal stable selector store, xterm with Fit addon; Vitest + Playwright. Use local dependencies; validate native build, browser binaries and versions on host before choosing. No remote CDN at runtime.
No new network calls from Engine except loopback HTTP/WS. CLI side effects and optional provider calls belong solely to Execution Plane. No LLM SDK in engine/protocol/UI dependencies or dynamic API calls. Test offline using fixture agents.

## Process Manager
- Spawn allowlisted executable + argv, no user-supplied shell interpolation or shell=true. Shell adapter uses an explicit managed interactive shell, user inputs delivered only to selected authorized PTY, not evaluated by gateway. Config profiles include cwd validated inside explicitly allowed local workspaces, env allowlist/overrides, timeout, capabilities and optional adapter version. Default demo uses disposable fixtures. Avoid copying secrets into logs/config; never pass credentials over WS. Use executable discovery with sanitized known PATH; do not read existing token stores.
- PTY onData is a merged terminal stream. Keep raw ANSI for xterm; normalize separately for parsing and bounded display. Handle chunk splits, ANSI escapes/control chars, redraw/carriage return, partial lines and multibyte boundaries. Track per-run sequence. Parser can use native structured output where CLI exposes it, otherwise conservative versioned fixture rules. Raw free text alone cannot prove completion/error/approval.
- Adapter interface: id, launch(config), ingest(chunk, ctx) -> typed evidence events, capabilities, formatApproval(known prompt, option), onExit(code/signal). Version/capabilities discovery; unknown UI prompt -> manual terminal input, not falsely safe approve.
- Stop managed child only (graceful interrupt/TERM then bounded wait; escalate to owned verified process group only). Test children/orphans; PID reuse protection with process identity. onExit handles signal, exitCode, operator stop, duplicate/late events. Idempotent start/stop/restart; stale run callbacks cannot mutate current run.
- Terminal buffer capped at 256 KiB/room by default; use headless xterm + serialization or a correct bounded screen snapshot strategy, sequence high-water mark. Snapshot+subscribe must be atomic relative to stream with replay/gap detection. Slow/disconnected client must not pause other rooms or bleed memory; per-client bound, disconnect/replay/gap. Raw terminal only to subscribed room and scoped client. Do not store sensitive terminal dumps by default; fixture logs only for testing.

## State machine
Separate process: STOPPED/STARTING/RUNNING/EXITED/FAILED; task: NONE/QUEUED/RUNNING/WAITING_INPUT/COMPLETED/FAILED/CANCELLED/INTERRUPTED; room: CLOSED/STARTING/IDLE/WORKING/WAITING_INPUT/STALLED/DONE/ERROR. Room derives from authoritative typed facts, not UI guesses. Initial CLOSED -> STARTING -> IDLE (ready) -> WORKING (task dispatch/activity evidence). Required input => WAITING_INPUT, valid response/observed resume => WORKING, explicit success => DONE even if process alive, failure => ERROR. Idle prompt after success must not immediately erase DONE; next task resets. Explicit stop => CLOSED with cancellation/interrupted reason; normal successful one-shot exit => DONE, closed process distinct. Spawn failure/nonzero unexpected exit => ERROR. Keep state transition reason and evidence source. Stale callbacks ignored by runId.
STALLED: only active tasks with no prompt, multiple independent signals across configured timeout and known adapter behavior; no terminal output alone is insufficient. Default suspectAfterMs=60000, staleAfterMs=180000, both configurable; if CPU/heartbeat evidence unavailable mark activity uncertain, not definitive hang. A quiet remote inference may be legitimate. Show "suspected stall", last timestamps/reason; clear on renewed evidence; no automatic kill. Chokidar debounced events per workspace, ignore .git/node_modules/build/log/runtime dirs, no file watcher recursion escapes, do not infer % progress. Optional measured task progress only from adapter counters.

## Scheduler (P5)
Task DAG validated for unique IDs, existing dependencies, cycles, explicit profiles, safe workspace and resource cap. Deterministic ordering (priority then id), maximum 3 concurrent tasks, one writer per canonical workspace or disjoint worktree. Dispatch only when deps ACCEPTED, gate command executable allowlisted argv (not shell interpolation) in same safe cwd, gate exit 0 with timeout and evidence. Fail closed if missing or stale gate. Task success is explicit result plus acceptance; failure blocks descendants, independent tasks can continue; bounded retry (default 1, never auto-approve). Persist mission state/events in SQLite. No automatic restart of interrupted tasks after engine crash; show status and explicit resume or start; demo mission must be safe fixture. Scheduler never calls LLM to decide which worker to launch.

## UI
Modern dark or neutral original isometric office with visible walls/desks, characters and coherent tiles. Show room name/task/duration/status plus total/work/wait counts and connection indicator. Pixel or low-poly sprites original and local, animate typing for WORKING and clear status markers independent of color; idle, waiting, error, stall, done, closed have distinct lighting/pose. Click room/click alternate list opens drawer with terminal, input, Start/Stop/Restart, Approve/Reject only for validated known prompt, process/task metadata. Pan/zoom, reset view, resize, desktop 1366x768 and 1920x1080, usable 390px narrow drawer/list. No decorative copy masquerading as data. Server state never overridden optimistically as fact; show command pending/errors. Engine disconnected => clear stale indicator; reconnect snapshot/resync. Render only affected rooms on deltas; use sprites/batched updates, stop background animation when hidden. Test no external assets/requests, accessible noncanvas controls and keyboard.

## Security / isolation
Bind 127.0.0.1 only; use same-origin production UI/API. Validate Host and Origin explicitly, unguessable per-launch session/CSRF token with short lifetime and redaction; authenticated/authorized WS handshake and every command/subscribe, reject unauthorized clients and unknown IDs. Loopback alone not browser-CSRF protection. Do not use unauthenticated xterm attach demo. Rate/max frame limits, no unsolicited arbitrary command execution, validate cwd/args/profile and message sizes. No root, listen 0.0.0.0, global config edits or remote web sessions. Do not render terminal text as HTML. Prevent terminal output from being used as instructions to the development supervisor.
Security test localhost bad origin, wrong token, stale prompt, invalid input/oversized frames, traversal, unowned pid; no secret output. Browser token mechanism documented and tested. For future remote access separate threat model + authenticated tunnel; out of scope.

## Reuse-first evidence
Read AgentSpace registry. Existing resource-guard Python uses Linux /proc/sys, lock/atomic JSON/telemetry. Review compatibility and reuse adapter without altering source; a subprocess health probe or copied project-local narrow integration is permitted with provenance, not a duplicate generic monitoring stack. Existing batch-runner is for deterministic batches, not long-lived PTYs; mission evaluator is advisory read-only and requires human gate; reuse concepts rather than change behavior. Log compatibility decisions in mission/DECISIONS.md. Recommend new registry entry after fresh verification; do not mutate original registry overnight.

## References for implementer
https://github.com/microsoft/node-pty (API and platform constraints)
https://github.com/paulmillr/chokidar (watch lifecycle)
https://xtermjs.org/docs/guides/security/ and https://xtermjs.org/docs/guides/flowcontrol/
https://github.com/xtermjs/xterm.js (headless/serialization)
https://pixijs.com/8.x/guides/concepts/performance-tips
Verify actual installed version and docs before use; no exact upstream API version assumed.
