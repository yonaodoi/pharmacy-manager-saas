import { loadPdfjs } from '@/lib/pdfjs';
import { parsePurchasePdfRows } from '@/lib/purchasePdf';
import type { PurchaseOcrProgress } from '@/lib/purchaseOcr';

export const MAX_BULK_IMPORT_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_BULK_IMPORT_ROWS = 10_000;
const MAX_BULK_IMPORT_PDF_PAGES = 100;

function assertImportRowLimit(rowCount: number) {
  if (rowCount > MAX_BULK_IMPORT_ROWS) {
    throw new Error(`This file contains more than ${MAX_BULK_IMPORT_ROWS.toLocaleString()} rows. Split it into smaller files and import each one separately.`);
  }
}

function throwIfImportAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return;
  const error = new Error('Import cancelled.');
  error.name = 'AbortError';
  throw error;
}

export interface BulkProductRow {
  name: string;
  generic_name?: string;
  brand_name?: string;
  active_ingredient?: string;
  strength?: string;
  dosage_form?: string;
  base_unit?: string;
  sell_unit?: string;
  purchase_unit?: string;
  purchase_to_base?: number;
  sell_to_base?: number;
  purchase_price?: number;
  sell_price?: number;
  wholesale_price?: number;
  pack_price?: number;
  min_stock?: number;
  reorder_qty?: number;
  max_stock?: number;
  reorder_unit?: string;
  reorder_to_base?: number;
  barcode?: string;
  product_code?: string;
  nda_number?: string;
  category?: string;
  supplier?: string;
  prescription?: boolean | null;
  controlled?: boolean | null;
  is_otc?: boolean | null;
  status?: string;
  location?: string;
  item_type?: string;
  track_batch?: boolean | null;
  track_expiry?: boolean | null;
  track_manufacture_date?: boolean | null;
  restrict_small_unit_sales?: boolean | null;
  restrict_to_small_unit_sales?: boolean | null;
  efris_item_code?: string;
  efris_goods_category_id?: string;
  efris_goods_category_name?: string;
  efris_tax_category_code?: string;
  efris_unit_of_measure?: string;
  efris_tax_rate?: number;
  efris_tax_rate_name?: string;
  efris_deemed_flag?: string;
  efris_excise_flag?: string;
  efris_vat_applicable_flag?: string;
}

export interface BulkSupplierRow {
  name: string;
  contact_person?: string;
  phone?: string;
  email?: string;
  address?: string;
  credit_days?: number;
  opening_balance?: number;
  notes?: string;
}

export interface BulkPurchaseItemRow {
  source_row_number?: number;
  product_code?: string;
  barcode?: string;
  name: string;
  strength?: string;
  supplier?: string;
  batch_no?: string;
  manufacture_date?: string;
  expiry_date?: string;
  unit?: string;
  unit_kind?: string;
  quantity?: number;
  unit_cost?: number;
  sell_price?: number;
  min_stock?: number;
  new_product?: BulkPurchaseNewProductRow;
  new_product_key?: string;
  new_product_sheet_row?: number;
  new_product_link_error?: string;
}

export interface BulkPurchaseNewProductRow {
  source_row_number?: number;
  product_code?: string;
  barcode?: string;
  name: string;
  strength?: string;
  generic_name?: string;
  brand_name?: string;
  active_ingredient?: string;
  dosage_form?: string;
  item_type?: string;
  category?: string;
  nda_number?: string;
  location?: string;
  status?: string;
  base_unit?: string;
  sell_unit?: string;
  sell_to_base?: number;
  purchase_unit?: string;
  purchase_to_base?: number;
  sell_price?: number;
  wholesale_price?: number;
  pack_price?: number;
  min_stock?: number;
  max_stock?: number;
  reorder_unit?: string;
  reorder_to_base?: number;
  track_batch?: boolean;
  track_expiry?: boolean;
  track_manufacture_date?: boolean;
  prescription?: boolean;
  controlled?: boolean;
  restrict_small_unit_sales?: boolean;
  restrict_to_small_unit_sales?: boolean;
  efris_item_code?: string;
  efris_goods_category_id?: string;
  efris_goods_category_name?: string;
  efris_tax_category_code?: string;
  efris_unit_of_measure?: string;
  efris_tax_rate?: number;
  efris_tax_rate_name?: string;
  efris_deemed_flag?: string;
  efris_excise_flag?: string;
  efris_vat_applicable_flag?: string;
}

interface RowSpec {
  aliases: Record<string, string>;
  numberFields: string[];
  booleanFields: string[];
  dateFields?: string[];
  strictNumbers?: boolean;
  strictBooleans?: boolean;
  preserveRowsWithoutRequiredField?: boolean;
  requiredField: string;
}

