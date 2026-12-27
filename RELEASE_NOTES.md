# Spatial AgentSpace v0.1 — Release Notes

**Release:** `v0.1.0`  
**Date:** 2026-12-24  
**Platform:** Linux `x86_64`, Node `22.22.3`, npm `12.2.1`

## Summary
Spatial AgentSpace v0.1 delivers a complete, local-first 2D isometric office dashboard and deterministic **zero-token Control Plane** for supervising real local PTY agent sessions and running declarative dependency-gated DAG missions.

## Verified Capabilities (P0–P6)
- **Foundation & Native PTY (P0):** Pinned npm workspaces monorepo (`package-lock.json`, strict TypeScript), canonical `@spatial-agentspace/protocol` v1 TypeBox + Ajv runtime schemas, deterministic fixture agent (`fixtures/agents/mock-agent.mjs`), and verified real `node-pty` shell spawn/echo/input/exit cleanup.
- **Engine Core & SQLite WAL Persistence (P1):** Real multi-PTY lifecycle management (`PtyManager`) with Linux `/proc/<pid>/stat` process identity and session/group cleanup, 256 KiB bounded `TerminalRingBuffer`, deterministic `RoomStateMachine` covering all 8 room states (`CLOSED`, `STARTING`, `IDLE`, `WORKING`, `WAITING_INPUT`, `STALLED`, `DONE`, `ERROR`), debounced `WorkspaceWatcher` (`chokidar`), and Node 22 `node:sqlite` WAL persistence with boot-time stale-run recovery.
- **Authenticated Loopback Realtime Gateway & xterm.js Terminal (P2):** Strictly `127.0.0.1`-bound HTTP/WS gateway with Host/Origin checks, per-boot session token + same-origin `HttpOnly; SameSite=Strict` cookie bootstrap, Ajv schema validation, `requestId` deduplication, sliding-window rate limits, 64 KiB frame/body caps, atomic terminal snapshot/replay/gap detection, scoped terminal streaming (zero overview leaks), and slow-client backpressure shedding.
- **2D Isometric Spatial Office & E2E UI (P3):** Original procedural PixiJS 8 isometric office with 3+ live rooms, animated low-poly workers, pan/zoom/reset, canvas hit-testing, keyboard-accessible room list, live xterm.js drill-down drawer, Start/Stop/Restart controls, explicit manual Approve/Reject prompt buttons, disconnect/reconnect resync, and `390px` narrow responsive layout — verified offline in Playwright Chromium with zero console/page errors and zero external requests.
- **Real CLI Adapters (P4):** Discovery, versioned conservative parsers, forbidden permission/sandbox bypass enforcement, and sanitized synthetic transcript fixtures for `gemini` (`0.71.1`), `claude` (`2.1.336`), and `codex` (`0.166.0`). All three installed CLIs were verified launching under real `node-pty` in disposable workspaces and stopping cleanly with zero orphan PIDs (`liveModelInference: NOT_RUN`, zero paid LLM calls).
- **Zero-Token DAG Scheduler & Local Operations (P5):** Deterministic DAG scheduler (`job1 -> job2` + independent `job3`, cycle rejection, `<= 3` concurrency, canonical workspace locks, allowlisted `shell: false` acceptance gates, bounded retries/timeouts, SQLite persistence), Linux `ResourceGuard` (memory/disk/load/thermal hysteresis), single-command `start:demo` / `status:local` / `stop:local` scripts with safe port-conflict handling, opt-in `systemd --user` example unit, and `docs/RUNBOOK.md`.
- **Full Integration, Production Smoke & 60s Soak (P6):** End-to-end production build, full Vitest + Playwright verification, offline browser smoke against the exact printed production URL, 60+ second 3-room live soak with monotonic state-delta latency measurement, >320 KiB burst ring-buffer cap proof, RSS/CPU/host telemetry (`artifacts/final/metrics.json`), fresh final screenshots (`artifacts/final/{overview,terminal,narrow}.png`), and zero-LLM Control Plane audit.

## Known Limitations & Non-Goals (v0.1)
- **Loopback-only:** Binds strictly to `127.0.0.1`. Remote web access, multi-host clustering, and cloud authentication are out of scope for v0.1 (future remote access requires a separate threat model and authenticated tunnel).
- **No PTY Reattachment Across Engine Restart:** Stopping or crashing the Engine terminates managed PTYs; on next boot, previously active runs and missions are marked `INTERRUPTED` / `CLOSED` and require explicit operator restart.
- **No Automatic Permission Approval:** Known prompts require explicit human approval via `prompt.respond`; unknown prompts must be handled manually in the terminal. Permission/sandbox bypass flags (`--yolo`, `--dangerously-skip-permissions`, `--dangerously-bypass-approvals-and-sandbox`) are rejected before spawn.
- **Real CLI Live Model Inference Not Exercised:** P4 verified real binary discovery, argument validation, PTY startup, and clean shutdown for Gemini, Claude, and Codex without invoking live paid LLM inference (`liveModelInference: NOT_RUN`).
- **No Automatic `systemd` Installation:** `deployment/systemd/spatial-agentspace.service.example` is provided as an explicit opt-in template only.
- **2D Isometric Scope Only:** 3D/WebGL/R3F scenes and external remote visual assets are intentionally excluded.
