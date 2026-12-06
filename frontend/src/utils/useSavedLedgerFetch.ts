import { useEffect } from 'react';

/**
 * Fetches the opened quotation's customer by id (#1486). A failure leaves the box empty.
 * Returns the cleanup that stops a late answer from being used.
 */
export function startSavedLedgerFetch<L>(
  missingId: number | null,
  fetchById: (id: number) => Promise<L>,
  onLoaded: (ledger: L) => void,
): () => void {
  if (missingId === null) return () => {};
  let cancelled = false;
  fetchById(missingId)
    .then((ledger) => { if (!cancelled) onLoaded(ledger); })
    .catch(() => { /* The box stays empty and Choose a customer. still appears. */ });
  return () => { cancelled = true; };
}

/**
 * `missingId` is worked out during render from the loaded page and the ledgers already in state,
 * so no request goes out while one of them is still arriving. The effect depends on it alone.
 */
export function useSavedLedgerFetch<L>(
  missingId: number | null,
  fetchById: (id: number) => Promise<L>,
  onLoaded: (ledger: L) => void,
): void {
  // fetchById and onLoaded are stable callers; only a new missing id should refetch.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => startSavedLedgerFetch(missingId, fetchById, onLoaded), [missingId]);
}
