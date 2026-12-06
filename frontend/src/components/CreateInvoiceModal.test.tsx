import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';

/* The window's place-of-supply rule is the one the main invoice form got in
   #1480: the pure helpers live in gstStates.ts and are tested in
   lastBillPlaceOfSupply.test.ts. Hooks and effects cannot run in this
   Node-only setup, so the wiring is read from the source, the same way the
   quick-add sheet's skip button (#1440) and the HSN refusal (#1525) are. */

vi.mock('../context/FYContext', () => ({ useFY: () => ({ fyList: [], activeFY: null }) }));
vi.mock('../api/client', () => ({
  default: { get: vi.fn(async () => ({ data: {} })) },
  getApiErrorMessage: vi.fn((_e: unknown, fallback: string) => fallback),
}));

import CreateInvoiceModal from './CreateInvoiceModal';

function render() {
  return renderToStaticMarkup(
    <CreateInvoiceModal
      preselectedLedgerId={7}
      preselectedLedger={null}
      onClose={() => {}}
      onCreated={() => {}}
      onError={() => {}}
    />,
  );
}

describe('CreateInvoiceModal last place of supply (issue 1524)', () => {
  test('renders the quick-create window', () => {
    const html = render();
    expect(html).toContain('id="create-invoice-modal-title"');
    expect(html).toContain('Create invoice');
    expect(html).toContain('Loading form data...');
  });

  test('no last-bill hint shows before any prefill: it only comes from the lookup', () => {
    const html = render();
    expect(html).not.toContain('Same as your last bill');
  });
});

const source = readFileSync(fileURLToPath(new URL('./CreateInvoiceModal.tsx', import.meta.url)), 'utf8');

describe('CreateInvoiceModal last-bill wiring (issue 1524)', () => {
  test('asks the shared rule whether to look up, as the main invoice form does (issue 1463)', () => {
    expect(source).toMatch(/const lastPlaceLookupWanted = looksUpLastPlaceOfSupply\(\{/);
    expect(source).toContain('fetchBills: fetchLastSalesBill');
    expect(source).toMatch(/currentChoice: \(\) => placeOfSupplyChoiceRef\.current/);
  });

  test('the window only creates, so it never claims to edit a saved bill', () => {
    expect(source).toMatch(/editing: false,/);
  });

  test('waits for the customer to be loaded: an unknown GSTIN means do not look up yet', () => {
    expect(source).toMatch(/ledgerGst: selectedLedger \? \(selectedLedger\.gst \?\? null\) : undefined/);
  });

  test('a lookup still running is cancelled when the customer changes or a state is picked', () => {
    expect(source).toMatch(/return \(\) => lookups\.cancel\(\);/);
    // The hand pick sets the ref at once, so an answer landing before the next
    // render cannot take the picked state's place.
    expect(source).toMatch(/placeOfSupplyChoiceRef\.current = \{ ledgerId: selectedLedgerId, code \};/);
  });

  test('the prefill applies with a functional update, and remembers where it came from for the hint', () => {
    expect(source).toMatch(/setPlaceOfSupplyChoice\(\(cur\) => \(cur && cur\.ledgerId === choice\.ledgerId \? cur : choice\)\)/);
    expect(source).toMatch(/setLastBillPlace\(choice\);/);
    expect(source).toMatch(
      /hint=\{showsLastBillHint\(lastBillPlace, placeOfSupplyChoice, selectedLedgerId\) \? LAST_BILL_PLACE_OF_SUPPLY_HINT : null\}/,
    );
  });

  test('the prefill is not an edit: an untouched window does not warn about unsaved changes', () => {
    expect(source).toMatch(
      /shouldRetakePristine\(cur, pristineAtLoadRef\.current, draftSnapshotRef\.current\) \? null : cur/,
    );
    expect(source).toMatch(/pristineAtLoadRef\.current = draftSnapshot;/);
    // The draft as it stands now, so an answer landing after a keystroke is not taken for an untouched form.
    expect(source).toMatch(/draftSnapshotRef\.current = draftSnapshot;/);
  });

  test('the prefilled state is what the saved payload carries, for sales only', () => {
    expect(source).toContain("place_of_supply: voucherType === 'sales' ? (placeOfSupply || null) : null");
  });
});
