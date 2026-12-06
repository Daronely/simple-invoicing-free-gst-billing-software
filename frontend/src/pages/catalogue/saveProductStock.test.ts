import { describe, expect, test } from 'vitest';
import { AxiosError } from 'axios';
import { CURRENT_STOCK_FAILED, CURRENT_STOCK_REFUSED } from './productFormRules';
import { saveEditedProduct, stockFailureMessage, type SavedProduct, type StockApi } from './saveProductStock';

/** A small in-memory server: one product, one stock quantity, and the calls made. */
function fakeApi(opts: { stock?: number; failAdjust?: ('lost' | 'refuse' | null)[] } = {}) {
  const server = { stock: opts.stock ?? 0, counting: false, calls: [] as string[], product: { id: 7, sku: 'RICE', name: 'Rice' } as Record<string, unknown> };
  const failures = [...(opts.failAdjust ?? [])];
  const api: StockApi = {
    async put(url, body) {
      server.calls.push(`PUT ${url}`);
      if (!url.endsWith('with-inventory')) {
        const payload = body as Record<string, unknown>;
        server.counting = Boolean(payload.maintain_inventory);
        server.product = { id: 7, sku: 'RICE', hsn_warning: 'HSN is not listed.', ...payload };
        return { data: server.product } as never;
      }
      return { data: {} } as never;
    },
    async post(url, body) {
      const sent = body as { quantity?: number; target_quantity?: number };
      server.calls.push(`POST ${url} ${JSON.stringify(sent)}`);
      const fail = failures.shift();
      if (fail === 'refuse') throw Object.assign(new Error('Quantity must be a whole number for this product'), { status: 400 });
      server.stock = sent.target_quantity as number;
      if (fail === 'lost') throw new Error('Network Error');
      return { data: {} } as never;
    },
  };
  return { api, server };
}

const extras = { purchase_price: 0, reorder_level: 0 };
const base = { name: 'Rice', price: 10, maintain_inventory: true };
const run = (api: StockApi, over: Partial<Parameters<typeof saveEditedProduct>[0]> = {}) =>
  saveEditedProduct({ api, productId: 7, payload: base, extras, stock: 25, saved: null, note: 'note', ...over });
const adjusts = (calls: string[]) => calls.filter((call) => call.startsWith('POST'));

