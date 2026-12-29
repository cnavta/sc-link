# Verification Report — sprint-3-88b7f0 (Telemetry client)

**Result**: BL-001 to BL-014 and BL-017 (Node 24 follow-up, REQ-020) are `done` with evidence; BL-016 is this handoff. BL-015 (optional manual check with the running game) is `todo`: it needs Chris at the game and, per the plan, never blocks completion; Chris decides to run or defer it. All seven sprint acceptance criteria (execution-plan section 7) are met. One deviation (DEV-001), recorded in `architecture.yaml`.

## 1. Sprint acceptance

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | Every bootstrap *Tests* row test exists and passes, locally and in CI | met | section 3; 233/233 Jest tests (91 before the sprint); CI success on [497eda7](https://github.com/cnavta/sc-link/actions/runs/52627076986) |
| 2 | No per-frame logging at `info` | met | `telemetry-log.test.ts`: 200 frames at info yield 3 state lines only |
| 3 | 60 s of 20 frames/s with stable memory | met | soak accelerated: 1 200 frames, 0 out of order, heap +0.26 MB, context 3 → 3; `--realtime` (60.2 s): same figures |
| 4 | `auth_failed` ≥ 30 s, `throttled` ≥ 2 s, backoff sequence and cap | met | `telemetry-state.test.ts`, `telemetry-client.test.ts` (fake timers: 29 999 ms no retry, 30 000 ms retry at 3 random values; 1, 2, 4, 8, 16, 30, 30 s) |
| 5 | Repeated cycles leave no timers, listeners or handles | met | 20 connect/drop cycles component test; `stop()` in 6 states → `jest.getTimerCount() === 0`; validate.sh `--detectOpenHandles` run clean |
| 6 | Neither secret in logs or errors in telemetry paths | met | `telemetry-secrets.test.ts` (3), `telemetry-secrets.component.test.ts` (server details containing the passphrase), validate.sh runtime grep |
| 7 | `validate_deliverable.sh` passes; `npm start` without a game logs `waiting_for_game` and exits 0 on SIGTERM | met | section 4; `index.component.test.ts`; validate.sh runtime check |

## 2. Backlog reconciliation

| Item | Status | Acceptance verified by |
|---|---|---|
| BL-001 Proto loader | done | `proto-files.test.ts` 13 |
| BL-002 Fixtures | done | 13 fixtures; `fixtures.test.ts` 18 |
| BL-003 Backoff | done | `backoff.test.ts` 9 |
| BL-004 State table (P-1) | done | `telemetry-state.test.ts` 35 |
| BL-005 Frame context (P-4) | done | `frame-context.test.ts` 11 |
| BL-006 Mock server | done | `mock-telemetry-server.component.test.ts` 14 |
| BL-007 Client | done | `telemetry-client.test.ts` 26 |
| BL-008 Logging, counters | done | `telemetry-log.test.ts` 6 |
| BL-009 Component tests | done | `telemetry-client.component.test.ts` 11, five runs stable |
| BL-010 Secrets | done | 3 unit + 1 component |
| BL-011 `npm start` wiring (P-2) | done | `app.test.ts` 10, `index.component.test.ts` 2 |
| BL-012 Soak (P-6) | done | accelerated and realtime runs |
| BL-013 Validation, CI | done | validate.sh pass; CI success |
| BL-014 Docs | done | `architecture.yaml` parses; config tests 58 |
| BL-015 Manual game check | deferred | Chris declared the sprint complete with it open (REQ-021). Partial run: in WSL2, sc-link reported `waiting_for_game` (UNAVAILABLE) because WSL2 loopback is not Windows loopback; no passing Windows run reported. README troubleshooting added |
| BL-017 Node 24 (follow-up) | done | validate.sh under Node v24.24.0; CI on the PR head runs Node 24 from `.nvmrc` |
| BL-016 Handoff | done | this report, retro, key-learnings, publication.yaml, sprint index |

No item is `blocked` or `cancelled`. BL-015 is `deferred` by the human's completion declaration (REQ-021).

## 3. Bootstrap *Tests* row → tests

| Required test | Where |
|---|---|
| Backoff sequence and cap, jitter bounds | `backoff.test.ts` |
| Every §5.1 transition incl. mid-stream `UNAUTHENTICATED` and unknown codes | `telemetry-state.test.ts`, `telemetry-client.test.ts` |
| `auth_failed` never faster than 30 s; `throttled` ≥ 2 s | `telemetry-client.test.ts`, `telemetry-client.component.test.ts` (scaled spacing ≥ 55 ms of 60 ms) |
| Stall after `SC_TELEMETRY_STALL_MS` | `telemetry-client.test.ts`, component "silence" test |
| Frame context keeps / replaces contract details | `frame-context.test.ts`, `telemetry-client.test.ts` |
| Resends dropped and counted | `frame-context.test.ts`, `telemetry-log.test.ts`, component resend test |
| Component: order; wrong passphrase; restart → new `linkSessionId`; silence → stalled → reconnect | `telemetry-client.component.test.ts` |
| Component: repeated connect/drop leaves no leaks (`--detectOpenHandles`) | 20-cycle test; validate.sh open-handle run |
| Secrets absent from logs and errors | `telemetry-secrets.test.ts`, `telemetry-secrets.component.test.ts` |

## 4. Validation

`bash planning/sprint-3-88b7f0/validate_deliverable.sh`: see the final run recorded in `request-log.md` REQ-018 (artifacts, YAML, backlog evidence, then `scripts/validate.sh`: install, build, typecheck, lint, 233 tests with 98.04% lines, component open-handle run, soak, runtime `waiting_for_game` check, config check, secret scan).

## 5. Deviations and decisions

| ID | What | Status |
|---|---|---|
| DEV-001 | `oneofs: true` makes protobufjs add `_field` markers for proto3 `optional` fields; the decoder strips them. §4.5 options unchanged | recorded in `architecture.yaml` `decoding` |
| P-1 to P-7 | approved REQ-003; P-1, P-3, P-4, P-5, P-6 recorded in `architecture.yaml` | applied |
| Node 24 | follow-up REQ-020; npm 11 skips two unneeded dependency install scripts (protobufjs postinstall warning, @parcel/watcher) and warns | recorded in request-log |
| Push cadence | commits pushed during the sprint (environment requirement, as in sprints 1 and 2) | recorded in `publication.yaml` |

## 6. Partial or deferred

None partial. Deferred: BL-015 (optional manual game check), see section 2.

## 7. Completion

Chris declared "Sprint complete" (REQ-021); manifest `status: complete`, `completionMode: normal`. PR #5 was open and green (mergeable, clean) at completion; merging it is Chris's.
