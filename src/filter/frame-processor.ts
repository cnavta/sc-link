import type { ScEventType } from '../types/sc-event-types';
import type { InternalEventV2 } from '../types/internal-event-v2';
import type { Logger } from '../logging/logger';
import type { StatusCounters } from '../logging/status-line';
import type { FrameEvent } from '../telemetry/telemetry-client';
import { type MapperConfig, mapEvent } from './envelope-mapper';
import { selectEvents } from './whitelist';

/**
 * Frame processor (technical-architecture 5.2): whitelist, then map each selected event inside its own
 * try/catch. A malformed frame or a mapper bug logs one `error` with the sequence and event index and drops
 * only that event; the other events of the frame are still mapped and this function never throws, so a bad
 * frame can't take the telemetry stream down. No logging per frame on the hot path.
 */
export interface FrameProcessorDeps {
  whitelist: ReadonlySet<ScEventType>;
  config: MapperConfig;
  logger: Logger;
  counters: StatusCounters;
  newTraceId: () => string;
  /** Clock for `ingress.ingressAt`. */
  now: () => Date;
}

export function processFrame(frameEvent: FrameEvent, deps: FrameProcessorDeps): InternalEventV2[] {
  const { frame, linkSessionId, contract } = frameEvent;
  let selection: ReturnType<typeof selectEvents>;
  try {
    selection = selectEvents(frame, deps.whitelist);
  } catch (err) {
    // Only a frame whose events list isn't a list can get here.
    deps.counters.mapErrors += 1;
    deps.logger.error({ telemetry: { sequence: frameEvent.sequence, error: describe(err) } }, 'telemetry frame not filterable');
    return [];
  }
  deps.counters.droppedByWhitelist += selection.droppedByWhitelist;
  if (selection.unmapped > 0) {
    deps.logger.debug({ telemetry: { sequence: frameEvent.sequence, unmapped: selection.unmapped } }, 'unmapped telemetry event type');
  }
  if (selection.selected.length === 0) return [];

  const ingressAt = deps.now().toISOString();
  const mapped: InternalEventV2[] = [];
  for (const selected of selection.selected) {
    try {
      mapped.push(
        mapEvent(
          { ...selected, frame, linkSessionId, ingressAt, ...(contract ? { contract } : {}) },
          { config: deps.config, newTraceId: deps.newTraceId },
        ),
      );
    } catch (err) {
      deps.counters.mapErrors += 1;
      deps.logger.error(
        {
          telemetry: {
            sequence: frameEvent.sequence,
            eventIndex: selected.eventIndex,
            type: selected.mapping.type,
            error: describe(err),
          },
        },
        'telemetry event dropped: mapping failed',
      );
    }
  }
  return mapped;
}

function describe(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error';
}
