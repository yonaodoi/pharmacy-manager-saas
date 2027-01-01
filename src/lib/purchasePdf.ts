import type { BulkPurchaseItemRow } from '@/lib/bulkImport';

export interface PurchasePdfLine {
  items: Array<{ x: number; text: string }>;
}

export interface PurchaseOcrLine {
  words: Array<{ text: string; confidence: number; bbox: { x0: number; x1: number; y0: number; y1: number } }>;
}

const HEADER_FIELDS: Record<string, keyof BulkPurchaseItemRow> = {
  'product code': 'product_code',
  'product code (optional)': 'product_code',
  'item and pack size': 'name',
  'item and package size': 'name',
  'product name': 'name',
  product: 'name',
  item: 'name',
  'item name': 'name',
  description: 'name',
  'product description': 'name',
  'item description': 'name',
  drug: 'name',
  medicine: 'name',
  name: 'name',
  'batch / lot no.': 'batch_no',
  'batch/lot no.': 'batch_no',
  'batch number': 'batch_no',
  'batch no': 'batch_no',
  'batch no.': 'batch_no',
  'lot no': 'batch_no',
  'lot number': 'batch_no',
  'lot / batch': 'batch_no',
  'lot/batch': 'batch_no',
  batch: 'batch_no',
  'manufacture date': 'manufacture_date',
  'manufactured date': 'manufacture_date',
  'manufactured (yyyy-mm-dd)': 'manufacture_date',
  'expiry date': 'expiry_date',
  'exp date': 'expiry_date',
  'exp. date': 'expiry_date',
  'expiry (yyyy-mm-dd)': 'expiry_date',
  expiry: 'expiry_date',
  'received in': 'unit',
  unit: 'unit',
  quantity: 'quantity',
  qty: 'quantity',
  'qty.': 'quantity',
  'cost per unit': 'unit_cost',
  'cost/unit': 'unit_cost',
  'unit price': 'unit_cost',
  'unit price ugx': 'unit_cost',
  'price ugx': 'unit_cost',
  'price per unit': 'unit_cost',
  price: 'unit_cost',
  rate: 'unit_cost',
  'unit cost': 'unit_cost',
  cost: 'unit_cost',
  'selling price': 'sell_price',
  'sell price': 'sell_price',
  'minimum stock': 'min_stock',
  'min stock': 'min_stock',
};

type PurchasePdfField = keyof BulkPurchaseItemRow | 'amount' | 'row_number';

const PDF_EXTRA_HEADER_FIELDS: Record<string, PurchasePdfField> = {
  amount: 'amount',
  'amount ugx': 'amount',
  'line total': 'amount',
  'total amount': 'amount',
  'no': 'row_number',
  'no.': 'row_number',
  number: 'row_number',
  's no': 'row_number',
  'sr no': 'row_number',
};

function headerField(text: string): PurchasePdfField | undefined {
  const key = text.trim().toLowerCase().replace(/\s+/g, ' ');
  const normalized = key.replace(/[().:]/g, '').replace(/\s+/g, ' ').trim();
  return HEADER_FIELDS[key] || PDF_EXTRA_HEADER_FIELDS[key]
    || HEADER_FIELDS[normalized] || PDF_EXTRA_HEADER_FIELDS[normalized];
}

