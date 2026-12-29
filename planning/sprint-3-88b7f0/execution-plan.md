# Execution Plan — sprint-3-88b7f0: Telemetry client

Status: **approved** by Chris 2026-12-29T22:10:58Z (REQ-003), including P-1 to P-7 · Requests: REQ-001, REQ-002 · Backlog: [backlog.yaml](./backlog.yaml)

**What**: sc-link opens the Star Citizen `TelemetryStream`, emits decoded frames, and survives every documented failure (game absent, wrong passphrase, throttling, stalls, restarts) with the waits the architecture specifies, never crashing and never retry-storming. Built and proven against an in-process mock `GameTelemetryService`. **No filtering, mapping or gateway I/O** this sprint.

**Built from**: [implementation-plan.md §3](../sprint-1-c8ce67/implementation-plan.md) (Sprint 3 bootstrap), [technical-architecture.md](../sprint-1-c8ce67/technical-architecture.md) §3, §4.5, §5.1, §5.2, §5.4, §7, `architecture.yaml` (`components.telemetry-client`, `invariants`, `runtime`), and SDK sc-5.0.5 `docs/telemetry-service.md`. Where they differ from this plan, they win.

---

## 1. Objective

A `TelemetryClient` that holds a stable stream to the game, emits typed `frame` and `state` events, tracks frame context (sequence, resends, contract details by revision), and implements the §5.1 state machine exactly, proven by unit tests with fake timers and component tests against a mock telemetry server.

## 2. Current state (REQ-002 discovery)

| Area | State on `main` (b2516fe) | Sprint 3 action |
|---|---|---|
| Config | `SC_TELEMETRY_ENDPOINT` (default `127.0.0.1:2942`, parsed to host/port), `SC_TELEMETRY_PASSPHRASE`, `SC_TELEMETRY_STALL_MS` (default 5000) validated; non-loopback warning | use as is |
| Logging | pino, secret redaction (paths + value scrub), `CaptureStream` for tests, `formatStatusLine` with `frames` / `droppedAsResend` counters | add telemetry state logging; increment counters |
| Protos | vendored sc-5.0.5, loaded only by `proto-files.test.ts` with the §4.5 options | add `src/telemetry/proto-loader.ts`, reuse it in that test |
| Entry | `src/app.ts` idles on a keep-alive interval until SIGINT/SIGTERM, exit 0 | start/stop the telemetry client (P-2) |
| Telemetry, mock server, fixtures | absent | create |
| Tests | 11 suites, 91 tests, all pass; coverage 85% lines enforced | extend |
| Dependencies | `@grpc/grpc-js` 1.14.7, `@grpc/proto-loader` 0.8.1, `uuid` 11.1.1 already pinned | **no new dependency** |
| BitBrat reference | `origin/main` = `ee2c386`, same commit the architecture cites | no drift to record |

## 3. Scope

**In** (bootstrap *In scope*): `src/telemetry/proto-loader.ts`; `src/telemetry/telemetry-client.ts` (connect with `authorization: Bearer` metadata, typed `frame` / `state` events, states `connecting`, `waiting_for_game`, `auth_failed`, `throttled`, `streaming`, `stalled`); `src/telemetry/backoff.ts` (1 s → 30 s, ×2, ±20% jitter); `src/telemetry/frame-context.ts` (contract details by revision, sequence tracking, resend detection and local drop); a new `linkSessionId` (UUID v4) per successful connect; `src/testing/mock-telemetry-server.ts` with every §7.2 capability; first fixture frames in `src/testing/fixtures/frames/` with the encode/decode check; state-change logging; counters for the status line; wiring the client into `npm start` (P-2); a soak check (P-6); validation and CI extensions.

**Out**: filtering, type mapping, envelope building (sprint 4; frames are counted and logged at `debug` only); gateway relay (sprint 5); the 60 s status-line timer, FIFO flush and `dev:mock` (sprint 6); `TriggerGameAction` / `ListTriggerableActions` (out of v1, technical-architecture §9).

## 4. Design summary