const PRODUCT_SPEC: RowSpec = {
  requiredField: 'name',
  preserveRowsWithoutRequiredField: true,
  strictNumbers: true,
  strictBooleans: true,
  aliases: {
    name: 'name',
    product: 'name',
    'product name': 'name',
    'product / brand name': 'name',
    'product/brand name': 'name',
    'product name / brand': 'name',
    'product name and brand': 'name',
    'item and pack size': 'name',
    'item and package size': 'name',
    'product_name': 'name',
    'item name': 'name',
    description: 'name',
    medicine: 'name',
    drug: 'name',
    generic: 'generic_name',
    'generic name': 'generic_name',
    'generic_name': 'generic_name',
    'active ingredient': 'active_ingredient',
    'active_ingredient': 'active_ingredient',
    brand: 'brand_name',
    'brand name': 'brand_name',
    'brand_name': 'brand_name',
    strength: 'strength',
    'strength / size': 'strength',
    'strength/size': 'strength',
    form: 'dosage_form',
    'dosage form': 'dosage_form',
    'dosage_form': 'dosage_form',
    'base unit': 'base_unit',
    'base_unit': 'base_unit',
    'smallest stock unit': 'base_unit',
    'sell unit': 'sell_unit',
    'sell_unit': 'sell_unit',
    'unit sold to customer': 'sell_unit',
    'purchase unit': 'purchase_unit',
    'purchase pack unit': 'purchase_unit',
    'purchase_unit': 'purchase_unit',
    'base per purchase': 'purchase_to_base',
    'base per sell': 'sell_to_base',
    'base units per purchase unit': 'purchase_to_base',
    'base units per sell unit': 'sell_to_base',
    'stock units in one purchase unit': 'purchase_to_base',
    'stock units in one selling unit': 'sell_to_base',
    'prescription (y/n)': 'prescription',
    'controlled (y/n)': 'controlled',
    'otc (y/n)': 'is_otc',
    'nda registration no.': 'nda_number',
    'nda reg. no.': 'nda_number',
    'nda / unbs number': 'nda_number',
    'shelf': 'location',
    'shelf / location': 'location',
    'purchase to base': 'purchase_to_base',
    'purchase_to_base': 'purchase_to_base',
    'sell to base': 'sell_to_base',
    'sell_to_base': 'sell_to_base',
    'purchase price': 'purchase_price',
    'purchase_price': 'purchase_price',
    'last cost per base unit': 'purchase_price',
    'sell price': 'sell_price',
    'sell_price': 'sell_price',
    'selling price per selling unit': 'sell_price',
    'wholesale price': 'wholesale_price',
    'wholesale_price': 'wholesale_price',
    'wholesale selling price per selling unit': 'wholesale_price',
    'price per whole purchase pack': 'pack_price',
    'pack price': 'pack_price',
    'pack_price': 'pack_price',
    'min stock': 'min_stock',
    'min_stock': 'min_stock',
    'minimum stock (base units)': 'min_stock',
    'max stock': 'max_stock',
    'max_stock': 'max_stock',
    'maximum stock (base units)': 'max_stock',
    reorder: 'reorder_qty',
    'reorder qty': 'reorder_qty',
    'reorder_qty': 'reorder_qty',
    'reorder quantity': 'reorder_qty',
    'reorder pack source': 'reorder_unit',
    'reorder unit': 'reorder_unit',
    barcode: 'barcode',
    'product code': 'product_code',
    'product_code': 'product_code',
    'product code / sku': 'product_code',
    'nda number': 'nda_number',
    'nda_number': 'nda_number',
    category: 'category',
    supplier: 'supplier',
    'usual supplier': 'supplier',
    prescription: 'prescription',
    rx: 'prescription',
    controlled: 'controlled',
    otc: 'is_otc',
    'over the counter': 'is_otc',
    status: 'status',
    location: 'location',
    'item type': 'item_type',
    'item_type': 'item_type',
    type: 'item_type',
    kind: 'item_type',
    'track batch / lot number': 'track_batch',
    'track batch': 'track_batch',
    'track_batch': 'track_batch',
    'track expiry': 'track_expiry',
    'track_expiry': 'track_expiry',
    'track expiry date': 'track_expiry',
    'track manufacturing date': 'track_manufacture_date',
    'track manufactured date': 'track_manufacture_date',
    'track_manufacture_date': 'track_manufacture_date',
    'prescription only': 'prescription',
    'controlled / scheduled drug': 'controlled',
    'restrict sales to larger units': 'restrict_small_unit_sales',
    'restrict sales to smaller units': 'restrict_to_small_unit_sales',
    'stock units in one reorder unit': 'reorder_to_base',
    'efris item code': 'efris_item_code',
    'efris goods category id': 'efris_goods_category_id',
    'efris goods category name': 'efris_goods_category_name',
    'efris tax category code': 'efris_tax_category_code',
    'efris unit of measure': 'efris_unit_of_measure',
    'efris tax rate': 'efris_tax_rate',
    'efris tax rate name': 'efris_tax_rate_name',
    'efris deemed flag': 'efris_deemed_flag',
    'efris excise flag': 'efris_excise_flag',
    'efris vat applicable flag': 'efris_vat_applicable_flag',
  },
  numberFields: [
    'purchase_to_base', 'sell_to_base', 'purchase_price', 'sell_price', 'wholesale_price', 'pack_price',
    'min_stock', 'max_stock', 'reorder_qty', 'reorder_to_base', 'efris_tax_rate',
  ],
  booleanFields: [
    'prescription', 'controlled', 'is_otc', 'track_batch', 'track_expiry', 'track_manufacture_date',
    'restrict_small_unit_sales', 'restrict_to_small_unit_sales',
  ],
};

const SUPPLIER_SPEC: RowSpec = {
  requiredField: 'name',
  preserveRowsWithoutRequiredField: true,
  aliases: {
    name: 'name',
    supplier: 'name',
    'supplier name': 'name',
    'supplier_name': 'name',
    vendor: 'name',
    company: 'name',
    'business name': 'name',
    contact: 'contact_person',
    'contact person': 'contact_person',
    'contact_person': 'contact_person',
    phone: 'phone',
    tel: 'phone',
    mobile: 'phone',
    email: 'email',
    address: 'address',
    location: 'address',
    'credit days': 'credit_days',
    'credit_days': 'credit_days',
    days: 'credit_days',
    'opening balance': 'opening_balance',
    'opening_balance': 'opening_balance',
    balance: 'opening_balance',
    'opening balance (you owe)': 'opening_balance',
    notes: 'notes',
    note: 'notes',
    comment: 'notes',
    comments: 'notes',
  },
  numberFields: ['credit_days', 'opening_balance'],
  booleanFields: [],
};

