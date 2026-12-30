# Verification Report — sprint-6-53fdd0 (End to end and POC run)

## Summary

All 16 backlog items are `done` (BL-016 completes with this report). `npm start` now runs the whole pipeline
(telemetry → frame context → filter → mapper → FIFO → gateway relay) with an ordered shutdown, a 2 s flush and
the 60 s status line. `npm run dev:mock` proves it end to end and runs in `scripts/validate.sh`, so in CI. Chris
ran the in-game tests and declared them satisfactory (REQ-006). The row-level evidence of that run was not handed
to the LLM; that is the one accepted exception (EXC-001).
`bash planning/sprint-6-53fdd0/validate_deliverable.sh`: exit 0, 570 tests, lines 98.54%, dev:mock passed (REQ-006).

## Completed items

| Item | Result | Evidence |
|---|---|---|
| BL-001 | per-connection frame scripts in the mock telemetry server | component suite 16/16 (2 new) |
| BL-002 | `GatewayRelay.flush(timeoutMs)` | 6 new unit tests; relay unit 132, component 54 |
| BL-003 | relay wired into `npm start`; fatal exits 1 | 4 unit + 3 component tests (real mock gateway) |
| BL-004 | ordered shutdown, 2 s flush cap, leftover warning | 5 unit tests (fake timers) |
| BL-005 | status line every 60 s and a final line | 4 unit tests; open-handle run clean |
| BL-006 | neither secret across the wired pipeline | `app-secrets.component.test.ts` |
| BL-007 | `dev:mock` harness | `src/testing/dev-mock.ts`, `npm run dev:mock` |
| BL-008 | `dev:mock` scenario, 27 checks | 4 passing runs in a row; `--break=whitelist` fails 6 checks, exit 1 |
| BL-009 | `dev:mock` in validation and CI | CI run 52805838291 on `ae51f01` green, log shows both runs |
| BL-010 | six example routing rules + SQL script | `routing-rules.test.ts` 11 tests |
| BL-011 | README runbook, status line, troubleshooting | README |
| BL-012 | manual POC checklist M-1 to M-14 | README |
| BL-013 | architecture.yaml and technical-architecture 5, 5.4 | commit f8b57b0 |
| BL-014 | BitBrat ready (staging, sprint-385 fix, token, rules) | Chris's report, REQ-006 |
| BL-015 | manual POC run with the game | Chris's attestation, REQ-006 (EXC-001) |
| BL-016 | this report, retro, learnings, publication, sprint index, PR | this commit |

## Sprint acceptance (execution-plan section 7)

| # | Criterion | Status |
|---|---|---|
| 1 | `npm start` relays whitelisted events to the gateway | met (BL-003, dev:mock, game run) |
| 2 | Ordered shutdown, 2 s flush, final line, exit 0; fatal exits 1 | met (BL-004, BL-005) |
| 3 | Status line every 60 s with both states and every counter | met (BL-005) |
| 4 | `dev:mock` passes and fails non-zero when a check fails | met (BL-008 broken run) |
| 5 | `dev:mock` in `scripts/validate.sh` and CI; earlier steps kept | met (BL-009) |
| 6 | Neither secret in any captured output | met (BL-006, dev:mock step 7) |
| 7 | Six rules, each matching only its type; README says how to load | met (BL-010, BL-011) |
| 8 | Runbook covers setup to troubleshooting | met (BL-011) |
| 9 | Manual checklist run once with evidence, or exceptions accepted | met with EXC-001 (BL-015) |
| 10 | Coverage gates, `validate_deliverable.sh`, no open handles | met (REQ-006 final run) |

## Partial and deferred

None deferred. EXC-001 below is partial evidence, not partial scope.

## Exceptions

- **EXC-001 — Manual run evidence is a human attestation.** Chris ran the in-game tests on 2026-12-30 and
  reported "We've run through the tests in game and are satisfied with the results." Logs and `fleet trace`
  output per checklist row were not shared with the LLM, so they are not in this report. Chris's
  "Sprint Complete" in the same message accepts this.

## Deviations from the execution plan

| ID | Deviation | Why |
|---|---|---|
| DEV-001 | `dev:mock` whitelist holds five types; `actor.respawned` plays the non-whitelisted type, so `relayed` = 7, not 8 | exercises `droppedByWhitelist`; recorded in BL-008 history |
| DEV-002 | Scenario order: stall → gateway drop as the next telemetry connection opens → stall | puts the two queued events exactly inside the gateway outage; same failures covered |
| DEV-003 | BL-007 and BL-008 in one commit | harness and scenario are one file |
| DEV-004 | Branch pushed before handoff (after BL-009, BL-013) | BL-009 needed CI evidence |
| DEV-005 | Branch `claude/project-thread-pn7rzb`, not `feature/...` | session push restriction (manifest) |
| DEV-006 | BitBrat target was staging (coordinator's call on the LLM's recommendation), not a local stack | staging already ran the sprint-385 fix |

## Backlog reconciliation

All 16 items `done`; none `blocked`, `deferred` or `cancelled`. Every `done` item has evidence (checked by
`validate_deliverable.sh`).

## Completion

Chris declared "Sprint Complete" on 2026-12-30T22:25:36Z (REQ-006): `completionMode: normal`. No release or tag
was made (P-8); `v1.0.0` stays Chris's decision.
