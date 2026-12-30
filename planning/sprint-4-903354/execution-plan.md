# Execution Plan — sprint-4-903354: Filter and envelope mapper

Status: **approved** by Chris 2026-12-30T01:13:56Z (REQ-003), including P-1 to P-6 · Requests: REQ-001, REQ-002 · Backlog: [backlog.yaml](./backlog.yaml)

**What**: sc-link turns each whitelisted telemetry event, plus the frame it arrived in, into the exact `external.sc.*` InternalEventV2 that technical-architecture §4 specifies, and drops every other event. The core is a pure mapper `(event, eventIndex, frame, context, config) → InternalEventV2`, proven by unit tests over fixture frames. **Nothing is sent** this sprint; the gateway relay is sprint 5.

**Built from**: [implementation-plan.md §4](../sprint-1-c8ce67/implementation-plan.md) (Sprint 4 bootstrap), [technical-architecture.md](../sprint-1-c8ce67/technical-architecture.md) §1 (A2, A4), §4 (the whole section is the spec), §5.2, §7.3, `architecture.yaml` (`components.event-filter`, `components.event-mapper`, `components.telemetry-client.decoding`, `invariants`), BitBrat `src/types/events.ts` at `ee2c386`. Where they differ from this plan, they win; `architecture.yaml` wins over all.

---

## 1. Objective

A whitelist filter and a pure envelope mapper in `src/filter/` that produce, for each of the six native SDK events, an InternalEventV2 matching §4.1, §4.2 and §4.5 field by field, validated by a Zod schema and pinned by a snapshot of the §4.6 example, with `src/filter/` at ≥ 90% line coverage.

## 2. Current state (REQ-002 discovery)

| Area | State on `main` (870d40f) | Sprint 4 action |
|---|---|---|
| Types | `src/types/sc-event-types.ts` (the six v1 names, `isScEventType`); `src/types/internal-event-v2.ts` (subset copied from BitBrat `ee2c386`, with a type test of the §4.6 example) | reuse; add a Zod schema of the emitted envelope |
| Whitelist | `src/config/whitelist.ts` loads and validates `config/whitelist.yaml` into a `Set<ScEventType>`; unknown entries are a startup error | reuse as the filter's input; the filter itself is new |
| Config | `SC_LINK_PLAYER_ID` (required), `SC_LINK_CHANNEL`, `SC_LINK_EGRESS_DESTINATION` (default `api-gateway`), `SC_LINK_RAW_DROP` (parsed to `link.rawDrop: string[]`) all validated | reuse; no new variable |
| Telemetry | `TelemetryClient` emits `frame` events `{ frame, linkSessionId, sequence, contract? }`; `FrameContext` already drops resends and keeps contract details by revision; decoded frames are lowerCamelCase with enums as full names and int64 as strings (P-5) | consume `FrameEvent` as the mapper's context source |
| App | `src/app.ts` starts the client; frames are counted (`frames`, `eventsSeen`) and logged at `debug` | wire the filter and mapper into the frame handler (P-1) |
| Fixtures | 13 frames in `src/testing/fixtures/frames/` incl. one per event type, `event-two`, `in-menu`, `seated-vehicle`, `on-foot-contract*`, all round-tripped through the protos | add the missing situations (§5 BL-007) |
| `src/filter/` | absent | create; `jest.config.js` turns on its 90% line gate as soon as the folder exists |
| Tests | 21 suites, 233 tests, all pass (container Node 22; CI runs Node 24) | extend |
| Dependencies | `uuid` 11.1.1 (has `v5`), `zod` 4.6.7 already pinned | **no new dependency** |
| BitBrat reference | `origin/main` = `ee2c386`, the commit the types were copied from | no drift to record (technical-architecture §7.4) |
| Spec text | technical-architecture §4.5 and §4.6 still show snake_case source paths (`player_name`, `game_time_unix_ms`); decoding is camelCase since sprint 3 P-5 (sprint 3 FOLLOW-003) | update the doc text to camelCase (BL-012) |

