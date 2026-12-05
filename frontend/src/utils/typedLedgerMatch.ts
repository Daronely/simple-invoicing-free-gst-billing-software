/**
 * What a name typed into the Customer (or Supplier) box and not picked comes
 * to against the saved ledgers (#1252). Pure, so the rules can be tested
 * without a DOM. Same shape as the item box's rules (typedItemMatch.ts, #1297),
 * shared by the box (pick on blur, the list filter) and the invoice page (the
 * message under the box and the check on Create invoice).
 *
 * - `exact`: exactly one ledger's name is the typed text (trimmed, any case),
 *   or the text is the box's own label for it, `Name (GSTIN)`. A GSTIN alone is
 *   not a name, so it does not count as exact.
 * - `several`: two ledgers have exactly that name, or none does and the text is
 *   part of one or more (name or GSTIN, as the list filters them). A part of
 *   just one ("Gupta" for "Gupta Kirana") most likely means it, so it is not
 *   offered as a new name; count is then 1.
 * - `none`: nothing to pick, so the name isn't saved yet.
 */
export type MatchableLedger = { id: number; name: string; gst?: string | null };

export type TypedLedgerMatch<L extends MatchableLedger = MatchableLedger> =
  | { kind: 'empty' }
  | { kind: 'exact'; ledger: L }
  | { kind: 'several'; count: number }
  | { kind: 'none' };

function unique<L extends MatchableLedger>(ledgers: readonly L[]): L[] {
  return [...new Map(ledgers.map((ledger) => [ledger.id, ledger])).values()];
}

/** The ledgers the list shows for this text: name or GSTIN contains it, any case. */
export function ledgersContaining<L extends MatchableLedger>(text: string, ledgers: readonly L[]): L[] {
  const typed = text.trim().toLowerCase();
  if (!typed) return [];
  return unique(ledgers.filter((ledger) => `${ledger.name} ${ledger.gst || ''}`.toLowerCase().includes(typed)));
}

export function matchTypedLedger<L extends MatchableLedger>(text: string, ledgers: readonly L[]): TypedLedgerMatch<L> {
  const typed = text.trim().toLowerCase();
  if (!typed) return { kind: 'empty' };
  const exact = unique(ledgers.filter((ledger) => ledger.name.trim().toLowerCase() === typed
    || (ledger.gst ? `${ledger.name} (${ledger.gst})`.toLowerCase() === typed : false)));
  if (exact.length === 1) return { kind: 'exact', ledger: exact[0] };
  if (exact.length > 1) return { kind: 'several', count: exact.length };
  const containing = ledgersContaining(typed, ledgers);
  return containing.length >= 1 ? { kind: 'several', count: containing.length } : { kind: 'none' };
}

/** What the page asked the server about a typed name, when the loaded ledgers are only the first page. `found` is null while it is asked. */
/** `found: null` is a lookup still running; with `failed` it ended without an answer (#1252). */
export type LedgerLookup<L extends MatchableLedger = MatchableLedger> = { name: string; found: L[] | null; failed?: boolean };

/**
 * The Customer box's problem after Create invoice was refused, or null when a
 * ledger is picked.
 * - `customer`: nothing typed ("Choose a customer, or type a new name").
 * - `customer-unsaved` / `customer-ambiguous`: the typed text and what it came to.
 * - `customer-lookup-failed`: the server lookup for the typed name failed, so
 *   nothing is known about the name: no add button, retried on the next leave.
 * - `customer-pending`: typed, and not settled yet (the server has not answered,
 *   or an exact name is about to be picked): nothing is said about the name.
 */
export type CustomerProblem =
  | { kind: 'customer' }
  | { kind: 'customer-unsaved'; name: string }
  | { kind: 'customer-ambiguous'; name: string; count: number }
  | { kind: 'customer-lookup-failed'; name: string }
  | { kind: 'customer-pending' };

export function customerProblem<L extends MatchableLedger>(
  pickedId: string,
  typedText: string,
  ledgers: readonly L[],
  lookup: LedgerLookup<L> | undefined,
  ledgersMayBePartial: boolean,
): CustomerProblem | null {
  if (pickedId) return null;
  const name = typedText.trim();
  if (!name) return { kind: 'customer' };
  const asked = lookup !== undefined && lookup.name === name;
  const match = matchTypedLedger(name, [...(asked ? lookup.found ?? [] : []), ...ledgers]);
  if (match.kind === 'exact') return { kind: 'customer-pending' };
  if (asked && lookup.failed) return match.kind === 'several' ? { kind: 'customer-ambiguous', name, count: match.count } : { kind: 'customer-lookup-failed', name };
  /* The page has no exact name and may be partial: the server is asked first, whatever the page holds (#1350). */
  if (ledgersMayBePartial && !(asked && lookup.found !== null)) return { kind: 'customer-pending' };
  if (match.kind === 'several') return { kind: 'customer-ambiguous', name, count: match.count };
  return { kind: 'customer-unsaved', name };
}

