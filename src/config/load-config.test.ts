import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ConfigError, loadConfig } from './load-config';
import { REQUIRED_VARS } from './schema';

const PASSPHRASE = 'pass-phrase-SECRET-1234';
const TOKEN = 'tok_SECRET_abcdef987654';

const valid = (): NodeJS.ProcessEnv => ({
  SC_TELEMETRY_PASSPHRASE: PASSPHRASE,
  BITBRAT_GATEWAY_URL: 'ws://localhost:3000/ws/v1',
  BITBRAT_API_TOKEN: TOKEN,
  SC_LINK_PLAYER_ID: 'player-1',
});

const load = (env: NodeJS.ProcessEnv, extra: { envFile?: string | null; cwd?: string } = {}) =>
  loadConfig({ env, envFile: null, cwd: '/work', ...extra });

function problemsOf(env: NodeJS.ProcessEnv): string[] {
  try {
    load(env);
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return (err as ConfigError).problems;
  }
  throw new Error('expected a ConfigError');
}

describe('loadConfig: required variables', () => {
  it('reports every missing required variable in one error', () => {
    const problems = problemsOf({});
    expect(problems).toHaveLength(1);
    for (const name of REQUIRED_VARS) expect(problems[0]).toContain(name);
  });

  it.each(REQUIRED_VARS)('reports %s alone when only it is missing', (name) => {
    const env = valid();
    delete env[name];
    const problems = problemsOf(env);
    expect(problems).toEqual([`Missing required environment variables: ${name}`]);
  });

  it('treats an empty value as missing', () => {
    expect(problemsOf({ ...valid(), SC_LINK_PLAYER_ID: '' })).toEqual([
      'Missing required environment variables: SC_LINK_PLAYER_ID',
    ]);
  });

  it('lists missing and invalid variables together', () => {
    const env: NodeJS.ProcessEnv = { ...valid(), SC_LINK_GATEWAY_MODE: 'push' };
    delete env.BITBRAT_API_TOKEN;
    const problems = problemsOf(env);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('BITBRAT_API_TOKEN');
    expect(problems[1]).toContain('SC_LINK_GATEWAY_MODE');
  });

  it('formats the error message with one line per problem', () => {
    expect(() => load({})).toThrow(/^Invalid sc-link configuration:\n {2}- Missing required/);
  });
});

describe('loadConfig: invalid values', () => {
  it.each([
    ['BITBRAT_GATEWAY_URL', 'http://localhost:3000/ws/v1', 'ws:// or wss://'],
    ['BITBRAT_GATEWAY_URL', 'ws://localhost:3000/ws/v2', 'path must be /ws/v1'],
    ['BITBRAT_GATEWAY_URL', 'not a url', 'valid URL'],
    ['BITBRAT_GATEWAY_URL', 'ws://user:pw@localhost:3000/ws/v1', 'must not contain credentials'],
    ['SC_TELEMETRY_STALL_MS', '5.5', 'positive integer'],
    ['SC_TELEMETRY_STALL_MS', '0', 'positive integer'],
    ['SC_TELEMETRY_STALL_MS', '-1', 'positive integer'],
    ['SC_LINK_MAX_EVENTS_PER_SEC', 'ten', 'positive integer'],
    ['SC_LINK_BUFFER_SIZE', '1e3', 'positive integer'],
    ['SC_LINK_GATEWAY_MODE', 'push', 'inject, frame'],
    ['LOG_LEVEL', 'verbose', 'LOG_LEVEL must be one of'],
    ['SC_TELEMETRY_ENDPOINT', '127.0.0.1', 'host:port'],
    ['SC_TELEMETRY_ENDPOINT', '127.0.0.1:70000', 'host:port'],
  ])('%s=%s is rejected', (name, value, expected) => {
    const problems = problemsOf({ ...valid(), [name]: value });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(name);
    expect(problems[0]).toContain(expected);
  });

  it('accepts wss:// URLs', () => {
    expect(load({ ...valid(), BITBRAT_GATEWAY_URL: 'wss://bitbrat.lan/ws/v1' }).config.gateway.url).toBe(
      'wss://bitbrat.lan/ws/v1',
    );
  });

  it('never puts a secret value in an error, even in the wrong variable', () => {
    const env = { ...valid(), BITBRAT_GATEWAY_URL: TOKEN, SC_LINK_GATEWAY_MODE: PASSPHRASE, LOG_LEVEL: TOKEN };
    let message = '';
    try {
      load(env);
    } catch (err) {
      message = `${(err as Error).message}\n${(err as Error).stack}`;
    }
    expect(message).toContain('BITBRAT_GATEWAY_URL');
    expect(message).not.toContain(TOKEN);
    expect(message).not.toContain(PASSPHRASE);
  });
});

