/**
 * Soak check (sprint-3-88b7f0 BL-012, P-6): 60 s worth of telemetry at 20 frames/s (1 200 frames) from the mock
 * server through a real TelemetryClient, accelerated to a 2 ms interval (`--realtime` uses 50 ms, the game's
 * default). Fails unless every frame arrives once and in order, heap after GC grows less than 5 MB between
 * frame 200 and frame 1 200, and the frame context holds the same number of entries.
 *
 *   node --expose-gc dist/testing/soak-telemetry.js [--realtime]
 */
import { TelemetryClient, grpcStreamFactory } from '../telemetry/telemetry-client';
import { frameSequence } from './fixtures';
import { MockTelemetryServer } from './mock-telemetry-server';

const FRAMES = 1200;
const WARM_AT = 200;
const MAX_GROWTH_BYTES = 5 * 1024 * 1024;
const PASS = 'soak-passphrase';

function heapAfterGc(): number {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) throw new Error('run with node --expose-gc');
  gc();
  gc();
  return process.memoryUsage().heapUsed;
}

async function main(): Promise<number> {
  const realtime = process.argv.includes('--realtime');
  const intervalMs = realtime ? 50 : 2;
  const server = new MockTelemetryServer({
    passphrase: PASS,
    frames: frameSequence('on-foot-contract', FRAMES),
    intervalMs,
    defaultBehaviour: { silentAfterFrames: FRAMES },
  });
  await server.start();
  const client = new TelemetryClient({
    streamFactory: grpcStreamFactory({ endpoint: server.address, passphrase: PASS }),
    stallMs: 5000,
  });
  const started = Date.now();
  let received = 0;
  let outOfOrder = 0;
  let warmHeap = 0;
  let warmContext = 0;
  const result = await new Promise<{ heapGrowth: number; contextBefore: number; contextAfter: number }>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`timed out after ${received} frames`)), realtime ? 90_000 : 30_000);
    client.on('state', (s) => {
      if (s.to !== 'connecting' && s.to !== 'streaming') reject(new Error(`unexpected telemetry state ${s.to}`));
    });
    client.on('frame', (event) => {
      received += 1;
      if (event.sequence !== String(received)) outOfOrder += 1;
      if (received === WARM_AT) {
        warmHeap = heapAfterGc();
        warmContext = client.contextSize;
      }
      if (received === FRAMES) {
        clearTimeout(timeout);
        resolve({ heapGrowth: heapAfterGc() - warmHeap, contextBefore: warmContext, contextAfter: client.contextSize });
      }
    });
    client.start();
  }).finally(async () => {
    await client.stop();
    await server.stop();
  });

  const report = {
    frames: received,
    outOfOrder,
    seconds: (Date.now() - started) / 1000,
    heapGrowthMB: Number((result.heapGrowth / 1024 / 1024).toFixed(2)),
    contextEntries: [result.contextBefore, result.contextAfter],
  };
  process.stdout.write(`soak ${JSON.stringify(report)}\n`);
  const ok =
    received === FRAMES &&
    outOfOrder === 0 &&
    result.heapGrowth < MAX_GROWTH_BYTES &&
    result.contextBefore === result.contextAfter;
  return ok ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`soak failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
