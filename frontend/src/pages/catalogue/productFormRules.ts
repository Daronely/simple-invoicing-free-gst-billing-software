/**
 * Rules the product form applies before anything is sent, kept apart from the
 * component so they can be tested without a DOM.
 */

/**
 * The GST rates a product is normally sold at, 40 being the rate that came in with
 * GST 2.0. The form still takes any other rate under "Other rate", because older
 * products and special goods carry rates such as 0.25 or 3.
 */
export const GST_SLABS = [0, 5, 12, 18, 28, 40] as const;

export function isGstSlab(rate: string): boolean {
  return rate.trim() !== '' && GST_SLABS.some((slab) => slab === Number(rate));
}

export const GST_ZERO_NOTE =
  'You are charging no GST on this product. Choose 0% only for items that are exempt or nil-rated; otherwise pick the rate that applies.';

const HSN_PATTERN = /^(?:\d{4}|\d{6}|\d{8})$/;
const HSN_ALL_ZERO_PATTERN = /^0+$/;

export const HSN_ERROR = 'HSN/SAC code must be 4, 6 or 8 digits, numbers only. Leave it blank if you do not know it yet.';

/** An all-zero code (0000, 000000, 00000000) passes the length check but is never a real HSN/SAC code (#1525). */
export const HSN_ALL_ZEROS_ERROR = "An HSN code can't be all zeros. Check your supplier's bill, or save without it and add it later.";

/** What is wrong with an HSN/SAC code, in the owner's words, or '' when it is fine or blank. */
export function hsnProblem(value: string): string {
  const code = value.trim();
  if (code === '') return '';
  if (HSN_ALL_ZERO_PATTERN.test(code)) return HSN_ALL_ZEROS_ERROR;
  return HSN_PATTERN.test(code) ? '' : HSN_ERROR;
}

/** The HSN complaint is about the field being typed in, so editing it withdraws the complaint; other errors stay. */
export function errorAfterHsnEdit(error: string): string {
  return error === HSN_ERROR || error === HSN_ALL_ZEROS_ERROR ? '' : error;
}

/** True for a code made only of zeros after trimming spaces: it has the right length but is never a real code. */
export function isAllZeroHsn(value: string): boolean {
  return HSN_ALL_ZERO_PATTERN.test(value.trim());
}

/** Said under the HSN/SAC field of the quick-add sheet (#1440), with a way out: save without the code. */
export const HSN_FIELD_ERROR = "This code isn't 4, 6 or 8 digits. Fix it, or save without it and add it later.";
export const HSN_SKIP_LABEL = 'Save without HSN code';

/**
 * The message to show under the HSN/SAC field: only after a save was refused for
 * it, and only while the code is still wrong. Typing in the field withdraws it.
 */
export function shownHsnError(refused: boolean, value: string): string {
  if (!refused) return '';
  if (isAllZeroHsn(value)) return HSN_ALL_ZEROS_ERROR;
  return hsnProblem(value) ? HSN_FIELD_ERROR : '';
}

/**
 * The green note after saving a code of the right length that is not on GST's
 * list (the server sent a warning), in place of the server's "will reject it".
 * Empty when there was no warning.
 */
export function hsnSavedNote(code: string, serverWarning: string | null | undefined): string {
  if (!serverWarning) return '';
  return `Check HSN code ${code.trim()}: it isn't on GST's list. You can fix it in Catalogue before you file GSTR-1.`;
}

/**
 * The server names a failing field by its column ("Hsn sac: HSN/SAC must be 4, 6
 * or 8 digits"). This form says it in its own words instead.
 */
export function plainProductError(message: string): string {
  return /^hsn[ _]sac\b/i.test(message) && /4, 6 or 8 digits/.test(message) ? HSN_ERROR : message;
}

/**
 * Whether a new product counts stock until the owner says otherwise. A shop that
 * already counts stock for any product keeps that habit. A new company, or one
 * that only sells items it does not count, starts with counting off: a counted
 * product with nothing in stock refuses its first sale, and that is where new
 * users stopped before their first invoice (#983).
 */
export function countsStockByDefault(products: ReadonlyArray<{ maintain_inventory: boolean }>): boolean {
  return products.some((product) => product.maintain_inventory);
}

/** True when a new product will track stock yet start with none, which makes its first sale fail. */
export function startsWithNoStock(tracksStock: boolean, openingQuantity: number): boolean {
  return tracksStock && openingQuantity === 0;
}

export const NO_STOCK_WARNING =
  'You are tracking stock for this item but starting with 0, so you will not be able to sell it until you add stock. Enter how many you have now, or stop tracking stock if you do not count this item.';

/**
 * Turning stock counting on for an existing product asks how many are in stock
 * (#1310). Only when counting was off when the form opened (not "is off now", so
 * the field survives a retry after the product saved), and not with serial
 * numbers, whose backfill sheet covers it.
 */
export function asksCurrentStock(countedAtOpen: boolean, maintainInventory: boolean, trackSerials: boolean): boolean {
  return !countedAtOpen && maintainInventory && !trackSerials;
}

export const CURRENT_STOCK_NEGATIVE = 'Enter 0 or more.';
export const STOCK_NUMBER_REQUIRED = 'Enter a number, like 25.';
export const CURRENT_STOCK_HELPER = "We'll start counting from this number. Sales will reduce it.";