## 3. Scope

**In** (bootstrap *In scope*): `src/filter/event-types.ts` (SDK `GameEventType` → `external.sc.*` type and `kind`, §4.1); `src/filter/whitelist.ts` (skip frames without events, keep only mapped and whitelisted events); `src/filter/context.ts` (normalized context, §4.5); `src/filter/envelope-mapper.ts` (§4.2 field by field, `identity.external.id` from `SC_LINK_PLAYER_ID`, deterministic UUID v5 `correlationId`, `rawPayload` = full frame minus `SC_LINK_RAW_DROP` paths); `src/filter/raw-drop.ts`; `src/filter/correlation-id.ts`; a Zod schema of the emitted envelope; a snapshot test of the §4.6 example; fixtures for every situation the bootstrap names; a frame processor with per-event error handling (§5.2) wired into `npm start` (P-1); counters; docs.

**Out**: sending anything (sprint 5: gateway relay, mode (a)/(b) frame building, pacing, buffer); derived events; a generated `message.text` (§9); the 60 s status-line timer and `dev:mock` (sprint 6); the BitBrat `externalEvent` patch (separate repo); sprint 3's deferred live game check (FOLLOW-001).

## 4. Design summary

| Module | Responsibility | Test seam |
|---|---|---|
| `src/filter/event-types.ts` | Frozen table of the six §4.1 rows: SDK enum name → `{ type, kind }`; built from `SC_EVENT_TYPES` and pinned to it by a test. `UNSPECIFIED`, unknown names and numeric values map to nothing | pure |
| `src/filter/whitelist.ts` | `selectEvents(frame, whitelist) → { selected: { event, eventIndex, mapping }[], dropped, unmapped }`. Returns at once when `frame.events?.events` is empty (hot path, 99.9% of frames). `eventIndex` is the event's index in the frame's list, so ids stay stable whatever the whitelist | pure |
| `src/filter/context.ts` | `buildContext(frame, contract?, kind) → NormalizedContext` per §4.5: a key is present only when its source is; `location.armistice` defaults to `false` when a location exists; enum names lose their type prefix (P-3); `frame.sequence` stays a string; `frame.gameTime` is ISO 8601 | pure |
| `src/filter/raw-drop.ts` | `dropPaths(frame, paths) → copy`: structured clone of the frame with each dot path removed; a path that doesn't exist is ignored; the input frame is never mutated (it is shared by every event in the frame) | pure |
| `src/filter/correlation-id.ts` | `correlationId(linkSessionId, sequence, eventIndex)`: UUID v5 of `"<linkSessionId>:<sequence>:<eventIndex>"` in a fixed sc-link namespace (P-4) | pure |
| `src/filter/envelope-mapper.ts` | `mapEvent(input, deps) → InternalEventV2`: §4.2 field by field. Inputs: event, eventIndex, frame, `FrameEvent` context (`linkSessionId`, `contract`), mapper config (`playerId`, `channel?`, `egressDestination`, `rawDrop`), `ingressAt`. Deps: `newTraceId()` (UUID v4). Throws a `MalformedFrameError` for frames it can't map (P-5) | pure given deps |
| `src/types/internal-event-v2.schema.ts` | Zod schema of the envelope sc-link emits (strict at the top level, so an extra field fails), checked against the TS type by a type test | pure |
| `src/filter/frame-processor.ts` | `processFrame(frameEvent, deps) → InternalEventV2[]`: select, then map each event inside its own try/catch; a failure logs one `error` with the sequence and event index and drops only that event (§5.2); updates `droppedByWhitelist` and a new `mapErrors` counter | injected logger, clock, counters |
| `src/app.ts` | On each `frame`: `processFrame`, then log each mapped event at `debug` (type and `correlationId`, never the payload at `info`); nothing is sent (P-1) | existing app tests |

Key mapping rules (from §4.2, recorded here so the backlog can point at them):

