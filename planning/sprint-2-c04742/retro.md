# Retro — sprint-2-c04742 (Foundation)

## Outcome Summary

Sprint 2 turned an empty repo into a TypeScript project that builds, type-checks, lints, passes 91 tests (97% line coverage), starts, stops cleanly and fails clearly without config, with the SDK protos vendored and CI green on the first run. All 14 backlog items were planned, approved in one turn (REQ-003) and completed in order with one commit each.

## Observations

### OBS-001 — Latest TypeScript is incompatible with the test and lint toolchain
- **Type:** fact
- **Evidence:** request-log REQ-002; npm peer ranges ts-jest 29.4.16 `typescript <7`, typescript-eslint 8.79.0 `<6.1.0`.
- **Observation:** TypeScript 7.1.2 is `latest` on npm but neither ts-jest nor typescript-eslint accepts it.
- **Interpretation:** "pick current stable versions" needs a peer-range check, not just `npm view version`.
- **Impact:** caught at planning time (P-1); no rework.

### OBS-002 — ESM-only uuid breaks Jest under CommonJS
- **Type:** fact
- **Evidence:** REQ-004, DEV-001, `src/__tests__/esm-interop.test.ts`.
- **Observation:** uuid 14 failed to load in Jest with `createRequireEsmError`; uuid 11.1.1 works.
- **Interpretation:** a smoke test for each dependency a later sprint relies on surfaces module-system problems before that sprint.
- **Impact:** sprint 4 inherits a working import and a pinned test.

### OBS-003 — `isolatedModules` silently turned off type-checking in ts-jest
- **Type:** fact
- **Evidence:** REQ-009; a deliberate `TS2322` test passed until `isolatedModules` was removed; one real type error in `load-config.test.ts` surfaced.
- **Observation:** ts-jest 29.4 transpiles only when tsconfig has `isolatedModules: true`.
- **Interpretation:** a type test needs a negative control; without one it can pass vacuously.
- **Impact:** fixed in-sprint; `npm run typecheck` added as a second guard.

### OBS-004 — Workflow push and CI worked first time
- **Type:** fact
- **Evidence:** REQ-013; CI runs 52607731450 and 52607823973 succeeded.
- **Observation:** the planned risk (token lacking workflow scope) did not occur.
- **Interpretation:** none needed.
- **Impact:** BL-012 closed without human action.

## Partnership Review

### PART-001 — Plan approval
- **Human contribution:** approved the plan and all four proposals in one message, with a standing ask to keep the backlog current.
- **LLM contribution:** grounded the plan in the empty repo state and checked SDK, BitBrat drift and npm versions before proposing.
- **Handoff quality:** high; implementation ran without further questions.
- **Improvement:** none.

## Follow-up Candidates

### FOLLOW-001 — Decide uuid vs a `node:crypto` UUID v5
- **Rationale:** uuid 11.x is a maintenance line; a 15-line v5 removes the dependency.
- **Suggested owner:** partnership, at sprint 4 start.
- **Priority:** P3.
- **Related evidence:** DEV-001.

### FOLLOW-002 — Bump GitHub Actions majors and review the Jest audit advisories
- **Rationale:** `actions/*@v4` and a dev-only moderate advisory in Jest's glob.
- **Suggested owner:** llm, any sprint.
- **Priority:** P3.
- **Related evidence:** verification-report section 6.