const PURCHASE_ITEM_SPEC: RowSpec = {
  requiredField: 'name',
  aliases: {
    'product code': 'product_code',
    'product code (optional)': 'product_code',
    'product_code': 'product_code',
    barcode: 'barcode',
    'barcode (optional)': 'barcode',
    'product name': 'name',
    'product name and brand': 'name',
    'item and pack size': 'name',
    'item and package size': 'name',
    'product_name': 'name',
    'product': 'name',
    'item': 'name',
    'item name': 'name',
    'description': 'name',
    'product description': 'name',
    'item description': 'name',
    'drug': 'name',
    'medicine': 'name',
    name: 'name',
    strength: 'strength',
    'strength / size': 'strength',
    'strength/size': 'strength',
    'product strength / size': 'strength',
    'product strength/size': 'strength',
    supplier: 'supplier',
    'supplier name': 'supplier',
    vendor: 'supplier',
    seller: 'supplier',
    'batch / lot no.': 'batch_no',
    'batch/lot no.': 'batch_no',
    'batch number': 'batch_no',
    'lot no': 'batch_no',
    'lot number': 'batch_no',
    'lot / batch': 'batch_no',
    'lot/batch': 'batch_no',
    batch: 'batch_no',
    'manufactured (yyyy-mm-dd)': 'manufacture_date',
    'manufacture date': 'manufacture_date',
    'manufactured date': 'manufacture_date',
    'expiry (yyyy-mm-dd)': 'expiry_date',
    'expiry date': 'expiry_date',
    'expiry': 'expiry_date',
    'exp date': 'expiry_date',
    'exp. date': 'expiry_date',
    'received in': 'unit',
    unit: 'unit',
    'received unit type': 'unit_kind',
    'received in unit type': 'unit_kind',
    'unit type': 'unit_kind',
    quantity: 'quantity',
    'quantity received': 'quantity',
    'qty received': 'quantity',
    'qty supplied': 'quantity',
    'quantity supplied': 'quantity',
    qty: 'quantity',
    'qty.': 'quantity',
    'unit price (ugx)': 'unit_cost',
    'cost per unit': 'unit_cost',
    'cost/unit': 'unit_cost',
    'unit price': 'unit_cost',
    'price per unit': 'unit_cost',
    rate: 'unit_cost',
    'unit cost': 'unit_cost',
    cost: 'unit_cost',
    'selling price': 'sell_price',
    'sell price': 'sell_price',
    'minimum stock': 'min_stock',
    'min stock': 'min_stock',
  },
  numberFields: ['quantity', 'unit_cost', 'sell_price', 'min_stock'],
  booleanFields: [],
  dateFields: ['manufacture_date', 'expiry_date'],
  strictNumbers: true,
  preserveRowsWithoutRequiredField: true,
};

const PURCHASE_NEW_PRODUCT_SPEC: RowSpec = {
  requiredField: 'name',
  aliases: {
    'product code': 'product_code',
    'product code / sku': 'product_code',
    'product code/sku': 'product_code',
    'product code (optional)': 'product_code',
    product_code: 'product_code',
    barcode: 'barcode',
    'barcode (optional)': 'barcode',
    'product name': 'name',
    'product name and brand': 'name',
    name: 'name',
    strength: 'strength',
    'strength / size': 'strength',
    'strength/size': 'strength',
    'generic name': 'generic_name',
    generic_name: 'generic_name',
    'brand name': 'brand_name',
    brand_name: 'brand_name',
    'active ingredient': 'active_ingredient',
    active_ingredient: 'active_ingredient',
    'dosage form': 'dosage_form',
    'item type': 'item_type',
    category: 'category',
    'nda / unbs number': 'nda_number',
    'nda/unbs number': 'nda_number',
    'nda number': 'nda_number',
    'shelf / location': 'location',
    'shelf/location': 'location',
    status: 'status',
    'product status': 'status',
    'smallest stock unit': 'base_unit',
    'base unit': 'base_unit',
    'unit sold to customer': 'sell_unit',
    'selling unit': 'sell_unit',
    'stock units in one selling unit': 'sell_to_base',
    'stock units per selling unit': 'sell_to_base',
    'unit bought from supplier': 'purchase_unit',
    'purchase pack unit': 'purchase_unit',
    'purchase unit': 'purchase_unit',
    'stock units in one purchase unit': 'purchase_to_base',
    'stock units per purchase unit': 'purchase_to_base',
    'selling price per selling unit': 'sell_price',
    'selling price': 'sell_price',
    'wholesale selling price': 'wholesale_price',
    'wholesale price': 'wholesale_price',
    'price per purchase pack': 'pack_price',
    'pack price': 'pack_price',
    'minimum stock': 'min_stock',
    'min stock': 'min_stock',
    'maximum stock': 'max_stock',
    'max stock': 'max_stock',
    'reorder unit': 'reorder_unit',
    'stock units in one reorder unit': 'reorder_to_base',
    'stock units per reorder unit': 'reorder_to_base',
    'track batch number': 'track_batch',
    'track batch': 'track_batch',
    'track expiry': 'track_expiry',
    'track manufactured date': 'track_manufacture_date',
    'track manufacture date': 'track_manufacture_date',
    'prescription only': 'prescription',
    'controlled medicine': 'controlled',
    'restrict sales to larger units': 'restrict_small_unit_sales',
    'restrict sales to smaller units': 'restrict_to_small_unit_sales',
    'efris item code': 'efris_item_code',
    'efris goods category id': 'efris_goods_category_id',
    'efris goods category name': 'efris_goods_category_name',
    'efris tax category code': 'efris_tax_category_code',
    'efris unit of measure': 'efris_unit_of_measure',
    'efris tax rate': 'efris_tax_rate',
    'efris tax rate name': 'efris_tax_rate_name',
    'ura deemed flag': 'efris_deemed_flag',
    'ura excise flag': 'efris_excise_flag',
    'ura vat applicable flag': 'efris_vat_applicable_flag',
  },
  numberFields: ['sell_to_base', 'purchase_to_base', 'sell_price', 'wholesale_price', 'pack_price', 'min_stock', 'max_stock', 'reorder_to_base', 'efris_tax_rate'],
  booleanFields: ['track_batch', 'track_expiry', 'track_manufacture_date', 'prescription', 'controlled', 'restrict_small_unit_sales', 'restrict_to_small_unit_sales'],
  strictNumbers: true,
};