| Field | Rule |
|---|---|
| `type`, `payload.kind`, `externalEvent.kind` | §4.1 table |
| `correlationId` = `externalEvent.id` | UUID v5 (P-4); same inputs → same id |
| `traceId` | new UUID v4 per event |
| `ingress` | `{ ingressAt, source: 'sc-link', connector: 'api', channel? }`; `principal` never set |
| `identity.external` | `{ id: SC_LINK_PLAYER_ID, platform: 'star-citizen', displayName? }`; `displayName` = `actor.state.playerName` only when present; the in-game name is never the id |
| `egress` | `{ destination: SC_LINK_EGRESS_DESTINATION, connector: 'api', type: 'event' }` |
| `externalEvent` | `source: 'star-citizen.telemetry'`, `version: SDK_SCHEMA_VERSION`, `createdAt` = `header.gameTimeUnixMs` as ISO 8601, `metadata` = context, `rawPayload` = `{ event, frame: dropPaths(frame) }` |
| `payload` | same context object as `externalEvent.metadata` (includes `kind`) |
| `annotations`, `routing` | `[]`, `{ stage: 'initial', slip: [], history: [] }` |
| `message`, `candidates`, `qos`, `metadata`, `ingress.principal` | never set |

## 5. Work breakdown (order = backlog priority order)

| # | Backlog | Outcome | Main files |
|---|---|---|---|
| 1 | BL-001 | SDK event type map (§4.1), pinned to `SC_EVENT_TYPES` and the proto enum | `src/filter/event-types.ts` |
| 2 | BL-002 | Whitelist filter + invariant table test (§7.3) | `src/filter/whitelist.ts` |
| 3 | BL-003 | Deterministic correlation ids (P-4) | `src/filter/correlation-id.ts` |
| 4 | BL-004 | Raw drop list over camelCase paths | `src/filter/raw-drop.ts` |
| 5 | BL-005 | Normalized context builder (§4.5, P-3) | `src/filter/context.ts` |
| 6 | BL-006 | Zod schema of the emitted envelope | `src/types/internal-event-v2.schema.ts` |
| 7 | BL-007 | Fixtures for every bootstrap situation | `src/testing/fixtures/frames/*.json` |
| 8 | BL-008 | Envelope mapper (§4.2) with identity, ids, raw section and malformed-frame errors (P-5) | `src/filter/envelope-mapper.ts` |
| 9 | BL-009 | Snapshot of the §4.6 example and per-type mapping tests | `src/filter/envelope-mapper.test.ts`, `__snapshots__/` |
| 10 | BL-010 | Frame processor with per-event error handling and counters (§5.2) | `src/filter/frame-processor.ts`, `src/logging/status-line.ts` |
| 11 | BL-011 | Wire filter and mapper into `npm start`, nothing sent (P-1) | `src/app.ts`, `src/app.test.ts`, `src/index.component.test.ts` |
| 12 | BL-012 | `architecture.yaml`, technical-architecture §4.5/§4.6 camelCase, README | docs |
| 13 | BL-013 | Validation: coverage gate for `src/filter/` and sprint script | `scripts/validate.sh`, `planning/sprint-4-903354/validate_deliverable.sh` |
| 14 | BL-014 | Verification, retro, learnings, publication, sprint index | sprint artifacts |

Each item is one coherent commit (AGENTS.md 2.5.1), in that order. Items 1 to 6 have no dependency on each other beyond item 1; the mapper (8) needs 1, 3, 4, 5, 6 and 7.

## 6. Deliverables

| Kind | Deliverables |
|---|---|
| Code | `src/filter/{event-types,whitelist,correlation-id,raw-drop,context,envelope-mapper,frame-processor}.ts`, `src/types/internal-event-v2.schema.ts`, `src/app.ts` wiring, `mapErrors` counter |
| Test support | new fixture frames in `src/testing/fixtures/frames/` (round-tripped through the protos like the existing ones) |
| Tests | unit tests beside each module; Jest snapshot of the §4.6 example; app tests for the wiring |
| CI / validation | `scripts/validate.sh` asserts the `src/filter/` 90% gate is active; sprint `validate_deliverable.sh` |
| Docs | `architecture.yaml` (`event-filter`, `event-mapper` decisions P-1..P-5), technical-architecture §4.5/§4.6 field paths in camelCase, README (what a relayed event looks like), sprint artifacts |

