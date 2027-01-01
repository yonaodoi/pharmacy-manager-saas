import type * as XLSX from 'xlsx';
import type { Batch, Category, Product, Stocktake, StocktakeItemRow, Supplier } from '@/lib/types';
import { DOSAGE_FORMS, ITEM_TYPE_OPTIONS, PRODUCT_STATUS_OPTIONS, REORDER_UNIT_OPTIONS, YES_NO_OPTIONS } from '@/lib/productOptions';
import { productDisplayName, productNameWithBrand } from '@/lib/productDisplay';
import type { WorkbookDropdownList, WorkbookDropdownPlacement, WorkbookDropdownRule } from '@/lib/workbookDropdowns';

const LEGACY_CURRENT_HEADERS = [
  'Product name and brand',
  'Generic name',
  'Strength / size',
  'Dosage form',
  'Category',
  'Product code / SKU',
  'Barcode',
  'Smallest stock unit',
  'Batch / lot number',
  'Manufactured date',
  'Expiry date',
  'System stock in this batch (base units)',
  'Counted stock in this batch (base units) — enter 0 if none',
  '__ProductId',
  '__StocktakeItemId',
  '__ItemRevision',
  '__BatchId',
  '__ExpectedBatchQuantity',
];

const NEW_HEADERS = [
  'Item type (medicine, supply, device, cosmetic, other) [DROPDOWN]',
  'Product name and brand (required)',
  'Generic name (optional)',
  'Active ingredient (optional)',
  'Strength / size (optional)',
  'Dosage form (optional) [DROPDOWN]',
  'Category name (optional; new names are added) [DROPDOWN]',
  'Barcode (optional)',
  'Product code / SKU (optional)',
  'NDA / UNBS number (optional)',
  'Usual supplier name (optional; must already exist) [DROPDOWN]',
  'Shelf / location (optional)',
  'Product status (active, inactive, discontinued) [DROPDOWN]',
  'Smallest stock unit (required)',
  'Unit sold to customer (required)',
  'Stock units in 1 selling unit (required)',
  'Unit bought from supplier (required)',
  'Stock units in 1 purchase unit (required)',
  'Selling price per selling unit (UGX)',
  'Wholesale selling price (UGX)',
  'Price per purchase pack (UGX)',
  'Last cost per smallest stock unit (UGX; optional)',
  'Minimum stock (smallest stock units)',
  'Maximum stock (smallest stock units)',
  'Reorder pack unit (stock, selling, or purchase unit) [DROPDOWN]',
  'Stock units in 1 reorder pack',
  'Track batch / lot number? (Yes/No) [DROPDOWN]',
  'Track expiry date? (Yes/No) [DROPDOWN]',
  'Track manufactured date? (Yes/No) [DROPDOWN]',
  'Prescription only? (Yes/No) [DROPDOWN]',
  'Controlled / scheduled medicine? (Yes/No) [DROPDOWN]',
  'Restrict sales to larger units? (Yes/No) [DROPDOWN]',
  'Restrict sales to smaller units? (Yes/No) [DROPDOWN]',
  'Opening counted quantity (smallest stock units; required)',
  'Batch / lot number (required when tracked and quantity is above 0)',
  'Manufactured date (YYYY-MM-DD; required when tracked)',
  'Expiry date (YYYY-MM-DD; required when tracked)',
];

const NEW_KEYS = [
  'item_type', 'name', 'generic_name', 'active_ingredient', 'strength', 'dosage_form', 'category', 'barcode',
  'product_code', 'nda_number', 'supplier', 'location', 'status', 'base_unit', 'sell_unit', 'sell_to_base',
  'purchase_unit', 'purchase_to_base', 'sell_price', 'wholesale_price', 'pack_price', 'purchase_price',
  'min_stock', 'max_stock', 'reorder_unit', 'reorder_to_base', 'track_batch', 'track_expiry', 'track_manufacture_date',
  'prescription', 'controlled', 'restrict_small_unit_sales', 'restrict_to_small_unit_sales',
  'initial_quantity', 'batch_no', 'manufacture_date', 'expiry_date',
];

const OPTIONAL_NEW_FIELDS = [
  { key: 'item_type', label: 'Item type' },
  { key: 'generic_name', label: 'Generic name' },
  { key: 'active_ingredient', label: 'Active ingredient' },
  { key: 'strength', label: 'Strength / size' },
  { key: 'dosage_form', label: 'Dosage form' },
  { key: 'category', label: 'Category' },
  { key: 'barcode', label: 'Barcode' },
  { key: 'product_code', label: 'Product code / SKU' },
  { key: 'nda_number', label: 'NDA / UNBS number' },
  { key: 'supplier', label: 'Usual supplier' },
  { key: 'location', label: 'Shelf / location' },
  { key: 'status', label: 'Product status' },
  { key: 'sell_price', label: 'Selling price' },
  { key: 'wholesale_price', label: 'Wholesale selling price' },
  { key: 'pack_price', label: 'Price per purchase pack' },
  { key: 'purchase_price', label: 'Last cost per smallest stock unit' },
  { key: 'min_stock', label: 'Minimum stock' },
  { key: 'max_stock', label: 'Maximum stock' },
  { key: 'reorder_unit', label: 'Reorder pack unit' },
  { key: 'reorder_to_base', label: 'Stock units in 1 reorder pack' },
  { key: 'track_batch', label: 'Track batch / lot number' },
  { key: 'track_expiry', label: 'Track expiry date' },
  { key: 'track_manufacture_date', label: 'Track manufactured date' },
  { key: 'prescription', label: 'Prescription only' },
  { key: 'controlled', label: 'Controlled / scheduled medicine' },
  { key: 'restrict_small_unit_sales', label: 'Restrict sales to larger units' },
  { key: 'restrict_to_small_unit_sales', label: 'Restrict sales to smaller units' },
  { key: 'batch_no', label: 'Batch / lot number' },
  { key: 'manufacture_date', label: 'Manufactured date' },
  { key: 'expiry_date', label: 'Expiry date' },
];

const TEMPLATE_HEADERS = [
  'Row type\n[PRE-FILLED]', 'Product name and brand\n[REQUIRED]', 'Category\n[OPTIONAL]', 'Item type',
  'Dosage form\n[OPTIONAL]', 'Generic name\n[OPTIONAL]', 'Strength / size\n[OPTIONAL]', 'Smallest unit\n[REQUIRED]',
  'Batch / lot no.\n[REQUIRED IF TRACKED]', 'Mfg date\n[REQUIRED IF TRACKED]', 'Expiry date\n[REQUIRED IF TRACKED]',
  'System stock\n[PRE-FILLED]', 'Counted qty\n[REQUIRED]', 'Barcode\n[OPTIONAL]', 'Product code / SKU\n[OPTIONAL]',
  'Active ingredient\n[OPTIONAL]', 'NDA / UNBS number\n[OPTIONAL]', 'Usual supplier name\n[OPTIONAL]',
  'Shelf / location\n[OPTIONAL]', 'Product status (active, inactive, discontinued)',
  'Unit sold to customer\n[REQUIRED]', 'Stock units in 1 selling unit\n[REQUIRED]',
  'Unit bought from supplier\n[REQUIRED]', 'Stock units in 1 purchase unit\n[REQUIRED]',
  'Selling price per selling unit (UGX)', 'Wholesale selling price (UGX)', 'Price per purchase pack (UGX)',
  'Last cost per smallest stock unit (UGX)\n[OPTIONAL]', 'Minimum stock (smallest stock units)',
  'Maximum stock (smallest stock units)', 'Reorder pack unit (stock, selling, or purchase unit)',
  'Stock units in 1 reorder pack', 'Track batch / lot number?', 'Track expiry date?',
  'Track manufactured date?', 'Prescription only?', 'Controlled / scheduled medicine?',
  'Restrict sales to larger units?', 'Restrict sales to smaller units?',
  '__ProductId', '__StocktakeItemId', '__ItemRevision', '__BatchId', '__ExpectedBatchQuantity',
];

const TEMPLATE_LISTS = [
  { key: 'RowTypes', column: 0 },
  { key: 'Categories', column: 1 },
  { key: 'DosageForms', column: 2 },
  { key: 'Suppliers', column: 3 },
  { key: 'ItemTypes', column: 4 },
  { key: 'Statuses', column: 5 },
  { key: 'YesNo', column: 6 },
  { key: 'ReorderUnits', column: 7 },
];

const TEMPLATE_NEW_COLUMN_MAP = [
  3, 1, 5, 15, 6, 4, 2, 13, 14, 16, 17, 18, 19, 7, 20, 21, 22, 23, 24,
  25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 12, 8, 9, 10,
];

const CURRENT_VISIBLE_HEADERS = LEGACY_CURRENT_HEADERS.slice(0, 13);
const CURRENT_SYSTEM_START = NEW_HEADERS.length;
const CURRENT_SYSTEM_HEADERS = LEGACY_CURRENT_HEADERS.slice(13);
const DROPDOWN_CHOICES_TITLE = 'DROPDOWN CHOICES — USE THESE LISTS FOR THE MARKED COLUMNS';

export interface StocktakeWorkbookProduct {
  product: Product;
  item: StocktakeItemRow;
}

export type StocktakeWorkbookMode = 'existing_products' | 'new_products_only';

export interface StocktakeWorkbookImport {
  importId: string;
  mode: StocktakeWorkbookMode;
  unresolvedExistingRows: Array<{
    source_row: number;
    name: string;
    code: string;
    barcode: string;
    strength: string;
    batch_no: string;
    counted_quantity: number | null;
    dosage_form: string;
    base_unit: string;
    sell_unit: string;
    purchase_unit: string;
    manufacture_date: string;
    expiry_date: string;
  }>;
  existingProducts: Array<{
    product_id: string;
    stocktake_item_id: string;
    expected_revision: number;
    batches: Array<{
      batch_id: string | null;
      expected_quantity: number;
      counted_quantity: number;
      batch_no?: string | null;
      manufacture_date?: string | null;
      expiry_date?: string | null;
    }>;
  }>;
  newProducts: Array<Record<string, unknown>>;
  optionalFieldsMissing: Array<{ field: string; label: string; productCount: number }>;
  errors: string[];
  existingProductCount: number;
  newProductCount: number;
}

export interface StocktakeWorkbookParseOptions {
  importId?: string;
  stocktakeProducts?: StocktakeWorkbookProduct[];
  stocktakeBatches?: Batch[];
}

