import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/* #1483. The tests run without a DOM, so how the composer wires the Sales person box
   is read from the source; the choices themselves are tested in salesPersons.test.ts. */
const page = readFileSync(fileURLToPath(new URL('./InvoicesPageView.tsx', import.meta.url)), 'utf8');
const body = (name: string) => {
  const start = page.indexOf(`function ${name}(`);
  expect(start, name).toBeGreaterThan(0);
  return page.slice(start, page.indexOf('\n  }\n', start));
};

describe('the composer Sales person box', () => {
  it('shows only on sales bills while the setting is on', () => {
    expect(page).toContain("const salesPersonShown = salesPersonsOn && voucherType === 'sales';");
    expect(page).toContain('{salesPersonShown ? (');
  });

  it('sits right after Invoice date in the same field grid, as the third column on desktop', () => {
    const date = page.indexOf('<label htmlFor="invoice-date">');
    const box = page.indexOf('<label htmlFor="invoice-sales-person">');
    expect(date).toBeGreaterThan(0);
    expect(box).toBeGreaterThan(date);
    expect(page.slice(date, box)).not.toContain('className="field-grid');
    expect(page).toContain("className={`field-grid${salesPersonShown ? ' composer-header--sales-person' : ''}`}");
    expect(page).toContain('Sales person <span className="field-label__optional">(optional)</span>');
  });

  it('starts a new bill and a conversion at the remembered person', () => {
    const remembered = 'setSalesPersonPick(String(readLastSalesPersonId(salesPersonCompanyId) ?? \'\'));';
    expect(body('resetInvoiceForm')).toContain(remembered);
    expect(body('startConverting')).toContain(remembered);
    expect(body('startConvertingChallan')).toContain(remembered);
  });

  it('shows the bill\'s own person on an edit, kept even when removed', () => {
    const edit = body('startEditingInvoice');
    expect(edit).toContain('setSalesPersonPick(invoice.sales_person_id ? String(invoice.sales_person_id) : \'\');');
    expect(edit).toContain('setKeptSalesPerson(invoice.sales_person_id && invoice.sales_person_name');
    expect(edit).not.toContain('readLastSalesPersonId');
  });

  it('copies a duplicated or repeated bill\'s person, and keeps no removed one', () => {
    const copy = body('startDuplicatingInvoice');
    expect(copy).toContain("setSalesPersonPick(invoice.voucher_type === 'sales' && invoice.sales_person_id ? String(invoice.sales_person_id) : '');");
    expect(copy).toContain('setKeptSalesPerson(null);');
  });

  it('sends the box only through salesPersonPayload', () => {
    expect(page).toContain('...salesPersonPayload(salesPersonsOn, voucherType, salesPersonValue),');
  });

  it('remembers the pick after a new bill is saved, never after an edit', () => {
    const submit = page.slice(page.indexOf('async function handleSubmitInvoice'));
    const remember = submit.indexOf('rememberSalesPersonId(');
    expect(remember).toBeGreaterThan(0);
    expect(submit.slice(remember - 200, remember)).toContain('if (!editingInvoiceId && salesPersonShown && salesPersonsQuery.data) {');
    // Before the form resets (which reads it back), on the success path.
    const reset = submit.indexOf('resetInvoiceForm();', remember);
    expect(reset).toBeGreaterThan(remember);
    expect(submit.slice(remember, reset)).not.toContain('catch');
    expect(page.match(/rememberSalesPersonId\(/g)).toHaveLength(1);
  });
});