## 7. Acceptance criteria (sprint level)

1. Every test in the bootstrap *Tests* row exists and passes (mapped per item in `backlog.yaml`), locally and in CI.
2. Whitelist invariant: across all six types × whitelisted/not, plus `GAME_EVENT_TYPE_UNSPECIFIED`, an unknown enum name and an unknown enum number, only mapped **and** whitelisted types produce an envelope.
3. `identity.external.id` is always `SC_LINK_PLAYER_ID`, even when `actor.state.playerName` is present; `displayName` is absent when there is no actor or no player name.
4. `correlationId` is a valid UUID, identical for identical `(linkSessionId, sequence, eventIndex)` and different when any of the three changes.
5. Every envelope produced from every event fixture validates against the Zod schema; the §4.6 example matches its committed snapshot.
6. A malformed frame or a mapper exception logs exactly one `error` (with sequence and event index, no secret) and yields no envelope for that event; other events in the same frame are still mapped; the process never throws out of the frame handler.
7. `src/filter/` has ≥ 90% line coverage and the overall 85% gate still holds.
8. `validate_deliverable.sh` passes end to end; `npm start` with no game still logs `waiting_for_game` and exits 0 on SIGTERM.

## 8. Testing strategy

Per technical-architecture §7. All new tests are unit tests (no sockets); the mapper is pure once `newTraceId` and `ingressAt` are injected, so snapshots are deterministic.

| Area | Tests (bootstrap *Tests* row) | Item |
|---|---|---|
| Type map | each of the six SDK names → §4.1 `type` and `kind`; the map's types equal `SC_EVENT_TYPES`; every non-`UNSPECIFIED` `GameEventType` value in the vendored proto is mapped; `UNSPECIFIED`, unknown name, unknown number → none | BL-001 |
| Whitelist | invariant table test (§7.3); frame without `events` returns at once; `eventIndex` keeps the frame position when earlier events are dropped; counts of dropped and unmapped | BL-002 |
| Ids | determinism; each of session, sequence, index changes the id; valid UUID v5 (`uuid.validate`, `uuid.version === 5`); uint64 sequences above 2^53 | BL-003 |
| Raw | full frame kept when no drop list; each drop path removed (nested, top-level, inside an array is out of scope and ignored); missing path ignored; input frame not mutated | BL-004 |
| Context | every §4.5 key from a full fixture; absent sub-frames give absent keys, never `undefined` values or throws (checked with `JSON.stringify` round trip and `toStrictEqual`); `armistice` defaults to `false`; enum prefixes stripped; int64 as strings; contract from the carried-over `KnownContract`, not only the current frame | BL-005 |
| Schema | accepts the §4.6 example; rejects a missing required field, a wrong `type`, an extra top-level field, `ingress.principal` | BL-006 |
| Fixtures | new fixtures round-trip through the protos (existing `fixtures.test.ts`) | BL-007 |
| Mapper | for each of the six types: `type`, `kind`, schema-valid; identity rules; egress; `createdAt`; raw section; channel present only when configured; malformed frame → `MalformedFrameError` | BL-008 |
| Snapshot | the §4.6 example (on-foot, dead, Stanton › Hurston › Lorville) with fixed trace id and clock | BL-009 |
| Errors | one `error` line per failing event, other events still mapped, counters updated, no secret in the log line | BL-010 |
| App | a frame with a whitelisted event logs one `debug` mapped line; a non-whitelisted one increments `droppedByWhitelist`; SIGTERM still exits 0 | BL-011 |

## 9. Deployment approach

