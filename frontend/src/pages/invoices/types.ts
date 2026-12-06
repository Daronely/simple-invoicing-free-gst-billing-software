import type { DroppedPick } from './typedItem';

export type DiscountType = 'percentage' | 'net';

export type InvoiceFormItem = {
  id: number;
  productId: string;
  quantity: string;
  unit_price: string;
  description: string;
  discount_type: DiscountType | '';
  discount_value: string;
  /** Serial / IMEI numbers on this line. Empty for products that are fungible. */
  serials: string[];
  /**
   * The product on this line was seeded by the composer, not chosen by anyone.
   * A scan that needs a new line takes such a line over instead of leaving a
   * stray default line on the invoice; any edit to the line clears the flag, so
   * a line the user actually picked is never overwritten.
   */
  autoFilled: boolean;
  /**
   * The text typed into the item box while no item is picked (#1297). Only
   * on the page, never sent: it lets the line say the name isn't saved, and
   * prefill the add-item sheet. Cleared when an item is picked.
   */
  typedName?: string;
  /**
   * The item this line held before its name was typed over (#1374), and its
   * serials. Only on the page, never sent: the line counts as started, and
   * the serials come back if the same item returns. Cleared when an item is picked.
   */
  droppedPick?: DroppedPick;
  /**
   * The GST rate this line was billed at, on a line of a saved sales or
   * purchase bill being edited (#1390), or quoted at, on a saved quotation or
   * proforma (#1505). The line is priced at it until "Use 18%" (bills only) or
   * another item is picked. Never set on a new document or a new line.
   */
  savedGstRate?: number;
};

export type ProductFormState = {
  name: string;
  sku: string;
  hsn_sac: string;
  price: string;
  gst_rate: string;
  unit: string;
  allow_decimal: boolean;
  maintain_inventory: boolean;
  track_serials: boolean;
  initial_quantity: string;
};

export type StockFormState = {
  productId: string;
  adjustment: string;
  /* One per unit when the product is serial-tracked; the adjustment is blocked
     until the count matches, so stock and serials can never drift apart. */
  serials: string[];
  note: string;
};

export function createItem(id: number, productId = '', unitPrice = ''): InvoiceFormItem {
  return {
    id,
    productId,
    quantity: '1',
    unit_price: unitPrice,
    description: '',
    discount_type: 'percentage',
    discount_value: '',
    serials: [],
    autoFilled: true,
  };
}

/** Older saved lines may not have picked a type; show the safe default when editing them. */
export function lineDiscountType(value: string | null | undefined): DiscountType {
  return value === 'net' ? 'net' : 'percentage';
}
