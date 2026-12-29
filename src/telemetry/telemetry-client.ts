import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import * as grpc from '@grpc/grpc-js';
import { Backoff, type BackoffOptions } from './backoff';
import { FrameContext, type KnownContract } from './frame-context';
import type { TelemetryFrame } from './frame-types';
import { loadTelemetryProto } from './proto-loader';
import { statusName, transition, type TelemetryInput, type TelemetryState } from './telemetry-state';

/**
 * Telemetry client (technical-architecture 5.1, 5.2). Holds one `TelemetryStream` call at a time, runs the
 * pure state table in telemetry-state.ts, owns every timer (retry waits, stall / first-frame timeout) and
 * emits typed `state`, `frame` and `resend` events. grpc-js is reached only through a `StreamFactory`, so the
 * state logic is unit-tested with a fake stream and fake timers.
 */

export interface StreamCallbacks {
  onFrame(frame: TelemetryFrame): void;
  /** The call ended. `code` 0 = OK (clean end of stream). */
  onStatus(code: number): void;
}

export interface StreamHandle {
  /** Cancel the call and release its channel. Idempotent. */
  close(): void;
}

export type StreamFactory = (callbacks: StreamCallbacks) => StreamHandle;

export interface GrpcStreamOptions {
  /** `host:port` (SC_TELEMETRY_ENDPOINT). */
  endpoint: string;
  /** Sent as `authorization: Bearer <passphrase>`; never logged. */
  passphrase: string;
}

/**
 * Real transport: one insecure channel per attempt (the game's service is plaintext on loopback, SDK
 * docs/telemetry-service.md). The channel is closed with its call, so grpc-js never retries on its own and
 * the state table's waits are the only retry policy.
 */
export function grpcStreamFactory(options: GrpcStreamOptions): StreamFactory {
  const proto = loadTelemetryProto();
  return (callbacks) => {
    const client = new grpc.Client(options.endpoint, grpc.credentials.createInsecure());
    const metadata = new grpc.Metadata();
    metadata.set('authorization', `Bearer ${options.passphrase}`);
    const call = client.makeServerStreamRequest<object, TelemetryFrame>(
      proto.streamPath,
      () => Buffer.alloc(0),
      (bytes) => proto.decodeFrame(bytes),
      {},
      metadata,
    );
    let closed = false;
    call.on('data', (frame: TelemetryFrame) => {
      if (!closed) callbacks.onFrame(frame);
    });
    // 'error' carries the same status as 'status'; a listener is required so grpc-js doesn't throw.
    call.on('error', () => undefined);
    call.on('status', (status: grpc.StatusObject) => {
      if (!closed) callbacks.onStatus(status.code);
    });
    return {
      close() {
        if (closed) return;
        closed = true;
        call.cancel();
        client.close();
      },
    };
  };
}

export interface StateChange {
  from: TelemetryState | null;
  to: TelemetryState;
  reason?: string;
  /** gRPC status code and name, when a status caused the change. */
  code?: number;
  codeName?: string;
  /** Wait before the next connection attempt, when one is scheduled. */
  waitMs?: number;
}

export interface FrameEvent {
  frame: TelemetryFrame;
  linkSessionId: string;
  sequence?: string;
  contract?: KnownContract;
}

export interface ResendEvent {
  linkSessionId: string;
  sequence?: string;
  droppedEvents: number;
}

export interface TelemetryClientEvents {
  state: [StateChange];
  frame: [FrameEvent];
  resend: [ResendEvent];
}

export interface TelemetryClientOptions {
  streamFactory: StreamFactory;
  /** SC_TELEMETRY_STALL_MS: stall timeout in `streaming`, first-frame timeout in `connecting` (P-3). */
  stallMs: number;
  backoff?: BackoffOptions;
  /** Override the fixed waits (component tests shorten them); defaults are the 5.1 values. */
  fixedWaitScale?: number;
  newSessionId?: () => string;
}

export class TelemetryClient extends EventEmitter<TelemetryClientEvents> {
  private current: TelemetryState | null = null;
  private handle: StreamHandle | undefined;
  private callId = 0;
  private silenceTimer: NodeJS.Timeout | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private session: string | undefined;
  private readonly backoff: Backoff;
  private readonly context = new FrameContext();
  private readonly newSessionId: () => string;
  private readonly fixedWaitScale: number;

