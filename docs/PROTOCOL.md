# Protocol v1 — canonical design, generated schemas in packages/protocol

Transport: JSON WebSocket on loopback, authenticated upgrade; protocolVersion=1. Each message must be runtime-validated at ingress (Ajv/TypeBox), strict discriminated unions, unknown fields rejected except explicitly versioned extension. Server-generated UTC ISO timestamps. Shared typed contracts used by engine/adapters/dashboard; no duplicate enum declarations. Build and test both directions, invalid inputs and roundtrip.

## Room snapshot example
```json
{
  "roomId":"room-001", "agentId":"gemini-01", "runId":"run-0007",
  "name":"PCB Engineer", "adapter":"gemini", "version":42,
  "status":"WAITING_INPUT", "statusReason":"known-confirmation",
  "process":{"pid":18420,"status":"RUNNING","startedAt":"2026-12-24T01:00:00Z","exitCode":null},
  "task":{"id":"task-006","name":"Optimize PCB layout","status":"WAITING_INPUT","startedAt":"2026-12-24T01:00:10Z","progress":null},
  "activity":{"lastOutputAt":"2026-12-24T01:12:00Z","lastFileChangeAt":null,"lastHeartbeatAt":null,"filesChanged":12,"stallSuspected":false},
  "pendingInput":{"id":"prompt-017","kind":"CONFIRMATION","message":"Apply changes?","options":["yes","no"],"detectedAt":"2026-12-24T01:12:00Z"},
  "position":{"x":2,"y":1}
}
```
IDs nonempty bounded strings (max 128); names 1–128; messages max 4096 characters; timestamps date-time; version monotonic nonnegative integer per room; runId null before run; PID positive or null, exitCode integer/null; progress null or measured 0–100; coordinates nonnegative bounded integers; required nullability defined explicitly. Room status: CLOSED, STARTING, IDLE, WORKING, WAITING_INPUT, STALLED, DONE, ERROR. Process: STOPPED, STARTING, RUNNING, EXITED, FAILED. Task: NONE, QUEUED, RUNNING, WAITING_INPUT, COMPLETED, FAILED, CANCELLED, INTERRUPTED. Prompt kinds CONFIRMATION, CHOICE, FREE_TEXT, UNKNOWN; only known safe encoded options via prompt.respond. Unknown prompt is addressed manually in the terminal. Never encode API secrets or raw credentials.

## Server messages
Envelope: {protocolVersion:1, eventId:string, sequence:integer, engineInstanceId:string, timestamp:date-time, type:string, roomId?:string, runId?:string, payload:...}. event sequence dedicated to globally visible state events, terminal streams have separate per-room outputSeq (no false gaps when unsubscribed). Use a separate terminal envelope or clearly separate sequence namespaces. engineInstanceId changes on restart; no continuation across instances without fresh snapshot.
- engine.snapshot {rooms:RoomState[], baselineSequence:number}, sent atomically before subsequent patches.
- engine.heartbeat {serverTime:string, uptimeMs:number}; no raw output.
- room.created {room:RoomState}; room.removed {roomId}; room.patch {baseVersion:number,version:number,changes:partial RoomState excluding stable ids}. Deep merge rules explicit: nested fields replace atomically; null clears. When patch runId changes, require current room baseVersion and reset run-specific data. On gap/resync use full authoritative snapshot.
- terminal.snapshot {roomId,runId,throughSeq:number,data:string,format:"ansi"|"serialized",truncated:boolean}; subscription authorized, one screen snapshot then strictly newer frames.
- terminal.output {roomId,runId,outputSeq:number,data:string}; buffer/size cap and terminal sequence, chunk safe; never broadcast globally.
- terminal.gap {roomId,runId,reason:string,fromSeq:number}; client request snapshot.
- command.result {requestId,ok:boolean,code:string,message:string}; success = actual Engine outcome, not send.
- mission.patch {missionId,version,state,tasks:[...]} optional for P5 dashboard; scheduler can expose compact mission status via endpoint too.

Example state delta:
```json
{"protocolVersion":1,"eventId":"evt-1258","sequence":1258,"engineInstanceId":"engine-1","timestamp":"2026-12-24T01:12:00Z","type":"room.patch","roomId":"room-001","runId":"run-0007","payload":{"baseVersion":42,"version":43,"changes":{"status":"WAITING_INPUT","pendingInput":{"id":"prompt-017","kind":"CONFIRMATION","message":"Apply changes?","options":["yes","no"],"detectedAt":"2026-12-24T01:12:00Z"}}}}
```

## Client commands
Envelope {protocolVersion:1,type:string,requestId:string,roomId?:string,runId?:string,payload:...}. requestId <=128 characters, deduplicate per authorized client and engine instance (bounded TTL cache). For mutating commands, bind to expected run/version; reject stale mismatches.
- room.start {profileId:string,expectedVersion:number}; only authorized configured profile.
- room.stop {}, room.restart {}; current run ID and expected version; idempotency.
- terminal.subscribe {lastOutputSeq?:number}; terminal.unsubscribe {}; current room/run.
- terminal.input {data:string}; 16 KiB limit, explicit room/run, scoped active session only.
- terminal.resize {cols:integer 20..300,rows:integer 5..120}; selected active terminal.
- prompt.respond {promptId:string,option:string,expectedVersion:number}; check room/run/promptId and option in current snapshot exactly; consumed once; wait for actual output or adapter signal before confirming WORKING.
- engine.resync {lastSequence?:number}; returns current snapshot.
- mission.start {missionProfile:string}; predefined fixture/allowlisted config only, no client-provided executable commands.
- mission.status {}; optionally endpoint rather than WS command.
Return codes OK, INVALID_SCHEMA, UNAUTHORIZED, BAD_ORIGIN, UNKNOWN_ROOM, STALE_RUN, STALE_VERSION, STALE_PROMPT, INVALID_OPTION, ALREADY_RUNNING, NOT_RUNNING, RATE_LIMITED, UNSUPPORTED, INTERNAL_ERROR. Errors redact secrets and never leak full env.

## Persistence
SQLite tables schema_meta, rooms, runs, tasks, transitions/events, missions, mission_tasks, command_receipts (bounded). Room state reconstruction from metadata + current status; boot marks live-looking old runs interrupted/CLOSED; no PID reattachment. Legacy PID not authority. No raw terminal log persistence by default; bounded memory; fixture artifacts allowed only synthetic data. Migrations transactional; test temp DB.
