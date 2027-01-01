import {
  DOSAGE_FORMS, ITEM_TYPE_OPTIONS, PRODUCT_STATUS_OPTIONS, PRODUCT_UNIT_OPTIONS,
  REORDER_UNIT_OPTIONS, YES_NO_OPTIONS,
} from './productOptions';
import { BULK_PRODUCT_COLUMNS } from './bulkImportColumns';
import type { Category, Supplier } from './types';
import type { WorkbookDropdownList, WorkbookDropdownRule } from './workbookDropdowns';

export function buildProductImportWorkbook(
  xlsx: typeof import('xlsx'),
  categories: Category[] = [],
  suppliers: Supplier[] = [],
) {
  const workbook = xlsx.utils.book_new();
  const headers = BULK_PRODUCT_COLUMNS.map((column) => column.label);
  const products = xlsx.utils.aoa_to_sheet([
    headers,
    ...Array.from({ length: 100 }, () => Array(headers.length).fill('')),
  ]);
  products['!cols'] = BULK_PRODUCT_COLUMNS.map(({ label }) => ({ wch: Math.max(16, Math.min(44, label.length + 2)) }));
  products['!autofilter'] = {
    ref: `A1:${xlsx.utils.encode_col(headers.length - 1)}101`,
  };
  xlsx.utils.book_append_sheet(workbook, products, 'Products');

  const instructions = xlsx.utils.aoa_to_sheet([
    ['Product catalogue import — guide'],
    ['Purpose'],
    ['Use this workbook to add new product records to Products & Stock. It does not add on-hand quantities, batches, or purchase receipts. Use Purchases or Stocktake to record stock.'],
    ['Required fields'],
    ['Enter a product name, smallest stock unit, customer selling unit, supplier purchase unit, and the number of smallest stock units in each selling and purchase unit. If a selling or purchase unit is the same as the smallest stock unit, enter 1.'],
    ['Names and identifiers'],
    ['Product name and Brand name are separate catalogue fields. Product code/SKU and barcode should be unique. Existing products are skipped; this import creates new products only and does not update existing product records.'],
    ['Categories and suppliers'],
    ['Choose a current category or type a new category name. A new category is created as Mixed. You may type a supplier not already listed; it is added with blank contact details if your account can manage suppliers.'],
    ['Units, prices and stock settings'],
    ['Choose a listed dosage form or unit, or type a different value used by your business. Selling price and wholesale selling price are UGX per customer selling unit. Price per whole purchase pack is UGX per purchase pack. Minimum and maximum stock are measured in smallest stock units. Reorder pack source is Stock, Selling, or Purchase; its unit and conversion follow the selected product units.'],
    ['Last cost'],
    ['Last cost is UGX per smallest stock unit and is optional. Only enter it if your account has profit-view permission; otherwise leave the column blank.'],
    ['Medicine classification'],
    ['Prescription only and Controlled / scheduled drug apply to medicines. A category marked OTC or Prescription-only sets the medicine classification; use a category marked Mixed when individual products need different settings.'],
    ['Product controls'],
    ['Batch, expiry, manufacturing-date tracking, and sale-unit restrictions are configurable only by an administrator with business-settings permission. Leave those columns blank if you do not have that permission. Blank tracking values use the product-type defaults.'],
    ['EFRIS mapping'],
    ['EFRIS columns are owner-only. Enter exact URA dictionary values only; do not guess codes, units, or tax values. Leave these columns blank unless you are the owner and have verified the mapping.'],
    ['How to import'],
    ['Use the Products sheet or another worksheet with recognizable product column headings; headings may use common alternative names. Enter one product per row. The workbook includes 100 blank rows and no sample records. The importer reads product descriptions from text-based receipt PDFs too; transaction quantities, batches, expiry dates, and totals are not posted as stock or purchases. Fix any row errors shown in the import preview before importing.'],
  ]);
  instructions['!cols'] = [{ wch: 120 }];
  xlsx.utils.book_append_sheet(workbook, instructions, 'Instructions');

  const lists: WorkbookDropdownList[] = [
    { key: 'Categories', label: 'Categories (editable)', values: categories.map((category) => category.name), editable: true },
    { key: 'Suppliers', label: 'Suppliers (editable)', values: suppliers.map((supplier) => supplier.name), editable: true },
    { key: 'DosageForms', label: 'Dosage forms (editable)', values: DOSAGE_FORMS, editable: true },
    { key: 'ItemTypes', label: 'Item types (fixed)', values: ITEM_TYPE_OPTIONS },
    { key: 'ProductStatuses', label: 'Product statuses (fixed)', values: PRODUCT_STATUS_OPTIONS },
    { key: 'ProductUnits', label: 'Product units (editable)', values: PRODUCT_UNIT_OPTIONS, editable: true },
    { key: 'ReorderUnits', label: 'Reorder pack sources (fixed)', values: REORDER_UNIT_OPTIONS },
    { key: 'YesNo', label: 'Yes / No (fixed)', values: YES_NO_OPTIONS },
  ];
  const columnIndex = (key: string) => BULK_PRODUCT_COLUMNS.findIndex((column) => column.key === key);
  const rules: WorkbookDropdownRule[] = [
    { sheetName: 'Products', columnIndex: columnIndex('dosage_form'), listKey: 'DosageForms', lastRow: 101, allowCustom: true },
    { sheetName: 'Products', columnIndex: columnIndex('item_type'), listKey: 'ItemTypes', lastRow: 101 },
    { sheetName: 'Products', columnIndex: columnIndex('category'), listKey: 'Categories', lastRow: 101, allowCustom: true },
    { sheetName: 'Products', columnIndex: columnIndex('supplier'), listKey: 'Suppliers', lastRow: 101, allowCustom: true },
    { sheetName: 'Products', columnIndex: columnIndex('status'), listKey: 'ProductStatuses', lastRow: 101 },
    { sheetName: 'Products', columnIndex: columnIndex('base_unit'), listKey: 'ProductUnits', lastRow: 101, allowCustom: true },
    { sheetName: 'Products', columnIndex: columnIndex('sell_unit'), listKey: 'ProductUnits', lastRow: 101, allowCustom: true },
    { sheetName: 'Products', columnIndex: columnIndex('purchase_unit'), listKey: 'ProductUnits', lastRow: 101, allowCustom: true },
    { sheetName: 'Products', columnIndex: columnIndex('reorder_unit'), listKey: 'ReorderUnits', lastRow: 101 },
    ...[
      'track_batch', 'track_expiry', 'track_manufacture_date', 'prescription', 'controlled',
      'restrict_small_unit_sales', 'restrict_to_small_unit_sales',
    ].map((key) => ({ sheetName: 'Products', columnIndex: columnIndex(key), listKey: 'YesNo', lastRow: 101 })),
  ];

  return { workbook, lists, rules };
}
