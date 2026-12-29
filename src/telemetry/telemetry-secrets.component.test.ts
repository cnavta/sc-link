import { status } from '@grpc/grpc-js';
import { createLogger } from '../logging/logger';
import { emptyCounters } from '../logging/status-line';
import { CaptureStream } from '../testing/capture-stream';
import { MockTelemetryServer } from '../testing/mock-telemetry-server';
import { TelemetryClient, grpcStreamFactory } from './telemetry-client';
import { attachTelemetryLogging } from './telemetry-log';

// technical-architecture 7.3 over real gRPC: server status details that contain the passphrase, a wrong
// passphrase, throttling, unavailability, an unknown code, a stall and stop. Nothing secret reaches the logs.
const PASS = 'pp-SECRET-component-5d21';
const TOKEN = 'tok-SECRET-component-0e77';

it('no telemetry error path exposes the passphrase or the token', async () => {
  const server = new MockTelemetryServer({
    passphrase: PASS,
    intervalMs: 2,
    behaviours: [
      { failOnConnect: status.RESOURCE_EXHAUSTED, failDetails: `rejected Bearer ${PASS}` },
      { failOnConnect: status.UNAVAILABLE, failDetails: `no game for ${PASS}` },
      { failAfterFrames: 2, failCode: status.INTERNAL, failDetails: `internal ${PASS}` },
      { silentAfterFrames: 2 },
    ],
  });
  await server.start();
  const out = new CaptureStream();
  const logger = createLogger({ level: 'debug', secrets: [PASS, TOKEN], destination: out });
  const client = new TelemetryClient({
    streamFactory: grpcStreamFactory({ endpoint: server.address, passphrase: PASS }),
    stallMs: 100,
    backoff: { initialMs: 5, maxMs: 20 },
    fixedWaitScale: 0.002,
  });
  attachTelemetryLogging(client, logger, emptyCounters());
  const seen = new Set<string>();
  client.on('state', (s) => seen.add(s.to));
  client.start();
  await new Promise<void>((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (['throttled', 'waiting_for_game', 'stalled'].every((s) => seen.has(s)) && client.state === 'streaming') return resolve();
      if (Date.now() - started > 4000) return reject(new Error(`timed out; seen ${[...seen].join(',')}`));
      setTimeout(check, 5);
    };
    check();
  });
  server.regeneratePassphrase('another-one');
  await new Promise<void>((resolve) => client.once('state', () => resolve()));
  await client.stop();
  await server.stop();
  expect(seen.has('auth_failed')).toBe(true);
  expect(out.text.length).toBeGreaterThan(0);
  expect(out.text).not.toContain(PASS);
  expect(out.text).not.toContain(TOKEN);
});
