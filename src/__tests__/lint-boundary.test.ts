import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Proves the boundary rule in eslint.config.mjs: production code cannot import src/testing/, tests can.
const root = path.resolve(__dirname, '..', '..');
const snippet = "import { something } from '../testing/fixtures';\nexport const x = something;\n";

// ESLint loads its flat config with a dynamic import, which Jest's VM can't run, so the real CLI is spawned.
async function ruleIdsFor(relativePath: string): Promise<string[]> {
  const cli = path.join(root, 'node_modules', 'eslint', 'bin', 'eslint.js');
  const run = spawnSync(process.execPath, [cli, '--stdin', '--stdin-filename', relativePath, '--format', 'json'], {
    cwd: root,
    input: snippet,
    encoding: 'utf8',
  });
  const results = JSON.parse(run.stdout) as Array<{ messages: Array<{ ruleId: string | null }> }>;
  return (results[0]?.messages ?? []).map((m) => m.ruleId ?? '');
}

describe('lint boundary: src/testing/ is not importable from production code', () => {
  it('reports no-restricted-imports in a production module', async () => {
    expect(await ruleIdsFor('src/config/example.ts')).toContain('no-restricted-imports');
  });

  it('allows the same import from a test file', async () => {
    expect(await ruleIdsFor('src/config/example.test.ts')).not.toContain('no-restricted-imports');
  });

  it('allows the import inside src/testing/ itself', async () => {
    expect(await ruleIdsFor('src/testing/other.ts')).not.toContain('no-restricted-imports');
  });
});
