import type { BulkProductRow } from './bulkImport';
import { ITEM_TYPES } from './types';
import type { Category, ItemType, Supplier } from './types';
import {
  DOSAGE_FORMS, ITEM_TYPE_OPTIONS, PRODUCT_STATUS_OPTIONS, PRODUCT_UNIT_OPTIONS,
  REORDER_UNIT_OPTIONS,
} from './productOptions';

export interface ProductImportPermissions {
  canViewProfits: boolean;
  canConfigureSaleUnits: boolean;
  canConfigureEfris: boolean;
  canManageSuppliers: boolean;
}

const OPTIONAL_NUMBERS: Array<[keyof BulkProductRow, string]> = [
  ['sell_price', 'Selling price'],
  ['wholesale_price', 'Wholesale selling price'],
  ['pack_price', 'Price per purchase pack'],
  ['purchase_price', 'Last cost per base unit'],
  ['min_stock', 'Minimum stock'],
  ['max_stock', 'Maximum stock'],
  ['reorder_qty', 'Reorder quantity'],
  ['efris_tax_rate', 'EFRIS tax rate'],
];

const TRACKING_FIELDS: Array<[keyof BulkProductRow, string]> = [
  ['track_batch', 'Track batch / lot number'],
  ['track_expiry', 'Track expiry date'],
  ['track_manufacture_date', 'Track manufacturing date'],
];

const SALE_RESTRICTION_FIELDS: Array<[keyof BulkProductRow, string]> = [
  ['restrict_small_unit_sales', 'Restrict sales to larger units'],
  ['restrict_to_small_unit_sales', 'Restrict sales to smaller units'],
];

const EFRIS_FIELDS: Array<keyof BulkProductRow> = [
  'efris_item_code', 'efris_goods_category_id', 'efris_goods_category_name', 'efris_tax_category_code',
  'efris_unit_of_measure', 'efris_tax_rate', 'efris_tax_rate_name', 'efris_deemed_flag',
  'efris_excise_flag', 'efris_vat_applicable_flag',
];

const normalized = (value: unknown) => String(value ?? '').trim().toLocaleLowerCase();
const hasValue = (value: unknown) => value !== undefined && value !== null && String(value).trim() !== '';
const canonical = (value: unknown, choices: string[]) => choices.find((choice) => normalized(choice) === normalized(value));
const asNumber = (value: unknown, fallback = 0) => value === undefined || value === null || value === '' ? fallback : Number(value);

export function itemTypeFromImport(value?: string): ItemType | null {
  const text = normalized(value);
  if (!text) return 'medicine';
  const exact = ITEM_TYPE_OPTIONS.find((option) => normalized(option) === text);
  if (exact) return exact as ItemType;
  if (/devic|equip|machine|wheel|crutch/.test(text)) return 'device';
  if (/suppl|consum|glove|ppe|sanit/.test(text)) return 'supply';
  if (/cosmet|personal|beauty/.test(text)) return 'cosmetic';
  if (/medic|drug/.test(text)) return 'medicine';
  return null;
}

function prescriptionValue(row: BulkProductRow) {
  if (row.prescription != null && row.is_otc != null && row.prescription === row.is_otc) return { conflict: true, value: undefined };
  if (row.prescription != null) return { conflict: false, value: row.prescription };
  if (row.is_otc != null) return { conflict: false, value: !row.is_otc };
  return { conflict: false, value: undefined };
}

function unitFactor(row: BulkProductRow, unit: 'sell' | 'purchase') {
  const selected = unit === 'sell' ? row.sell_unit : row.purchase_unit;
  const base = row.base_unit;
  const raw = unit === 'sell' ? row.sell_to_base : row.purchase_to_base;
  if (!hasValue(raw) && normalized(selected) === normalized(base)) return 1;
  return Number(raw);
}

