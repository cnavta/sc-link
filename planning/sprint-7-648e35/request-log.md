# Request Log — sprint-7-648e35

## REQ-001 — 2026-12-30T22:40:42Z — Sprint start

- **Human intent (Chris):** "Start a new sprint. In this sprint we are going to execute 'Sprint 7' as defined in
  the implementation-plan.md After initializing the new sprint, please create an Execution Plan and Trackable
  Prioritized YAML Backlog based off of the plan, the technical-architecture.md and current state of code that
  breaks it down into accomplishable, verifiable tasks."
- **LLM interpretation:** Explicit sprint start (Rule S1). implementation-plan.md had no Sprint 7 section (it
  covers sprints 2 to 6, the BitBrat package in §7 and unplanned "After v1" candidates in §8). Before creating
  anything, the LLM asked which scope Sprint 7 should have (decision card, three options).
- **Human decision (2026-12-30T22:41:49Z):** "Derived events from state" (location, quantum travel, contract
  objectives, low fuel, missile warning; the first §8 candidate and technical-architecture §9 row).
- **Baseline checks:**
  - `origin/main` exists at afae989 (merge of PR #8, sprint-6-53fdd0 including its completion commits). Main
    worktree switched to `main`.
  - Manifests of sprint-1-c8ce67 to sprint-6-53fdd0 are all `complete` (Rule S3 satisfied).
  - BitBrat `origin/main` = ee2c386, unchanged since sprint 1 (technical-architecture §7.4 drift check: none).
- **Operations:**
  - `git worktree add .worktrees/sprint-7-648e35 claude/project-thread-s5g577` (branch at afae989).
  - Created `planning/sprint-7-648e35/sprint-manifest.yaml` (status `planning`) and this log.
  - Added the Sprint 7 bootstrap to `planning/sprint-1-c8ce67/implementation-plan.md` (§9, overview row, §8
    pointer) so the sprint has the same kind of input as sprints 2 to 6.
- **Verification:** `pwd` = `.worktrees/sprint-7-648e35`; `git branch --show-current` =
  `claude/project-thread-s5g577`; `git status --short --branch` clean before artifacts were added.
- **Deviations recorded:** branch name (session push restriction); missing `documentation/reference/` templates.

## REQ-002 — 2026-12-30T22:50:00Z — Execution plan and backlog

- **Discovery, current state of code (main afae989):**
  - Pipeline: `src/app.ts` runs telemetry client → `FrameContext` (sequence/resend, contract details by
    revision) → `processFrame` (`src/filter/frame-processor.ts`: `selectEvents` whitelist, `mapEvent` per event in
    its own try/catch) → `relay.enqueue`. Resent frames never reach `processFrame` (the client emits `resend`).
  - Type names: `SC_EVENT_TYPES` (`src/types/sc-event-types.ts`, six native types) is the only list the whitelist
    loader accepts; `MAPPED_TYPES` is pinned to it and to `architecture.yaml` `v1_whitelist`.
  - Ids: `correlationId(linkSessionId, sequence, eventIndex)`, UUID v5, namespace and name format frozen.
  - Context: `buildContext(frame, contract, kind)` gives location, vehicle, contract and frame keys (§4.5).
  - Proto fields the rules need exist in sc-5.0.5: `actor.state.location.hierarchy[].id`,
    `vehicle.state.quantumTravel.{state,destination,etaSeconds}`, `trackedContract.details.{contractId,
    objectivesCompleted,objectivesTotal,currentObjective}`, `vehicle.state.flight.instruments.{hydrogenFuel,
    quantumFuel}`, `vehicle.state.annunciators.misl`.
  - Absent: any derived-event code, types, fixtures or rules.
  - `npm ci && npm run build && npx jest --ci` on the worktree: 43 suites, 570 tests, 4 snapshots, all pass
    (container Node 22.24.0; CI Node 24).
- **Artifacts written:** `execution-plan.md` (decisions P-1 to P-9 for the human), `backlog.yaml` (BL-001 to
  BL-018, all `todo`, approval `pending`).
- **State:** stopped at the approval gate (AGENTS.md 2.4). No code written.

## REQ-003 — 2026-12-30T23:15:06Z — Plan approved

- **Human intent (Chris):** "Approved, begin implementation and be sure to keep backlog items up to date as they
  change"
- **LLM interpretation:** Approval of execution-plan.md and backlog.yaml including P-1 to P-9 (AGENTS.md 2.4).
  Every item set to `approval: approved`; manifest and backlog status `in-progress`. Work proceeds in backlog
  order with WIP 1, and each item's status, evidence and history are updated as it changes.

## REQ-004 — 2026-12-30T23:30:00Z — BL-001, BL-015, BL-002

- **Work:** derived type names and the twelve-type whitelist (BL-001); the six derived routing rules (BL-015,
  pulled forward: the routing-rules test requires rules to cover the default whitelist, so BL-001 alone would
  leave a failing test; order deviation recorded in the backlog history); `derivedCorrelationId` (BL-002).
- **Validation:** `npm run build && npx jest --ci`: 43 suites, 584 tests, 5 snapshots pass; `eslint .` clean.
  Native correlation-id snapshot unchanged (one snapshot added).

## REQ-005 — 2026-12-30T23:45:00Z — BL-003 frame series

- **Work:** 15 frame series as `base` + cumulative `steps` (`set`/`unset` dot paths) with expected kinds per step;
  `loadSeries` expands them into frames with increasing sequence and game time.
- **Finding:** the first round trip failed on 5 series: proto `float` fields lose precision (0.14 decodes as
  0.14000000596…), a zero scalar (`speed: 0`) and an empty repeated field are dropped by `defaults: false`.
  Fixtures now use float32-exact ratios and `unset` for an empty hierarchy.
- **Validation:** `npx jest src/testing/fixtures.test.ts`: 56 tests pass; typecheck and lint clean.

## REQ-006 — 2026-12-31T00:05:00Z — BL-004 to BL-010 derived state and detectors

- **Work:** `src/derive/` (thresholds, DerivedState, frame readers, location, quantum, objective, fuel, missile
  detectors as pure functions, `derive()` running them in table order with per-rule try/catch); QuantumTravelState
  and AnnunciatorState added to `ENUM_PREFIXES` (pinned to the vendored enums by the existing context test);
  `src/testing/derive-series.ts` runs a series through FrameContext + derive like npm start.
- **Interpretations within the approved plan:** an empty hierarchy or a level without an id is unknown (P-7);
  absent hydrogen is 0.0 (proto3 float), absent quantum fuel means no quantum tank; a fuel crossing that loses the
  one-per-frame slot stays armed and fires on the next frame; a mid-travel baseline still reports `quantum.ended`
  (without `durationMs`); `objective.completed` also carries the contract title.
- **Validation:** `npx jest src/derive src/filter/context.test.ts`: 83 tests pass, `src/derive/` lines 98.87%;
  typecheck and lint clean.

## REQ-007 — 2026-12-31T00:25:00Z — BL-011, BL-012 derived envelope and wiring

- **Work:** `assembleEnvelope` extracted from `mapEvent` and shared with the new `mapDerivedEvent`, so identity,
  egress, ingress and routing are the same code for both (native snapshot unchanged). `processFrame` runs the
  detectors after native mapping when given a `DerivedState`, resets it on a new `linkSessionId`, whitelists,
  maps and counts (`derived`, `droppedByWhitelist`, `mapErrors`). `npm start` passes one `DerivedState`.
  Status line gets `derived=N` after `events=N`.
- **Interpretation:** the execution plan put the session reset in `src/app.ts`; it lives in `processFrame`
  instead (same behaviour, testable without the app). A malformed frame with no events is counted once in
  `mapErrors` and logged at `debug`, not `error`, so a stream of them can't flood the log at 20 frames/s.
- **Validation:** `npm run build && npx jest --ci`: all suites pass; eslint clean.
