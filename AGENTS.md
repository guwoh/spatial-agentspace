# Spatial AgentSpace v0.1 — Overnight Mission Contract
Date: 2026-12-24 (Asia/Ho_Chi_Minh). Owner: project-owner. Project: spatial-agentspace.
Root: ~/Documents/tools/spatial-agentspace. This is a new isolated private project, NOT the existing AgentSpace private/public repo or devspace-gui.

## First action
Read START_HERE.md, docs/ARCHITECTURE.md, docs/PROTOCOL.md, docs/IMPLEMENTATION_PLAN.md, docs/ACCEPTANCE.md and mission/plan.json. Read mission/OVERNIGHT_HANDOFF.md. Execute from this root. Inspect existing files and git status before changes. Run `python3 -B mission/supervise.py status` and work on first unfinished gate. Read docs/OPERATIONS.md before long jobs. Record deviations in mission/DECISIONS.md.

## Mandate and supervision
the project owner authorized autonomous implementation of the defined MVP; do not wait for approval of ordinary code design, local installs inside this project's dependency tree, unit/E2E tests, bug fixes or phase progression. Work continuously with implement -> test -> inspect evidence -> repair -> repeat; use the deterministic gate runner, not a model-based status judgment. A gate advances only after real commands exit 0 plus required evidence checks. Final result must be runnable software, not another plan. Do not merely report "implemented" or stop after a subtask. If context resets, use the on-disk progress and resume. No fake tests, hardcoded green UI, fabricated receipts, suppression of failures or weakening criteria to meet a deadline. Agent may choose implementation detail, not silently change locked requirements.
This development autonomy does **not** permit the runtime product to call any LLM for supervision, automatically approve real Agent permission prompts, bypass CLI safety/sandbox, or elevate OS privileges. The product's Control Plane is 0-token. The development Agent is separate and may use its own tokens.

## Development roles — token-aware handoff
- **agy-work** is the low-token coordinator: dispatch, track phase receipts, resolve scoped blockers and perform final acceptance. Read concise progress and receipts; do not duplicate agy's code work.
- **agy** is the primary implementation worker with more tokens: source exploration, implementation, debugging, tests, visual inspection, packaging and self-supervision. Use supported Agent invocation only; do not invent flags or circumvent service limits. Read mission/AGY_WORKER_BRIEF.md and mission/OVERNIGHT_HANDOFF.md. Both roles are authorized only within this mission. The deployed Engine still uses zero LLM calls.

## Boundaries
- Read-only references: ~/Documents/agentspace/engines/ENGINE_REGISTRY.yaml and relevant engine code/tests; ~/Documents/agentspace/core/orchestrator/README.md; ~/Documents/tools/devspace-gui/ if integration discovery useful. Do not edit those or any pre-existing project, private contexts, public repos, service configurations, OS settings or credentials. No push/publish, no changes to shared repos, no sudo or global package installs, no new paid services, no credential extraction, no exposing terminals over network.
- Use a local git repository in this new directory, if absent initialize once. Local checkpoints allowed; stage only reviewed project changes, omit secrets, node_modules, caches, runtime data/logs. No destructive reset/clean. Do not override an unrelated port or kill unrelated processes.
- No human approval required within this scope. For genuine external authorization (e.g. unavailable CLI login, package registry blocked), continue all independent work with deterministic fixtures and real local shell/PTy, label the affected integration BLOCKED explicitly, never bypass auth. If all remaining work genuinely blocked, deliver the best verified build and recovery instructions.
- Use npm workspaces (npm available; pnpm missing on initial inspection). Pin tested Node/dependency versions and commit package-lock.json. Linux x86_64 first. Run as user's normal account, loopback only. No systemd installation or enablement unless contained user service explicitly opt-in; deliver unit example and local scripts; stop test-only processes.
- Preserve time, disk and memory; use existing resource guard after compatibility review. Keep 2+ GiB available memory and 20 GiB disk, cap test concurrency at 3, reduce/pause on heat/load, no changes to fan/CPU/thermal limits. No indefinite retries. Inspect sensors if available; record unavailable. Follow docs/OPERATIONS.md.
- Use original assets or simple original low-poly/isometric sprites; no copying proprietary game UI/artwork. The application must not require remote visual assets.
- Never overwrite these baseline mission specs/checks to force a pass. If genuine contradiction, document and maintain acceptance or mark blocked; record plan changes separately with rationale, preserve originals.

## Deliverables
Monorepo with functional Engine, SDK/adapters, protocol, dashboard, automated tests and operational docs; fresh gate receipts, real screenshots, short demo instructions, final evidence-based report. All details in docs/ACCEPTANCE.md.
