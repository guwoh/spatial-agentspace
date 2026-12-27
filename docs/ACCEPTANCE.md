# Acceptance matrix — frozen v0.1

Status definitions: PASS = observed and evidence-linked; FAIL = observed criterion unmet; BLOCKED = actual external prerequisite unavailable; NOT RUN = not executed. No "looks good" as PASS. Retain failures and fix attempts; print actual commands/exit codes. All required gates P0–P6 must be freshly passing and final report written to claim COMPLETE. Report optional live inference/other CLI capabilities separately. No human review gate for autonomous scoped build; the project owner can review later.

| ID | Requirement | Verification / criterion | Phase |
|---|---|---|---|
| A01 | Reproducible local setup | npm lock, Node/npm recorded, npm ci/typecheck/build, no globals | P0 |
| A02 | Native PTY | Real node-pty shell spawn, echo/read/write/onExit, test cleanup | P0 |
| A03 | 3 real sessions | PID/run IDs distinct; independent fixture processes in 3 rooms, live outputs | P1 |
| A04 | All states | CLOSED STARTING IDLE WORKING WAITING_INPUT STALLED DONE ERROR via real/controlled events; process vs task separated | P1 |
| A05 | Parser robustness | Split prompts across chunks, ANSI, redraw, misleading error text, false approval, exit and timeout; tracked fixture versions | P1/P4 |
| A06 | Safe lifecycle | start duplicate rejected/idempotent, stop/restart correct owned process/run, late event ignored, child cleanup, no unrelated process kill | P1/P2 |
| A07 | Activity | Watch scoped/debounced, logs bounded, quiet task not auto-failed, injected stall/recovery, no auto kill | P1 |
| A08 | Persistence | SQLite schema/migration, temp DB reopen, stale process marked interrupted, no automatic reattach | P1 |
| A09 | State sync | Snapshot, delta and version, gap/reconnect resync, duplicate/out-of-order handling; run survives client disconnect/reload | P2 |
| A10 | Terminal streaming | Only subscribed authorized room; snapshot + deltas no loss/duplicates in test, unsubscribe stops output, resize/roundtrip input | P2 |
| A11 | Approval | Valid known prompt responds once, wrong run/id/option rejected, unrecognized prompt remains manual | P2/P4 |
| A12 | Local security | 127.0.0.1 binding, auth/origin checks, bad token/host/frame, malformed commands, cwd escape, no secrets in logs, rate/cap tests | P2/P6 |
| A13 | Spatial Office | 3 original isometric rooms visible, real color/pose/label changes, live room counts, click opens correct room; pan/zoom/reset | P3 |
| A14 | Usability | xterm interaction in drawer, Start/Stop/Restart and Approve, focus/keyboard room list, 1366x768 and 390px layouts, screenshot inspection | P3 |
| A15 | Real CLI | At least one installed Gemini/Claude/Codex launches under actual PTY with validated flags and clean stop; versions and readiness evidence, fixture-only claims distinguished; optionally live inference | P4 |
| A16 | DAG gating | Explicit dependency graph; successful acceptance unlocks child; failed gate blocks descendants, independent branch proceeds, retries/timeouts bounded and cycle rejected | P5 |
| A17 | Resource bounds | Concurrent max 3, canonical workspace lock, bounded ring per room 256 KiB, resource pressure fail-closed dispatch (configurable), evidence for 3 rooms >=60s | P5/P6 |
| A18 | Zero-token | Offline fixture demo including DAG, package/dependency/network audit; no LLM SDK or provider calls by Control Plane; no remote assets | P5/P6 |
| A19 | Production smoke | Built UI + Engine via one local launch, actual URL, terminal roundtrip through browser, stop/cleanup, no external Internet required for fixture run after setup | P6 |
| A20 | Delivery | Clean reproducible commands README/docs/RUNBOOK, screenshots, fresh verification JSON, metrics, gate outputs, FINAL_REPORT, known limitations | P6 + report |

## Metrics targets (engineering targets, not previously measured)
- State delta visible <=500ms p95 for local 3-room fixture, 30+ changes measured with monotonic timestamp.
- Monitor at least 60s three live sessions; record Engine/UI CPU proxy or measured RSS, room count, p95 update, JS/burst buffer high-water, peak/steady memory, host temperature when observable. Aim Engine RSS <300 MiB for demo, ring cap never exceeded. If timing/RSS missed, investigate and document before acceptance; never invent or change target silently. Provide repeatable measurement script and data.
- Overview zero terminal.output messages unless subscribed; when unsubscribed, zero raw terminal payload; no client duplicate state. Hard requirement.
- Zero unauthorized prompt actions, external binds, uncontrolled children, secret leak or LLM orchestration calls. Hard requirement.
- Visual test snapshots actual browser. Verify visible controls, room hit targets, no unintended overlaps/clipping, terminal fits viewport and labels legible. Screenshot comparison not required if no baseline, but inspect final actual shots.

## Required artifacts
Each gate creates fresh machine-readable actual results: artifacts/p0/doctor.json, artifacts/p1/verification.json, artifacts/p2/verification.json, artifacts/p3/verification.json + overview.png + terminal.png + narrow.png, artifacts/p4/verification.json (CLI discovery and actual startup result, explicit inference status), artifacts/p5/verification.json, artifacts/final/verification.json + metrics.json + overview.png + terminal.png + narrow.png. Generate JSON from test harness actual outcomes including command, start/end UTC, test counts, check IDs, exit statuses, failures, limits. Supervisor checks file existence/freshness/JSON formatting, not semantic truth alone. Keep actual test stdout in mission/evidence. Mark precise claims and attach source evidence in report. No manually generated green results.

## Final report required after supervisor check-all
- Result COMPLETE / PARTIAL / BLOCKED, repo path, checked local commit or dirty diff, toolchain+dependencies, exact build/launch/stop instructions and URL.
- Per P0–P6 gate receipt path/status; per A01–A20 observed/limits. Distinguish real CLI startup from real inference. Explain remaining blockers without pretending complete.
- Actual screenshots paths and performance metrics, how to reproduce. Known security/operational limits: loopback, engine restart interrupts PTY, no remote attach, no automatic approvals.
- Next smallest recovery steps if partial, failed checks and actual error, retained verified baseline, checkpoint path.