const trim = (value: unknown) => value == null ? '' : String(value).trim();
const normalize = (value: unknown) => trim(value).toLowerCase().replace(/\s+/g, ' ');

function uniqueNames(values: Array<unknown>) {
  const seen = new Set<string>();
  return values.map(trim).filter((value) => {
    const key = normalize(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function splitProductNameAndBrand(value: unknown) {
  const nameAndBrand = trim(value);
  const match = nameAndBrand.match(/^(.*?)\s+\(([^()]*)\)\s*$/);
  return match && trim(match[1]) && trim(match[2])
    ? { name: trim(match[1]), brand_name: trim(match[2]) }
    : { name: nameAndBrand, brand_name: '' };
}

export function buildStocktakeWorkbook(
  XLSX: typeof import('xlsx'),
  workbook: XLSX.WorkBook,
  stocktake: Stocktake,
  products: StocktakeWorkbookProduct[],
  batches: Batch[],
  categories: Category[],
  suppliers: Supplier[],
  importId: string,
) {
  const stocktakeSheet = workbook.Sheets.Stocktake;
  const listsSheet = workbook.Sheets.Lists;
  const helpSheet = workbook.Sheets.Help;
  if (!stocktakeSheet || !listsSheet || !helpSheet) {
    throw new Error('The supplied stocktake template must contain Stocktake, Lists, and Help sheets.');
  }
  const headerRow = XLSX.utils.sheet_to_json<unknown[]>(stocktakeSheet, { header: 1, defval: null, raw: true })[0] || [];
  if (TEMPLATE_HEADERS.some((header, index) => normalize(headerRow[index]).replace(/\s+/g, ' ') !== normalize(header).replace(/\s+/g, ' '))) {
    throw new Error('The supplied stocktake template columns do not match the supported layout.');
  }
  const listsRows = XLSX.utils.sheet_to_json<unknown[]>(listsSheet, { header: 1, defval: null, raw: true });
  const templateOptions = (column: number) => listsRows.slice(1).map((row) => row[column]);
  const listDefinitions = TEMPLATE_LISTS.map((list) => ({ ...list, values: templateOptions(list.column) }));
  const listValues = (key: string) => listDefinitions.find((list) => list.key === key)?.values || [];
  const helpInstructions = [
    'New and existing products — one row per batch',
    'Choose Existing or New in Row type.',
    'Each column header shows whether it is REQUIRED (for new products), REQUIRED IF TRACKED, or OPTIONAL.',
    'Existing products: enter the exact physical count in Counted qty for every Existing row. Dates: YYYY-MM-DD. Prices: UGX.',
    'Dropdown choices are listed vertically on the Lists tab. Category and Dosage form can also be typed if not listed.',
    'For new products, set minimum and maximum stock levels during upload review, or choose Skip for now and set them later.',
  ];
  helpInstructions.forEach((value, row) => {
    const address = XLSX.utils.encode_cell({ r: row, c: 0 });
    const cell = { ...(helpSheet[address] as XLSX.CellObject | undefined), t: 's' as const, v: value };
    delete cell.f;
    delete cell.w;
    helpSheet[address] = cell;
  });
  if (helpSheet['!rows']?.[4]) helpSheet['!rows'][5] = { ...helpSheet['!rows'][4] };
  helpSheet['!ref'] = 'A1:A6';
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
  const manifest: unknown[][] = [];
  const batchByProduct = new Map<string, Batch[]>();
  for (const batch of batches) {
    if (batch.status !== 'active') continue;
    const list = batchByProduct.get(batch.product_id) || [];
    list.push(batch);
    batchByProduct.set(batch.product_id, list);
  }
  for (const { product, item } of products) {
    const productBatches = batchByProduct.get(product.id) || [];
    const lines = productBatches.length ? productBatches : [null];
    for (const batch of lines) {
      const expectedQuantity = Number(batch?.quantity_base || 0);
      manifest.push([product.id, item.id, Number(item.revision || 0), batch?.id || '', expectedQuantity]);
    }
  }

  const originalRange = XLSX.utils.decode_range(stocktakeSheet['!ref'] || 'A1:AR521');
  const originalDataLastRow = originalRange.e.r;
  const dataRowCount = Math.max(originalDataLastRow, manifest.length + 500);
  const lastDataRow = dataRowCount + 1;
  for (let row = 1; row <= dataRowCount; row += 1) {
    for (let column = 0; column < TEMPLATE_HEADERS.length; column += 1) {
      const address = XLSX.utils.encode_cell({ r: row, c: column });
      const cell = stocktakeSheet[address] as XLSX.CellObject | undefined;
      if (cell) {
        const cleared = { ...cell, t: 'z' as const };
        delete cleared.v;
        delete cleared.f;
        delete cleared.w;
        stocktakeSheet[address] = cleared;
      }
    }
    if (row > originalDataLastRow) {
      for (let column = 0; column < TEMPLATE_HEADERS.length; column += 1) {
        const address = XLSX.utils.encode_cell({ r: row, c: column });
        const templateCell = stocktakeSheet[XLSX.utils.encode_cell({ r: originalDataLastRow, c: column })] as XLSX.CellObject | undefined;
        if (templateCell?.s !== undefined) stocktakeSheet[address] = { t: 'z', s: templateCell.s };
      }
      if (stocktakeSheet['!rows']?.[originalDataLastRow]) {
        stocktakeSheet['!rows'][row] = { ...stocktakeSheet['!rows'][originalDataLastRow] };
      }
    }
  }
  const writeCell = (row: number, column: number, value: unknown) => {
    const address = XLSX.utils.encode_cell({ r: row, c: column });
    const cell = { ...(stocktakeSheet[address] as XLSX.CellObject | undefined) };
    delete cell.f;
    delete cell.w;
    if (value == null || value === '') {
      cell.t = 'z';
      delete cell.v;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      cell.t = 'n';
      cell.v = value;
    } else {
      cell.t = 's';
      cell.v = String(value);
    }
    stocktakeSheet[address] = cell;
  };
  let stocktakeRow = 1;
  for (const { product, item } of products) {
    const productBatches = batchByProduct.get(product.id) || [];
    for (const batch of productBatches.length ? productBatches : [null]) {
      const expectedQuantity = Number(batch?.quantity_base || 0);
      const values = [
        'Existing', productNameWithBrand(product), categoryNames.get(product.category_id || '') || '',
        product.item_type || 'medicine', product.dosage_form || '', product.generic_name || '', product.strength || '',
        product.base_unit || '', batch?.batch_no || '', batch?.manufacture_date || '', batch?.expiry_date || '',
        expectedQuantity, null, product.barcode || '', product.product_code || '', product.active_ingredient || '',
        product.nda_number || '', suppliers.find((supplier) => supplier.id === product.supplier_id)?.name || '',
        product.location || '', product.status || 'active', product.sell_unit || '', Number(product.sell_to_base || 1),
        product.purchase_unit || '', Number(product.purchase_to_base || 1), Number(product.sell_price || 0),
        Number(product.wholesale_price || 0), Number(product.pack_price || 0), Number(product.purchase_price || 0),
        Number(product.min_stock || 0), Number(product.max_stock || 0), product.reorder_unit || '',
        Number(product.reorder_to_base || 1), product.track_batch ? 'Yes' : 'No', product.track_expiry ? 'Yes' : 'No',
        product.track_manufacture_date ? 'Yes' : 'No', product.prescription ? 'Yes' : 'No',
        product.controlled ? 'Yes' : 'No', product.restrict_small_unit_sales ? 'Yes' : 'No',
        product.restrict_to_small_unit_sales ? 'Yes' : 'No',
        product.id, item.id, Number(item.revision || 0), batch?.id || '', expectedQuantity,
      ];
      values.forEach((value, column) => writeCell(stocktakeRow, column, value));
      writeCell(stocktakeRow, 0, 'Existing');
      stocktakeRow += 1;
    }
  }
  for (; stocktakeRow <= dataRowCount; stocktakeRow += 1) writeCell(stocktakeRow, 0, 'New');
  stocktakeSheet['!ref'] = `A1:AR${lastDataRow}`;
  stocktakeSheet['!autofilter'] = { ref: `A1:AR${lastDataRow}` };
  const columns = stocktakeSheet['!cols'] || [];
  for (let column = 39; column < 44; column += 1) columns[column] = { ...columns[column], wch: 0, hidden: true };
  stocktakeSheet['!cols'] = columns;

  const systemSheet = XLSX.utils.aoa_to_sheet([
    ['format_version', 4],
    ['stocktake_id', stocktake.id],
    ['import_id', importId],
    ['stocktake_reference', stocktake.reference || ''],
    [],
    ['product_id', 'stocktake_item_id', 'revision', 'batch_id', 'expected_quantity'],
    ...manifest,
  ]);
  if (workbook.Sheets._System) {
    delete workbook.Sheets._System;
    workbook.SheetNames = workbook.SheetNames.filter((name) => name !== '_System');
    if (workbook.Workbook?.Sheets) workbook.Workbook.Sheets = workbook.Workbook.Sheets.filter((sheet) => sheet.name !== '_System');
  }
  XLSX.utils.book_append_sheet(workbook, systemSheet, '_System');
  const hiddenBySheet = new Map((workbook.Workbook?.Sheets || []).map((sheet) => [sheet.name, sheet.Hidden || 0]));
  workbook.Workbook = {
    ...workbook.Workbook,
    Sheets: workbook.SheetNames.map((name) => ({ name, Hidden: name === '_System' ? 1 : hiddenBySheet.get(name) || 0 })),
  } as XLSX.WorkBook['Workbook'];
  const lists: WorkbookDropdownList[] = [
    { key: 'RowTypes', label: 'Row types', values: uniqueNames(listValues('RowTypes').concat(['Existing', 'New'])) },
    { key: 'Categories', label: 'Categories', values: uniqueNames(listValues('Categories').concat(categories.map((category) => category.name))), editable: true, capacity: 100 },
    { key: 'DosageForms', label: 'Dosage forms', values: uniqueNames(listValues('DosageForms').concat(DOSAGE_FORMS)), editable: true, capacity: 100 },
    { key: 'Suppliers', label: 'Suppliers', values: uniqueNames(suppliers.map((supplier) => supplier.name)), capacity: 100 },
    { key: 'ItemTypes', label: 'Item types', values: uniqueNames(listValues('ItemTypes').concat(ITEM_TYPE_OPTIONS)) },
    { key: 'Statuses', label: 'Product statuses', values: uniqueNames(listValues('Statuses').concat(PRODUCT_STATUS_OPTIONS)) },
    { key: 'YesNo', label: 'Yes / No', values: uniqueNames(listValues('YesNo').concat(YES_NO_OPTIONS)) },
    { key: 'ReorderUnits', label: 'Reorder units', values: uniqueNames(listValues('ReorderUnits').concat(REORDER_UNIT_OPTIONS)) },
  ];
  const dataLastRow = lastDataRow;
  const rules: WorkbookDropdownRule[] = [
    { sheetName: 'Stocktake', columnIndex: 0, listKey: 'RowTypes', firstRow: 2, lastRow: dataLastRow },
    { sheetName: 'Stocktake', columnIndex: 2, listKey: 'Categories', firstRow: 2, lastRow: dataLastRow, allowCustom: true },
    { sheetName: 'Stocktake', columnIndex: 3, listKey: 'ItemTypes', firstRow: 2, lastRow: dataLastRow },
    { sheetName: 'Stocktake', columnIndex: 4, listKey: 'DosageForms', firstRow: 2, lastRow: dataLastRow, allowCustom: true },
    { sheetName: 'Stocktake', columnIndex: 17, listKey: 'Suppliers', firstRow: 2, lastRow: dataLastRow },
    { sheetName: 'Stocktake', columnIndex: 19, listKey: 'Statuses', firstRow: 2, lastRow: dataLastRow },
    { sheetName: 'Stocktake', columnIndex: 30, listKey: 'ReorderUnits', firstRow: 2, lastRow: dataLastRow },
    ...[32, 33, 34, 35, 36, 37, 38].map((columnIndex) => ({
      sheetName: 'Stocktake', columnIndex, listKey: 'YesNo', firstRow: 2, lastRow: dataLastRow,
    })),
  ];
  const dropdownPlacement: WorkbookDropdownPlacement = {
    sheetName: 'Lists',
    startColumn: 0,
    startRow: 1,
    layout: 'horizontal',
    includeHeaderRow: false,
  };
  return { workbook, lists, rules, dropdownPlacement };
}

function parseLegacyStocktakeWorkbook(
  XLSX: typeof import('xlsx'),
  workbook: XLSX.WorkBook,
  expectedStocktakeId: string,
  existingCatalog: Product[] = [],
  existingSuppliers: Supplier[] = [],
): StocktakeWorkbookImport {
  const errors: string[] = [];
  const systemSheet = workbook.Sheets._System;
  const currentSheet = workbook.Sheets['Current Stock'];
  const newSheet = workbook.Sheets['New Products'];
  if (!systemSheet || !currentSheet || !newSheet) throw new Error('Use the stocktake workbook downloaded from this stocktake. The required Current Stock, New Products, or system information sheet is missing.');
  const currentHeaders = XLSX.utils.sheet_to_json<unknown[]>(currentSheet, { header: 1, defval: null, raw: true })[0] || [];
  const newHeaders = XLSX.utils.sheet_to_json<unknown[]>(newSheet, { header: 1, defval: null, raw: true })[0] || [];
  if (LEGACY_CURRENT_HEADERS.some((header, index) => currentHeaders[index] !== header)
    || NEW_HEADERS.some((header, index) => newHeaders[index] !== header)) {
    throw new Error('The workbook column titles or order have changed. Restore the downloaded column headings before uploading.');
  }

  const systemRows = XLSX.utils.sheet_to_json<unknown[]>(systemSheet, { header: 1, defval: null, raw: true });
  const system = new Map(systemRows.slice(0, 4).map((row) => [trim(row[0]), trim(row[1])]));
  if (system.get('format_version') !== '1' || system.get('stocktake_id') !== expectedStocktakeId) {
    throw new Error('This workbook was not generated for the open stocktake. Download a fresh template from this stocktake.');
  }
  const importId = system.get('import_id') || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)) {
    throw new Error('The workbook is missing its valid system import identifier. Download a fresh template.');
  }

  const manifestRows = systemRows.slice(6).filter((row) => trim(row[0]));
  const modeValue = trim(systemRows[3]?.[3]) || 'existing_products';
  if (modeValue !== 'existing_products' && modeValue !== 'new_products_only') {
    throw new Error('This workbook has an unknown template type. Download a fresh template.');
  }
  const mode: StocktakeWorkbookMode = modeValue;
  const manifestKeys = new Set(manifestRows.map((row) => `${trim(row[0])}|${trim(row[3])}`));
  const currentRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(currentSheet, { defval: null, raw: true });
  const actualKeys = new Set<string>();
  const grouped = new Map<string, StocktakeWorkbookImport['existingProducts'][number]>();
  const countedQuantityHeader = 'Counted stock in this batch (base units) — enter 0 if none';
  const countColumn = LEGACY_CURRENT_HEADERS.indexOf(countedQuantityHeader);
  if (mode === 'new_products_only' && (manifestRows.length || currentRows.length)) {
    errors.push('This is a New products only workbook. Do not add rows to Current Stock; existing stock will not be changed.');
  }
  if (mode === 'existing_products') currentRows.forEach((row, index) => {
    const rowNumber = index + 2;
    const productId = trim(row.__ProductId);
    const itemId = trim(row.__StocktakeItemId);
    const batchId = trim(row.__BatchId);
    if (!productId || !itemId) {
      errors.push(`Current Stock row ${rowNumber}: system product information is missing. Restore the downloaded template row.`);
      return;
    }
    const key = `${productId}|${batchId}`;
    if (actualKeys.has(key)) errors.push(`Current Stock row ${rowNumber}: this product/batch appears more than once.`);
    actualKeys.add(key);
    if (!manifestKeys.has(key)) errors.push(`Current Stock row ${rowNumber}: this row is not part of the downloaded stocktake. Restore the original row.`);
    const cell = currentSheet[XLSX.utils.encode_cell({ r: index + 1, c: countColumn })];
    if (cell?.f) errors.push(`Current Stock row ${rowNumber}: the counted quantity must be a typed number, not an Excel formula.`);
    const rawCount = row[countedQuantityHeader];
    const counted = rawCount == null || trim(rawCount) === '' ? null : Number(rawCount);
    if (counted === null || !Number.isFinite(counted) || counted < 0 || counted > 1_000_000_000) {
      errors.push(`Current Stock row ${rowNumber} (${trim(row[LEGACY_CURRENT_HEADERS[0]]) || 'unnamed product'}): enter a non-negative counted quantity in base units.`);
      return;
    }
    const expected = Number(row.__ExpectedBatchQuantity);
    const revision = Number(row.__ItemRevision);
    if (!Number.isFinite(expected) || expected < 0 || !Number.isInteger(revision) || revision < 0) {
      errors.push(`Current Stock row ${rowNumber}: system quantity or stocktake version is missing. Restore the downloaded template row.`);
      return;
    }
    let group = grouped.get(productId);
    if (!group) {
      group = { product_id: productId, stocktake_item_id: itemId, expected_revision: revision, batches: [] };
      grouped.set(productId, group);
    } else if (group.stocktake_item_id !== itemId || group.expected_revision !== revision) {
      errors.push(`Current Stock row ${rowNumber}: product rows do not belong to the same stocktake version.`);
      return;
    }
    group.batches.push({
      batch_id: batchId || null,
      expected_quantity: expected,
      counted_quantity: counted,
      ...(!batchId ? {
        batch_no: trim(row[LEGACY_CURRENT_HEADERS[8]]) || null,
        manufacture_date: excelDate(XLSX, row[LEGACY_CURRENT_HEADERS[9]]),
        expiry_date: excelDate(XLSX, row[LEGACY_CURRENT_HEADERS[10]]),
      } : {}),
    });
  });
  if (mode === 'existing_products') {
    for (const key of manifestKeys) {
      if (!actualKeys.has(key)) errors.push(`Current Stock is missing a downloaded product/batch row. Download a fresh template and keep all rows.`);
    }
  }

  const newRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(newSheet, { defval: null, raw: true });
  const productLots: Array<{ rowNumber: number; values: Record<string, unknown> }> = [];
  const numberFields = new Set(['sell_to_base', 'purchase_to_base', 'sell_price', 'wholesale_price', 'pack_price', 'purchase_price', 'min_stock', 'max_stock', 'reorder_to_base', 'initial_quantity']);
  const booleanFields = new Set(['track_batch', 'track_expiry', 'track_manufacture_date', 'prescription', 'controlled', 'restrict_small_unit_sales', 'restrict_to_small_unit_sales']);
  const normalizedCatalog = existingCatalog.map((product) => `${normalize(product.name)}|${normalize(product.strength)}`);
  const identitiesByCode = new Map(existingCatalog.filter((product) => normalize(product.product_code)).map((product) => [normalize(product.product_code), 'existing']));
  const identitiesByBarcode = new Map(existingCatalog.filter((product) => normalize(product.barcode)).map((product) => [normalize(product.barcode), 'existing']));
  newRows.forEach((raw, index) => {
    const rowNumber = index + 2;
    const values = Object.fromEntries(NEW_HEADERS.map((header, column) => [NEW_KEYS[column], raw[header]]));
    if (Object.values(values).every((value) => value == null || trim(value) === '')) return;
    values.__missingOptionalFields = OPTIONAL_NEW_FIELDS
      .filter(({ key }) => values[key] == null || trim(values[key]) === '')
      .map(({ key }) => key);
    for (let column = 0; column < NEW_HEADERS.length; column += 1) {
      const cell = newSheet[XLSX.utils.encode_cell({ r: index + 1, c: column })];
      if (cell?.f) errors.push(`New Products row ${rowNumber}: ${NEW_HEADERS[column]} must be typed directly, not entered as an Excel formula.`);
    }
    const productName = splitProductNameAndBrand(values.name);
    values.name = productName.name;
    if (productName.brand_name) values.brand_name = productName.brand_name;
    if (!trim(values.name)) {
      errors.push(`New Products row ${rowNumber}: enter a product name, or clear this unused row.`);
      return;
    }
    for (const key of booleanFields) {
      const value = values[key];
      if (value == null || trim(value) === '') {
        values[key] = key === 'track_batch' || key === 'track_expiry' || key === 'track_manufacture_date'
          ? normalize(values.item_type || 'medicine') !== 'device' && normalize(values.item_type || 'medicine') !== 'other'
          : false;
      } else if (['yes', 'y', 'true', '1'].includes(normalize(value))) values[key] = true;
      else if (['no', 'n', 'false', '0'].includes(normalize(value))) values[key] = false;
      else errors.push(`New Products row ${rowNumber}: ${NEW_HEADERS[NEW_KEYS.indexOf(key)]} must be Yes or No.`);
    }
    for (const key of numberFields) {
      const required = ['sell_to_base', 'purchase_to_base', 'initial_quantity'].includes(key);
      if (values[key] == null || trim(values[key]) === '') {
        if (required) errors.push(`New Products row ${rowNumber}: ${NEW_HEADERS[NEW_KEYS.indexOf(key)]} is required.`);
        values[key] = key === 'sell_price' ? 0 : null;
        continue;
      }
      const cellColumn = NEW_KEYS.indexOf(key);
      const cell = newSheet[XLSX.utils.encode_cell({ r: index + 1, c: cellColumn })];
      if (cell?.f) errors.push(`New Products row ${rowNumber}: ${NEW_HEADERS[cellColumn]} must be a typed value, not an Excel formula.`);
      const parsed = Number(values[key]);
      if (!Number.isFinite(parsed) || parsed < 0) errors.push(`New Products row ${rowNumber}: ${NEW_HEADERS[NEW_KEYS.indexOf(key)]} must be a non-negative number.`);
      else values[key] = parsed;
    }
    for (const key of ['name', 'base_unit', 'sell_unit', 'purchase_unit']) {
      if (!trim(values[key])) errors.push(`New Products row ${rowNumber}: ${NEW_HEADERS[NEW_KEYS.indexOf(key)]} is required.`);
    }
    if (Number(values.sell_to_base) <= 0) errors.push(`New Products row ${rowNumber}: stock units in 1 selling unit must be greater than 0.`);
    if (Number(values.purchase_to_base) <= 0) errors.push(`New Products row ${rowNumber}: stock units in 1 purchase unit must be greater than 0.`);
    if (normalize(values.base_unit) === normalize(values.sell_unit) && Number(values.sell_to_base) !== 1) errors.push(`New Products row ${rowNumber}: when the selling unit matches the smallest stock unit, the conversion must be 1.`);
    if (normalize(values.base_unit) === normalize(values.purchase_unit) && Number(values.purchase_to_base) !== 1) errors.push(`New Products row ${rowNumber}: when the purchase unit matches the smallest stock unit, the conversion must be 1.`);
    values.manufacture_date = excelDate(XLSX, values.manufacture_date);
    values.expiry_date = excelDate(XLSX, values.expiry_date);
    for (const key of ['manufacture_date', 'expiry_date']) {
      const date = values[key];
      if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))
        || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date)) {
        errors.push(`New Products row ${rowNumber}: ${NEW_HEADERS[NEW_KEYS.indexOf(key)]} must be a valid YYYY-MM-DD date.`);
      }
    }
    if (!trim(values.item_type)) values.item_type = 'medicine';
    if (!trim(values.status)) values.status = 'active';
    if (normalize(values.status) === 'active') values.status = 'active';
    if (normalize(values.status) === 'inactive') values.status = 'inactive';
    if (normalize(values.status) === 'discontinued') values.status = 'discontinued';
    if (normalize(values.item_type)) values.item_type = normalize(values.item_type);
    if (!['medicine', 'supply', 'device', 'cosmetic', 'other'].includes(String(values.item_type))) errors.push(`New Products row ${rowNumber}: choose medicine, supply, device, cosmetic, or other for Item type.`);
    if (!['active', 'inactive', 'discontinued'].includes(String(values.status))) errors.push(`New Products row ${rowNumber}: choose active, inactive, or discontinued for Product status.`);
    const rawReorderUnit = normalize(values.reorder_unit);
    let reorderUnit = trim(values.reorder_unit);
    if (rawReorderUnit === 'stock' || rawReorderUnit === 'smallest' || rawReorderUnit === 'base') {
      reorderUnit = trim(values.base_unit);
    } else if (rawReorderUnit === 'selling' || rawReorderUnit === 'sell' || rawReorderUnit === 'customer') {
      reorderUnit = trim(values.sell_unit);
    } else if (rawReorderUnit === 'purchase' || rawReorderUnit === 'buying' || rawReorderUnit === 'supplier') {
      reorderUnit = trim(values.purchase_unit);
    }
    if (!reorderUnit) reorderUnit = trim(values.purchase_unit);
    const reorderUnitMatch = [values.base_unit, values.sell_unit, values.purchase_unit].find((unit) => normalize(unit) === normalize(reorderUnit));
    if (!reorderUnitMatch) {
      errors.push(`New Products row ${rowNumber}: reorder pack unit must match the smallest stock unit, selling unit, or purchase unit.`);
    }
    values.reorder_unit = reorderUnitMatch || reorderUnit;
    if (values.reorder_to_base == null || trim(values.reorder_to_base) === '') {
      values.reorder_to_base = normalize(reorderUnit) === normalize(values.base_unit) ? 1
        : normalize(reorderUnit) === normalize(values.sell_unit) ? Number(values.sell_to_base)
          : Number(values.purchase_to_base);
    }
    if (!(Number(values.reorder_to_base) > 0)) errors.push(`New Products row ${rowNumber}: stock units in 1 reorder pack must be greater than 0.`);
    if (Number(values.max_stock || 0) > 0 && Number(values.max_stock) < Number(values.min_stock || 0)) errors.push(`New Products row ${rowNumber}: maximum stock must be at least minimum stock.`);
    if (values.restrict_small_unit_sales === true && values.restrict_to_small_unit_sales === true) errors.push(`New Products row ${rowNumber}: choose only one sale-unit restriction.`);
    if (values.restrict_small_unit_sales === true && Number(values.sell_to_base) <= 1 && Number(values.purchase_to_base) <= 1) errors.push(`New Products row ${rowNumber}: configure a larger selling or purchase unit before restricting sales to larger units.`);
    const identity = `${normalize(values.name)}|${normalize(values.strength)}`;
    if (normalizedCatalog.includes(identity)) errors.push(`New Products row ${rowNumber}: this product name and strength already exist. Use the existing Current Stock row instead.`);
    const code = normalize(values.product_code);
    if (code && identitiesByCode.has(code) && identitiesByCode.get(code) !== identity) errors.push(`New Products row ${rowNumber}: product code / SKU is already in use by another product.`);
    if (code) identitiesByCode.set(code, identity);
    const barcode = normalize(values.barcode);
    if (barcode && identitiesByBarcode.has(barcode) && identitiesByBarcode.get(barcode) !== identity) errors.push(`New Products row ${rowNumber}: barcode is already in use by another product.`);
    if (barcode) identitiesByBarcode.set(barcode, identity);
    const supplier = normalize(values.supplier);
    if (supplier && !existingSuppliers.some((entry) => normalize(entry.name) === supplier)) errors.push(`New Products row ${rowNumber}: usual supplier must match an existing supplier, or be left blank.`);
    const quantity = Number(values.initial_quantity);
    if (quantity > 0 && !trim(values.batch_no)) errors.push(`New Products row ${rowNumber}: batch / lot number is required.`);
    if (quantity > 0 && values.track_manufacture_date === true && !values.manufacture_date) errors.push(`New Products row ${rowNumber}: manufactured date is required when tracked and opening stock is above 0.`);
    if (quantity > 0 && !values.expiry_date) errors.push(`New Products row ${rowNumber}: expiry date is required when opening stock is above 0.`);
    if (values.manufacture_date && values.expiry_date && String(values.expiry_date) <= String(values.manufacture_date)) errors.push(`New Products row ${rowNumber}: expiry date must be after manufactured date.`);
    values.__source_row = rowNumber;
    productLots.push({ rowNumber, values });
  });
  const productGroups = new Map<string, { first: Record<string, unknown>; lots: Array<Record<string, unknown>>; batchNos: Set<string> }>();
  for (const { rowNumber, values } of productLots) {
    const identity = `${normalize(values.name)}|${normalize(values.strength)}`;
    const group = productGroups.get(identity);
    const lot = {
      initial_quantity: values.initial_quantity,
      batch_no: values.batch_no,
      manufacture_date: values.manufacture_date,
      expiry_date: values.expiry_date,
    };
    if (!group) {
      productGroups.set(identity, { first: values, lots: [lot], batchNos: new Set([normalize(values.batch_no)]) });
      continue;
    }
    const comparable = (record: Record<string, unknown>) => Object.fromEntries(Object.entries(record)
      .filter(([key]) => !['initial_quantity', 'batch_no', 'manufacture_date', 'expiry_date', '__missingOptionalFields', '__source_row'].includes(key)));
    if (JSON.stringify(comparable(group.first)) !== JSON.stringify(comparable(values))) {
      errors.push(`New Products row ${rowNumber}: repeat the same product details on every batch row for this product.`);
      continue;
    }
    const batchNo = normalize(values.batch_no);
    if (batchNo && group.batchNos.has(batchNo)) errors.push(`New Products row ${rowNumber}: this batch / lot number is repeated for the same product.`);
    group.batchNos.add(batchNo);
    group.lots.push(lot);
  }
  const optionalFieldCounts = new Map<string, number>();
  const products: Array<Record<string, unknown>> = [...productGroups.values()].map(({ first, lots }) => {
    const missingFields = Array.isArray(first.__missingOptionalFields) ? first.__missingOptionalFields as string[] : [];
    for (const field of missingFields) optionalFieldCounts.set(field, (optionalFieldCounts.get(field) || 0) + 1);
    const product = { ...first };
    delete product.__missingOptionalFields;
    return {
      ...product,
      initial_quantity: lots.reduce((total, lot) => total + Number(lot.initial_quantity || 0), 0),
      lots,
    };
  });
  const optionalFieldsMissing = OPTIONAL_NEW_FIELDS.flatMap(({ key, label }) => {
    const productCount = optionalFieldCounts.get(key) || 0;
    return productCount ? [{ field: key, label, productCount }] : [];
  });
  if (mode === 'new_products_only' && !products.length) {
    errors.push('New Products: enter at least one product and its opening counted quantity.');
  }
  return {
    importId,
    mode,
    unresolvedExistingRows: [],
    existingProducts: [...grouped.values()],
    newProducts: products,
    optionalFieldsMissing,
    errors,
    existingProductCount: grouped.size,
    newProductCount: products.length,
  };
}

