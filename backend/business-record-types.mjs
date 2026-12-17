export const BUSINESS_RECORD_TYPES = Object.freeze([
  'settings', 'accounts', 'categories', 'suppliers', 'customers', 'products', 'batches',
  'stock_ledger', 'sales', 'sale_items', 'sale_payments', 'purchases', 'purchase_items',
  'purchase_import_drafts', 'expenses', 'journal_entries', 'financing_parties',
  'financing_movements', 'audit_log', 'stocktakes', 'stocktake_items', 'profiles',
  'local_users', 'day_closures', 'customer_payments', 'supplier_payments',
  'report_templates', 'till_devices', 'glovo_orders', 'proformas',
]);

const businessRecordTypes = new Set(BUSINESS_RECORD_TYPES);

export function isBusinessRecordType(value) {
  return typeof value === 'string' && businessRecordTypes.has(value);
}