/**
 * What the box does when it is left (Tab, a click elsewhere), given the text in
 * it. Only the page's own `ledgers` are matched, not the server's search
 * results: a ledger picked from those is not in the page's list, so its place
 * of supply could not be worked out. A name that is not in the page's list goes
 * to the page (`leave`), which asks the server and adds the ledger as it picks
 * it.
 * - `none`: nothing typed, or the box already shows the picked label.
 * - `select`: exactly one ledger's name was typed (also over a picked ledger).
 * - `restore`: text was typed over a picked ledger and is not one name: the
 *   picked ledger's label goes back, as Escape and an outside click do. Only
 *   in a box without `onUnpick` (the Reports filter): with it, typing over the
 *   pick has already dropped it (#1393).
 * - `leave`: nothing is picked and the text is not an exact name.
 */
export type BlurAction<L extends MatchableLedger = MatchableLedger> =
  | { kind: 'none' }
  | { kind: 'select'; ledger: L }
  | { kind: 'restore' }
  | { kind: 'leave'; text: string };

export function blurAction<L extends MatchableLedger>(
  query: string,
  selectedLabel: string | null,
  ledgers: readonly L[],
): BlurAction<L> {
  if (selectedLabel !== null && query === selectedLabel) return { kind: 'none' };
  if (selectedLabel === null && !query.trim()) return { kind: 'none' };
  const match = matchTypedLedger(query, ledgers);
  if (match.kind === 'exact') return { kind: 'select', ledger: match.ledger };
  return selectedLabel !== null ? { kind: 'restore' } : { kind: 'leave', text: query };
}

/**
 * A pick the box held until a press ended (#1373) still applies: the text in the
 * box is what it was at the blur, and no ledger was picked (or cleared) since.
 */
export function deferredPickStillDue(atBlur: { query: string; value: string }, now: { query: string; value: string }): boolean {
  return now.query === atBlur.query && now.value === atBlur.value;
}

/**
 * The document mousedown outside the box runs before the input's blur. While
 * the input still has focus it only closes the list and leaves the text to the
 * blur (blurAction), so the mouse and the keyboard decide the same way (#1252).
 * Otherwise nothing is typed, and the picked label is put back.
 */
export function outsideMouseDownAction(inputFocused: boolean): 'close-only' | 'close-and-restore' {
  return inputFocused ? 'close-only' : 'close-and-restore';
}

/** The composer loads one page of this many ledgers. */
export const LEDGER_PAGE_SIZE = 500;

/**
 * Whether a saved name may be missing from the page's ledgers: the page is not
 * loaded yet (the list is empty, so a saved name would read as "isn't saved
 * yet" and be added twice), or it is full and the book may hold more.
 */
export function ledgersMayBePartial(loaded: boolean, count: number): boolean {
  return !loaded || count >= LEDGER_PAGE_SIZE;
}

/**
 * Whether the server must be asked about a typed name: the page's ledgers may be
 * partial and hold no exact match. A part of a name on the page ("Ravi" for
 * "Ravi Traders") does not settle it, since "Ravi" may be saved past the page.
 */
export function needsServerLookup(match: TypedLedgerMatch, partial: boolean): boolean {
  return partial && match.kind !== 'exact' && match.kind !== 'empty';
}

/**
 * The page's ledgers after the composer's load replaces them: the picked ledger
 * stays even when it is not in the loaded page (a customer found by the server
 * lookup while the composer was still loading).
 */
export function keepPickedLedger<L extends MatchableLedger>(loaded: readonly L[], current: readonly L[], pickedId: string): L[] {
  if (!pickedId || loaded.some((ledger) => String(ledger.id) === pickedId)) return [...loaded];
  const picked = current.find((ledger) => String(ledger.id) === pickedId);
  return picked ? [...loaded, picked] : [...loaded];
}

/**
 * The list with `ledger` in it: the same list when it is already there (by id), else the list
 * and the ledger at the end. For a customer the page holds but did not load (it loads only
 * the first 500), so its GSTIN still sets the place of supply (#1351).
 */
export function withLedger<L extends { id: number }>(list: readonly L[], ledger: L | null | undefined): L[] {
  if (!ledger || list.some((entry) => entry.id === ledger.id)) return list as L[];
  return [...list, ledger];
}

/**
 * The id of the opened quotation's customer to fetch by itself (#1486): the composer's page of
 * ledgers is loaded and holds no ledger with the picked id (the book has more than a page).
 * Null when nothing needs fetching, so a customer inside the page costs no request.
 */
export function savedLedgerToFetch(loaded: boolean, ledgers: readonly { id: number }[], pickedId: string): number | null {
  if (!loaded || !pickedId) return null;
  const id = Number(pickedId);
  if (!Number.isInteger(id) || id <= 0) return null;
  return ledgers.some((ledger) => ledger.id === id) ? null : id;
}

function normalised(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Whether the text in the box of a picked ledger is no longer that ledger
 * (#1393): it is neither the ledger's name nor the box's own label
 * `Name (GSTIN)`, case and extra spaces ignored. Empty text counts as typed
 * over. Same rule as the item box (`isTypedOver`, #1374).
 */
export function isTypedOverLedger(text: string, ledger: { name: string; gst?: string | null }): boolean {
  const typed = normalised(text);
  if (typed === normalised(ledger.name)) return false;
  return !ledger.gst || typed !== normalised(`${ledger.name} (${ledger.gst})`);
}
