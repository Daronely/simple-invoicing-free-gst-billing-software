import type { DueDateMode } from './invoiceDueDate.ts';

const STORAGE_KEY = 'invoice_composer_prefs';

/**
 * The composer settings a user tends to pick the same way on every invoice —
 * "I always enter prices inclusive of GST", "I always round off", "my terms are
 * net 30" — so they are not re-selected for each invoice.
 *
 * Deliberately excluded: anything that is a fact about *one* invoice rather
 * than a habit. A discount value, an exact due date, a supplier reference and a
 * shipping address are all per-invoice, and restoring them onto the next
 * invoice would silently change what a customer is billed.
 */
export type InvoiceComposerPrefs = {
  /* "More options" open (#1214). Stored as `showAdvanced` before it was renamed
     from "Advanced options"; that key is still read, so nobody's choice is lost. */
  showMoreOptions: boolean;
  taxInclusive: boolean;
  applyRoundOff: boolean;
  dueDateMode: DueDateMode;
  dueDateDays: string;
  invoiceDiscountType: 'percentage' | 'net';
  /* Whether the scan bar beeps. A habit of the counter it is used at — a noisy
     shop wants it, a quiet showroom does not — not a fact about an invoice. */
  scanBeep: boolean;
  /* "+ Discount or note" last opened (#1219), so new lines open with their
     discount and description shown. Only the habit: a line's discount and note
     values are per-invoice and never stored. */
  showLineExtras: boolean;
};

export const DEFAULT_INVOICE_COMPOSER_PREFS: InvoiceComposerPrefs = {
  showMoreOptions: false,
  taxInclusive: false,
  applyRoundOff: false,
  dueDateMode: 'none',
  dueDateDays: '',
  invoiceDiscountType: 'percentage',
  scanBeep: true,
  showLineExtras: false,
};

function isDueDateMode(value: unknown): value is DueDateMode {
  return value === 'none' || value === 'exact' || value === 'days';
}

/**
 * Stored JSON is untrusted — it can be left over from an older shape of this
 * type, or edited by hand — so every field is checked individually and falls
 * back to its default rather than being trusted wholesale.
 */
export function readInvoiceComposerPrefs(): InvoiceComposerPrefs {
  const defaults = DEFAULT_INVOICE_COMPOSER_PREFS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return defaults;
    const stored = parsed as Record<string, unknown>;
    return {
      showMoreOptions: typeof stored.showMoreOptions === 'boolean'
        ? stored.showMoreOptions
        : typeof stored.showAdvanced === 'boolean' ? stored.showAdvanced : defaults.showMoreOptions,
      taxInclusive: typeof stored.taxInclusive === 'boolean' ? stored.taxInclusive : defaults.taxInclusive,
      applyRoundOff: typeof stored.applyRoundOff === 'boolean' ? stored.applyRoundOff : defaults.applyRoundOff,
      dueDateMode: isDueDateMode(stored.dueDateMode) ? stored.dueDateMode : defaults.dueDateMode,
      // A term is a small whole number of days; anything else is not a term.
      dueDateDays:
        typeof stored.dueDateDays === 'string' && /^\d{0,4}$/.test(stored.dueDateDays)
          ? stored.dueDateDays
          : defaults.dueDateDays,
      invoiceDiscountType: stored.invoiceDiscountType === 'net' ? 'net' : defaults.invoiceDiscountType,
      scanBeep: typeof stored.scanBeep === 'boolean' ? stored.scanBeep : defaults.scanBeep,
      showLineExtras: typeof stored.showLineExtras === 'boolean' ? stored.showLineExtras : defaults.showLineExtras,
    };
  } catch {
    // Malformed JSON, or localStorage unavailable in a privacy mode.
    return defaults;
  }
}

/**
 * Called from the change handlers rather than from an effect on the values:
 * loading an invoice for editing — or duplicating one — sets the same state
 * programmatically, and that is the source invoice's setting, not the user's
 * standing preference.
 */
export function updateInvoiceComposerPrefs(patch: Partial<InvoiceComposerPrefs>): void {
  try {
    const next = { ...readInvoiceComposerPrefs(), ...patch };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage disabled — the in-memory selection still works for this session.
  }
}

/* The sales person last picked on a saved new sales bill (#1483), per company on
   this phone or PC. Kept apart from the record above: that one is shared by every
   company, and a name belongs to one company's list. */
function lastSalesPersonKey(companyId: string | null): string {
  return `invoice_last_sales_person:${companyId ?? 'none'}`;
}

/** The remembered person's id, or null for `None` (also the first time). */
export function readLastSalesPersonId(companyId: string | null): number | null {
  try {
    const id = Number(localStorage.getItem(lastSalesPersonKey(companyId)));
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

/**
 * Called after a new sales bill is saved, never on an edit: editing an old bill
 * shows that bill's person, which says nothing about who is selling today.
 * `null` remembers `None`.
 */
export function rememberSalesPersonId(companyId: string | null, id: number | null): void {
  try {
    if (id === null) localStorage.removeItem(lastSalesPersonKey(companyId));
    else localStorage.setItem(lastSalesPersonKey(companyId), String(id));
  } catch {
    /* storage blocked: the box just starts at None next time */
  }
}

/**
 * Back to `None`: when the setting is off, or when this person (`onlyId`) is
 * removed. Without `onlyId` any remembered person is forgotten.
 */
export function forgetSalesPersonId(companyId: string | null, onlyId?: number): void {
  if (onlyId !== undefined && readLastSalesPersonId(companyId) !== onlyId) return;
  rememberSalesPersonId(companyId, null);
}
