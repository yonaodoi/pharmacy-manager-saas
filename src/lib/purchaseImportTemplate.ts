import {
  DOSAGE_FORMS, ITEM_TYPE_OPTIONS, PRODUCT_UNIT_OPTIONS, PURCHASE_PRODUCT_STATUS_OPTIONS,
  PURCHASE_UNIT_TYPE_OPTIONS, REORDER_UNIT_OPTIONS, YES_NO_OPTIONS,
} from './productOptions';
import type { WorkbookDropdownList, WorkbookDropdownRule } from './workbookDropdowns';

export function buildPurchaseImportWorkbook(xlsx: typeof import('xlsx'), categories: string[] = []) {
  const workbook = xlsx.utils.book_new();
  const purchaseHeaders = [
    'Product code (optional)', 'Barcode (optional)', 'Product name and brand (required)', 'Strength / size',
    'Batch / lot no.', 'Manufactured (YYYY-MM-DD)', 'Expiry (YYYY-MM-DD)',
    'Received in [DROPDOWN]', 'Received unit type (optional) [DROPDOWN]', 'Quantity', 'Cost per unit (UGX)',
    'Selling price per selling unit (optional) (UGX)',
  ];
  const items = xlsx.utils.aoa_to_sheet([purchaseHeaders, ...Array.from({ length: 50 }, () => Array(purchaseHeaders.length).fill(''))]);
  items['!cols'] = [22, 18, 30, 18, 20, 22, 18, 18, 24, 14, 18, 28].map((wch) => ({ wch }));
  items['!autofilter'] = { ref: 'A1:L51' };
  xlsx.utils.book_append_sheet(workbook, items, 'Purchase items');

  const productHeaders = [
    'Product code / SKU (optional)', 'Barcode (optional)', 'Product name and brand (required)',
    'Strength / size', 'Generic name', 'Active ingredient', 'Dosage form [DROPDOWN]',
    'Item type [DROPDOWN]', 'Category [DROPDOWN]',
    'NDA / UNBS number', 'Shelf / location', 'Status (optional) [DROPDOWN]',
    'Smallest stock unit (required) [DROPDOWN]', 'Unit sold to customer (required) [DROPDOWN]',
    'Stock units in one selling unit (required)', 'Purchase pack unit (required) [DROPDOWN]',
    'Stock units in one purchase unit (required)', 'Selling price per selling unit (optional) (UGX)',
    'Wholesale selling price (optional) (UGX)', 'Price per purchase pack (optional) (UGX)', 'Minimum stock (optional)',
    'Maximum stock (optional)', 'Reorder unit (optional) [DROPDOWN]', 'Stock units in one reorder unit (optional)',
    'Track batch number [DROPDOWN: Yes/No]', 'Track expiry [DROPDOWN: Yes/No]',
    'Track manufactured date [DROPDOWN: Yes/No]', 'Prescription only [DROPDOWN: Yes/No]',
    'Controlled medicine [DROPDOWN: Yes/No]', 'Restrict sales to larger units [DROPDOWN: Yes/No]',
    'Restrict sales to smaller units [DROPDOWN: Yes/No]', 'EFRIS item code', 'EFRIS goods category ID',
    'EFRIS goods category name', 'EFRIS tax category code', 'EFRIS unit of measure',
    'EFRIS tax rate (optional)', 'EFRIS tax rate name',
    'URA deemed flag', 'URA excise flag', 'URA VAT applicable flag',
  ];
  const newProducts = xlsx.utils.aoa_to_sheet([productHeaders, ...Array.from({ length: 50 }, () => Array(productHeaders.length).fill(''))]);
  newProducts['!cols'] = productHeaders.map((header) => ({ wch: Math.max(18, Math.min(34, header.length + 2)) }));
  newProducts['!autofilter'] = { ref: `A1:${xlsx.utils.encode_col(productHeaders.length - 1)}51` };
  xlsx.utils.book_append_sheet(workbook, newProducts, 'New Products');

  const example = xlsx.utils.aoa_to_sheet([
    ['EXAMPLE ONLY — do not enter or import these values'],
    ['Purchase items example: Product code', 'Barcode', 'Product name and brand', 'Strength / size', 'Batch / lot no.', 'Manufactured', 'Expiry', 'Received in', 'Received unit type', 'Quantity', 'Cost per unit (UGX)', 'Selling price per selling unit (UGX)'],
    ['EXAMPLE-PAR-500', '', 'Paracetamol (Panadol)', '500 mg', 'EXAMPLE-001', '2026-01-01', '2028-01-01', 'box', 'purchase', 10, 5000, 100],
    [],
    ['New product example: Product code', 'Barcode', 'Product name and brand', 'Strength / size', 'Generic name', 'Active ingredient', 'Dosage form', 'Item type', 'Category', 'NDA / UNBS number', 'Shelf / location', 'Status', 'Smallest stock unit', 'Unit sold to customer', 'Stock units in one selling unit', 'Purchase pack unit', 'Stock units in one purchase unit', 'Selling price per selling unit (UGX)', 'Wholesale selling price (UGX)', 'Price per purchase pack (UGX)', 'Minimum stock', 'Maximum stock', 'Reorder unit', 'Stock units in one reorder unit', 'Track batch number', 'Track expiry', 'Track manufactured date', 'Prescription only', 'Controlled medicine', 'Restrict sales to larger units', 'Restrict sales to smaller units'],
    ['EXAMPLE-PAR-500', '', 'Paracetamol (Panadol)', '500 mg', 'Paracetamol', 'Paracetamol', 'tablet', 'medicine', 'Analgesics & Antipyretics', '', '', 'active', 'tablet', 'tablet', 1, 'box', 100, 100, 0, 0, 20, 0, 'box', 100, 'Yes', 'Yes', 'Yes', 'No', 'No', 'No', 'No'],
    [],
    ['This sheet is for illustration only and is ignored during import.'],
  ]);
  example['!cols'] = Array.from({ length: productHeaders.length }, () => ({ wch: 22 }));
  xlsx.utils.book_append_sheet(workbook, example, 'Example only');

  const instructions = xlsx.utils.aoa_to_sheet([
    ['Purchase workbook — plain-language guide'],
    ['What this workbook does'],
    ['Use Purchase items for each product/batch on a supplier delivery. Use New Products once per product that is not already in Pharmacy Manager. New products are created only when you receive the complete delivery; this does not add stock before receipt.'],
    ['The Example only sheet is ignored by import. It is an illustration, not real pharmacy data.'],
    ['How the two data sheets connect'],
    ['For a new product, copy the same Product code or Barcode into both sheets. If neither is available, Product name and brand AND Strength / size must match exactly on both sheets. Enter brand in parentheses after the product name (for example Paracetamol (Panadol)); the workbook uses one combined name field. One New Products row may link to several purchase batch rows. Every New Products row must link to at least one Purchase items row.'],
    ['Purchase items — one row per delivered batch'],
    ['Required: Product name, Quantity, Cost per unit. Product code and Barcode are optional identifiers. For new products, also enter the same identifier or exact name and strength as on New Products.'],
    ['Received in is the unit the supplier charged (for example box or bottle). Select the unit from its dropdown. Quantity is counted in this unit and converts to the smallest stock unit using the selected product unit conversion. Received unit type can be Purchase, Selling, or Stock; fill it only when the same unit name is used for more than one type. If blank, the purchase unit is used.'],
    ['Cost per unit is in UGX for the Received in unit. Selling price is UGX per the product’s configured selling unit, not the received pack. If blank, the existing product price is kept.'],
    ['Minimum and maximum stock are product settings, not purchase quantities. Set them in Products & Stock for existing products or on the New Products sheet for new products.'],
    ['Enter batch number, manufactured date, and expiry date when the product tracks those details. Dates use YYYY-MM-DD.'],
    ['New Products — one row per new product, not per batch'],
    ['Required: Product name, Smallest stock unit, Unit sold to customer, Stock units in one selling unit, Purchase pack unit, and Stock units in one purchase unit. The counts convert each named unit into the smallest stock unit; for example, 1 box = 100 tablets means the purchase conversion is 100. Choose each unit name from its dropdown.'],
    ['Optional product details follow the Products form: product code/SKU, barcode, strength/size, generic name, active ingredient, dosage form, category, NDA/UNBS number, shelf/location, status, prices, stock limits, reorder unit, and product controls. Product name and brand are one field; enter the brand in parentheses after the product name. Leave optional prices and limits blank to use zero. Blank status defaults to active; blank reorder unit uses the purchase unit.'],
    ['Usual supplier is set automatically to the supplier selected for this purchase; no separate supplier field is needed.'],
    ['Tracking defaults match the Products form: medicine, supply, and cosmetic track batch, expiry, and manufactured date; device and other do not. Only an administrator with business-settings permission can change tracking or sale-unit restrictions.'],
    ['EFRIS mapping columns are optional and for the main administrator only. Enter exact URA values; do not guess codes or tax categories. Leave all EFRIS fields blank unless the correct mapping is known.'],
    ['Columns marked [DROPDOWN] have a selection list. Choose an option with the cell arrow. For Category and Dosage form, you may type a one-row value or add choices on the Dropdown options sheet; new choices there appear in all rows. For fixed lists (unit names, item type, status, unit type, reorder unit and Yes/No), keep to the values on the options sheet because the system validates them.'],
    ['You may add categories on the Dropdown options sheet; a new category name is accepted when importing, subject to your permissions.'],
    ['A product code or barcode must be unique. Do not list the same new product more than once. Existing products are matched to the catalog; do not also enter them on New Products.'],
    ['Review every row before receiving. The system checks duplicate identifiers, required product details, unit conversions, dates, quantities, costs, and permissions. If a row is rejected, fix the named field in the workbook and upload it again.'],
    ['Other supplier files'],
    ['The import also accepts CSV, Word, text PDF, and invoice photos. Those formats do not carry the New Products sheet; use this Excel workbook when you need to create products as part of receiving stock. OCR can misread print or handwriting, so verify all extracted details.'],
  ]);
  instructions['!cols'] = [{ wch: 120 }];
  xlsx.utils.book_append_sheet(workbook, instructions, 'Instructions');

  const lists: WorkbookDropdownList[] = [
    { key: 'Categories', label: 'Categories (editable)', values: categories, editable: true },
    { key: 'DosageForms', label: 'Dosage forms (editable)', values: DOSAGE_FORMS, editable: true },
    { key: 'ItemTypes', label: 'Item types (fixed)', values: ITEM_TYPE_OPTIONS },
    { key: 'ProductStatuses', label: 'Product statuses (fixed)', values: PURCHASE_PRODUCT_STATUS_OPTIONS },
    { key: 'ProductUnits', label: 'Product units (fixed)', values: PRODUCT_UNIT_OPTIONS },
    { key: 'YesNo', label: 'Yes / No (fixed)', values: YES_NO_OPTIONS },
    { key: 'ReorderUnits', label: 'Reorder units (fixed)', values: REORDER_UNIT_OPTIONS },
    { key: 'ReceivedUnitTypes', label: 'Received unit types (fixed)', values: PURCHASE_UNIT_TYPE_OPTIONS },
  ];
  const rules: WorkbookDropdownRule[] = [
    { sheetName: 'Purchase items', columnIndex: 7, listKey: 'ProductUnits', lastRow: 501 },
    { sheetName: 'Purchase items', columnIndex: 8, listKey: 'ReceivedUnitTypes', lastRow: 501 },
    { sheetName: 'New Products', columnIndex: 6, listKey: 'DosageForms', lastRow: 501, allowCustom: true },
    { sheetName: 'New Products', columnIndex: 7, listKey: 'ItemTypes', lastRow: 501 },
    { sheetName: 'New Products', columnIndex: 8, listKey: 'Categories', lastRow: 501, allowCustom: true },
    { sheetName: 'New Products', columnIndex: 11, listKey: 'ProductStatuses', lastRow: 501 },
    { sheetName: 'New Products', columnIndex: 12, listKey: 'ProductUnits', lastRow: 501 },
    { sheetName: 'New Products', columnIndex: 13, listKey: 'ProductUnits', lastRow: 501 },
    { sheetName: 'New Products', columnIndex: 15, listKey: 'ProductUnits', lastRow: 501 },
    { sheetName: 'New Products', columnIndex: 22, listKey: 'ReorderUnits', lastRow: 501 },
    ...[24, 25, 26, 27, 28, 29, 30].map((columnIndex) => ({ sheetName: 'New Products', columnIndex, listKey: 'YesNo', lastRow: 501 })),
  ];
  return { workbook, lists, rules };
}