| Module | Responsibility | Test seam |
|---|---|---|
| `proto-loader.ts` | Load `api.proto` once with the §4.5 options; export the `GameTelemetryService` definition, a typed client constructor and the response (de)serializers | none needed |
| `backoff.ts` | `nextDelay(attempt)`: `min(30 000, 1 000 × 2^n)` × uniform `[0.8, 1.2]`, then capped at 30 s so jitter never exceeds the cap | injected `random()` |
| `telemetry-state.ts` (P-1) | Pure transition table: `(state, input) → { state, delayMs?, resetBackoff? }`, where input is a gRPC status code, `first-frame`, `stall`, `stop` | pure function |
| `frame-context.ts` | Per session: last `sequence` (uint64 as string, compared with `BigInt`), resend verdict, last `ActorContract` details by revision; cleared on a new `linkSessionId` (P-4) | pure class |
| `telemetry-client.ts` | Owns the call and timers: open stream with insecure channel credentials (the SDK service is plaintext, SDK docs) and `authorization: Bearer <passphrase>` metadata; drive the state machine; stall timer; emit `state`, `frame` (decoded frame + context); `start()` / `stop()` leave no timers, listeners or channels | injected clock (Jest fake timers), injected `random`, injected endpoint |
| `src/testing/mock-telemetry-server.ts` | grpc-js server on `127.0.0.1:0` serving the vendored service: scripted frames at an interval, checks the `authorization` metadata, fails with `UNAUTHENTICATED` / `RESOURCE_EXHAUSTED` / `UNAVAILABLE` on connect or mid-stream, goes silent, repeats a `sequence`, restarts | self-tests |
| `src/testing/fixtures/frames/*.json` | Hand-written proto-JSON (camelCase, P-5); no game captures | encode/decode test |

State machine (technical-architecture §5.1, plus P-3):

| From | Input | To | Wait before next `connecting` |
|---|---|---|---|
| `connecting` | first frame | `streaming` | — (backoff reset) |
| any open call | `UNAVAILABLE`, clean stream end, any unknown code | `waiting_for_game` | backoff 1 s → 30 s, ±20% |
| any open call | `UNAUTHENTICATED` (on connect or mid-stream) | `auth_failed` | 30 s, never less |
| any open call | `RESOURCE_EXHAUSTED` | `throttled` | ≥ 2 s |
| `streaming` | no frame for `SC_TELEMETRY_STALL_MS` | `stalled` | cancel, then `connecting` at once (backoff applies if it repeats) |
| `connecting` | no first frame for `SC_TELEMETRY_STALL_MS` (P-3) | `stalled` | same as above |
| any | `stop()` | `stopped` | none; all timers cleared |

## 5. Work breakdown (order = backlog priority order)

| # | Backlog | Outcome | Main files |
|---|---|---|---|
| 1 | BL-001 | Proto loader module; `proto-files.test.ts` uses it | `src/telemetry/proto-loader.ts` |
| 2 | BL-002 | Fixture frames + encode/decode schema check | `src/testing/fixtures/frames/*.json`, `src/testing/fixtures.ts`, `src/testing/fixtures.test.ts` |
| 3 | BL-003 | Backoff with jitter | `src/telemetry/backoff.ts` |
| 4 | BL-004 | Pure state-transition table (P-1) | `src/telemetry/telemetry-state.ts` |
| 5 | BL-005 | Frame context: sequence, resend, contract cache (P-4) | `src/telemetry/frame-context.ts` |
| 6 | BL-006 | Mock telemetry server with every §7.2 capability | `src/testing/mock-telemetry-server.ts` |
| 7 | BL-007 | Telemetry client: stream, metadata auth, events, `linkSessionId`, stall/first-frame timers, clean stop | `src/telemetry/telemetry-client.ts` |
| 8 | BL-008 | State-change logging, hints and counters (no per-frame `info`) | `src/telemetry/telemetry-log.ts` |
| 9 | BL-009 | Component tests against the mock server, leak-free | `src/telemetry/telemetry-client.component.test.ts` |
| 10 | BL-010 | Secret invariant over every telemetry error path | `src/telemetry/telemetry-secrets.test.ts` |
| 11 | BL-011 | Wire the client into `npm start` (P-2) | `src/app.ts`, `src/app.test.ts`, `src/index.component.test.ts` |
| 12 | BL-012 | Soak: 60 s worth of 20 frames/s, stable memory (P-6) | `src/testing/soak-telemetry.ts`, `package.json` |
| 13 | BL-013 | Validation and CI extended | `scripts/validate.sh`, `planning/sprint-3-88b7f0/validate_deliverable.sh` |
| 14 | BL-014 | `architecture.yaml`, technical-architecture and README updated for P-1..P-5 | `architecture.yaml`, `README.md` |
| 15 | BL-015 | Optional manual check with the running game | `request-log.md` |
| 16 | BL-016 | Verification, retro, learnings, publication, sprint index | sprint artifacts |

