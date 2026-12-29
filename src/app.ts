import type { DestinationStream } from 'pino';
import { ConfigError, loadConfig } from './config/load-config';
import { WhitelistError, loadWhitelist } from './config/whitelist';
import { createLogger } from './logging/logger';
import type { Config } from './config/schema';
import { emptyCounters, type StatusCounters } from './logging/status-line';
import { TelemetryClient, grpcStreamFactory, type StreamFactory } from './telemetry/telemetry-client';
import { attachTelemetryLogging } from './telemetry/telemetry-log';

/** Vendored SDK schema version, recorded in every relayed event (technical-architecture 4.2). */
export const SDK_SCHEMA_VERSION = 'sc.game.telemetry.v1@sc-5.0.5';

type Signal = 'SIGINT' | 'SIGTERM';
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
}

export interface RunningApp {
  /** Resolves with the exit code once the app has shut down. */
  stopped: Promise<number>;
  /** The telemetry client, once config has loaded. */
  telemetry?: TelemetryClient;
  /** Status-line counters since start. */
  counters?: StatusCounters;
}

/**
 * sc-link entry logic: load and validate config and whitelist, log a redacted startup summary, then run the
 * telemetry client (sprint 3; frames are counted and logged at debug, nothing is relayed yet) until SIGINT or
 * SIGTERM, stop it and exit 0. A config or whitelist problem prints one message and exits 1 without opening
 * any connection.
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

  let shuttingDown = false;
  const shutdown = (signal: Signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'sc-link stopping');
    telemetry.stop().then(
      () => finish(0),
      () => finish(0),
    );
  };
  for (const signal of SHUTDOWN_SIGNALS) deps.signals.once(signal, () => shutdown(signal));

  logger.info(
    { config, whitelist: [...whitelist.types], sdk: SDK_SCHEMA_VERSION, node: process.version },
    'sc-link started',
  );
  // The client's timers and channel keep the process alive until stop().
  telemetry.start();
  return { stopped, telemetry, counters };
}
