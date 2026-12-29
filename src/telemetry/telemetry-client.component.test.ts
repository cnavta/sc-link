import { status } from '@grpc/grpc-js';
import { frameSequence } from '../testing/fixtures';
import { MockTelemetryServer, type MockTelemetryServerOptions } from '../testing/mock-telemetry-server';
import { TelemetryClient, grpcStreamFactory, type FrameEvent, type StateChange } from './telemetry-client';
import type { TelemetryState } from './telemetry-state';

// Telemetry client against a real grpc-js mock GameTelemetryService on loopback (technical-architecture 7.1,
// 7.2). Waits are shortened through options (stall 150 ms, backoff 10-40 ms, fixed waits x0.002), never by
// patching time; tests wait on events, never on long sleeps.
const PASS = 'pp-SECRET-component';
const STALL_MS = 150;

interface Harness {
  server: MockTelemetryServer;
  client: TelemetryClient;
  states: StateChange[];
  frames: FrameEvent[];
  resends: number[];
  waitForState(state: TelemetryState, count?: number, timeoutMs?: number): Promise<void>;
  waitFor(predicate: () => boolean, timeoutMs?: number): Promise<void>;
}

let harness: Harness | undefined;

async function setup(server: MockTelemetryServerOptions, passphrase = PASS, endpoint?: string): Promise<Harness> {
  const mock = new MockTelemetryServer(server);
  await mock.start();
  const client = new TelemetryClient({
    streamFactory: grpcStreamFactory({ endpoint: endpoint ?? mock.address, passphrase }),
    stallMs: STALL_MS,
    backoff: { initialMs: 10, maxMs: 40 },
    fixedWaitScale: 0.002,
  });
  const states: StateChange[] = [];
  const frames: FrameEvent[] = [];
  const resends: number[] = [];
  client.on('state', (s) => states.push(s));
  client.on('frame', (f) => frames.push(f));
  client.on('resend', (r) => resends.push(r.droppedEvents));
  const waitFor = (predicate: () => boolean, timeoutMs = 3000) =>
    new Promise<void>((resolve, reject) => {
      const started = Date.now();
      const check = () => {
        if (predicate()) return resolve();
        if (Date.now() - started > timeoutMs) return reject(new Error('timed out waiting for condition'));
        setTimeout(check, 5);
      };
      check();
    });
  harness = {
    server: mock,
    client,
    states,
    frames,
    resends,
    waitFor,
    waitForState: (state, count = 1, timeoutMs) => waitFor(() => states.filter((s) => s.to === state).length >= count, timeoutMs),
  };
  return harness;
}

afterEach(async () => {
  if (!harness) return;
  await harness.client.stop();
  await harness.server.stop();
  harness = undefined;
});

const sessions = (frames: FrameEvent[]) => [...new Set(frames.map((f) => f.linkSessionId))];

