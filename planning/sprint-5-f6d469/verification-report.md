# Verification Report — sprint-5-f6d469 (Gateway relay)

## Summary

All 16 backlog items are `done` with evidence (BL-016 completes with this report). The relay in `src/relay/`
delivers mapped envelopes to a mock BitBrat api-gateway in both modes, survives 401s, drops and dead sockets
without crashing, and never logs the token. It is not attached to `npm start` (P-2; sprint 6).
`scripts/validate.sh`: exit 0 locally (container Node 22.24.0); 40 suites, 534 tests (143 new); lines 98.33%.

## Completed items

| Item | Result | Evidence |
|---|---|---|
| BL-001 | `ws://` non-loopback warning | `load-config.test.ts` 8 new cases |
| BL-002 | inject and frame builders | `frame-builder.test.ts` 9 tests, 2 snapshots |
| BL-003 | bounded drop-oldest FIFO | `fifo.test.ts` 9 tests |
| BL-004 | capacity-1 token bucket (P-4) | `token-bucket.test.ts` 8 tests |
| BL-005 | pure gateway state table | `gateway-state.test.ts` 45 tests (every state x input) |
| BL-006 | mock api-gateway (ee2c386) | `mock-gateway.component.test.ts` 9 tests |
| BL-007 | bearer connect, ready handshake, 10 s ready timeout, fatal exit 1 | unit 10 + component 5 |
| BL-008 | paced ordered delivery across reconnects | unit 5 + component 2 |
| BL-009 | heartbeat 30 s, ping 15 s, dead socket | unit 4 + component 2 |
| BL-010 | chat.error by metadata.id, never resent; other frames ignored | unit 4 + component 2 |
| BL-011 | 401 every 60 s, backoff 1 s to 30 s, 50 drops crash-free | unit 6 + component 3 |
| BL-012 | relay logging and counters | `relay-log.test.ts` 9 tests |
| BL-013 | token absent from relay logs | unit 2 + component 1 |
| BL-014 | architecture.yaml, technical-architecture 5.3, README | commit 2bfa032 |
| BL-015 | validation requires the relay suites | validate.sh exit 0; suite guard negative check exits 1; CI on the pushed branch |
| BL-016 | this report, retro, learnings, publication, sprint index | this commit |

## Sprint acceptance (execution-plan section 7)

| # | Criterion | Status |
|---|---|---|
| 1 | Every bootstrap *Tests* row test exists and passes | met (mapping in backlog evidence) |
| 2 | Builders match 4.3 / 4.4; frame mode has playerId and externalEvent | met (BL-002) |
| 3 | Bearer header, no `?userId=`, nothing before ready, inject without permission = one error + exit code 1, frame mode with no permissions | met (BL-007, BL-012) |
| 4 | Queued while disconnected arrive in order, once; drop-oldest counted | met (BL-008, BL-012) |
| 5 | Burst held to the rate | met (BL-004, BL-008) |
| 6 | 401 every 60 s, backoff otherwise, dead socket detected, 50 drops no crash | met (BL-009, BL-011) |
| 7 | chat.error logged with id, counted, not resent; unknown frames ignored | met (BL-010, BL-012) |
| 8 | Token absent from every captured log line and error | met (BL-013) |
| 9 | Coverage gates hold; validate passes; no open handles | met locally and in CI (2d76051, 21f7908) |

## Partial / deferred

None. Carried from earlier sprints and outside this sprint's scope: sprint 3's live game check (FOLLOW-001).

## Deviations from the execution plan

| ID | Deviation | Why |
|---|---|---|
| DEV-001 | BL-008 to BL-011 landed in one commit (d6d90c9) instead of one each | Their behaviour lives in one class and one pair of test files; recorded in REQ-004 |
| DEV-002 | BL-013's refused-connection path is covered by the unit test only; the component secret test covers 401, ready timeout, chat.error, dead socket and missing permission | A refused connection produces no gateway text at all; the unit test covers the error path with a token-bearing message |
| DEV-003 | `MockGateway.start(port)` gained an optional port | Needed to bring a gateway back on the relay's URL (BL-011) |
| DEV-004 | Added `src/testing/example-envelope.ts` and `src/testing/fake-gateway-socket.ts` | Shared test support for the relay tests; not in the plan's file list |

## Backlog reconciliation

Every item in `backlog.yaml` is `done`, approved (REQ-003), and has evidence. No item is blocked, deferred or
cancelled.

## Completion

Chris declared "Sprint complete" at 2026-12-30T17:08:29Z (REQ-006): status `complete`, completion mode `normal`. PR #7 is open
and green; merging it is Chris's call.
