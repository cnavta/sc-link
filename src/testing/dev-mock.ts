/**
 * End-to-end check (technical-architecture 7.1, sprint-6-53fdd0 BL-007, BL-008, P-5): the real built sc-link process
 * (`dist/index.js`) between the mock telemetry server and the mock api-gateway, driven through a scripted
 * scenario. Prints one line per step and exits non-zero if any check fails or the run exceeds 60 s.
 *
 *   npm run dev:mock                   # build, then run the scenario
 *   node dist/testing/dev-mock.js --break=whitelist
 *       # deliberately broken run: sc-link gets a whitelist that also allows the type the scenario treats as
 *       # non-whitelisted, so the "never relay a non-whitelisted type" check must fail (exit 1)
 *
 * Scenario (execution-plan 8.1):
 *   1. gateway up, sc-link started, game absent        → gateway ready, telemetry waiting_for_game
 *   2. game starts; connection 1 sends one event of each whitelisted type, one non-whitelisted (respawned), one
 *      unknown type and one resent frame, then goes silent
 *   3. the five whitelisted events reach the gateway in order, with the 4.6 shape
 *   3b. telemetry stall → connection 2 streams the dev-mock-derived series (sprint-7-648e35 BL-013): every derived
 *      rule fires once; the five whitelisted derived events arrive in table order with rawPayload.derived and a
 *      change block, and fuel.low (left off the scenario whitelist) never arrives
 *   4. telemetry stall → reconnect; as connection 3 opens the gateway drops every socket, so its two events wait in
 *      the FIFO and arrive after the gateway reconnect
 *   5. connection 3 goes silent → stall → connection 4 streams in-menu frames only
 *   6. SIGTERM → exit 0, final status line counters match
 *   7. whole run: nothing else reached the gateway, no id repeats, neither secret in any output
 *
 * Test support only: never imported by production code.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TelemetryFrame } from '../telemetry/frame-types';
import { internalEventV2Schema } from '../types/internal-event-v2.schema';
import { loadFixture, loadSeries, withSequence } from './fixtures';
import { MockGateway } from './mock-gateway';
import { MockTelemetryServer } from './mock-telemetry-server';

const ROOT = path.resolve(__dirname, '..', '..');
const ENTRY = path.join(ROOT, 'dist', 'index.js');
const PLAYER_ID = 'dev-mock-player';
const OVERALL_TIMEOUT_MS = 60_000;
const STALL_MS = 800;
const FRAME_INTERVAL_MS = 20;

/** The scenario's whitelist: every type except respawned, which plays the non-whitelisted type. */
const WHITELISTED = [
  'external.sc.actor.spawned.v1',
  'external.sc.seat.entered.v1',
  'external.sc.seat.left.v1',
  'external.sc.actor.downed.v1',
  'external.sc.actor.dead.v1',
];
const NOT_WHITELISTED = 'external.sc.actor.respawned.v1';

/** Derived types the scenario whitelists, in the order connection 2 makes them fire (sprint-7-648e35 BL-013). */
const DERIVED_WHITELISTED = [
  'external.sc.location.changed.v1',
  'external.sc.quantum.started.v1',
  'external.sc.quantum.ended.v1',
  'external.sc.objective.completed.v1',
  'external.sc.missile.incoming.v1',
];
/** The derived type the scenario leaves off its whitelist. */
const DERIVED_NOT_WHITELISTED = 'external.sc.fuel.low.v1';
/** Native events plus derived events that must reach the gateway before the gateway drop. */
const BEFORE_DROP = WHITELISTED.length + DERIVED_WHITELISTED.length;

interface LogRecord {
  level?: number;
  msg?: string;
  [key: string]: unknown;
}

interface InjectedEvent {
  type?: string;
  correlationId?: string;
  identity?: { external?: { id?: string } };
  payload?: { kind?: string; change?: unknown; [key: string]: unknown };
  externalEvent?: { rawPayload?: { derived?: { rule?: string; change?: unknown }; event?: unknown; [key: string]: unknown } };
}

class CheckFailed extends Error {}

const failures: string[] = [];
function check(ok: boolean, what: string): void {
  if (ok) {
    console.log(`   ✓ ${what}`);
  } else {
    console.log(`   ✗ ${what}`);
    failures.push(what);
  }
}

/** Like check, but stops the scenario: later steps make no sense without it. */
function must(ok: boolean, what: string): void {
  check(ok, what);
  if (!ok) throw new CheckFailed(what);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

async function waitUntil(predicate: () => boolean, timeoutMs: number, what: string): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      console.log(`   … timed out after ${timeoutMs} ms waiting for ${what}`);
      return false;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  return true;
}