describe('TelemetryClient against the mock telemetry server', () => {
  it('streams frames in order with the bearer passphrase', async () => {
    const h = await setup({ passphrase: PASS, frames: frameSequence('in-menu', 20), intervalMs: 2 });
    h.client.start();
    await h.waitFor(() => h.frames.length >= 20);
    const first = h.frames.filter((f) => f.linkSessionId === h.frames[0]!.linkSessionId);
    expect(first.map((f) => f.sequence)).toEqual(Array.from({ length: 20 }, (_, i) => String(i + 1)));
    expect(h.server.authorizations[0]).toBe(`Bearer ${PASS}`);
    expect(h.states.map((s) => s.to).slice(0, 2)).toEqual(['connecting', 'streaming']);
  });

  it('a wrong passphrase -> auth_failed, retried no sooner than the (scaled) 30 s wait', async () => {
    const h = await setup({ passphrase: PASS }, 'wrong-passphrase');
    const connectAt: number[] = [];
    h.server.on('connection', () => connectAt.push(Date.now()));
    h.client.start();
    await h.waitFor(() => connectAt.length >= 3);
    expect(h.states.filter((s) => s.to === 'auth_failed').length).toBeGreaterThanOrEqual(2);
    expect(h.states.find((s) => s.to === 'auth_failed')).toMatchObject({ code: status.UNAUTHENTICATED, waitMs: 60 });
    for (let i = 1; i < connectAt.length; i += 1) expect(connectAt[i]! - connectAt[i - 1]!).toBeGreaterThanOrEqual(55);
    expect(h.frames).toHaveLength(0);
  });

  it('RESOURCE_EXHAUSTED -> throttled, then streams', async () => {
    const h = await setup({ passphrase: PASS, behaviours: [{ failOnConnect: status.RESOURCE_EXHAUSTED }] });
    h.client.start();
    await h.waitForState('streaming');
    expect(h.states.map((s) => s.to)).toEqual(['connecting', 'throttled', 'connecting', 'streaming']);
  });

  it('game not running (nothing listening) -> waiting_for_game with backoff', async () => {
    const probe = new MockTelemetryServer({ passphrase: PASS });
    const port = await probe.start();
    await probe.stop();
    const h = await setup({ passphrase: PASS }, PASS, `127.0.0.1:${port}`);
    h.client.start();
    await h.waitForState('waiting_for_game', 3);
    const waits = h.states.filter((s) => s.to === 'waiting_for_game').map((s) => s.waitMs!);
    expect(waits[1]!).toBeGreaterThan(waits[0]!);
    expect(h.states.find((s) => s.to === 'waiting_for_game')?.code).toBe(status.UNAVAILABLE);
  });

  it('mid-stream UNAUTHENTICATED (passphrase regenerated) -> auth_failed', async () => {
    const h = await setup({ passphrase: PASS, intervalMs: 2 });
    h.client.start();
    await h.waitFor(() => h.frames.length >= 3);
    h.server.regeneratePassphrase('regenerated');
    await h.waitForState('auth_failed');
    expect(h.states.map((s) => s.to).slice(0, 3)).toEqual(['connecting', 'streaming', 'auth_failed']);
  });

  it('mid-stream UNAVAILABLE -> waiting_for_game -> reconnects with a new linkSessionId', async () => {
    const h = await setup({ passphrase: PASS, intervalMs: 2, behaviours: [{ failAfterFrames: 5 }] });
    h.client.start();
    await h.waitForState('streaming', 2);
    await h.waitFor(() => sessions(h.frames).length >= 2);
    expect(h.states.map((s) => s.to).slice(0, 5)).toEqual(['connecting', 'streaming', 'waiting_for_game', 'connecting', 'streaming']);
  });

  it('server restart -> reconnect with a new linkSessionId; the restarted sequence is not a resend', async () => {
    const h = await setup({ passphrase: PASS, intervalMs: 2 });
    h.client.start();
    await h.waitFor(() => h.frames.length >= 10);
    const before = h.client.linkSessionId;
    await h.server.restart();
    await h.waitFor(() => h.client.linkSessionId !== before && h.client.state === 'streaming');
    await h.waitFor(() => h.frames.filter((f) => f.linkSessionId === h.client.linkSessionId).length >= 3);
    const after = h.frames.filter((f) => f.linkSessionId === h.client.linkSessionId);
    expect(after[0]!.sequence).toBe('1');
    expect(h.resends).toEqual([]);
  });

  it('silence -> stalled -> reconnect', async () => {
    const h = await setup({ passphrase: PASS, intervalMs: 2, behaviours: [{ silentAfterFrames: 3 }] });
    h.client.start();
    await h.waitForState('stalled');
    await h.waitForState('streaming', 2);
    expect(h.states.map((s) => s.to).slice(0, 5)).toEqual(['connecting', 'streaming', 'stalled', 'connecting', 'streaming']);
    expect(sessions(h.frames).length).toBeGreaterThanOrEqual(2);
  });

  it('a call that opens but sends nothing -> stalled by the first-frame timeout (P-3)', async () => {
    const h = await setup({ passphrase: PASS, intervalMs: 2, behaviours: [{ silentAfterFrames: 0 }] });
    h.client.start();
    await h.waitForState('stalled');
    expect(h.states[1]).toMatchObject({ from: 'connecting', to: 'stalled' });
    await h.waitForState('streaming');
  });

  it('drops a repeated sequence and counts its events', async () => {
    const h = await setup({ passphrase: PASS, frames: frameSequence('event-two', 5), intervalMs: 2, behaviours: [{ repeatAt: 2 }] });
    h.client.start();
    await h.waitFor(() => h.frames.length >= 5);
    const first = h.frames.filter((f) => f.linkSessionId === h.frames[0]!.linkSessionId);
    expect(first.map((f) => f.sequence)).toEqual(['1', '2', '3', '4', '5']);
    expect(h.resends).toEqual([2]);
  });

  it('survives 20 connect/drop cycles and leaves no open call after stop()', async () => {
    const h = await setup({ passphrase: PASS, intervalMs: 2 });
    h.client.start();
    for (let i = 1; i <= 20; i += 1) {
      await h.waitForState('streaming', i);
      h.server.dropAll(i % 2 === 0 ? status.UNAVAILABLE : status.INTERNAL);
      await h.waitForState('waiting_for_game', i);
    }
    await h.waitForState('streaming', 21);
    expect(sessions(h.frames)).toHaveLength(21);
    await h.client.stop();
    await h.waitFor(() => h.server.activeCalls === 0);
    expect(h.client.state).toBe('stopped');
  });
});