const aliasLookup = new WeakMap<RowSpec, Map<string, string>>();

function normalizedHeaderLabel(value: string) {
  return value.trim().toLocaleLowerCase()
    .replace(/[_/\\-]+/g, ' ')
    .replace(/[()[\].,:;#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeKey(key: string, spec: RowSpec): string {
  const label = key.trim().toLocaleLowerCase()
    .replace(/\s*\[dropdown(?:[^\]]*)\]\s*$/i, '')
    .replace(/\s*\[owner only\]\s*$/i, '')
    .replace(/\s*\((required|optional|ugx)\)\s*/gi, ' ')
    .replace(/\s*\*$/, '')
    .trim();
  let aliases = aliasLookup.get(spec);
  if (!aliases) {
    aliases = new Map(Object.entries(spec.aliases).map(([alias, field]) => [normalizedHeaderLabel(alias), field]));
    aliasLookup.set(spec, aliases);
  }
  const canonical = normalizedHeaderLabel(label);
  return aliases.get(canonical) || canonical.replace(/\s+/g, '_');
}

function parseBoolean(val: any): boolean | undefined {
  if (val === true || val === 'true' || val === 'True') return true;
  const s = String(val || '').trim().toUpperCase();
  if (s === 'Y' || s === 'YES' || s === '1' || s === 'TRUE') return true;
  if (s === 'N' || s === 'NO' || s === '0' || s === 'FALSE') return false;
  return undefined;
}

function parseNumber(val: any): number | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  if (typeof val === 'number') return Number.isFinite(val) ? val : undefined;
  const text = String(val).trim();
  if (!text) return undefined;
  const negative = /^\(.*\)$/.test(text);
  const numeric = (negative ? text.slice(1, -1) : text)
    .replace(/\b(?:UGX|USD|EUR|GBP)\b/gi, '')
    .replace(/[\s$€£]/g, '');
  if (!/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(numeric)) return undefined;
  const cleaned = numeric.replace(/,/g, '');
  const parsed = Number(cleaned);
  const n = negative ? -Math.abs(parsed) : parsed;
  return isNaN(n) ? undefined : n;
}

function normalizeRow(raw: Record<string, any>, spec: RowSpec): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(raw)) {
    const nk = normalizeKey(k, spec);
    if (v === null || v === undefined || v === '') continue;
    if (spec.dateFields?.includes(nk)) {
      out[nk] = normalizeExcelDate(v);
    } else if (spec.booleanFields.includes(nk)) {
      const parsed = parseBoolean(v);
      out[nk] = parsed === undefined && spec.strictBooleans ? null : parsed;
    } else if (spec.numberFields.includes(nk)) {
      const parsed = parseNumber(v);
      out[nk] = parsed === undefined && spec.strictNumbers && String(v).trim() ? Number.NaN : parsed;
    } else {
      out[nk] = String(v).trim();
    }
  }
  return out;
}

function normalizeExcelDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === 'number') {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  }
  return String(value).trim();
}

function objectsToRows<T>(rows: Record<string, any>[], spec: RowSpec): T[] {
  assertImportRowLimit(rows.length);
  return rows
    .map((r) => normalizeRow(r, spec))
    .filter((r) => Object.keys(r).length > 0)
    .filter((r) => spec.preserveRowsWithoutRequiredField || (r[spec.requiredField] && String(r[spec.requiredField]).trim())) as T[];
}

function workbookRowsAtHeader<T>(
  XLSX: typeof import('xlsx'),
  sheet: import('xlsx').WorkSheet | undefined,
  spec: RowSpec,
  requireQuantity: boolean,
): T[] {
  if (!sheet) return [];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true, blankrows: true });
  const recognizedFields = new Set([spec.requiredField, ...Object.values(spec.aliases)]);
  let best: { headerRow: number; score: number } | null = null;
  for (let headerRow = 0; headerRow < Math.min(rows.length, 25); headerRow += 1) {
    const fields = (rows[headerRow] || []).map((value) => normalizeKey(String(value || ''), spec));
    const recognized = fields.filter((field) => recognizedFields.has(field));
    const hasIdentity = fields.some((field) => ['name', 'product_code', 'barcode'].includes(field));
    if (!hasIdentity || (requireQuantity && !fields.includes('quantity')) || recognized.length < 1) continue;
    const score = recognized.length + (fields.includes('unit_cost') ? 1 : 0);
    if (!best || score > best.score) best = { headerRow, score };
  }
  if (!best) return [];
  const headers = rows[best.headerRow] || [];
  const sourceRows = rows.slice(best.headerRow + 1);
  assertImportRowLimit(sourceRows.length);
  return sourceRows.flatMap((cells, index) => {
    const raw: Record<string, unknown> = {};
    headers.forEach((header, column) => {
      const key = String(header || '').trim();
      if (key) raw[key] = cells[column] ?? '';
    });
    const normalized = normalizeRow(raw, spec);
    const recognizedOnly = Object.fromEntries(Object.entries(normalized).filter(([field]) => recognizedFields.has(field)));
    if (!Object.keys(recognizedOnly).length) return [];
    if (spec === PRODUCT_SPEC && !recognizedOnly[spec.requiredField]
      && Object.keys(recognizedOnly).every((field) => field === 'category')) return [];
    if (!spec.preserveRowsWithoutRequiredField && !String(recognizedOnly[spec.requiredField] || '').trim()) return [];
    return [{ ...recognizedOnly, source_row_number: best.headerRow + index + 2 } as T];
  });
}

