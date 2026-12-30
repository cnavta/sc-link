import * as grpc from '@grpc/grpc-js';
import type { TelemetryFrame } from '../telemetry/frame-types';
import { loadTelemetryProto } from '../telemetry/proto-loader';
import { frameSequence } from './fixtures';
import { MockTelemetryServer } from './mock-telemetry-server';

// Self-test of the mock telemetry server with a raw grpc-js client, one test per technical-architecture 7.2
// capability.
const PASS = 'mock-pass';

interface Outcome {
  frames: TelemetryFrame[];
  code: number;
}

function openRaw(address: string, passphrase: string | null) {
  const proto = loadTelemetryProto();
  const client = new grpc.Client(address, grpc.credentials.createInsecure());
  const md = new grpc.Metadata();
  if (passphrase !== null) md.set('authorization', `Bearer ${passphrase}`);
  const stream = client.makeServerStreamRequest<object, TelemetryFrame>(
    proto.streamPath,
    () => Buffer.alloc(0),
    (bytes) => proto.decodeFrame(bytes),
    {},
    md,
  );
  return { client, stream };
}

/** Reads until the call ends, or until `limit` frames (then cancels). */
function collect(address: string, passphrase: string | null, limit = Infinity): Promise<Outcome> {
  const { client, stream } = openRaw(address, passphrase);
  const frames: TelemetryFrame[] = [];
  return new Promise((resolve) => {
    let done = false;
    const finish = (code: number) => {
      if (done) return;
      done = true;
      client.close();
      resolve({ frames, code });
    };
    stream.on('data', (f: TelemetryFrame) => {
      frames.push(f);
      if (frames.length >= limit) {
        stream.cancel();
        finish(-1);
      }
    });
    stream.on('error', (e: grpc.ServiceError) => finish(e.code));
    stream.on('end', () => finish(grpc.status.OK));
  });
}

const seqs = (o: Outcome) => o.frames.map((f) => f.header?.sequence);

