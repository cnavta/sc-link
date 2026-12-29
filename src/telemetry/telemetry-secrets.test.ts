import { status } from '@grpc/grpc-js';
import { createLogger } from '../logging/logger';
import { emptyCounters } from '../logging/status-line';
import { CaptureStream } from '../testing/capture-stream';
import { FakeTelemetryTransport } from '../testing/fake-telemetry-transport';
import { loadFixture, withSequence } from '../testing/fixtures';
import { TelemetryClient } from './telemetry-client';
import { attachTelemetryLogging } from './telemetry-log';

// technical-architecture 7.3: neither secret appears in any log line or error in the telemetry paths.
const PASS = 'pp-SECRET-unit-7f3a';
const TOKEN = 'tok-SECRET-unit-91bc';

describe('telemetry paths never expose secrets (unit)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('every state path at debug level', async () => {
    const t = new FakeTelemetryTransport();
    const out = new CaptureStream();
    const logger = createLogger({ level: 'debug', secrets: [PASS, TOKEN], destination: out });
    const client = new TelemetryClient({ streamFactory: t.factory, stallMs: 5000, backoff: { random: () => 0.5 } });
    attachTelemetryLogging(client, logger, emptyCounters());
    client.start();
    t.last.cb.onStatus(status.UNAUTHENTICATED);
    jest.advanceTimersByTime(30_000);
    t.last.cb.onStatus(status.RESOURCE_EXHAUSTED);
    jest.advanceTimersByTime(2_000);
    t.last.cb.onStatus(status.UNAVAILABLE);
    jest.advanceTimersByTime(1_000);
    t.last.cb.onStatus(99);
    jest.advanceTimersByTime(2_000);
    t.last.cb.onFrame(withSequence(loadFixture('event-two'), 1));
    t.last.cb.onFrame(withSequence(loadFixture('event-two'), 1));
    jest.advanceTimersByTime(5_000); // stall
    jest.advanceTimersByTime(1);
    await client.stop();
    const states = out.records().map((r) => (r.telemetry as { state?: string } | undefined)?.state);
    expect(states).toEqual(expect.arrayContaining(['auth_failed', 'throttled', 'waiting_for_game', 'streaming', 'stalled', 'stopped']));
    expect(out.text).not.toContain(PASS);
    expect(out.text).not.toContain(TOKEN);
  });

  it('an error carrying the passphrase is scrubbed by the logger', () => {
    const out = new CaptureStream();
    const logger = createLogger({ level: 'debug', secrets: [PASS, TOKEN], destination: out });
    logger.error({ err: new Error(`grpc details: Bearer ${PASS}`), telemetry: { details: `Bearer ${PASS}` } }, `failed with ${PASS}`);
    expect(out.text).not.toContain(PASS);
  });

  it('errors thrown by the client contain no secret', () => {
    const t = new FakeTelemetryTransport();
    const client = new TelemetryClient({ streamFactory: t.factory, stallMs: 5000 });
    client.start();
    let message = '';
    try {
      client.start();
    } catch (err) {
      message = `${(err as Error).message} ${(err as Error).stack}`;
    }
    expect(message).not.toBe('');
    expect(message).not.toContain(PASS);
    void client.stop();
  });
});
