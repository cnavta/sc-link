import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import type { GatewayMode } from '../config/schema';
import { Backoff, type BackoffOptions } from '../telemetry/backoff';
import type { InternalEventV2 } from '../types/internal-event-v2';
import { BoundedFifo } from './fifo';
import { buildFrame } from './frame-builder';
import {
  AUTH_FAILED_RETRY_MS,
  HEARTBEAT_INTERVAL_MS,
  PING_INTERVAL_MS,
  READY_TIMEOUT_MS,
  transition,
  type GatewayInput,
  type GatewayState,
} from './gateway-state';
import { TokenBucket } from './token-bucket';

/**
 * WebSocket relay to a BitBrat api-gateway on /ws/v1 (technical-architecture 5.3). It owns one socket at a
 * time and executes the pure state table in gateway-state.ts:
 *
 * - connect with `Authorization: Bearer <token>` to the configured URL as is (never `?userId=`);
 * - `ready` only on `connection.ready`, which in inject mode must list `event:inject` (else `fatal`, exit
 *   code 1, P-3); no connection.ready within 10 s closes and backs off (P-5);
 * - events wait in one bounded drop-oldest FIFO and leave it only while ready, paced by a token bucket (P-4);
 * - `{type:'heartbeat'}` every 30 s and a WS ping every 15 s; no pong by the next ping is a dead socket (P-6);
 * - a 401 is retried every 60 s, every other failure backs off 1 s -> 30 s with jitter (shared backoff, P-1);
 * - `chat.error` is matched to a sent event by `metadata.id` and reported, never resent; every other inbound
 *   frame is reported and ignored.
 *
 * Delivery is at most once across a socket drop: `ws.send` confirms only the local write and the gateway sends
 * no ack (5.3). Events still in the FIFO survive reconnects in order. The relay never throws out of a socket
 * callback and never exits the process: `fatal` is an event that the entry point turns into the exit code.
 */

/** The subset of a `ws` WebSocket the relay uses, so unit tests can inject a fake. */
export interface GatewaySocket {
  readonly readyState: number;
  on(event: 'open', listener: () => void): unknown;
  on(event: 'message', listener: (data: WebSocket.RawData) => void): unknown;
  on(event: 'close', listener: (code: number) => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
  on(event: 'pong', listener: () => void): unknown;
  send(data: string, cb: (err?: Error) => void): void;
  ping(): void;
  terminate(): void;
}

export type SocketFactory = (url: string, headers: Record<string, string>) => GatewaySocket;

export const wsSocketFactory: SocketFactory = (url, headers) =>
  new WebSocket(url, { headers, perMessageDeflate: false }) as unknown as GatewaySocket;

/** `ws` readyState OPEN. */
const OPEN = 1;
/** Ids of recently sent events kept for chat.error matching. */
const SENT_ID_MEMORY = 1_000;

export interface RelayTimings {
  readyTimeoutMs: number;
  pingIntervalMs: number;
  heartbeatIntervalMs: number;
  authRetryMs: number;
}

export const DEFAULT_TIMINGS: RelayTimings = {
  readyTimeoutMs: READY_TIMEOUT_MS,
  pingIntervalMs: PING_INTERVAL_MS,
  heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
  authRetryMs: AUTH_FAILED_RETRY_MS,
};

export interface GatewayRelayOptions {
  url: string;
  token: string;
  mode: GatewayMode;
  /** SC_LINK_BUFFER_SIZE. */
  bufferSize: number;
  /** SC_LINK_MAX_EVENTS_PER_SEC. */
  maxEventsPerSec: number;
  socketFactory?: SocketFactory;
  backoff?: BackoffOptions;
  /** Override waits and intervals (tests shorten them); defaults are the 5.3 values. */
  timings?: Partial<RelayTimings>;
  /** Milliseconds clock for pacing; injectable for tests. */
  now?: () => number;
}

export interface RelayStateChange {
  from: GatewayState | null;
  to: GatewayState;
  reason?: string;
  /** Wait before the next attempt, when the new state waits. */
  waitMs?: number;
  /** Set when the relay stopped for good (fatal). */
  exitCode?: number;
}

export interface EventRef {
  id: string;
  type: string;
}

export interface GatewayErrorReport {
  /** metadata.id of the chat.error, if any. */
  id?: string;
  /** Type of the sent event the id matched. */
  type?: string;
  /** The gateway's error message. */
  message: string;
  /** True when the id belongs to an event this relay sent (P-7). */
  matched: boolean;
}

export interface GatewayRelayEvents {
  state: [RelayStateChange];
  ready: [{ userId?: string; permissions: string[] }];
  /** A frame was handed to ws.send without a callback error (P-7: counts as relayed). */
  sent: [EventRef];
  /** The send callback reported an error: the event is lost (at most once, 5.3). */
  sendFailed: [EventRef & { error: string }];
  /** The FIFO was full and its oldest event was dropped. */
  dropped: [EventRef];
  gatewayError: [GatewayErrorReport];
  /** Any other inbound frame, ignored in v1. */
  inbound: [{ type?: string; parsed: boolean }];
  /** The relay stopped for good; the process should exit with this code. */
  fatal: [{ exitCode: number; reason: string }];
}

export class GatewayRelay extends EventEmitter<GatewayRelayEvents> {
  private current: GatewayState | null = null;
  private socket: GatewaySocket | undefined;
  private socketId = 0;
  private readonly fifo: BoundedFifo<InternalEventV2>;
  private readonly bucket: TokenBucket;
  private readonly backoff: Backoff;
  private readonly timings: RelayTimings;
  private readonly factory: SocketFactory;
  private readonly sentIds = new Map<string, string>();
  private readyTimer: NodeJS.Timeout | undefined;
  private pingTimer: NodeJS.Timeout | undefined;
  private heartbeatTimer: NodeJS.Timeout | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private sendTimer: NodeJS.Timeout | undefined;
  private awaitingPong = false;
  /** Frames handed to ws.send whose callback has not fired yet. */
  private inFlight = 0;
  private flushWaiter: (() => void) | undefined;

