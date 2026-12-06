import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/* The terms card is not rendered in tests (no DOM), so the wiring of the
   Settings half of #1320 is checked in its source, as other cards here do. */
const source = readFileSync(new URL('./CompanyPage.tsx', import.meta.url), 'utf8');

describe('the invoice terms card, Settings half of #1320', () => {
  it('tells the owner numbers are added for them, tied to the input', () => {
    expect(source).toContain('aria-describedby="new-term-hint"');
    expect(source).toContain('Type only the words. Numbers are added for you.');
    expect(source).toMatch(/className="field-hint" id="new-term-hint"/);
  });

  it('shows each saved term without its typed marker, like the bill does', () => {
    expect(source).toMatch(/\{stripTermMarker\(term\.content\)\}/);
  });

  it('still loads the saved text exactly as it is for editing', () => {
    expect(source).toMatch(/setEditContent\(term\.content\)/);
  });
});