describe('loadConfig: defaults and parsing', () => {
  it('applies every default', () => {
    const { config, warnings } = load(valid());
    expect(warnings).toEqual([]);
    expect(config).toEqual({
      telemetry: { endpoint: '127.0.0.1:2942', host: '127.0.0.1', port: 2942, passphrase: PASSPHRASE, stallMs: 5000 },
      gateway: { url: 'ws://localhost:3000/ws/v1', token: TOKEN, mode: 'inject' },
      link: {
        whitelistPath: path.resolve('/work', 'config/whitelist.yaml'),
        playerId: 'player-1',
        egressDestination: 'api-gateway',
        rawDrop: [],
        maxEventsPerSec: 10,
        bufferSize: 500,
      },
      logLevel: 'info',
    });
    expect('channel' in config.link).toBe(false);
  });

  it('reads every optional variable', () => {
    const { config } = load({
      ...valid(),
      SC_TELEMETRY_ENDPOINT: 'localhost:4000',
      SC_TELEMETRY_STALL_MS: '2500',
      SC_LINK_GATEWAY_MODE: 'frame',
      SC_LINK_WHITELIST: '/etc/sc-link/whitelist.yaml',
      SC_LINK_CHANNEL: 'stream',
      SC_LINK_EGRESS_DESTINATION: 'discord',
      SC_LINK_MAX_EVENTS_PER_SEC: '3',
      SC_LINK_BUFFER_SIZE: '50',
      LOG_LEVEL: 'debug',
    });
    expect(config.telemetry).toMatchObject({ host: 'localhost', port: 4000, stallMs: 2500 });
    expect(config.gateway.mode).toBe('frame');
    expect(config.link).toMatchObject({
      whitelistPath: '/etc/sc-link/whitelist.yaml',
      channel: 'stream',
      egressDestination: 'discord',
      maxEventsPerSec: 3,
      bufferSize: 50,
    });
    expect(config.logLevel).toBe('debug');
  });

  it('parses SC_LINK_RAW_DROP into a trimmed list without empty entries', () => {
    const { config } = load({ ...valid(), SC_LINK_RAW_DROP: ' actor.state.uec_balance, ,vehicle.state.name ,' });
    expect(config.link.rawDrop).toEqual(['actor.state.uec_balance', 'vehicle.state.name']);
  });
});

describe('loadConfig: loopback warning', () => {
  it.each(['127.0.0.1:2942', '127.10.0.5:2942', 'localhost:2942', 'LOCALHOST:2942', '[::1]:2942'])(
    '%s gives no warning',
    (endpoint) => {
      expect(load({ ...valid(), SC_TELEMETRY_ENDPOINT: endpoint }).warnings).toEqual([]);
    },
  );

  it.each(['192.168.1.20:2942', 'gaming-pc:2942', '[fe80::1]:2942', '127.0.0.999:2942'])(
    '%s warns that the endpoint is not loopback',
    (endpoint) => {
      const { warnings } = load({ ...valid(), SC_TELEMETRY_ENDPOINT: endpoint });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('not loopback');
    },
  );
});

describe('loadConfig: ws:// gateway warning (technical-architecture 5.3)', () => {
  it.each([
    'ws://localhost:3000/ws/v1',
    'ws://127.0.0.1:3000/ws/v1',
    'ws://[::1]:3000/ws/v1',
    'wss://bitbrat.lan:3000/ws/v1',
    'wss://192.168.1.20/ws/v1',
  ])('%s gives no warning', (url) => {
    expect(load({ ...valid(), BITBRAT_GATEWAY_URL: url }).warnings).toEqual([]);
  });

  it.each(['ws://192.168.1.20:3000/ws/v1', 'ws://bitbrat.lan/ws/v1', 'ws://[fe80::1]:3000/ws/v1'])(
    '%s warns once, naming the host and never the token',
    (url) => {
      const { warnings } = load({ ...valid(), BITBRAT_GATEWAY_URL: url });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('ws://');
      expect(warnings[0]).toContain('wss://');
      expect(warnings[0]).toContain(new URL(url).hostname.replace(/^\[(.*)\]$/, '$1'));
      expect(warnings[0]).not.toContain(TOKEN);
    },
  );
});

describe('loadConfig: .env file', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'sc-link-config-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reads variables from .env in cwd when present', () => {
    writeFileSync(
      path.join(dir, '.env'),
      `SC_TELEMETRY_PASSPHRASE=${PASSPHRASE}\nBITBRAT_GATEWAY_URL=ws://localhost:3000/ws/v1\nBITBRAT_API_TOKEN=${TOKEN}\nSC_LINK_PLAYER_ID=from-file\n`,
    );
    const { config } = loadConfig({ env: {}, cwd: dir });
    expect(config.link.playerId).toBe('from-file');
    expect(config.link.whitelistPath).toBe(path.join(dir, 'config', 'whitelist.yaml'));
  });

  it('lets the real environment win over .env', () => {
    writeFileSync(path.join(dir, '.env'), 'SC_LINK_PLAYER_ID=from-file\nLOG_LEVEL=debug\n');
    const { config } = loadConfig({ env: valid(), cwd: dir });
    expect(config.link.playerId).toBe('player-1');
    expect(config.logLevel).toBe('debug');
  });

  it('works without a .env file and does not mutate the environment', () => {
    const env = valid();
    const before = { ...env };
    loadConfig({ env, cwd: dir });
    expect(env).toEqual(before);
  });
});
