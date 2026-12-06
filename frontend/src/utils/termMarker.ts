/**
 * One typed list marker off the start of a saved term (#1320).
 *
 * Terms are serial-numbered by the app, and owners type their own marker the
 * way they write it on paper ("1. Goods once sold…"), so a bill used to print
 * "1. 1. Goods once sold…". This is the Settings half: the saved-terms list
 * shows what the bill prints, by dropping one typed marker from the start of
 * the term — the same rule as the PDF half in
 * backend/src/services/pdf_templates/builders.py (`_TYPED_MARKER`).
 *
 * The digit range is `\p{Nd}` under the `u` flag — every decimal digit of
 * every script, exactly what Python's `\d` accepts in the PDF half of the
 * rule — instead of a hand-listed ASCII-and-Devanagari class that would skip
 * a Bengali "১.". A marker counts only when a space or tab follows it,
 * so "1.5 kg free" or "-5% off" stays as typed.
 */
const TYPED_MARKER =
  /^(?:\(?(?:\p{Nd}{1,3}|[ivx]{1,4})\)|(?:\p{Nd}{1,3}|[ivx]{1,4})[.)]|[-\u2022*\u2013])[ \t]+/u;

export function stripTermMarker(content: string): string {
  return content.replace(TYPED_MARKER, '');
}
