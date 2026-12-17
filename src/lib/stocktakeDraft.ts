export type StocktakeDraftItem = { expected_revision: number; counted_qty: number | null; notes: string | null };
export type StocktakeDraftState = 'pending' | 'synced' | 'conflict';

export function reconcileStocktakeDraft(
  server: { revision?: number; counted_qty: number | null; notes: string | null },
  local: StocktakeDraftItem,
): { state: StocktakeDraftState; counted_qty: number | null; notes: string | null; draft: StocktakeDraftItem | null } {
  const sameValue = (local.counted_qty ?? null) === (server.counted_qty ?? null) && (local.notes ?? null) === (server.notes ?? null);
  if (Number(local.expected_revision || 0) === Number(server.revision || 0)) {
    return { state: sameValue ? 'synced' : 'pending', counted_qty: local.counted_qty, notes: local.notes, draft: sameValue ? null : local };
  }
  if (sameValue) return { state: 'synced', counted_qty: server.counted_qty, notes: server.notes, draft: null };
  return { state: 'conflict', counted_qty: local.counted_qty, notes: local.notes, draft: local };
}