const FLEXIBLE_HEADER_ALIASES: Record<string, string[]> = {
  row_type: ['row type', 'record type', 'existing or new', 'existing new'],
  product_id: ['product id', 'productid', 'system product id'],
  stocktake_item_id: ['stocktake item id', 'stocktakeitemid', 'stocktake row id'],
  revision: ['item revision', 'itemrevision', 'stocktake revision'],
  batch_id: ['batch id', 'batchid', 'system batch id'],
  expected_quantity: ['expected batch quantity', 'system batch quantity', 'expected quantity', 'expectedquantity'],
  name: ['product name and brand', 'product / brand name', 'product name', 'medicine name', 'drug name', 'item and pack size', 'item and package size', 'item name', 'description', 'product', 'name'],
  brand_name: ['brand name', 'brand'],
  generic_name: ['generic name', 'generic'],
  active_ingredient: ['active ingredient', 'ingredient'],
  strength: ['strength size', 'strength', 'size'],
  dosage_form: ['dosage form', 'form'],
  category: ['category name', 'category'],
  item_type: ['item type', 'product type'],
  barcode: ['barcode', 'ean', 'upc'],
  product_code: ['product code sku', 'product code', 'sku', 'item code', 'stock code'],
  nda_number: ['nda unbs number', 'nda number', 'unbs number', 'registration number'],
  supplier: ['usual supplier name', 'supplier name', 'supplier'],
  location: ['shelf location', 'location', 'shelf'],
  status: ['product status', 'status'],
  base_unit: ['smallest stock unit', 'smallest unit', 'base unit', 'stock unit', 'unit'],
  sell_unit: ['unit sold to customer', 'selling unit', 'sell unit'],
  sell_to_base: ['stock units in 1 selling unit', 'stock units per selling unit', 'selling unit conversion', 'sell to base'],
  purchase_unit: ['unit bought from supplier', 'purchase unit', 'buying unit'],
  purchase_to_base: ['stock units in 1 purchase unit', 'stock units per purchase unit', 'purchase unit conversion', 'purchase to base'],
  sell_price: ['selling price per selling unit', 'selling price', 'sell price', 'retail price'],
  wholesale_price: ['wholesale selling price', 'wholesale price'],
  pack_price: ['price per purchase pack', 'purchase pack price', 'pack price'],
  purchase_price: ['last cost per smallest stock unit', 'purchase price per stock unit', 'last cost', 'purchase price', 'unit cost'],
  min_stock: ['minimum stock smallest stock units', 'minimum stock level', 'minimum stock', 'min stock level', 'min stock', 'minimum quantity', 'min qty'],
  max_stock: ['maximum stock smallest stock units', 'maximum stock level', 'maximum stock', 'max stock level', 'max stock', 'maximum quantity', 'max qty'],
  reorder_unit: ['reorder pack unit', 'reorder unit'],
  reorder_to_base: ['stock units in 1 reorder pack', 'stock units per reorder pack', 'reorder pack conversion'],
  track_batch: ['track batch lot number', 'track batch number', 'track batch', 'batch tracked'],
  track_expiry: ['track expiry date', 'track expiry', 'expiry tracked'],
  track_manufacture_date: ['track manufactured date', 'track manufacture date', 'manufacture date tracked'],
  prescription: ['prescription only', 'prescription required', 'prescription'],
  controlled: ['controlled scheduled medicine', 'controlled medicine', 'scheduled medicine', 'controlled'],
  restrict_small_unit_sales: ['restrict sales to larger units', 'restrict smaller unit sales'],
  restrict_to_small_unit_sales: ['restrict sales to smaller units', 'restrict to small unit sales'],
  batch_no: ['batch lot number', 'batch lot no', 'batch number', 'batch no', 'lot number', 'lot no', 'batch'],
  manufacture_date: ['manufactured date', 'manufacture date', 'manufacturing date', 'mfg date'],
  expiry_date: ['expiry date', 'expiration date', 'expiry', 'expiration', 'exp date'],
  system_stock: ['system stock', 'current stock', 'book stock', 'expected stock', 'system quantity', 'system qty', 'current quantity', 'current qty'],
  counted_quantity: ['counted quantity', 'counted qty', 'qty counted', 'count qty', 'quantity counted', 'physical count', 'physical quantity', 'physical qty', 'counted stock', 'counted stock quantity', 'actual quantity', 'actual qty', 'actual stock', 'counted on hand', 'counted on hand qty', 'on hand quantity', 'on hand', 'opening quantity', 'opening qty', 'opening stock'],
};

