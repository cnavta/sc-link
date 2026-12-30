# Key Learnings — sprint-4-903354

## LEARN-001 — Look for nested proto enums inside their message
- **Statement:** proto-loader lists only top-level enums as definitions; an enum declared inside a message (`GameEvent.GameEventType`) is reachable only through that message's `enumType`.
- **Kind:** technical
- **Derived from:** OBS-001
- **Applies when:** a test or tool reads enum values from the vendored protos.
- **Does not apply when:** the enum is declared at file level.
- **Recommended action:** use `protoEnumNames()` from `src/testing/proto-enums.ts`.
- **Confidence:** high
- **Tags:** protobuf, testing
- **Supersedes:** none

## LEARN-002 — Never change the correlation id namespace or name format
- **Statement:** `correlationId` is UUID v5 of `"<linkSessionId>:<sequence>:<eventIndex>"` in namespace `17732c56-a724-4365-bd0c-7a95383c32a3`; BitBrat dedupes on it.
- **Kind:** decision
- **Derived from:** P-4, OBS-004
- **Applies when:** touching `src/filter/correlation-id.ts` or anything that builds ids for relayed events.
- **Does not apply when:** a new major version of the event types deliberately starts a new id space.
- **Recommended action:** treat a failing `correlation-id` snapshot as a stop sign, not a snapshot to update.
- **Confidence:** high
- **Tags:** dedupe, ids, bitbrat
- **Supersedes:** none

## LEARN-003 — Test per-event isolation by failing the call, not the shared data
- **Statement:** events of one frame share the frame object, and the raw section clones all of it, so corrupting one event's data breaks every event.
- **Kind:** testing
- **Derived from:** OBS-002
- **Applies when:** testing that one bad event leaves the others of its frame intact.
- **Does not apply when:** the failure under test is in the frame itself (then all events should fail).
- **Recommended action:** `jest.spyOn(mapper, 'mapEvent').mockImplementationOnce(...)`.
- **Confidence:** medium
- **Tags:** testing, error-handling
- **Supersedes:** none
