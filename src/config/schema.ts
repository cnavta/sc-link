import { z } from 'zod';

/**
 * Environment schema for sc-link (technical-architecture 5.5, architecture.yaml `configuration.env`).
 *
 * Every message produced here names the variable and the rule it broke, never the value, so a secret pasted
 * into the wrong variable can't leak into an error.
 */

export const REQUIRED_VARS = [
  'SC_TELEMETRY_PASSPHRASE',
  'BITBRAT_GATEWAY_URL',
  'BITBRAT_API_TOKEN',
  'SC_LINK_PLAYER_ID',
] as const;

/** Variables whose values are secrets. The logger redacts these (src/logging). */
export const SECRET_VARS = ['SC_TELEMETRY_PASSPHRASE', 'BITBRAT_API_TOKEN'] as const;

export const GATEWAY_MODES = ['inject', 'frame'] as const;
export type GatewayMode = (typeof GATEWAY_MODES)[number];

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const GATEWAY_PATH = '/ws/v1';

const positiveInt = (name: string) =>
  z
    .string()
    .regex(/^[0-9]+$/, `${name} must be a positive integer`)
    .transform(Number)
    .refine((n) => Number.isSafeInteger(n) && n > 0, `${name} must be a positive integer`);

const required = (name: string) => z.string({ error: `${name} is required` }).min(1, `${name} is required`);

/** `host:port`, `[ipv6]:port`. Port 1..65535. */
const endpoint = z.string().refine((value) => parseEndpoint(value) !== null, {
  message: 'SC_TELEMETRY_ENDPOINT must be host:port (IPv6 as [addr]:port) with a port from 1 to 65535',
});

const gatewayUrl = required('BITBRAT_GATEWAY_URL').superRefine((value, ctx) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'BITBRAT_GATEWAY_URL must be a valid URL (ws://host:port/ws/v1)' });
    return;
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    ctx.addIssue({ code: 'custom', message: 'BITBRAT_GATEWAY_URL must use the ws:// or wss:// scheme' });
  }
  if (url.pathname !== GATEWAY_PATH) {
    ctx.addIssue({ code: 'custom', message: `BITBRAT_GATEWAY_URL path must be ${GATEWAY_PATH}` });
  }
  if (url.username || url.password) {
    ctx.addIssue({ code: 'custom', message: 'BITBRAT_GATEWAY_URL must not contain credentials; use BITBRAT_API_TOKEN' });
  }
});

export const envSchema = z.object({
  SC_TELEMETRY_ENDPOINT: endpoint.default('127.0.0.1:2942'),
  SC_TELEMETRY_PASSPHRASE: required('SC_TELEMETRY_PASSPHRASE'),
  SC_TELEMETRY_STALL_MS: positiveInt('SC_TELEMETRY_STALL_MS').default(5000),
  BITBRAT_GATEWAY_URL: gatewayUrl,
  BITBRAT_API_TOKEN: required('BITBRAT_API_TOKEN'),
  SC_LINK_GATEWAY_MODE: z
    .enum(GATEWAY_MODES, { error: `SC_LINK_GATEWAY_MODE must be one of: ${GATEWAY_MODES.join(', ')}` })
    .default('inject'),
  SC_LINK_WHITELIST: z.string().min(1).default('./config/whitelist.yaml'),
  SC_LINK_PLAYER_ID: required('SC_LINK_PLAYER_ID'),
  SC_LINK_CHANNEL: z.string().optional(),
  SC_LINK_EGRESS_DESTINATION: z.string().min(1).default('api-gateway'),
  SC_LINK_RAW_DROP: z.string().optional(),
  SC_LINK_MAX_EVENTS_PER_SEC: positiveInt('SC_LINK_MAX_EVENTS_PER_SEC').default(10),
  SC_LINK_BUFFER_SIZE: positiveInt('SC_LINK_BUFFER_SIZE').default(500),
  LOG_LEVEL: z.enum(LOG_LEVELS, { error: `LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}` }).default('info'),
});

export type EnvVarName = keyof z.input<typeof envSchema>;
export const ENV_VARS = Object.keys(envSchema.shape) as EnvVarName[];

/** Validated, structured configuration. Secrets live only in `telemetry.passphrase` and `gateway.token`. */
export interface Config {
  telemetry: {
    endpoint: string;
    host: string;
    port: number;
    passphrase: string;
    stallMs: number;
  };
  gateway: {
    url: string;
    token: string;
    mode: GatewayMode;
  };
  link: {
    whitelistPath: string;
    playerId: string;
    channel?: string;
    egressDestination: string;
    rawDrop: string[];
    maxEventsPerSec: number;
    bufferSize: number;
  };
  logLevel: LogLevel;
}

export function parseEndpoint(value: string): { host: string; port: number } | null {
  const match = /^(?:\[([0-9a-fA-F:.]+)\]|([^:[\]\s]+)):([0-9]{1,5})$/.exec(value);
  if (!match) return null;
  const port = Number(match[3]);
  if (port < 1 || port > 65535) return null;
  return { host: (match[1] ?? match[2]) as string, port };
}

/** True for 127.0.0.0/8, ::1 and localhost: the telemetry API must stay on the player's machine. */
export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '0:0:0:0:0:0:0:1') return true;
  const v4 = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return v4 !== null && v4.slice(1).every((o) => Number(o) <= 255);
}

/** Comma list of frame paths; entries trimmed, empty entries ignored. */
export function parseRawDrop(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
