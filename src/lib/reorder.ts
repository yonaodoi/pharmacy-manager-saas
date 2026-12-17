export type ReorderCalculation = {
  packs: number;
  quantityBase: number;
  costPerPack: number;
  estimatedCost: number;
};

export type ReorderUnitChoice = { source: 'base' | 'sell' | 'purchase'; unit: string; factor: number };

export function reorderUnitChoices(baseUnit: string, sellUnit: string, sellToBase: number, purchaseUnit: string, purchaseToBase: number): ReorderUnitChoice[] {
  const choices: ReorderUnitChoice[] = [
    { source: 'base', unit: baseUnit, factor: 1 },
    { source: 'sell', unit: sellUnit, factor: sellToBase },
    { source: 'purchase', unit: purchaseUnit, factor: purchaseToBase },
  ];
  const unique = new Map<string, ReorderUnitChoice>();
  for (const choice of choices) {
    if (choice.unit && Number.isFinite(choice.factor) && choice.factor > 0) {
      const key = `${choice.unit}|${choice.factor}`;
      if (!unique.has(key)) unique.set(key, choice);
    }
  }
  return [...unique.values()];
}

const positiveFactor = (value: number) => Number.isFinite(value) && value > 0 ? value : 1;
const nonNegative = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0;
const unchanged = (a: number, b: number) => Number.isFinite(a) && Math.abs(a - b) < 0.0001;

export function reorderNeed(maximum: number, physicalStock: number, saved?: { custom: boolean; quantity: number; stockAtSave?: number | null; maximumAtSave?: number | null }): number {
  const max = nonNegative(maximum);
  const have = nonNegative(physicalStock);
  if (saved?.custom && unchanged(Number(saved.stockAtSave), have) && unchanged(Number(saved.maximumAtSave), max)) {
    return nonNegative(saved.quantity);
  }
  return Math.max(0, max - have);
}

export function calculateReorderOrder(requestedBase: number, basePerPack: number, costPerBase: number): ReorderCalculation {
  const factor = positiveFactor(basePerPack);
  const packs = Math.ceil(nonNegative(requestedBase) / factor - 1e-10);
  const quantityBase = packs * factor;
  const costPerPack = nonNegative(costPerBase) * factor;
  return { packs, quantityBase, costPerPack, estimatedCost: packs * costPerPack };
}

export function switchReorderUnit(quantityBase: number, previousFactor: number, previousCostPerPack: number, nextFactor: number): ReorderCalculation {
  const oldFactor = positiveFactor(previousFactor);
  return calculateReorderOrder(quantityBase, nextFactor, nonNegative(previousCostPerPack) / oldFactor);
}

export function reorderForPackCount(packs: number, basePerPack: number, costPerPack: number): ReorderCalculation {
  const count = Math.floor(nonNegative(packs));
  const factor = positiveFactor(basePerPack);
  const cost = nonNegative(costPerPack);
  return { packs: count, quantityBase: count * factor, costPerPack: cost, estimatedCost: count * cost };
}
