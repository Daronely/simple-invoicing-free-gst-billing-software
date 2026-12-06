/**
 * Turning a stored phone number into something wa.me will accept.
 *
 * Nothing in this app normalises phone numbers: `Ledger.phone_number` and
 * `Invoice.ledger_phone` are free text, filled in by hand over years — with or
 * without a `+`, with spaces, dashes, brackets, an STD `0`, or nothing at all.
 * wa.me wants bare digits including a country code, so the gap has to be closed
 * here, and it can only be closed by guessing.
 *
 * The guess is therefore deliberately narrow, and every uncertain case answers
 * `null` rather than inventing a country code. A wrong guess does not fail
 * loudly — it silently addresses a customer's invoice to a stranger who happens
 * to own that number in another country. `null` costs the user two taps in
 * WhatsApp's own contact picker, which is the cheaper mistake by a wide margin.
 */

/**
 * Best-effort E.164-ish digits for wa.me, or `null` when the input is not
 * confidently a phone number (#1401).
 *
 * - two numbers in one field: the first part that is a full number on its
 *   own is used — a part with too few digits (`+91`, `Flat 4`) is a country
 *   code or a label, not a phone number, and must not count as "the first
 *   number"
 * - a bracketed trunk zero (`(0)`, as in `+44 (0)20 …`) is removed
 * - any `+` before the first digit — a label, or the invisible direction
 *   marks that come along when a number is copied from a phone or chat app —
 *   counts as the international marker, so `Mob: +65 …` is not given `91`
 * - with a `+` or `00` in front, the country code is the caller's own:
 *   `91` keeps exactly 10 digits after one optional trunk zero, any other
 *   country is used as typed when it has 8 to 15 digits — `91` is never added
 * - without one, a single leading `0` is dropped, 10 digits get the default
 *   country code, `91` + trunk zero + 10 digits keeps its country code, and
 *   11 to 13 digits are used as-is
 * - anything else — empty, too short, too long, or text — is `null`
 */
export function toWhatsAppNumber(
  raw: string | null | undefined,
  defaultCountryCode = '91',
): string | null {
  if (!raw) {
    return null;
  }

  // The split is for two whole phone numbers. A part with too few digits to
  // be a phone number on its own (`+91`, `Flat 4`) must not count as "the
  // first number": the first part that is a full number is used.
  const pieces = raw.split(/[,;/&]|\bor\b|\band\b|\n/i);
  for (const piece of pieces) {
    const number = numberFromPiece(piece.trim(), defaultCountryCode);
    if (number !== null) {
      return number;
    }
  }
  return null;
}

/**
 * The digits of one already-split piece, under the rules above — `null` when
 * the piece is not confidently a phone number on its own.
 */
function numberFromPiece(raw: string, cc: string): string | null {
  // A `(0)` is the trunk zero, which wa.me does not want (`+44 (0)20 …`).
  const noTrunkZero = raw.replace(/\(\s*0\s*\)/g, '');
  // Keep only the digits, remembering how the number was written: a `+`
  // anywhere before the first digit (also `(+91)`, a label, or an invisible
  // direction mark) or `00` means the country code is the caller's own.
  const digits = noTrunkZero.replace(/\D/g, '');
  const international = /^[^\d]*\+/.test(noTrunkZero) || digits.startsWith('00');

  let number: string | null;
  if (international) {
    const body = digits.startsWith('00') && !noTrunkZero.includes('+') ? digits.slice(2) : digits;
    if (body.startsWith(cc)) {
      // `+91 0 98765 43210`: one trunk zero straight after the country code,
      // then exactly 10 digits — or it cannot be made valid.
      let rest = body.slice(cc.length);
      if (rest.startsWith('0')) {
        rest = rest.slice(1);
      }
      number = rest.length === 10 ? cc + rest : null;
    } else {
      // Never add `91` in front of a foreign number: that is how a reminder
      // goes to a stranger who happens to own that number.
      number = body.length >= 8 && body.length <= 15 ? body : null;
    }
  } else {
    let national = digits.startsWith('0') ? digits.slice(1) : digits;
    if (national.length === 10) {
      number = cc + national;
    } else if (national.startsWith(cc + '0') && national.length === cc.length + 11) {
      // `91 098111 22233` typed without the plus: the same trunk zero.
      number = national.slice(0, cc.length) + national.slice(cc.length + 1);
    } else {
      number = national.length >= 11 && national.length <= 13 ? national : null;
    }
  }

  // wa.me rejects any number with a leading zero outright.
  return number !== null && !number.startsWith('0') ? number : null;
}

/**
 * A wa.me deep link for `message`, addressed to `number` when there is one.
 *
 * With no number WhatsApp opens its own contact picker holding the message —
 * the intended path for every number `toWhatsAppNumber` would not vouch for,
 * not a degraded one.
 */
export function buildWhatsAppUrl(number: string | null, message: string): string {
  const baseUrl = number ? `https://wa.me/${number}` : 'https://wa.me/';
  return message ? `${baseUrl}?text=${encodeURIComponent(message)}` : baseUrl;
}