const STOCKTAKE_HEADER_LOOKUP = new Map<string, string>(
  Object.entries(FLEXIBLE_HEADER_ALIASES).flatMap(([field, aliases]) =>
    aliases.map((alias) => [normalizeWorkbookHeader(alias), field] as [string, string])),
);

const FLEXIBLE_TEMPLATE_COLUMNS: Record<string, number> = {
  row_type: 0, name: 1, category: 2, item_type: 3, dosage_form: 4, generic_name: 5, strength: 6,
  base_unit: 7, batch_no: 8, manufacture_date: 9, expiry_date: 10, system_stock: 11,
  counted_quantity: 12, barcode: 13, product_code: 14, active_ingredient: 15, nda_number: 16,
  supplier: 17, location: 18, status: 19, sell_unit: 20, sell_to_base: 21, purchase_unit: 22,
  purchase_to_base: 23, sell_price: 24, wholesale_price: 25, pack_price: 26, purchase_price: 27,
  min_stock: 28, max_stock: 29, reorder_unit: 30, reorder_to_base: 31, track_batch: 32,
  track_expiry: 33, track_manufacture_date: 34, prescription: 35, controlled: 36,
  restrict_small_unit_sales: 37, restrict_to_small_unit_sales: 38, product_id: 39,
  stocktake_item_id: 40, revision: 41, batch_id: 42, expected_quantity: 43,
};

