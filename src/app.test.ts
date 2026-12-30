import { EventEmitter } from 'node:events';
import path from 'node:path';
import { CaptureStream } from './testing/capture-stream';
import { FakeTelemetryTransport } from './testing/fake-telemetry-transport';
import { fakeSocketFactory } from './testing/fake-gateway-socket';
import { loadFixture, loadSeries, withSequence } from './testing/fixtures';
import { startApp } from './app';
import type { InternalEventV2 } from './types/internal-event-v2';
import { internalEventV2Schema } from './types/internal-event-v2.schema';

const PASSPHRASE = 'pp-SECRET-entry-test';
const TOKEN = 'tok-SECRET-entry-test';
const WHITELIST = path.resolve(__dirname, '..', 'config', 'whitelist.yaml');

const validEnv = (): NodeJS.ProcessEnv => ({
  SC_TELEMETRY_PASSPHRASE: PASSPHRASE,
  BITBRAT_GATEWAY_URL: 'ws://localhost:3000/ws/v1',
  BITBRAT_API_TOKEN: TOKEN,
  SC_LINK_PLAYER_ID: 'player-1',
  SC_LINK_WHITELIST: WHITELIST,
});

function run(env: NodeJS.ProcessEnv) {
  const mapped: InternalEventV2[] = [];
  const transport = new FakeTelemetryTransport();
  const transportFor = jest.fn(() => transport.factory);
  const signals = new EventEmitter();
  const exit = jest.fn<void, [number]>();
  const errors: string[] = [];
  const out = new CaptureStream();
  const gateway = fakeSocketFactory();
  const app = startApp({
    env,
    cwd: '/nonexistent-cwd',
    envFile: null,
    signals: signals as unknown as { once(e: 'SIGINT' | 'SIGTERM', l: () => void): unknown },
    exit,
    writeError: (t) => errors.push(t),
    logDestination: out,
    telemetryTransport: transportFor,
    onEvent: (e) => mapped.push(e),
    gatewaySocketFactory: gateway.factory,
  });
  return { app, signals, exit, errors, out, transport, transportFor, mapped, gateway };
}

describe('startApp', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)('logs a redacted summary and exits 0 on %s', async (signal) => {
    const { app, signals, exit, out, errors } = run(validEnv());
    expect(exit).not.toHaveBeenCalled();
    const started = out.records().find((r) => r.msg === 'sc-link started');
    expect(started).toMatchObject({
      sdk: 'sc.game.telemetry.v1@sc-5.0.5',
      config: { telemetry: { passphrase: '[REDACTED]' }, gateway: { token: '[REDACTED]' } },
    });
    expect(started?.whitelist).toHaveLength(12);

    signals.emit(signal);
    await expect(app.stopped).resolves.toBe(0);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    expect(out.records().find((r) => r.msg === 'sc-link stopping')).toMatchObject({ signal });
    expect(errors).toEqual([]);
    expect(out.text).not.toContain(PASSPHRASE);
    expect(out.text).not.toContain(TOKEN);
  });

  it('shuts down once when a second signal arrives', async () => {
    const { app, signals, exit } = run(validEnv());
    signals.emit('SIGTERM');
    signals.emit('SIGINT');
    await app.stopped;
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('prints one aggregated config error and exits 1', async () => {
    const { app, exit, errors, out } = run({});
    await expect(app.stopped).resolves.toBe(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(
      'Missing required environment variables: SC_TELEMETRY_PASSPHRASE, BITBRAT_GATEWAY_URL, BITBRAT_API_TOKEN, SC_LINK_PLAYER_ID',
    );
    expect(out.lines).toEqual([]);
  });

  it('prints a whitelist error and exits 1 without leaking secrets', async () => {
    const { app, errors } = run({ ...validEnv(), SC_LINK_WHITELIST: '/nonexistent/whitelist.yaml' });
    await expect(app.stopped).resolves.toBe(1);
    expect(errors[0]).toContain('Whitelist file not found: /nonexistent/whitelist.yaml');
    expect(errors.join('')).not.toContain(PASSPHRASE);
    expect(errors.join('')).not.toContain(TOKEN);
  });

  it('logs config and whitelist warnings', async () => {
    const { app, signals, out } = run({ ...validEnv(), SC_TELEMETRY_ENDPOINT: '192.168.1.5:2942' });
    const warnings = out.records().filter((r) => r.level === 40);
    expect(warnings.map((w) => w.msg)).toEqual([expect.stringContaining('not loopback')]);
    signals.emit('SIGTERM');
    await app.stopped;
  });
});

describe('startApp telemetry wiring (P-2)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('starts the telemetry client after the startup summary and counts frames', async () => {
    const { app, signals, out, transport, transportFor } = run(validEnv());
    expect(transportFor).toHaveBeenCalledTimes(1);
    expect(transportFor.mock.calls[0]).toEqual([expect.objectContaining({ telemetry: expect.objectContaining({ stallMs: 5000 }) })]);
    expect(transport.calls).toHaveLength(1);
    const msgs = out.records().map((r) => String(r.msg));
    expect(msgs.findIndex((m) => m === 'sc-link started')).toBeLessThan(msgs.findIndex((m) => m.startsWith('telemetry state connecting')));
    transport.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), 1));
    expect(app.telemetry?.state).toBe('streaming');
    expect(app.counters).toMatchObject({ frames: 1, eventsSeen: 1 });
    signals.emit('SIGTERM');
    await app.stopped;
  });

  it.each(['SIGTERM', 'SIGINT'] as const)('%s stops the client, leaves no timers and exits 0', async (signal) => {
    const { app, signals, exit, transport } = run(validEnv());
    transport.last.cb.onFrame(withSequence(loadFixture('in-menu'), 1));
    signals.emit(signal);
    await expect(app.stopped).resolves.toBe(0);
    expect(exit).toHaveBeenCalledWith(0);
    expect(app.telemetry?.state).toBe('stopped');
    expect(app.relay?.state).toBe('stopped');
    expect(transport.open).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('a config error exits 1 without opening any telemetry connection', async () => {
    const { app, transportFor } = run({});
    await expect(app.stopped).resolves.toBe(1);
    expect(transportFor).not.toHaveBeenCalled();
    expect(app.telemetry).toBeUndefined();
  });
});

