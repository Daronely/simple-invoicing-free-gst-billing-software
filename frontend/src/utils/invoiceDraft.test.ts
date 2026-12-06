import { describe, expect, test } from 'vitest';
import { invoiceDraftSnapshot, shouldRetakePristine, type InvoiceDraft, type InvoiceDraftItem } from './invoiceDraft';

function item(overrides: Partial<InvoiceDraftItem> = {}): InvoiceDraftItem {
  return {
    id: 1,
    productId: '7',
    quantity: '1',
    unit_price: '250',
    description: '',
    discount_type: '',
    discount_value: '',
    serials: [],
    ...overrides,
  };
}

function draft(overrides: Partial<InvoiceDraft> = {}): InvoiceDraft {
  return {
    ledgerId: '3',
    voucherType: 'sales',
    taxInclusive: false,
    invoiceDate: '2026-04-10',
    dueDateMode: 'none',
    dueDate: '',
    dueDateDays: '',
    referenceNotes: '',
    placeOfSupplyChoice: '',
    tcsForm: { sectionId: '', rateText: null, amountText: null },
    items: [item()],
    ...overrides,
  };
}

describe('invoiceDraftSnapshot', () => {
  test('is the same for an untouched form', () => {
    expect(invoiceDraftSnapshot(draft())).toBe(invoiceDraftSnapshot(draft()));
  });

  test.each<[string, Partial<InvoiceDraft>]>([
    ['ledger', { ledgerId: '4' }],
    ['voucher type', { voucherType: 'purchase' }],
    ['tax-inclusive toggle', { taxInclusive: true }],
    ['invoice date', { invoiceDate: '2026-04-11' }],
    ['due date mode', { dueDateMode: 'days' }],
    ['exact due date', { dueDate: '2026-05-10' }],
    ['due in days', { dueDateDays: '30' }],
    ['reference notes', { referenceNotes: 'PO 4471' }],
    ['an added line', { items: [item(), item({ id: 2 })] }],
  ])('changes when the %s changes', (_field, change) => {
    expect(invoiceDraftSnapshot(draft(change))).not.toBe(invoiceDraftSnapshot(draft()));
  });

  test.each<[string, Partial<InvoiceDraftItem>]>([
    ['product', { productId: '8' }],
    ['quantity', { quantity: '2' }],
    ['unit price', { unit_price: '300' }],
    ['description', { description: 'Gift wrapped' }],
    ['discount type', { discount_type: 'percentage' }],
    ['discount value', { discount_value: '5' }],
    ['serials', { serials: ['SN-001'] }],
  ])('changes when a line %s changes', (_field, change) => {
    expect(invoiceDraftSnapshot(draft({ items: [item(change)] }))).not.toBe(invoiceDraftSnapshot(draft()));
  });

  test('ignores line ids, so adding a line and removing the original loses nothing', () => {
    expect(invoiceDraftSnapshot(draft({ items: [item({ id: 2 })] }))).toBe(invoiceDraftSnapshot(draft()));
  });

  test('detects choosing a TCS section without changing another invoice field', () => {
    const selected = draft({ tcsForm: { sectionId: '7', rateText: null, amountText: null } });
    expect(invoiceDraftSnapshot(selected)).not.toBe(invoiceDraftSnapshot(draft()));
  });

  test.each([
    { sectionId: '7', rateText: '3.5', amountText: null },
    { sectionId: '7', rateText: null, amountText: '12.34' },
    { sectionId: '7', rateText: null, amountText: '0' },
  ])('detects a TCS override independently of its section', (tcsForm) => {
    const suggested = draft({ tcsForm: { sectionId: '7', rateText: null, amountText: null } });
    expect(invoiceDraftSnapshot(draft({ tcsForm }))).not.toBe(invoiceDraftSnapshot(suggested));
  });

  test('returning to No TCS restores the original snapshot', () => {
    const edited = draft({ tcsForm: { sectionId: '7', rateText: '3.5', amountText: '12.34' } });
    edited.tcsForm = { sectionId: '', rateText: null, amountText: null };
    expect(invoiceDraftSnapshot(edited)).toBe(invoiceDraftSnapshot(draft()));
  });

  test('keeps line order', () => {
    const a = item({ productId: '7' });
    const b = item({ id: 2, productId: '8' });
    expect(invoiceDraftSnapshot(draft({ items: [a, b] }))).not.toBe(invoiceDraftSnapshot(draft({ items: [b, a] })));
  });
});

describe('shouldRetakePristine', () => {
  const atLoad = invoiceDraftSnapshot(draft());

  test('an untouched form retakes the snapshot, so a prefill is not an edit', () => {
    expect(shouldRetakePristine(atLoad, atLoad, atLoad)).toBe(true);
  });

  test('a form the user has typed into keeps its pristine snapshot', () => {
    const typed = invoiceDraftSnapshot(draft({ referenceNotes: 'half-typed note' }));
    expect(shouldRetakePristine(atLoad, atLoad, typed)).toBe(false);
  });

  test('a typed quantity is an edit too, not just a text field', () => {
    const typed = invoiceDraftSnapshot(draft({ items: [item({ quantity: '3' })] }));
    expect(shouldRetakePristine(atLoad, atLoad, typed)).toBe(false);
  });

  test('a snapshot already retaken, or not taken yet, is left alone', () => {
    expect(shouldRetakePristine(null, atLoad, atLoad)).toBe(false);
    expect(shouldRetakePristine(atLoad, null, atLoad)).toBe(false);
  });

  test('a draft that has not been loaded yet does not retake', () => {
    expect(shouldRetakePristine(atLoad, atLoad, null)).toBe(false);
  });
});
