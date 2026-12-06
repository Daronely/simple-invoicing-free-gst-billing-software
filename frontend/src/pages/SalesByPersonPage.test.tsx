import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SalesByPersonPage, { PersonBillsList, SalesSummaryTable } from './SalesByPersonPage';
import type { PersonBill, SalesSummaryRow } from '../features/salesPersons/report';

vi.mock('../store/useAuthStore', () => ({
  useAuthStore: {
    getState: () => ({ token: null, logout: vi.fn() }),
  },
}));

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ companyRole: 'admin', userRole: 'admin' }) }));
vi.mock('../context/FYContext', () => ({
  useFY: () => ({ activeFY: { start_date: '2026-04-01', end_date: '2027-03-31' } }),
}));

function page(search: string) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/reports/sales-by-person${search}`]}>
        <SalesByPersonPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const row = (id: number | null, name: string | null, active: boolean | null, bills: number, billed: number, received: number): SalesSummaryRow => ({
  sales_person_id: id, name, is_active: active, bills, billed, credit_notes: 0, received, tds: 0, balance: billed - received,
});

const rows = [
  row(null, null, null, 2, 13157, 1156.4),
  row(3, 'Imran', false, 1, 9569.8, 3827.92),
  row(1, 'Ravi', true, 5, 37488.6, 10861.9),
];
const totals = { bills: 8, billed: 60215.4, credit_notes: 0, received: 15846.22, tds: 0, balance: 44369.18 };

const bill = (id: number, status: string, amount: number, received: number): PersonBill => ({
  invoice_id: id, invoice_number: `INV-2026-00${id}`, invoice_date: '2026-11-21T00:00:00', ledger_id: 7, ledger_name: 'Patel Traders',
  total_amount: amount, credit_notes: 0, received, tds: 0, balance: amount - received, payment_status: status,
});
const bills = [bill(1, 'unpaid', 15340, 0), bill(2, 'paid', 6997.4, 6997.4), bill(3, 'partial', 6832.2, 3416.1)];
const billTotals = { bills: 3, billed: 29169.6, credit_notes: 0, received: 10413.5, tds: 0, balance: 18756.1 };

function summary(narrow: boolean) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <SalesSummaryTable rows={rows} totals={totals} currencyCode="INR" narrow={narrow} onSeeBills={() => {}} />
    </MemoryRouter>,
  );
}

function personBills(narrow: boolean, canRecord = true) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <PersonBillsList bills={bills} totals={billTotals} currencyCode="INR" narrow={narrow} canRecord={canRecord} onRecordPayment={() => {}} />
    </MemoryRouter>,
  );
}

const texts = (html: string, tag: string) =>
  [...html.matchAll(new RegExp(`<${tag}[^>]*>(.*?)</${tag}>`, 'g'))].map((match) => match[1].replace(/<[^>]+>/g, ''));

describe('All sales persons table', () => {
  it('has the columns, rows in order, a See bills button on each and a Total row', () => {
    const html = summary(false);
    expect(html).toContain('invoice-feed-table');
    expect(texts(html, 'th').slice(0, 5)).toEqual(['Sales person', 'Bills', 'Billed', 'Received', 'Still due']);
    const names = [...html.matchAll(/<tr[^>]*><td>(.*?)<\/td>/g)].map((match) => match[1].replace(/<[^>]+>/g, ''));
    expect(names).toEqual(['Ravi', 'Imran (removed)', 'No sales person', 'Total']);
    expect(html.match(/See bills/g)).toHaveLength(3);
    expect(html).toContain('<span class="muted-text">No sales person</span>');
    expect(html).toContain('₹60,215.40');
  });

  it('is cards on a phone, with no sideways table', () => {
    const html = summary(true);
    expect(html).not.toContain('<table');
    expect(html).toContain('<strong>Imran</strong><span class="muted-text"> (removed)</span>');
    expect(html.match(/See bills/g)).toHaveLength(3);
  });
});

describe('One person’s bills', () => {
  it('has the columns, the Dashboard chips, the bill link and a Total row over all bills', () => {
    const html = personBills(false);
    expect(texts(html, 'th').slice(0, 7)).toEqual(['Bill', 'Date', 'Customer', 'Amount', 'Received', 'Still due', 'Status']);
    expect(html).toContain('status-chip status-chip--error">Unpaid');
    expect(html).toContain('status-chip status-chip--success">Paid');
    expect(html).toContain('status-chip status-chip--pending">Part paid');
    expect(html).toContain('href="/invoices-view?invoice_id=1"');
    expect(html).toContain('href="/ledgers/7"');
    expect(html).toContain('Total · 3 bills');
    expect(html).toContain('21-11-2026');
  });

  it('offers Payment received on Unpaid and Part paid bills only, as on Dues', () => {
    const html = personBills(false);
    expect(html.match(/>Payment received</g)).toHaveLength(2);
    expect(html).toContain('button button--secondary button--small');
    expect(html).not.toContain('Payment received for invoice INV-2026-002');
  });

  it('hides Payment received from people who can’t record payments', () => {
    expect(personBills(false, false)).not.toContain('Payment received');
    expect(personBills(true, false)).not.toContain('Payment received');
  });

  it('is Dues-like cards on a phone', () => {
    const html = personBills(true);
    expect(html).not.toContain('<table');
    expect(html).toContain('₹15,340.00 due');
    expect(html).toContain('Bill ₹15,340.00<');
    expect(html).toContain('Bill ₹6,832.20 · <span class="sales-person-card__nowrap">₹3,416.10 received</span>');
    expect(html).toContain('Paid in full');
    expect(html.match(/>Payment received</g)).toHaveLength(2);
  });
});

describe('From after To', () => {
  it('shows a field error under To, with aria-invalid, min and max, and no panel error', () => {
    const html = page('?from=2026-11-30&to=2026-11-01');
    expect(html).toContain('Pick a To date on or after the From date.');
    expect(html).toContain('class="field-error field-error--block"');
    expect(html).toMatch(/id="sales-report-to"[^>]*aria-invalid="true"/);
    expect(html).toMatch(/id="sales-report-to"[^>]*min="2026-11-30"/);
    expect(html).toMatch(/id="sales-report-from"[^>]*max="2026-11-01"/);
    expect(html).not.toContain('Couldn’t load sales');
    expect(html).not.toContain('Loading sales');
  });

  it('shows no error for a good range', () => {
    const html = page('?from=2026-11-01&to=2026-11-30');
    expect(html).not.toContain('Pick a To date');
    expect(html).not.toContain('aria-invalid');
  });
});

describe('Phone cards wording', () => {
  it('keeps "received" with its amount on one line and writes Billed on the Total card', () => {
    const html = personBills(true);
    expect(html).toContain('<span class="sales-person-card__nowrap">₹3,416.10 received</span>');
    expect(html).toContain('Billed ₹29,169.60 · ₹10,413.50 received');
  });
});
