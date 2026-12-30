import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { DERIVED_EVENT_TYPES, NATIVE_EVENT_TYPES, SC_EVENT_TYPES, isScEventType } from '../types/sc-event-types';
import { WhitelistError, loadWhitelist, parseWhitelist } from './whitelist';

describe('whitelist loader', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'sc-link-wl-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const write = (text: string) => {
    const file = path.join(dir, 'whitelist.yaml');
    writeFileSync(file, text);
    return file;
  };

  it('loads a valid file into a set of types', () => {
    const file = write('events:\n  - external.sc.actor.dead.v1\n  - external.sc.actor.downed.v1\n');
    const { types, warnings } = loadWhitelist(file);
    expect([...types]).toEqual(['external.sc.actor.dead.v1', 'external.sc.actor.downed.v1']);
    expect(warnings).toEqual([]);
  });

  it('collapses duplicates', () => {
    const { types } = parseWhitelist('events: [external.sc.seat.left.v1, external.sc.seat.left.v1]', 'x');
    expect(types.size).toBe(1);
  });

  it('rejects an unknown type and names the entry', () => {
    const file = write('events:\n  - external.sc.actor.dead.v1\n  - external.sc.actor.ded.v1\n');
    expect(() => loadWhitelist(file)).toThrow(WhitelistError);
    expect(() => loadWhitelist(file)).toThrow(/unknown event types: "external\.sc\.actor\.ded\.v1"/);
  });

  it('rejects non-string entries', () => {
    expect(() => parseWhitelist('events: [1, {a: b}]', 'x')).toThrow(/unknown event types: 1, \{"a":"b"\}/);
  });

  it.each([
    ['an empty list', 'events: []\n'],
    ['an events key with no items', 'events:\n'],
  ])('allows %s with a warning', (_label, text) => {
    const { types, warnings } = parseWhitelist(text, 'wl.yaml');
    expect(types.size).toBe(0);
    expect(warnings).toEqual(['Whitelist file wl.yaml lists no event types; sc-link will relay nothing']);
  });

  it('gives an error naming the path when the file is missing', () => {
    const missing = path.join(dir, 'nope.yaml');
    expect(() => loadWhitelist(missing)).toThrow(`Whitelist file not found: ${missing} (set SC_LINK_WHITELIST)`);
  });

  it('gives a clear error when the path cannot be read as a file', () => {
    expect(() => loadWhitelist(dir)).toThrow(/could not be read \(EISDIR\)/);
  });

  it('gives a clear error for malformed YAML', () => {
    expect(() => parseWhitelist('events: [unclosed', 'bad.yaml')).toThrow(/^Whitelist file bad\.yaml is not valid YAML: /);
  });

  it.each([
    ['a bare list', '- external.sc.actor.dead.v1\n'],
    ['an empty document', ''],
    ['a mapping without events', 'types: []\n'],
  ])('rejects %s', (_label, text) => {
    expect(() => parseWhitelist(text, 'x')).toThrow(/must be a mapping with an "events" list/);
  });

  it('rejects events that is not a list', () => {
    expect(() => parseWhitelist('events: external.sc.actor.dead.v1\n', 'x')).toThrow(/"events" must be a list/);
  });
});

describe('default whitelist file and type names', () => {
  it('config/whitelist.yaml lists exactly the twelve native and derived types (sprint-7-648e35 P-2)', () => {
    const file = path.resolve(__dirname, '..', '..', 'config', 'whitelist.yaml');
    const { types, warnings } = loadWhitelist(file);
    expect([...types].sort()).toEqual([...SC_EVENT_TYPES].sort());
    expect(warnings).toEqual([]);
  });

  it('NATIVE_EVENT_TYPES and DERIVED_EVENT_TYPES match architecture.yaml event-filter', () => {
    const arch = parseYaml(readFileSync(path.resolve(__dirname, '..', '..', 'architecture.yaml'), 'utf8')) as {
      components: { 'event-filter': { v1_whitelist: string[]; derived_whitelist: string[] } };
    };
    expect([...NATIVE_EVENT_TYPES]).toEqual(arch.components['event-filter'].v1_whitelist);
    expect([...DERIVED_EVENT_TYPES]).toEqual(arch.components['event-filter'].derived_whitelist);
    expect([...SC_EVENT_TYPES]).toEqual([...NATIVE_EVENT_TYPES, ...DERIVED_EVENT_TYPES]);
  });

  it('accepts a whitelist of derived types only', () => {
    const { types } = parseWhitelist('events:\n  - external.sc.location.changed.v1\n  - external.sc.missile.incoming.v1\n', 'x');
    expect([...types]).toEqual(['external.sc.location.changed.v1', 'external.sc.missile.incoming.v1']);
  });

  it('still rejects a typo in a derived name', () => {
    expect(() => parseWhitelist('events:\n  - external.sc.location.change.v1\n', 'x')).toThrow(/unknown event types/);
  });

  it('isScEventType accepts only the twelve names', () => {
    for (const t of SC_EVENT_TYPES) expect(isScEventType(t)).toBe(true);
    expect(isScEventType('external.sc.actor.dead.v2')).toBe(false);
    expect(isScEventType('external.sc.fuel.low.v2')).toBe(false);
    expect(isScEventType(undefined)).toBe(false);
  });
});