export function parseCSVText(text: string): BulkProductRow[] {
  return parseCSVTextAs<BulkProductRow>(text, PRODUCT_SPEC);
}

function parseCSVTextAs<T>(text: string, spec: RowSpec): T[] {
  if (text.length > MAX_BULK_IMPORT_FILE_BYTES) throw new Error('Import files must be 20 MB or smaller.');
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  assertImportRowLimit(lines.length - 1);
  const headers = splitCSVLine(lines[0]);
  const rows: Record<string, any>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCSVLine(lines[i]);
    const row: Record<string, any> = {};
    headers.forEach((h, idx) => { row[h] = cells[idx]; });
    rows.push(row);
  }
  return objectsToRows<T>(rows, spec);
}

function splitCSVLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = false;
      } else cur += c;
    } else {
      if (c === '"') inQ = true;
      else if (c === ',') { result.push(cur); cur = ''; }
      else cur += c;
    }
  }
  result.push(cur);
  return result;
}

async function parseCSVTextAsInChunks<T>(text: string, spec: RowSpec, signal?: AbortSignal, onProgress?: PurchaseOcrProgress): Promise<T[]> {
  if (text.length > MAX_BULK_IMPORT_FILE_BYTES) throw new Error('Import files must be 20 MB or smaller.');
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return [];
  const rowCount = lines.length - 1;
  assertImportRowLimit(rowCount);
  const result: T[] = [];
  const chunkSize = 250;
  for (let start = 1; start < lines.length; start += chunkSize) {
    throwIfImportAborted(signal);
    const end = Math.min(start + chunkSize, lines.length);
    result.push(...parseCSVTextAs<T>([lines[0], ...lines.slice(start, end)].join('\n'), spec));
    onProgress?.('Parsing rows', (end - 1) / rowCount);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  throwIfImportAborted(signal);
  return result;
}

export function parseFile(file: File): Promise<BulkProductRow[]> {
  return parseFileAs<BulkProductRow>(file, PRODUCT_SPEC);
}

export function parseSupplierFile(file: File): Promise<BulkSupplierRow[]> {
  return parseFileAs<BulkSupplierRow>(file, SUPPLIER_SPEC);
}

export async function parsePurchaseItemFile(file: File, onOcrProgress?: PurchaseOcrProgress, onSupplierSource?: (text: string) => void, signal?: AbortSignal): Promise<BulkPurchaseItemRow[]> {
  if (file.size > MAX_BULK_IMPORT_FILE_BYTES) return Promise.reject(new Error('Import files must be 20 MB or smaller.'));
  throwIfImportAborted(signal);
  const extension = file.name.toLowerCase().split('.').pop() || '';
  if (['jpg', 'jpeg', 'png', 'webp'].includes(extension)) {
    const { parsePurchaseInvoiceImage } = await import('@/lib/purchaseOcr');
    return parsePurchaseInvoiceImage(file, onOcrProgress, onSupplierSource, signal);
  }
  if (extension === 'xlsx' || extension === 'xls' || extension === 'xlsm' || extension === 'xlsb') {
    return parsePurchaseWorkbook(file, onSupplierSource, signal);
  }
  return parseFileAs<BulkPurchaseItemRow>(file, PURCHASE_ITEM_SPEC, onSupplierSource, signal, onOcrProgress);
}

const normalizePurchaseProductKeyPart = (value?: string) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');

export function purchaseNewProductKey(product: BulkPurchaseNewProductRow): string {
  const code = normalizePurchaseProductKeyPart(product.product_code);
  const barcode = normalizePurchaseProductKeyPart(product.barcode);
  if (code) return `code:${code}`;
  if (barcode) return `barcode:${barcode}`;
  return `name:${normalizePurchaseProductKeyPart(product.name)}|${normalizePurchaseProductKeyPart(product.strength)}`;
}

export function linkPurchaseWorkbookProducts(
  purchaseRows: BulkPurchaseItemRow[],
  newProducts: BulkPurchaseNewProductRow[],
): BulkPurchaseItemRow[] {
  const seenKeys = new Map<string, number>();
  const seenNames = new Map<string, number>();
  const seenCodes = new Map<string, number>();
  const seenBarcodes = new Map<string, number>();
  newProducts.forEach((product, index) => {
    product.source_row_number = product.source_row_number || index + 2;
    const rowNumber = product.source_row_number;
    const key = purchaseNewProductKey(product);
    const nameKey = `${normalizePurchaseProductKeyPart(product.name)}|${normalizePurchaseProductKeyPart(product.strength)}`;
    const code = normalizePurchaseProductKeyPart(product.product_code);
    const barcode = normalizePurchaseProductKeyPart(product.barcode);
    const previousKeyRow = seenKeys.get(key);
    if (previousKeyRow) throw new Error(`New Products row ${rowNumber} duplicates row ${previousKeyRow}. Give each new product a unique product code or barcode, or use a unique product name and strength.`);
    const previousNameRow = seenNames.get(nameKey);
    if (previousNameRow) throw new Error(`New Products rows ${previousNameRow} and ${rowNumber} have the same product name and strength. Check that they are not duplicate products.`);
    if (code && (seenCodes.has(code) || seenBarcodes.has(code))) throw new Error(`New Products row ${rowNumber} repeats product code "${product.product_code}".`);
    if (barcode && (seenBarcodes.has(barcode) || seenCodes.has(barcode))) throw new Error(`New Products row ${rowNumber} repeats barcode "${product.barcode}".`);
    seenKeys.set(key, rowNumber);
    seenNames.set(nameKey, rowNumber);
    if (code) seenCodes.set(code, rowNumber);
    if (barcode) seenBarcodes.set(barcode, rowNumber);
  });

  const usedProducts = new Set<number>();
  const linkedRows = purchaseRows.map((row, rowIndex) => {
    const code = normalizePurchaseProductKeyPart(row.product_code);
    const barcode = normalizePurchaseProductKeyPart(row.barcode);
    const name = normalizePurchaseProductKeyPart(row.name);
    const strength = normalizePurchaseProductKeyPart(row.strength);
    const candidates = newProducts
      .map((product, productIndex) => ({ product, productIndex }))
      .filter(({ product }) => {
        const productCode = normalizePurchaseProductKeyPart(product.product_code);
        const productBarcode = normalizePurchaseProductKeyPart(product.barcode);
        if (code && code !== productCode && code !== productBarcode) return false;
        if (barcode && barcode !== productBarcode) return false;
        if (!code && !barcode && (name !== normalizePurchaseProductKeyPart(product.name) || strength !== normalizePurchaseProductKeyPart(product.strength))) return false;
        if (name && name !== normalizePurchaseProductKeyPart(product.name)) return false;
        if (strength && strength !== normalizePurchaseProductKeyPart(product.strength)) return false;
        return true;
      });
    if (candidates.length > 1) throw new Error(`Purchase items row ${rowIndex + 2} matches more than one New Products row. Use a unique product code or barcode.`);
    if (!candidates.length) return row;
    const { product, productIndex } = candidates[0];
    usedProducts.add(productIndex);
    return {
      ...row,
      new_product: product,
      new_product_key: purchaseNewProductKey(product),
      new_product_sheet_row: product.source_row_number,
    };
  });

  const unused = newProducts.findIndex((_, index) => !usedProducts.has(index));
  if (unused >= 0) throw new Error(`New Products row ${unused + 2} is not linked to any Purchase items row. Match its product code/barcode, or exact product name and strength.`);
  return linkedRows;
}

async function parsePurchaseWorkbook(file: File, onSupplierSource?: (text: string) => void, signal?: AbortSignal): Promise<BulkPurchaseItemRow[]> {
  const XLSX = await import('xlsx');
  const buffer = await file.arrayBuffer();
  throwIfImportAborted(signal);
  const workbook = XLSX.read(buffer, { type: 'array' });
  throwIfImportAborted(signal);
  const preferredSheet = workbook.Sheets['Purchase items'];
  const itemsSheet = preferredSheet || workbook.Sheets[workbook.SheetNames[0]];
  if (!itemsSheet) throw new Error('The workbook does not contain a worksheet with purchase items.');
  onSupplierSource?.(XLSX.utils.sheet_to_csv(itemsSheet));
  let purchaseRows = workbookRowsAtHeader<BulkPurchaseItemRow>(XLSX, itemsSheet, PURCHASE_ITEM_SPEC, true);
  if (!purchaseRows.length && !preferredSheet) {
    const candidateSheets = workbook.SheetNames
      .filter((name) => name !== 'New products' && name !== 'New Products')
      .map((name) => ({ name, rows: workbookRowsAtHeader<BulkPurchaseItemRow>(XLSX, workbook.Sheets[name], PURCHASE_ITEM_SPEC, true) }))
      .filter((candidate) => candidate.rows.length);
    if (candidateSheets.length > 1) {
      throw new Error('More than one worksheet contains purchase rows. Keep the delivery lines in one worksheet or name the intended sheet “Purchase items”.');
    }
    if (candidateSheets.length === 1) purchaseRows = candidateSheets[0].rows;
  }
  if (!purchaseRows.length) {
    throw new Error('No purchase table with product and quantity headings was found. Add a header row with Product and Quantity, then upload again.');
  }
  const productsSheet = workbook.Sheets['New products'] || workbook.Sheets['New Products'];
  if (!productsSheet) return purchaseRows;
  const newProducts = workbookRowsAtHeader<BulkPurchaseNewProductRow>(XLSX, productsSheet, PURCHASE_NEW_PRODUCT_SPEC, false);
  if (!newProducts.length) return purchaseRows;
  return linkPurchaseWorkbookProducts(purchaseRows, newProducts);
}

export function parsePurchaseItemCSV(text: string): BulkPurchaseItemRow[] {
  return parseCSVTextAs<BulkPurchaseItemRow>(text, PURCHASE_ITEM_SPEC);
}

export function parseFileAs<T>(file: File, spec: RowSpec, onSupplierSource?: (text: string) => void, signal?: AbortSignal, onProgress?: PurchaseOcrProgress): Promise<T[]> {
  if (file.size > MAX_BULK_IMPORT_FILE_BYTES) return Promise.reject(new Error('Import files must be 20 MB or smaller.'));
  try { throwIfImportAborted(signal); } catch (error) { return Promise.reject(error); }
  const name = file.name.toLowerCase();
  const ext = name.split('.').pop() || '';

  if (ext === 'csv') {
    return file.text().then(async (text) => {
      throwIfImportAborted(signal);
      if (spec === PURCHASE_ITEM_SPEC) onSupplierSource?.(text);
      return parseCSVTextAsInChunks<T>(text, spec, signal, onProgress);
    });
  }

  if (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm' || ext === 'xlsb') {
    return import('xlsx').then((XLSX) => file.arrayBuffer().then((buf) => {
      throwIfImportAborted(signal);
      const wb = XLSX.read(buf, { type: 'array' });
      throwIfImportAborted(signal);
      if (spec === PRODUCT_SPEC) {
        const candidates = wb.SheetNames
          .map((sheetName) => ({
            sheetName,
            rows: workbookRowsAtHeader<T>(XLSX, wb.Sheets[sheetName], spec, false),
          }))
          .filter((candidate) => candidate.rows.length > 0);
        const preferred = candidates.filter(({ sheetName }) => /^(products?|product list|catalog(?:ue)?|items?)$/i.test(sheetName.trim()));
        if (preferred.length === 1) return preferred[0].rows;
        if (candidates.length === 1) return candidates[0].rows;
        if (candidates.length > 1) {
          const ranked = [...candidates].sort((left, right) => right.rows.length - left.rows.length);
          if (ranked[0].rows.length > ranked[1].rows.length) return ranked[0].rows;
          throw new Error(`More than one worksheet contains product rows (${ranked.slice(0, 3).map(({ sheetName }) => sheetName).join(', ')}). Keep the product list on one sheet or name the intended sheet “Products”.`);
        }
        return [];
      }
      const ws = wb.Sheets[wb.SheetNames[0]];
      if (spec === PURCHASE_ITEM_SPEC) onSupplierSource?.(XLSX.utils.sheet_to_csv(ws));
      const json = XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: '' });
      throwIfImportAborted(signal);
      return objectsToRows<T>(json, spec);
    }));
  }

  if (ext === 'doc' || ext === 'docx') {
    if (ext === 'doc') return Promise.reject(new Error('Save this legacy Word document as .docx, then upload it again.'));
    return import('mammoth').then(async (module) => {
      const mammoth = module.default;
      const buf = await file.arrayBuffer();
      throwIfImportAborted(signal);
      const [result, rawText] = await Promise.all([
        mammoth.convertToHtml({ arrayBuffer: buf }),
        mammoth.extractRawText({ arrayBuffer: buf }),
      ]);
      throwIfImportAborted(signal);
      if (spec === PURCHASE_ITEM_SPEC) onSupplierSource?.(rawText.value);
      const document = new DOMParser().parseFromString(result.value, 'text/html');
      const tables = parseHtmlTablesAs<T>(document, spec);
      if (tables.length) return tables;
      return parseTextTableAs<T>(rawText.value, spec);
    });
  }

  if (ext === 'pdf') {
    return (spec === PURCHASE_ITEM_SPEC ? parsePurchasePDF(file, onSupplierSource, signal) : parsePDFAs<T>(file, spec, signal)) as Promise<T[]>;
  }

  if (ext === 'txt') {
    return file.text().then((text) => {
      throwIfImportAborted(signal);
      if (spec === PURCHASE_ITEM_SPEC) onSupplierSource?.(text);
      return parseTextTableAs<T>(text, spec);
    });
  }

  return Promise.reject(new Error(`Unsupported file type: .${ext}. Please use CSV, Excel, Word, text, PDF, or a JPG/PNG/WebP invoice image.`));
}