Each item is one coherent commit (AGENTS.md 2.5.1), in that order. BL-015 is optional and runs only if Chris is at the game; it never blocks completion.

## 6. Deliverables

| Kind | Deliverables |
|---|---|
| Code | `src/telemetry/{proto-loader,backoff,telemetry-state,frame-context,telemetry-client,telemetry-log}.ts`, `src/app.ts` wiring |
| Test support | `src/testing/mock-telemetry-server.ts`, `src/testing/fixtures/` (frames + loader), `src/testing/soak-telemetry.ts` |
| Tests | unit (backoff, state table, frame context, fixtures, logging, secrets, app), component (client vs mock server, app start/stop) |
| CI / validation | `scripts/validate.sh` extended (component run with `--detectOpenHandles`, soak, telemetry state in the runtime check); sprint `validate_deliverable.sh` |
| Docs | `architecture.yaml` (telemetry decisions), README (telemetry setup and states), sprint artifacts |

## 7. Acceptance criteria (sprint level)

1. Every test in the bootstrap *Tests* row exists and passes (mapped per item in `backlog.yaml`), locally and in CI.
2. No per-frame logging at `info`: a component run of 200 frames at `LOG_LEVEL=info` produces only state-change lines.
3. A run of 60 s worth of frames at 20 frames/s (1 200 frames) shows stable memory: heap after GC grows by less than 5 MB between frame 200 and frame 1 200, and the frame context holds a constant number of entries (P-6).
4. `auth_failed` never retries in under 30 s; `throttled` waits at least 2 s; `waiting_for_game` follows the backoff sequence and caps at 30 s (fake-timer tests).
5. Repeated connect/drop cycles leave no timers, listeners or open handles (`jest --detectOpenHandles` clean on the component project).
6. Neither the passphrase nor the token appears in any log line or error message in the telemetry paths.
7. `validate_deliverable.sh` passes end to end, and `npm start` with no game running logs `waiting_for_game` once and exits 0 on SIGTERM.

## 8. Testing strategy

Per technical-architecture §7. Unit tests use Jest fake timers and an injected `random`; component tests use real grpc-js on ephemeral loopback ports (`port: 0`), never real sleeps over 100 ms (stall and backoff values are shortened through constructor options, not by patching time).

| Area | Tests (bootstrap *Tests* row) | Level |
|---|---|---|
| Backoff | sequence 1, 2, 4, 8, 16, 30, 30 s at `random = 0.5`; cap; jitter bounds at `random = 0` and `→1` stay within ±20% and never exceed 30 s | unit |
| State table | every row of the §4 table, incl. mid-stream `UNAUTHENTICATED`, unknown status codes (e.g. `INTERNAL`, `99`), clean stream end; `auth_failed` delay ≥ 30 s; `throttled` delay ≥ 2 s; backoff reset on `streaming` | unit |
| Client timers | stall after `SC_TELEMETRY_STALL_MS` of silence → `stalled` → reconnect; first-frame timeout (P-3); `stop()` during each state leaves `jest.getTimerCount() === 0` | unit (fake stream) |
| Frame context | contract details kept across frames without them; replaced on a new revision; cleared when `trackedContract` disappears and on a new session; sequence not greater than last → resend, its events dropped and counted; uint64 sequences above `2^53` compare correctly | unit |
| Fixtures | every `fixtures/frames/*.json` encodes and decodes through the vendored protos with no unknown field and round-trips to the same object | unit |
| Component | frames arrive in order; wrong passphrase → `auth_failed`; `RESOURCE_EXHAUSTED` → `throttled`; server restart → reconnect with a new `linkSessionId`; silence → `stalled` → reconnect; repeated `sequence` dropped; mid-stream `UNAUTHENTICATED` → `auth_failed`; 20 connect/drop cycles leave no leaked handles | component |
| Logging | one `info` line per state change with the §5.1 hint; "check SC_TELEMETRY_PASSPHRASE" error logged once per `auth_failed` episode; frames only at `debug` | unit + component |
| Secrets | capture logs and thrown errors over every telemetry error path above; neither secret appears | unit + component |
| App | startup starts the client; SIGTERM/SIGINT stops it and exits 0 with no live timers; spawned `dist/index.js` with no game logs `waiting_for_game` | unit + component |
| Soak | 1 200 frames at 2 ms intervals (60 s of game frames, accelerated) under `node --expose-gc`; heap growth < 5 MB; all frames received in order | script in validation |

