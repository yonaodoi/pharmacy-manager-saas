function normalizedUnit(value: string | null | undefined): string {
  return String(value || '').trim().toLocaleLowerCase();
}

export function stockUnitsPerChosenUnit(stockUnit: string | null | undefined, chosenUnit: string | null | undefined, count: unknown): number | null {
  if (!stockUnit || !chosenUnit) return null;
  if (normalizedUnit(stockUnit) === normalizedUnit(chosenUnit)) return 1;
  const value = Number(count);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function pluralize(unit: string, count: number): string {
  if (count === 1 || /s$/i.test(unit)) return unit;
  if (/(s|x|z|ch|sh)$/i.test(unit)) return `${unit}es`;
  if (/[^aeiou]y$/i.test(unit)) return `${unit.slice(0, -1)}ies`;
  if (/e$/i.test(unit)) return `${unit}s`;
  return `${unit}s`;
}

export function unitConversionExample(stockUnit: string | null | undefined, chosenUnit: string | null | undefined, count: unknown): string | null {
  const stock = String(stockUnit || '').trim();
  const chosen = String(chosenUnit || '').trim();
  const factor = stockUnitsPerChosenUnit(stock, chosen, count);
  if (!stock || !chosen || factor === null) return null;
  const formattedCount = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(factor);
  return `1 ${chosen} = ${formattedCount} ${pluralize(stock, factor)}`;
}
