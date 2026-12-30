import type { DestinationStream } from 'pino';
import { v4 as uuidv4 } from 'uuid';
import { ConfigError, loadConfig } from './config/load-config';
import { WhitelistError, loadWhitelist } from './config/whitelist';
import { createLogger } from './logging/logger';
import type { Config } from './config/schema';
import { emptyCounters, formatStatusLine, type StatusCounters } from './logging/status-line';
import { TelemetryClient, grpcStreamFactory, type StreamFactory } from './telemetry/telemetry-client';
import { attachTelemetryLogging } from './telemetry/telemetry-log';
import { SDK_SCHEMA_VERSION } from './telemetry/sdk-version';
import { processFrame } from './filter/frame-processor';
import { DerivedState } from './derive/derived-state';
import { GatewayRelay, wsSocketFactory, type RelayTimings, type SocketFactory } from './relay/gateway-client';
import { attachRelayLogging } from './relay/relay-log';
import type { InternalEventV2 } from './types/internal-event-v2';

export { SDK_SCHEMA_VERSION } from './telemetry/sdk-version';

type Signal = 'SIGINT' | 'SIGTERM';
/** Longest the shutdown waits for queued events to reach the gateway (technical-architecture 5, entry row). */
export const SHUTDOWN_FLUSH_MS = 2_000;
/** Status line period (technical-architecture 5.4). */
export const STATUS_INTERVAL_MS = 60_000;
const SHUTDOWN_SIGNALS: Signal[] = ['SIGINT', 'SIGTERM'];

export interface AppDeps {
  env: NodeJS.ProcessEnv;
  cwd: string;
  /** `.env` path; defaults to `<cwd>/.env`. `null` skips it. */
  envFile?: string | null;
  /** Where to listen for SIGINT/SIGTERM (the process in production). */
  signals: { once(event: Signal, listener: () => void): unknown };
  exit(code: number): void;
  /** Plain-text output for errors raised before the logger exists. */
  writeError(text: string): void;
  /** Logger destination; defaults to stdout. */
  logDestination?: DestinationStream;
  /** Telemetry transport; defaults to gRPC to SC_TELEMETRY_ENDPOINT. Tests inject a fake. */
  telemetryTransport?: (config: Config) => StreamFactory;
  /** Also receives every mapped event, after it is queued for the relay (tests). */
  onEvent?: (event: InternalEventV2) => void;
  /** Gateway socket factory; defaults to a `ws` WebSocket. Tests inject a fake. */
  gatewaySocketFactory?: SocketFactory;
  /** Shorter relay waits for tests; defaults are the technical-architecture 5.3 values. */
  relayTimings?: Partial<RelayTimings>;
  /** Status line period for tests; defaults to STATUS_INTERVAL_MS (no env var, sprint-6-53fdd0 P-2). */
  statusIntervalMs?: number;
}

export interface RunningApp {
  /** Resolves with the exit code once the app has shut down. */
  stopped: Promise<number>;
  /** The telemetry client, once config has loaded. */
  telemetry?: TelemetryClient;
  /** The gateway relay, once config has loaded. */
  relay?: GatewayRelay;
  /** Status-line counters since start. */
  counters?: StatusCounters;
}

/**
 * sc-link entry logic (technical-architecture 5, entry row): load and validate config and whitelist, log a
 * redacted startup summary, then run the pipeline telemetry client → frame context → filter → mapper → FIFO →
 * gateway relay until SIGINT or SIGTERM (exit 0) or until the relay reports `fatal` (exit 1, sprint-6-53fdd0 P-4).
 * A config or whitelist problem prints one message and exits 1 without opening any connection.
 */
