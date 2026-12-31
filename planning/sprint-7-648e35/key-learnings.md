# Key Learnings — sprint-7-648e35 (Derived events)

## Learning Records

### LEARN-001
- **Statement:** Telemetry fixtures with `float` fields must use float32-exact values (k/2^n), and must not rely on zero scalars or empty repeated fields surviving a round trip.
- **Kind:** technical
- **Derived from:** OBS-002, REQ-005
- **Applies when:** writing proto-JSON fixtures for sc.game.telemetry.v1 with proto-loader `defaults: false`.
- **Does not apply when:** the field is `double` or an int64 string.
- **Recommended action:** pick ratios like 0.140625; use `unset` for an empty list; apply proto3 defaults in code, not in fixtures.
- **Confidence:** high
- **Tags:** proto, fixtures, testing
- **Supersedes:** none

### LEARN-002
- **Statement:** Rules over a frame stream are easiest to test as pure functions of (memory, frame, game time) with expectations stored next to frame series.
- **Kind:** design
- **Derived from:** OBS-003
- **Applies when:** adding any new derived rule or debounce.
- **Does not apply when:** a rule truly needs wall-clock time (none so far).
- **Recommended action:** add a series JSON with `expect`; derive.test.ts checks it automatically.
- **Confidence:** high
- **Tags:** derived-events, testing, design
- **Supersedes:** none

### LEARN-003
- **Statement:** When a sprint changes a default config list, tests that pin "rules cover the default list" fail until the matching artifacts exist, so plan those items together.
- **Kind:** process
- **Derived from:** DEV-001, REQ-004
- **Applies when:** extending config/whitelist.yaml or similar defaults.
- **Does not apply when:** the new entries are off by default.
- **Recommended action:** put rule/config companions in the same backlog step or mark the dependency.
- **Confidence:** medium
- **Tags:** planning, backlog
- **Supersedes:** none