export function validateProductImportRow(
  row: BulkProductRow,
  categories: Category[],
  suppliers: Supplier[],
  permissions: ProductImportPermissions,
) {
  if (!row.name?.trim()) return 'Product name is required.';
  const type = itemTypeFromImport(row.item_type);
  if (!type) return `Item type "${row.item_type}" is not supported.`;

  for (const [field, label] of [['base_unit', 'Smallest stock unit'], ['sell_unit', 'Selling unit'], ['purchase_unit', 'Purchase unit']] as const) {
    if (!String(row[field] || '').trim()) return `${label} is required.`;
  }

  const sellFactor = unitFactor(row, 'sell');
  const purchaseFactor = unitFactor(row, 'purchase');
  if (!(sellFactor > 0) || !Number.isFinite(sellFactor)) return 'Stock units in one selling unit must be greater than zero.';
  if (!(purchaseFactor > 0) || !Number.isFinite(purchaseFactor)) return 'Stock units in one purchase unit must be greater than zero.';
  if (normalized(row.sell_unit) === normalized(row.base_unit) && sellFactor !== 1) return 'The selling unit is the same as the smallest stock unit, so its conversion must be 1.';
  if (normalized(row.purchase_unit) === normalized(row.base_unit) && purchaseFactor !== 1) return 'The purchase unit is the same as the smallest stock unit, so its conversion must be 1.';

  for (const [field, label] of OPTIONAL_NUMBERS) {
    const value = row[field];
    if (!hasValue(value)) continue;
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) return `${label} must be a valid non-negative number.`;
  }
  if (hasValue(row.efris_tax_rate) && Number(row.efris_tax_rate) > 1) return 'EFRIS tax rate must be a decimal from 0 to 1.';
  if (Number(row.max_stock || 0) > 0 && Number(row.max_stock) < Number(row.min_stock || 0)) return 'Maximum stock must be at least minimum stock.';

  const status = normalized(row.status);
  if (status && status !== 'blocked' && !PRODUCT_STATUS_OPTIONS.includes(status)) return `Status "${row.status}" is not supported.`;
  const reorderSource = normalized(row.reorder_unit);
  if (reorderSource && !REORDER_UNIT_OPTIONS.includes(reorderSource)) return `Reorder pack source "${row.reorder_unit}" must be stock, selling, or purchase.`;

  for (const [field, label] of [...TRACKING_FIELDS, ...SALE_RESTRICTION_FIELDS]) {
    if (row[field] === null) return `${label} must be Yes or No.`;
  }
  for (const field of ['prescription', 'is_otc', 'controlled'] as const) {
    if (row[field] === null) return 'Prescription and controlled-drug fields must be Yes or No.';
  }
  const rx = prescriptionValue(row);
  if (rx.conflict) return 'Prescription only and OTC values conflict; choose one consistent classification.';
  if (type !== 'medicine' && (rx.value === true || row.controlled === true)) return 'Prescription-only and controlled-drug flags apply only to medicines.';

  const category = categories.find((item) => normalized(item.name) === normalized(row.category));
  if (type === 'medicine' && category?.medicine_class && category.medicine_class !== 'mixed' && rx.value !== undefined) {
    const categoryPrescription = category.medicine_class === 'pom';
    if (rx.value !== categoryPrescription) return `Category "${category.name}" is ${category.medicine_class.toUpperCase()}; set the prescription field to match or choose a Mixed category.`;
  }
  if (row.supplier && !suppliers.some((item) => normalized(item.name) === normalized(row.supplier)) && !permissions.canManageSuppliers) {
    return `Supplier "${row.supplier}" is new. Your account cannot add suppliers; ask a supplier manager or leave the field blank.`;
  }

  if (!permissions.canViewProfits && hasValue(row.purchase_price)) return 'Your account cannot enter last cost. Leave that column blank or ask an administrator.';
  if (!permissions.canConfigureSaleUnits && [...TRACKING_FIELDS, ...SALE_RESTRICTION_FIELDS].some(([field]) => hasValue(row[field]))) {
    return 'Tracking and sale-unit restriction fields require an administrator with business-settings permission. Leave those columns blank.';
  }
  if (!permissions.canConfigureEfris && EFRIS_FIELDS.some((field) => hasValue(row[field]))) {
    return 'EFRIS mapping fields can only be imported by the owner. Clear those columns or ask the owner to import the file.';
  }
  if (row.restrict_small_unit_sales && row.restrict_to_small_unit_sales) return 'Choose only one sale-unit restriction.';
  if (row.restrict_small_unit_sales && sellFactor <= 1 && purchaseFactor <= 1) {
    return 'Restricting sales to larger units requires a selling or purchase unit larger than the stock unit.';
  }
  return '';
}