function normalizeWorkbookHeader(value: unknown) {
  return trim(value).toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[–—]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stocktakeWorkbookHeaderField(value: unknown) {
  return STOCKTAKE_HEADER_LOOKUP.get(normalizeWorkbookHeader(value));
}

function flexibleHeaderColumns(headers: unknown[]) {
  const columns = new Map<string, number>();
  const duplicateFields = new Set<string>();
  let genericQuantityColumn: number | null = null;
  headers.forEach((header, index) => {
    const normalized = normalizeWorkbookHeader(header);
    if (normalized === 'quantity') {
      genericQuantityColumn = index;
      return;
    }
    const field = stocktakeWorkbookHeaderField(header);
    if (!field) return;
    if (columns.has(field)) duplicateFields.add(field);
    else columns.set(field, index);
  });
  if (!columns.has('counted_quantity') && genericQuantityColumn != null
    && (columns.has('row_type') || columns.has('system_stock'))) {
    columns.set('counted_quantity', genericQuantityColumn);
  }
  return { columns, duplicateFields };
}

function parseFlexibleStocktakeWorkbook(
  XLSX: typeof import('xlsx'),
  workbook: XLSX.WorkBook,
  expectedStocktakeId: string,
  existingCatalog: Product[],
  existingSuppliers: Supplier[],
  options: StocktakeWorkbookParseOptions,
): StocktakeWorkbookImport {
  const stocktakeProducts = options.stocktakeProducts || [];
  const stocktakeBatches = (options.stocktakeBatches || []).filter((batch) => batch.status === 'active');
  if (!stocktakeProducts.length) {
    throw new Error('The current stocktake product list is needed to safely match this workbook. Reload the open stocktake and upload it again.');
  }
  const importId = trim(options.importId);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)) {
    throw new Error('A valid import identifier could not be prepared for this workbook. Try uploading it again.');
  }

  const candidates: Array<{
    sheetName: string;
    headerRow: number;
    rows: unknown[][];
    columns: Map<string, number>;
    score: number;
  }> = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, raw: true, blankrows: true });
    for (let headerRow = 0; headerRow < Math.min(rows.length, 25); headerRow += 1) {
      const { columns, duplicateFields } = flexibleHeaderColumns(rows[headerRow] || []);
      if (duplicateFields.has('name') || duplicateFields.has('counted_quantity')) continue;
      const hasIdentity = columns.has('name') || columns.has('product_id') || columns.has('product_code') || columns.has('barcode');
      if (!hasIdentity || !columns.has('counted_quantity')) continue;
      candidates.push({
        sheetName,
        headerRow,
        rows,
        columns,
        score: columns.size + (columns.has('row_type') ? 3 : 0) + (columns.has('system_stock') ? 2 : 0),
      });
    }
  }
  candidates.sort((left, right) => right.score - left.score || left.headerRow - right.headerRow);
  const chosen = candidates[0];
  if (!chosen) {
    throw new Error('No worksheet has a recognizable product identifier and counted/on-hand quantity heading. Add columns such as Product name and Counted quantity, then upload again.');
  }
  if (candidates.some((candidate, index) => index > 0 && candidate.score === chosen.score && candidate.sheetName !== chosen.sheetName)) {
    throw new Error('More than one worksheet contains a matching stock table. Keep the stocktake data in one worksheet and upload it again.');
  }

  const sourceValue = (row: unknown[], field: string) => {
    const column = chosen.columns.get(field);
    return column == null ? null : row[column] ?? null;
  };
  const catalogById = new Map(existingCatalog.map((product) => [product.id, product]));
  const currentByProductId = new Map(stocktakeProducts.map((entry) => [entry.product.id, entry]));
  const activeBatchesByProduct = new Map<string, Batch[]>();
  for (const batch of stocktakeBatches) {
    const productBatches = activeBatchesByProduct.get(batch.product_id) || [];
    productBatches.push(batch);
    activeBatchesByProduct.set(batch.product_id, productBatches);
  }
  const findProduct = (row: unknown[]): { product?: Product; error?: string } => {
    const productId = trim(sourceValue(row, 'product_id'));
    const code = normalize(sourceValue(row, 'product_code'));
    const barcode = normalize(sourceValue(row, 'barcode'));
    const validateIdentifiers = (product: Product) => {
      if (code && normalize(product.product_code) && normalize(product.product_code) !== code) {
        return { error: 'The product code does not match the identified product.' };
      }
      if (barcode && normalize(product.barcode) && normalize(product.barcode) !== barcode) {
        return { error: 'The barcode does not match the identified product.' };
      }
      return { product };
    };
    if (productId) {
      const byId = catalogById.get(productId);
      if (!byId) return { error: 'The product ID does not match a product in this pharmacy.' };
      return validateIdentifiers(byId);
    }
    const codeMatches = code ? existingCatalog.filter((product) => normalize(product.product_code) === code) : [];
    const barcodeMatches = barcode ? existingCatalog.filter((product) => normalize(product.barcode) === barcode) : [];
    if (codeMatches.length > 1 || barcodeMatches.length > 1) {
      return { error: 'The product code or barcode matches more than one product.' };
    }
    if (codeMatches.length && barcodeMatches.length && codeMatches[0].id !== barcodeMatches[0].id) {
      return { error: 'The product code and barcode identify different products.' };
    }
    if (codeMatches.length || barcodeMatches.length) {
      return validateIdentifiers(codeMatches[0] || barcodeMatches[0]);
    }

    let name = trim(sourceValue(row, 'name'));
    const brand = trim(sourceValue(row, 'brand_name'));
    if (brand && !normalize(name).includes(normalize(brand))) name = `${name} (${brand})`;
    const strength = normalize(sourceValue(row, 'strength'));
    if (!name) return { product: undefined };
    const normalizedName = normalize(name);
    const matches = existingCatalog.filter((product) => {
      const nameMatches = normalize(productNameWithBrand(product)) === normalizedName
        || normalize(productDisplayName(product)) === normalizedName
        || (!brand && normalize(product.name) === normalizedName);
      if (!nameMatches) return false;
      if (strength && normalize(product.strength) !== strength) return false;
      if (brand && normalize(product.brand_name) !== normalize(brand)) return false;
      if (code && normalize(product.product_code) && normalize(product.product_code) !== code) return false;
      if (barcode && normalize(product.barcode) && normalize(product.barcode) !== barcode) return false;
      return true;
    });
    if (matches.length > 1) return { error: 'The product name matches multiple products. Add a product code, barcode, or strength to identify it.' };
    if (matches.length === 1) return { product: matches[0] };
    return { product: undefined };
  };

  const mappedRows: Array<{ sourceRow: number; values: unknown[]; rowType: 'existing' | 'new'; productId: string | null; batch: Batch | null }> = [];
  const unresolvedExistingRows: StocktakeWorkbookImport['unresolvedExistingRows'] = [];
  const errors: string[] = [];
  const seenExistingRows = new Set<string>();
  const manifestRows: unknown[][] = [];
  const manifestKeys = new Set<string>();
  for (const { product, item } of stocktakeProducts) {
    const productBatches = activeBatchesByProduct.get(product.id) || [];
    const lines: Array<Batch | null> = productBatches.length ? productBatches : [null];
    for (const batch of lines) {
      const key = `${product.id}|${batch?.id || ''}`;
      manifestKeys.add(key);
      manifestRows.push([product.id, item.id, Number(item.revision || 0), batch?.id || '', Number(batch?.quantity_base || 0)]);
    }
  }

  let hasNewProductRows = false;
  let enteredExistingCount = 0;
  for (let sourceRow = chosen.headerRow + 1; sourceRow < chosen.rows.length; sourceRow += 1) {
    const row = chosen.rows[sourceRow] || [];
    const sourceSheet = workbook.Sheets[chosen.sheetName];
    const hasMappedData = [...chosen.columns.values()].some((column) => {
      const cell = sourceSheet?.[XLSX.utils.encode_cell({ r: sourceRow, c: column })] as XLSX.CellObject | undefined;
      return !!cell?.f || (row[column] != null && trim(row[column]) !== '');
    });
    if (!hasMappedData) continue;
    const sourceExcelRow = sourceRow + 1;
    for (const [field, column] of chosen.columns.entries()) {
      const address = XLSX.utils.encode_cell({ r: sourceRow, c: column });
      if ((workbook.Sheets[chosen.sheetName]?.[address] as XLSX.CellObject | undefined)?.f) {
        errors.push(`${chosen.sheetName} row ${sourceExcelRow}: ${field.replace(/_/g, ' ')} must be entered as a typed value, not an Excel formula.`);
      }
    }
    const productMatch = findProduct(row);
    if (productMatch.error) errors.push(`${chosen.sheetName} row ${sourceExcelRow}: ${productMatch.error}`);
    const matchedProduct = productMatch.product;
    const rawRowType = normalize(sourceValue(row, 'row_type'));
    let rowType: 'existing' | 'new';
    const matchedStocktakeEntry = matchedProduct ? currentByProductId.get(matchedProduct.id) : undefined;
    if (matchedStocktakeEntry) {
      rowType = 'existing';
      if (rawRowType && rawRowType !== 'existing' && !rawRowType.startsWith('existing ')) {
        // Product identity is stronger than a stale or generic New label.
        // This prevents an existing catalog item from being recreated.
      }
    } else if (matchedProduct) {
      if (rawRowType === 'existing' || rawRowType.startsWith('existing ')) {
        rowType = 'existing';
      } else {
        rowType = 'new';
        if (rawRowType === 'new' || rawRowType.startsWith('new ')) {
          errors.push(`${chosen.sheetName} row ${sourceExcelRow}: ${productDisplayName(matchedProduct)} already exists in the catalog but is not part of this open stocktake. Match it to an existing stocktake row or leave it out; do not recreate it as a new product.`);
        }
      }
    } else if (!rawRowType) {
      rowType = 'new';
    } else if (rawRowType === 'existing' || rawRowType.startsWith('existing ')) {
      rowType = 'existing';
    } else if (rawRowType === 'new' || rawRowType.startsWith('new ')) {
      rowType = 'new';
    } else {
      errors.push(`${chosen.sheetName} row ${sourceExcelRow}: Row type must be Existing or New.`);
      rowType = 'new';
    }
    const templateValues = Array<unknown>(TEMPLATE_HEADERS.length).fill(null);
    templateValues[0] = rowType === 'existing' ? 'Existing' : 'New';
    for (const [field, templateColumn] of Object.entries(FLEXIBLE_TEMPLATE_COLUMNS)) {
      if (['row_type', 'product_id', 'stocktake_item_id', 'revision', 'batch_id', 'expected_quantity'].includes(field)) continue;
      const source = sourceValue(row, field);
      if (source != null) templateValues[templateColumn] = source;
    }
    const rawName = trim(sourceValue(row, 'name'));
    const rawBrand = trim(sourceValue(row, 'brand_name'));
    if (rawName && rawBrand && !normalize(rawName).includes(normalize(rawBrand))) {
      templateValues[1] = `${rawName} (${rawBrand})`;
    }
    if (rowType === 'existing') {
      if (!matchedProduct) {
        const rawCount = sourceValue(row, 'counted_quantity');
        const counted = rawCount == null || trim(rawCount) === '' ? null : Number(rawCount);
        unresolvedExistingRows.push({
          source_row: sourceExcelRow,
          name: trim(sourceValue(row, 'name')) || trim(sourceValue(row, 'brand_name')),
          code: trim(sourceValue(row, 'product_code')),
          barcode: trim(sourceValue(row, 'barcode')),
          strength: trim(sourceValue(row, 'strength')),
          batch_no: trim(sourceValue(row, 'batch_no')),
          counted_quantity: Number.isFinite(counted) ? counted : null,
          dosage_form: trim(sourceValue(row, 'dosage_form')),
          base_unit: trim(sourceValue(row, 'base_unit')),
          sell_unit: trim(sourceValue(row, 'sell_unit')),
          purchase_unit: trim(sourceValue(row, 'purchase_unit')),
          manufacture_date: trim(sourceValue(row, 'manufacture_date')),
          expiry_date: trim(sourceValue(row, 'expiry_date')),
        });
      } else {
        const stocktakeEntry = currentByProductId.get(matchedProduct.id);
        if (!stocktakeEntry) {
          errors.push(`${chosen.sheetName} row ${sourceExcelRow}: ${productDisplayName(matchedProduct)} is not part of this open stocktake.`);
        } else {
          const productBatches = activeBatchesByProduct.get(matchedProduct.id) || [];
          const requestedBatchId = trim(sourceValue(row, 'batch_id'));
          const requestedBatchNo = normalize(sourceValue(row, 'batch_no'));
          let batch: Batch | null = null;
          if (requestedBatchId) {
            batch = productBatches.find((candidate) => candidate.id === requestedBatchId) || null;
            if (!batch) errors.push(`${chosen.sheetName} row ${sourceExcelRow}: the batch ID does not belong to this product's active stock.`);
            else if (requestedBatchNo && normalize(batch.batch_no) !== requestedBatchNo) {
              errors.push(`${chosen.sheetName} row ${sourceExcelRow}: the batch ID and batch/lot number do not identify the same batch.`);
            }
          } else if (requestedBatchNo) {
            const batchMatches = productBatches.filter((candidate) => normalize(candidate.batch_no) === requestedBatchNo);
            if (batchMatches.length === 1) batch = batchMatches[0];
            else errors.push(`${chosen.sheetName} row ${sourceExcelRow}: the batch/lot number does not identify one active batch for this product.`);
          } else if (productBatches.length === 1) batch = productBatches[0];
          else if (productBatches.length > 1) {
            errors.push(`${chosen.sheetName} row ${sourceExcelRow}: this product has multiple active batches. Add a batch/lot number to count each batch separately.`);
          }
          const key = `${matchedProduct.id}|${batch?.id || ''}`;
          if (seenExistingRows.has(key)) errors.push(`${chosen.sheetName} row ${sourceExcelRow}: this product/batch is listed more than once.`);
          seenExistingRows.add(key);
          const expected = Number(batch?.quantity_base || 0);
          const systemStock = sourceValue(row, 'system_stock');
          if (systemStock != null && trim(systemStock) !== '' && Number(systemStock) !== expected) {
            errors.push(`${chosen.sheetName} row ${sourceExcelRow}: System stock does not match the current on-hand quantity for this batch.`);
          }
          templateValues[1] = productNameWithBrand(matchedProduct);
          templateValues[6] = matchedProduct.strength;
          templateValues[7] = matchedProduct.base_unit;
          templateValues[11] = systemStock == null || trim(systemStock) === '' ? expected : systemStock;
          templateValues[39] = matchedProduct.id;
          templateValues[40] = stocktakeEntry.item.id;
          templateValues[41] = Number(stocktakeEntry.item.revision || 0);
          templateValues[42] = batch?.id || '';
          templateValues[43] = expected;
          if (sourceValue(row, 'counted_quantity') != null && trim(sourceValue(row, 'counted_quantity')) !== '') enteredExistingCount += 1;
          mappedRows.push({ sourceRow, values: templateValues, rowType, productId: matchedProduct.id, batch });
          continue;
        }
      }
      mappedRows.push({ sourceRow, values: templateValues, rowType, productId: matchedProduct?.id || null, batch: null });
      continue;
    }
    hasNewProductRows = true;
    if (matchedProduct && rowType === 'new') {
      errors.push(`${chosen.sheetName} row ${sourceExcelRow}: this product already exists. Use Existing and include its count, or correct the product identifiers.`);
    }
    mappedRows.push({ sourceRow, values: templateValues, rowType, productId: matchedProduct?.id || null, batch: null });
  }

  if (!mappedRows.length) errors.push(`${chosen.sheetName}: no stocktake rows were found below the headings.`);
  const mode: StocktakeWorkbookMode = enteredExistingCount === 0 && hasNewProductRows ? 'new_products_only' : 'existing_products';
  if (mode === 'existing_products') {
    for (const key of manifestKeys) {
      if (!seenExistingRows.has(key)) errors.push(`${chosen.sheetName}: a product/batch from the open stocktake is missing. Include every existing batch row and its counted quantity.`);
    }
  }

  const outputRows: unknown[][] = [TEMPLATE_HEADERS];
  const headerRowOffset = chosen.headerRow;
  for (const entry of mappedRows) {
    if (mode === 'new_products_only' && entry.rowType === 'existing') continue;
    const outputRow = entry.sourceRow - headerRowOffset;
    while (outputRows.length <= outputRow) outputRows.push([]);
    outputRows[outputRow] = entry.values;
  }
  const generatedWorkbook = XLSX.utils.book_new();
  const stocktakeSheet = XLSX.utils.aoa_to_sheet(outputRows);
  stocktakeSheet['!ref'] = `A1:AR${Math.max(1, outputRows.length)}`;
  const systemRows: unknown[][] = [
    ['format_version', '4'],
    ['stocktake_id', expectedStocktakeId],
    ['import_id', importId],
    ['stocktake_reference', '', 'import_mode', mode],
    [],
    ['product_id', 'stocktake_item_id', 'revision', 'batch_id', 'expected_quantity'],
    ...(mode === 'new_products_only' ? [] : manifestRows),
  ];
  XLSX.utils.book_append_sheet(generatedWorkbook, stocktakeSheet, 'Stocktake');
  XLSX.utils.book_append_sheet(generatedWorkbook, XLSX.utils.aoa_to_sheet(systemRows), '_System');
  const parsed = parseSuppliedTemplateStocktakeWorkbook(XLSX, generatedWorkbook, expectedStocktakeId, existingCatalog, existingSuppliers);
  const translatedErrors = parsed.errors.map((error) => error
    .replace(/Stocktake worksheet row (\d+)/g, (_, rowNumber: string) => `${chosen.sheetName} row ${Number(rowNumber) + headerRowOffset}`));
  return {
    ...parsed,
    importId,
    mode,
    unresolvedExistingRows,
    existingProducts: mode === 'new_products_only' ? [] : parsed.existingProducts,
    errors: [...errors, ...translatedErrors].filter((error) =>
      !/could not be matched|open stocktake is missing|product\/batch from the open stocktake is missing|missing a downloaded product\/batch/i.test(error)),
    existingProductCount: mode === 'new_products_only' ? 0 : parsed.existingProductCount,
  };
}

