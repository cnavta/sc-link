import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { SC_EVENT_TYPES, type ScEventType, isScEventType } from '../types/sc-event-types';

/**
 * Whitelist file loader (technical-architecture 4.1). Format:
 *
 *   events:
 *     - external.sc.actor.dead.v1
 *
 * An entry that is not one of the native or derived types (SC_EVENT_TYPES) is a startup error, so a typo can't silently disable an event.
 * An empty list is allowed (sc-link then relays nothing) and produces a warning.
 */
export class WhitelistError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WhitelistError';
  }
}

export interface LoadedWhitelist {
  types: ReadonlySet<ScEventType>;
  warnings: string[];
}

export function loadWhitelist(filePath: string): LoadedWhitelist {
  let text: string;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new WhitelistError(`Whitelist file not found: ${filePath} (set SC_LINK_WHITELIST)`);
    }
    throw new WhitelistError(`Whitelist file ${filePath} could not be read (${code ?? 'unknown error'})`);
  }
  return parseWhitelist(text, filePath);
}

export function parseWhitelist(text: string, source: string): LoadedWhitelist {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (err) {
    throw new WhitelistError(`Whitelist file ${source} is not valid YAML: ${(err as Error).message.split('\n')[0]}`);
  }

  if (doc === null || typeof doc !== 'object' || Array.isArray(doc) || !('events' in doc)) {
    throw new WhitelistError(`Whitelist file ${source} must be a mapping with an "events" list`);
  }
  const events = (doc as { events: unknown }).events ?? [];
  if (!Array.isArray(events)) {
    throw new WhitelistError(`Whitelist file ${source}: "events" must be a list`);
  }

  const unknown = events.filter((e) => !isScEventType(e)).map((e) => JSON.stringify(e));
  if (unknown.length > 0) {
    throw new WhitelistError(
      `Whitelist file ${source} has unknown event types: ${unknown.join(', ')}. Known types: ${SC_EVENT_TYPES.join(', ')}`,
    );
  }

  const types = new Set(events as ScEventType[]);
  const warnings =
    types.size === 0 ? [`Whitelist file ${source} lists no event types; sc-link will relay nothing`] : [];
  return { types, warnings };
}