describe('MockTelemetryServer', () => {
  let server: MockTelemetryServer;
  afterEach(async () => server.stop());

  it('streams scripted frames in order at the interval and ends OK', async () => {
    server = new MockTelemetryServer({ passphrase: PASS, frames: frameSequence('in-menu', 5), intervalMs: 2 });
    await server.start();
    const out = await collect(server.address, PASS);
    expect(out.code).toBe(grpc.status.OK);
    expect(seqs(out)).toEqual(['1', '2', '3', '4', '5']);
    expect(server.authorizations).toEqual([`Bearer ${PASS}`]);
  });

  it('rejects a missing or wrong passphrase with UNAUTHENTICATED', async () => {
    server = new MockTelemetryServer({ passphrase: PASS });
    await server.start();
    expect((await collect(server.address, 'wrong')).code).toBe(grpc.status.UNAUTHENTICATED);
    expect((await collect(server.address, null)).code).toBe(grpc.status.UNAUTHENTICATED);
    expect(server.connections).toBe(2);
  });

  it.each([grpc.status.UNAUTHENTICATED, grpc.status.RESOURCE_EXHAUSTED, grpc.status.UNAVAILABLE])(
    'fails on connect with status %s',
    async (code) => {
      server = new MockTelemetryServer({ passphrase: PASS, behaviours: [{ failOnConnect: code }] });
      await server.start();
      const out = await collect(server.address, PASS);
      expect(out).toEqual({ frames: [], code });
    },
  );

  it.each([grpc.status.UNAUTHENTICATED, grpc.status.RESOURCE_EXHAUSTED, grpc.status.UNAVAILABLE])(
    'fails mid-stream with status %s after N frames',
    async (code) => {
      server = new MockTelemetryServer({ passphrase: PASS, intervalMs: 1, behaviours: [{ failAfterFrames: 3, failCode: code }] });
      await server.start();
      const out = await collect(server.address, PASS);
      expect(out.code).toBe(code);
      expect(out.frames).toHaveLength(3);
    },
  );

  it('goes silent after N frames and keeps the call open', async () => {
    server = new MockTelemetryServer({ passphrase: PASS, intervalMs: 1, behaviours: [{ silentAfterFrames: 2 }] });
    await server.start();
    const { client, stream } = openRaw(server.address, PASS);
    const got: TelemetryFrame[] = [];
    stream.on('data', (f: TelemetryFrame) => got.push(f));
    stream.on('error', () => undefined);
    await new Promise((r) => setTimeout(r, 60));
    expect(got).toHaveLength(2);
    expect(server.activeCalls).toBe(1);
    stream.cancel();
    client.close();
  });

  it('repeats a sequence once (resend)', async () => {
    server = new MockTelemetryServer({ passphrase: PASS, frames: frameSequence('in-menu', 4), intervalMs: 1, behaviours: [{ repeatAt: 1 }] });
    await server.start();
    expect(seqs(await collect(server.address, PASS))).toEqual(['1', '2', '2', '3', '4']);
  });

  it('sends a per-connection frame script, falling back to the server-wide frames (BL-001)', async () => {
    server = new MockTelemetryServer({
      passphrase: PASS,
      frames: frameSequence('in-menu', 2, 100),
      intervalMs: 1,
      behaviours: [{ frames: frameSequence('in-menu', 3, 1) }, { frames: frameSequence('in-menu', 2, 10) }],
    });
    await server.start();
    expect(seqs(await collect(server.address, PASS))).toEqual(['1', '2', '3']);
    expect(seqs(await collect(server.address, PASS))).toEqual(['10', '11']);
    expect(seqs(await collect(server.address, PASS))).toEqual(['100', '101']);
  });

  it('keeps a per-connection script across a stall reconnect: the next connection sends its own frames', async () => {
    server = new MockTelemetryServer({
      passphrase: PASS,
      intervalMs: 1,
      behaviours: [{ frames: frameSequence('in-menu', 4, 1), silentAfterFrames: 2 }, { frames: frameSequence('in-menu', 2, 50) }],
    });
    await server.start();
    const first = await collect(server.address, PASS, 2);
    expect(seqs(first)).toEqual(['1', '2']);
    expect(seqs(await collect(server.address, PASS))).toEqual(['50', '51']);
  });

  it('ends the stream cleanly after N frames', async () => {
    server = new MockTelemetryServer({ passphrase: PASS, intervalMs: 1, defaultBehaviour: { endAfterFrames: 2 } });
    await server.start();
    const out = await collect(server.address, PASS);
    expect(out.code).toBe(grpc.status.OK);
    expect(out.frames).toHaveLength(2);
  });

  it('continues the sequence across connections and restarts it on restart()', async () => {
    server = new MockTelemetryServer({ passphrase: PASS, intervalMs: 1 });
    await server.start();
    expect(seqs(await collect(server.address, PASS, 2))).toEqual(['1', '2']);
    const third = await collect(server.address, PASS, 1);
    expect(BigInt(third.frames[0]!.header!.sequence!)).toBeGreaterThan(2n);
    const port = server.port;
    await server.restart();
    expect(server.port).toBe(port);
    expect(seqs(await collect(server.address, PASS, 1))).toEqual(['1']);
  });

  it('ends open calls with UNAUTHENTICATED on regeneratePassphrase and accepts only the new one', async () => {
    server = new MockTelemetryServer({ passphrase: PASS, intervalMs: 2 });
    await server.start();
    const pending = collect(server.address, PASS);
    await new Promise((r) => server.once('frame', r));
    server.regeneratePassphrase('new-pass');
    expect((await pending).code).toBe(grpc.status.UNAUTHENTICATED);
    expect((await collect(server.address, PASS)).code).toBe(grpc.status.UNAUTHENTICATED);
    expect((await collect(server.address, 'new-pass', 1)).frames).toHaveLength(1);
  });

  it('dropAll ends open calls with UNAVAILABLE; stop() closes the port', async () => {
    server = new MockTelemetryServer({ passphrase: PASS, intervalMs: 2 });
    await server.start();
    const pending = collect(server.address, PASS);
    await new Promise((r) => server.once('frame', r));
    server.dropAll();
    expect((await pending).code).toBe(grpc.status.UNAVAILABLE);
    await server.stop();
    expect((await collect(server.address, PASS)).code).toBe(grpc.status.UNAVAILABLE);
  });
});
