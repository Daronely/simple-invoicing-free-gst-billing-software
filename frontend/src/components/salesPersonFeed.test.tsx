import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import InvoicesCompactCard from './InvoicesCompactCard';
import InvoicesTable from './InvoicesTable';
import type { Invoice } from '../types/api';

/* #1483: the Sales person column on the Invoice Feed table and the line on its cards. */
function invoice(overrides: Partial<Invoice>): Invoice {
  return {
    id: 4,
    invoice_number: 'INV-2026-004',
    voucher_type: 'sales',
    status: 'active',
    payment_status: 'unpaid',
    total_amount: 17700,
    total_tax_amount: 2700,
    invoice_date: '2026-12-01',
    due_date: null,
    ledger_id: 7,
    ledger: { name: 'Rao Electricals' },
    items: [],
    ...overrides,
  } as Invoice;
}

const withRavi = invoice({ id: 1, invoice_number: 'INV-1', sales_person_id: 1, sales_person_name: 'Ravi' });
const withImran = invoice({ id: 2, invoice_number: 'INV-2', sales_person_id: 3, sales_person_name: 'Imran' });
const without = invoice({ id: 3, invoice_number: 'INV-3', sales_person_id: null, sales_person_name: null });
const removed = new Set([3]);

function table(invoices: Invoice[], salesPersonsOn: boolean) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <InvoicesTable invoices={invoices} currencyCode="INR" onRowClick={vi.fn()} salesPersonsOn={salesPersonsOn} removedSalesPersonIds={removed} />
    </MemoryRouter>,
  );
}

function card(inv: Invoice, salesPersonsOn: boolean) {
  return renderToStaticMarkup(
    <InvoicesCompactCard invoice={inv} currencyCode="INR" onPreview={vi.fn()} salesPersonsOn={salesPersonsOn} removedSalesPersonIds={removed} />,
  );
}

describe('Invoice Feed table', () => {
  test('puts a Sales person column right after the customer when a listed bill has one', () => {
    const html = table([withRavi, withImran, without], true);
    const headers = [...html.matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((m) => m[1]);
    expect(headers).toEqual(['Invoice #', 'Date', 'Due', 'Buyer / Supplier', 'Sales person', 'Amount', 'Type', 'Status']);
    const cells = [...html.matchAll(/<\/div><\/td><td>([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(cells).toEqual(['Ravi', 'Imran (removed)', '']);
  });

  test('looks exactly as before when no listed bill has a person', () => {
    expect(table([without], true)).toBe(table([without], false));
    expect(table([without], true)).not.toContain('Sales person');
  });

  test('shows nothing while the setting is off, even on bills with a name', () => {
    expect(table([withRavi], false)).not.toContain('Sales person');
    expect(table([withRavi], false)).not.toContain('Ravi');
  });
});

describe('Invoice Feed card', () => {
  test('has one muted line under the customer on a bill with a person', () => {
    const html = card(withRavi, true);
    expect(html).toContain('<p class="invoice-compact-card__meta">Sales person: Ravi</p>');
    expect(html.indexOf('Rao Electricals')).toBeLessThan(html.indexOf('Sales person: Ravi'));
    expect(html.indexOf('Sales person: Ravi')).toBeLessThan(html.indexOf('Bill INV-1'));
    expect(card(withImran, true)).toContain('Sales person: Imran (removed)');
  });

  test('has no line on a bill without one, or while the setting is off', () => {
    expect(card(without, true)).not.toContain('Sales person');
    expect(card(withRavi, false)).not.toContain('Sales person');
  });
});