export function parsePurchasePdfRows(layout: PurchasePdfLine[]): BulkPurchaseItemRow[] {
  const fields = new Set<PurchasePdfField>(['name', 'product_code', 'batch_no', 'manufacture_date', 'expiry_date', 'unit', 'quantity', 'unit_cost', 'sell_price', 'min_stock', 'amount', 'row_number']);
  let headerIndex = -1;
  let columns: Array<{ x: number; field: PurchasePdfField }> = [];
  for (let i = 0; i < layout.length; i++) {
    const recognized = layout[i].items.flatMap((item) => {
      const field = headerField(item.text);
      return field && fields.has(field) ? [{ x: item.x, field }] : [];
    });
    const hasName = recognized.some((column) => column.field === 'name' || column.field === 'product_code');
    const hasQuantity = recognized.some((column) => column.field === 'quantity');
    const hasCost = recognized.some((column) => column.field === 'unit_cost');
    if (hasName && hasQuantity && hasCost) {
      headerIndex = i;
      columns = recognized.sort((a, b) => a.x - b.x);
      break;
    }
  }
  if (headerIndex < 0) return [];

  const number = (value?: string) => {
    if (!value) return undefined;
    const cleaned = value.replace(/[,\s]/g, '').replace(/[^\d.-]/g, '');
    const parsedNumber = cleaned ? Number(cleaned) : Number.NaN;
    return Number.isFinite(parsedNumber) ? parsedNumber : Number.NaN;
  };
  const parsed: Array<Record<string, string>> = [];
  for (const line of layout.slice(headerIndex + 1)) {
    const lineText = line.items.map((item) => item.text).join(' ').toLowerCase();
    if (/\b(?:payment summary|subtotal|grand total|total payable|amount paid|balance due|terms|signatures?)\b/.test(lineText)) break;
    const values: Record<string, string> = {};
    for (const item of line.items) {
      const column = columns.reduce<{ x: number; field: PurchasePdfField } | null>((nearest, candidate) =>
        !nearest || Math.abs(candidate.x - item.x) < Math.abs(nearest.x - item.x) ? candidate : nearest, null);
      if (!column || column.field === 'amount' || column.field === 'row_number' || !item.text.trim()) continue;
      values[column.field] = [values[column.field], item.text.trim()].filter(Boolean).join(' ');
    }
    const text = Object.values(values).join(' ').toLowerCase();
    if (/\b(grand total|subtotal|total due|amount due|tax total|vat total)\b/.test(text)) break;
    if (!Object.values(values).some(Boolean)) continue;
    const rawName = values.name?.trim() || '';
    const quantity = number(values.quantity);
    const unitCost = number(values.unit_cost);
    if (quantity === undefined && unitCost === undefined) {
      if (rawName && parsed.length) parsed[parsed.length - 1].name = `${parsed[parsed.length - 1].name} ${rawName}`.trim();
      continue;
    }
    const name = rawName.replace(/^\s*#?\d{1,3}\s+/, '');
    if (!name) continue;
    parsed.push({ ...values, name });
  }
  return parsed.map((row) => {
    const quantityText = row.quantity?.replace(/,/g, '').trim() || '';
    const quantityMatch = /^(\d+(?:\.\d+)?)\s*(.*)$/.exec(quantityText);
    return {
      name: row.name?.trim() || '',
      product_code: row.product_code?.trim(),
      batch_no: row.batch_no?.trim(),
      manufacture_date: row.manufacture_date?.trim(),
      expiry_date: row.expiry_date?.trim() ? parseInvoiceExpiry(row.expiry_date) || row.expiry_date.trim() : undefined,
      unit: row.unit?.trim() || quantityMatch?.[2]?.trim() || undefined,
      quantity: number(row.quantity),
      unit_cost: number(row.unit_cost),
      sell_price: number(row.sell_price),
      min_stock: number(row.min_stock),
    };
  });
}

const HEADER_PATTERNS: Array<{ field: 'name' | 'quantity' | 'batch_no' | 'expiry_date' | 'unit_cost' | 'amount'; pattern: RegExp }> = [
  { field: 'name', pattern: /\b(?:item\s+description|product\s+description|description|product|item)\b/ },
  { field: 'quantity', pattern: /\b(?:quantity|qty\.?)\b/ },
  { field: 'batch_no', pattern: /\b(?:batch(?:\s*(?:no|number))?|lot(?:\s*(?:no|number))?)\b/ },
  { field: 'expiry_date', pattern: /\b(?:expiry|exp\.?|exp\.?\s*date)\b/ },
  { field: 'unit_cost', pattern: /\b(?:rate|unit\s+price|unit\s+cost|cost|price)\b/ },
  { field: 'amount', pattern: /\b(?:amount|total)\b/ },
];

function findHeaderAnchor(text: string, words: PurchaseOcrLine['words'], pattern: RegExp): number | null {
  let offset = 0;
  const spans = words.map((word) => {
    const start = offset;
    offset += word.text.length + 1;
    return { start, end: offset - 1, x: (word.bbox.x0 + word.bbox.x1) / 2 };
  });
  const match = pattern.exec(text);
  if (!match) return null;
  const span = spans.find((part) => part.start <= match.index && part.end > match.index);
  return span?.x ?? null;
}

function parseInvoiceExpiry(value: string): string | undefined {
  const raw = value.trim().replace(/[.,]/g, '').replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');
  const named = /^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s/-]*(\d{2}|\d{4})$/i.exec(raw);
  const numeric = /^(\d{1,2})[/-](\d{2}|\d{4})$/.exec(raw);
  const reverseNamed = /^(\d{2}|\d{4})[\s/-]*(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i.exec(raw);
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  let month: number;
  let yearText: string;
  if (named) {
    month = months.indexOf(named[1].slice(0, 3).toLowerCase()) + 1;
    yearText = named[2];
  } else if (numeric && Number(numeric[1]) <= 12) {
    month = Number(numeric[1]);
    yearText = numeric[2];
  } else if (reverseNamed) {
    yearText = reverseNamed[1];
    month = months.indexOf(reverseNamed[2].slice(0, 3).toLowerCase()) + 1;
  } else {
    return undefined;
  }
  let year = Number(yearText);
  if (yearText.length === 2) year += year >= 70 ? 1900 : 2000;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

function parseCellNumber(value: string): { number?: number; suffix?: string } {
  const cleaned = value.replace(/,/g, '');
  const match = /[-+]?\d+(?:\.\d+)?/.exec(cleaned);
  if (!match) return {};
  const number = Number(match[0]);
  const suffix = cleaned.slice(match.index + match[0].length).replace(/^[^a-z]+/i, '').replace(/[)\].,:;]+$/g, '').trim();
  return Number.isFinite(number) ? { number, suffix: suffix || undefined } : {};
}