describe('startApp filter and mapper wiring (sprint-4-903354 P-1)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const ONLY_DEAD = path.resolve(__dirname, 'testing', 'fixtures', 'whitelist-only-dead.yaml');

  it('maps a whitelisted event and logs it at debug only', async () => {
    const { app, signals, out, transport, mapped } = run({ ...validEnv(), LOG_LEVEL: 'debug', SC_LINK_CHANNEL: 'org' });
    transport.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), 1));
    expect(mapped).toHaveLength(1);
    expect(internalEventV2Schema.safeParse(mapped[0]).success).toBe(true);
    expect(mapped[0]).toMatchObject({
      type: 'external.sc.actor.dead.v1',
      identity: { external: { id: 'player-1' } },
      ingress: { channel: 'org' },
    });
    const lines = out.records().filter((r) => r.msg === 'telemetry event mapped');
    expect(lines).toEqual([
      expect.objectContaining({ level: 20, event: { type: 'external.sc.actor.dead.v1', correlationId: mapped[0]!.correlationId } }),
    ]);
    signals.emit('SIGTERM');
    await app.stopped;
  });

  it('logs no mapped line at info', async () => {
    const { app, signals, out, transport, mapped } = run(validEnv());
    transport.last.cb.onFrame(withSequence(loadFixture('event-two'), 1));
    expect(mapped).toHaveLength(2);
    expect(out.records().filter((r) => r.msg === 'telemetry event mapped')).toEqual([]);
    signals.emit('SIGTERM');
    await app.stopped;
  });

  it('counts a non-whitelisted event as droppedByWhitelist', async () => {
    const { app, signals, transport, mapped } = run({ ...validEnv(), SC_LINK_WHITELIST: ONLY_DEAD });
    transport.last.cb.onFrame(withSequence(loadFixture('event-two'), 1));
    expect(mapped.map((e) => e.type)).toEqual(['external.sc.actor.dead.v1']);
    expect(app.counters).toMatchObject({ droppedByWhitelist: 1, mapErrors: 0 });
    signals.emit('SIGTERM');
    await app.stopped;
  });

  it('drops a resent frame before mapping', async () => {
    const { app, signals, transport, mapped } = run(validEnv());
    transport.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), 5));
    transport.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), 5));
    expect(mapped).toHaveLength(1);
    expect(app.counters).toMatchObject({ droppedAsResend: 1 });
    signals.emit('SIGTERM');
    await app.stopped;
  });

  it('a malformed frame is counted as a map error and the client keeps streaming', async () => {
    const { app, signals, transport, mapped } = run(validEnv());
    const frame = withSequence(loadFixture('event-actor-dead'), 6);
    delete frame.header!.gameTimeUnixMs;
    transport.last.cb.onFrame(frame);
    transport.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), 7));
    expect(mapped).toHaveLength(1);
    expect(app.counters?.mapErrors).toBe(1);
    expect(app.telemetry?.state).toBe('streaming');
    signals.emit('SIGTERM');
    await app.stopped;
  });
});