function parseTextTableAs<T>(text: string, spec: RowSpec): T[] {
  if (text.length > MAX_BULK_IMPORT_FILE_BYTES) throw new Error('Import files must be 20 MB or smaller.');
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  assertImportRowLimit(lines.length - 1);

  const isTab = lines[0].includes('\t');
  const isComma = lines[0].includes(',') && !isTab;
  const isPipe = lines[0].includes('|') && !isTab && !isComma;

  if (isTab || isComma || isPipe) {
    const delim = isTab ? '\t' : isComma ? ',' : '|';
    const headers = lines[0].split(delim).map((h) => h.trim());
    const rows: Record<string, any>[] = [];
    for (let i = 1; i < lines.length; i++) {
      const cells = lines[i].split(delim);
      const row: Record<string, any> = {};
      headers.forEach((h, idx) => { row[h] = (cells[idx] || '').trim(); });
      rows.push(row);
    }
    return objectsToRows<T>(rows, spec);
  }

  // Fall back: treat each non-empty line as a name
  return objectsToRows<T>(lines.map((l) => ({ name: l.trim() })), spec);
}

async function parsePDFAs<T>(file: File, spec: RowSpec, signal?: AbortSignal): Promise<T[]> {
  const { getDocument } = await loadPdfjs();
  throwIfImportAborted(signal);
  const buf = await file.arrayBuffer();
  const pdf = await getDocument({ data: buf }).promise;
  if (pdf.numPages > MAX_BULK_IMPORT_PDF_PAGES) throw new Error(`PDF imports are limited to ${MAX_BULK_IMPORT_PDF_PAGES} pages.`);
  let fullText = '';
  const lines: Array<{ page: number; y: number; items: Array<{ x: number; text: string }> }> = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    throwIfImportAborted(signal);
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const items = content.items
      .filter((item: any) => typeof item.str === 'string' && item.str.trim() && Array.isArray(item.transform))
      .map((item: any) => ({ x: Number(item.transform[4]), y: Number(item.transform[5]), text: item.str }));
    items.sort((a: any, b: any) => b.y - a.y || a.x - b.x);
    const pageLines: typeof lines = [];
    for (const item of items) {
      let line = pageLines.find((candidate) => Math.abs(candidate.y - item.y) <= 2.5);
      if (!line) { line = { page: i, y: item.y, items: [] }; pageLines.push(line); }
      line.items.push({ x: item.x, text: item.text });
    }
    for (const line of pageLines) {
      line.items.sort((a, b) => a.x - b.x);
      fullText += line.items.map((item) => item.text).join(' ') + '\n';
      lines.push(line);
    }
  }
  const tableRows = parsePositionedPdfTableAs<T>(lines, spec);
  if (!tableRows.length && spec === PRODUCT_SPEC) {
    const receiptRows = parsePurchasePdfRows(lines.map(({ items }) => ({ items })));
    if (receiptRows.length) return productRowsFromReceipt(receiptRows) as T[];
    if (/\b(?:receipt|invoice|subtotal|total payable|payment summary|amount paid)\b/i.test(fullText)) return [];
  }
  return tableRows.length ? tableRows : parseTextTableAs<T>(fullText, spec);
}