export function parsePurchaseOcrTable(layout: PurchaseOcrLine[]): BulkPurchaseItemRow[] {
  for (const line of layout) {
    const words = line.words.filter((word) => word.text.trim()).slice().sort((a, b) => a.bbox.x0 - b.bbox.x0);
    if (!words.length) continue;
    const text = words.map((word) => word.text.trim()).join(' ').toLowerCase();
    const anchors = new Map<string, number>();
    for (const header of HEADER_PATTERNS) {
      const anchor = findHeaderAnchor(text, words, header.pattern);
      if (anchor !== null && !anchors.has(header.field)) anchors.set(header.field, anchor);
    }
    if (!anchors.has('name') || !anchors.has('quantity') || !anchors.has('unit_cost')) continue;
    const ordered = [...anchors.entries()].sort((a, b) => a[1] - b[1]);
    const boundaries = ordered.slice(1).map((current, index) => {
      const previous = ordered[index];
      return previous[0] === 'name' && current[0] === 'quantity'
        ? previous[1] + (current[1] - previous[1]) * 0.8
        : (previous[1] + current[1]) / 2;
    });
    const rows: BulkPurchaseItemRow[] = [];
    for (const rowLine of layout.slice(layout.indexOf(line) + 1)) {
      const rowWords = rowLine.words.filter((word) => word.text.trim()).slice().sort((a, b) => a.bbox.x0 - b.bbox.x0);
      const cells = new Map<string, string[]>();
      for (const word of rowWords) {
        const x = (word.bbox.x0 + word.bbox.x1) / 2;
        const columnIndex = ordered.findIndex((entry, index) => index === ordered.length - 1 || x < boundaries[index]);
        const field = ordered[columnIndex]?.[0];
        if (!field || field === 'amount') continue;
        const values = cells.get(field) || [];
        values.push(word.text.trim());
        cells.set(field, values);
      }
      const name = (cells.get('name') || []).join(' ').replace(/^\s*#?\d{1,3}\s+/, '').trim();
      const combined = [...cells.values()].flat().join(' ').toLowerCase();
      if (!name || /^\d+(?:\.\d+)?$/.test(name) || /\b(?:grand\s+total|subtotal|total\s+due|amount\s+due|tax\s+total)\b/.test(combined)) continue;
      const quantityCell = (cells.get('quantity') || []).join(' ');
      const parsedQuantity = parseCellNumber(quantityCell);
      const unitCost = parseCellNumber((cells.get('unit_cost') || []).join(' ')).number;
      if (parsedQuantity.number === undefined && unitCost === undefined) continue;
      const expiryText = (cells.get('expiry_date') || []).join(' ');
      const batchFromQuantity = /\/([a-z0-9-]{4,})\b/i.exec(quantityCell)?.[1];
      const batch = (cells.get('batch_no') || []).join(' ').trim().replace(/^[^\w-]+|[^\w-]+$/g, '') || batchFromQuantity;
      rows.push({
        name,
        batch_no: batch,
        expiry_date: expiryText ? parseInvoiceExpiry(expiryText) : undefined,
        unit: parsedQuantity.suffix?.split('/')[0]?.trim(),
        quantity: parsedQuantity.number,
        unit_cost: unitCost,
      });
    }
    if (rows.length) return rows;
  }
  return [];
}
