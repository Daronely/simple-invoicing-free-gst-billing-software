import { describe, expect, test } from 'vitest';
import { buildWhatsAppUrl, toWhatsAppNumber } from './phone.ts';

describe('toWhatsAppNumber — 10 digits get the default country code', () => {
  test('a bare Indian mobile', () => {
    expect(toWhatsAppNumber('9876543210')).toBe('919876543210');
  });

  test('spaces and dashes are stripped first', () => {
    expect(toWhatsAppNumber('98765-43210')).toBe('919876543210');
    expect(toWhatsAppNumber('98765 43210')).toBe('919876543210');
  });

  test('a leading STD zero is dropped, leaving 10', () => {
    expect(toWhatsAppNumber('09876543210')).toBe('919876543210');
  });

  test('a bracketed landline with an STD zero', () => {
    expect(toWhatsAppNumber('(044) 2345-6789')).toBe('914423456789');
  });

  test('the country code is overridable', () => {
    expect(toWhatsAppNumber('5551234567', '1')).toBe('15551234567');
  });
});

describe('toWhatsAppNumber — 11 to 13 digits are taken as-is', () => {
  test('a +91 number keeps its own country code', () => {
    expect(toWhatsAppNumber('+91 98765 43210')).toBe('919876543210');
  });

  test('11 digits, the lower bound', () => {
    expect(toWhatsAppNumber('12345678901')).toBe('12345678901');
  });

  test('13 digits, the upper bound', () => {
    expect(toWhatsAppNumber('1234567890123')).toBe('1234567890123');
  });

  test('a UK number written with its trunk zero in brackets', () => {
    // #1401: the bracketed trunk zero is removed, so the country code is
    // followed by the real national number, not the zero WhatsApp rejects.
    expect(toWhatsAppNumber('+44 (0)20 7946 0958')).toBe('442079460958');
    expect(toWhatsAppNumber('+44 20 7946 0958')).toBe('442079460958');
  });

  test('+91 with a trunk zero in brackets', () => {
    expect(toWhatsAppNumber('+91 (0) 98765-43210')).toBe('919876543210');
    expect(toWhatsAppNumber('(+91) 098111 22233')).toBe('919811122233');
  });

  test('a foreign number is used as typed, never given 91 in front', () => {
    expect(toWhatsAppNumber('+65 9123 4561')).toBe('6591234561');
  });

  test('a + after a label is still the caller’s own country code', () => {
    // Vikram: the `+` was only recognised when nothing but brackets or spaces
    // came before it, so a label — or the invisible direction marks that
    // come along when a number is copied from a phone or chat app — turned a
    // foreign number into a stranger’s Indian one.
    expect(toWhatsAppNumber('Mob: +65 9123 4561')).toBe('6591234561');
    expect(toWhatsAppNumber('\u202a+65 9123 4561\u202c')).toBe('6591234561');
  });

  test('the default country code is not prefixed twice', () => {
    expect(toWhatsAppNumber('919876543210')).toBe('919876543210');
  });
});

describe('toWhatsAppNumber — a 00 international prefix is dropped whole', () => {
  // Regression: dropping only one of the two zeroes left '0919876543210', and
  // wa.me rejects any number with a leading zero, so the share silently failed.
  test('0091 is the same number as +91', () => {
    expect(toWhatsAppNumber('0091 98765 43210')).toBe('919876543210');
  });

  test('00 with a non-default country code', () => {
    expect(toWhatsAppNumber('00 1 415 555 2671')).toBe('14155552671');
  });

  test('no result ever keeps a leading zero', () => {
    for (const raw of ['0091 98765 43210', '09876543210', '0091234567890']) {
      const out = toWhatsAppNumber(raw);
      if (out !== null) {
        expect(out.startsWith('0')).toBe(false);
      }
    }
  });
});

describe('toWhatsAppNumber — two numbers in one field use the first (#1401)', () => {
  test.each([
    ['a slash', '98765 43210 / 91234 56789'],
    ['a comma', '98765 43210, 91234 56789'],
    ['a semicolon', '98765 43210; 91234 56789'],
    ['the word or', '98765 43210 or 91234 56789'],
    ['the word and', '98765 43210 and 91234 56789'],
    ['an ampersand', '98765 43210 & 91234 56789'],
  ])('%s → the first number', (_label, input) => {
    expect(toWhatsAppNumber(input)).toBe('919876543210');
  });

  test('the first piece that has digits wins', () => {
    // `91234 56789` is a full number on its own, so it wins.
    expect(toWhatsAppNumber('/ 91234 56789')).toBe('919123456789');
  });

  test('a country code or a label before the separator is not the first number (#1408)', () => {
    // Naina: the split is for two whole phone numbers. `+91` is a country
    // code and `Flat 4` a label, not numbers of their own — the mobile
    // number is still there in the next part.
    expect(toWhatsAppNumber('+91/9876543210')).toBe('919876543210');
    expect(toWhatsAppNumber('Flat 4, 9876543210')).toBe('919876543210');
    // A landline in two parts (040 is Hyderabad’s code) is no number at
    // all: the hint is right.
    expect(toWhatsAppNumber('040/23456789')).toBeNull();
  });

  test('spaces are not a separator', () => {
    expect(toWhatsAppNumber('98765 43210')).toBe('919876543210');
  });
});

describe('toWhatsAppNumber — anything uncertain is null, never a guess', () => {
  test('a short typed number is not a number WhatsApp can use', () => {
    expect(toWhatsAppNumber('98765 4321')).toBeNull();
    expect(toWhatsAppNumber('+91 98765 4321')).toBeNull();
    expect(toWhatsAppNumber('call after 5')).toBeNull();
  });

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['empty string', ''],
    ['whitespace only', '   '],
    ['plain text', 'not a phone'],
    ['a placeholder dash', '-'],
    ['too short', '12345'],
    ['nine digits, one shy of national', '987654321'],
    ['a lone zero after stripping', '00'],
    ['too long', '12345678901234'],
    ['an extension glued on', '+91 98765 43210 x1234'],
  ])('%s → null', (_label, input) => {
    expect(toWhatsAppNumber(input)).toBeNull();
  });
});

describe('buildWhatsAppUrl', () => {
  test('opens a number directly when no prefilled message is needed', () => {
    expect(buildWhatsAppUrl(toWhatsAppNumber('(98765) 43210'), '')).toBe('https://wa.me/919876543210');
  });

  test('uses the contact picker for uncertain numbers without a message', () => {
    expect(buildWhatsAppUrl(toWhatsAppNumber('12345'), '')).toBe('https://wa.me/');
  });

  test('addresses the number when there is one', () => {
    expect(buildWhatsAppUrl('919876543210', 'Invoice INV-1\nhttps://x.test/s/abc')).toBe(
      'https://wa.me/919876543210?text=Invoice%20INV-1%0Ahttps%3A%2F%2Fx.test%2Fs%2Fabc',
    );
  });

  test('falls back to WhatsApp’s contact picker with no number', () => {
    expect(buildWhatsAppUrl(null, 'Invoice INV-1')).toBe('https://wa.me/?text=Invoice%20INV-1');
  });

  test('an unvouched-for number reaches the picker, not a stranger', () => {
    expect(buildWhatsAppUrl(toWhatsAppNumber('12345'), 'hi')).toBe('https://wa.me/?text=hi');
  });
});
