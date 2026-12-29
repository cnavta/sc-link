# Retro — sprint-3-88b7f0 (Telemetry client)

## Outcome Summary

Sprint 3 added a telemetry client that connects to the game's `TelemetryStream`, survives every documented failure with the specified waits, detects resends and stalls, and keeps contract details by revision. `npm start` now runs it. 142 new tests (233 total, 98% line coverage), a mock telemetry server, 13 fixture frames and a memory soak; CI green. Planned and approved in one turn (REQ-003); BL-001 to BL-014 done in order with one commit each; the optional game check (BL-015) waits for Chris. A follow-up (BL-017, REQ-020) moved the toolchain and CI to Node 24.

## Observations

### OBS-001 — `oneofs: true` adds markers for every proto3 `optional` field
- **Type:** fact
- **Evidence:** REQ-005, DEV-001, `proto-files.test.ts`.
- **Observation:** decoded frames contained `_trackedContract: 'trackedContract'` and similar keys; sc-5.0.5 has no real oneofs.
- **Interpretation:** the round-trip fixture test caught it on the first fixture; without it the markers would have reached `rawPayload` in sprint 4.
- **Impact:** decoder strips them; no change to the §4.5 options.

### OBS-002 — proto-loader's typed client constructor doesn't help in TypeScript
- **Type:** fact
- **Evidence:** REQ-009.
- **Observation:** `loadPackageDefinition` clients have untyped methods and their deserializer keeps the DEV-001 markers.
- **Interpretation:** `grpc.Client.makeServerStreamRequest` with the shared codec is both typed and consistent.
- **Impact:** used by the client and the mock-server self-test.

### OBS-003 — Logging "once per state change" needs more than state changes
- **Type:** fact
- **Evidence:** REQ-011, `telemetry-log.test.ts`.
- **Observation:** every retry goes `waiting_for_game → connecting → waiting_for_game`, so a literal per-change log is a per-attempt log.
- **Interpretation:** the spec's intent ("not per attempt") is met by reporting retries and returns to the last reported state at debug.
- **Impact:** an outage or a wrong passphrase logs once per episode.

### OBS-004 — Fake-timer tests must follow the real failure timing
- **Type:** fact
- **Evidence:** REQ-011, REQ-013 test fixes.
- **Observation:** advancing fake time by 30 s per retry let the 5 s first-frame timeout fire between attempts, producing extra `stalled` lines that a closed port would never produce.
- **Interpretation:** advance by the scheduled wait, which is how a refused connection behaves.
- **Impact:** two tests corrected; no code change.

### OBS-005 — The pure state table made the client small and the tests exhaustive
- **Type:** interpretation
- **Evidence:** `telemetry-state.test.ts` (35 table tests), `telemetry-client.ts`.
- **Observation:** every rule was tested without gRPC or timers; the client only executes decisions.
- **Interpretation:** the same split fits the gateway relay's states in sprint 5.
- **Impact:** recommended for sprint 5.

### OBS-006 — WSL2 loopback is not Windows loopback
- **Type:** fact
- **Evidence:** BL-015 partial run (project chat, 2026-12-29); REQ-021.
- **Observation:** sc-link run inside WSL2 got `UNAVAILABLE` on `127.0.0.1:2942` while the game and the SDK viewer worked on Windows.
- **Interpretation:** the client behaved as designed (`waiting_for_game`); the runbook didn't cover where to run it.
- **Impact:** README troubleshooting note added; the sprint 6 runbook should state "run on Windows Node".

## Partnership Review

### PART-001 — Planning and approval
- **Human contribution:** approved the plan and all seven proposals in one turn and asked for live backlog updates.
- **LLM contribution:** surfaced P-3 (silent connect), P-4 (contract per client) and P-5 (camelCase) from the SDK docs and protos before coding.
- **Handoff quality:** good; no rework from misunderstood scope.
- **Improvement:** the manual game check could be scheduled with the plan approval so it isn't left open at handoff.

## Follow-up Candidates

### FOLLOW-001 — Run the manual game check (BL-015) on Windows Node
- **Rationale:** only real-game evidence for the client; deferred at completion after a WSL2 run couldn't reach the game (OBS-006).
- **Suggested owner:** partnership
- **Priority:** P2
- **Related evidence:** README "Connecting to Star Citizen".

### FOLLOW-002 — Reuse the state-table pattern and `backoff.ts` in the gateway relay
- **Rationale:** OBS-005.
- **Suggested owner:** llm (sprint 5)
- **Priority:** P2
- **Related evidence:** `src/telemetry/telemetry-state.ts`, `src/telemetry/backoff.ts`.

### FOLLOW-004 — Decide npm 11 install-script policy
- **Rationale:** npm 11 (Node 24) skips and warns about protobufjs and @parcel/watcher install scripts; neither is needed, but every install warns.
- **Suggested owner:** human
- **Priority:** P3
- **Related evidence:** request-log REQ-020.

### FOLLOW-003 — Sprint 4 uses camelCase field paths
- **Rationale:** P-5; technical-architecture §4.5 and its example still show snake_case paths.
- **Suggested owner:** llm (sprint 4)
- **Priority:** P1
- **Related evidence:** `architecture.yaml` `components.telemetry-client.decoding`.
