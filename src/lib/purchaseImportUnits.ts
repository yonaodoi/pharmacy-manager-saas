import type { Product } from './types';

export type PurchaseImportUnitKind = 'purchase' | 'sell' | 'base';

export interface PurchaseImportUnitChoice {
  kind: PurchaseImportUnitKind;
  name: string;
  factor: number;
  baseUnit: string;
}

const normalizedUnit = (value: string) => {
  const key = value.trim().toLowerCase().replace(/[.]/g, '');
  const aliases: Record<string, string> = {
    amp: 'ampoule', amps: 'ampoule', ampoules: 'ampoule',
    botl: 'bottle', btl: 'bottle', btls: 'bottle', bottles: 'bottle',
    tab: 'tablet', tabs: 'tablet', tablets: 'tablet',
    cap: 'capsule', caps: 'capsule', capsules: 'capsule',
    pc: 'piece', pcs: 'piece', pieces: 'piece',
    vials: 'vial', boxes: 'box', strips: 'strip',
  };
  return aliases[key] || key;
};

type ProductUnits = Pick<Product, 'purchase_unit' | 'purchase_to_base' | 'sell_unit' | 'sell_to_base' | 'base_unit'>;

function productUnitChoices(product: ProductUnits): PurchaseImportUnitChoice[] {
  return [
    { kind: 'purchase', name: product.purchase_unit, factor: Number(product.purchase_to_base) || 1, baseUnit: product.base_unit },
    { kind: 'sell', name: product.sell_unit, factor: Number(product.sell_to_base) || 1, baseUnit: product.base_unit },
    { kind: 'base', name: product.base_unit, factor: 1, baseUnit: product.base_unit },
  ];
}

export function configuredPurchaseImportUnitChoices(product: ProductUnits) {
  return productUnitChoices(product).filter((choice) =>
    String(choice.name || '').trim() && Number.isFinite(choice.factor) && choice.factor > 0);
}

export function purchaseImportUnitChoices(product: ProductUnits, unitName: string) {
  const choices = configuredPurchaseImportUnitChoices(product);
  if (!unitName.trim()) {
    const preferred = choices.find((choice) => choice.kind === 'purchase') || choices.find((choice) => choice.kind === 'base');
    return preferred ? [preferred] : [];
  }
  return choices.filter((choice) => normalizedUnit(choice.name) === normalizedUnit(unitName));
}

export function defaultPurchaseImportUnit(product: ProductUnits, importedUnitName: string) {
  const choices = configuredPurchaseImportUnitChoices(product);
  if (!choices.length) return null;
  const preferred = choices.find((choice) => choice.kind === 'purchase') || choices.find((choice) => choice.kind === 'base') || choices[0] || null;
  const matching = importedUnitName.trim()
    ? choices.filter((choice) => normalizedUnit(choice.name) === normalizedUnit(importedUnitName))
    : [];
  if (!matching.length) return preferred;
  const factors = new Set(matching.map((choice) => choice.factor));
  if (factors.size === 1) return matching.find((choice) => choice.kind === 'purchase') || matching.find((choice) => choice.kind === 'base') || matching[0] || null;
  return matching.find((choice) => choice.kind === 'purchase') || null;
}

export function resolvePurchaseImportUnit(
  product: ProductUnits,
  unitName: string,
  selectedKind?: PurchaseImportUnitKind,
) {
  const choices = purchaseImportUnitChoices(product, unitName);
  if (selectedKind) return choices.find((choice) => choice.kind === selectedKind) || null;
  const factors = new Set(choices.map((choice) => choice.factor));
  return choices.length && factors.size === 1 ? choices[0] : null;
}
