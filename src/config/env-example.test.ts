import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'dotenv';
import { parse as parseYaml } from 'yaml';
import { ENV_VARS, SECRET_VARS } from './schema';

// .env.example must document every variable and hold only placeholders for secrets.
describe('.env.example', () => {
  const vars = parse(readFileSync(path.resolve(__dirname, '..', '..', '.env.example')));

  it('lists exactly the schema variables', () => {
    expect(Object.keys(vars).sort()).toEqual([...ENV_VARS].sort());
  });

  it('the schema covers exactly architecture.yaml configuration.env', () => {
    const arch = parseYaml(readFileSync(path.resolve(__dirname, '..', '..', 'architecture.yaml'), 'utf8')) as {
      configuration: { env: string[] };
    };
    expect([...ENV_VARS].sort()).toEqual([...arch.configuration.env].sort());
  });

  it.each(SECRET_VARS)('%s is a <placeholder>', (name) => {
    expect(vars[name]).toMatch(/^<[a-z-]+>$/);
  });
});
