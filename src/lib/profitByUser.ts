export interface UserProfitSale {
  served_by?: string | null;
  served_by_profile?: { full_name?: string | null } | null;
  total?: number;
  tax?: number;
  sale_items?: Array<{ cost_price?: number | null; quantity_base?: number | null }>;
}

export interface UserProfitRow {
  uid: string;
  name: string;
  receipts: number;
  revenue: number;
  cost: number;
  profit: number;
  margin: number;
}

export function profitByUser(sales: UserProfitSale[]): UserProfitRow[] {
  const grouped = new Map<string, UserProfitRow>();
  for (const sale of sales) {
    const uid = sale.served_by || 'unknown';
    const row = grouped.get(uid) || {
      uid,
      name: sale.served_by_profile?.full_name || 'Unknown',
      receipts: 0,
      revenue: 0,
      cost: 0,
      profit: 0,
      margin: 0,
    };
    row.receipts++;
    row.revenue += Number(sale.total || 0) - Number(sale.tax || 0);
    for (const item of sale.sale_items || []) {
      row.cost += Number(item.cost_price || 0) * Number(item.quantity_base || 0);
    }
    grouped.set(uid, row);
  }
  return [...grouped.values()].map((row) => {
    const revenue = Math.round(row.revenue * 100) / 100;
    const cost = Math.round(row.cost * 100) / 100;
    const profit = Math.round((revenue - cost) * 100) / 100;
    return { ...row, revenue, cost, profit, margin: revenue ? Math.round((profit / revenue) * 1000) / 10 : 0 };
  }).sort((a, b) => b.profit - a.profit || a.name.localeCompare(b.name));
}
