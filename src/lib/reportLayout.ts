export function reportLandscape(columnCount: number, sectionColumnCounts: number[], templateLandscape: boolean | null, requested?: boolean) {
  if (requested !== undefined) return requested;
  if (templateLandscape !== null) return templateLandscape;
  return columnCount > 6 || sectionColumnCounts.some((count) => count > 6);
}

export function uploadedTemplateLandscape(pageRatio: number | null | undefined) {
  return (pageRatio || 1.414) < 1;
}

export function centeredPrintPageCss() {
  return 'body{margin:0}.pm-page{width:100%;margin:0 auto}';
}

export function centeredReceiptPageCss(width: 58 | 80 = 80, margin = 3) {
  const paperWidth = width === 58 ? 58 : 80;
  const pageMargin = Number.isFinite(margin) ? Math.min(8, Math.max(0, margin)) : 3;
  const contentWidth = Math.max(42, paperWidth - pageMargin * 2);
  return `@page{size:${paperWidth}mm auto;margin:${pageMargin}mm}body{box-sizing:border-box;width:${contentWidth}mm;margin:0 auto;padding:0}`;
}

export function reportTableDensity(columnCount: number): 'regular' | 'compact' | 'tight' {
  if (columnCount >= 15) return 'tight';
  if (columnCount > 7) return 'compact';
  return 'regular';
}

export function reportSummaryRowSizes(itemCount: number, maxColumns = 3) {
  if (itemCount <= 0) return [];
  const rowCount = Math.ceil(itemCount / Math.max(1, maxColumns));
  const baseSize = Math.floor(itemCount / rowCount);
  const extra = itemCount % rowCount;
  return Array.from({ length: rowCount }, (_, index) => baseSize + (index < extra ? 1 : 0));
}

export function reportTableFitCss() {
  return 'table.data{width:100%;max-width:100%;table-layout:fixed}table.data th,table.data td{min-width:0;white-space:normal;word-break:normal;overflow-wrap:break-word;hyphens:none}table.data .n{white-space:normal;word-break:normal;overflow-wrap:break-word;font-variant-numeric:tabular-nums;text-align:right}@media print{html,body{width:100%;max-width:100%;overflow-x:hidden}.pm-page{width:100%;max-width:100%}table.data{width:100%;max-width:100%;table-layout:fixed}}';
}

export function reportColumnWidths(columns: { label: string; numeric: boolean }[], contentLengths: number[]) {
  if (!columns.length) return [];
  const weights = columns.map((column, index) => {
    const labelLength = column.label.length;
    const contentLength = contentLengths[index] || 0;
    return column.numeric
      ? Math.max(2.7, Math.min(3.2, Math.max(labelLength / 6, contentLength / 4)))
      : Math.max(2.5, Math.min(3.2, Math.max(labelLength / 10, contentLength / 6)));
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const widths = weights.map((weight) => Math.round((weight / total) * 10000) / 100);
  widths[widths.length - 1] = Math.round((widths[widths.length - 1] + 100 - widths.reduce((sum, width) => sum + width, 0)) * 100) / 100;
  return widths;
}
