import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseDotenv } from 'dotenv';
import {
  type Config,
  ENV_VARS,
  REQUIRED_VARS,
  envSchema,
  isLoopbackHost,
  parseEndpoint,
  parseRawDrop,
} from './schema';

/** A configuration problem. `problems` holds one line per variable; no line contains a value. */
export class ConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid sc-link configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export interface LoadConfigOptions {
  /** Environment to read. Defaults to `process.env`. Never mutated. */
  env?: NodeJS.ProcessEnv;
  /** `.env` file to read if present. Defaults to `<cwd>/.env`. Pass `null` to skip. */
  envFile?: string | null;
  /** Base for relative paths. Defaults to `process.cwd()`. */
  cwd?: string;
}

export interface LoadedConfig {
  config: Config;
  /** Startup warnings, to be logged once the logger exists (its level comes from this config). */
  warnings: string[];
}

/**
 * Reads the environment (plus `.env`, where the real environment wins), validates every variable and returns
 * the structured config. Throws one ConfigError that lists every missing or invalid variable.
 */
export function loadConfig(options: LoadConfigOptions = {}): LoadedConfig {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const envFile = options.envFile === undefined ? path.join(cwd, '.env') : options.envFile;

  const fromFile = envFile && existsSync(envFile) ? parseDotenv(readFileSync(envFile)) : {};
  const raw: Record<string, string | undefined> = {};
  for (const name of ENV_VARS) {
    const value = env[name] ?? fromFile[name];
    // An empty value counts as unset, as it does in most .env tooling.
    raw[name] = value === undefined || value === '' ? undefined : value;
  }

  const missing = REQUIRED_VARS.filter((name) => raw[name] === undefined);
  const result = envSchema.safeParse(raw);
  const problems: string[] = [];
  if (missing.length > 0) {
    problems.push(`Missing required environment variables: ${missing.join(', ')}`);
  }
  if (!result.success) {
    const seen = new Set<string>();
    for (const issue of result.error.issues) {
      const name = String(issue.path[0] ?? '');
      if ((missing as readonly string[]).includes(name)) continue;
      const line = issue.message.startsWith(name) ? issue.message : `${name}: ${issue.message}`;
      if (!seen.has(line)) {
        seen.add(line);
        problems.push(line);
      }
    }
  }
  if (problems.length > 0 || !result.success) {
    throw new ConfigError(problems);
  }

  const env2 = result.data;
  const { host, port } = parseEndpoint(env2.SC_TELEMETRY_ENDPOINT) as { host: string; port: number };
  const warnings: string[] = [];
  if (!isLoopbackHost(host)) {
    warnings.push(
      `SC_TELEMETRY_ENDPOINT host ${host} is not loopback; the telemetry API is meant to be reached only on this machine`,
    );
  }

  // technical-architecture 5.3: the token travels in the upgrade request, so plain ws:// off this machine
  // exposes it on the network (sprint-5-f6d469 BL-001). The warning names the host, never the token.
  const gatewayUrl = new URL(env2.BITBRAT_GATEWAY_URL);
  const gatewayHost = gatewayUrl.hostname.replace(/^\[(.*)\]$/, '$1');
  if (gatewayUrl.protocol === 'ws:' && !isLoopbackHost(gatewayHost)) {
    warnings.push(
      `BITBRAT_GATEWAY_URL sends the API token unencrypted over ws:// to ${gatewayHost}, which is not loopback; use wss:// beyond a trusted LAN`,
    );
  }

  const config: Config = {
    telemetry: {
      endpoint: env2.SC_TELEMETRY_ENDPOINT,
      host,
      port,
      passphrase: env2.SC_TELEMETRY_PASSPHRASE,
      stallMs: env2.SC_TELEMETRY_STALL_MS,
    },
    gateway: {
      url: env2.BITBRAT_GATEWAY_URL,
      token: env2.BITBRAT_API_TOKEN,
      mode: env2.SC_LINK_GATEWAY_MODE,
    },
    link: {
      whitelistPath: path.resolve(cwd, env2.SC_LINK_WHITELIST),
      playerId: env2.SC_LINK_PLAYER_ID,
      ...(env2.SC_LINK_CHANNEL !== undefined ? { channel: env2.SC_LINK_CHANNEL } : {}),
      egressDestination: env2.SC_LINK_EGRESS_DESTINATION,
      rawDrop: parseRawDrop(env2.SC_LINK_RAW_DROP),
      maxEventsPerSec: env2.SC_LINK_MAX_EVENTS_PER_SEC,
      bufferSize: env2.SC_LINK_BUFFER_SIZE,
    },
    logLevel: env2.LOG_LEVEL,
  };
  return { config, warnings };
}
