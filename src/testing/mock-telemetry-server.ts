import { EventEmitter } from 'node:events';
import * as grpc from '@grpc/grpc-js';
import type { TelemetryFrame } from '../telemetry/frame-types';
import { loadTelemetryProto } from '../telemetry/proto-loader';
import { loadFixture, withSequence } from './fixtures';

/**
 * Mock `GameTelemetryService` (technical-architecture 7.2). A real grpc-js server on 127.0.0.1 that serves
 * the vendored protos, checks `authorization: Bearer <passphrase>`, streams scripted frames and can fail,
 * stall, resend or restart on command. Test support only: never imported by production code.
 */
export interface ConnectionBehaviour {
  /** End the call with this status before sending any frame. */
  failOnConnect?: grpc.status;
  /** End the call with `failCode` after this many frames. */
  failAfterFrames?: number;
  failCode?: grpc.status;
  /** Status details for scripted failures (to check that details never leak into sc-link's output). */
  failDetails?: string;
  /** Stop sending (keep the call open) after this many frames. 0 = silent from the start. */
  silentAfterFrames?: number;
  /** End the call cleanly (status OK) after this many frames. */
  endAfterFrames?: number;
  /** Send the frame at this index again right after it (same sequence), once. */
  repeatAt?: number;
  /**
   * Frames for this connection only, instead of the server-wide `frames` (sprint-6-53fdd0 BL-001), so a scenario can
   * send different events before and after a reconnect.
   */
  frames?: TelemetryFrame[];
}

export interface MockTelemetryServerOptions {
  passphrase: string;
  /** Frames to send, in order, on each connection. Default: an endless in-menu frame stream. */
  frames?: TelemetryFrame[];
  /** Milliseconds between frames. Default 5. */
  intervalMs?: number;
  /** Behaviour for each connection, in order; later connections use `defaultBehaviour`. */
  behaviours?: ConnectionBehaviour[];
  defaultBehaviour?: ConnectionBehaviour;
}

interface ActiveCall {
  call: grpc.ServerWritableStream<unknown, TelemetryFrame>;
  timer?: NodeJS.Timeout;
}

export class MockTelemetryServer extends EventEmitter {
  private server: grpc.Server | undefined;
  private boundPort = 0;
  private passphrase: string;
  private readonly frames: TelemetryFrame[] | undefined;
  private readonly intervalMs: number;
  private readonly behaviours: ConnectionBehaviour[];
  private defaultBehaviour: ConnectionBehaviour;
  private readonly active = new Set<ActiveCall>();
  /** Game frame counter: continues across connections, starts over on `restart()` (a new game run). */
  private nextSequence = 1n;

  /** Number of calls received (accepted or not). */
  connections = 0;
  /** `authorization` metadata value of each call, in order. */
  readonly authorizations: string[] = [];
  /** Frames written, across all calls. */
  framesSent = 0;

  constructor(options: MockTelemetryServerOptions) {
    super();
    this.passphrase = options.passphrase;
    this.frames = options.frames;
    this.intervalMs = options.intervalMs ?? 5;
    this.behaviours = [...(options.behaviours ?? [])];
    this.defaultBehaviour = options.defaultBehaviour ?? {};
  }

  get port(): number {
    return this.boundPort;
  }

  get address(): string {
    return `127.0.0.1:${this.boundPort}`;
  }

  get activeCalls(): number {
    return this.active.size;
  }

  /** Binds 127.0.0.1 (port 0 = ephemeral) and resolves with the port. */
  async start(port = this.boundPort): Promise<number> {
    const proto = loadTelemetryProto();
    const server = new grpc.Server();
    server.addService(proto.service, {
      TelemetryStream: (call: grpc.ServerWritableStream<unknown, TelemetryFrame>) => this.onCall(call),
    });
    this.boundPort = await new Promise<number>((resolve, reject) =>
      server.bindAsync(`127.0.0.1:${port}`, grpc.ServerCredentials.createInsecure(), (err, bound) =>
        err ? reject(err) : resolve(bound),
      ),
    );
    this.server = server;
    return this.boundPort;
  }

  /** Stops the server, dropping open calls; the port can be reused by `start()`. */
  async stop(): Promise<void> {
    for (const entry of this.active) clearInterval(entry.timer);
    this.active.clear();
    const server = this.server;
    this.server = undefined;
    if (server) server.forceShutdown();
  }

