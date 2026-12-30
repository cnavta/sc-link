import { EventEmitter } from 'node:events';
import type { GatewaySocket, SocketFactory } from '../relay/gateway-client';

/**
 * In-memory stand-in for a `ws` WebSocket, for relay unit tests with fake timers (exact heartbeat, ping, ready
 * timeout and retry timings). Component tests use the real `ws` client against src/testing/mock-gateway.ts.
 * Test support only.
 */
export class FakeGatewaySocket extends EventEmitter implements GatewaySocket {
  readyState = 0;
  readonly sent: string[] = [];
  pings = 0;
  terminated = false;
  /** When set, send() reports this error through its callback. */
  sendError: Error | undefined;

  constructor(
    readonly url: string,
    readonly headers: Record<string, string>,
  ) {
    super();
  }

  send(data: string, cb: (err?: Error) => void): void {
    this.sent.push(data);
    cb(this.sendError);
  }

  ping(): void {
    this.pings += 1;
  }

  terminate(): void {
    this.terminated = true;
    this.readyState = 3;
  }

  // --- driving the socket from a test ---

  open(): void {
    this.readyState = 1;
    this.emit('open');
  }

  ready(permissions: string[] = ['event:inject']): void {
    this.message({ type: 'connection.ready', payload: { user_id: 'owner', permissions }, metadata: {} });
  }

  message(frame: unknown): void {
    this.emit('message', Buffer.from(typeof frame === 'string' ? frame : JSON.stringify(frame)));
  }

  pong(): void {
    this.emit('pong');
  }

  /** Fail before open, as ws does for an HTTP response other than 101. */
  rejectUpgrade(status: number): void {
    this.emit('error', new Error(`Unexpected server response: ${status}`));
    this.emit('close', 1006);
  }

  fail(code = 'ECONNREFUSED'): void {
    const err = Object.assign(new Error(`connect ${code} 127.0.0.1:1`), { code });
    this.emit('error', err);
    this.emit('close', 1006);
  }

  drop(code = 1006): void {
    this.readyState = 3;
    this.emit('close', code);
  }

  /** Parsed frames sent, heartbeats included. */
  frames(): { type?: string; metadata?: { id?: string } }[] {
    return this.sent.map((s) => JSON.parse(s) as { type?: string; metadata?: { id?: string } });
  }
}

/** A socket factory that records every socket it creates. */
export function fakeSocketFactory(): { factory: SocketFactory; sockets: FakeGatewaySocket[]; last(): FakeGatewaySocket } {
  const sockets: FakeGatewaySocket[] = [];
  return {
    sockets,
    factory: (url, headers) => {
      const s = new FakeGatewaySocket(url, headers);
      sockets.push(s);
      return s;
    },
    last: () => {
      const s = sockets[sockets.length - 1];
      if (!s) throw new Error('no socket created yet');
      return s;
    },
  };
}
