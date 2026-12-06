import { describe, expect, test } from 'vitest';
import { stripTermMarker } from './termMarker.ts';

/* The same cases as the PDF half in
   backend/tests (terms_lines, #1334): one typed marker goes, the serial stays
   the app's, and only when a space or tab follows the marker. */
describe('stripTermMarker (#1320)', () => {
  test.each([
    ['1. Goods once sold will not be taken back.', 'Goods once sold will not be taken back.'],
    ['10. Disputes subject to Pune jurisdiction.', 'Disputes subject to Pune jurisdiction.'],
    ['1) Goods once sold', 'Goods once sold'],
    ['(1) Goods once sold', 'Goods once sold'],
    ['i. Goods once sold', 'Goods once sold'],
    ['iv. Goods once sold', 'Goods once sold'],
    ['iv) Goods once sold', 'Goods once sold'],
    ['(i) Goods once sold', 'Goods once sold'],
    ['\u09e7. Goods once sold', 'Goods once sold'],
    ['- Goods once sold', 'Goods once sold'],
    ['\u2022 Goods once sold', 'Goods once sold'],
    ['* Goods once sold', 'Goods once sold'],
    ['\u2013 Goods once sold', 'Goods once sold'],
    ['\u0967. \u0921\u093f\u0932\u0940\u0935\u0930\u0940 \u0928\u0939\u0940\u0902', '\u0921\u093f\u0932\u0940\u0935\u0930\u0940 \u0928\u0939\u0940\u0902'],
    // Only the first marker goes, and the marker's space with it.
    ['1.  2. Double typed', '2. Double typed'],
  ])('%s → %s', (input, expected) => {
    expect(stripTermMarker(input)).toBe(expected);
  });

  test.each([
    '1.5 kg free sample with every carton.',
    '-5% off on the next bill.',
    '2024. Goods once sold will not be taken back.',
    '18% p.a. interest on late payment.',
    'Goods once sold, no marker at all.',
    // Hindi text with no marker keeps its start (#1320, acceptance 10).
    '\u092e\u093e\u0932 \u090f\u0915 \u092c\u093e\u0930 \u092c\u093f\u0915\u093e, \u0935\u093e\u092a\u0938 \u0928\u0939\u0940\u0902',
    '1.',
    '-',
  ])('%s stays as typed', (input) => {
    expect(stripTermMarker(input)).toBe(input);
  });
});
