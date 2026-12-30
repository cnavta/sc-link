import type { DerivedChange } from '../derive/types';
import type { KnownContract } from '../telemetry/frame-context';
import type { TelemetryFrame } from '../telemetry/frame-types';
import type { InternalEventV2 } from '../types/internal-event-v2';
import { buildContext, unixMsToIso } from './context';
import { derivedCorrelationId } from './correlation-id';
import { MalformedFrameError, type MapperDeps, assembleEnvelope } from './envelope-mapper';
import { dropPaths } from './raw-drop';

/**
 * Derived envelope mapper (sprint-7-648e35 P-6, execution-plan 4.3): one derived change plus the frame that
 * confirmed it -> InternalEventV2. Same envelope as a native event (shared `assembleEnvelope`), except:
 * `payload` / `externalEvent.metadata` = the 4.5 context plus a `change` block, `rawPayload` = `{ derived: { rule,
 * change }, frame }` with no `event` key (no GameEvent exists), and the id is `derivedCorrelationId` (P-3).
 */
export interface DerivedMapInput {
  change: DerivedChange;
  frame: TelemetryFrame;
  linkSessionId: string;
  contract?: KnownContract;
  ingressAt: string;
}

const DECIMAL = /^[0-9]+$/;

export function mapDerivedEvent(input: DerivedMapInput, deps: MapperDeps): InternalEventV2 {
  const { change, frame, linkSessionId, contract, ingressAt } = input;
  const sequence = frame.header?.sequence;
  if (typeof sequence !== 'string' || !DECIMAL.test(sequence)) {
    throw new MalformedFrameError('frame header.sequence is missing or not a decimal string');
  }
  const createdAt = unixMsToIso(frame.header?.gameTimeUnixMs);
  if (createdAt === undefined) {
    throw new MalformedFrameError('frame header.gameTimeUnixMs is missing or not a valid time');
  }

  const context = { ...buildContext(frame, contract, change.kind), change: structuredClone(change.change) };
  return assembleEnvelope(
    {
      type: change.type,
      kind: change.kind,
      id: derivedCorrelationId(linkSessionId, sequence, change.kind),
      createdAt,
      context,
      rawPayload: {
        derived: { rule: change.kind, change: structuredClone(change.change) },
        frame: dropPaths(frame, deps.config.rawDrop),
      },
      ingressAt,
    },
    deps,
  );
}