  constructor(private readonly options: GatewayRelayOptions) {
    super();
    this.fifo = new BoundedFifo(options.bufferSize);
    this.bucket = new TokenBucket({ ratePerSec: options.maxEventsPerSec, ...(options.now ? { now: options.now } : {}) });
    this.backoff = new Backoff(options.backoff);
    this.timings = { ...DEFAULT_TIMINGS, ...options.timings };
    this.factory = options.socketFactory ?? wsSocketFactory;
  }

  get state(): GatewayState | null {
    return this.current;
  }

  /** Events waiting in the FIFO. */
  get queued(): number {
    return this.fifo.size;
  }

  start(): void {
    if (this.current !== null) throw new Error('GatewayRelay can only be started once');
    this.setState({ from: null, to: 'connecting', reason: 'starting' });
    this.openSocket();
  }

  /** Close the socket and clear every timer; no event is emitted afterwards. Queued events are kept. */
  async stop(): Promise<void> {
    if (this.current === null) {
      this.current = 'stopped';
      return;
    }
    this.apply({ kind: 'stop' });
  }

  /**
   * Shutdown flush (technical-architecture 5, sprint-6-53fdd0 P-3): keep sending queued events while the relay is
   * `ready` and resolve when the FIFO is empty and every handed frame's send callback has fired, or when
   * `timeoutMs` passes, or as soon as the relay is (or becomes) anything but `ready`. It never opens a socket or
   * waits for a reconnect. `sent` counts events confirmed by their send callback during the flush; `left` is what
   * is still queued. Never rejects.
   */
  flush(timeoutMs: number): Promise<{ sent: number; left: number }> {
    return new Promise((resolve) => {
      let sent = 0;
      const onSent = () => {
        sent += 1;
      };
      this.on('sent', onSent);
      const done = () => {
        clearTimeout(timer);
        this.off('sent', onSent);
        if (this.flushWaiter === check) this.flushWaiter = undefined;
        resolve({ sent, left: this.fifo.size });
      };
      const check = () => {
        if (this.current !== 'ready' || (this.fifo.size === 0 && this.inFlight === 0)) done();
      };
      const timer = setTimeout(done, Math.max(0, timeoutMs));
      this.flushWaiter = check;
      this.pump();
      check();
    });
  }

  /**
   * Queue one envelope for delivery. Never throws. Returns false when the relay has stopped for good (stopped or
   * fatal) and the event was not queued.
   */
  enqueue(event: InternalEventV2): boolean {
    if (this.current === 'stopped' || this.current === 'fatal') return false;
    const { dropped } = this.fifo.push(event);
    if (dropped) this.emit('dropped', { id: dropped.correlationId, type: dropped.type });
    this.pump();
    return true;
  }

  // --- state machine ---------------------------------------------------------------------------------------

