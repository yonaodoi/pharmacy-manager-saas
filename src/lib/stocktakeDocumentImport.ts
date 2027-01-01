import * as XLSX from 'xlsx';
import { loadPdfjs } from '@/lib/pdfjs';
import { stocktakeWorkbookHeaderField } from '@/lib/stocktakeWorkbook';

const MAX_STOCKTAKE_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_STOCKTAKE_PDF_PAGES = 100;

const PDF_HEADER_LABELS: Record<string, string> = {
  row_type: 'Row type',
  product_id: 'Product ID',
  stocktake_item_id: 'Stocktake item ID',
  revision: 'Item revision',
  batch_id: 'Batch ID',
  expected_quantity: 'Expected quantity',
  name: 'Product name',
  brand_name: 'Brand name',
  generic_name: 'Generic name',
  active_ingredient: 'Active ingredient',
  strength: 'Strength',
  dosage_form: 'Dosage form',
  category: 'Category',
  item_type: 'Item type',
  barcode: 'Barcode',
  product_code: 'Product code',
  nda_number: 'NDA number',
  supplier: 'Supplier',
  location: 'Location',
  status: 'Product status',
  base_unit: 'Smallest stock unit',
  sell_unit: 'Selling unit',
  sell_to_base: 'Stock units in 1 selling unit',
  purchase_unit: 'Purchase unit',
  purchase_to_base: 'Stock units in 1 purchase unit',
  sell_price: 'Selling price',
  wholesale_price: 'Wholesale price',
  pack_price: 'Purchase pack price',
  purchase_price: 'Purchase price',
  min_stock: 'Minimum stock',
  max_stock: 'Maximum stock',
  reorder_unit: 'Reorder unit',
  reorder_to_base: 'Stock units in 1 reorder pack',
  track_batch: 'Track batch',
  track_expiry: 'Track expiry',
  track_manufacture_date: 'Track manufactured date',
  prescription: 'Prescription',
  controlled: 'Controlled',
  restrict_small_unit_sales: 'Restrict sales to larger units',
  restrict_to_small_unit_sales: 'Restrict sales to smaller units',
  batch_no: 'Batch / lot number',
  manufacture_date: 'Manufactured date',
  expiry_date: 'Expiry date',
  system_stock: 'System stock',
  counted_quantity: 'Counted quantity',
};

type PositionedItem = { x: number; y: number; width: number; text: string };
type PositionedLine = { page: number; y: number; items: PositionedItem[] };
type PositionedHeader = { x: number; field: string };

function worksheetName(value: string) {
  return value.replace(/[\\/?*:[\]]/g, ' ').trim().slice(0, 31) || 'Imported table';
}

function workbookFromTables(tables: unknown[][][], prefix: string) {
  const workbook = XLSX.utils.book_new();
  tables.forEach((rows, index) => {
    if (rows.length) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), worksheetName(`${prefix} ${index + 1}`));
  });
  return workbook;
}

function headerColumns(items: PositionedItem[]): PositionedHeader[] {
  const sorted = items.slice().sort((left, right) => left.x - right.x);
  const columns: PositionedHeader[] = [];
  for (let start = 0; start < sorted.length;) {
    let bestEnd = -1;
    let bestField = '';
    for (let end = Math.min(sorted.length - 1, start + 3); end >= start; end -= 1) {
      const field = stocktakeWorkbookHeaderField(sorted.slice(start, end + 1).map((item) => item.text).join(' '));
      if (field) {
        bestEnd = end;
        bestField = field;
        break;
      }
    }
    if (bestEnd >= start) {
      columns.push({
        x: (sorted[start].x + sorted[bestEnd].x + sorted[bestEnd].width) / 2,
        field: bestField,
      });
      start = bestEnd + 1;
    } else {
      const text = sorted[start].text.trim().toLowerCase().replace(/[.:]/g, '');
      if (['no', 'number', 'sr no', 's no', '#'].includes(text)) {
        columns.push({ x: sorted[start].x + sorted[start].width / 2, field: 'row_number' });
      }
      start += 1;
    }
  }
  return columns;
}

function isStocktakeHeader(columns: PositionedHeader[]) {
  const fields = columns.map((column) => column.field);
  const hasIdentity = fields.some((field) => ['name', 'product_id', 'product_code', 'barcode'].includes(field));
  const hasCountedQuantity = fields.includes('counted_quantity');
  return hasIdentity && hasCountedQuantity;
}

