import { mapEvent } from '../filter/envelope-mapper';
import { selectEvents } from '../filter/whitelist';
import { SC_EVENT_TYPES, type ScEventType } from '../types/sc-event-types';
import type { InternalEventV2 } from '../types/internal-event-v2';
import { loadFixture } from './fixtures';

const SESSION = '0f8b6a52-3c1d-4e0a-9b7f-2d5c8e1a4b60';
const ALL = new Set<ScEventType>(SC_EVENT_TYPES);

/**
 * The technical-architecture 4.6 example envelope, mapped from the `example-4-6` fixture with a fixed session,
 * clock and trace id (same inputs as src/filter/envelope-snapshot.test.ts). Relay tests use it as a realistic
 * event; `sequence` and `index` vary its correlationId so several distinct events can be queued.
 */
export function exampleEnvelope(options: { sequence?: number; index?: number } = {}): InternalEventV2 {
  const frame = loadFixture('example-4-6');
  if (options.sequence !== undefined) frame.header = { ...frame.header, sequence: String(options.sequence) };
  const [selected] = selectEvents(frame, ALL).selected;
  if (!selected) throw new Error('example-4-6 fixture has no whitelisted event');
  return mapEvent(
    {
      ...selected,
      eventIndex: options.index ?? selected.eventIndex,
      frame,
      linkSessionId: SESSION,
      ingressAt: '2026-12-29T20:14:03.112Z',
    },
    {
      config: { playerId: 'player-1', egressDestination: 'api-gateway', rawDrop: [] },
      newTraceId: () => '00000000-0000-4000-8000-000000000001',
    },
  );
}

/** `count` distinct example envelopes (sequences 1..count), in order. */
export function exampleEnvelopes(count: number): InternalEventV2[] {
  return Array.from({ length: count }, (_, i) => exampleEnvelope({ sequence: i + 1 }));
}