`architecture.yaml` `runtime.deployment`: a local process on the player's machine, no cloud deployment. `npm start` still opens the telemetry stream and now maps whitelisted events, logging them at `debug` (P-1). No dry-run deploy step exists or is added.

## 10. Validation (`validate_deliverable.sh`)

Bootstrap: unit tests only, `validate_deliverable.sh` unchanged apart from the coverage gate. `scripts/validate.sh` keeps every sprint 2 and 3 step and adds a check that the coverage report includes `src/filter/` and its 90% threshold is enforced (fails if the folder's gate is missing). `planning/sprint-4-903354/validate_deliverable.sh` checks the sprint artifacts and backlog evidence, then calls `scripts/validate.sh`. It never shrinks.

## 11. Decisions for the human

| ID | Proposal | Why |
|---|---|---|
| P-1 | Wire the filter and mapper into `npm start` this sprint: each mapped event is logged at `debug` (type and `correlationId`) and counted; nothing is sent | Same reasoning as sprint 3 P-2: a run against the real game (FOLLOW-001) then also proves the mapper on live frames, and sprint 5 only adds the relay. If declined, the filter is exercised only by tests |
| P-2 | Add a `mapErrors` counter to the status-line counters (next to `droppedByWhitelist`) | §5.2 says a mapping failure drops the event; without a counter those drops are visible only in logs |
| P-3 | Strip enum prefixes using the enum's own type prefix from the vendored proto (`GameState` → `GAME_STATE_`, `ActorLocomotionState` → `ACTOR_LOCOMOTION_STATE_`, `ActorOperatorMode` → `ACTOR_OPERATOR_MODE_`), and pass through a value that doesn't carry its prefix (for example a number for an unknown value) unchanged | §4.5 asks for names without the prefix; a fixed per-enum prefix is exact, while a "drop the first N words" rule would break on a new enum. A future game patch's new enum value still comes out readable |
| P-4 | `correlationId` = UUID v5 of the string `"<linkSessionId>:<sequence>:<eventIndex>"` in a fixed namespace UUID committed in `correlation-id.ts` (generated once this sprint) | §4.2 fixes the inputs but not the encoding or the namespace; both must never change once events reach BitBrat, so they are written to `architecture.yaml` |
| P-5 | A frame is **malformed** when `header.sequence` or `header.gameTimeUnixMs` is missing or not a decimal string: the mapper throws `MalformedFrameError`, the processor logs one `error` and drops that event | Without a sequence there is no deterministic id (dedupe would break) and without game time there is no `createdAt`; the SDK says `header` is always sent, so this only guards against a broken frame |
| P-6 | As in sprints 2 and 3: the LLM opens one PR to `main` at completion handoff and assigns Chris; Chris merges | Approving this plan counts as assigning PR creation (AGENTS.md 2.8) |

## 12. Dependencies and risks

| Item | Note |
|---|---|
| Sprint 2 and 3 | Complete (normal) on `main` 870d40f; config, whitelist loader, protos, fixtures, telemetry client in place |
| Dependencies | None added; `uuid` (v5, v4, validate) and `zod` already pinned |
| BitBrat types | Still `ee2c386`; the Zod schema mirrors `src/types/internal-event-v2.ts`, so a later drift check updates both |
| Real frames | Fixtures are hand-written from the proto; real frames may omit fields the fixtures include. Mitigated by the "absent sub-frame gives absent key" tests and by P-1 (a live run logs any mapping error) |
| Shared frame object | Several events in one frame share it; `dropPaths` clones, and a test asserts the input is unchanged |
| Spec spelling | §4.5 names snake_case proto fields; code uses camelCase (sprint 3 P-5). BL-012 updates the doc so the spec and code agree |

## 13. Definition of Done

Project-wide DoD (AGENTS.md §3) plus: every backlog item `done` with evidence, sprint acceptance 1 to 8 met, `verification-report.md`, `retro.md`, `key-learnings.md`, `publication.yaml` written, sprint index regenerated, branch pushed. The human declares completion.