  private apply(input: GatewayInput): void {
    if (this.current === null) return;
    const from = this.current;
    const decision = transition(from, input);
    if (decision.close) this.closeSocket();
    if (decision.resetBackoff) this.backoff.reset();
    if (decision.state === 'stopped' || decision.state === 'fatal') this.clearTimers();

    let waitMs: number | undefined;
    if (decision.wait) {
      waitMs =
        decision.wait.kind === 'backoff'
          ? this.backoff.next()
          : decision.wait.kind === 'fixed'
            ? // The table's fixed wait is the 401 retry; tests may shorten it.
              decision.wait.ms === AUTH_FAILED_RETRY_MS
              ? this.timings.authRetryMs
              : decision.wait.ms
            : 0;
    }
    if (decision.state !== from) {
      this.setState({
        from,
        to: decision.state,
        ...(decision.reason !== undefined ? { reason: decision.reason } : {}),
        ...(waitMs !== undefined ? { waitMs } : {}),
        ...(decision.exitCode !== undefined ? { exitCode: decision.exitCode } : {}),
      });
    }
    if (decision.state === 'ready' && from !== 'ready') this.onReady();
    if (waitMs !== undefined) this.scheduleRetry(waitMs);
    if (decision.open) this.openSocket();
    if (decision.exitCode !== undefined) {
      this.emit('fatal', { exitCode: decision.exitCode, reason: decision.reason ?? 'fatal' });
    }
  }

  private setState(change: RelayStateChange): void {
    this.current = change.to;
    this.emit('state', change);
    if (change.to !== 'ready') this.flushWaiter?.();
  }

  // --- socket ----------------------------------------------------------------------------------------------

  private openSocket(): void {
    const id = ++this.socketId;
    const live = () => id === this.socketId && this.socket !== undefined;
    let opened = false;
    let socket: GatewaySocket;
    try {
      socket = this.factory(this.options.url, { Authorization: `Bearer ${this.options.token}` });
    } catch (err) {
      // An invalid URL or similar: treat like a refused connection (the error text never holds the token).
      this.socket = undefined;
      void Promise.resolve().then(() => {
        if (id === this.socketId) this.apply({ kind: 'open_failed', detail: errorName(err) });
      });
      return;
    }
    this.socket = socket;
    socket.on('open', () => {
      if (!live()) return;
      opened = true;
      this.readyTimer = setTimeout(() => {
        this.readyTimer = undefined;
        if (live()) this.apply({ kind: 'ready_timeout' });
      }, this.timings.readyTimeoutMs);
    });
    socket.on('message', (data) => {
      if (live()) this.onMessage(data);
    });
    socket.on('pong', () => {
      if (live()) this.awaitingPong = false;
    });
    socket.on('error', (err) => {
      if (!live()) return;
      if (!opened) {
        const status = /Unexpected server response: (\d+)/.exec(err.message)?.[1];
        if (status === '401') this.apply({ kind: 'unauthorized' });
        else this.apply({ kind: 'open_failed', detail: status ? `HTTP ${status}` : errorName(err) });
      }
      // After open, `close` follows every error and drives the transition.
    });
    socket.on('close', (code) => {
      if (!live()) return;
      this.apply(opened ? { kind: 'closed', code } : { kind: 'open_failed', detail: `closed before open (code ${code})` });
    });
  }

  private closeSocket(): void {
    this.clearConnectionTimers();
    const socket = this.socket;
    this.socket = undefined;
    this.socketId += 1; // late callbacks from the closed socket are ignored
    this.inFlight = 0;
    try {
      socket?.terminate();
    } catch {
      // terminate on a socket that never connected can throw in some ws versions; nothing to clean up then.
    }
  }

  private onMessage(data: WebSocket.RawData): void {
    let frame: { type?: unknown; payload?: unknown; metadata?: { id?: unknown } } | undefined;
    try {
      const parsed: unknown = JSON.parse(data.toString());
      frame = parsed !== null && typeof parsed === 'object' ? (parsed as typeof frame) : undefined;
    } catch {
      frame = undefined;
    }
    if (!frame) {
      this.emit('inbound', { parsed: false });
      return;
    }
    const type = typeof frame.type === 'string' ? frame.type : undefined;
    if (type === 'connection.ready' && this.current === 'connecting') {
      const payload = (frame.payload ?? {}) as { user_id?: unknown; permissions?: unknown };
      const permissions = Array.isArray(payload.permissions)
        ? payload.permissions.filter((p): p is string => typeof p === 'string')
        : [];
      if (this.options.mode === 'inject' && !permissions.includes('event:inject')) {
        this.apply({ kind: 'ready_missing_permission' });
        return;
      }
      this.emit('ready', { ...(typeof payload.user_id === 'string' ? { userId: payload.user_id } : {}), permissions });
      this.apply({ kind: 'ready_ok' });
      return;
    }
    if (type === 'chat.error') {
      const id = typeof frame.metadata?.id === 'string' ? frame.metadata.id : undefined;
      const message = String((frame.payload as { message?: unknown } | undefined)?.message ?? 'unknown gateway error');
      const sentType = id !== undefined ? this.sentIds.get(id) : undefined;
      this.emit('gatewayError', {
        ...(id !== undefined ? { id } : {}),
        ...(sentType !== undefined ? { type: sentType } : {}),
        message,
        matched: sentType !== undefined,
      });
      return;
    }
    this.emit('inbound', { ...(type !== undefined ? { type } : {}), parsed: true });
  }

