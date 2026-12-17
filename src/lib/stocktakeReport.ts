export type StocktakeReportItem = {
  id: string;
  stocktake_id: string;
  product_id: string;
  system_qty: number;
  counted_qty: number | null;
  product?: {
    name?: string | null;
    base_unit?: string | null;
    purchase_price?: number | null;
    sell_price?: number | null;
    sell_to_base?: number | null;
  } | null;
};

export type StocktakeReportRow = {
  id: string;
  stocktake: string;
  product: string;
  unit: string;
  system: number;
  counted: number | null;
  variance: number | null;
  result: 'Not counted' | 'Matched' | 'Shortage' | 'Surplus';
  unitBuyCost: number | null;
  unitSellPrice: number | null;
  buyVarianceValue: number | null;
  sellVarianceValue: number | null;
};

const finiteOrNull = (value: unknown) => {
  const number = Number(value);
  return value !== null && value !== undefined && Number.isFinite(number) ? number : null;
};
const zeroSafe = (value: number | null) => value === null || !Number.isFinite(value) || Object.is(value, -0) ? value === null ? null : 0 : value;

export function stocktakePriceValues(
  variance: number | null,
  purchasePrice: unknown,
  sellPrice: unknown,
  sellToBase: unknown,
) {
  const unitBuyCost = zeroSafe(finiteOrNull(purchasePrice));
  const sellPricePerUnit = finiteOrNull(sellPrice);
  const sellFactor = finiteOrNull(sellToBase);
  const unitSellPrice = sellPricePerUnit === null ? null : zeroSafe(sellPricePerUnit / (sellFactor && sellFactor > 0 ? sellFactor : 1));
  return {
    unitBuyCost,
    unitSellPrice,
    buyVarianceValue: variance === null || unitBuyCost === null ? null : zeroSafe(variance * unitBuyCost),
    sellVarianceValue: variance === null || unitSellPrice === null ? null : zeroSafe(variance * unitSellPrice),
  };
}

export function buildStocktakeReportRows(
  stocktakes: Array<{ id: string; name?: string | null; reference?: string | null; display_name?: string | null }>,
  items: StocktakeReportItem[],
) {
  const stocktakeById = new Map(stocktakes.map((stocktake) => [stocktake.id, stocktake]));
  const rows: StocktakeReportRow[] = items.map((item) => {
    const stocktake = stocktakeById.get(item.stocktake_id);
    const counted = finiteOrNull(item.counted_qty);
    const system = finiteOrNull(item.system_qty) ?? 0;
    const variance = counted === null ? null : zeroSafe(counted - system);
    const values = stocktakePriceValues(variance, item.product?.purchase_price, item.product?.sell_price, item.product?.sell_to_base);
    return {
      id: item.id,
      stocktake: stocktake?.display_name || stocktake?.name || stocktake?.reference || stocktake?.id || item.stocktake_id,
      product: item.product?.name || 'Unknown product',
      unit: item.product?.base_unit || '',
      system,
      counted,
      variance,
      result: variance === null ? 'Not counted' : variance === 0 ? 'Matched' : variance < 0 ? 'Shortage' : 'Surplus',
      ...values,
    };
  });
  const differences = rows.filter((row) => row.variance !== null && row.variance !== 0);
  const sumPositiveMagnitude = (field: 'buyVarianceValue' | 'sellVarianceValue', sign: 'shortage' | 'surplus') =>
    rows.reduce((total, row) => {
      if (row.variance === null || (sign === 'shortage' ? row.variance >= 0 : row.variance <= 0)) return total;
      const value = row[field];
      return total + (value === null ? 0 : Math.abs(value));
    }, 0);
  return {
    rows,
    countedLines: rows.filter((row) => row.counted !== null).length,
    differenceLines: differences.length,
    shortageBuyValue: zeroSafe(sumPositiveMagnitude('buyVarianceValue', 'shortage')) || 0,
    shortageSellValue: zeroSafe(sumPositiveMagnitude('sellVarianceValue', 'shortage')) || 0,
    surplusBuyValue: zeroSafe(sumPositiveMagnitude('buyVarianceValue', 'surplus')) || 0,
    surplusSellValue: zeroSafe(sumPositiveMagnitude('sellVarianceValue', 'surplus')) || 0,
  };
}
