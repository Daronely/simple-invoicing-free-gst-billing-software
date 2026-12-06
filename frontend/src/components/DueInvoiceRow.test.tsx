import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import DueInvoiceRow from './DueInvoiceRow';
import type { Invoice } from '../types/api';

function invoice(overrides: Partial<Invoice>): Invoice {
  return {
    id: 12,
    invoice_number: 'INV-2026-012',
    voucher_type: 'sales',
    status: 'active',
    payment_status: 'partial',
    total_amount: 1113,
    paid_amount: 500,
    tds_amount: 0,
    outstanding_amount: 613,
    invoice_date: '2026-11-12',
    due_date: '2026-11-20',
    due_in_days: -8,
    ledger_id: 7,
    ledger_name: 'Demo Traders',
    ledger_phone: '98765 43210',
    ledger: { phone_number: '98765 43210' } as Invoice['ledger'],
    items: [],
    ...overrides,
  } as Invoice;
}

function render(inv: Invoice) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <DueInvoiceRow invoice={inv} currencyCode="INR" onPreview={vi.fn()} onRecordPayment={vi.fn()} />
    </MemoryRouter>,
  );
}

describe('DueInvoiceRow', () => {
  test('the big number is the amount due, not the bill total', () => {
    const html = render(invoice({}));
    expect(html).toContain('<span class="invoice-row__price">₹613.00 due</span>');
    expect(html).not.toMatch(/invoice-row__price">[^<]*1,113/);
    expect(html).toContain('Bill ₹1,113.00');
    expect(html).toContain('₹500.00 received');
  });

  test('leads with the customer, a link to the customer page', () => {
    const html = render(invoice({}));
    expect(html.indexOf('Demo Traders')).toBeLessThan(html.indexOf('INV-2026-012'));
    expect(html).toContain('href="/ledgers/7"');
    expect(html).toContain('INV-2026-012 · due ');
  });

  test('an unpaid row shows only the bill, and no raw status words', () => {
    const html = render(invoice({ payment_status: 'unpaid', paid_amount: 0, total_amount: 52.5, outstanding_amount: 52.5 }));
    expect(html).toContain('Bill ₹52.50');
    expect(html).not.toMatch(/Bill[^<]*received/);
    for (const word of ['partial', 'unpaid', 'Remaining', 'Status', 'Record payment', 'Ledger<']) {
      expect(html).not.toContain(word);
    }
  });

  test('with a phone: labelled primary Remind on WhatsApp to wa.me/<number>, no missing-phone note', () => {
    const html = render(invoice({}));
    expect(html).toContain('button--primary');
    expect(html).toContain('>Remind on WhatsApp<');
    expect(html).toContain('href="https://wa.me/919876543210?text=');
    expect(html).toContain('aria-label="WhatsApp reminder to Demo Traders"');
    expect(html).not.toContain('No phone number saved');
    expect(html).not.toContain('Add phone number');
    expect(html).toContain('WhatsApp number: 98765 43210');
  });

  test('new phone added later: uses current ledger phone, not bill snapshot phone', () => {
    const html = render(invoice({
      ledger_phone: null,
      ledger: { phone_number: '99999 88888' } as Invoice['ledger'],
    }));
    expect(html).toContain('href="https://wa.me/919999988888?text=');
    expect(html).toContain('WhatsApp number: 99999 88888');
    expect(html).not.toContain('No phone number saved');
  });

  test('changed phone: uses the updated ledger phone, not bill snapshot phone', () => {
    const html = render(invoice({
      ledger_phone: '98765 43210',
      ledger: { phone_number: '91234 56789' } as Invoice['ledger'],
    }));
    expect(html).toContain('href="https://wa.me/919123456789?text=');
    expect(html).toContain('WhatsApp number: 91234 56789');
    expect(html).not.toContain('No phone number saved');
  });

  test('cleared phone: same button to wa.me/?text=, a hint and an Add phone number link', () => {
    const html = render(invoice({
      ledger_phone: '98765 43210',
      ledger_name: 'Walk-in Ramesh',
      ledger: { phone_number: null } as unknown as Invoice['ledger'],
    }));
    expect(html).toContain('>Remind on WhatsApp<');
    expect(html).toContain('href="https://wa.me/?text=');
    expect(html).toContain('No phone number saved. WhatsApp will ask you to choose the contact.');
    expect(html).toContain('link-button--tap');
    expect(html).toMatch(/href="\/ledgers\/7"[^>]*>Add phone number</);
  });

  test('with an unusable phone: same button, a hint that says what is wrong and a Fix phone number link', () => {
    const html = render(invoice({
      ledger_phone: '98765 4321',
      ledger: { phone_number: '98765 4321' } as Invoice['ledger'],
    }));
    expect(html).toContain('href="https://wa.me/?text=');
    expect(html).toContain('The saved phone number &quot;98765 4321&quot; is not a number WhatsApp can use. WhatsApp will ask you to choose the contact.');
    expect(html).toContain('>Fix phone number</a>');
    expect(html).toContain('href="/ledgers/7"');
  });

  test('with an unusable phone over 30 characters: the hint clips it', () => {
    const saved = '98765 4321 followed by a really long note with no separators at all';
    const html = render(invoice({
      ledger_phone: saved,
      ledger: { phone_number: saved } as Invoice['ledger'],
    }));
    expect(html).not.toContain('separators at all');
    expect(html).toContain(`The saved phone number &quot;${saved.slice(0, 30)}…&quot; is not a number WhatsApp can use.`);
  });

  test('with a +91 (0) trunk-zero number: the right number, no hint', () => {
    const html = render(invoice({
      ledger_phone: '+91 (0) 98765-43210',
      ledger: { phone_number: '+91 (0) 98765-43210' } as Invoice['ledger'],
    }));
    expect(html).toContain('href="https://wa.me/919876543210?text=');
    expect(html).toContain('WhatsApp number: +91 (0) 98765-43210');
    expect(html).not.toContain('is not a number WhatsApp can use');
    expect(html).not.toContain('Fix phone number');
  });

  test('without a phone: same button to wa.me/?text=, a hint and an Add phone number link', () => {
    const html = render(invoice({
      ledger_phone: null,
      ledger_name: 'Walk-in Ramesh',
      ledger: { phone_number: null } as unknown as Invoice['ledger'],
    }));
    expect(html).toContain('>Remind on WhatsApp<');
    expect(html).toContain('href="https://wa.me/?text=');
    expect(html).toContain('No phone number saved. WhatsApp will ask you to choose the contact.');
    expect(html).toContain('link-button--tap');
    expect(html).toMatch(/href="\/ledgers\/7"[^>]*>Add phone number</);
  });

  test('no ledger: same button to wa.me/?text= and no saved phone message', () => {
    const html = render(invoice({
      ledger: undefined,
      ledger_phone: '98765 43210',
      ledger_name: 'Walk-in Ramesh',
    }));
    expect(html).toContain('href="https://wa.me/?text=');
    expect(html).toContain('No phone number saved. WhatsApp will ask you to choose the contact.');
    expect(html).toMatch(/href="\/ledgers\/7"[^>]*>Add phone number</);
  });

  test('Payment received and View bill, named for the invoice', () => {
    const html = render(invoice({}));
    expect(html).toContain('aria-label="Payment received for invoice INV-2026-012"');
    expect(html).toContain('>Payment received<');
    expect(html).toContain('>View bill<');
  });

  test('a not-yet-overdue bill shows the due-in badge and no overdue badge', () => {
    const html = render(invoice({ due_in_days: 3, due_date: '2026-12-01' }));
    expect(html).toContain('Due in 3 days');
    expect(html).not.toContain('overdue-badge');
  });

  test('stacks Dues rows up to 1000px in styles.css so tablet buttons do not cover customer names', () => {
    const css = readFileSync(resolve(__dirname, '../styles.css'), 'utf8');
    expect(css).toMatch(/@media \(max-width: 1000px\) \{\s*\.invoice-row--dues,\s*\.invoice-row--dues:has\(> \.invoice-row__actions\) \{\s*grid-template-columns: 1fr;/);
  });
});
