import type { ContractDetails, TelemetryFrame } from './frame-types';

/**
 * Per-connection frame context (technical-architecture 5.2, sprint-3-88b7f0 P-4): the last `header.sequence`
 * seen, so resent frames are detected and their events dropped locally, and the last `ActorContract.details`
 * by revision, because the game sends details only once per revision to each client.
 *
 * Everything is per `linkSessionId` and cleared by `reset()` on each new connection: a new connection receives
 * the contract details again, and a game restart starts `sequence` over.
 */
export interface KnownContract {
  revision: number;
  /** Absent until the game sends details for this revision. */
  details?: ContractDetails;
}

export interface FrameVerdict {
  /** `header.sequence` was not greater than the last one in this session. */
  resend: boolean;
  /** Events in the frame that were dropped because it is a resend. */
  droppedEvents: number;
  /** Last known contract (with details carried over from earlier frames), or absent when none is tracked. */
  contract?: KnownContract;
}

export class FrameContext {
  private session: string | undefined;
  private lastSequence: bigint | undefined;
  private contract: KnownContract | undefined;

  /** Start a new connection's context. */
  reset(linkSessionId: string): void {
    this.session = linkSessionId;
    this.lastSequence = undefined;
    this.contract = undefined;
  }

  get linkSessionId(): string | undefined {
    return this.session;
  }

  /** Number of values held; constant however many frames pass (memory check, BL-012). */
  get size(): number {
    return [this.session, this.lastSequence, this.contract].filter((v) => v !== undefined).length;
  }

  observe(frame: TelemetryFrame): FrameVerdict {
    const sequence = parseSequence(frame.header?.sequence);
    if (sequence !== undefined) {
      if (this.lastSequence !== undefined && sequence <= this.lastSequence) {
        return { resend: true, droppedEvents: frame.events?.events?.length ?? 0, ...this.contractField() };
      }
      this.lastSequence = sequence;
    }
    this.updateContract(frame);
    return { resend: false, droppedEvents: 0, ...this.contractField() };
  }

  private updateContract(frame: TelemetryFrame): void {
    const tracked = frame.actor?.state?.trackedContract;
    if (!tracked) {
      // No actor sub-frame, or the player stopped tracking a contract.
      this.contract = undefined;
      return;
    }
    const revision = tracked.revision ?? 0;
    if (tracked.details) {
      this.contract = { revision, details: tracked.details };
    } else if (!this.contract || this.contract.revision !== revision) {
      this.contract = { revision };
    }
  }

  private contractField(): { contract?: KnownContract } {
    return this.contract ? { contract: this.contract } : {};
  }
}

function parseSequence(value: string | undefined): bigint | undefined {
  if (value === undefined || !/^[0-9]+$/.test(value)) return undefined;
  return BigInt(value);
}
