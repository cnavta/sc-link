# Verification Report — sprint-4-903354 (Filter and envelope mapper)

**Result**: BL-001 to BL-014 are `done` with evidence. CI passed on the handoff head 90d67c3 ([push run](https://github.com/cnavta/sc-link/actions/runs/52654605200), [PR run](https://github.com/cnavta/sc-link/actions/runs/52654632816)); PR [#6](https://github.com/cnavta/sc-link/pull/6) is open for Chris. All eight sprint acceptance criteria (execution-plan section 7) are met. No deviation from the approved plan; one small refactor (SDK_SCHEMA_VERSION moved to `src/telemetry/sdk-version.ts`, re-exported by `src/app.ts`, so the mapper doesn't import the app).

## 1. Sprint acceptance

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | Every bootstrap *Tests* row test exists and passes, locally and in CI | met | section 3; 391/391 Jest tests (233 before the sprint); CI success on 90d67c3 (Node 24) |
| 2 | Only mapped **and** whitelisted types produce an envelope | met | `whitelist.test.ts`: 6 types × whitelisted/not, plus UNSPECIFIED, unknown name, unknown number, missing type |
| 3 | `identity.external.id` always `SC_LINK_PLAYER_ID`; `displayName` absent without actor or name | met | `envelope-mapper.test.ts` identity block (3 tests) |
| 4 | `correlationId` valid UUID, deterministic, changes with any input | met | `correlation-id.test.ts` (9, incl. a snapshot pinning the encoding); mapper ids block |
| 5 | Every event fixture's envelope validates against the Zod schema; 4.6 snapshot matches | met | `envelope-mapper.test.ts` (6 types + 5 situation fixtures); `envelope-snapshot.test.ts` + committed snapshot |
| 6 | A malformed frame or mapper exception logs one error, drops only that event, never throws | met | `frame-processor.test.ts` (malformed frame, one failing event among two, non-list events, secrets scrubbed); `app.test.ts` (stream keeps streaming) |
| 7 | `src/filter/` ≥ 90% lines; overall 85% holds | met | `src/filter/` 100% lines (all 7 files); overall 98.55% lines; gate checked by validate.sh |
| 8 | `validate_deliverable.sh` passes; `npm start` with no game logs `waiting_for_game`, exits 0 on SIGTERM | met | section 4 |

## 2. Backlog reconciliation

| Item | Status | Acceptance verified by |
|---|---|---|
| BL-001 Type map | done | `event-types.test.ts` 15 (pinned to `SC_EVENT_TYPES` and the proto `GameEvent.GameEventType`) |
| BL-002 Whitelist filter | done | `whitelist.test.ts` 21 |
| BL-003 Correlation ids (P-4) | done | `correlation-id.test.ts` 9; `architecture.yaml` `event-mapper.correlation_id` |
| BL-004 Raw drop list | done | `raw-drop.test.ts` 10 |
| BL-005 Context (P-3) | done | `context.test.ts` 32 |
| BL-006 Envelope schema | done | `internal-event-v2.schema.test.ts` 17 |
| BL-007 Fixtures | done | 6 new fixtures (19 total); `fixtures.test.ts` 24 |
| BL-008 Envelope mapper (P-5) | done | `envelope-mapper.test.ts` 31 |
| BL-009 Snapshot and per-type table | done | `envelope-snapshot.test.ts` 3 + snapshot |
| BL-010 Frame processor (P-2) | done | `frame-processor.test.ts` 9; `status-line.test.ts` |
| BL-011 `npm start` wiring (P-1) | done | `app.test.ts` 15 (5 new); `index.component.test.ts` |
| BL-012 Docs | done | `architecture.yaml` parses; technical-architecture 4.2/4.5 camelCase; README |
| BL-013 Validation | done | validate.sh pass locally; CI success on 90d67c3 |
| BL-014 Handoff | done | this report, retro, key-learnings, publication.yaml, sprint index |

No item is `blocked`, `deferred` or `cancelled`.

## 3. Bootstrap *Tests* row → tests

| Bootstrap test | Where |
|---|---|
| Whitelist invariant table test (§7.3) | `whitelist.test.ts` |
| Each of the six types: `type` and `kind` per §4.1 | `event-types.test.ts`, `envelope-mapper.test.ts` (through `selectEvents` + `mapEvent`) |
| Identity: id always `SC_LINK_PLAYER_ID`; `displayName` absent without actor | `envelope-mapper.test.ts` identity |
| Ids: determinism, uniqueness, valid UUID | `correlation-id.test.ts`, `envelope-mapper.test.ts` ids |
| Context: every §4.5 key; absent sub-frames → absent keys; `armistice` default; enum prefixes; int64 strings | `context.test.ts` |
| Raw: full frame; drop paths removed; missing path ignored | `raw-drop.test.ts`, `envelope-mapper.test.ts` raw section |
| Output validates against the Zod schema | `envelope-mapper.test.ts`, `frame-processor.test.ts`, `app.test.ts` |
| Snapshot of the §4.6 example | `envelope-snapshot.test.ts` |
| Malformed frame logs one error, yields no event | `envelope-mapper.test.ts` (P-5 cases), `frame-processor.test.ts` |

## 4. Validation run

`bash scripts/validate.sh` on the worktree (container Node v22.24.0; CI runs Node 24 from `.nvmrc`), exit 0:
install; build; typecheck; lint; coverage gate check (global 85%, `src/filter/` 90%); 30 suites / 391 tests with coverage (lines 98.55%); component run with `--detectOpenHandles` (28 tests, clean); soak (1 200 frames, 0 out of order, heap +0.26 MB); runtime check (started, `waiting_for_game`, SIGTERM exit 0, no secret); config check (exit 1 naming all four variables); secret scan.

## 5. Deviations and notes

- No deviation from the approved plan.
- Refactor: `SDK_SCHEMA_VERSION` now lives in `src/telemetry/sdk-version.ts` (re-exported from `src/app.ts`), so production code has no app → filter → app cycle.
- New test helper `src/testing/proto-enums.ts` reads enum values from the vendored protos, including enums nested in a message (proto-loader exposes those only through the message), so code tables are pinned to the schema.
- Sprint 3's deferred live game check (FOLLOW-001) stays open; with P-1, such a run now also exercises the mapper (`LOG_LEVEL=debug` shows `telemetry event mapped`).

## 6. Completion

Chris declared "Sprint complete" at 2026-12-30T01:36:19Z (REQ-006); manifest `complete`, `completionMode: normal`. PR #6 was open and green at that time; merging it is Chris's.
