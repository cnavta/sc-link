# Key Learnings — sprint-6-53fdd0

## LEARN-001 — Give scripted test servers per-connection scripts before writing reconnect scenarios
- **Statement:** a mock that replays one script on every connection makes reconnect scenarios re-emit events under new session ids.
- **Kind:** technical
- **Derived from:** OBS-001
- **Applies when:** an end-to-end scenario spans a reconnect of a scripted mock.
- **Does not apply when:** the test only needs some frames after a reconnect.
- **Recommended action:** use `ConnectionBehaviour.frames` in `MockTelemetryServer`.
- **Confidence:** high
- **Tags:** testing, mocks, dev-mock
- **Supersedes:** none

## LEARN-002 — Always end an in-process app in a finally block
- **Statement:** a `startApp` test that fails mid-way leaves timers running and hangs Jest unless the app is stopped on every path.
- **Kind:** technical
- **Derived from:** OBS-004
- **Applies when:** a test starts the whole app in-process with real timers.
- **Does not apply when:** the test uses fake timers and never advances them.
- **Recommended action:** emit SIGTERM in `finally` and await `app.stopped`.
- **Confidence:** high
- **Tags:** jest, testing
- **Supersedes:** none

## LEARN-003 — Don't hard-code a connection state at a timer tick
- **Statement:** the telemetry state at a given time depends on stall and reconnect timing, which differs between plain and coverage runs.
- **Kind:** technical
- **Derived from:** OBS-003
- **Applies when:** asserting state fields in status lines or logs.
- **Does not apply when:** the test drives every state change by hand.
- **Recommended action:** compare with `app.telemetry.state` / `app.relay.state` read at the same tick.
- **Confidence:** medium
- **Tags:** testing, status-line
- **Supersedes:** none

## LEARN-004 — Check unmerged branches and deployments for cross-repo prerequisites
- **Statement:** a BitBrat prerequisite was done on a feature branch and deployed to staging while absent from BitBrat main.
- **Kind:** process
- **Derived from:** OBS-005
- **Applies when:** a sprint's entry condition depends on another repository.
- **Does not apply when:** the other repo's work is required on main.
- **Recommended action:** list the other repo's recent branches and ask the human before planning a duplicate.
- **Confidence:** medium
- **Tags:** planning, bitbrat
- **Supersedes:** none