/** The sc-link child process with its captured output. */
class ScLink {
  stdout = '';
  stderr = '';
  exitCode: number | null | undefined;
  private readonly child: ChildProcess;
  readonly exited: Promise<number | null>;

  constructor(cwd: string) {
    this.child = spawn(process.execPath, [ENTRY], {
      cwd,
      env: { PATH: process.env.PATH ?? '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child.stdout?.on('data', (d: Buffer) => (this.stdout += d.toString()));
    this.child.stderr?.on('data', (d: Buffer) => (this.stderr += d.toString()));
    this.exited = new Promise((resolve) =>
      this.child.on('exit', (code) => {
        this.exitCode = code;
        resolve(code);
      }),
    );
  }

  records(): LogRecord[] {
    return this.stdout
      .split('\n')
      .filter((l) => l.trim().startsWith('{'))
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as LogRecord];
        } catch {
          return [];
        }
      });
  }

  logged(prefix: string): boolean {
    return this.records().some((r) => String(r.msg ?? '').startsWith(prefix));
  }

  count(prefix: string): number {
    return this.records().filter((r) => String(r.msg ?? '').startsWith(prefix)).length;
  }

  kill(signal: NodeJS.Signals): void {
    if (this.exitCode === undefined) this.child.kill(signal);
  }
}

function eventFrame(fixture: string, sequence: number): TelemetryFrame {
  return withSequence(loadFixture(fixture), sequence);
}

/** event-unknown-type carries an unknown enum number and an actor.dead event; keep only the unknown one. */
function unknownTypeFrame(sequence: number): TelemetryFrame {
  const frame = eventFrame('event-unknown-type', sequence);
  const list = frame.events?.events ?? [];
  frame.events = { events: list.filter((e) => (e as { type?: unknown }).type === 99) } as typeof frame.events;
  return frame;
}

function injected(gateway: MockGateway): { connection: number; event: InjectedEvent; id?: string }[] {
  return gateway.received.flatMap((r) =>
    r.frame?.type === 'event.inject.v2'
      ? [{ connection: r.connection, event: (r.frame.payload as { event: InjectedEvent }).event, ...(r.frame.metadata?.id ? { id: r.frame.metadata.id } : {}) }]
      : [],
  );
}

