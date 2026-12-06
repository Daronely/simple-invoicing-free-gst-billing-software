import { describe, expect, it } from 'vitest';
import {
  billedRateChange,
  billedRateNote,
  currentRateButtonLabel,
  lineAtCurrentRate,
  lineGstRateFor,
  savedLineGstRate,
  savedRateAfterPick,
  withEditGstRates,
} from './billedRate';
import { computeInvoiceTotals, gstHeads } from '../../utils/invoiceTotals';

/* #1390: the bottle was billed at 12%; the item is at 18% now. */
const bottle = { id: 7, gst_rate: 18 };
const towel = { id: 8, gst_rate: 5 };
const oldBottleLine = { productId: '7', savedGstRate: 12 };
const oldTowelLine = { productId: '8', savedGstRate: 5 };

describe('savedLineGstRate', () => {
  it('keeps the rate a line was billed at', () => {
    expect(savedLineGstRate(12, 'sales')).toBe(12);
    expect(savedLineGstRate(2.5, 'purchase')).toBe(2.5);
    expect(savedLineGstRate(0, 'sales')).toBe(0);
    expect(savedLineGstRate(0.25, 'sales')).toBe(0.25);
  });

  it('leaves an off-slab sales rate to the item, as the server does (#1381); a purchase keeps it', () => {
    expect(savedLineGstRate(15, 'sales')).toBeUndefined();
    expect(savedLineGstRate(15, 'purchase')).toBe(15);
  });

  it('has nothing to keep without a rate', () => {
    expect(savedLineGstRate(null, 'sales')).toBeUndefined();
    expect(savedLineGstRate(undefined, 'purchase')).toBeUndefined();
  });
});

describe('lineGstRateFor', () => {
  it('prices an old line at its billed rate, not the item rate today', () => {
    expect(lineGstRateFor(oldBottleLine, bottle)).toBe(12);
  });

  it('prices a new line, or one with no billed rate, at the item rate', () => {
    expect(lineGstRateFor({}, bottle)).toBe(18);
    expect(lineGstRateFor({ savedGstRate: undefined }, towel)).toBe(5);
    expect(lineGstRateFor({}, undefined)).toBe(0);
  });

  it('keeps a billed 0% (nil-rated) line at 0%', () => {
    expect(lineGstRateFor({ savedGstRate: 0 }, bottle)).toBe(0);
  });

  it('makes the bill total the saved total: ₹637.00, not ₹643.00', () => {
    const lines = [
      { quantity: 1, unitPrice: 100, gstRate: lineGstRateFor(oldBottleLine, bottle) },
      { quantity: 2, unitPrice: 250, gstRate: lineGstRateFor(oldTowelLine, towel) },
    ];
    const totals = computeInvoiceTotals(lines, { taxInclusive: false, applyRoundOff: false, interstateSupply: false });
    expect(totals.total).toBe(637);
    expect(totals.taxAmount).toBe(37);
    expect(gstHeads(totals.taxAmount, false)).toEqual({ cgstAmount: 18.5, sgstAmount: 18.5, igstAmount: 0 });
    expect(gstHeads(totals.taxAmount, true)).toEqual({ cgstAmount: 0, sgstAmount: 0, igstAmount: 37 });
  });
});

describe('billedRateNote for a quotation (#1505)', () => {
  it('says the quoted rate, the current rate, and to make a new quotation', () => {
    expect(billedRateNote({ billed: 18, current: 28 }, 'quotation')).toBe('Quoted at 18% GST. The item is now 28%. To quote at 28%, make a new quotation.');
    expect(billedRateNote({ billed: 2.5, current: 5 }, 'quotation')).toBe('Quoted at 2.5% GST. The item is now 5%. To quote at 5%, make a new quotation.');
  });

  it('says make a new proforma invoice on a proforma', () => {
    expect(billedRateNote({ billed: 18, current: 28 }, 'proforma')).toBe('Quoted at 18% GST. The item is now 28%. To quote at 28%, make a new proforma invoice.');
  });

  it('leaves the bill note as it was', () => {
    expect(billedRateNote({ billed: 12, current: 18 })).toBe('Billed at 12% GST. The item is now 18%.');
  });
});

