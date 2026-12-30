# Retro — sprint-4-903354 (Filter and envelope mapper)

## Outcome Summary

Sprint 4 added `src/filter/`: the SDK event type map, the whitelist filter, deterministic UUID v5 ids, the raw drop list, the normalized context builder, the envelope mapper and a frame processor with per-event error handling, plus a strict Zod schema of the emitted envelope and a snapshot of the technical-architecture 4.6 example. `npm start` now maps whitelisted events and logs them at debug; nothing is sent yet. 158 new tests (391 total), `src/filter/` at 100% line coverage. Planned in one turn, approved as presented (REQ-003, P-1 to P-6), then BL-001 to BL-013 done in order, one commit each.

## Observations

### OBS-001 — Nested proto enums are not top-level definitions in proto-loader
- **Type:** fact
- **Evidence:** BL-001, `src/testing/proto-enums.ts`.
- **Observation:** `GameEventType` is declared inside `message GameEvent`; `loadSync` lists top-level enums (`GameState`) but not nested ones, which appear only in the parent message's `enumType`.
- **Interpretation:** a test that pins a code table to the schema has to look in both places.
- **Impact:** a shared helper handles both; used for the event type map and the enum prefix table.

### OBS-002 — A deep clone of the frame touches every event in it
- **Type:** fact
- **Evidence:** BL-010, `frame-processor.test.ts`.
- **Observation:** a test that broke one event to simulate a mapper bug also broke its sibling, because `rawPayload.frame` clones the whole frame, events included.
- **Interpretation:** per-event failure isolation is best tested by failing the mapper call (spy), not by corrupting the shared frame.
- **Impact:** the test spies on `mapEvent` for one call.

### OBS-003 — The spec's spelling lagged the code by a sprint
- **Type:** fact
- **Evidence:** sprint-3 FOLLOW-003, BL-012.
- **Observation:** technical-architecture 4.2 and 4.5 still named snake_case sources after sprint 3 chose camelCase decoding.
- **Interpretation:** carrying the fix as a named follow-up made it a planned doc item instead of a surprise.
- **Impact:** doc and code agree; `SC_LINK_RAW_DROP` paths are documented in camelCase.

### OBS-004 — Pinning the id encoding with a snapshot doubled as a cross-check
- **Type:** fact
- **Evidence:** `correlation-id.test.ts.snap`, `envelope-snapshot.test.ts.snap`.
- **Observation:** the 4.6 example's `correlationId` in the envelope snapshot equals the id pinned by the correlation-id snapshot (same session, sequence and index).
- **Interpretation:** two independent snapshots agreeing means the mapper uses the id function as specified.
- **Impact:** any change to the namespace or name format fails two tests.

## Partnership Review

### PART-001 — Plan approval in one turn
- **Human contribution:** approved the plan and all six decisions, and asked for the backlog to stay current as items change.
- **LLM contribution:** surfaced the gaps the bootstrap left open (id encoding and namespace, enum prefix rule, what "malformed" means, whether to wire into `npm start`) as explicit decisions.
- **Handoff quality:** high; no clarification was needed during implementation.
- **Improvement:** none needed.

### PART-002 — Backlog kept current
- **Human contribution:** set the expectation explicitly (REQ-003).
- **LLM contribution:** every start and completion was written to `backlog.yaml` in the same commit as the work.
- **Handoff quality:** high.
- **Improvement:** one item (BL-003) was first marked done before its architecture.yaml criterion was met and corrected before push; check every criterion before the transition, not after.

## Follow-up Candidates

### FOLLOW-001 — Run the live game check on Windows Node
- **Rationale:** carried from sprint 3; with P-1 it now also proves the mapper on real frames (`LOG_LEVEL=debug`).
- **Suggested owner:** partnership
- **Priority:** P2
- **Related evidence:** README "Connecting to Star Citizen", sprint-3 FOLLOW-001.

### FOLLOW-002 — Sprint 5 consumes `AppDeps.onEvent`
- **Rationale:** the gateway relay attaches where the mapped events already flow; mode (b) frames are built from the same envelope.
- **Suggested owner:** llm (sprint 5)
- **Priority:** P1
- **Related evidence:** `src/app.ts`, technical-architecture 4.3, 4.4.

### FOLLOW-003 — Decide npm 11 install-script policy
- **Rationale:** carried from sprint 3 (FOLLOW-004), still open.
- **Suggested owner:** human
- **Priority:** P3
- **Related evidence:** sprint-3 request-log REQ-020.
