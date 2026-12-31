import type { ScEventType } from '../types/sc-event-types';
import type { InternalEventV2 } from '../types/internal-event-v2';
import type { Logger } from '../logging/logger';
import type { StatusCounters } from '../logging/status-line';
import type { FrameEvent } from '../telemetry/telemetry-client';
import { derive } from '../derive/derive';
import type { DerivedState } from '../derive/derived-state';
import { mapDerivedEvent } from './derived-mapper';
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
  /**
   * Derived-event memory (sprint-7-648e35). When present, the detectors run on every frame after the native
   * events; it is reset whenever the frame's `linkSessionId` differs from the one it holds (a new connection).
   */
  derived?: DerivedState;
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

  let ingressAt: string | undefined;
  const readAt = () => (ingressAt ??= deps.now().toISOString());
  const mapped: InternalEventV2[] = [];
  for (const selected of selection.selected) {
    try {
      mapped.push(
        mapEvent(
          { ...selected, frame, linkSessionId, ingressAt: readAt(), ...(contract ? { contract } : {}) },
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
  if (deps.derived) mapped.push(...processDerived(frameEvent, deps, deps.derived, readAt));
  return mapped;
}

/**
 * Derived events of the frame (sprint-7-648e35 BL-012), after its native events: detectors, then whitelist, then
 * mapping, each change in its own try/catch. Never throws and logs nothing per frame unless something fails.
 */
function processDerived(
  frameEvent: FrameEvent,
  deps: FrameProcessorDeps,
  state: DerivedState,
  readAt: () => string,
): InternalEventV2[] {
  const { frame, linkSessionId, contract } = frameEvent;
  if (state.linkSessionId !== linkSessionId) state.reset(linkSessionId);
  const result = derive(state, { frame, ...(contract ? { contract } : {}) });
  if (result.skipped) {
    // The native path already reports a malformed frame that carried events; count the rest here once.
    if (!(frame.events?.events?.length ?? 0)) {
      deps.counters.mapErrors += 1;
      // debug, not error: a stream of such frames would flood the log at 20 frames/s; the counter shows it.
      deps.logger.debug({ telemetry: { sequence: frameEvent.sequence } }, 'telemetry frame skipped by derived rules: no valid sequence or game time');
    }
    return [];
  }
  for (const { rule, error } of result.errors) {
    deps.counters.mapErrors += 1;
    deps.logger.error({ telemetry: { sequence: frameEvent.sequence, rule, error: describe(error) } }, 'derived rule failed');
  }
  deps.counters.derived += result.changes.length;

  const mapped: InternalEventV2[] = [];
  for (const change of result.changes) {
    if (!deps.whitelist.has(change.type)) {
      deps.counters.droppedByWhitelist += 1;
      continue;
    }
    try {
      mapped.push(
        mapDerivedEvent(
          { change, frame, linkSessionId, ingressAt: readAt(), ...(contract ? { contract } : {}) },
          { config: deps.config, newTraceId: deps.newTraceId },
        ),
      );
    } catch (err) {
      deps.counters.mapErrors += 1;
      deps.logger.error(
        { telemetry: { sequence: frameEvent.sequence, type: change.type, error: describe(err) } },
        'derived event dropped: mapping failed',
      );
    }
  }
  return mapped;
}

function describe(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error';
}