async function scenario(work: string, broken: boolean): Promise<void> {
  const passphrase = `devmock-pass-${randomBytes(8).toString('hex')}`;
  const token = `devmock-token-${randomBytes(8).toString('hex')}`;
  const gamePort = await freePort();
  const gateway = new MockGateway({ token });
  await gateway.start();

  // Connection 1: one event of each whitelisted type, a non-whitelisted one, an unknown type and a resend.
  const conn1 = [
    eventFrame('in-menu', 1),
    eventFrame('event-actor-spawn', 2),
    eventFrame('event-actor-enter-seat', 3),
    eventFrame('event-actor-leave-seat', 4),
    unknownTypeFrame(5),
    eventFrame('event-actor-downed', 6),
    eventFrame('event-actor-dead', 7), // sent twice (resend, repeatAt 6)
    eventFrame('event-actor-respawn', 8), // not whitelisted in this scenario
    eventFrame('in-menu', 9),
  ];
  // Connection 2: the derived series; each rule fires once (location, quantum x2, objective, fuel, missile).
  const derivedFrames = loadSeries('dev-mock-derived').frames;
  // Connection 3 (sent while the gateway is down): two more whitelisted events.
  const conn3 = [eventFrame('in-menu', 1), eventFrame('event-actor-dead', 2), eventFrame('event-actor-spawn', 3), eventFrame('in-menu', 4)];
  const telemetry = new MockTelemetryServer({
    passphrase,
    intervalMs: FRAME_INTERVAL_MS,
    behaviours: [
      { frames: conn1, repeatAt: 6, silentAfterFrames: conn1.length },
      { frames: derivedFrames, silentAfterFrames: derivedFrames.length },
      { frames: conn3, silentAfterFrames: conn3.length },
    ],
    // Connection 4 and later: the default endless in-menu stream.
  });
  telemetry.on('connection', (n: number) => {
    // As connection 3 opens, the gateway drops: its events are queued until the relay reconnects (backoff 1 s).
    if (n === 3) gateway.dropAll();
  });

  const whitelist = path.join(work, 'whitelist.yaml');
  const allowed = broken
    ? [...WHITELISTED, ...DERIVED_WHITELISTED, NOT_WHITELISTED, DERIVED_NOT_WHITELISTED]
    : [...WHITELISTED, ...DERIVED_WHITELISTED];
  writeFileSync(whitelist, `events:\n${allowed.map((t) => `  - ${t}\n`).join('')}`);
  writeFileSync(
    path.join(work, '.env'),
    [
      `SC_TELEMETRY_ENDPOINT=127.0.0.1:${gamePort}`,
      `SC_TELEMETRY_PASSPHRASE=${passphrase}`,
      `SC_TELEMETRY_STALL_MS=${STALL_MS}`,
      `BITBRAT_GATEWAY_URL=${gateway.url}`,
      `BITBRAT_API_TOKEN=${token}`,
      `SC_LINK_PLAYER_ID=${PLAYER_ID}`,
      `SC_LINK_WHITELIST=${whitelist}`,
      'SC_LINK_MAX_EVENTS_PER_SEC=50',
      'LOG_LEVEL=info',
      '',
    ].join('\n'),
  );

  const link = new ScLink(work);
  try {
    console.log('1. gateway up, sc-link started, game absent');
    must(await waitUntil(() => link.logged('sc-link started'), 10_000, 'startup'), 'sc-link started');
    must(await waitUntil(() => link.logged('telemetry state waiting_for_game'), 10_000, 'waiting_for_game'), 'telemetry waiting_for_game');
    must(await waitUntil(() => link.logged('gateway state ready'), 10_000, 'gateway ready'), 'gateway ready');

    console.log('2. game starts: connection 1 streams the scripted events');
    await telemetry.start(gamePort);
    must(await waitUntil(() => link.logged('telemetry state streaming'), 15_000, 'streaming'), 'telemetry streaming');

    console.log('3. whitelisted events reach the gateway in order');
    await waitUntil(() => injected(gateway).length >= WHITELISTED.length, 10_000, 'five events');
    const first = injected(gateway).slice(0, WHITELISTED.length);
    check(JSON.stringify(first.map((f) => f.event.type)) === JSON.stringify(WHITELISTED), `types in stream order: ${first.map((f) => f.event.type).join(', ')}`);
    check(first.every((f) => internalEventV2Schema.safeParse(f.event).success), 'every event valid against the InternalEventV2 schema');
    check(
      first.every((f) => f.event.identity?.external?.id === PLAYER_ID && f.event.payload !== undefined && f.event.externalEvent?.rawPayload !== undefined),
      'every event has identity.external.id, payload and externalEvent.rawPayload (4.6)',
    );
    check(first.every((f) => f.id === f.event.correlationId), 'metadata.id = correlationId');

    console.log('3b. telemetry stall; connection 2 streams the derived series');
    must(await waitUntil(() => link.count('telemetry state stalled') >= 1, 10_000, 'stalled'), 'telemetry stalled');
    await waitUntil(() => injected(gateway).length >= BEFORE_DROP, 10_000, 'five derived events');
    const derived = injected(gateway).slice(WHITELISTED.length, BEFORE_DROP);
    check(
      JSON.stringify(derived.map((f) => f.event.type)) === JSON.stringify(DERIVED_WHITELISTED),
      `derived types in table order: ${derived.map((f) => f.event.type).join(', ')}`,
    );
    check(derived.every((f) => internalEventV2Schema.safeParse(f.event).success), 'every derived event valid against the InternalEventV2 schema');
    check(
      derived.every((f) => {
        const raw = f.event.externalEvent?.rawPayload;
        return (
          f.event.identity?.external?.id === PLAYER_ID &&
          f.event.payload?.change !== undefined &&
          raw?.derived?.rule === f.event.payload?.kind &&
          raw?.event === undefined &&
          f.id === f.event.correlationId
        );
      }),
      'every derived event has payload.change, rawPayload.derived (no rawPayload.event) and metadata.id = correlationId',
    );

    console.log('4. telemetry stall, then the gateway drops while connection 3 sends two events');
    must(await waitUntil(() => link.count('telemetry state stalled') >= 2, 10_000, 'second stall'), 'telemetry stalled again');
    must(await waitUntil(() => link.logged('gateway state waiting_for_gateway'), 10_000, 'gateway drop'), 'gateway waiting_for_gateway after the drop');
    await waitUntil(() => link.count('gateway state ready') >= 2, 15_000, 'gateway reconnect');
    check(link.count('gateway state ready') >= 2, 'gateway ready again');
    await waitUntil(() => injected(gateway).length >= BEFORE_DROP + 2, 10_000, 'queued events');
    const later = injected(gateway).slice(BEFORE_DROP);
    check(
      JSON.stringify(later.map((f) => f.event.type)) === JSON.stringify(['external.sc.actor.dead.v1', 'external.sc.actor.spawned.v1']),
      `events queued during the drop arrive in order after the reconnect: ${later.map((f) => f.event.type).join(', ')}`,
    );
    check(later.length > 0 && later.every((f) => f.connection >= 1), 'they arrived on the new gateway connection');

    console.log('5. connection 3 stalls; connection 4 streams in-menu frames');
    await waitUntil(() => telemetry.connections >= 4 && link.count('telemetry state streaming') >= 4, 15_000, 'connection 4');
    check(telemetry.connections >= 4, `telemetry reconnected (${telemetry.connections} connections)`);

    console.log('6. SIGTERM');
    const stopAt = Date.now();
    link.kill('SIGTERM');
    const code = await Promise.race([link.exited, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 5_000))]);
    check(code === 0, `exit code 0 (got ${String(code)})`);
    check(Date.now() - stopAt < 3_000, `stopped within 3 s (${Date.now() - stopAt} ms)`);
    const final = link.records().find((r) => String(r.msg ?? '').startsWith('final status '));
    const status = (final?.status ?? {}) as Record<string, number>;
    check(final !== undefined, 'final status line logged');
    check(status.relayed === BEFORE_DROP + 2, `relayed = ${BEFORE_DROP + 2} (got ${status.relayed})`);
    check(status.derived === DERIVED_WHITELISTED.length + 1, `derived = ${DERIVED_WHITELISTED.length + 1} (got ${status.derived})`);
    check((status.droppedAsResend ?? 0) >= 1, `droppedAsResend >= 1 (got ${status.droppedAsResend})`);
    check((status.droppedByWhitelist ?? 0) >= 2, `droppedByWhitelist >= 2, one native and one derived (got ${status.droppedByWhitelist})`);
    check(status.droppedByBuffer === 0 && status.gatewayErrors === 0 && status.mapErrors === 0, 'no buffer drops, gateway errors or map errors');

    console.log('7. whole run');
    const all = injected(gateway);
    check(all.length === BEFORE_DROP + 2, `exactly ${BEFORE_DROP + 2} events reached the gateway (got ${all.length})`);
    check(
      all.every((f) => f.event.type !== undefined && [...WHITELISTED, ...DERIVED_WHITELISTED].includes(f.event.type)),
      'no non-whitelisted (native or derived) or unknown type reached the gateway',
    );
    check(!all.some((f) => f.event.type === DERIVED_NOT_WHITELISTED), `${DERIVED_NOT_WHITELISTED} (not whitelisted) never arrived`);
    check(new Set(all.map((f) => f.id)).size === all.length, 'no metadata.id repeats (the resend never arrived)');
    check(gateway.received.every((r) => r.frame?.type === 'heartbeat' || r.frame?.type === 'event.inject.v2'), 'nothing but heartbeats and event.inject.v2 frames');
    const output = link.stdout + link.stderr;
    check(!output.includes(passphrase) && !output.includes(token), 'neither secret appears in stdout or stderr');
  } finally {
    link.kill('SIGKILL');
    await link.exited;
    await telemetry.stop();
    await gateway.close();
  }
}

async function main(): Promise<number> {
  const broken = process.argv.includes('--break=whitelist');
  const work = mkdtempSync(path.join(tmpdir(), 'sc-link-dev-mock-'));
  const timer = setTimeout(() => {
    console.log(`✗ dev:mock timed out after ${OVERALL_TIMEOUT_MS / 1000} s`);
    process.exit(2);
  }, OVERALL_TIMEOUT_MS);
  try {
    await scenario(work, broken);
  } catch (err) {
    if (!(err instanceof CheckFailed)) {
      console.log(`✗ dev:mock crashed: ${err instanceof Error ? err.message : String(err)}`);
      failures.push('crash');
    }
  } finally {
    clearTimeout(timer);
    rmSync(work, { recursive: true, force: true });
  }
  if (failures.length > 0) {
    console.log(`❌ dev:mock failed ${failures.length} check(s)${broken ? ' (deliberately broken run)' : ''}`);
    return 1;
  }
  console.log('✅ dev:mock passed');
  return 0;
}

void main().then((code) => process.exit(code));
