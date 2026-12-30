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
