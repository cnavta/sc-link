# Retro — sprint-7-648e35 (Derived events)

## Outcome Summary

The first post-v1 sprint. The implementation plan had no Sprint 7, so the human chose the scope on a decision card
(derived events) and the LLM added the Sprint 7 bootstrap before planning. All 18 items are done; Chris ran the game
check (BL-018) and declared the sprint complete (REQ-012).

## Observations

### OBS-001
- **Type:** process
- **Evidence:** REQ-001 (decision card), implementation-plan.md §9
- **Observation:** "Execute Sprint 7 as defined in the implementation plan" referred to a section that did not exist.
- **Interpretation:** asking once with three concrete options kept the sprint start to one round trip.
- **Impact:** low; one minute of waiting.

### OBS-002
- **Type:** technical
- **Evidence:** REQ-005
- **Observation:** proto `float` fields don't round-trip decimal ratios (0.14 → 0.14000000596), and `defaults: false` drops zero scalars and empty lists.
- **Interpretation:** the fixture round-trip test caught it before any detector depended on those values.
- **Impact:** fixtures use float32-exact ratios; detectors apply proto3 defaults explicitly (hydrogen 0.0, counts 0).

### OBS-003
- **Type:** design
- **Evidence:** src/derive/*.ts, derive.test.ts
- **Observation:** pure detectors over game time with explicit memory made every series test deterministic with no fake timers.
- **Interpretation:** game time as the only clock was the right call for a 20 frames/s stream.
- **Impact:** 15 series + 1 dev-mock series cover every rule with exact expected steps.

### OBS-004
- **Type:** risk
- **Evidence:** P-7, location-unknown-gap series
- **Observation:** an unknown location (empty hierarchy) clears the location memory, so the next known place is a baseline. If the game reports an empty hierarchy during quantum travel, arriving somewhere new would not fire `location.changed`.
- **Interpretation:** correct per the approved plan, but live behaviour of the hierarchy during travel is unverified.
- **Impact:** possible missed arrivals; BL-018 or a follow-up should check.

## Partnership Review

### PART-001
- **Human contribution:** chose the sprint scope and approved P-1 to P-9 in one turn, with a standing instruction to keep the backlog current.
- **LLM contribution:** wrote the missing bootstrap, plan and backlog; implemented in coherent commits with backlog transitions per item.
- **Handoff quality:** good; decisions were concrete and had recommendations.
- **Improvement:** hand-written fixtures are guesses about live game behaviour; a short live capture session (not committed) would ground thresholds.

## Follow-up Candidates

### FOLLOW-001
- **Rationale:** OBS-004; keep the last known location across an unknown gap (but not across a missing actor sub-frame) if live play shows empty hierarchies in flight.
- **Suggested owner:** partnership
- **Priority:** P2
- **Related evidence:** src/derive/location.ts, P-7

### FOLLOW-002
- **Rationale:** thresholds are code constants (P-5); make them configurable once the manual check shows which ones need tuning.
- **Suggested owner:** llm
- **Priority:** P3
- **Related evidence:** src/derive/thresholds.ts

### FOLLOW-003
- **Rationale:** the BitBrat externalEvent fix still lives on BitBrat branch sprint-385 only; merging it to BitBrat main removes the "patched BitBrat" prerequisite.
- **Suggested owner:** human
- **Priority:** P2
- **Related evidence:** architecture.yaml gateway-relay.modes.inject
