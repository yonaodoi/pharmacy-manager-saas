export function indexPurchasesBySupplier<T extends { supplier_id?: string | null }>(purchases: T[]): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const purchase of purchases) {
    if (!purchase.supplier_id) continue;
    const supplierPurchases = index.get(purchase.supplier_id);
    if (supplierPurchases) supplierPurchases.push(purchase);
    else index.set(purchase.supplier_id, [purchase]);
  }
  return index;
}

export function indexPaymentAllocationsBySale(payments: Array<{ allocations?: Array<{ sale_id?: string | null; amount?: number | string | null }> }>): Map<string, number> {
  const index = new Map<string, number>();
  for (const payment of payments) {
    for (const allocation of payment.allocations || []) {
      if (!allocation.sale_id) continue;
      index.set(allocation.sale_id, (index.get(allocation.sale_id) || 0) + (Number(allocation.amount) || 0));
    }
  }
  return index;
}
