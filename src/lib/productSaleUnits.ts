import type { Product } from './types';

export type SaleUnitMode = 'pack' | 'sell' | 'base';

export const modeFactor = (product: Product, mode: SaleUnitMode) => (
  mode === 'base' ? 1 : mode === 'pack' ? Number(product.purchase_to_base) || 1 : Number(product.sell_to_base) || 1
);

export const modeUnit = (product: Product, mode: SaleUnitMode) => (
  (mode === 'base' ? product.base_unit : mode === 'pack' ? product.purchase_unit : product.sell_unit) || 'unit'
);

export const hasPack = (product: Product) => !!product.purchase_unit && Number(product.purchase_to_base) > (Number(product.sell_to_base) || 1);
export const hasLoose = (product: Product) => product.sell_unit !== product.base_unit && Number(product.sell_to_base) > 1;

export function unitModes(product: Product): SaleUnitMode[] {
  return [...(hasPack(product) ? ['pack' as const] : []), 'sell', ...(hasLoose(product) ? ['base' as const] : [])];
}

export function saleUnitModes(product: Product, wholesale: boolean): SaleUnitMode[] {
  const modes = unitModes(product);
  if (product.restrict_small_unit_sales && product.restrict_to_small_unit_sales) return [];
  if (product.restrict_small_unit_sales) {
    const larger = modes.filter((mode) => modeFactor(product, mode) > 1);
    if (!wholesale || !larger.length) return larger;
    const largestFactor = Math.max(...larger.map((mode) => modeFactor(product, mode)));
    return larger.filter((mode) => modeFactor(product, mode) === largestFactor);
  }
  if (product.restrict_to_small_unit_sales) {
    const withStockUnit = modes.some((mode) => modeUnit(product, mode) === product.base_unit && modeFactor(product, mode) === 1)
      ? modes
      : [...modes, 'base' as const];
    if (!wholesale) return withStockUnit.filter((mode) => modeUnit(product, mode) === product.base_unit && modeFactor(product, mode) === 1);
    const smallestFactor = Math.min(...withStockUnit.map((mode) => modeFactor(product, mode)));
    return withStockUnit.filter((mode) => modeFactor(product, mode) === smallestFactor);
  }
  return modes;
}

export function saleUnitIsAllowed(product: Product, unit: string, quantityBase: number, quantitySell: number, wholesale: boolean): boolean {
  if (!product.restrict_small_unit_sales) return true;
  if (!(quantityBase > 0) || !(quantitySell > 0)) return false;
  const factor = quantityBase / quantitySell;
  return saleUnitModes(product, wholesale).some((mode) => (
    modeUnit(product, mode) === unit && Math.abs(modeFactor(product, mode) - factor) < 0.001
  ));
}
