/* Turns audit trail entries into plain sentences, e.g.
 *   "Changed product Panadol 500mg" - "Selling price: 1,000 → 900"
 * instead of raw technical details. Used by the Audit Trail page and the audit report. */

export interface AuditLike { action: string; entity: string | null; entity_id?: string | null; details: Record<string, any> | null }

const ENTITY: Record<string, string> = {
  products: 'product', product: 'product', batches: 'stock batch', batch: 'stock batch', categories: 'category', suppliers: 'supplier', customers: 'customer',
  sales: 'sale', sale: 'sale', sale_items: 'sale line', purchases: 'purchase', purchase: 'purchase', expenses: 'expense', expense: 'expense',
  settings: 'settings', accounts: 'account', journal_entries: 'journal entry', financing_parties: 'capital or loan account', financing_movements: 'capital or loan movement', stocktakes: 'stocktake', stocktake: 'stocktake', stocktake_items: 'stocktake count',
  staff: 'staff account', profiles: 'staff account', business_day: 'business day', backup: 'backup', system: 'system', wholesale: 'Wholesale',
  supplier_payment: 'supplier payment', supplier_payments: 'supplier payment', customer_payments: 'customer payment', report_templates: 'report template', audit_log: 'audit trail',
};

const VERB: Record<string, string> = {
  create: 'Added', insert: 'Added', update: 'Changed', delete: 'Deleted', void: 'Voided', complete: 'Completed', close: 'Closed', reopen: 'Reopened',
  restore: 'Restored', create_staff: 'Added', delete_user: 'Removed', login: 'Signed in', logout: 'Signed out', autosave: 'Auto-saved',
};

/* Whole-entry wording for actions that are not "verb + thing". */
const SPECIAL: Record<string, string> = {
  copy_from_retail: 'Copied set-up from Retail to Wholesale', backup_folder: 'Changed the backup folder', backup_time: 'Changed the automatic backup time',
  update_install: 'Installed a program update', update_rollback: 'Rolled back a program update', remove_test_data: 'Removed the test (DEMO) data',
  erase_all_records: 'Erased all records (fresh start)', transfer_main_admin: 'Handed over main administrator', owner_grants: 'Changed Main admin page access',
  add_expense_category: 'Added an expense category', delete_audit_trail: 'Deleted audit trail entries', edit_closed: 'Corrected completed stocktake',
};

const BADGE: Record<string, string> = { copy_from_retail: 'Copied', backup_folder: 'Backup', backup_time: 'Backup', update_install: 'Update', update_rollback: 'Update', remove_test_data: 'Removed', erase_all_records: 'Erased', transfer_main_admin: 'Handover', owner_grants: 'Access', add_expense_category: 'Added', delete_audit_trail: 'Deleted', edit_closed: 'Corrected' };
export const ACTION_LABEL = (a: string) => BADGE[a] || VERB[a] || humanize(a);
export const ENTITY_LABEL = (e: string | null) => (e ? ENTITY[e] || humanize(e) : '');

