# Retro — sprint-1-c8ce67

## Outcome Summary

The sprint produced an accepted technical architecture for sc-link v1, a five-sprint implementation plan with
bootstrap sections and per-sprint test lists, and an aligned architecture.yaml. The human settled four
architecture decisions, the player id rule and the licence within the sprint. No code was written.

## Observations

### OBS-001 — Gateway capabilities shaped the design more than the telemetry API
- **Type:** finding
- **Evidence:** REQ-002; BitBrat `src/services/api-gateway/ingress.ts` at ee2c386
- **Observation:** plain `/ws/v1` frames let a client set only `type`, `payload` and `metadata.id`;
  `event.inject.v2` lets it set most envelope fields but needs `event:inject` and drops `externalEvent`.
- **Interpretation:** "map to EnvelopeV2" is only possible through `event.inject.v2` plus a BitBrat patch.
- **Impact:** decision A1 and the separate BitBrat work package.

### OBS-002 — First draft had wrong gateway details, caught by the review pass
- **Type:** quality
- **Evidence:** REQ-006 (the `?userId=` prefix rule, egress routing by `identity.external.id`)
- **Observation:** the first draft assumed `?userId=sc-link:<name>` would be honoured; the gateway accepts it
  only for `brat-chat:` and `brat-dev-mcp:`.
- **Interpretation:** claims about another system's behaviour were made from partial reading of its code.
- **Impact:** fixed before any implementation; the review step paid off.

### OBS-003 — The public SDK replaced second-hand API facts
- **Type:** process
- **Evidence:** REQ-002; SDK sc-5.0.5 (commit 00ce583)
- **Observation:** earlier project notes relied on a summary of the developer portal; the SDK repo was cloned
  read-only and gave exact proto field names, status codes and licence text.
- **Interpretation:** primary sources removed guesswork about event payloads (type only) and auth statuses.
- **Impact:** mapping tables and the connection state machine are grounded in the protos.

### OBS-004 — Protocol steps that don't fit a docs-only sprint
- **Type:** process
- **Evidence:** verification-report.md, Deviations
- **Observation:** branch naming, push cadence, execution plan and missing templates all deviated from AGENTS.md.
- **Interpretation:** AGENTS.md assumes a code sprint and a local environment with free branch naming.
- **Impact:** each deviation was logged; none blocked the work.

## Partnership Review

### PART-001
- **Human contribution:** clear task framing by role (architect, lead implementor), fast decisions (A1-A4,
  player id, licence), and an explicit request for a consistency and testing review.
- **LLM contribution:** research in both repositories and the SDK, drafts with recommended options, fixes and
  traceable logging.
- **Handoff quality:** good; each decision was asked once with a recommendation and answered in one message.
- **Improvement:** run the consistency review on the first draft before handing it over, so the human reviews
  a corrected version.

## Follow-up Candidates

### FOLLOW-001 — BitBrat patch to keep `externalEvent` in `event.inject.v2`
- **Rationale:** without it the raw section is lost in the default mode.
- **Suggested owner:** BitBrat sprint (partnership)
- **Priority:** P1, before sc-link sprint 6
- **Related evidence:** technical-architecture §4.3, implementation-plan §7

### FOLLOW-002 — Add AGENTS.md guidance for documentation-only sprints
- **Rationale:** OBS-004; the validation and execution-plan rules assume code.
- **Suggested owner:** human
- **Priority:** P3
- **Related evidence:** verification-report.md, Deviations

### FOLLOW-003 — Add the missing templates under `documentation/reference/`
- **Rationale:** AGENTS.md requires reading them before writing plans, backlogs, retros and learnings.
- **Suggested owner:** human
- **Priority:** P3
- **Related evidence:** sprint-manifest.yaml notes