  /** Simulates the game restarting: drop every call, start again on the same port, sequence from 1. */
  async restart(): Promise<void> {
    await this.stop();
    this.nextSequence = 1n;
    await this.start(this.boundPort);
  }

  /** Simulates "Regenerate passphrase": open calls end with UNAUTHENTICATED; new calls need `next`. */
  regeneratePassphrase(next: string): void {
    this.passphrase = next;
    for (const entry of [...this.active]) this.finish(entry, grpc.status.UNAUTHENTICATED, 'passphrase changed');
  }

  /** Behaviour for connections after the scripted ones. */
  setDefaultBehaviour(behaviour: ConnectionBehaviour): void {
    this.defaultBehaviour = behaviour;
  }

  /** Queue a behaviour for an upcoming connection. */
  queueBehaviour(behaviour: ConnectionBehaviour): void {
    this.behaviours.push(behaviour);
  }

  /** Ends every open call with the given status (default UNAVAILABLE). */
  dropAll(code: grpc.status = grpc.status.UNAVAILABLE): void {
    for (const entry of [...this.active]) this.finish(entry, code, 'dropped by test');
  }

  private onCall(call: grpc.ServerWritableStream<unknown, TelemetryFrame>): void {
    this.connections += 1;
    const auth = call.metadata.get('authorization')[0];
    this.authorizations.push(typeof auth === 'string' ? auth : '');
    const behaviour = this.behaviours.shift() ?? this.defaultBehaviour;
    const entry: ActiveCall = { call };
    this.active.add(entry);
    call.on('cancelled', () => this.release(entry));
    call.on('error', () => this.release(entry));
    this.emit('connection', this.connections);

    if (auth !== `Bearer ${this.passphrase}`) {
      this.finish(entry, grpc.status.UNAUTHENTICATED, 'missing or wrong passphrase');
      return;
    }
    if (behaviour.failOnConnect !== undefined) {
      this.finish(entry, behaviour.failOnConnect, behaviour.failDetails ?? 'scripted failure on connect');
      return;
    }

    let index = 0;
    let repeated = false;
    const tick = () => {
      if (!this.active.has(entry)) return;
      if (behaviour.failAfterFrames !== undefined && index >= behaviour.failAfterFrames) {
        this.finish(entry, behaviour.failCode ?? grpc.status.UNAVAILABLE, behaviour.failDetails ?? 'scripted failure mid-stream');
        return;
      }
      if (behaviour.endAfterFrames !== undefined && index >= behaviour.endAfterFrames) {
        this.finish(entry, grpc.status.OK);
        return;
      }
      if (behaviour.silentAfterFrames !== undefined && index >= behaviour.silentAfterFrames) {
        clearInterval(entry.timer);
        entry.timer = undefined;
        return;
      }
      const frame = this.frameAt(index, behaviour.frames);
      if (!frame) {
        this.finish(entry, grpc.status.OK);
        return;
      }
      this.write(entry, frame);
      if (behaviour.repeatAt === index && !repeated) {
        repeated = true;
        this.write(entry, frame);
      }
      index += 1;
    };
    entry.timer = setInterval(tick, this.intervalMs);
    tick();
  }

  private frameAt(index: number, perConnection?: TelemetryFrame[]): TelemetryFrame | undefined {
    const script = perConnection ?? this.frames;
    if (script) {
      const frame = script[index];
      return frame ? frame : undefined;
    }
    const frame = withSequence(loadFixture('in-menu'), this.nextSequence);
    this.nextSequence += 1n;
    return frame;
  }

  private write(entry: ActiveCall, frame: TelemetryFrame): void {
    entry.call.write(frame);
    this.framesSent += 1;
    this.emit('frame', frame);
  }

  private finish(entry: ActiveCall, code: grpc.status, details = ''): void {
    if (!this.active.has(entry)) return;
    this.release(entry);
    if (code === grpc.status.OK) {
      entry.call.end();
    } else {
      entry.call.emit('error', { code, details, metadata: new grpc.Metadata() } as grpc.ServiceError);
    }
  }

  private release(entry: ActiveCall): void {
    clearInterval(entry.timer);
    entry.timer = undefined;
    this.active.delete(entry);
  }
}
