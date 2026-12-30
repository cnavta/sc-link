import { EventEmitter } from 'node:events';
import path from 'node:path';
import { startApp, type AppDeps } from './app';
import { CaptureStream } from './testing/capture-stream';
import { FakeTelemetryTransport } from './testing/fake-telemetry-transport';
import { loadFixture, withSequence } from './testing/fixtures';
import { MockGateway } from './testing/mock-gateway';
import { internalEventV2Schema } from './types/internal-event-v2.schema';

// The wired pipeline in-process (sprint-6-53fdd0 BL-003): fake telemetry frames in, the real ws client out to the
// mock api-gateway on a loopback ephemeral port.
const PASSPHRASE = 'pp-SECRET-app-component';
const TOKEN = 'tok-SECRET-app-component';
const WHITELIST = path.resolve(__dirname, '..', 'config', 'whitelist.yaml');

let gateway: MockGateway;

function run(env: Partial<NodeJS.ProcessEnv> = {}) {
  const transport = new FakeTelemetryTransport();
  const signals = new EventEmitter();
  const out = new CaptureStream();
  const exit = jest.fn<void, [number]>();
  const deps: AppDeps = {
    env: {
      SC_TELEMETRY_PASSPHRASE: PASSPHRASE,
      BITBRAT_GATEWAY_URL: gateway.url,
      BITBRAT_API_TOKEN: TOKEN,
      SC_LINK_PLAYER_ID: 'player-1',
      SC_LINK_WHITELIST: WHITELIST,
      ...env,
    },
    cwd: '/nonexistent-cwd',
    envFile: null,
    signals: signals as unknown as AppDeps['signals'],
    exit,
    writeError: () => undefined,
    logDestination: out,
    telemetryTransport: () => transport.factory,
  };
  const app = startApp(deps);
  return { app, signals, out, exit, transport };
}

describe('sc-link pipeline against the mock gateway (BL-003)', () => {
  afterEach(async () => gateway.close());

  it('relays a whitelisted event as event.inject.v2 with the bearer token and no userId query', async () => {
    gateway = new MockGateway({ token: TOKEN });
    await gateway.start();
    const { app, signals, transport, out } = run();
    await gateway.waitFor(() => gateway.connections === 1, 3_000, 'connection');
    transport.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), 1));
    transport.last.cb.onFrame(withSequence(loadFixture('event-unknown-type'), 2));
    await gateway.waitFor(() => gateway.dataFrames().length >= 1, 3_000, 'one frame');
    const [frame] = gateway.dataFrames();
    expect(frame?.type).toBe('event.inject.v2');
    const event = (frame?.payload as { event: unknown }).event;
    expect(internalEventV2Schema.safeParse(event).success).toBe(true);
    expect(event).toMatchObject({ type: 'external.sc.actor.dead.v1', identity: { external: { id: 'player-1' } } });
    expect(gateway.upgrades[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(gateway.upgrades[0]?.url).toBe('/ws/v1');
    // event-unknown-type also carries an actor.dead event; it is still paced in the FIFO, so the shutdown flush
    // delivers it (BL-004). The unknown type never leaves sc-link.
    signals.emit('SIGTERM');
    await expect(app.stopped).resolves.toBe(0);
    await gateway.waitFor(() => gateway.dataFrames().length >= 2, 3_000, 'flushed frame');
    const types = gateway.dataFrames().map((f) => (f.payload as { event: { type: string } }).event.type);
    expect(types).toEqual(['external.sc.actor.dead.v1', 'external.sc.actor.dead.v1']);
    expect(app.counters).toMatchObject({ relayed: 2 });
    expect(out.text).not.toContain(TOKEN);
    expect(out.text).not.toContain(PASSPHRASE);
  });

  it('frame mode sends a plain frame to a gateway that grants no permission', async () => {
    gateway = new MockGateway({ token: TOKEN, permissions: [] });
    await gateway.start();
    const { app, signals, transport } = run({ SC_LINK_GATEWAY_MODE: 'frame' });
    await gateway.waitFor(() => gateway.connections === 1, 3_000, 'connection');
    transport.last.cb.onFrame(withSequence(loadFixture('event-actor-spawn'), 1));
    await gateway.waitFor(() => gateway.dataFrames().length >= 1, 3_000, 'one frame');
    expect(gateway.dataFrames()[0]).toMatchObject({ type: 'external.sc.actor.spawned.v1', payload: { playerId: 'player-1' } });
    signals.emit('SIGTERM');
    await expect(app.stopped).resolves.toBe(0);
  });

  it('inject mode against a token without event:inject exits 1 (P-4)', async () => {
    gateway = new MockGateway({ token: TOKEN, permissions: ['chat'] });
    await gateway.start();
    const { app, exit } = run();
    await expect(app.stopped).resolves.toBe(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(gateway.dataFrames()).toEqual([]);
  });
});
