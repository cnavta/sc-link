import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Runs the built process (dist/index.js). `npm test` and `npm run test:component` build first.
const root = path.resolve(__dirname, '..');
const entry = path.join(root, 'dist', 'index.js');
const PASSPHRASE = 'pp-SECRET-component';
const TOKEN = 'tok-SECRET-component';
const WHITELIST = path.join(root, 'config', 'whitelist.yaml');
// Run from an empty temp dir so a developer's .env in the repo can't change the outcome.
let cwd: string;

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

function startProcess(env: NodeJS.ProcessEnv, onStdout?: (text: string, kill: () => void) => void): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry], {
      cwd,
      env: { PATH: process.env.PATH, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString();
      onStdout?.(stdout, () => child.kill('SIGTERM'));
    });
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code, stdout, stderr }));
  });
}

/** A loopback port with nothing listening: stands in for "the game is not running". */
function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

describe('sc-link process (dist/index.js)', () => {
  beforeAll(() => {
    if (!existsSync(entry)) throw new Error(`${entry} missing: run npm run build first`);
    cwd = mkdtempSync(path.join(tmpdir(), 'sc-link-proc-'));
  });
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

  it('starts, reports waiting_for_game once with no game running, and exits 0 on SIGTERM', async () => {
    let signalled = false;
    const port = await closedPort();
    const run = await startProcess(
      {
        SC_TELEMETRY_ENDPOINT: `127.0.0.1:${port}`,
        SC_TELEMETRY_PASSPHRASE: PASSPHRASE,
        BITBRAT_GATEWAY_URL: 'ws://localhost:3000/ws/v1',
        BITBRAT_API_TOKEN: TOKEN,
        SC_LINK_PLAYER_ID: 'player-1',
        SC_LINK_WHITELIST: WHITELIST,
      },
      (text, kill) => {
        if (!signalled && text.includes('"msg":"sc-link started"') && text.includes('telemetry state waiting_for_game')) {
          signalled = true;
          kill();
        }
      },
    );
    expect(signalled).toBe(true);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('"msg":"sc-link stopping"');
    expect(run.stdout.match(/telemetry state waiting_for_game/g)).toHaveLength(1);
    expect(run.stdout).toContain('telemetry state stopped');
    expect(run.stdout + run.stderr).not.toContain(PASSPHRASE);
    expect(run.stdout + run.stderr).not.toContain(TOKEN);
  });

  it('exits 1 naming every missing required variable', async () => {
    const run = await startProcess({});
    expect(run.code).toBe(1);
    for (const name of ['SC_TELEMETRY_PASSPHRASE', 'BITBRAT_GATEWAY_URL', 'BITBRAT_API_TOKEN', 'SC_LINK_PLAYER_ID']) {
      expect(run.stderr).toContain(name);
    }
    expect(run.stdout).toBe('');
  });
});
