import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CompanyProfile, SalesPerson } from '../../types/api';
import SalesPersonsPage from './SalesPersonsPage';

vi.hoisted(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined, clear: () => undefined },
    configurable: true,
  });
});

vi.mock('../../api/client', () => ({
  default: { get: vi.fn(() => new Promise(() => {})), put: vi.fn(), post: vi.fn() },
  getApiErrorMessage: vi.fn(() => 'error'),
}));

/* #1483: Settings › Sales persons, as Naina's mockups show it. */
function page(enabled: boolean, persons: SalesPerson[] = []) {
  const client = new QueryClient();
  client.setQueryData(['company', 'profile'], { id: 1, name: 'Shop', enable_sales_persons: enabled } as CompanyProfile);
  client.setQueryData(['sales-persons', 'all'], persons);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SalesPersonsPage />
    </QueryClientProvider>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

function expectInOrder(html: string, parts: string[]) {
  let from = 0;
  for (const part of parts) {
    const at = html.indexOf(part, from);
    expect(at, part).toBeGreaterThanOrEqual(0);
    from = at + part.length;
  }
}

describe('Settings › Sales persons', () => {
  it('shows only the on/off panel while off', () => {
    const html = page(false, [{ id: 1, name: 'Ravi', is_active: true }]);
    expectInOrder(text(html), [
      'Settings', 'Sales persons',
      'Pick who made each sale, then see each person’s sales and what is still due.',
      'On / off', 'Sales person on bills', 'Pick a sales person on sales bills',
      'Adds an optional “Sales person” box to sales bills and a “Sales by person” report. Off: both are hidden. Names already on bills are kept.',
    ]);
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('checked=""');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('Your team');
    expect(html).not.toContain('Ravi');
  });

  it('shows the list panel while on: add field, rows, then the removed ones', () => {
    const html = page(true, [
      { id: 1, name: 'Ravi', is_active: true },
      { id: 2, name: 'Sunita', is_active: true },
      { id: 3, name: 'Imran', is_active: false },
    ]);
    expect(html).toContain('checked=""');
    expectInOrder(text(html), [
      'Your team', 'Sales persons', 'Add a sales person', 'Add', 'Just a name. They don’t need a login.',
      'Ravi', 'Rename', 'Remove', 'Sunita', 'Rename', 'Remove',
      'Removed · not offered on new bills', 'Imran', 'Old bills keep this name', 'Bring back',
    ]);
    expect(html).toContain('placeholder="Name, e.g. Ravi Kumar"');
    // Add stays off while the box is empty.
    expect(html).toMatch(/<button type="button" class="button button--primary" disabled="">Add<\/button>/);
    expect(html).toContain('sales-person-row sales-person-row--removed');
    expect(html).not.toContain('No sales persons yet');
  });

  it('says there is nobody yet, under the add field', () => {
    const html = page(true, []);
    expectInOrder(text(html), ['Add a sales person', 'No sales persons yet. Add the people who sell for you.']);
    expect(html).not.toContain('Removed · not offered on new bills');
  });
});
