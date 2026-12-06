import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { CompanyProfile, Invoice } from '../types/api';
import InvoicePreview from './InvoicePreview';

vi.hoisted(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined, clear: () => undefined },
    configurable: true,
  });
});

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ isAdmin: false }) }));
vi.mock('../api/client', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: new Blob() })) },
  getApiErrorMessage: vi.fn(() => 'error'),
}));

/* #1483: the bill preview in the app says who made the sale (never the PDF). */
function preview(enabled: boolean, name: string | null, removed = false) {
  const client = new QueryClient();
  client.setQueryData(['sales-persons', 'all'], [{ id: 5, name: name ?? '', is_active: !removed }]);
  client.setQueryData(['company', 'profile'], { enable_sales_persons: enabled } as CompanyProfile);
  const invoice = {
    id: 1, invoice_number: 'INV-000001', invoice_date: '2026-11-23', status: 'active', voucher_type: 'sales',
    total_amount: 100, paid_amount: 0, sales_person_id: name ? 5 : null, sales_person_name: name,
  } as Invoice;
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <InvoicePreview invoice={invoice} onClose={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('bill preview sales person line', () => {
  it('shows "Sales person: Ravi" in the details while the setting is on', () => {
    const html = preview(true, 'Ravi');
    expect(html).toMatch(/preview-header__meta">[^<]*· Sales person: Ravi/);
  });

  it('adds (removed) for a removed person, as the Feed does', () => {
    expect(preview(true, 'Imran Shaikh', true)).toMatch(/· Sales person: Imran Shaikh \(removed\)/);
    expect(preview(true, 'Imran Shaikh', false)).not.toContain('(removed)');
  });

  it('shows nothing for a bill without one, or while the setting is off', () => {
    expect(preview(true, null)).not.toContain('Sales person');
    expect(preview(false, 'Ravi')).not.toContain('Sales person');
  });
});
