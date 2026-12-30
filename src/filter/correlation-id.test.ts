import { validate, version } from 'uuid';
import { CORRELATION_NAMESPACE, correlationId } from './correlation-id';

const SESSION = '0f8b6a52-3c1d-4e0a-9b7f-2d5c8e1a4b60';

describe('correlationId (technical-architecture 4.2, 7.3)', () => {
  it('is a valid UUID v5', () => {
    const id = correlationId(SESSION, '918273', 0);
    expect(validate(id)).toBe(true);
    expect(version(id)).toBe(5);
  });

  it('is deterministic: same inputs, same id', () => {
    expect(correlationId(SESSION, '918273', 0)).toBe(correlationId(SESSION, '918273', 0));
  });

  it('pins the encoding and namespace (a change would break dedupe in BitBrat)', () => {
    expect(validate(CORRELATION_NAMESPACE)).toBe(true);
    expect(correlationId(SESSION, '918273', 0)).toMatchSnapshot();
  });

  it.each([
    ['session', () => correlationId('7d2e1f00-0000-4000-8000-000000000001', '918273', 0)],
    ['sequence', () => correlationId(SESSION, '918274', 0)],
    ['eventIndex', () => correlationId(SESSION, '918273', 1)],
  ])('changes when the %s changes', (_field, other) => {
    expect(other()).not.toBe(correlationId(SESSION, '918273', 0));
  });

  it('keeps uint64 sequences above 2^53 distinct', () => {
    const a = correlationId(SESSION, '18446744073709551614', 0);
    const b = correlationId(SESSION, '18446744073709551615', 0);
    expect(a).not.toBe(b);
    expect(validate(b)).toBe(true);
  });

  it('separators keep (sequence, index) pairs from colliding', () => {
    expect(correlationId(SESSION, '1', 12)).not.toBe(correlationId(SESSION, '11', 2));
  });

  it('gives 10 000 distinct ids for 10 000 distinct events', () => {
    const ids = new Set<string>();
    for (let seq = 0; seq < 2500; seq += 1) for (let i = 0; i < 4; i += 1) ids.add(correlationId(SESSION, String(seq), i));
    expect(ids.size).toBe(10_000);
  });
});
