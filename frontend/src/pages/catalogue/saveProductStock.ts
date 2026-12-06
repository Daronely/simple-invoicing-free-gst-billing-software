import type { Product } from '../../types/api';
import { isConnectionOrServerError } from '../../utils/saveFeedback';
import { CURRENT_STOCK_FAILED, CURRENT_STOCK_REFUSED } from './productFormRules';

/**
 * The save sequence for an existing product when counting was turned on (#1310),
 * kept apart from the form so it can be tested without a DOM: it takes the `api`
 * client and the form's saved state and returns the new saved state.
 */
export interface StockApi {
  put<T = unknown>(url: string, body?: unknown): Promise<{ data: T }>;
  post<T = unknown>(url: string, body?: unknown): Promise<{ data: T }>;
}

/** What went to the server last time, and the product it answered with. */
export interface SavedProduct {
  key: string;
  product: Product;
}

export interface SaveOutcome {
  saved: SavedProduct;
  /** The stock step failed (the product itself did save); keep the form open. */
  stockError: unknown | null;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/**
 * The message for a failed stock step. A network or server (5xx) failure says to try
 * again; a 400 or 422 refusal (not a whole number, below 0, over the limit, a serial
 * product that needs serial numbers) says to check the number.
 */
export function stockFailureMessage(error: unknown): string {
  return isConnectionOrServerError(error) ? CURRENT_STOCK_FAILED : CURRENT_STOCK_REFUSED;
}

/**
 * Product update, then (when `stock` is a number) bring the stock to exactly that
 * number: one `target_quantity` post, which the server applies under the row lock, so
 * a second save or a double tap leaves the same stock instead of adding twice (#1425).
 * Serial-tracked products are never sent here (the form does not ask for their stock);
 * the server refuses a target for them and they keep the signed `quantity` + serials path.
 *
 * The product calls are skipped only when this exact payload already saved; an edit
 * made after a failed stock step is sent again. A failed product call throws; a
 * failed stock step comes back as `stockError`, with the saved state to keep.
 */
export async function saveEditedProduct(args: {
  api: StockApi;
  productId: number;
  payload: object;
  extras: { purchase_price: number; reorder_level: number };
  /** The typed number as the resulting stock, or null when the form did not ask. */
  stock: number | null;
  saved: SavedProduct | null;
  note: string;
}): Promise<SaveOutcome> {
  const { api, productId, payload, extras, stock, note } = args;
  const key = JSON.stringify({ payload, extras });
  let saved = args.saved;
  if (!saved || saved.key !== key) {
    const updated = await api.put<Product>(`/products/${productId}`, payload);
    // The attribute endpoint does not carry these two, so they follow in the
    // catalogue update that owns them.
    await api.put(`/products/${productId}/with-inventory`, extras);
    saved = { key, product: updated.data };
  }
  if (stock === null) return { saved, stockError: null };
  try {
    await api.post('/inventory/adjust', { product_id: productId, target_quantity: round3(stock), note });
  } catch (stockError) {
    return { saved, stockError };
  }
  return { saved, stockError: null };
}
