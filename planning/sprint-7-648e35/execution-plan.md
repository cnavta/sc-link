# Execution Plan — sprint-7-648e35: Derived events

Status: **approved** by Chris 2026-12-30T23:15:06Z (REQ-003), including P-1 to P-9 · Requests: REQ-001, REQ-002 · Backlog: [backlog.yaml](./backlog.yaml)

**What**: sc-link stops being limited to the six native SDK events. It keeps a small per-connection memory of the frame state and turns real changes into their own events: location changed, quantum travel started and ended, contract objective completed, fuel low, incoming missile. Each derived event is a normal whitelisted `external.sc.*` InternalEventV2 with the same context, id rules and relay path as the native ones, so BitBrat routes it by rule like any other.

**Built from**: [implementation-plan.md §9](../sprint-1-c8ce67/implementation-plan.md) (Sprint 7 bootstrap, added in REQ-001), [technical-architecture.md](../sprint-1-c8ce67/technical-architecture.md) §3, §4.1 to §4.6, §5.2, §7, §9, §10, `architecture.yaml` (`components.event-filter`, `event-mapper`, `invariants`, `validation`), `proto/sc/game/telemetry/v1/types.proto` (sc-5.0.5) and the code on `main` afae989. Where they differ from this plan, they win; `architecture.yaml` wins over all.

---

## 1. Objective

Relay the state changes a streamer or a bot actually cares about, without noise: each change fires once, never on connect, never because a sub-frame briefly disappeared, and only when its type is on the whitelist. Proven by detector unit tests over frame series and by `dev:mock` on every push.

## 2. Current state (REQ-002 discovery)

| Area | State on `main` (afae989) | Sprint 7 action |
|---|---|---|
| Type names | `SC_EVENT_TYPES` (`src/types/sc-event-types.ts`): six native types; the whitelist loader rejects anything else; a test pins them to `architecture.yaml` `v1_whitelist` | add a derived list beside it; the loader accepts both (BL-001) |
| Filter | `selectEvents` + `EVENT_TYPE_MAP` (`src/filter/`): native `GameEvent.type` → type and kind | unchanged; derived events are whitelisted in the new derive step (BL-012) |
| Ids | `correlationId(session, sequence, eventIndex)`, UUID v5, frozen namespace and name format | add a separate derived name format; native ids stay byte-identical (BL-002) |
| Frame context | `FrameContext` in the telemetry client: last sequence (resends never reach `processFrame`) and last contract details by revision | derived state lives beside it, per `linkSessionId` (BL-004) |
| Mapper | `mapEvent` (pure), `buildContext` (§4.5), `dropPaths` (raw drop) | a sibling `mapDerivedEvent` reusing `buildContext` and `dropPaths` (BL-011) |
| Frame processor | `processFrame` whitelists and maps native events, each in its own try/catch, never throws | runs the detectors after the native events (BL-012) |
| Status line | counters `frames`, `eventsSeen`, `relayed`, `droppedByWhitelist`, `mapErrors`, `droppedAsResend`, `droppedByBuffer`, `gatewayErrors` | add `derived` (events produced by detectors) (BL-012) |
| Fixtures | single frames in `src/testing/fixtures/frames/*.json`, each encoded and decoded through the vendored protos by a test | add frame series per rule, same round-trip test (BL-003) |
| End to end | `npm run dev:mock` (scenario over six native types, broken run with `--break=whitelist`), in `scripts/validate.sh` and CI | add a derived segment (BL-013) |
| Routing rules | six examples in `config/bitbrat/routing-rules/`, a test checks each matches only its type and that they cover the default whitelist | add one per derived type (BL-015) |
| Tests | 43 suites, 570 tests, 4 snapshots, all pass (container Node 22.24.0; CI Node 24) | extend |
| Dependencies | all pinned since sprint 2 | **no new dependency** |
| BitBrat | `origin/main` = `ee2c386` (no drift, §7.4); `externalEvent` patch on branch `feature/sprint-385-934upo-…`, deployed on staging | no BitBrat code change; new rules are a setup step (BL-018) |

## 3. Scope