  constructor(private readonly options: TelemetryClientOptions) {
    super();
    this.backoff = new Backoff(options.backoff);
    this.newSessionId = options.newSessionId ?? randomUUID;
    this.fixedWaitScale = options.fixedWaitScale ?? 1;
  }

  get state(): TelemetryState | null {
    return this.current;
  }

  /** Current connection's id; changes on every successful connect. */
  get linkSessionId(): string | undefined {
    return this.session;
  }

  /** Entries held by the frame context (constant; memory check). */
  get contextSize(): number {
    return this.context.size;
  }

  start(): void {
    if (this.current !== null) throw new Error('TelemetryClient can only be started once');
    this.setState({ from: null, to: 'connecting', reason: 'starting' });
    this.openCall();
  }

  /** Cancel the stream, clear every timer; no event is emitted afterwards. */
  async stop(): Promise<void> {
    if (this.current === null) {
      this.current = 'stopped';
      return;
    }
    this.apply({ kind: 'stop' });
  }

  private apply(input: TelemetryInput): void {
    if (this.current === null) return;
    const from = this.current;
    const decision = transition(from, input);
    if (decision.close) this.closeCall();
    if (decision.newSession) {
      this.session = this.newSessionId();
      this.context.reset(this.session);
    }
    if (decision.resetBackoff) this.backoff.reset();
    if (decision.state === 'stopped') this.clearTimers();

    let waitMs: number | undefined;
    if (decision.wait) {
      waitMs =
        decision.wait.kind === 'backoff'
          ? this.backoff.next()
          : decision.wait.kind === 'fixed'
            ? Math.round(decision.wait.ms * this.fixedWaitScale)
            : 0;
    }
    if (decision.state !== from) {
      this.setState({
        from,
        to: decision.state,
        ...(decision.reason !== undefined ? { reason: decision.reason } : {}),
        ...(decision.code !== undefined ? { code: decision.code, codeName: statusName(decision.code) } : {}),
        ...(waitMs !== undefined ? { waitMs } : {}),
      });
    } else {
      this.current = decision.state;
    }
    if (decision.rearmSilence) this.armSilence();
    if (waitMs !== undefined) this.scheduleRetry(waitMs);
    if (decision.open) this.openCall();
  }

  private setState(change: StateChange): void {
    this.current = change.to;
    this.emit('state', change);
  }

  private openCall(): void {
    const id = ++this.callId;
    this.handle = this.options.streamFactory({
      onFrame: (frame) => {
        if (id === this.callId && this.handle) this.onFrame(frame);
      },
      onStatus: (code) => {
        if (id === this.callId && this.handle) this.apply({ kind: 'status', code });
      },
    });
    this.armSilence();
  }

  private onFrame(frame: TelemetryFrame): void {
    this.apply({ kind: 'frame' });
    if (this.current !== 'streaming' || !this.session) return;
    const verdict = this.context.observe(frame);
    const sequence = frame.header?.sequence;
    if (verdict.resend) {
      this.emit('resend', {
        linkSessionId: this.session,
        ...(sequence !== undefined ? { sequence } : {}),
        droppedEvents: verdict.droppedEvents,
      });
      return;
    }
    this.emit('frame', {
      frame,
      linkSessionId: this.session,
      ...(sequence !== undefined ? { sequence } : {}),
      ...(verdict.contract ? { contract: verdict.contract } : {}),
    });
  }

  private closeCall(): void {
    clearTimeout(this.silenceTimer);
    this.silenceTimer = undefined;
    const handle = this.handle;
    this.handle = undefined;
    this.callId += 1; // late callbacks from the closed call are ignored
    handle?.close();
  }

  private armSilence(): void {
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = undefined;
      this.apply({ kind: 'silence' });
    }, this.options.stallMs);
  }

  private scheduleRetry(ms: number): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.apply({ kind: 'retry' });
    }, ms);
  }

  private clearTimers(): void {
    clearTimeout(this.silenceTimer);
    clearTimeout(this.retryTimer);
    this.silenceTimer = undefined;
    this.retryTimer = undefined;
  }
}
