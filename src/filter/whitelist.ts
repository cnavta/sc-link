import type { GameEvent, TelemetryFrame } from '../telemetry/frame-types';
import type { ScEventType } from '../types/sc-event-types';
import { type EventMapping, mapEventType } from './event-types';

/**
 * Whitelist filter (technical-architecture 4.1, 5.2; architecture.yaml `event-filter`). An event is relayed only
 * when its SDK type is mapped (event-types.ts) **and** its BitBrat type is on the configured whitelist; anything
 * else is dropped (architecture.yaml invariant). The whitelist itself is loaded and validated by
 * src/config/whitelist.ts.
 */
export interface SelectedEvent {
  event: GameEvent;
  /** Position in the frame's `events.events` list, kept even when earlier events are dropped (stable ids). */
  eventIndex: number;
  mapping: EventMapping;
}

export interface Selection {
  selected: SelectedEvent[];
  /** Mapped events whose type is not whitelisted. */
  droppedByWhitelist: number;
  /** Events whose SDK type maps to nothing (UNSPECIFIED, unknown name or number). */
  unmapped: number;
}

const NOTHING = Object.freeze({ selected: Object.freeze([]), droppedByWhitelist: 0, unmapped: 0 }) as unknown as Selection;

export function selectEvents(frame: TelemetryFrame, whitelist: ReadonlySet<ScEventType>): Selection {
  const events = frame.events?.events;
  // Hot path: almost every frame carries no event.
  if (!events || events.length === 0) return NOTHING;
  const selection: Selection = { selected: [], droppedByWhitelist: 0, unmapped: 0 };
  events.forEach((event, eventIndex) => {
    const mapping = mapEventType(event?.type);
    if (!mapping) selection.unmapped += 1;
    else if (!whitelist.has(mapping.type)) selection.droppedByWhitelist += 1;
    else selection.selected.push({ event, eventIndex, mapping });
  });
  return selection;
}
