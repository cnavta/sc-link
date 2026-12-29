import { loadConfig } from '../config/load-config';
import { CaptureStream } from '../testing/capture-stream';
import { createLogger } from './logger';
import { REDACTED, createSecretScrubber, redactConfig } from './redact';

// Secrets with characters JSON escapes, to prove the scrubber also matches the serialized form.
const PASSPHRASE = 'pp-"quoted"\\slash-SECRET';
const TOKEN = 'tok_SECRET_0123456789abcdef';

const { config } = loadConfig({
  env: {
    SC_TELEMETRY_PASSPHRASE: PASSPHRASE,
    BITBRAT_GATEWAY_URL: 'ws://localhost:3000/ws/v1',
    BITBRAT_API_TOKEN: TOKEN,
    SC_LINK_PLAYER_ID: 'player-1',
  },
  envFile: null,
  cwd: '/work',
});

function setup(level: 'info' | 'debug' = 'debug') {
  const out = new CaptureStream();
  const logger = createLogger({ level, secrets: [PASSPHRASE, TOKEN], destination: out });
  return { out, logger };
}

function expectNoSecrets(text: string): void {
  expect(text).not.toContain(PASSPHRASE);
  expect(text).not.toContain(JSON.stringify(PASSPHRASE).slice(1, -1));
  expect(text).not.toContain(TOKEN);
}

describe('logger secret redaction (technical-architecture 7.3)', () => {
  it('a raw config dump shows neither secret', () => {
    const { out, logger } = setup();
    logger.info({ config }, 'config');
    expectNoSecrets(out.text);
    const [rec] = out.records();
    expect((rec?.config as typeof config).telemetry.passphrase).toBe(REDACTED);
    expect((rec?.config as typeof config).gateway.token).toBe(REDACTED);
    expect((rec?.config as typeof config).link.playerId).toBe('player-1');
  });

  it('an error whose message and stack contain both secrets shows neither', () => {
    const { out, logger } = setup();
    const err = new Error(`connect failed with passphrase ${PASSPHRASE} and token ${TOKEN}`);
    logger.error({ err }, `wrapped: ${err.message}`);
    expect(out.text).toContain('connect failed with passphrase');
    expect(out.text).toContain(REDACTED);
    expectNoSecrets(out.text);
  });

  it('secrets in env-shaped objects, headers and nested fields are censored', () => {
    const { out, logger } = setup();
    logger.info({
      env: { SC_TELEMETRY_PASSPHRASE: PASSPHRASE, BITBRAT_API_TOKEN: TOKEN },
      headers: { authorization: `Bearer ${TOKEN}` },
      deep: { a: { b: { note: `x${TOKEN}y` } } },
    });
    expectNoSecrets(out.text);
  });

  it('honours the level', () => {
    const { out, logger } = setup('info');
    logger.debug('hidden');
    logger.info('shown');
    expect(out.records().map((r) => r.msg)).toEqual(['shown']);
  });

  it('writes JSON lines with time, level and app', () => {
    const { out, logger } = setup();
    logger.info('hello');
    const [rec] = out.records();
    expect(rec).toMatchObject({ app: 'sc-link', name: 'sc-link', level: 30, msg: 'hello' });
    expect(typeof rec?.time).toBe('string');
  });
});

describe('redact helpers', () => {
  it('redactConfig replaces both secrets and leaves the original intact', () => {
    const safe = redactConfig(config);
    expect(safe.telemetry.passphrase).toBe(REDACTED);
    expect(safe.gateway.token).toBe(REDACTED);
    expect(config.telemetry.passphrase).toBe(PASSPHRASE);
    expectNoSecrets(JSON.stringify(safe));
  });

  it('the scrubber replaces the longer secret whole when one contains the other', () => {
    const scrub = createSecretScrubber(['abc', 'xxabcxx', undefined, '']);
    expect(scrub('1 xxabcxx 2 abc')).toBe(`1 ${REDACTED} 2 ${REDACTED}`);
  });

  it('a scrubber with no secrets is the identity', () => {
    expect(createSecretScrubber([])('same')).toBe('same');
  });
});