describe('startApp relay wiring (sprint-6-53fdd0 BL-003)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('builds the relay from config: URL as configured, bearer token', async () => {
    const { app, signals, gateway } = run(validEnv());
    expect(gateway.sockets).toHaveLength(1);
    expect(gateway.last().url).toBe('ws://localhost:3000/ws/v1');
    expect(gateway.last().headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
    expect(app.relay?.state).toBe('connecting');
    signals.emit('SIGTERM');
    await app.stopped;
  });

  it('queues a mapped event and sends it as event.inject.v2 once the gateway is ready', async () => {
    const { app, signals, transport, gateway, mapped, out } = run(validEnv());
    transport.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), 1));
    expect(app.relay?.queued).toBe(1);
    gateway.last().open();
    gateway.last().ready();
    const frames = gateway.last().frames();
    expect(frames).toEqual([expect.objectContaining({ type: 'event.inject.v2', metadata: expect.objectContaining({ id: mapped[0]!.correlationId }) })]);
    expect(app.counters?.relayed).toBe(1);
    expect(out.records().filter((r) => r.msg === 'event relayed')).toHaveLength(1);
    signals.emit('SIGTERM');
    await app.stopped;
  });

  it('frame mode sends a plain frame with no special permission', async () => {
    const { app, signals, transport, gateway } = run({ ...validEnv(), SC_LINK_GATEWAY_MODE: 'frame' });
    gateway.last().open();
    gateway.last().ready([]);
    transport.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), 1));
    expect(gateway.last().frames().map((f) => f.type)).toEqual(['external.sc.actor.dead.v1']);
    signals.emit('SIGTERM');
    await app.stopped;
  });

  it('relay fatal (inject mode without event:inject): one error, telemetry stopped, exit 1 (P-4)', async () => {
    const { app, exit, gateway, out, transport } = run(validEnv());
    gateway.last().open();
    gateway.last().ready(['chat']);
    await expect(app.stopped).resolves.toBe(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(out.records().filter((r) => r.level === 50).map((r) => r.msg)).toEqual([expect.stringContaining('gateway state fatal')]);
    expect(app.telemetry?.state).toBe('stopped');
    expect(transport.open).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
    expect(out.text).not.toContain(TOKEN);
  });
});

