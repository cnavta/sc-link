import type { KnownContract } from '../telemetry/frame-context';
import type { ObjectiveMemory } from './derived-state';
import { asRecord, finite, text } from './frame-read';
import type { DetectResult } from './location';
import { derivedChange } from './types';

/**
 * `objective.completed` (execution-plan 4.1): `objectivesCompleted` rises on the same contract. Reads the last
 * known details that FrameContext carries across revisions (the game sends details once per revision). No tracked
 * contract is unknown (P-7); a revision whose details haven't arrived yet keeps the memory as it is; a different
 * contract (by `contractId`, or `title` when the id is empty) is a new baseline; a decrease only moves the
 * baseline down. The change carries the objective that was current before the rise (best effort: the HUD's top
 * objective, which is usually the one just completed).
 */
export function detectObjective(
  memory: ObjectiveMemory | undefined,
  contract: KnownContract | undefined,
): DetectResult<ObjectiveMemory> {
  if (!contract) return { memory: undefined, changes: [] };
  const details = contract.details;
  if (!details) return { memory, changes: [] };

  const key = text(details.contractId) ?? text(details.title) ?? '';
  // proto3 uint32 with defaults: false: absent means 0.
  const completed = finite(details.objectivesCompleted) ?? 0;
  const total = finite(details.objectivesTotal) ?? 0;
  const objective = text(asRecord(details.currentObjective)?.text);
  const next: ObjectiveMemory = { key, completed, ...(objective ? { objective } : {}) };

  if (!memory || memory.key !== key || completed <= memory.completed) return { memory: next, changes: [] };
  return {
    memory: next,
    changes: [
      derivedChange('external.sc.objective.completed.v1', {
        completed,
        total,
        ...(text(details.title) ? { contract: text(details.title) } : {}),
        ...(memory.objective ? { objective: memory.objective } : {}),
      }),
    ],
  };
}
