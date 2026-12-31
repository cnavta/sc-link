import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadWhitelist } from '../config/whitelist';
import { SC_EVENT_TYPES } from '../types/sc-event-types';

// Example BitBrat routing rules (sprint-6-53fdd0 BL-010, P-6): config/bitbrat/routing-rules/*.json in the shape
// BitBrat's RuleLoader accepts (src/services/router/rule-loader.ts validateRule at ee2c386).
const root = path.resolve(__dirname, '..', '..');
const dir = path.join(root, 'config', 'bitbrat', 'routing-rules');
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();

interface Rule {
  id: string;
  enabled: boolean;
  priority: number;
  description: string;
  logic: string;
  enrichments: { annotations?: { kind: string; value: string }[]; candidates?: { text: string }[] };
  routing: { stage: string; slip: { id: string; nextTopic: string }[] };
}
const rules: Rule[] = files.map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as Rule);

/** Just enough JsonLogic for these rules: `==` and `var`. Anything else fails the test. */
function evaluate(logic: unknown, data: Record<string, unknown>): unknown {
  if (logic === null || typeof logic !== 'object') return logic;
  const [op, ...rest] = Object.keys(logic);
  if (!op || rest.length) throw new Error(`unsupported logic ${JSON.stringify(logic)}`);
  const arg = (logic as Record<string, unknown>)[op];
  if (op === 'var') return data[String(arg)];
  if (op === '==' && Array.isArray(arg) && arg.length === 2) return evaluate(arg[0], data) === evaluate(arg[1], data);
  throw new Error(`unsupported operator ${op}`);
}

describe('example BitBrat routing rules', () => {
  it('has one file per SDK-mapped type, named by its id', () => {
    expect(rules).toHaveLength(12);
    for (const [i, rule] of rules.entries()) expect(files[i]).toBe(`${rule.id}.json`);
  });

  it.each(rules.map((r) => [r.id, r] as const))('%s has the RuleLoader shape', (_id, rule) => {
    expect(rule.enabled).toBe(true);
    expect(typeof rule.priority).toBe('number');
    expect(typeof rule.description).toBe('string');
    expect(typeof rule.logic).toBe('string');
    expect(typeof rule.routing.stage).toBe('string');
    expect(Array.isArray(rule.routing.slip)).toBe(true);
    for (const step of rule.routing.slip) expect(step).toEqual(expect.objectContaining({ id: expect.any(String), nextTopic: expect.any(String) }));
  });

  it('each rule matches exactly its own type and nothing else', () => {
    const all = [...SC_EVENT_TYPES, 'chat.message.v1', 'external.sc.unknown.v1'];
    for (const rule of rules) {
      const logic: unknown = JSON.parse(rule.logic);
      const matched = all.filter((type) => evaluate(logic, { type }) === true);
      expect(matched).toHaveLength(1);
    }
  });

  it('together the rules cover exactly the default whitelist', () => {
    const matchedTypes = rules.map((rule) => SC_EVENT_TYPES.find((type) => evaluate(JSON.parse(rule.logic), { type }) === true));
    const whitelist = loadWhitelist(path.join(root, 'config', 'whitelist.yaml'));
    expect(new Set(matchedTypes)).toEqual(new Set(whitelist.types));
  });

  it('sends actor.dead to llm-bot with a prompt annotation; the others answer with a candidate', () => {
    const dead = rules.find((r) => r.id === 'sc-link-actor-dead')!;
    expect(dead.routing.slip.map((s) => s.nextTopic)).toEqual(['internal.llmbot.v1']);
    expect(dead.enrichments.annotations).toEqual([expect.objectContaining({ kind: 'prompt', value: expect.stringContaining('died') })]);
    for (const rule of rules.filter((r) => r !== dead)) {
      expect(rule.routing.slip).toEqual([]);
      expect(rule.enrichments.candidates?.length).toBeGreaterThan(0);
    }
  });

  it('scripts/routing-rules-sql.js prints one upsert per rule inside a transaction', () => {
    const sql = execFileSync(process.execPath, [path.join(root, 'scripts', 'routing-rules-sql.js')], { encoding: 'utf8' });
    expect(sql.startsWith('BEGIN;\n')).toBe(true);
    expect(sql.trimEnd().endsWith('COMMIT;')).toBe(true);
    expect(sql.match(/INSERT INTO routing_rules \(id, data\)/g)).toHaveLength(12);
    expect(sql.match(/ON CONFLICT \(id\) DO UPDATE/g)).toHaveLength(12);
    for (const rule of rules) expect(sql).toContain(`VALUES ('${rule.id}', '`);
    expect(sql).toContain("player''s chat"); // single quotes are escaped
  });
});