**In** (bootstrap *In scope*): derived type names and their place in the whitelist; derived ids; per-connection derived state with a baseline; five detectors (location, quantum travel, contract objective, fuel, missile) with game-time debouncing; envelope mapping for derived events; wiring after the native events of the same frame and a `derived` counter; frame-series fixtures; `dev:mock` derived segment; example routing rules; `architecture.yaml`, technical-architecture (new §4.7) and README updates; validation with a coverage gate for `src/derive/`; an optional manual game check.

**Out**: situation snapshots or periodic state, generated `message.text`, game actions, packaging (technical-architecture §9); configurable thresholds through env vars (P-5); any BitBrat code change; a real release or tag.

## 4. Design summary

### 4.1 Derived types (P-1)

| Rule | BitBrat `type` | `kind` | Fires when | Source paths (decoded camelCase) |
|---|---|---|---|---|
| Location | `external.sc.location.changed.v1` | `location_changed` | The location id list differs from the last emitted one and has stayed the same for 2 s of game time | `actor.state.location.hierarchy[].id` (plus `displayName` for the payload) |
| Quantum start | `external.sc.quantum.started.v1` | `quantum_started` | `quantumTravel.state` goes from anything else to `TRAVELING` | `vehicle.state.quantumTravel.{state,destination,etaSeconds,remainingDistanceM}` |
| Quantum end | `external.sc.quantum.ended.v1` | `quantum_ended` | `quantumTravel.state` goes from `TRAVELING` to anything else while the vehicle sub-frame is present | same; payload adds the last known destination and travel time in game ms |
| Objective | `external.sc.objective.completed.v1` | `objective_completed` | Same contract (`contractId`, or `title` when the id is empty), `objectivesCompleted` greater than the last known value | `actor.state.trackedContract.details` (carried by `FrameContext`) |
| Fuel | `external.sc.fuel.low.v1` | `fuel_low` | Hydrogen or quantum fuel ratio drops below 0.15; re-armed only once it is back at or above 0.25; `payload.fuel.kind` = `hydrogen` or `quantum` | `vehicle.state.flight.instruments.{hydrogenFuel,quantumFuel}` |
| Missile | `external.sc.missile.incoming.v1` | `missile_incoming` | Annunciator `misl` goes from not active (`NOMINAL`, `OFF`, `UNSPECIFIED`, absent) to active (`MINOR_*` or `MAJOR_*`), at most once per 10 s of game time | `vehicle.state.annunciators.misl` |

Names follow A2 (`external.sc.<subject>.<verb>.v1`).

### 4.2 Shared rules