export function buildProductImportPayload(
  row: BulkProductRow,
  categoryId: string | null,
  supplierId: string | null,
  categories: Category[],
  permissions: ProductImportPermissions,
) {
  const itemType = itemTypeFromImport(row.item_type) || 'medicine';
  const category = categories.find((item) => item.id === categoryId);
  const explicitPrescription = prescriptionValue(row).value;
  const prescription = itemType === 'medicine'
    ? category?.medicine_class === 'pom'
      ? true
      : category?.medicine_class === 'otc'
        ? false
        : explicitPrescription ?? false
    : false;
  const baseUnit = canonical(row.base_unit, PRODUCT_UNIT_OPTIONS) || String(row.base_unit || '').trim();
  const sellUnit = canonical(row.sell_unit, PRODUCT_UNIT_OPTIONS) || String(row.sell_unit || '').trim();
  const purchaseUnit = canonical(row.purchase_unit, PRODUCT_UNIT_OPTIONS) || String(row.purchase_unit || '').trim();
  const sellFactor = unitFactor(row, 'sell');
  const purchaseFactor = unitFactor(row, 'purchase');
  const reorderSource = canonical(row.reorder_unit, REORDER_UNIT_OPTIONS) || 'purchase';
  const reorderUnit = reorderSource === 'stock' ? baseUnit : reorderSource === 'selling' ? sellUnit : purchaseUnit;
  const reorderFactor = reorderSource === 'stock' ? 1 : reorderSource === 'selling' ? sellFactor : purchaseFactor;
  const typeDefaults = ITEM_TYPES.find((item) => item.id === itemType)?.expiry ?? true;
  const textOrNull = (value?: string | null) => value?.trim() || null;
  const payload: Record<string, unknown> = {
    name: row.name.trim(),
    generic_name: textOrNull(row.generic_name),
    brand_name: textOrNull(row.brand_name),
    active_ingredient: textOrNull(row.active_ingredient),
    strength: textOrNull(row.strength),
    dosage_form: canonical(row.dosage_form, DOSAGE_FORMS) || textOrNull(row.dosage_form),
    category_id: categoryId,
    supplier_id: supplierId,
    barcode: textOrNull(row.barcode),
    product_code: textOrNull(row.product_code),
    nda_number: textOrNull(row.nda_number),
    prescription,
    controlled: itemType === 'medicine' && row.controlled === true,
    is_otc: !(itemType === 'medicine' && prescription),
    base_unit: baseUnit,
    sell_unit: sellUnit,
    purchase_unit: purchaseUnit,
    sell_to_base: sellFactor,
    purchase_to_base: purchaseFactor,
    sell_price: asNumber(row.sell_price),
    wholesale_price: asNumber(row.wholesale_price),
    pack_price: asNumber(row.pack_price),
    min_stock: asNumber(row.min_stock),
    max_stock: asNumber(row.max_stock),
    reorder_qty: asNumber(row.reorder_qty),
    reorder_unit: reorderUnit,
    reorder_to_base: reorderFactor,
    location: textOrNull(row.location),
    status: normalized(row.status) === 'blocked' ? 'inactive' : normalized(row.status) || 'active',
    item_type: itemType,
    track_batch: row.track_batch ?? typeDefaults,
    track_expiry: row.track_expiry ?? typeDefaults,
    track_manufacture_date: row.track_manufacture_date ?? typeDefaults,
    restrict_small_unit_sales: row.restrict_small_unit_sales === true,
    restrict_to_small_unit_sales: row.restrict_to_small_unit_sales === true,
  };
  if (permissions.canViewProfits && hasValue(row.purchase_price)) payload.purchase_price = Number(row.purchase_price);
  if (permissions.canConfigureEfris) {
    for (const field of EFRIS_FIELDS) {
      const value = row[field];
      payload[field] = field === 'efris_tax_rate' ? (hasValue(value) ? Number(value) : null) : typeof value === 'string' ? textOrNull(value) : value ?? null;
    }
  }
  return payload;
}
