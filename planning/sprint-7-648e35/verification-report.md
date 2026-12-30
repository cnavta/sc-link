# Verification Report — sprint-7-648e35 (Derived events)

## Summary

17 of 18 backlog items are `done`; BL-018 (optional manual game check, owner Chris, P-9) is `todo`. sc-link now
detects six derived events from the frame state (location changed, quantum started and ended, objective
completed, fuel low, missile incoming) and relays them through the same whitelist, ids and envelope path as the
native events. `npm run dev:mock` proves them end to end on every push.
`bash scripts/validate.sh` (container Node 22.24.0): exit 0, 724 tests, 11 snapshots, lines 98.57%, soak with
261 derived changes, dev:mock passed, broken run exit 1 (REQ-010).

## Completed items

| Item | Result | Evidence |
|---|---|---|
| BL-001 | native + derived type lists, twelve-type whitelist | whitelist tests pinned to architecture.yaml |
| BL-002 | `derivedCorrelationId`, native ids unchanged | 6 new tests, new snapshot, native snapshot unchanged |
| BL-003 | 15 frame series (+ `dev-mock-derived` in BL-013) | every frame round-trips through the protos |
| BL-004 | `DerivedState`, thresholds | reset, bounded size, baseline never fires |
| BL-005 | location changed, 2 s debounce | 4 series, from/to contents |
| BL-006 | quantum started / ended | 3 series, destination, eta, duration |
| BL-007 | objective completed | 3 series, title key, pending details, decrease |
| BL-008 | fuel low with hysteresis | 3 series, one per frame, optional quantum fuel |
| BL-009 | missile incoming with cooldown | 2 series, 10 999 / 11 000 ms boundary |
| BL-010 | `derive()` order and isolation | throwing detector isolated and re-baselined |
| BL-011 | `mapDerivedEvent`, shared `assembleEnvelope` | 6 derived snapshots, schema valid |
| BL-012 | wiring in `processFrame` and `npm start`, `derived` counter | 9 processor tests, app test |
| BL-013 | dev:mock derived segment | all checks pass; `--break=whitelist` fails 9 checks, exit 1 |
| BL-014 | never-relay table over twelve types; secrets; soak | 28 invariant tests; soak heap +0.27 MB, memory ≤ 6 slots / 548 B |
| BL-015 | six derived routing rules | routing-rules test, 12 upserts |
| BL-016 | architecture.yaml, technical-architecture §4.7, README | commit of REQ-009 |
| BL-017 | validation and `src/derive/` gate | `scripts/validate.sh` exit 0; CI on the pushed head (see publication.yaml) |

## Open items

| Item | State | Why |
|---|---|---|
| BL-018 | `todo`, owner Chris | Needs the game and the six new rules on BitBrat staging; optional (P-9). Chris may run it or defer it. |

## Deviations from the execution plan

| ID | Deviation | Accepted by |
|---|---|---|
| DEV-001 | BL-015 done right after BL-001 (the twelve-type whitelist breaks the routing-rules coverage test until the derived rules exist) | order only; recorded in backlog history (REQ-004) |
| DEV-002 | The session reset lives in `processFrame`, not `src/app.ts` (same behaviour, testable without the app) | within P-4 (REQ-007) |
| DEV-003 | A malformed frame without events is logged at `debug`, not `error`, when the detectors skip it, so it can't flood the log at 20 frames/s; still counted in `mapErrors` | within plan 4.2 (REQ-007) |
| DEV-004 | Soak checks derived memory as "≤ 6 slots and < 2 000 bytes at every frame" instead of equal slot counts at frames 200 and 1 200 (slot counts follow the current frame's sub-frames) | within BL-014 acceptance (REQ-008) |
| DEV-005 | `dev:mock` gained a connection: native (1), derived (2), gateway drop (3), in-menu (4) | within execution-plan 8.3 (REQ-008) |
| DEV-006 | `objective.completed` also carries the contract title (`change.contract`) | additive to P-6 (REQ-006) |

## Backlog reconciliation

Every `done` item has evidence in `backlog.yaml`. No item is `blocked`, `deferred` or `cancelled`. BL-018 is
open and owned by the human.
