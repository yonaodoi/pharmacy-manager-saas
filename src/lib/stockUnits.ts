export type StockDisplayScale = 'smallest' | 'selling' | 'largest';
export type StockUnitMeasure = { factor: number; unit: string };

type StockUnitProduct = {
  base_unit: string;
  sell_unit: string;
  sell_to_base: number;
  purchase_unit: string;
  purchase_to_base: number;
};

export function stockDisplayMeasure(product: StockUnitProduct, scale: StockDisplayScale): StockUnitMeasure {
  const base = { factor: 1, unit: product.base_unit || 'unit' };
  const sellFactor = Number(product.sell_to_base);
  const purchaseFactor = Number(product.purchase_to_base);
  const selling = Number.isFinite(sellFactor) && sellFactor > 0 && product.sell_unit
    ? { factor: sellFactor, unit: product.sell_unit }
    : base;
  const purchase = Number.isFinite(purchaseFactor) && purchaseFactor > 0 && product.purchase_unit
    ? { factor: purchaseFactor, unit: product.purchase_unit }
    : base;

  if (scale === 'smallest') return base;
  if (scale === 'selling') return selling;
  if (purchase.factor >= selling.factor && purchase.factor > 1) return purchase;
  if (selling.factor > 1) return selling;
  return base;
}
