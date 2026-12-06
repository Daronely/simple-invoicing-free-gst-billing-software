import { describe, expect, it, vi } from 'vitest';
import { savedLedgerToFetch, withLedger } from './typedLedgerMatch';
import { startSavedLedgerFetch } from './useSavedLedgerFetch';

/* #1486: how many GET /ledgers/{id} requests the page sends, in either load order.
   Tests run in Node with no DOM, so this replays the renders: the effect in the page depends on
   the missing id alone, so it runs again only when that id changes. */
type L = { id: number };
type Render = { loaded: boolean; page: L[]; state: L[]; picked: string };

function replay(renders: Render[], fetchById: (id: number) => Promise<L>, onLoaded = vi.fn()) {
  let last: number | null | undefined;
  let cleanup = () => {};
  for (const r of renders) {
    // The same expression as the page: the loaded page and the state together.
    const missing = savedLedgerToFetch(r.loaded, [...r.page, ...r.state], r.picked);
    if (missing !== last) {
      cleanup();
      cleanup = startSavedLedgerFetch(missing, fetchById, onLoaded);
      last = missing;
    }
  }
  return { cleanup, onLoaded };
}

describe('startSavedLedgerFetch', () => {
  const page = [{ id: 1 }, { id: 2 }];

  it('sends no request when the page has just arrived and the state is still empty', () => {
    const fetchById = vi.fn(async (id: number): Promise<L> => ({ id }));
    replay([
      { loaded: false, page: [], state: [], picked: '2' },
      { loaded: true, page, state: [], picked: '2' },
      { loaded: true, page, state: page, picked: '2' },
    ], fetchById);
    expect(fetchById).not.toHaveBeenCalled();
  });

  it('sends exactly one request for a customer past the page, in either load order', () => {
    const pageFirst = vi.fn(async (id: number): Promise<L> => ({ id }));
    replay([
      { loaded: true, page, state: [], picked: '600' },
      { loaded: true, page, state: page, picked: '600' },
    ], pageFirst);
    expect(pageFirst).toHaveBeenCalledTimes(1);
    expect(pageFirst).toHaveBeenCalledWith(600);

    const stateFirst = vi.fn(async (id: number): Promise<L> => ({ id }));
    replay([
      { loaded: false, page: [], state: page, picked: '600' },
      { loaded: true, page, state: page, picked: '600' },
    ], stateFirst);
    expect(stateFirst).toHaveBeenCalledTimes(1);
  });

  it('adds the fetched customer once and sends no second request', async () => {
    const fetchById = vi.fn(async (id: number): Promise<L> => ({ id }));
    const onLoaded = vi.fn();
    const first = replay([{ loaded: true, page, state: page, picked: '600' }], fetchById, onLoaded);
    await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledWith({ id: 600 }));
    // The page adds it to the state; the missing id turns null and nothing is sent again.
    expect(savedLedgerToFetch(true, [...page, ...withLedger<L>(page, { id: 600 })], '600')).toBeNull();
    first.cleanup();
    expect(fetchById).toHaveBeenCalledTimes(1);
  });

  it('ignores an answer that arrives after cleanup, and swallows a failed request', async () => {
    const onLoaded = vi.fn();
    startSavedLedgerFetch(600, async () => ({ id: 600 }), onLoaded)();
    startSavedLedgerFetch(601, async () => { throw new Error('404'); }, onLoaded);
    await new Promise((r) => setTimeout(r, 0));
    expect(onLoaded).not.toHaveBeenCalled();
  });
});