export function productRowsFromReceipt(receiptRows: BulkPurchaseItemRow[]): BulkProductRow[] {
  return receiptRows
    .filter((row) => !!row.name?.trim())
    .map((row) => ({ name: row.name.trim() }));
}

function knownFields(spec: RowSpec): Set<string> {
  return new Set([spec.requiredField, ...Object.values(spec.aliases)]);
}

function headerField(value: string, spec: RowSpec): string | null {
  const normalized = normalizeKey(value.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.:*]+$/g, ''), spec);
  return knownFields(spec).has(normalized) ? normalized : null;
}

function parseHtmlTablesAs<T>(document: Document, spec: RowSpec): T[] {
  const rows: Record<string, unknown>[] = [];
  for (const table of Array.from(document.querySelectorAll('table'))) {
    const tableRows = Array.from(table.querySelectorAll('tr'))
      .map((row) => Array.from(row.querySelectorAll('th,td')).map((cell) => cell.textContent?.trim() || ''))
      .filter((row) => row.some(Boolean));
    if (tableRows.length < 2) continue;
    const headers = tableRows[0].map((header) => headerField(header, spec));
    if (headers.filter(Boolean).length < 2) continue;
    for (const cells of tableRows.slice(1)) {
      const row: Record<string, unknown> = {};
      headers.forEach((field, index) => { if (field && cells[index]) row[field] = cells[index]; });
      rows.push(row);
    }
  }
  return objectsToRows<T>(rows, spec);
}

