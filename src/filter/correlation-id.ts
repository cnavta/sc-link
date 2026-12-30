import { v5 as uuidv5 } from 'uuid';

/**
 * Deterministic event ids (technical-architecture 4.2, architecture.yaml `event-mapper.correlation_id`,
 * sprint-4-903354 P-4).
 *
 * `correlationId` = UUID v5 of the name `"<linkSessionId>:<sequence>:<eventIndex>"` in the namespace below. A
 * resent frame (same session, same sequence) therefore yields the same id and BitBrat's idempotent consumers
 * drop it. **Neither the namespace nor the name format may change** once events have reached BitBrat: a change
 * would give old and new copies of one event different ids.
 */
export const CORRELATION_NAMESPACE = '17732c56-a724-4365-bd0c-7a95383c32a3';

/**
 * @param linkSessionId random UUID made at each telemetry connect
 * @param sequence `header.sequence` as decoded (uint64 decimal string)
 * @param eventIndex position of the event in the frame's events list
 */
export function correlationId(linkSessionId: string, sequence: string, eventIndex: number): string {
  return uuidv5(`${linkSessionId}:${sequence}:${eventIndex}`, CORRELATION_NAMESPACE);
}

/**
 * Ids for derived events (sprint-7-648e35 P-3): UUID v5 of `"<linkSessionId>:<sequence>:derived:<kind>"` in the
 * same namespace. A derived event has no event index, and at most one event per kind fires per frame, so the
 * kind takes the index's place. The `derived:` segment keeps the name space disjoint from native names
 * (`"<session>:<sequence>:<index>"`), so a derived id never equals a native id. Frozen like the native format.
 *
 * @param kind the derived kind, for example `location_changed`
 */
export function derivedCorrelationId(linkSessionId: string, sequence: string, kind: string): string {
  return uuidv5(`${linkSessionId}:${sequence}:derived:${kind}`, CORRELATION_NAMESPACE);
}
