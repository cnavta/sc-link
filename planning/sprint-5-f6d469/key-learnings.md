# Key Learnings — sprint-5-f6d469

## LEARN-001 — Defer with a resolved promise, not queueMicrotask, in code tested with fake timers
- **Statement:** Jest's modern fake timers fake `queueMicrotask`, so work deferred with it never runs in those tests; `Promise.resolve().then` is not faked.
- **Kind:** technical
- **Derived from:** OBS-001
- **Applies when:** production code defers a callback and its tests use `jest.useFakeTimers()`.
- **Does not apply when:** the test runs on real timers.
- **Recommended action:** use `void Promise.resolve().then(...)`.
- **Confidence:** high
- **Tags:** jest, timers, testing
- **Supersedes:** none

## LEARN-002 — Answer pings in long fake-timer tests of a ready relay
- **Statement:** a ready `GatewayRelay` terminates a socket that hasn't answered the previous 15 s ping, so a fake-timer test that advances past 30 s must emit pongs.
- **Kind:** technical
- **Derived from:** OBS-002
- **Applies when:** writing unit tests with `FakeGatewaySocket` that advance time while ready.
- **Does not apply when:** the test is about dead-socket detection itself.
- **Recommended action:** advance in steps shorter than the ping interval and call `socket.pong()` each step.
- **Confidence:** high
- **Tags:** relay, testing
- **Supersedes:** none

## LEARN-003 — Check which Jest suites ran with the JSON reporter
- **Statement:** the default `--ci` reporter output is not a reliable list of passing suites; `--json --outputFile` is.
- **Kind:** technical
- **Derived from:** OBS-004
- **Applies when:** a validation script must prove specific suites ran.
- **Does not apply when:** only the totals matter.
- **Recommended action:** read `testResults[].name` and `status` from the JSON file.
- **Confidence:** high
- **Tags:** jest, validation, ci
- **Supersedes:** none
