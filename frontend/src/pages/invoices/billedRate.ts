/**
 * Editing a saved bill keeps each line's billed GST rate (#1390). A saved sales
 * or purchase bill is a tax record: a line that was on it keeps the rate it was
 * billed at until the owner taps "Use 18%" or picks another item. The server
 * does the same on save (#1381), and the edit sends each line's rate, so the
 * total on the screen is the total that is saved.
 */
import type { InvoiceItemInput } from '../../types/api';
import { lineGstRate } from './composerLayout';

/** The rates GSTR-1 accepts, as the server's GST_RATE_SLABS (backend/src/core/validation.py). */
const RETURN_RATE_SLABS = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];

type RatedLine = { savedGstRate?: number };
type RatedProduct = { gst_rate?: number | null };

/**
 * The rate an old line keeps when its bill is opened for an edit. Like the
 * server (#1381), a sale saved at a rate that is not a GST slab takes the item's
 * rate instead; a purchase keeps the supplier's rate whatever it is.
 */
export function savedLineGstRate(rate: number | null | undefined, voucherType: string): number | undefined {
  if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return undefined;
  const value = Number(rate);
  if (voucherType === 'sales' && !RETURN_RATE_SLABS.some((slab) => Math.abs(slab - value) < 0.005)) return undefined;
  return value;
}

/** The rate a line is priced at: its billed rate on an old line, else the item's rate today. */
export function lineGstRateFor(line: RatedLine, product: RatedProduct | null | undefined): number {
  if (line.savedGstRate !== undefined) return line.savedGstRate;
  return Number(product?.gst_rate) || 0;
}

/** The billed and current rates of an old line whose item's rate has changed since; null otherwise. */
export function billedRateChange(line: RatedLine, product: RatedProduct | null | undefined): { billed: number; current: number } | null {
  if (line.savedGstRate === undefined || !product) return null;
  const current = Number(product.gst_rate) || 0;
  if (Math.abs(current - line.savedGstRate) < 0.005) return null;
  return { billed: line.savedGstRate, current };
}

/**
 * "Billed at 12% GST. The item is now 18%." For a quotation or proforma being
 * edited (#1505): "Quoted at 18% GST. The item is now 28%. To quote at 28%, make
 * a new quotation." ("a new proforma invoice" on a proforma) There is no button there: the server keeps the quoted rate
 * of every old line and the quotation API takes no rate per line (#1482).
 */
export function billedRateNote({ billed, current }: { billed: number; current: number }, document: 'bill' | 'quotation' | 'proforma' = 'bill'): string {
  if (document === 'quotation' || document === 'proforma') {
    const noun = document === 'proforma' ? 'proforma invoice' : 'quotation';
    return `Quoted at ${lineGstRate(billed)} GST. The item is now ${lineGstRate(current)}. To quote at ${lineGstRate(current)}, make a new ${noun}.`;
  }
  return `Billed at ${lineGstRate(billed)} GST. The item is now ${lineGstRate(current)}.`;
}

/** "Use 18%" */
export function currentRateButtonLabel(current: number): string {
  return `Use ${lineGstRate(current)}`;
}

/** "Use 18%" was tapped: the line is priced at the item's rate today, and its note goes. */
export function lineAtCurrentRate<L extends RatedLine>(line: L): L {
  const rest = { ...line };
  delete rest.savedGstRate;
  return rest;
}

/**
 * The billed rate a line keeps after an item is put on it: kept for the same item
 * (picked again, or typed back after its name was typed over), gone for another.
 */
export function savedRateAfterPick(line: RatedLine & { productId: string; droppedPick?: { productId: string } }, productId: number): number | undefined {
  const sameItem = line.productId === String(productId) || (!line.productId && line.droppedPick?.productId === String(productId));
  return sameItem ? line.savedGstRate : undefined;
}

/**
 * The `gst_rate` each line of an edit sends (PUT /invoices/{id}): what the
 * screen priced it at. A new bill (POST) sends none, so the server prices it
 * from the items. Left out when neither the line nor its item gives a rate (an
 * item past the loaded catalogue), so the server's own rule applies.
 */
export function withEditGstRates<I extends Omit<InvoiceItemInput, 'gst_rate'>>(
  inputs: I[],
  lines: RatedLine[],
  productFor: (index: number) => RatedProduct | null | undefined,
  editing: boolean,
): (I & Pick<InvoiceItemInput, 'gst_rate'>)[] {
  if (!editing) return inputs;
  return inputs.map((input, index) => {
    const line = lines[index];
    const product = productFor(index);
    if (line?.savedGstRate === undefined && (product?.gst_rate === undefined || product?.gst_rate === null)) return input;
    return { ...input, gst_rate: lineGstRateFor(line ?? {}, product) };
  });
}