| Topic | Rule |
|---|---|
| Whitelist (P-2) | One file and one `events:` list. The loader accepts native and derived names; anything else is still a startup error. `config/whitelist.yaml` lists all twelve types. A derived type not on the list is dropped and counted in `droppedByWhitelist`, like a native one. |
| Ids (P-3) | `correlationId` = UUID v5 of `"<linkSessionId>:<sequence>:derived:<kind>"` in the existing namespace. At most one event per kind per frame (fuel picks the first crossing of the frame: hydrogen before quantum). A resent frame never reaches the detectors, so no duplicates; the native name format `"<session>:<sequence>:<index>"` is untouched and its snapshot stays as is. |
| Baseline (P-4) | Derived state is per `linkSessionId` and reset on each connect. The first frame of a connection (and the first frame where a rule's sub-frame appears) only records state; it never fires. A change that happens during a reconnect is missed, by design. |
| Time | All debouncing and cooldowns use `header.gameTimeUnixMs`, never timers, so the detectors stay pure and deterministic in tests. A frame without a valid game time or sequence is skipped by the detectors (same as `MalformedFrameError` for native events) and counted in `mapErrors`. |
| Absent sub-frames (P-7) | A missing `vehicle`, `location` or `trackedContract` is "unknown", never a change: the rule's state for that sub-frame is cleared and the next time it appears is a new baseline. So leaving the pilot seat mid-travel fires no `quantum.ended`, and an empty location hierarchy fires no `location.changed`. |
| Thresholds (P-5) | Code constants in `src/derive/thresholds.ts` (location 2 000 ms stable, fuel low < 0.15 / re-arm ≥ 0.25, missile cooldown 10 000 ms), documented in architecture.yaml. No new env var this sprint. |
| Order | In a frame, native events come first (by event index), then derived events in the table order of §4.1. |
| Safety | Each detector runs in its own try/catch inside `processFrame`; a detector bug logs one `error` and drops only that rule's output for that frame. Detectors never throw out of `processFrame`. |

### 4.3 Envelope (P-6)

Same as §4.2 of technical-architecture, with these differences:

| Field | Derived value |
|---|---|
| `type`, `payload.kind`, `externalEvent.kind` | per §4.1 |
| `payload` / `externalEvent.metadata` | `buildContext(frame, contract, kind)` plus a `change` block: `location.changed` `{ from: {path, ids}, to: {path, ids} }`; `quantum.*` `{ state, destination?, etaSeconds?, remainingDistanceM?, durationMs? }`; `objective.completed` `{ completed, total, objective? }` (the last known current objective before the increase); `fuel.low` `{ kind, ratio, threshold }`; `missile.incoming` `{ state }` |
| `externalEvent.rawPayload` | `{ derived: { rule: <kind>, change: <same block> }, frame: <frame minus SC_LINK_RAW_DROP> }`; there is no `event` key because no `GameEvent` exists |
| `createdAt` | `header.gameTimeUnixMs` of the frame that confirmed the change (for location, the frame where the 2 s elapsed) |

Everything else (identity, egress, ingress, routing, schema check) is identical; `src/types/internal-event-v2.schema.ts` must accept it unchanged.

### 4.4 Modules

| Module | Change | Test seam |
|---|---|---|
| `src/types/sc-event-types.ts` | `NATIVE_EVENT_TYPES` (the current six), `DERIVED_EVENT_TYPES` (six above), `SC_EVENT_TYPES` = both; `isScEventType` unchanged in signature | pin test against architecture.yaml |
| `src/filter/correlation-id.ts` | add `derivedCorrelationId(session, sequence, kind)`; `correlationId` untouched | unit + existing snapshot |
| `src/derive/` (new) | `thresholds.ts`, `derived-state.ts` (per-session state, `reset`, constant `size`), one pure detector per rule (`location.ts`, `quantum.ts`, `objective.ts`, `fuel.ts`, `missile.ts`) returning `DerivedChange[]`, `derive.ts` running them in order | frame-series unit tests |
| `src/filter/derived-mapper.ts` | `mapDerivedEvent(change, frame, session, contract, ingressAt, deps)` → InternalEventV2 | unit + new snapshot |
| `src/filter/frame-processor.ts` | after native mapping: run `derive`, whitelist, map; counters `derived`, `droppedByWhitelist`, `mapErrors` | unit |
| `src/app.ts` | create the derived state, reset it when `linkSessionId` changes; nothing else | existing `AppDeps` seams |
| `src/logging/status-line.ts` | `derived` counter in the line | unit |

## 5. Work breakdown (order = backlog priority order)

| # | Backlog | Outcome | Main files |
|---|---|---|---|
| 1 | BL-001 | Derived type names; whitelist accepts native + derived; default whitelist lists all twelve | `src/types/sc-event-types.ts`, `src/config/whitelist.ts`, `config/whitelist.yaml` |
| 2 | BL-002 | Derived correlation ids; native ids unchanged | `src/filter/correlation-id.ts` |
| 3 | BL-003 | Frame-series fixtures for every rule, round-tripped through the protos | `src/testing/fixtures/series/`, `src/testing/fixtures.ts` |
| 4 | BL-004 | Per-session derived state, baseline and reset | `src/derive/derived-state.ts`, `thresholds.ts` |
| 5 | BL-005 | Location changed detector with 2 s debounce | `src/derive/location.ts` |
| 6 | BL-006 | Quantum started and ended detectors | `src/derive/quantum.ts` |
| 7 | BL-007 | Contract objective completed detector | `src/derive/objective.ts` |
| 8 | BL-008 | Fuel low detector with hysteresis | `src/derive/fuel.ts` |
| 9 | BL-009 | Incoming missile detector with cooldown | `src/derive/missile.ts` |
| 10 | BL-010 | `derive()` runs the detectors in order, isolated from each other | `src/derive/derive.ts` |
| 11 | BL-011 | Derived envelope mapping and its snapshot | `src/filter/derived-mapper.ts` |
| 12 | BL-012 | Wiring into `processFrame` and `npm start`; `derived` counter | `src/filter/frame-processor.ts`, `src/app.ts`, `src/logging/status-line.ts` |
| 13 | BL-013 | `dev:mock` derived segment | `src/testing/dev-mock.ts` |
| 14 | BL-014 | Invariant tests over all twelve types; secrets; soak covers derived state | tests, `src/testing/soak-telemetry.ts` |
| 15 | BL-015 | Example routing rules for the six derived types | `config/bitbrat/routing-rules/` |
| 16 | BL-016 | architecture.yaml, technical-architecture §4.7, README | docs |
| 17 | BL-017 | `validate_deliverable.sh`, `src/derive/` coverage gate, CI green | `planning/sprint-7-648e35/`, `jest.config.js` |
| 18 | BL-018 | Optional manual check with the game against BitBrat staging (Chris) | README checklist, verification report |

## 6. Deliverables

| Kind | Deliverable |
|---|---|
| Code | `src/derive/` (state, five detectors, `derive`), `src/filter/derived-mapper.ts`, changes to type names, whitelist, ids, frame processor, app, status line |
| Tests | detector frame-series tests, derived mapper snapshot, updated invariant tables, frame processor and app tests, `dev:mock` derived segment, soak with derived state |
| Fixtures | `src/testing/fixtures/series/*.json` (hand-written proto-JSON frame lists, no game captures) |
| Config | `config/whitelist.yaml` with twelve types; six new `config/bitbrat/routing-rules/*.json` |
| CI / validation | `planning/sprint-7-648e35/validate_deliverable.sh` calling `scripts/validate.sh`; coverage gate for `src/derive/` |
| Docs | `architecture.yaml` (`derived_whitelist`, new `event-deriver` component, thresholds), technical-architecture §4.7 and §9 row update, README (derived events table, whitelist, checklist rows) |

## 7. Acceptance criteria (sprint level)

1. Each of the six derived types fires exactly once per real change in its frame-series test and never on a baseline frame, a resent frame or an absent sub-frame.
2. Native envelopes and ids are byte-identical to sprint 6 (existing snapshots unchanged).
3. With a derived type removed from the whitelist, it never reaches the mock gateway; the invariant table covers all twelve types × whitelisted/not.
4. `dev:mock` receives every whitelisted derived type once, after the native events of the same frame, with the §4.3 shape, and the broken run still exits 1.
5. Neither secret appears in any log line or error from the derive path.
6. `validate_deliverable.sh` and CI pass, including a 90% lines gate for `src/derive/`.
7. `architecture.yaml`, technical-architecture and the README describe the derived events as built.

## 8. Testing strategy

### 8.1 Frame series

A series is an ordered list of proto-JSON frames with increasing `sequence` and `gameTimeUnixMs`. Each rule has a happy path and its noise cases:

| Rule | Series |
|---|---|
| Location | baseline only; A → B held 2 s (fires once); A → B → A flapping within 2 s (no event); empty hierarchy in between (no event); actor sub-frame missing (no event, new baseline) |
| Quantum | idle → aligning → traveling (started) → cooldown (ended, with duration); traveling at baseline (no started); vehicle frame gone mid-travel (no ended) |
| Objective | 0/3 → 1/3 (fires, with the previous objective text); revision with details missing (carried, no event); contract switch (new baseline); same count on a new revision (no event) |
| Fuel | 0.30 → 0.14 (fires hydrogen); hovering 0.14 ↔ 0.16 (once); back to 0.26 then 0.12 (fires again); quantum fuel absent (no quantum rule); already low at baseline (no event) |
| Missile | NOMINAL → MAJOR_FLASHING (fires); stays active (no repeat); off and on within 10 s (no repeat); after 10 s (fires again) |

### 8.2 Per item

| Item | Tests |
|---|---|
| BL-001 | type lists pinned to architecture.yaml; loader accepts each derived name, still rejects typos |
| BL-002 | same input → same id; kind, sequence or session changes the id; derived ids never equal a native id for the same frame; native snapshot unchanged |
| BL-003 | every series frame encodes and decodes through the vendored protos |
| BL-004 to BL-010 | the series above; `derive` isolation (a throwing detector does not stop the others); state `size` constant over 10 000 frames |
| BL-011 | snapshot per derived type; schema check passes; `rawPayload.derived` present, `rawPayload.event` absent; raw drop applies |
| BL-012 | `processFrame` order and counters; `startApp` resets derived state on a new `linkSessionId` |
| BL-013 | `dev:mock` derived segment (§8.3) |
| BL-014 | invariant tables, secret scan on the derive path, soak memory |

### 8.3 `dev:mock` derived segment

After the native segment and before the gateway drop: the mock telemetry server streams a scripted series that moves location, starts and ends a quantum jump, completes one objective, drops hydrogen below 15% and raises a missile warning, plus one derived type left off the scenario whitelist (`fuel.low`, so the scenario also proves a derived type can be disabled). Assert: each whitelisted derived type arrives exactly once, in the §4.1 order within its frame, with `rawPayload.derived` and the `change` block; `fuel.low` never arrives; the status line's `derived` counter matches.

## 9. Deployment approach

None: sc-link runs locally with `npm start` (architecture.yaml `runtime.deployment`). BitBrat needs one routing rule per new type, or those events go to `internal.router.dlq.v1`; the example rules and `scripts/routing-rules-sql.js` cover that.

## 10. Validation (`validate_deliverable.sh`)

Checks the sprint artifacts and YAML, then runs `scripts/validate.sh` (install, build, typecheck, lint, tests with coverage gates including the new `src/derive/` gate, open-handle run, soak, runtime checks, `dev:mock` with the derived segment and its broken run, secret scan). It extends sprint 6's script and drops nothing.

## 11. Decisions for the human

| ID | Decision | Recommendation |
|---|---|---|
| P-1 | Derived type names (§4.1): `location.changed`, `quantum.started`, `quantum.ended`, `objective.completed`, `fuel.low`, `missile.incoming` | As listed |
| P-2 | Whitelist: one file and list for native and derived, all twelve on in the default file; or a separate `derived:` list, off by default | One list, all on |
| P-3 | Derived id name `"<session>:<sequence>:derived:<kind>"`, at most one event per kind per frame; native format untouched | As listed |
| P-4 | Baseline on each connect and on each sub-frame reappearance; changes during a reconnect are missed | As listed |
| P-5 | Thresholds as code constants (2 s location, fuel < 15% / re-arm 25%, missile cooldown 10 s), no new env vars this sprint | As listed |
| P-6 | Derived envelope: `change` block in `payload` and `metadata`; `rawPayload = { derived, frame }` | As listed |
| P-7 | A missing sub-frame is unknown, never a change (no `quantum.ended` when leaving the seat mid-travel) | As listed |
| P-8 | LLM opens the handoff PR at sprint end; no release or tag | As listed |
| P-9 | BL-018 manual game check is optional and owned by Chris, against BitBrat staging with the six new rules added | Optional |

## 12. Dependencies and risks

| Risk | Impact | Mitigation |
|---|---|---|
| Location hierarchy changes often at fine granularity in flight | Noisy `location.changed` | 2 s stable debounce; compare ids, not display names; threshold revisable after the manual check |
| Fuel ratio hovers at the threshold | Repeated `fuel.low` | Hysteresis (re-arm at 25%) |
| Annunciator states differ by ship | Missed or extra missile events | Any `MINOR_*`/`MAJOR_*` counts as active; 10 s cooldown |
| `objectivesCompleted` can drop when objectives become invisible | False negatives | Only an increase on the same contract fires; a decrease just updates the baseline |
| Hand-written fixtures diverge from live game behaviour | Detectors tuned to guesses | BL-018 manual check; series round-trip through the vendored protos |
| Hot path cost (20 frames/s) | CPU | Detectors read a handful of fields and allocate only on a change; soak checks memory stays flat |
| BitBrat has no rules for the new types | Events land in the DLQ | Example rules (BL-015); BL-018 adds them on staging |

## 13. Definition of Done

Project-wide DoD (AGENTS.md §3), plus: every backlog item `done` with evidence, or `deferred` with Chris's direction (BL-018 may be deferred, P-9); acceptance criteria §7 met; `validate_deliverable.sh` and CI green; branch pushed and the handoff PR opened (P-8).
