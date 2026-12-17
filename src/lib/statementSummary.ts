export type StatementAmounts = { debit: number; credit: number; balance?: number };

export function summarizeStatement(entries: StatementAmounts[]) {
  const initialTotal = entries.reduce((sum, entry) => sum + Math.max(0, Number(entry.debit) || 0), 0);
  const paid = entries.reduce((sum, entry) => sum + Math.max(0, Number(entry.credit) || 0), 0);
  const closingBalance = entries.length
    ? Number(entries[entries.length - 1].balance ?? initialTotal - paid) || 0
    : 0;
  return {
    initialTotal,
    paid,
    closingBalance,
    outstanding: Math.max(0, closingBalance),
    advance: Math.max(0, -closingBalance),
    coveragePercent: initialTotal > 0 ? Math.min(100, Math.max(0, (paid / initialTotal) * 100)) : 0,
  };
}