describe('saveEditedProduct', () => {
  test('a product that never counted: stock 25 posts a target of 25', async () => {
    const { api, server } = fakeApi({ stock: 0 });
    const out = await run(api);
    expect(out.stockError).toBeNull();
    expect(server.stock).toBe(25);
  });

  test('old stock still on the row: the typed number is the result, not an addition', async () => {
    const { api, server } = fakeApi({ stock: 10 });
    await run(api);
    expect(server.stock).toBe(25);
    expect(adjusts(server.calls)).toEqual(['POST /inventory/adjust {"product_id":7,"target_quantity":25,"note":"note"}']);
    // No read of the current stock first: nothing to go stale between the read and the post.
    expect(server.calls.some((call) => call.startsWith('GET'))).toBe(false);
  });

  test('typed number equal to the old stock still posts the target (the server leaves it as is)', async () => {
    const { api, server } = fakeApi({ stock: 25 });
    await run(api);
    expect(server.stock).toBe(25);
    expect(adjusts(server.calls)).toHaveLength(1);
  });

  test('saving twice sends the same target both times, so the stock is not doubled', async () => {
    const { api, server } = fakeApi({ stock: 10 });
    const first = await run(api);
    await run(api, { saved: first.saved });
    expect(server.stock).toBe(25);
    expect(new Set(adjusts(server.calls)).size).toBe(1);
  });

  test('an empty field (0) clears old stock with a target of 0', async () => {
    const old = fakeApi({ stock: 10 });
    await run(old.api, { stock: 0 });
    expect(old.server.stock).toBe(0);
    expect(adjusts(old.server.calls)).toEqual(['POST /inventory/adjust {"product_id":7,"target_quantity":0,"note":"note"}']);
  });

  test('a fractional target is rounded to 3 places', async () => {
    const { api, server } = fakeApi({ stock: 0.1 });
    await run(api, { stock: 0.30000000000000004 });
    expect(adjusts(server.calls)).toEqual(['POST /inventory/adjust {"product_id":7,"target_quantity":0.3,"note":"note"}']);
  });

  test('adjust refused, then retry: one stock add, product calls not repeated', async () => {
    const { api, server } = fakeApi({ stock: 10, failAdjust: ['refuse'] });
    const first = await run(api);
    expect(first.stockError).toBeInstanceOf(Error);
    expect(server.stock).toBe(10);
    server.calls.length = 0;
    const second = await run(api, { saved: first.saved });
    expect(second.stockError).toBeNull();
    expect(server.stock).toBe(25);
    expect(server.calls.filter((call) => call.startsWith('PUT'))).toEqual([]);
  });

  test('a lost response (the adjust committed): the retry sends the same target and the stock stays put', async () => {
    const { api, server } = fakeApi({ stock: 10, failAdjust: ['lost'] });
    const first = await run(api);
    expect(first.stockError).not.toBeNull();
    expect(server.stock).toBe(25);
    const second = await run(api, { saved: first.saved });
    expect(second.stockError).toBeNull();
    expect(server.stock).toBe(25);
    expect(adjusts(server.calls)).toHaveLength(2);
    expect(new Set(adjusts(server.calls)).size).toBe(1);
  });

  test('an edit between attempts is sent again, and keeps the product for the message', async () => {
    const { api, server } = fakeApi({ stock: 0, failAdjust: ['refuse'] });
    const first = await run(api);
    server.calls.length = 0;
    const second = await run(api, { saved: first.saved, payload: { ...base, price: 12 } });
    expect(server.calls.filter((call) => call.startsWith('PUT'))).toEqual(['PUT /products/7', 'PUT /products/7/with-inventory']);
    expect(second.saved.product).toMatchObject({ price: 12, hsn_warning: 'HSN is not listed.', sku: 'RICE' });
    expect(server.stock).toBe(25);
  });

  test('an unchanged retry reuses the saved product (hsn_warning, sku)', async () => {
    const { api } = fakeApi({ stock: 0, failAdjust: ['refuse'] });
    const first = await run(api);
    const second = await run(api, { saved: first.saved });
    expect(second.saved.product).toBe(first.saved.product);
    expect(second.saved.product.hsn_warning).toBe('HSN is not listed.');
  });

  test('unticking between attempts saves counting off and posts no stock', async () => {
    const { api, server } = fakeApi({ stock: 0, failAdjust: ['refuse'] });
    const first = await run(api);
    expect(server.counting).toBe(true);
    server.calls.length = 0;
    const second = await run(api, { saved: first.saved, payload: { ...base, maintain_inventory: false }, stock: null });
    expect(server.counting).toBe(false);
    expect(second.stockError).toBeNull();
    expect(server.calls).toEqual(['PUT /products/7', 'PUT /products/7/with-inventory']);
  });

  test('ticking Allow fractional between attempts sends the product again, then the stock', async () => {
    const { api, server } = fakeApi({ stock: 0, failAdjust: ['refuse'] });
    const first = await run(api, { stock: 2.5 });
    const second = await run(api, { saved: first.saved, payload: { ...base, allow_decimal: true }, stock: 2.5 });
    expect(second.stockError).toBeNull();
    expect(server.stock).toBe(2.5);
  });

  test('a failed product call throws and sends no stock', async () => {
    const { api, server } = fakeApi();
    api.put = async () => {
      throw new Error('boom');
    };
    await expect(run(api)).rejects.toThrow('boom');
    expect(adjusts(server.calls)).toEqual([]);
  });

  test('a form that does not ask posts no stock', async () => {
    const { api, server } = fakeApi({ stock: 10 });
    const saved: SavedProduct | null = null;
    await run(api, { stock: null, saved });
    expect(server.calls.some((call) => call.startsWith('GET') || call.startsWith('POST'))).toBe(false);
  });
});

describe('stockFailureMessage', () => {
  const failure = (status?: number) =>
    new AxiosError('failed', undefined, undefined, undefined, status === undefined ? undefined : ({ status, data: {}, statusText: '', headers: {}, config: {} } as never));

  test('a lost connection or a server error says the quantity could not be saved', () => {
    expect(stockFailureMessage(failure())).toBe(CURRENT_STOCK_FAILED);
    expect(stockFailureMessage(failure(500))).toBe(CURRENT_STOCK_FAILED);
  });

  test('the server refusals (400 whole number, negative, limit, serial product; 422 target and quantity) say to check the number', () => {
    expect(stockFailureMessage(failure(400))).toBe(CURRENT_STOCK_REFUSED);
    expect(stockFailureMessage(failure(422))).toBe(CURRENT_STOCK_REFUSED);
  });
});