  // --- ready: liveness and sending -------------------------------------------------------------------------

  private onReady(): void {
    clearTimeout(this.readyTimer);
    this.readyTimer = undefined;
    this.awaitingPong = false;
    this.heartbeatTimer = setInterval(() => this.sendRaw(JSON.stringify({ type: 'heartbeat' })), this.timings.heartbeatIntervalMs);
    this.pingTimer = setInterval(() => this.onPingTick(), this.timings.pingIntervalMs);
    this.pump();
  }

  private onPingTick(): void {
    const socket = this.socket;
    if (this.current !== 'ready' || !socket) return;
    if (this.awaitingPong) {
      this.apply({ kind: 'dead_socket' });
      return;
    }
    this.awaitingPong = true;
    try {
      socket.ping();
    } catch {
      this.apply({ kind: 'dead_socket' });
    }
  }

  private sendRaw(data: string, onDone?: (err?: Error) => void): boolean {
    const socket = this.socket;
    if (this.current !== 'ready' || !socket || socket.readyState !== OPEN) return false;
    try {
      socket.send(data, (err) => onDone?.(err));
      return true;
    } catch (err) {
      onDone?.(err instanceof Error ? err : new Error(String(err)));
      return true;
    }
  }

  /** Send queued events while ready and the bucket allows; otherwise wait for the next token. */
  private pump(): void {
    if (this.sendTimer) return;
    while (this.current === 'ready' && this.fifo.size > 0) {
      if (!this.bucket.tryTake()) {
        this.sendTimer = setTimeout(() => {
          this.sendTimer = undefined;
          this.pump();
        }, Math.max(1, this.bucket.msUntilNext()));
        return;
      }
      const event = this.fifo.shift() as InternalEventV2;
      const ref: EventRef = { id: event.correlationId, type: event.type };
      let data: string;
      try {
        data = JSON.stringify(buildFrame(event, this.options.mode));
      } catch (err) {
        this.emit('sendFailed', { ...ref, error: errorName(err) });
        continue;
      }
      this.rememberSent(ref);
      const socketId = this.socketId;
      this.inFlight += 1;
      const handed = this.sendRaw(data, (err) => {
        if (socketId === this.socketId) this.inFlight -= 1;
        if (err) this.emit('sendFailed', { ...ref, error: errorName(err) });
        else this.emit('sent', ref);
        this.flushWaiter?.();
      });
      if (!handed) {
        this.inFlight -= 1;
        // The socket went away between the state check and the send: keep the event for the next connection.
        this.sentIds.delete(ref.id);
        this.requeueFront(event);
        return;
      }
    }
  }

  private requeueFront(event: InternalEventV2): void {
    const rest = this.fifo.toArray();
    while (this.fifo.shift() !== undefined);
    for (const e of [event, ...rest]) this.fifo.push(e);
  }

  private rememberSent(ref: EventRef): void {
    this.sentIds.set(ref.id, ref.type);
    if (this.sentIds.size > SENT_ID_MEMORY) {
      const oldest = this.sentIds.keys().next().value;
      if (oldest !== undefined) this.sentIds.delete(oldest);
    }
  }

  // --- timers ----------------------------------------------------------------------------------------------

  private scheduleRetry(ms: number): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.apply({ kind: 'retry' });
    }, ms);
  }

  private clearConnectionTimers(): void {
    clearTimeout(this.readyTimer);
    clearInterval(this.pingTimer);
    clearInterval(this.heartbeatTimer);
    clearTimeout(this.sendTimer);
    this.readyTimer = this.pingTimer = this.heartbeatTimer = this.sendTimer = undefined;
    this.awaitingPong = false;
  }

  private clearTimers(): void {
    this.clearConnectionTimers();
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }
}

/** Error code or name only: never the message, which could in theory echo request details. */
function errorName(err: unknown): string {
  const e = err as { code?: unknown; name?: unknown } | undefined;
  if (e && typeof e.code === 'string') return e.code;
  if (e && typeof e.name === 'string') return e.name;
  return 'error';
}
