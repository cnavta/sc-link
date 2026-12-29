import type { DestinationStream } from 'pino';
import { ConfigError, loadConfig } from './config/load-config';
import { WhitelistError, loadWhitelist } from './config/whitelist';
import { createLogger } from './logging/logger';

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
}

export interface RunningApp {
  /** Resolves with the exit code once the app has shut down. */
  stopped: Promise<number>;
}

/**
 * sc-link entry logic for sprint 2: load and validate config and whitelist, log a redacted startup summary,
 * then idle (no network I/O yet) until SIGINT or SIGTERM, and exit 0. A config or whitelist problem prints
 * one message and exits 1.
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

  // Keeps the event loop alive until a shutdown signal; later sprints replace this with the pipeline.
  const keepAlive = setInterval(() => undefined, 1 << 30);
  let shuttingDown = false;
  const shutdown = (signal: Signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(keepAlive);
    logger.info({ signal }, 'sc-link stopping');
    finish(0);
  };
  for (const signal of SHUTDOWN_SIGNALS) deps.signals.once(signal, () => shutdown(signal));

  logger.info(
    { config, whitelist: [...whitelist.types], sdk: SDK_SCHEMA_VERSION, node: process.version },
    'sc-link started',
  );
  return { stopped };
}
