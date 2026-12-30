#!/usr/bin/env node
// Prints SQL that upserts sc-link's example BitBrat routing rules (config/bitbrat/routing-rules/*.json) into a
// BitBrat PostgreSQL `routing_rules` table (id VARCHAR PRIMARY KEY, data JSONB; BitBrat
// infrastructure/postgres/init/02-create-tables.sql at ee2c386). Example:
//
//   node scripts/routing-rules-sql.js | psql "$DATABASE_URL"
//
// Pass a directory to read other rule files. Reads files only; never connects to a database.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const dir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'config', 'bitbrat', 'routing-rules'));
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;
const lines = ['BEGIN;'];
for (const file of files) {
  const rule = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  if (typeof rule.id !== 'string' || !rule.id) throw new Error(`${file}: missing id`);
  lines.push(
    `INSERT INTO routing_rules (id, data) VALUES (${quote(rule.id)}, ${quote(JSON.stringify(rule))}::jsonb)\n` +
      `  ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW();`,
  );
}
lines.push('COMMIT;');
process.stdout.write(lines.join('\n') + '\n');