export function startApp(deps: AppDeps): RunningApp {
  let resolveStopped!: (code: number) => void;
  const stopped = new Promise<number>((resolve) => {
    resolveStopped = resolve;
  });
  const finish = (code: number) => {
    resolveStopped(code);
    deps.exit(code);
  };

  let loaded: ReturnType<typeof loadConfig>;
  let whitelist: ReturnType<typeof loadWhitelist>;
  try {
    loaded = loadConfig({ env: deps.env, cwd: deps.cwd, envFile: deps.envFile });
    whitelist = loadWhitelist(loaded.config.link.whitelistPath);
  } catch (err) {
    if (err instanceof ConfigError || err instanceof WhitelistError) {
      deps.writeError(`sc-link: ${err.message}\n`);
    } else {
      // Unexpected: config may not have loaded, so no secret is known to scrub; print only the error type.
      deps.writeError(`sc-link: failed to start (${(err as Error)?.name ?? 'unknown error'})\n`);
    }
    finish(1);
    return { stopped };
  }

  const { config } = loaded;
  const logger = createLogger({
    level: config.logLevel,
    secrets: [config.telemetry.passphrase, config.gateway.token],
    ...(deps.logDestination ? { destination: deps.logDestination } : {}),
  });
  for (const warning of [...loaded.warnings, ...whitelist.warnings]) logger.warn(warning);

  const counters = emptyCounters();
  const transport =
    deps.telemetryTransport ??
    ((c: Config) => grpcStreamFactory({ endpoint: c.telemetry.endpoint, passphrase: c.telemetry.passphrase }));
  const telemetry = new TelemetryClient({ streamFactory: transport(config), stallMs: config.telemetry.stallMs });
  attachTelemetryLogging(telemetry, logger, counters);

  const relay = new GatewayRelay({
    url: config.gateway.url,
    token: config.gateway.token,
    mode: config.gateway.mode,
    bufferSize: config.link.bufferSize,
    maxEventsPerSec: config.link.maxEventsPerSec,
    socketFactory: deps.gatewaySocketFactory ?? wsSocketFactory,
    ...(deps.relayTimings ? { timings: deps.relayTimings } : {}),
  });
  attachRelayLogging(relay, logger, counters);

  // Filter and map (sprint-4-903354 P-1), then relay (sprint-6-53fdd0): each whitelisted event becomes an
  // InternalEventV2, logged at debug, and is queued for the gateway relay.
  const mapperConfig = {
    playerId: config.link.playerId,
    egressDestination: config.link.egressDestination,
    rawDrop: config.link.rawDrop,
    ...(config.link.channel ? { channel: config.link.channel } : {}),
  };
  // Derived events (sprint-7-648e35): one memory for the process; processFrame resets it on each new connection.
  const derived = new DerivedState();
  telemetry.on('frame', (frameEvent) => {
    const events = processFrame(frameEvent, {
      derived,
      whitelist: whitelist.types,
      config: mapperConfig,
      logger,
      counters,
      newTraceId: uuidv4,
      now: () => new Date(),
    });
    for (const event of events) {
      logger.debug({ event: { type: event.type, correlationId: event.correlationId } }, 'telemetry event mapped');
      relay.enqueue(event);
      deps.onEvent?.(event);
    }
  });

  // Status line (technical-architecture 5.4, sprint-6-53fdd0 P-2): every 60 s at info, and once more when stopping.
  const startedAt = Date.now();
  const logStatus = (final: boolean) => {
    const line = formatStatusLine({
      telemetryState: telemetry.state ?? 'idle',
      gatewayState: relay.state ?? 'idle',
      counters,
      uptimeMs: Date.now() - startedAt,
    });
    logger.info({ ...line.fields, ...(final ? { final: true } : {}) }, final ? `final ${line.msg}` : line.msg);
  };
  const statusTimer = setInterval(() => logStatus(false), deps.statusIntervalMs ?? STATUS_INTERVAL_MS);

  /**
   * One shutdown path (sprint-6-53fdd0 P-3, P-4). Order: stop the status timer and telemetry (no new events), flush
   * the FIFO for at most SHUTDOWN_FLUSH_MS while the gateway is ready (skipped on fatal), close the socket, log the
   * final status line, exit. A second signal
   * while stopping is ignored; the flush limit bounds the wait.
   */
  let shuttingDown = false;
  const shutdown = async (exitCode: number, flush: boolean) => {
    clearInterval(statusTimer);
    await telemetry.stop().catch(() => undefined);
    if (flush) {
      const { sent, left } = await relay.flush(SHUTDOWN_FLUSH_MS);
      if (left > 0) {
        logger.warn({ flushed: sent, left }, `shutdown: ${left} queued event(s) not delivered (gateway not ready or flush time up)`);
      } else if (sent > 0) {
        logger.info({ flushed: sent }, 'shutdown: queued events delivered');
      }
    }
    await relay.stop().catch(() => undefined);
    logStatus(true);
    finish(exitCode);
  };
  const onSignal = (signal: Signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'sc-link stopping');
    void shutdown(0, true);
  };
  for (const signal of SHUTDOWN_SIGNALS) deps.signals.once(signal, () => onSignal(signal));

  // A misconfiguration retrying can't fix (inject mode without event:inject): the relay has already logged the
  // reason; stop without a flush and exit with the relay's code (sprint-5-f6d469 P-3, sprint-6-53fdd0 P-4).
  relay.on('fatal', ({ exitCode }) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ exitCode }, 'sc-link stopping: gateway relay fatal');
    void shutdown(exitCode, false);
  });

  logger.info(
    { config, whitelist: [...whitelist.types], sdk: SDK_SCHEMA_VERSION, node: process.version },
    'sc-link started',
  );
  // The clients' timers, channel and socket keep the process alive until stop().
  telemetry.start();
  relay.start();
  return { stopped, telemetry, relay, counters };
}
