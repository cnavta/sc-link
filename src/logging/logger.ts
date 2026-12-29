import pino, { type DestinationStream, type Logger } from 'pino';
import type { Config, LogLevel } from '../config/schema';
import { REDACTED, REDACT_PATHS, createSecretScrubber, redactConfig } from './redact';

export type { Logger } from 'pino';

export interface LoggerOptions {
  level: LogLevel;
  /** Secret values to scrub from every line (the passphrase and the token). */
  secrets: ReadonlyArray<string | undefined>;
  /** Where lines go. Defaults to stdout. */
  destination?: DestinationStream;
}

/**
 * pino logger writing JSON lines (technical-architecture 5.4). Three layers keep secrets out: a `config`
 * serializer logs the config only in redacted form, `redact` censors known field paths, and a stream hook
 * scrubs the secret values from each serialized line, which also covers messages and error stacks.
 */
export function createLogger(options: LoggerOptions): Logger {
  const scrub = createSecretScrubber(options.secrets);
  return pino(
    {
      name: 'sc-link',
      level: options.level,
      base: { app: 'sc-link' },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: { paths: REDACT_PATHS, censor: REDACTED },
      hooks: { streamWrite: scrub },
      serializers: { err: pino.stdSerializers.err, config: serializeConfig },
    },
    options.destination ?? pino.destination({ dest: 1, sync: true }),
  );
}

function isConfig(value: unknown): value is Config {
  const v = value as Partial<Config> | null;
  return typeof v === 'object' && v !== null && typeof v.telemetry === 'object' && typeof v.gateway === 'object';
}

/** `config` log field: always the redacted copy. */
function serializeConfig(value: unknown): unknown {
  return isConfig(value) ? redactConfig(value) : value;
}