function parsePositionedPdfTableAs<T>(lines: Array<{ page: number; y: number; items: Array<{ x: number; text: string }> }>, spec: RowSpec): T[] {
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const headers = line.items
      .map((item) => ({ x: item.x, field: headerField(item.text, spec), text: item.text.trim() }))
      .filter((item): item is { x: number; field: string; text: string } => !!item.field);
    const uniqueHeaders = headers.filter((item, headerIndex) => headers.findIndex((header) => header.field === item.field) === headerIndex);
    if (uniqueHeaders.length < 2 || !uniqueHeaders.some((item) => item.field === spec.requiredField)) continue;
    const rows: Record<string, unknown>[] = [];
    for (let rowIndex = index + 1; rowIndex < lines.length; rowIndex++) {
      const rowLine = lines[rowIndex];
      const repeatedHeaders = rowLine.items.map((item) => headerField(item.text, spec)).filter(Boolean);
      if (repeatedHeaders.length >= 2 && repeatedHeaders.includes(spec.requiredField)) continue;
      const cells = new Map<string, string[]>();
      for (const item of rowLine.items) {
        const header = uniqueHeaders.reduce((nearest, current) => Math.abs(current.x - item.x) < Math.abs(nearest.x - item.x) ? current : nearest);
        const values = cells.get(header.field) || [];
        values.push(item.text.trim());
        cells.set(header.field, values);
      }
      const row: Record<string, unknown> = {};
      for (const [field, values] of cells) row[field] = values.join(' ').trim();
      if (Object.values(row).some(Boolean)) rows.push(row);
    }
    const parsed = objectsToRows<T>(rows, spec);
    if (parsed.length) return parsed;
  }
  return [];
}

async function parsePurchasePDF(file: File, onSupplierSource?: (text: string) => void, signal?: AbortSignal): Promise<BulkPurchaseItemRow[]> {
  const { getDocument } = await loadPdfjs();
  throwIfImportAborted(signal);
  const pdf = await getDocument({ data: await file.arrayBuffer() }).promise;
  if (pdf.numPages > MAX_BULK_IMPORT_PDF_PAGES) throw new Error(`PDF imports are limited to ${MAX_BULK_IMPORT_PDF_PAGES} pages.`);
  const layout: Array<{ items: Array<{ x: number; text: string }> }> = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    throwIfImportAborted(signal);
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const items = content.items
      .filter((item: any) => typeof item.str === 'string' && item.str.trim() && Array.isArray(item.transform))
      .map((item: any) => ({ x: Number(item.transform[4]), y: Number(item.transform[5]), text: item.str }));
    items.sort((a: any, b: any) => b.y - a.y || a.x - b.x);
    const lines: Array<{ y: number; items: Array<{ x: number; text: string }> }> = [];
    for (const item of items) {
      let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2.5);
      if (!line) { line = { y: item.y, items: [] }; lines.push(line); }
      line.items.push({ x: item.x, text: item.text });
    }
    for (const line of lines) {
      line.items.sort((a, b) => a.x - b.x);
      layout.push({ items: line.items });
    }
  }
  onSupplierSource?.(layout.map((line) => line.items.map((item) => item.text).join(' ')).join('\n'));
  const rows = parsePurchasePdfRows(layout);
  if (!rows.length) throw new Error('No readable purchase table was found in this PDF. Use a text-based PDF with Product, Quantity and Unit Cost columns, or upload the Excel/CSV template.');
  return rows;
}
