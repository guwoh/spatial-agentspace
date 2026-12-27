# Spatial AgentSpace — Overnight Super Mission v0.1

**Root:** ~/Documents/tools/spatial-agentspace  
**Date:** 2026-12-24 (Vietnam) | **Owner:** project-owner | **Status:** READY FOR DEVELOPMENT — no application implemented yet.

## Goal
Deliver a working local isometric office dashboard for 3+ actual PTY sessions, deterministic status and task orchestration, drill-down terminal and controls, with evidence-backed testing and reproducible launch. An idle room, a working room and a waiting-input room must be demonstrable without paying for LLM calls. Real installed CLI launch must be exercised safely and distinguished from fixtures.

## Read order
1. [AGENTS.md](AGENTS.md) — binding mission boundaries.
2. [mission/OVERNIGHT_HANDOFF.md](mission/OVERNIGHT_HANDOFF.md) — prompt and autonomous loop.
3. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — locked design + constraints.
4. [docs/PROTOCOL.md](docs/PROTOCOL.md) — wire/schema requirements.
5. [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) — phase deliverables and failure handling.
6. [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) — test matrix and final requirements.
7. [docs/OPERATIONS.md](docs/OPERATIONS.md) — launch, resources, local safety and recovery.
8. [mission/plan.json](mission/plan.json) — deterministic gate configuration (not a second source for feature requirements).

## Begin
```sh
cd ~/Documents/tools/spatial-agentspace
python3 -B mission/supervise.py doctor
python3 -B mission/supervise.py status
python3 -B mission/supervise.py next
```
No phase is passed at baseline. The supervisor expects future npm scripts `check:p0` through `check:p6`; do not expect success until implementation has produced them. It records actual subprocess output, exit codes, elapsed time, file hashes and fresh artifact checks. Advance only through successful checks. `check-all` re-runs every gate in dependency order, for final acceptance.

## Expected final entrypoints (implemented by overnight Agent)
```sh
npm ci
npm run build
npm run start:demo
# browser: URL printed by local service (default 127.0.0.1:47831)
npm run test
python3 -B mission/supervise.py check-all
```
If the port is busy, use an explicit alternate loopback port and report actual URL. Never kill another service to free it.

## Snapshot of local-host preflight (observed at dossier preparation)
- OS Linux x86_64, Node v22.22.3, npm 12.2.1; pnpm not found.
- Gemini: ~/.nvm/versions/node/v22.22.3/bin/gemini; Claude: ~/.local/bin/claude; Codex: ~/.nvm/versions/node/v22.22.3/bin/codex. Executable presence only; CLI versions, authentication and PTY behavior were not verified.
- 16 logical CPUs, 21 GiB RAM total / ~15 GiB available, 135 GiB free on /home. g++, make, python3 and systemctl present. Browser binary not found via chromium/google-chrome PATH probe; test browser install/cache needs verification.
- Existing AgentSpace is dirty and its policy is human-in-loop. This separate project and overnight development delegation are explicitly scoped; no change to current architecture or repo required.
- Registry inspected: resource-guard, batch-runner and advisory mission-evaluator can inform/reuse bounded resource/retry logic. None is a live Node PTY + spatial UI engine; no duplicate general runner should be written unnecessarily. Do not modify registry now; propose registration after final audit.
