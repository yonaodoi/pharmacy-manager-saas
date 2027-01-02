export type PriceMultiplierAssignment = {
  sell_price_multiplier?: number | null;
  ws_sell_price_multiplier?: number | null;
};

export function calculateSellingPriceFromCost(
  buyingCostPerStockUnit: number,
  stockUnitsPerSellingUnit: number,
  multiplier: number,
): number | null {
  if (!Number.isFinite(buyingCostPerStockUnit) || buyingCostPerStockUnit <= 0
    || !Number.isFinite(stockUnitsPerSellingUnit) || stockUnitsPerSellingUnit <= 0
    || !Number.isFinite(multiplier) || multiplier <= 0) return null;
  const price = Math.round(buyingCostPerStockUnit * stockUnitsPerSellingUnit * multiplier);
  return price > 0 ? price : null;
}

export function assignedPriceMultiplier(product: PriceMultiplierAssignment, wholesale = false): number | null {
  const multiplier = Number(wholesale ? product.ws_sell_price_multiplier : product.sell_price_multiplier);
  return Number.isFinite(multiplier) && multiplier > 0 ? multiplier : null;
}

export function groupPriceMultiplierAssignments(products: readonly PriceMultiplierAssignment[], wholesale = false) {
  const counts = new Map<number, number>();
  for (const product of products) {
    const multiplier = assignedPriceMultiplier(product, wholesale);
    if (multiplier !== null) counts.set(multiplier, (counts.get(multiplier) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([multiplier, count]) => ({ multiplier, count }))
    .sort((a, b) => a.multiplier - b.multiplier);
}