function positionedPdfWorkbook(lines: PositionedLine[]) {
  let activeColumns: PositionedHeader[] = [];
  let outputHeaders: string[] = [];
  const outputRows: unknown[][] = [];
  let hasTable = false;
  for (const line of lines) {
    const detectedColumns = headerColumns(line.items);
    if (isStocktakeHeader(detectedColumns)) {
      const duplicateField = detectedColumns.some((column, index) =>
        detectedColumns.findIndex((other) => other.field === column.field) !== index);
      if (duplicateField) throw new Error(`PDF page ${line.page}: the stocktake table contains duplicate column headings.`);
      activeColumns = detectedColumns;
      outputHeaders = activeColumns.filter((column) => column.field !== 'row_number')
        .map((column) => PDF_HEADER_LABELS[column.field] || column.field);
      hasTable = true;
      if (!outputRows.length) outputRows.push(outputHeaders);
      continue;
    }
    if (!activeColumns.length) continue;
    const lineText = line.items.map((item) => item.text).join(' ').toLowerCase();
    if (/\b(?:grand total|subtotal|total due|payment summary|terms|signatures?)\b/.test(lineText)) continue;
    const values: Record<string, string> = {};
    for (const item of line.items) {
      const nearest = activeColumns.reduce((best, current) =>
        Math.abs(current.x - item.x) < Math.abs(best.x - item.x) ? current : best, activeColumns[0]);
      if (!nearest || nearest.field === 'row_number') continue;
      values[nearest.field] = [values[nearest.field], item.text.trim()].filter(Boolean).join(' ');
    }
    if (!Object.values(values).some(Boolean)) continue;
    outputRows.push(activeColumns.filter((column) => column.field !== 'row_number')
      .map((column) => values[column.field] ?? null));
  }
  if (!hasTable) {
    throw new Error('This PDF does not contain a clear Counted quantity or Physical count column. A receipt Quantity is not a stocktake count; import supplier receipts through Bulk Purchases.');
  }
  return workbookFromTables([outputRows], 'PDF stocktake');
}

async function readWordDocument(file: File, buffer: ArrayBuffer) {
  const mammoth = (await import('mammoth')).default;
  const [htmlResult, textResult] = await Promise.all([
    mammoth.convertToHtml({ arrayBuffer: buffer }),
    mammoth.extractRawText({ arrayBuffer: buffer }),
  ]);
  const document = new DOMParser().parseFromString(htmlResult.value, 'text/html');
  const tables: string[][][] = Array.from(document.querySelectorAll('table')).map((table: HTMLTableElement) =>
    Array.from(table.querySelectorAll('tr'))
      .map((row: HTMLTableRowElement) => Array.from(row.querySelectorAll('th,td')).map((cell: Element) => cell.textContent?.trim() || ''))
      .filter((row) => row.some(Boolean)));
  if (tables.some((table) => table.length > 1)) return workbookFromTables(tables, 'Word table');
  const rawText = String(textResult.value || '');
  const delimitedRows: string[][] = rawText.split(/\r?\n/).map((line: string) => line.trim()).filter(Boolean)
    .map((line: string) => line.split(/\t| {2,}|\|/).map((cell: string) => cell.trim()));
  if (delimitedRows.length > 1) return workbookFromTables([delimitedRows], 'Word text');
  throw new Error('No readable table was found in this Word file. Add the stocktake data as a table with a Counted quantity column, or save it as Excel.');
}

async function readPdfDocument(buffer: ArrayBuffer) {
  const { getDocument } = await loadPdfjs();
  const pdf = await getDocument({ data: buffer }).promise;
  if (pdf.numPages > MAX_STOCKTAKE_PDF_PAGES) {
    throw new Error(`PDF stocktake imports are limited to ${MAX_STOCKTAKE_PDF_PAGES} pages.`);
  }
  const lines: PositionedLine[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const items = content.items
      .filter((item: any) => typeof item.str === 'string' && item.str.trim() && Array.isArray(item.transform))
      .map((item: any) => ({
        x: Number(item.transform[4]),
        y: Number(item.transform[5]),
        width: Number(item.width) || String(item.str).length * 4,
        text: item.str,
      }))
      .sort((left: PositionedItem, right: PositionedItem) => right.y - left.y || left.x - right.x);
    const pageLines: PositionedLine[] = [];
    for (const item of items) {
      let line = pageLines.find((candidate) => Math.abs(candidate.y - item.y) <= 2.5);
      if (!line) {
        line = { page: pageNumber, y: item.y, items: [] };
        pageLines.push(line);
      }
      line.items.push(item);
    }
    for (const line of pageLines) {
      line.items.sort((left, right) => left.x - right.x);
      lines.push(line);
    }
  }
  return positionedPdfWorkbook(lines);
}

export async function readStocktakeDocument(file: File, existingBuffer?: ArrayBuffer) {
  if (file.size > MAX_STOCKTAKE_DOCUMENT_BYTES) throw new Error('Stocktake files must be 20 MB or smaller.');
  const extension = file.name.toLowerCase().split('.').pop() || '';
  const buffer = existingBuffer || await file.arrayBuffer();
  if (['xlsx', 'xls', 'xlsm', 'xlsb'].includes(extension)) {
    return XLSX.read(buffer, { type: 'array', cellDates: false });
  }
  if (extension === 'csv' || extension === 'txt') {
    return XLSX.read(new TextDecoder().decode(buffer), { type: 'string', cellDates: false });
  }
  if (extension === 'docx') return readWordDocument(file, buffer);
  if (extension === 'doc') throw new Error('Save this legacy Word document as .docx, then upload it again.');
  if (extension === 'pdf') return readPdfDocument(buffer);
  throw new Error('Choose an Excel or CSV/TXT file, a .docx Word file, or a PDF with a stocktake table.');
}
