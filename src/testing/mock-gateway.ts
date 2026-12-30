import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';

/**
 * Mock BitBrat api-gateway (technical-architecture 7.2). A real `ws` server on 127.0.0.1 behind an `http`
 * server, mirroring BitBrat `src/apps/api-gateway.ts` at `ee2c386`:
 *
 * - upgrades only on `/ws/v1`; a missing or wrong `Authorization: Bearer` token gets `HTTP/1.1 401 Unauthorized`
 *   and a destroyed socket (any other path is destroyed without a response);
 * - sends `{type:'connection.ready', payload:{user_id, permissions}, metadata:{timestamp}}` first;
 * - ignores `{type:'heartbeat'}`; answers a frame it rejects with
 *   `{type:'chat.error', payload:{message}, metadata:{timestamp, id?}}` echoing `metadata.id` (error-frame.ts);
 * - rejects `event.inject.v2` without `event:inject` like `ingress.ts` does.
 *
 * On top of that it records every frame and upgrade request, and can drop sockets, stop answering pings, hold
 * back connection.ready, send arbitrary frames and fail chosen ids. Test support only: never imported by
 * production code.
 */
export interface MockGatewayOptions {
  /** The bearer token the gateway accepts. */
  token: string;
  /** `connection.ready` permissions. Default `['event:inject']`. */
  permissions?: string[];
  /** Connection user id in `connection.ready` (BitBrat: the token owner's uid). Default `sc-link-owner`. */
  userId?: string;
  /** Do not send connection.ready (to exercise the client's ready timeout). Default false. */
  withholdReady?: boolean;
}

export interface UpgradeRecord {
  url: string;
  headers: http.IncomingHttpHeaders;
  accepted: boolean;
}

export interface ReceivedFrame {
  /** Index of the connection (0-based, accepted connections only) the frame arrived on. */
  connection: number;
  raw: string;
  /** Parsed JSON, or undefined if the data didn't parse. */
  frame?: { type?: string; payload?: unknown; metadata?: { id?: string; timestamp?: string } };
}

export class MockGateway extends EventEmitter {
  private readonly http: http.Server;
  private readonly wss: WebSocketServer;
  private readonly sockets = new Set<WebSocket>();
  private readonly failIds = new Map<string, string>();
  private pingsAnswered = true;

  token: string;
  permissions: string[];
  userId: string;
  withholdReady: boolean;

  /** Every upgrade request on any path, in order. */
  readonly upgrades: UpgradeRecord[] = [];
  /** Every data frame received (heartbeats included), in order. */
  readonly received: ReceivedFrame[] = [];
  /** Accepted connections so far. */
  connections = 0;
  /** Pings received across all sockets. */
  pings = 0;