describe('billedRateChange', () => {
  it('names the billed and current rates when the item rate has changed', () => {
    expect(billedRateChange(oldBottleLine, bottle)).toEqual({ billed: 12, current: 18 });
  });

  it('is null for a line whose rate has not changed, a new line, and a line with no item', () => {
    expect(billedRateChange(oldTowelLine, towel)).toBeNull();
    expect(billedRateChange({}, bottle)).toBeNull();
    expect(billedRateChange(oldBottleLine, undefined)).toBeNull();
  });
});

describe('the note', () => {
  it('says what the line was billed at and what the item is now', () => {
    expect(billedRateNote({ billed: 12, current: 18 })).toBe('Billed at 12% GST. The item is now 18%.');
    expect(currentRateButtonLabel(18)).toBe('Use 18%');
  });

  it('writes other rates as the GST column does', () => {
    expect(billedRateNote({ billed: 2.5, current: 0.25 })).toBe('Billed at 2.5% GST. The item is now 0.25%.');
    expect(currentRateButtonLabel(2.5)).toBe('Use 2.5%');
  });
});

describe('Use 18%', () => {
  it('prices that line at the item rate and drops its note', () => {
    const line = lineAtCurrentRate({ id: 1, ...oldBottleLine, quantity: '3' });
    expect(line).toEqual({ id: 1, productId: '7', quantity: '3' });
    expect(lineGstRateFor(line, bottle)).toBe(18);
    expect(billedRateChange(line, bottle)).toBeNull();
  });
});

describe('savedRateAfterPick', () => {
  it('drops the billed rate when another item is picked', () => {
    expect(savedRateAfterPick(oldBottleLine, towel.id)).toBeUndefined();
  });

  it('keeps it when the same item is picked again, or typed back after its name was typed over', () => {
    expect(savedRateAfterPick(oldBottleLine, bottle.id)).toBe(12);
    expect(savedRateAfterPick({ productId: '', droppedPick: { productId: '7' }, savedGstRate: 12 }, bottle.id)).toBe(12);
    expect(savedRateAfterPick({ productId: '', droppedPick: { productId: '7' }, savedGstRate: 12 }, towel.id)).toBeUndefined();
  });
});

describe('withEditGstRates', () => {
  const inputs = [
    { product_id: 7, quantity: 1, unit_price: 100 },
    { product_id: 8, quantity: 2, unit_price: 250 },
    { product_id: 8, quantity: 1, unit_price: 250 },
  ];
  type Line = { productId: string; savedGstRate?: number };
  const lines: Line[] = [oldBottleLine, oldTowelLine, { productId: '8' }];
  const products = [bottle, towel, towel];

  it('sends each line\'s rate on an edit: billed for old lines, the item rate for a new one', () => {
    expect(withEditGstRates(inputs, lines, (i) => products[i], true).map((line) => line.gst_rate)).toEqual([12, 5, 5]);
  });

  it('sends the item rate after Use 18%', () => {
    const used: Line[] = [lineAtCurrentRate(oldBottleLine), oldTowelLine, { productId: '8' }];
    expect(withEditGstRates(inputs, used, (i) => products[i], true)[0].gst_rate).toBe(18);
  });

  it('sends no rate on a new bill, so the server prices it from the items', () => {
    const created = withEditGstRates(inputs, lines, (i) => products[i], false);
    expect(created).toEqual(inputs);
    expect(created.some((line) => 'gst_rate' in line)).toBe(false);
  });

  it('leaves the rate out when neither the line nor its item knows it', () => {
    const [line] = withEditGstRates([inputs[0]], [{}], () => undefined, true);
    expect('gst_rate' in line).toBe(false);
    const [old] = withEditGstRates([inputs[0]], [oldBottleLine], () => undefined, true);
    expect(old.gst_rate).toBe(12);
  });
});
