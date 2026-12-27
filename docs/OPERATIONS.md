# Operations, recovery and unattended safety

## Development
Use this project directory only. npm local deps, exact versions; no sudo, no global installs, no modification elsewhere, no push. May use browser tooling downloaded to project/local permitted cache; record actual browser. Network only dependency retrieval or explicit CLI execution if already authenticated. Test-only subprocesses use own PID/group/identity; terminate on exit. Don't use broad pkill/killall or kill unrelated port listeners. Default port 47831 (127.0.0.1), test on ephemeral port where possible. Safe launch uses env token but never prints raw token to shared logs; use browser same-origin authenticated bootstrap design, test bad origins/messages. Avoid secrets in tracked files, test logs or screenshots. Runtime data under ignored ./runtime/ and logs bounded.

## Resource policy
Observed 16 logical CPUs, 21 GiB RAM, 135 GiB free disk at creation; actual check before jobs. Prefer known reusable resource guard from Agentspace after reading source/contract/tests. Cap worker concurrency 3, npm/browser test concurrency 1–2, leave 2 GiB MemAvailable and 20 GiB free. Conservative initial thermal dispatch pause >=85°C and resume <=75°C if sensor valid (project-level threshold, not change to firmware or CPU policy). No aggressive power tuning. If guard unavailable, retain fixed bounded concurrency, monitor OS telemetry, no heavy parallel tasks under resource uncertainty. If power drop/resource risk, pause new dispatch, save evidence, stop only disposable test tasks safely. Timeouts per stage; retry transient failures at most twice with bounded backoff; after recurring error explore alternative or mark BLOCKED. No infinite loop or excessive token-burning. Preserve all evidence, checkpoint before retry.

## Supervisor commands
```sh
python3 -B mission/supervise.py doctor
python3 -B mission/supervise.py status
python3 -B mission/supervise.py next
python3 -B mission/supervise.py check P0
python3 -B mission/supervise.py check P1
# repeat through P6 after each implementation phase
python3 -B mission/supervise.py check-all
```
Supervisor is a deterministic development helper: does not code, launch an AI or run indefinitely. It invokes configured test argv sequentially (no shell), preserves raw logs/receipts, handles timeouts, checks required files and generated artifacts. It does not decide semantic quality of tests; implementation agent must audit assertions and actual output. Status is historical gate receipt status, not a promise that later code changes preserve passing behavior. check-all re-runs every gate. If a gate fails, repair and re-run; downstream historical passes flagged stale; independent work may proceed without claiming overall complete. The check runner is deliberately not an automatic LLM dispatch system.

## Expected runtime docs (write docs/RUNBOOK.md during P5/P6)
- Doctor/prerequisites, npm ci, build, demo launch (one local command), printed URL, stop/status, config profile edit and safe real Agent startup, credential/log policy.
- Demo with 3 fixture rooms: idle terminal, active simulated task, prompt fixture; ability to cause ERROR/DONE/STALLED fixture for testing. Note fixture is actual process, not model. Explain manual Approve; no auto-approve or runtime guard bypass.
- CLI optional auth, control-plane no tokens; model calls charged only in Execution Plane.
- SQLite location/backup, data retention, safe stop and rollback. Engine restart cannot recover PTY, mark interrupted. Restart deterministic config explicitly, no automatic rerun after crash.
- systemd --user example unit and explicit per-user opt-in instructions for install/enable/disable/stop, no service installation now. Detect nvm absolute node path at runtime or template; no hard-coded credentials or root.
- Cleanup: stop project service and fixtures, leave source/lock/docs, can remove project-local build/runtime data only after backup and intentional choice. Do not touch old AgentSpace or DevSpace GUI.
