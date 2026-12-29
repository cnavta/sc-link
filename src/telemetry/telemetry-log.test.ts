import { status } from '@grpc/grpc-js';
import { createLogger } from '../logging/logger';
import { emptyCounters } from '../logging/status-line';
import { CaptureStream } from '../testing/capture-stream';
import { FakeTelemetryTransport } from '../testing/fake-telemetry-transport';
import { loadFixture, withSequence } from '../testing/fixtures';
import { TelemetryClient } from './telemetry-client';
import { attachTelemetryLogging } from './telemetry-log';

const PASS = 'pp-SECRET-log';

function setup(level: 'info' | 'debug' = 'info') {
  const t = new FakeTelemetryTransport();
  const out = new CaptureStream();
  const logger = createLogger({ level, secrets: [PASS, 'tok-SECRET-log'], destination: out });
  const counters = emptyCounters();
  const client = new TelemetryClient({ streamFactory: t.factory, stallMs: 5000, backoff: { random: () => 0.5 } });
  attachTelemetryLogging(client, logger, counters);
  return { t, out, counters, client, msgs: () => out.records().map((r) => `${r.level}:${String(r.msg).split(':')[0]}`) };
}

describe('telemetry logging and counters', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('a 200-frame run at info logs only the state changes', async () => {
    const { t, out, client, counters } = setup();
    client.start();
    for (let i = 1; i <= 200; i += 1) t.last.cb.onFrame(withSequence(loadFixture('in-menu'), i));
    await client.stop();
    expect(out.records().map((r) => r.msg)).toEqual([
      expect.stringMatching(/^telemetry state connecting/),
      expect.stringMatching(/^telemetry state streaming/),
      expect.stringMatching(/^telemetry state stopped/),
    ]);
    expect(counters.frames).toBe(200);
  });

  it('logs an outage once, not once per retry attempt, with a hint naming all three causes', () => {
    const { t, out, client } = setup();
    client.start();
    // A closed port fails each attempt at once, so each retry follows the previous wait.
    for (const wait of [1000, 2000, 4000, 8000, 16000, 30000]) {
      t.last.cb.onStatus(status.UNAVAILABLE);
      jest.advanceTimersByTime(wait);
    }
    const waiting = out.records().filter((r) => String(r.msg).startsWith('telemetry state waiting_for_game'));
    expect(waiting).toHaveLength(1);
    expect(waiting[0]!.msg).toMatch(/not running.*Game Telemetry is off.*no telemetry passphrase/);
    expect(waiting[0]!.telemetry).toMatchObject({ state: 'waiting_for_game', code: 'UNAVAILABLE', retryInMs: 1000 });
    expect(out.records().filter((r) => String(r.msg).startsWith('telemetry state connecting'))).toHaveLength(1);
    void client.stop();
  });

  it('logs auth_failed as one error per episode, naming SC_TELEMETRY_PASSPHRASE but not its value', () => {
    const { t, out, client } = setup();
    client.start();
    for (let i = 0; i < 3; i += 1) {
      t.last.cb.onStatus(status.UNAUTHENTICATED);
      jest.advanceTimersByTime(30_000);
    }
    const errors = out.records().filter((r) => r.level === 50);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.msg).toContain('SC_TELEMETRY_PASSPHRASE');
    expect(out.text).not.toContain(PASS);
    // A new episode after a successful stream logs again.
    t.last.cb.onFrame(withSequence(loadFixture('in-menu'), 1));
    t.last.cb.onStatus(status.UNAUTHENTICATED);
    expect(out.records().filter((r) => r.level === 50)).toHaveLength(2);
    void client.stop();
  });

  it('reports an unknown code by name', () => {
    const { t, out, client } = setup();
    client.start();
    t.last.cb.onStatus(99);
    expect(out.records().find((r) => String(r.msg).startsWith('telemetry state waiting_for_game'))?.telemetry).toMatchObject({
      code: 'UNKNOWN_99',
    });
    void client.stop();
  });

  it('counts frames, events and resent events; frames are logged at debug only', () => {
    const { t, out, client, counters } = setup('debug');
    client.start();
    t.last.cb.onFrame(withSequence(loadFixture('event-two'), 1));
    t.last.cb.onFrame(withSequence(loadFixture('event-two'), 1));
    t.last.cb.onFrame(withSequence(loadFixture('event-actor-dead'), 2));
    expect(counters).toMatchObject({ frames: 3, eventsSeen: 3, droppedAsResend: 2 });
    const frameLines = out.records().filter((r) => String(r.msg).startsWith('telemetry frame') || String(r.msg).startsWith('telemetry resend'));
    expect(frameLines).toHaveLength(3);
    expect(frameLines.every((r) => r.level === 20)).toBe(true);
    void client.stop();
  });

  it('includes the linkSessionId when streaming starts', () => {
    const { t, out, client } = setup();
    client.start();
    t.last.cb.onFrame(withSequence(loadFixture('in-menu'), 1));
    const streaming = out.records().find((r) => String(r.msg).startsWith('telemetry state streaming'));
    expect((streaming?.telemetry as { linkSessionId?: string }).linkSessionId).toBe(client.linkSessionId);
    void client.stop();
  });
});