export function parseStocktakeWorkbook(
  XLSX: typeof import('xlsx'),
  workbook: XLSX.WorkBook,
  expectedStocktakeId: string,
  existingCatalog: Product[] = [],
  existingSuppliers: Supplier[] = [],
  options: StocktakeWorkbookParseOptions = {},
): StocktakeWorkbookImport {
  if (workbook.Sheets.Stocktake && workbook.Sheets.Lists && workbook.Sheets.Help && workbook.Sheets._System) {
    return parseSuppliedTemplateStocktakeWorkbook(XLSX, workbook, expectedStocktakeId, existingCatalog, existingSuppliers);
  }
  if (!workbook.Sheets._System) {
    return parseFlexibleStocktakeWorkbook(XLSX, workbook, expectedStocktakeId, existingCatalog, existingSuppliers, options);
  }
  if (!workbook.Sheets.Stocktake) {
    return parseLegacyStocktakeWorkbook(XLSX, workbook, expectedStocktakeId, existingCatalog, existingSuppliers);
  }

  const sheet = workbook.Sheets.Stocktake;
  const systemSheet = workbook.Sheets._System;
  if (!systemSheet) throw new Error('Use the stocktake workbook downloaded from this stocktake. Its system information sheet is missing.');
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, raw: true });
  const currentHeaderRow = rows.findIndex((row) =>
    CURRENT_VISIBLE_HEADERS.every((header, index) => row[index] === header)
      && CURRENT_SYSTEM_HEADERS.every((header, index) => row[CURRENT_SYSTEM_START + index] === header));
  const newHeaderRow = rows.findIndex((row) => NEW_HEADERS.every((header, index) => row[index] === header));
  const newTitleRow = rows.findIndex((row, index) => index > currentHeaderRow && index < newHeaderRow
    && typeof row[0] === 'string' && row[0].startsWith('NEW PRODUCTS —'));
  if (currentHeaderRow < 0 || newHeaderRow <= currentHeaderRow || newTitleRow <= currentHeaderRow) {
    throw new Error('The combined worksheet headings are missing or out of order. Restore the downloaded column titles.');
  }

  const systemRows = XLSX.utils.sheet_to_json<unknown[]>(systemSheet, { header: 1, defval: null, raw: true });
  const system = new Map(systemRows.slice(0, 4).map((row) => [trim(row[0]), trim(row[1])]));
  if (!['2', '3'].includes(system.get('format_version') || '') || system.get('stocktake_id') !== expectedStocktakeId) {
    throw new Error('This workbook was not generated for the open stocktake. Download a fresh template from this stocktake.');
  }
  const importId = system.get('import_id') || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)) {
    throw new Error('The workbook is missing its valid system import identifier. Download a fresh template.');
  }
  const manifestRows = systemRows.slice(6).filter((row) => trim(row[0]));
  const choicesTitleRow = rows.findIndex((row, index) => index > newHeaderRow && row[0] === DROPDOWN_CHOICES_TITLE);
  const currentRows = rows.slice(currentHeaderRow + 1, newTitleRow - 1);
  const newRows = rows.slice(newHeaderRow + 1, choicesTitleRow < 0 ? rows.length : choicesTitleRow)
    .map((row, index) => ({ row, sheetRow: newHeaderRow + index + 1 }))
    .filter(({ row }) => NEW_HEADERS.some((_, column) => row[column] != null && trim(row[column]) !== ''));
  const countColumn = CURRENT_VISIBLE_HEADERS.indexOf('Counted stock in this batch (base units) — enter 0 if none');
  const countState = currentRows.map((row, index) => {
    const cell = sheet[XLSX.utils.encode_cell({ r: currentHeaderRow + index + 1, c: countColumn })];
    return {
      entered: !!cell?.f || (row[countColumn] != null && trim(row[countColumn]) !== ''),
      formula: !!cell?.f,
      rowNumber: currentHeaderRow + index + 2,
    };
  });
  const enteredCount = countState.filter((state) => state.entered).length;
  const hasNewProductRows = newRows.length > 0;
  const mode: StocktakeWorkbookMode = enteredCount === 0 && hasNewProductRows ? 'new_products_only' : 'existing_products';
  const modeErrors: string[] = [];
  if (enteredCount > 0 && enteredCount < currentRows.length) {
    modeErrors.push('To update existing stock, enter a physical count for every listed batch. To add only new products, clear all existing counted-stock cells.');
  }
  if (enteredCount === 0 && !hasNewProductRows) {
    modeErrors.push('Enter counts for the existing products, add at least one new product, or do both.');
  }
  for (const state of countState) {
    if (state.formula) modeErrors.push(`Stocktake worksheet row ${state.rowNumber}: counted stock must be typed as a number, not an Excel formula.`);
  }

  const legacyCurrentRows = currentRows.map((row, index) => {
    const visible = CURRENT_VISIBLE_HEADERS.map((_, column) => row[column] ?? null);
    const systemValues = CURRENT_SYSTEM_HEADERS.map((_, column) => row[CURRENT_SYSTEM_START + column] ?? null);
    const count = countState[index].entered && !countState[index].formula
      ? row[countColumn]
      : row[CURRENT_SYSTEM_START + CURRENT_SYSTEM_HEADERS.indexOf('__ExpectedBatchQuantity')];
    visible[countColumn] = count ?? null;
    return [...visible, ...systemValues];
  });
  const legacyNewRows = newRows.map(({ row, sheetRow }) => {
    for (let column = 0; column < NEW_HEADERS.length; column += 1) {
      if (sheet[XLSX.utils.encode_cell({ r: sheetRow, c: column })]?.f) {
        modeErrors.push(`Stocktake worksheet row ${sheetRow + 1}: ${NEW_HEADERS[column]} must be typed directly, not entered as an Excel formula.`);
      }
    }
    return NEW_HEADERS.map((_, column) => row[column] ?? null);
  });
  const legacyWorkbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(legacyWorkbook, XLSX.utils.aoa_to_sheet([
    ['format_version', 1],
    ['stocktake_id', expectedStocktakeId],
    ['import_id', importId],
    ['stocktake_reference', system.get('stocktake_reference') || '', 'import_mode', 'existing_products'],
    [],
    systemRows[5] || ['product_id', 'stocktake_item_id', 'revision', 'batch_id', 'expected_quantity'],
    ...manifestRows,
  ]), '_System');
  XLSX.utils.book_append_sheet(legacyWorkbook, XLSX.utils.aoa_to_sheet([LEGACY_CURRENT_HEADERS, ...legacyCurrentRows]), 'Current Stock');
  XLSX.utils.book_append_sheet(legacyWorkbook, XLSX.utils.aoa_to_sheet([NEW_HEADERS, ...legacyNewRows]), 'New Products');

  const parsed = parseLegacyStocktakeWorkbook(XLSX, legacyWorkbook, expectedStocktakeId, existingCatalog, existingSuppliers);
  const translatedErrors = parsed.errors.map((error) => error
    .replace(/Current Stock row (\d+)/g, (_, rowNumber: string) => `Stocktake worksheet row ${Number(rowNumber) + currentHeaderRow}`)
    .replace(/New Products row (\d+)/g, (_, rowNumber: string) => {
      const sourceRow = newRows[Number(rowNumber) - 2];
      return `Stocktake worksheet row ${sourceRow ? sourceRow.sheetRow + 1 : Number(rowNumber) + newHeaderRow}`;
    }));
  const errors = [...modeErrors, ...translatedErrors];
  return {
    ...parsed,
    mode,
    unresolvedExistingRows: parsed.unresolvedExistingRows || [],
    existingProducts: mode === 'new_products_only' ? [] : parsed.existingProducts,
    errors,
    existingProductCount: mode === 'new_products_only' ? 0 : parsed.existingProductCount,
  };
}

