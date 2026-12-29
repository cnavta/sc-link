import type { Config } from '../config/schema';

export const REDACTED = '[REDACTED]';

/**
 * Field paths pino censors (technical-architecture 5.4). Covers the structured config, the raw env names and
 * an Authorization header, at the top level and one level down.
 */
export const REDACT_PATHS = [
  'passphrase',
  'token',
  'authorization',
  'SC_TELEMETRY_PASSPHRASE',
  'BITBRAT_API_TOKEN',
  '*.passphrase',
  '*.token',
  '*.authorization',
  '*.SC_TELEMETRY_PASSPHRASE',
  '*.BITBRAT_API_TOKEN',
  'config.telemetry.passphrase',
  'config.gateway.token',
  'headers.authorization',
  '*.headers.authorization',
];

/**
 * Builds a function that replaces every occurrence of the given secret values in a string, including their
 * JSON-escaped form (the logger scrubs serialized lines). This is the second line of defence: it catches a
 * secret inside an error message or stack, where path redaction can't see it.
 */
export function createSecretScrubber(secrets: ReadonlyArray<string | undefined>): (text: string) => string {
  const needles = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    needles.add(secret);
    needles.add(JSON.stringify(secret).slice(1, -1));
  }
  // Longest first, so a secret that contains another is replaced whole.
  const ordered = [...needles].sort((a, b) => b.length - a.length);
  if (ordered.length === 0) return (text) => text;
  return (text) => {
    let out = text;
    for (const needle of ordered) out = out.split(needle).join(REDACTED);
    return out;
  };
}

/** A copy of the config that is safe to log: both secrets replaced. */
export function redactConfig(config: Config): Config {
  return {
    ...config,
    telemetry: { ...config.telemetry, passphrase: REDACTED },
    gateway: { ...config.gateway, token: REDACTED },
    link: { ...config.link, rawDrop: [...config.link.rawDrop] },
  };
}
