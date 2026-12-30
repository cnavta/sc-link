# Retro — sprint-5-f6d469 (Gateway relay)

## Outcome Summary

Sprint 5 added `src/relay/`: frame builders for both gateway modes, a bounded drop-oldest FIFO, a capacity-1 token bucket, a pure gateway state table, the `GatewayRelay` WebSocket client and its logging, plus a mock api-gateway that mirrors BitBrat at `ee2c386`. 143 new tests (534 total), lines 98.33%. Planned in one turn, approved as presented (REQ-003, P-1 to P-8), then BL-001 to BL-015 done in order. The relay is not yet attached to `npm start` (P-2).

## Observations

### OBS-001 — Jest fake timers also fake queueMicrotask
- **Type:** fact
- **Evidence:** BL-007, `gateway-client.test.ts` "a socket factory that throws".
- **Observation:** a deferred `open_failed` scheduled with `queueMicrotask` never ran under `jest.useFakeTimers()`.
- **Interpretation:** modern fake timers replace `queueMicrotask` by default; a resolved promise is not faked.
- **Impact:** the relay defers with `Promise.resolve().then`.

### OBS-002 — Ping liveness changes what a fake-timer test must do
- **Type:** fact
- **Evidence:** BL-009 heartbeat test.
- **Observation:** advancing 60 s on a fake socket without pongs ended the connection at 30 s (dead socket), so no further heartbeats were sent.
- **Interpretation:** any long fake-timer test of a ready relay must answer pings.
- **Impact:** the heartbeat test advances in 1 s steps and pongs each step.

### OBS-003 — The FIFO bound applies in tests too
- **Type:** fact
- **Evidence:** BL-010 "1 000 sent ids" test.
- **Observation:** queueing 1 001 events with the default 500 buffer dropped half before sending.
- **Interpretation:** the drop-oldest bound worked as designed; the test had to size the buffer.
- **Impact:** that test uses `bufferSize: 2_000`.

### OBS-004 — Jest's default reporter doesn't list passing suites in this setup
- **Type:** fact
- **Evidence:** BL-015, first validate.sh attempt.
- **Observation:** grepping `PASS <file>` in the `--ci` multi-project output found nothing, so the suite guard failed.
- **Interpretation:** the JSON reporter (`--json --outputFile`) is the reliable way to check which suites ran.
- **Impact:** validate.sh reads the JSON result.

### OBS-005 — ws reports a non-101 upgrade only through the error message
- **Type:** fact
- **Evidence:** BL-007, BL-011; `ws` 8.23.4.
- **Observation:** without an `unexpected-response` listener, `ws` emits `error` with "Unexpected server response: 401" and then `close`.
- **Interpretation:** parsing that message is the simplest way to tell a 401 from other failures without taking over the HTTP response.
- **Impact:** the relay maps it to `unauthorized`; a `ws` upgrade that changes the message would show in the 401 tests.

## Partnership Review

### PART-001 — Plan approval in one turn
- **Human contribution:** approved the plan and all eight decisions, and asked for the backlog to stay current.
- **LLM contribution:** wrote each item's start and completion into `backlog.yaml` in the commit that delivered it.
- **Handoff quality:** good; no clarifying turn needed.
- **Improvement:** none needed.

## Follow-up Candidates

### FOLLOW-001 — Attach the relay in sprint 6
- **Rationale:** P-2 kept the relay out of `npm start`; sprint 6 wires `AppDeps.onEvent` to `relay.enqueue`, turns `fatal` into the exit code, and adds the 2 s flush on shutdown.
- **Suggested owner:** llm
- **Priority:** P0 (sprint 6)
- **Related evidence:** `src/app.ts`, `GatewayRelay.stop()` keeps queued events.

### FOLLOW-002 — Live game check still open
- **Rationale:** sprint 3's BL-015 (real game) remains deferred; sprint 6's manual POC run covers it.
- **Suggested owner:** human
- **Priority:** P1
- **Related evidence:** sprint-3-88b7f0 FOLLOW-001.