## 9. Deployment approach

`architecture.yaml` `runtime.deployment`: a local process on the player's machine, no cloud deployment. "Deployment" this sprint is `npm start`, which now opens the telemetry stream (P-2), and the start/stop check in validation. No dry-run deploy step exists or is added.

## 10. Validation (`validate_deliverable.sh`)

`scripts/validate.sh` keeps every sprint-2 step and adds: a component-only Jest run with `--detectOpenHandles` (fails on any leaked handle); the soak check (`npm run soak:telemetry`); and in the runtime check, an assertion that the log shows the telemetry state `waiting_for_game` (no game in CI) before SIGTERM still exits 0 with no secret in the output. `planning/sprint-3-88b7f0/validate_deliverable.sh` checks the sprint artifacts and backlog evidence, then calls `scripts/validate.sh`. It never shrinks.

## 11. Decisions for the human

| ID | Proposal | Why |
|---|---|---|
| P-1 | Put the §5.1 transitions in a pure `src/telemetry/telemetry-state.ts`; the client only executes its decisions | Every state rule becomes a table test with no gRPC or timers, and sprint 5 can reuse the pattern for the gateway |
| P-2 | Wire the client into `npm start` this sprint: start at boot, stop on SIGINT/SIGTERM, frames counted and logged at `debug` | Enables the optional manual check with the real game (bootstrap *Validation*) and proves clean shutdown now; sprint 6 still adds the rest of the pipeline. If declined, the client is exercised only by tests |
| P-3 | Also apply `SC_TELEMETRY_STALL_MS` as a first-frame timeout in `connecting`, entering `stalled` | §5.1 only arms the stall timer in `streaming`; a call that opens but never sends a frame would otherwise hang forever. Adds one row to §5.1, recorded in `architecture.yaml` |
| P-4 | Frame context (last sequence and contract cache) is per `linkSessionId` and reset on reconnect | The SDK sends `ActorContract.details` once per revision *to each client*, so a new connection gets it again; and a game restart resets `sequence`, which would otherwise look like resends |
| P-5 | Keep proto-loader's default `keepCase: false`: decoded frames, fixtures and `rawPayload` use lowerCamelCase (`gameTimeUnixMs`), the proto3 JSON convention | §4.5 doesn't set `keepCase`, and its examples mix spellings. Consequence for sprint 4: `SC_LINK_RAW_DROP` paths are camelCase (`actor.state.uecBalance`); recorded in `architecture.yaml` and `.env.example` |
| P-6 | Prove "stable memory over 60 s at 20 frames/s" with 1 200 frames streamed at 2 ms intervals in a `node --expose-gc` script run by validation (about 3 s), instead of 60 s of real time | Same frame count as the bootstrap, deterministic heap measurement, keeps CI fast; a `--realtime` flag runs the full 60 s by hand |
| P-7 | As in sprint 2: the LLM opens one PR to `main` at completion handoff and assigns Chris; Chris merges | Approving this plan counts as assigning PR creation (AGENTS.md 2.8) |

## 12. Dependencies and risks

| Item | Note |
|---|---|
| Sprint 2 | Complete (normal) on `main` b2516fe; config, logger, protos and CI in place |
| Dependencies | None added; `@grpc/grpc-js` and `@grpc/proto-loader` already pinned |
| grpc-js reconnect behaviour | grpc-js channels retry internally; the client creates one channel per attempt (or closes the call and relies on the state machine's waits) so the §5.1 waits are the only retry policy. Verified by the component cycle test |
| `UNAVAILABLE` ambiguity | Game not running, telemetry off and no passphrase in game all look the same; one `waiting_for_game` state with a hint naming all three (technical-architecture §5.1) |
| Windows reconnect | The SDK's Rust client notes reconnects can take about 36 s on Windows; our 30 s cap is close enough (bootstrap) |
| Manual game check | Needs Chris at the game; optional (BL-015) |
| Component test timing | Real sockets with short configured intervals; any flake is fixed by waiting on events, never by longer sleeps |

## 13. Definition of Done

Project-wide DoD (AGENTS.md §3) plus: every backlog item `done` with evidence (BL-015 may be `deferred` by Chris), sprint acceptance 1 to 7 met, `verification-report.md`, `retro.md`, `key-learnings.md`, `publication.yaml` written, sprint index regenerated, branch pushed. The human declares completion.
