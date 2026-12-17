export function buildPurchaseImportWorkbook(xlsx: typeof import('xlsx')) {
  const workbook = xlsx.utils.book_new();
  const items = xlsx.utils.aoa_to_sheet([
    ['Product code (optional)', 'Product name', 'Batch / lot no.', 'Manufactured (YYYY-MM-DD)', 'Expiry (YYYY-MM-DD)', 'Received in', 'Quantity', 'Cost per unit', 'Selling price', 'Minimum stock'],
    ['', '', '', '', '', '', '', '', '', ''],
  ]);
  items['!cols'] = [22, 30, 20, 22, 18, 18, 14, 18, 18, 16].map((wch) => ({ wch }));
  items['!autofilter'] = { ref: 'A1:J2' };
  xlsx.utils.book_append_sheet(workbook, items, 'Purchase items');
  const instructions = xlsx.utils.aoa_to_sheet([
    ['Purchase items template'],
    ['Enter one row per product batch in the Purchase items sheet. Keep the header row unchanged.'],
    ['The importer accepts Excel, CSV, Word, or PDF files with the same column headers as the Products import workflow.'],
    ['You can also upload a JPG, PNG, or WebP supplier invoice photo; invoice text is read locally on this computer.'],
    ['Check every extracted product, quantity, batch, expiry, and unit cost before adding the lines to a purchase. OCR can misread handwriting or print.'],
    ['If a product is not listed in Products & Stock, select an existing match or add the product from the flagged row before continuing.'],
    ['Product code is optional when Product name exactly matches a product in Pharmacy Manager.'],
    ['Received in must match the product purchase unit, selling unit, or stock unit. Leave blank to use the purchase unit.'],
    ['Quantity and Cost per unit are required. Cost per unit is for the Received in unit.'],
    ['Batch, Manufactured, and Expiry are required for products that track expiry. Use YYYY-MM-DD for dates.'],
    ['Selling price and Minimum stock are optional; leave blank to keep current values.'],
  ]);
  instructions['!cols'] = [{ wch: 110 }];
  xlsx.utils.book_append_sheet(workbook, instructions, 'Instructions');
  return workbook;
}