  constructor(options: MockGatewayOptions) {
    super();
    this.token = options.token;
    this.permissions = options.permissions ?? ['event:inject'];
    this.userId = options.userId ?? 'sc-link-owner';
    this.withholdReady = options.withholdReady ?? false;
    this.http = http.createServer((_req, res) => {
      res.writeHead(404).end();
    });
    // autoPong off so the mock can stop answering pings on command (dead-socket tests).
    this.wss = new WebSocketServer({ noServer: true, autoPong: false });
    this.http.on('upgrade', (req, socket, head) => {
      const pathname = new URL(req.url ?? '', 'http://mock').pathname;
      const auth = req.headers['authorization'];
      const accepted = pathname === '/ws/v1' && auth === `Bearer ${this.token}`;
      this.upgrades.push({ url: req.url ?? '', headers: req.headers, accepted });
      if (pathname !== '/ws/v1') {
        socket.destroy();
        return;
      }
      if (!accepted) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        this.emit('rejected');
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws));
    });
  }

  private onConnection(ws: WebSocket): void {
    const index = this.connections;
    this.connections += 1;
    this.sockets.add(ws);
    ws.on('close', () => this.sockets.delete(ws));
    ws.on('error', () => undefined);
    ws.on('ping', (data) => {
      this.pings += 1;
      if (this.pingsAnswered) ws.pong(data);
    });
    if (!this.withholdReady) {
      this.sendTo(ws, {
        type: 'connection.ready',
        payload: { user_id: this.userId, permissions: [...this.permissions] },
        metadata: { timestamp: new Date().toISOString() },
      });
    }
    ws.on('message', (data) => {
      const raw = data.toString();
      let frame: ReceivedFrame['frame'];
      try {
        frame = JSON.parse(raw) as ReceivedFrame['frame'];
      } catch {
        frame = undefined;
      }
      const record: ReceivedFrame = { connection: index, raw, ...(frame !== undefined ? { frame } : {}) };
      this.received.push(record);
      this.emit('frame', record);
      if (!frame || frame.type === 'heartbeat') return;
      const id = typeof frame.metadata?.id === 'string' ? frame.metadata.id : undefined;
      let error: string | undefined;
      if (frame.type === 'event.inject.v2' && !this.permissions.includes('event:inject')) {
        error = 'Permission denied: event.inject.v2 requires "event:inject" permission.';
      } else if (id !== undefined && this.failIds.has(id)) {
        error = this.failIds.get(id);
      }
      if (error !== undefined) {
        this.sendTo(ws, {
          type: 'chat.error',
          payload: { message: error },
          metadata: { timestamp: new Date().toISOString(), ...(id !== undefined ? { id } : {}) },
        });
      }
    });
    this.emit('connection', index);
  }

  private sendTo(ws: WebSocket, frame: unknown): void {
    if (ws.readyState === ws.OPEN) ws.send(typeof frame === 'string' ? frame : JSON.stringify(frame));
  }

  /** Listen on 127.0.0.1; port 0 (default) picks a free port. A fixed port lets a test bring a gateway back. */
  async start(port = 0): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.http.once('error', reject);
      this.http.listen(port, '127.0.0.1', () => {
        this.http.off('error', reject);
        resolve();
      });
    });
    return this.port;
  }

  get port(): number {
    return (this.http.address() as AddressInfo).port;
  }

  /** `ws://127.0.0.1:<port>/ws/v1`. */
  get url(): string {
    return `ws://127.0.0.1:${this.port}/ws/v1`;
  }

  /** Open sockets right now. */
  get openSockets(): number {
    return this.sockets.size;
  }

  /** Answer the frame with this metadata.id with chat.error carrying `message`. */
  failId(id: string, message = 'Invalid message frame'): void {
    this.failIds.set(id, message);
  }

  /** Stop (or resume) answering WS pings on every socket, as a hung gateway would. */
  answerPings(answer: boolean): void {
    this.pingsAnswered = answer;
  }

  /** Send a frame (object or raw string) to every open socket. */
  sendRaw(frame: unknown): void {
    for (const ws of this.sockets) this.sendTo(ws, frame);
  }

  /** Abruptly drop every open socket (no close handshake). */
  dropAll(): void {
    for (const ws of this.sockets) ws.terminate();
  }

  /** Non-heartbeat frames parsed as JSON, in order. */
  dataFrames(): NonNullable<ReceivedFrame['frame']>[] {
    return this.received.flatMap((r) => (r.frame && r.frame.type !== 'heartbeat' ? [r.frame] : []));
  }

  /** Ids (metadata.id) of the non-heartbeat frames, in order. */
  receivedIds(): string[] {
    return this.dataFrames().flatMap((f) => (typeof f.metadata?.id === 'string' ? [f.metadata.id] : []));
  }

  /** Resolves once `predicate()` holds, checking after each frame/connection and every 5 ms. */
  async waitFor(predicate: () => boolean, timeoutMs = 3_000, what = 'condition'): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(`mock gateway: timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  async close(): Promise<void> {
    for (const ws of this.sockets) ws.terminate();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    await new Promise<void>((resolve) => {
      this.http.close(() => resolve());
      this.http.closeAllConnections();
    });
  }
}
