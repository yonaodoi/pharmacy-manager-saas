export const DEFAULT_PRINT_ITEMS_PER_PAGE = 15;
export const MAX_PRINT_ITEMS_PER_PAGE = 50;

export function isValidPrintItemsPerPage(value: unknown): boolean {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= MAX_PRINT_ITEMS_PER_PAGE;
}

export function normalizePrintItemsPerPage(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_PRINT_ITEMS_PER_PAGE;
  return Math.max(1, Math.min(MAX_PRINT_ITEMS_PER_PAGE, Math.floor(parsed)));
}

export function splitPrintItems<T>(items: readonly T[], pageSize = DEFAULT_PRINT_ITEMS_PER_PAGE): T[][] {
  const size = normalizePrintItemsPerPage(pageSize);
  if (items.length === 0) return [[]];
  const pages: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    pages.push(items.slice(start, start + size));
  }
  return pages;
}