const FIELD: Record<string, string> = {
  name: 'Name', full_name: 'Name', sell_price: 'Selling price', sell_price_multiplier: 'Selling-price multiplier', ws_sell_price_multiplier: 'Wholesale selling-price multiplier', wholesale_price: 'Wholesale price', pack_price: 'Price per whole pack', ws_sell_price: 'Wholesale selling price',
  ws_pack_price: 'Wholesale pack price', purchase_price: 'Cost price', min_stock: 'Minimum stock', reorder_qty: 'Reorder quantity', reorder_custom: 'Custom reorder quantity enabled', reorder_unit: 'Reorder unit', reorder_to_base: 'Units per reorder pack', reorder_stock_at_save: 'Stock when reorder was saved', reorder_max_at_save: 'Maximum stock when reorder was saved', sell_to_base: 'Units per selling pack',
  purchase_to_base: 'Units per purchase pack', sell_unit: 'Selling unit', purchase_unit: 'Purchase pack', base_unit: 'Base unit', category_id: 'Category', supplier_id: 'Supplier',
  customer_id: 'Customer', status: 'Status', barcode: 'Barcode', product_code: 'Product code', generic_name: 'Generic name', brand_name: 'Brand', strength: 'Strength',
  dosage_form: 'Dosage form', prescription: 'Prescription only', controlled: 'Controlled', location: 'Shelf / location', nda_number: 'NDA number', item_type: 'Kind of item',
  track_expiry: 'Tracks expiry', restrict_small_unit_sales: 'Restricts sales to larger units', restrict_to_small_unit_sales: 'Restricts sales to smaller units', phone: 'Phone', email: 'Email', address: 'Address', tin: 'TIN', credit_limit: 'Credit limit', credit_days: 'Credit days',
  opening_balance: 'Opening balance', notes: 'Notes', tax_rate: 'VAT rate', pharmacy_name: 'Business name', receipt_footer: 'Receipt footer', reference: 'Reference',
  total: 'Total', paid: 'Paid', balance: 'Balance', amount: 'Amount', category: 'Category', reason: 'Reason', quantity: 'Quantity', quantity_base: 'Quantity',
  batch_no: 'Batch', expiry_date: 'Expiry date', manufacture_date: 'Manufacture date', purchase_cost: 'Cost', supplier: 'Supplier', product: 'Product', role: 'Access level',
  active: 'Active', job_title: 'Job title', restrictions: 'Restrictions (Retail)', admin_restrictions: 'Administrator restrictions (Retail)', wholesale_restrictions: 'Restrictions (Wholesale)', admin_restrictions_wholesale: 'Administrator restrictions (Wholesale)', email_address: 'Email', time: 'Time', folder: 'Folder',
  records: 'Records', safety_copy: 'Safety copy saved', file: 'File', items: 'Items', lines: 'Lines', paid_on_purchase: 'Paid on delivery', password_reset: 'Password reset',
  password_changed: 'Password changed', full_name_changed: 'Name changed', given: 'Given', removed: 'Taken away', person: 'Person', from: 'From', to: 'To',
  invoice_no: 'Invoice no.', payment_method: 'Payment method', description: 'Description', medicine_class: 'Medicine class', apply: 'Stock adjusted', unapplied: 'Not applied',
  deleted_count: 'Entries deleted', previousClosures: 'Earlier closures', settings: 'Settings items', accounts: 'Accounts', edition: 'System used as', wholesale_enabled: 'Wholesale on',
  logo_data_url: 'Logo', letterhead_align: 'Letterhead alignment', letterhead_offset_x_mm: 'Letterhead horizontal offset', letterhead_offset_y_mm: 'Letterhead vertical offset', backup_folder: 'Backup folder', backup_time: 'Backup time', lock_before: 'Books closed up to',
  block_future_dates: 'Block future dates', block_past_dates: 'Block earlier dates', allow_backdate_days: 'Days allowed back', dispenser_permissions: 'Restrictions',
};
const MONEY = new Set(['sell_price', 'wholesale_price', 'pack_price', 'ws_sell_price', 'ws_pack_price', 'purchase_price', 'total', 'paid', 'balance', 'amount', 'credit_limit', 'opening_balance', 'purchase_cost', 'paid_on_purchase', 'unit_cost']);
const HIDE = new Set(['id', 'created_at', 'updated_at', 'user_id', 'fields', 'name_hint']);
const PERM_WORDS: Record<string, string> = { can_change_prices: 'change prices', can_edit_purchases: 'receive & edit purchases', can_edit_sales: 'edit sales', can_void_sales: 'void sales', can_backdate: 'earlier dates', can_use_wholesale: 'use Wholesale', can_use_retail: 'use Retail', can_view_costs: 'see purchase and stock costs', can_view_net_profit: 'see net profit' };

export function humanize(k: string) { const s = String(k).replace(/^can_/, '').replace(/^admin_/, '').replace(/_id$/, '').replace(/_/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1); }
const looksLikeId = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(v);

export function formatValue(key: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'empty';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return MONEY.has(key) ? `UGX ${Math.round(v).toLocaleString('en-US')}` : v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === 'string' ? (PERM_WORDS[x] || humanize(x)) : typeof x === 'object' && x ? (x.name || x.product_name || JSON.stringify(x)) : String(x))).join(', ') : 'none';
  if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).filter(([k]) => !HIDE.has(k)).map(([k, x]) => `${FIELD[k] || humanize(k)} ${formatValue(k, x)}`).join(', ').slice(0, 200);
  if (looksLikeId(v)) return 'another record';
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) { const d = new Date(s); return isNaN(+d) ? s : d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const d = new Date(`${s}T00:00:00`); return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); }
  if (s.startsWith('data:')) return 'picture';
  return s.length > 120 ? `${s.slice(0, 117)}…` : s;
}

const isChange = (v: unknown): v is { from: unknown; to: unknown } => !!v && typeof v === 'object' && !Array.isArray(v) && 'from' in (v as object) && 'to' in (v as object) && Object.keys(v as object).length <= 3;