/**
 * Reports an unparseable value in a numeric stock box (e.g. `1e`, `-`, `.`,
 * `e5`, where the browser keeps the characters on screen, yields `""` as
 * `value`, and sets `validity.badInput = true`). Empty boxes and valid numbers
 * (including `1e2` = 100) return `''`.
 */
export function stockTypedProblem(value: string, badInput = false): string {
  if (badInput) return STOCK_NUMBER_REQUIRED;
  const text = value.trim();
  if (text !== '' && !Number.isFinite(Number(text))) return STOCK_NUMBER_REQUIRED;
  return '';
}
export const CURRENT_STOCK_ZERO_WARNING = 'With 0 in stock, bills for this item will be refused until you add stock.';
export const CURRENT_STOCK_NOTE = 'Opening stock when counting was turned on';
export const CURRENT_STOCK_FAILED = 'Stock counting is on, but we could not save the quantity. Try Save again.';
export const CURRENT_STOCK_REFUSED = 'We could not save the quantity. Check the number and press Save changes again.';

/** The most stock the server stores (NUMERIC(12, 3)); the same wording it answers with. */
export const STOCK_LIMIT = 999_999_999.999;

/**
 * What is wrong with the number typed for "How many do you have now?", said before
 * anything is sent so a product is never saved only for the stock step to be
 * refused. Whole numbers unless the product allows fractions, at most 3 decimal
 * places, 0 or more, and within what the server stores. The wording is the app's
 * own: Naina's (UX) on #1387.
 */
export function currentStockProblem(
  value: string,
  product: { allowDecimal?: boolean; name?: string; unit?: string } = {},
): string {
  const text = value.trim();
  if (text === '') return '';
  const number = Number(text);
  if (!Number.isFinite(number)) return '';
  if (number < 0) return CURRENT_STOCK_NEGATIVE;
  if (!product.allowDecimal && !Number.isInteger(number)) {
    return `${product.name || 'This product'} is counted in whole ${product.unit || 'Pieces'}. Enter a whole number, or tick Allow fractional quantities under More options.`;
  }
  const places = text.includes('e') || text.includes('E') ? 0 : (text.split('.')[1] ?? '').replace(/0+$/, '').length;
  if (places > 3) return 'Use up to 3 digits after the point, like 2.125.';
  if (number > STOCK_LIMIT) return 'Too many. Enter 999,999,999 or less.';
  return '';
}

export const NO_STOCK_SAVED_NOTE =
  'It has 0 in stock, so add stock before you sell it (Update stock on the invoice screen, or the catalogue).';

export const STOCK_NOT_COUNTED_NOTE =
  'Stock is not counted for this item, so you can bill it in any quantity. Count stock if you want the app to keep track of how many you have.';

/* Field messages shown under their own field when a save is tapped with
   something missing (#1153). The browser's own bubble is switched off with
   noValidate, so these are the only messages. */
export type ProductFieldKey = 'name' | 'price' | 'gst' | 'stock';

export const GST_RATE_REQUIRED = 'Choose a GST rate. Pick 0% only if you charge no GST on this product.';
export const OPENING_STOCK_REQUIRED = 'Enter how many you have now, or untick Maintain inventory.';

export type ProductFieldErrors = Partial<Record<ProductFieldKey, string>>;

/**
 * What is wrong with each field right now, in page order. `priceNoun` is the
 * word on the field's label ("selling price" on the catalogue form, "unit
 * price" in the quick-add). `stockMissing` is true only where opening stock is
 * asked for and still unanswered.
 */
export function productFieldProblems(values: {
  name: string;
  price: string;
  gstRate: string;
  priceNoun: string;
  stockMissing?: boolean;
}): ProductFieldErrors {
  const problems: ProductFieldErrors = {};
  if (!values.name.trim()) problems.name = 'Product name is required.';
  if (values.price === '' || Number.isNaN(Number(values.price))) problems.price = `Enter a ${values.priceNoun}.`;
  else if (Number(values.price) < 0) problems.price = `${values.priceNoun.charAt(0).toUpperCase()}${values.priceNoun.slice(1)} cannot be negative.`;
  if (values.gstRate.trim() === '') problems.gst = GST_RATE_REQUIRED;
  if (values.stockMissing) problems.stock = OPENING_STOCK_REQUIRED;
  return problems;
}

/**
 * The messages to show: only the fields a save was refused for, and only while
 * they are still wrong, so fixing one field clears its message and leaves the
 * others.
 */
export function shownFieldErrors(flagged: readonly ProductFieldKey[], problems: ProductFieldErrors): ProductFieldErrors {
  const shown: ProductFieldErrors = {};
  for (const key of flagged) {
    if (problems[key]) shown[key] = problems[key];
  }
  return shown;
}

/**
 * Scrolls the field's whole wrapper (label included) to just below the sticky
 * header, and focuses the control only with a fine pointer: on a phone the
 * keyboard would cover the messages under it (same rule as #1100 and #1035).
 */
export function revealFieldError(controlId: string): void {
  const control = document.getElementById(controlId);
  if (!control) return;
  const box = control.closest<HTMLElement>('.field') ?? control;
  box.style.scrollMarginTop = '104px';
  box.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  if (window.matchMedia?.('(pointer: fine)').matches) control.focus({ preventScroll: true });
}
