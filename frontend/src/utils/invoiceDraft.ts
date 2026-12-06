import type { TcsFormState } from '../pages/invoices/tcsForm';

/**
 * What the create-invoice modal would throw away if it closed now.
 *
 * The modal compares the form against a snapshot taken once its data has
 * loaded (the first ledger and product are filled in for the user then), so
 * only the user's own edits count. Line ids are left out: adding a line and
 * removing it again leaves nothing to lose.
 */

export type InvoiceDraftItem = {
  id: number;
  productId: string;
  quantity: string;
  unit_price: string;
  description: string;
  discount_type: string;
  discount_value: string;
  serials: string[];
};

export type InvoiceDraft = {
  ledgerId: string;
  voucherType: string;
  taxInclusive: boolean;
  invoiceDate: string;
  dueDateMode: string;
  dueDate: string;
  dueDateDays: string;
  referenceNotes: string;
  /** The user's own pick only; the default that follows the ledger is not an edit. */
  placeOfSupplyChoice: string;
  /** Keep the user's TCS choices, not the automatically calculated rate or amount. */
  tcsForm: TcsFormState;
  items: InvoiceDraftItem[];
};

/**
 * Whether a prefill that lands after the form has loaded may retake the
 * pristine snapshot.
 *
 * The prefill is not an edit, so an untouched form retakes the snapshot and
 * the window stops warning about a bill nobody typed (the tab stops flagging
 * an unsaved bill, #1313). The snapshot is only pristine while the draft still
 * equals the one taken at load: once the user has typed, a snapshot that is
 * still the load one says nothing about the form, and retaking it there would
 * hide a real unsaved edit.
 */
export function shouldRetakePristine(
  pristine: string | null,
  atLoad: string | null,
  current: string | null,
): boolean {
  return pristine !== null && atLoad !== null && pristine === atLoad && current === atLoad;
}

/** A string that is equal for two drafts exactly when discarding one loses nothing the other has. */
export function invoiceDraftSnapshot(draft: InvoiceDraft): string {
  return JSON.stringify({
    ...draft,
    // JSON.stringify leaves out undefined properties, so this drops the id.
    items: draft.items.map((item) => ({ ...item, id: undefined })),
  });
}
