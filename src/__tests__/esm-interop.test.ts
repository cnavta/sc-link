import { v5 as uuidv5, validate } from 'uuid';

// uuid 12+ ships ESM only, which Jest's CommonJS runtime cannot require. sc-link pins uuid 11.1.x (CommonJS,
// still patched) instead; sprint 4's deterministic correlationId depends on this import working under Jest.
describe('ESM-only dependencies load under Jest', () => {
  it('uuid v5 is deterministic and valid', () => {
    const ns = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
    const a = uuidv5('x', ns);
    expect(a).toBe(uuidv5('x', ns));
    expect(validate(a)).toBe(true);
  });
});
