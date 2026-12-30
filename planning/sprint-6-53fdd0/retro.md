# Retro — sprint-6-53fdd0 (End to end and POC run)

## Outcome Summary

Sprint 6 closed the v1 POC. `npm start` relays whitelisted Star Citizen events to BitBrat, shuts down in order with a 2 s flush and logs the status line. `npm run dev:mock` runs the built process between both mocks and gates CI. The README has the runbook, example routing rules and a 14-row manual checklist. Chris ran the game against staging (with the BitBrat sprint-385 `externalEvent` fix) and declared the sprint complete. The plan was approved as presented plus one entry-condition revision (REQ-003).

## Observations

### OBS-001 — The mock telemetry server replayed the same frames on every connection
- **Type:** fact
- **Evidence:** REQ-002 discovery; BL-001.
- **Observation:** any scenario with a telemetry reconnect would re-emit events under a new `linkSessionId`, with new correlation ids.
- **Interpretation:** the sprint-3 mock was built for client tests, where reconnects only needed any frames.
- **Impact:** per-connection `frames` in `ConnectionBehaviour`, found at planning time rather than during dev:mock.

### OBS-002 — A fixture carried a second event
- **Type:** fact
- **Evidence:** BL-004, `app.component.test.ts`.
- **Observation:** `event-unknown-type.json` holds an unknown type and an `actor.dead` event; once the shutdown flush existed, that second event was delivered and the test's count changed.
- **Interpretation:** fixture names describe their interesting event, not all of them.
- **Impact:** the test asserts both; dev:mock filters that fixture to the unknown event.

### OBS-003 — A status-line test depended on stall timing
- **Type:** fact
- **Evidence:** BL-009, first `scripts/validate.sh` run.
- **Observation:** the telemetry state at the 60 s tick was `stalled` in one run and `connecting` in the coverage run.
- **Interpretation:** the test hard-coded a state that the client's reconnect timing decides.
- **Impact:** the test compares with the states read at the tick.

### OBS-004 — A failed wait left the app running and hung Jest
- **Type:** fact
- **Evidence:** BL-006 first draft.
- **Observation:** after a `waitFor` timeout the started app kept its timers, so Jest never exited.
- **Interpretation:** an in-process app test must end the app on every path.
- **Impact:** the test sends SIGTERM in `finally` and awaits `stopped`.

### OBS-005 — The BitBrat entry condition resolved through the human
- **Type:** fact
- **Evidence:** REQ-002, REQ-003.
- **Observation:** discovery found no `externalEvent` patch on BitBrat main or in any PR; Chris pointed to a feature branch already deployed on staging.
- **Interpretation:** BitBrat work can exist on branches and deployments the LLM's main-branch check doesn't see.
- **Impact:** P-1 was revised in minutes instead of spawning a duplicate BitBrat sprint.

### OBS-006 — The manual run happened without the LLM
- **Type:** fact
- **Evidence:** REQ-006, EXC-001.
- **Observation:** Chris ran the in-game checks and reported only the outcome.
- **Interpretation:** the planned joint session (P-7) was not needed for Chris to be confident.
- **Impact:** the verification report holds an attestation instead of row-level logs.

## Partnership Review

### PART-001 — Entry condition
- **Human contribution:** pointed to the BitBrat branch and its staging deployment.
- **LLM contribution:** verified the patch in `ingress.ts` at `2446a53` and revised P-1 and BL-014.
- **Handoff quality:** good; one message unblocked the plan.
- **Improvement:** at sprint start, ask whether cross-repo prerequisites live on unmerged branches.

### PART-002 — Game run
- **Human contribution:** ran the checklist in game and judged the result.
- **LLM contribution:** wrote the runbook, rules, SQL script and checklist with evidence columns.
- **Handoff quality:** fast; evidence stayed with the human.
- **Improvement:** for the next release candidate, paste a few `event relayed` lines and one `fleet trace` into the thread so the report can cite them.

## Follow-up Candidates

### FOLLOW-001 — Merge BitBrat sprint-385 to BitBrat main
- **Rationale:** sc-link's runbook depends on a fix that is only on a BitBrat branch and staging.
- **Suggested owner:** human
- **Priority:** P1
- **Related evidence:** REQ-003, architecture.yaml `gateway-relay.modes.inject`.

### FOLLOW-002 — Decide on a v1.0.0 tag
- **Rationale:** P-8 deferred the release decision until after the game run, which has now passed.
- **Suggested owner:** human
- **Priority:** P2
- **Related evidence:** execution-plan P-8.

### FOLLOW-003 — Derived events (post-v1)
- **Rationale:** six native events are thin (technical-architecture §10); implementation-plan §8 lists derived events next.
- **Suggested owner:** partnership
- **Priority:** P3
- **Related evidence:** implementation-plan §8.