/* One sentence for the entry and a short list of what was changed. */
export function describeAudit(r: AuditLike): { summary: string; lines: string[] } {
  const d = (r.details || {}) as Record<string, any>;
  const what = ENTITY_LABEL(r.entity);
  const name = d.name || d.person || d.product || d.reference || d.batch_no || d.email || (r.entity === 'business_day' ? formatValue('date', r.entity_id) : '');
  let summary = SPECIAL[r.action] || `${VERB[r.action] || humanize(r.action)} ${what}`.trim();
  if (name && !SPECIAL[r.action]) summary += ` ${name}`;
  if (r.action === 'update' && r.entity === 'batch' && d.to) summary = `Set stock batch ${d.batch_no || ''} of ${d.product || 'a product'} to ${humanize(String(d.to)).toLowerCase()}`;
  const lines: string[] = [];
  if (r.action === 'edit_closed') {
    if (d.reason) lines.push(`Correction reason: ${formatValue('reason', d.reason)}`);
    const newCounts = Array.isArray(d.new_counts) ? d.new_counts as Record<string, any>[] : [];
    const oldById = new Map((Array.isArray(d.old_counts) ? d.old_counts as Record<string, any>[] : []).map((item) => [item.item_id, item]));
    for (const item of newCounts) {
      const old = oldById.get(item.item_id);
      if (!old) continue;
      const before = old.counted_qty === null || old.counted_qty === undefined ? 'Not counted' : formatValue('quantity', old.counted_qty);
      const after = item.counted_qty === null || item.counted_qty === undefined ? 'Not counted' : formatValue('quantity', item.counted_qty);
      lines.push(`${item.product || 'Product'} count: ${before} → ${after}`);
    }
    for (const batch of Array.isArray(d.resulting_stock) ? d.resulting_stock as Record<string, any>[] : []) {
      lines.push(`${batch.product || 'Product'} resulting batch stock: ${formatValue('quantity', batch.quantity_base)}`);
    }
  }
  // Generic edits: { fields, changes: { field: { from, to } } }
  if (d.changes && typeof d.changes === 'object' && !Array.isArray(d.changes)) {
    for (const [k, c] of Object.entries(d.changes as Record<string, any>)) {
      if (HIDE.has(k)) continue;
      if (isChange(c)) lines.push(`${FIELD[k] || humanize(k)}: ${formatValue(k, c.from)} → ${formatValue(k, c.to)}`);
      else lines.push(`${FIELD[k] || humanize(k)}: ${formatValue(k, c)}`);
    }
    const shown = new Set(Object.keys(d.changes));
    const more = (Array.isArray(d.fields) ? d.fields : []).filter((f: string) => !shown.has(f) && !HIDE.has(f));
    if (more.length) lines.push(`Also changed: ${more.map((f: string) => (FIELD[f] || humanize(f)).toLowerCase()).join(', ')}`);
  }
  for (const [k, v] of Object.entries(d)) {
    if (['changes', 'fields', 'name', 'person', 'reference', 'email', 'reason', 'old_counts', 'new_counts', 'resulting_stock', 'stock_movements', 'result', 'request_fingerprint', 'operation_id', 'actor_id', 'edited_at'].includes(k) && !(k === 'email' && r.action === 'create_staff')) continue;
    if (HIDE.has(k) || (k === 'product' && name === v) || (k === 'batch_no' && r.entity === 'batch' && r.action === 'update')) continue;
    if (r.entity === 'batch' && r.action === 'update' && (k === 'from' || k === 'to')) continue;
    if (Array.isArray(v) && v.length === 0 && (/restrictions/.test(k) || k === 'given' || k === 'removed')) continue;
    if (isChange(v)) { if (JSON.stringify(v.from) !== JSON.stringify(v.to)) lines.push(`${FIELD[k] || humanize(k)}: ${formatValue(k, v.from)} → ${formatValue(k, v.to)}`); continue; }
    if (v === true && /_(reset|changed)$/.test(k)) { lines.push(FIELD[k] || humanize(k)); continue; }
    if (v === null || v === undefined || v === '') continue;
    lines.push(`${FIELD[k] || humanize(k)}: ${formatValue(k, v)}`);
  }
  return { summary, lines: lines.slice(0, 12) };
}

export const auditText = (r: AuditLike) => { const x = describeAudit(r); return x.lines.length ? `${x.summary}. ${x.lines.join('; ')}` : x.summary; };