function parseSuppliedTemplateStocktakeWorkbook(
  XLSX: typeof import('xlsx'),
  workbook: XLSX.WorkBook,
  expectedStocktakeId: string,
  existingCatalog: Product[],
  existingSuppliers: Supplier[],
): StocktakeWorkbookImport {
  const sheet = workbook.Sheets.Stocktake;
  const systemSheet = workbook.Sheets._System;
  if (!systemSheet) throw new Error('Use the stocktake workbook downloaded from this stocktake. Its hidden system information sheet is missing.');
  const headers = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, raw: true })[0] || [];
  if (TEMPLATE_HEADERS.some((header, index) => normalize(headers[index]).replace(/\s+/g, ' ') !== normalize(header).replace(/\s+/g, ' '))) {
    throw new Error('The workbook column titles or order have changed. Restore the downloaded template headings before uploading.');
  }
  const systemRows = XLSX.utils.sheet_to_json<unknown[]>(systemSheet, { header: 1, defval: null, raw: true });
  const system = new Map(systemRows.slice(0, 4).map((row) => [trim(row[0]), trim(row[1])]));
  if (system.get('format_version') !== '4' || system.get('stocktake_id') !== expectedStocktakeId) {
    throw new Error('This workbook was not generated for the open stocktake. Download a fresh template from this stocktake.');
  }
  const importId = system.get('import_id') || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)) {
    throw new Error('The workbook is missing its valid system import identifier. Download a fresh template.');
  }
  const systemHeader = systemRows[5] || [];
  const expectedSystemHeader = ['product_id', 'stocktake_item_id', 'revision', 'batch_id', 'expected_quantity'];
  if (expectedSystemHeader.some((header, index) => systemHeader[index] !== header)) {
    throw new Error('The hidden system identity list is missing or changed. Download a fresh template.');
  }
  const manifestRows = systemRows.slice(6).filter((row) => trim(row[0])).map((row) => row.slice(0, 5));
  const modeErrors: string[] = [];
  const systemRange = XLSX.utils.decode_range(systemSheet['!ref'] || 'A1:E6');
  for (let row = 0; row <= systemRange.e.r; row += 1) {
    for (let column = 0; column <= systemRange.e.c; column += 1) {
      if (systemSheet[XLSX.utils.encode_cell({ r: row, c: column })]?.f) {
        modeErrors.push('The hidden system information contains a formula. Download a fresh template and do not edit hidden sheets.');
        row = systemRange.e.r;
        break;
      }
    }
  }

  const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1:AR1');
  const currentRows: unknown[][] = [];
  const existingSourceRows: number[] = [];
  const countStates: Array<{ entered: boolean; formula: boolean; row: number }> = [];
  const newRows: Array<{ values: unknown[]; row: number }> = [];
  const cellAt = (row: number, column: number) => sheet[XLSX.utils.encode_cell({ r: row, c: column })] as XLSX.CellObject | undefined;
  const valueAt = (row: number, column: number) => cellAt(row, column)?.v ?? null;
  const rowHasValue = (row: number, firstColumn: number, lastColumn: number) => {
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      const cell = cellAt(row, column);
      if (cell?.f || (cell?.v != null && trim(cell.v) !== '')) return true;
    }
    return false;
  };
  for (let row = 1; row <= range.e.r; row += 1) {
    const rowTypeCell = cellAt(row, 0);
    const rowType = normalize(rowTypeCell?.v);
    const hasVisibleData = rowHasValue(row, 1, 38);
    const hasSystemData = rowHasValue(row, 39, 43);
    if (!rowType && !hasVisibleData && !hasSystemData && !rowTypeCell?.f) continue;
    if (rowTypeCell?.f) modeErrors.push(`Stocktake worksheet row ${row + 1}: Row type must be selected directly from its dropdown.`);
    if (rowType === 'existing') {
      for (let column = 39; column <= 43; column += 1) {
        if (cellAt(row, column)?.f) modeErrors.push(`Stocktake worksheet row ${row + 1}: hidden product and batch identifiers must not contain formulas.`);
      }
      const productId = valueAt(row, 39);
      const itemId = valueAt(row, 40);
      const revision = valueAt(row, 41);
      const batchId = valueAt(row, 42);
      const expectedQuantity = valueAt(row, 43);
      if (!trim(productId) || !trim(itemId)) {
        modeErrors.push(`Stocktake worksheet row ${row + 1}: system product information is missing. Restore the downloaded row.`);
      }
      if (expectedQuantity == null || trim(expectedQuantity) === '' || !Number.isFinite(Number(expectedQuantity)) || Number(expectedQuantity) < 0) {
        modeErrors.push(`Stocktake worksheet row ${row + 1}: hidden system quantity is missing or invalid. Download a fresh template.`);
      } else if (valueAt(row, 11) != null && trim(valueAt(row, 11)) !== ''
        && Number(valueAt(row, 11)) !== Number(expectedQuantity)) {
        modeErrors.push(`Stocktake worksheet row ${row + 1}: pre-filled System stock was changed. Restore the downloaded value.`);
      }
      const countCell = cellAt(row, 12);
      const entered = !!countCell?.f || (countCell?.v != null && trim(countCell.v) !== '');
      countStates.push({ entered, formula: !!countCell?.f, row });
      existingSourceRows.push(row);
      currentRows.push([
        valueAt(row, 1), valueAt(row, 5), valueAt(row, 6), valueAt(row, 4), valueAt(row, 2),
        valueAt(row, 14), valueAt(row, 13), valueAt(row, 7), valueAt(row, 8), valueAt(row, 9),
        valueAt(row, 10), valueAt(row, 11), valueAt(row, 12), productId, itemId, revision, batchId, expectedQuantity,
      ]);
      continue;
    }
    if (rowType === 'new') {
      if (hasSystemData) modeErrors.push(`Stocktake worksheet row ${row + 1}: a New row must not contain hidden existing-product identifiers.`);
      if (!hasVisibleData && !hasSystemData) continue;
      if (valueAt(row, 11) != null && trim(valueAt(row, 11)) !== '') {
        modeErrors.push(`Stocktake worksheet row ${row + 1}: System stock is only for pre-filled Existing rows; clear this value for a New product.`);
      }
      for (let column = 1; column <= 38; column += 1) {
        if (cellAt(row, column)?.f) modeErrors.push(`Stocktake worksheet row ${row + 1}: enter values directly, not as Excel formulas.`);
      }
      newRows.push({
        values: TEMPLATE_NEW_COLUMN_MAP.map((column) => valueAt(row, column)),
        row,
      });
      continue;
    }
    modeErrors.push(`Stocktake worksheet row ${row + 1}: choose Existing or New from the Row type dropdown.`);
  }

  const enteredCount = countStates.filter((state) => state.entered).length;
  const hasNewProducts = newRows.length > 0;
  const mode: StocktakeWorkbookMode = enteredCount === 0 && hasNewProducts ? 'new_products_only' : 'existing_products';
  if (enteredCount > 0 && enteredCount < countStates.length) {
    modeErrors.push('To update existing stock, enter a physical count for every Existing row. To add only new products, clear all Existing counted-quantity cells.');
  }
  if (enteredCount === 0 && !hasNewProducts) {
    modeErrors.push('Enter counts for the Existing products, add at least one New product, or do both.');
  }
  for (const state of countStates) {
    if (state.formula) modeErrors.push(`Stocktake worksheet row ${state.row + 1}: Counted qty must be typed as a number, not an Excel formula.`);
  }
  const legacyCurrentRows = currentRows.map((row, index) => {
    const count = countStates[index].entered && !countStates[index].formula
      ? row[12]
      : row[17];
    const values = [...row];
    values[12] = count ?? null;
    return values;
  });
  const legacyWorkbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(legacyWorkbook, XLSX.utils.aoa_to_sheet([
    ['format_version', 1],
    ['stocktake_id', expectedStocktakeId],
    ['import_id', importId],
    ['stocktake_reference', system.get('stocktake_reference') || '', 'import_mode', 'existing_products'],
    [],
    expectedSystemHeader,
    ...manifestRows,
  ]), '_System');
  XLSX.utils.book_append_sheet(legacyWorkbook, XLSX.utils.aoa_to_sheet([LEGACY_CURRENT_HEADERS, ...legacyCurrentRows]), 'Current Stock');
  XLSX.utils.book_append_sheet(legacyWorkbook, XLSX.utils.aoa_to_sheet([NEW_HEADERS, ...newRows.map((row) => row.values)]), 'New Products');
  const parsed = parseLegacyStocktakeWorkbook(XLSX, legacyWorkbook, expectedStocktakeId, existingCatalog, existingSuppliers);
  const translatedErrors = parsed.errors.map((error) => error
    .replace(/Current Stock row (\d+)/g, (_, rowNumber: string) => {
      const sourceRow = existingSourceRows[Number(rowNumber) - 2];
      return sourceRow === undefined ? `Stocktake worksheet row ${Number(rowNumber) + 1}` : `Stocktake worksheet row ${sourceRow + 1}`;
    })
    .replace(/New Products row (\d+)/g, (_, rowNumber: string) => {
      const sourceRow = newRows[Number(rowNumber) - 2]?.row;
      return sourceRow === undefined ? `Stocktake worksheet row ${Number(rowNumber) + 1}` : `Stocktake worksheet row ${sourceRow + 1}`;
    }));
  return {
    ...parsed,
    mode,
    unresolvedExistingRows: parsed.unresolvedExistingRows || [],
    existingProducts: mode === 'new_products_only' ? [] : parsed.existingProducts,
    errors: [...modeErrors, ...translatedErrors],
    existingProductCount: mode === 'new_products_only' ? 0 : parsed.existingProductCount,
  };
}

function excelDate(XLSX: typeof import('xlsx'), value: unknown): string | null {
  if (value == null || trim(value) === '') return null;
  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed) return String(value);
    return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
  }
  return trim(value);
}
