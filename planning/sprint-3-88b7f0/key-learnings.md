# Key Learnings — sprint-3-88b7f0

## LEARN-001 — Strip protobufjs synthetic oneof markers before using decoded frames
- **Statement:** with proto-loader `oneofs: true`, every set proto3 `optional` field also yields a `_field: 'field'` key.
- **Kind:** technical
- **Derived from:** OBS-001
- **Applies when:** decoding any sc-telemetry message, or keeping a frame as `rawPayload`.
- **Does not apply when:** a real (named) oneof is present; its marker has no leading underscore and is kept.
- **Recommended action:** decode only through `loadTelemetryProto().decodeFrame`; never use proto-loader's default deserializer directly.
- **Confidence:** high
- **Tags:** protobuf, grpc, decoding
- **Supersedes:** none

## LEARN-002 — Decoded field names are lowerCamelCase
- **Statement:** sc-link decodes with `keepCase: false`, so every path in code, fixtures and `SC_LINK_RAW_DROP` is camelCase (`actor.state.uecBalance`), unlike the snake_case in the .proto files and parts of technical-architecture §4.5.
- **Kind:** technical
- **Derived from:** P-5, FOLLOW-003
- **Applies when:** writing the sprint 4 context builder, raw drop paths or fixtures.
- **Does not apply when:** reading the .proto files themselves.
- **Recommended action:** translate snake_case names from the spec to camelCase; add new fixtures through the round-trip test.
- **Confidence:** high
- **Tags:** protobuf, mapping, config
- **Supersedes:** none

## LEARN-003 — Keep connection rules in a pure transition table
- **Statement:** a pure `(state, input) → decision` table plus a thin executor gave exhaustive state tests without sockets or timers.
- **Kind:** process
- **Derived from:** OBS-005
- **Applies when:** building any reconnecting client (the sprint 5 gateway relay).
- **Does not apply when:** there are no states beyond connected/disconnected.
- **Recommended action:** start sprint 5 with `relay-state.ts` modelled on `telemetry-state.ts`, reusing `backoff.ts`.
- **Confidence:** medium
- **Tags:** design, testing, reconnect
- **Supersedes:** none

## LEARN-004 — In fake-timer tests, advance time by the scheduled wait
- **Statement:** jumping fake time well past a retry wait lets other timers (first-frame timeout) fire in ways real failures don't.
- **Kind:** testing
- **Derived from:** OBS-004
- **Applies when:** testing retry loops with Jest fake timers.
- **Does not apply when:** the test is about what happens after a long silence.
- **Recommended action:** advance by the `waitMs` the client reports, or by the exact sequence.
- **Confidence:** high
- **Tags:** jest, fake-timers, testing
- **Supersedes:** none

## LEARN-005 — Run sc-link where the game's loopback is
- **Statement:** the telemetry service listens on Windows loopback; a process inside WSL2 can't reach it at `127.0.0.1` and sees `UNAVAILABLE`.
- **Kind:** operational
- **Derived from:** OBS-006
- **Applies when:** running or testing sc-link against the real game on Windows.
- **Does not apply when:** WSL mirrored networking is on, or sc-link runs with Windows Node.
- **Recommended action:** run with Windows Node (`npm.cmd` in PowerShell if scripts are blocked); keep this in the sprint 6 runbook.
- **Confidence:** high
- **Tags:** windows, wsl2, networking, runbook
- **Supersedes:** none