describe('startApp graceful shutdown (sprint-6-53fdd0 BL-004)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const settle = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };

  it('stops telemetry, then flushes for at most 2 s, then closes the socket, then exits 0', async () => {
    const { app, signals, exit } = run(validEnv());
    const order: string[] = [];
    const telemetryStop = app.telemetry!.stop.bind(app.telemetry);
    const relayFlush = app.relay!.flush.bind(app.relay);
    const relayStop = app.relay!.stop.bind(app.relay);
    jest.spyOn(app.telemetry!, 'stop').mockImplementation(() => (order.push('telemetry.stop'), telemetryStop()));
    const flush = jest.spyOn(app.relay!, 'flush').mockImplementation((ms) => (order.push('relay.flush'), relayFlush(ms)));
    jest.spyOn(app.relay!, 'stop').mockImplementation(() => (order.push('relay.stop'), relayStop()));
    exit.mockImplementation(() => order.push('exit'));
    signals.emit('SIGTERM');
    await app.stopped;
    expect(order).toEqual(['telemetry.stop', 'relay.flush', 'relay.stop', 'exit']);
    expect(flush).toHaveBeenCalledWith(2_000);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('delivers queued events during the flush when the gateway is ready', async () => {
    const { app, signals, transport, gateway, out } = run({ ...validEnv(), SC_LINK_MAX_EVENTS_PER_SEC: '1' });
    gateway.last().open();
    gateway.last().ready();
    transport.last.cb.onFrame(withSequence(loadFixture('event-two'), 1));
    expect(gateway.last().frames()).toHaveLength(1);
    signals.emit('SIGTERM');
    await settle();
    jest.advanceTimersByTime(1_000);
    await expect(app.stopped).resolves.toBe(0);
    expect(gateway.last().frames().filter((f) => f.type === 'event.inject.v2')).toHaveLength(2);
    expect(out.records().find((r) => r.msg === 'shutdown: queued events delivered')).toMatchObject({ flushed: 1 });
  });

  it('with a gateway that is not ready, does not wait for it and warns with the number of events left', async () => {
    const { app, signals, transport, out } = run(validEnv());
    transport.last.cb.onFrame(withSequence(loadFixture('event-two'), 1));
    signals.emit('SIGTERM');
    await expect(app.stopped).resolves.toBe(0);
    const warn = out.records().filter((r) => r.level === 40 && String(r.msg).startsWith('shutdown:'));
    expect(warn).toEqual([expect.objectContaining({ left: 2, flushed: 0 })]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('caps the flush at 2 s while the gateway is ready but slow', async () => {
    const { app, signals, transport, gateway, out } = run({ ...validEnv(), SC_LINK_MAX_EVENTS_PER_SEC: '1' });
    gateway.last().open();
    gateway.last().ready();
    for (let seq = 1; seq <= 5; seq += 1) transport.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), seq));
    let stoppedAt: number | undefined;
    const start = Date.now();
    void app.stopped.then(() => (stoppedAt = Date.now()));
    signals.emit('SIGTERM');
    await settle();
    jest.advanceTimersByTime(1_999);
    await settle();
    expect(stoppedAt).toBeUndefined();
    jest.advanceTimersByTime(1);
    await settle();
    await app.stopped;
    expect(stoppedAt! - start).toBe(2_000);
    const warn = out.records().find((r) => String(r.msg).startsWith('shutdown:') && r.level === 40);
    // 1 sent at once, at most two more while flushing at 1/s: the rest is reported as left.
    expect(warn!.left as number).toBeGreaterThanOrEqual(2);
    expect((warn!.left as number) + (warn!.flushed as number)).toBe(4);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('ignores a second signal while stopping and exits once with 0', async () => {
    const { app, signals, exit, transport, gateway } = run(validEnv());
    gateway.last().open();
    gateway.last().ready();
    transport.last.cb.onFrame(withSequence(loadFixture('event-two'), 1));
    signals.emit('SIGTERM');
    signals.emit('SIGINT');
    await settle();
    jest.advanceTimersByTime(2_000);
    await expect(app.stopped).resolves.toBe(0);
    expect(exit).toHaveBeenCalledTimes(1);
  });
});

describe('startApp status line (sprint-6-53fdd0 BL-005)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const statusLines = (out: CaptureStream) => out.records().filter((r) => String(r.msg).startsWith('status '));

  it('logs the status line at info every 60 s with both states, uptime and every counter', async () => {
    const { app, signals, out, transport } = run(validEnv());
    transport.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), 1));
    jest.advanceTimersByTime(59_999);
    expect(statusLines(out)).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(statusLines(out)).toHaveLength(1);
    const [first] = statusLines(out);
    expect(first).toMatchObject({
      level: 30,
      status: {
        // The states as they were at the 60 s tick (no timer ran since).
        telemetry: app.telemetry!.state,
        gateway: app.relay!.state,
        uptimeSec: 60,
        frames: 1,
        eventsSeen: 1,
        derived: 0,
        relayed: 0,
        droppedByWhitelist: 0,
        mapErrors: 0,
        droppedAsResend: 0,
        droppedByBuffer: 0,
        gatewayErrors: 0,
      },
    });
    expect(String(first!.msg)).toContain('frames=1 events=1 derived=0 relayed=0');
    jest.advanceTimersByTime(60_000);
    expect(statusLines(out)).toHaveLength(2);
    signals.emit('SIGTERM');
    await app.stopped;
  });

  it('logs one final status line when stopping on a signal, then no more', async () => {
    const { app, signals, out } = run(validEnv());
    signals.emit('SIGTERM');
    await app.stopped;
    const finals = out.records().filter((r) => String(r.msg).startsWith('final status '));
    expect(finals).toEqual([expect.objectContaining({ level: 30, final: true, status: expect.objectContaining({ telemetry: 'stopped', gateway: 'stopped' }) })]);
    jest.advanceTimersByTime(120_000);
    expect(statusLines(out)).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('logs the final status line on relay fatal too', async () => {
    const { app, gateway, out } = run(validEnv());
    gateway.last().open();
    gateway.last().ready([]);
    await expect(app.stopped).resolves.toBe(1);
    expect(out.records().filter((r) => String(r.msg).startsWith('final status '))).toHaveLength(1);
  });

  it('accepts a shorter interval for tests', async () => {
    const out = new CaptureStream();
    const signals = new EventEmitter();
    const transport = new FakeTelemetryTransport();
    const app = startApp({
      env: validEnv(),
      cwd: '/nonexistent-cwd',
      envFile: null,
      signals: signals as unknown as { once(e: 'SIGINT' | 'SIGTERM', l: () => void): unknown },
      exit: () => undefined,
      writeError: () => undefined,
      logDestination: out,
      telemetryTransport: () => transport.factory,
      gatewaySocketFactory: fakeSocketFactory().factory,
      statusIntervalMs: 1_000,
    });
    jest.advanceTimersByTime(3_000);
    expect(statusLines(out)).toHaveLength(3);
    signals.emit('SIGTERM');
    await app.stopped;
  });
});

describe('startApp derived events (sprint-7-648e35 BL-012)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('relays a whitelisted derived event after the frames that confirm it and counts it', async () => {
    const { app, signals, transport, mapped } = run(validEnv());
    for (const frame of loadSeries('quantum-jump').frames) transport.last.cb.onFrame(frame);
    expect(mapped.map((e) => e.type)).toEqual(['external.sc.quantum.started.v1', 'external.sc.quantum.ended.v1']);
    expect(app.relay!.queued).toBe(2);
    expect(app.counters).toMatchObject({ derived: 2, droppedByWhitelist: 0 });
    signals.emit('SIGTERM');
    await app.stopped;
  });
});
