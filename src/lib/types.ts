export type Role = 'admin' | 'dispenser';
export type RecordArchiveModule = 'products' | 'purchases' | 'sales' | 'customers' | 'suppliers' | 'expenses' | 'stocktake' | 'finance' | 'glovo';
export type RecordArchivePermissions = Partial<Record<RecordArchiveModule, boolean>>;
export const RECORD_ARCHIVE_MODULES: { key: RecordArchiveModule; label: string; description: string }[] = [
  { key: 'products', label: 'Products & stock', description: 'Products and categories in active lists' },
  { key: 'purchases', label: 'Purchases', description: 'Received delivery records; posted stock and accounting remain unchanged' },
  { key: 'sales', label: 'Point of Sale', description: 'Sales and proformas; posted stock and accounting remain unchanged' },
  { key: 'customers', label: 'Customers', description: 'Customer directory records; balances and history remain unchanged' },
  { key: 'suppliers', label: 'Suppliers', description: 'Supplier directory records; balances and history remain unchanged' },
  { key: 'expenses', label: 'Expenses', description: 'Expense register entries; posted accounting remains unchanged' },
  { key: 'stocktake', label: 'Stocktake', description: 'Stocktake records; completed stock adjustments remain unchanged' },
  { key: 'finance', label: 'Capital & loans', description: 'Partner and loan records; posted movements remain unchanged' },
  { key: 'glovo', label: 'Glovo orders', description: 'Order records; linked sales and reports remain unchanged' },
];

export type DispenserPermission =
  | 'can_edit_customers'
  | 'can_edit_suppliers'
  | 'can_record_expenses'
  | 'can_manage_products'
  | 'can_discontinue_products'
  | 'can_view_pos_costs'
  | 'can_view_stocktake_variances'
  | 'can_adjust_stock_from_stocktake'
  | 'can_view_costs'
  | 'can_view_profits'
  | 'can_view_reports'
  | 'can_create_stocktake'
  | 'can_view_expenses'
  | 'can_view_sales'
  | 'can_view_purchases'
  | 'can_view_inventory_valuation'
  | 'can_export_reports'
  | 'can_edit_records'
  | 'can_delete_records'
  | 'can_view_customers'
  | 'can_view_suppliers'
  | 'can_change_prices'
  | 'can_edit_purchases'
  | 'can_edit_sales'
  | 'can_void_sales'
  | 'can_backdate'
  | 'can_use_wholesale'
  | 'can_use_retail'
  | 'can_view_net_profit'
  | 'can_add_expense_categories'
  | 'can_submit_efris'
  | 'can_process_glovo_orders'
  | 'can_sell';

export type DispenserPermissions = Partial<Record<DispenserPermission, boolean>>;
/** Restrictions are stored as `true` = blocked. Profit and POS buying-cost permissions remain blocked
 *  fields for old profiles; dispensers can never be granted profit visibility. */
export const DEFAULT_BLOCKED: DispenserPermission[] = ['can_change_prices', 'can_edit_purchases', 'can_edit_sales', 'can_void_sales', 'can_backdate', 'can_use_wholesale', 'can_view_profits', 'can_view_net_profit', 'can_submit_efris', 'can_process_glovo_orders', 'can_view_stocktake_variances', 'can_adjust_stock_from_stocktake', 'can_view_pos_costs', 'can_discontinue_products'];
export function isBlocked(perms: DispenserPermissions | null | undefined, key: DispenserPermission): boolean {
  return DEFAULT_BLOCKED.includes(key) ? perms?.[key] !== false : perms?.[key] === true;
}
export function blockedCount(perms: DispenserPermissions | null | undefined): number {
  return ALL_DISPENSER_PERMISSIONS.filter((p) => isBlocked(perms, p.key)).length;
}

export const ALL_DISPENSER_PERMISSIONS: { key: DispenserPermission; label: string; description: string }[] = [
  { key: 'can_sell', label: 'Sell at the POS', description: 'Sell and take payments' },
  { key: 'can_edit_customers', label: 'Add & edit customers', description: 'Add and edit customers' },
  { key: 'can_edit_suppliers', label: 'Add & edit suppliers', description: 'Add and edit suppliers' },
  { key: 'can_record_expenses', label: 'Record expenses', description: 'Add expenses' },
  { key: 'can_manage_products', label: 'Manage products & stock', description: 'Products, batches, import' },
  { key: 'can_discontinue_products', label: 'Discontinue products', description: 'Allowed by administrators only unless they explicitly allow this staff member' },
  { key: 'can_view_pos_costs', label: 'View buying costs at POS', description: 'See the product buying cost in POS selection only; does not grant other cost or profit access' },
  { key: 'can_view_costs', label: 'View purchase and stock costs', description: 'See item purchase costs and stock value; profit figures stay hidden' },
  { key: 'can_view_reports', label: 'View full reports', description: 'Stock and purchase reports' },
  { key: 'can_create_stocktake', label: 'Create stocktakes', description: 'Count stock' },
  { key: 'can_view_stocktake_variances', label: 'View stocktake variances', description: 'Access the Variances subsection and its item-level POS correction links' },
  { key: 'can_adjust_stock_from_stocktake', label: 'Correct stocktake variances in POS', description: 'Open the controlled POS stock adjustment from a variance row' },
  { key: 'can_view_expenses', label: 'View expense records and reports', description: 'See expenses' },
  { key: 'can_view_sales', label: 'View sales reports', description: 'See sales' },
  { key: 'can_view_purchases', label: 'View purchase reports', description: 'See purchases' },
  { key: 'can_view_inventory_valuation', label: 'View inventory valuation', description: 'See stock value' },
  { key: 'can_export_reports', label: 'Download or print reports', description: 'PDF, Excel, Word and printing on headed paper' },
  { key: 'can_edit_records', label: 'Edit existing records', description: 'Change existing records' },
  { key: 'can_delete_records', label: 'Delete records', description: 'Delete records where allowed' },
  { key: 'can_view_customers', label: 'View customer records', description: 'See customers and balances' },
  { key: 'can_view_suppliers', label: 'View supplier records', description: 'See suppliers' },
  { key: 'can_change_prices', label: 'Change prices & give discounts at POS', description: 'Change a price or give a discount' },
  { key: 'can_edit_sales', label: 'Edit & correct posted sales', description: 'Change items, quantities or payments of a past sale' },
  { key: 'can_void_sales', label: 'Void sales', description: 'Cancel a whole sale' },
  { key: 'can_backdate', label: 'Record or change entries on earlier dates', description: 'Add or change entries from past days' },
  { key: 'can_edit_purchases', label: 'Receive & edit purchases', description: 'Receive stock and fix purchases' },
  { key: 'can_use_wholesale', label: 'Use Wholesale', description: 'Work in Wholesale (switch to it from Retail)' },
  { key: 'can_use_retail', label: 'Use Retail', description: 'Work in Retail (switch to it from Wholesale)' },
  { key: 'can_add_expense_categories', label: 'Add expense categories', description: 'The + beside Category when recording an expense' },
  { key: 'can_submit_efris', label: 'Submit selected invoices to EFRIS', description: 'Submit only invoices explicitly selected for manual EFRIS submission' },
  { key: 'can_process_glovo_orders', label: 'Process Glovo orders', description: 'Review incoming Glovo orders and update their preparation status' },
];

/* Restrictions the main administrator can place on other administrators (true = blocked). */
export type AdminPermission =
  | 'admin_manage_staff' | 'admin_settings' | 'admin_backups' | 'admin_network' | 'admin_device_access' | 'admin_updates' | 'admin_purchases'
  | 'admin_accounting' | 'admin_audit' | 'admin_void' | 'admin_day_close' | 'admin_delete_records' | 'admin_view_profits' | 'admin_backdate' | 'admin_wholesale' | 'admin_retail' | 'admin_net_profit' | 'admin_letterhead' | 'admin_stocktake' | 'admin_view_stocktake_variances' | 'admin_adjust_stock_from_stocktake' | 'admin_edit_stocktake';
export type AdminPermissions = Partial<Record<AdminPermission, boolean>>;
export const ALL_ADMIN_PERMISSIONS: { key: AdminPermission; label: string; description: string }[] = [
  { key: 'admin_manage_staff', label: 'Manage dispenser accounts', description: 'Add, change or remove staff' },
  { key: 'admin_settings', label: 'Change business settings', description: 'Pharmacy details, VAT, alerts and dispensing rules' },
  { key: 'admin_backups', label: 'Download or restore backups', description: 'Download or restore backups' },
  { key: 'admin_network', label: 'Network & Tailscale VPN', description: 'View network addresses and manage Tailscale; device blocking is controlled separately' },
  { key: 'admin_device_access', label: 'Block or unblock browser devices', description: 'Manage device access and revoke its active sessions' },
  { key: 'admin_stocktake', label: 'Use Stocktake module', description: 'View, create, count and complete stocktakes' },
  { key: 'admin_view_stocktake_variances', label: 'View stocktake variances', description: 'Access the Variances subsection and its item-level POS correction links' },
  { key: 'admin_adjust_stock_from_stocktake', label: 'Correct stocktake variances in POS', description: 'Open the controlled POS stock adjustment from a variance row' },
  { key: 'admin_edit_stocktake', label: 'Edit saved stocktake results', description: 'Change or remove counts already recorded; uncounted lines can still be counted' },
  { key: 'admin_purchases', label: 'Purchases & supplier payments', description: 'Record deliveries from suppliers and pay supplier balances' },
  { key: 'admin_accounting', label: 'Accounting', description: 'Open the chart of accounts and journal' },
  { key: 'admin_audit', label: 'Audit trail', description: 'See the log of who did what' },
  { key: 'admin_void', label: 'Void sales & expenses', description: 'Cancel posted sales and expenses' },
  { key: 'admin_day_close', label: 'Close / reopen business day', description: 'Lock or unlock a day for new transactions' },
  { key: 'admin_delete_records', label: 'Delete records', description: 'Delete products, customers, suppliers, categories and stocktakes' },
  { key: 'admin_view_profits', label: 'View costs & profits', description: 'Cost prices, margins and stock values' },
  { key: 'admin_backdate', label: 'Work on earlier dates', description: 'Add or change entries from past days' },
  { key: 'admin_wholesale', label: 'Use Wholesale', description: 'Work in Wholesale (switch to it from Retail)' },
  { key: 'admin_retail', label: 'Use Retail', description: 'Work in Retail (switch to it from Wholesale)' },
  { key: 'admin_net_profit', label: 'See net profit', description: 'Net profit card and Profit & Loss report' },
  { key: 'admin_letterhead', label: 'Letterhead & report templates', description: 'Logo, letterhead position and uploaded templates' },
];

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  username?: string;
  role: Role;
  active: boolean;
  deleted_at?: string | null;
  created_at: string;
  dispenser_permissions?: DispenserPermissions | null;
  /** Job title shown on screens, e.g. Cashier, Pharmacist, Store keeper. */
  job_title?: string | null;
  /** The main administrator - the account that set the system up. Never restricted. */
  is_owner?: boolean;
  admin_permissions?: AdminPermissions | null;
  /** Wholesale restrictions (null = same as Retail). */
  wholesale_permissions?: DispenserPermissions | null;
  admin_permissions_ws?: AdminPermissions | null;
  /** Per-module archive rights. Missing or false means no archive/restore permission. */
  archive_permissions?: RecordArchivePermissions | null;
  /** Legacy storage field retained for compatibility; private Main Administrator controls are not delegated. */
  owner_grants?: Partial<Record<OwnerArea, boolean>> | null;
  /** Main administrator explicitly allows this administrator to view the EFRIS module. */
  efris_visible?: boolean;
  /** Main administrator explicitly allows this administrator to view the Glovo setup. */
  glovo_visible?: boolean;
};

/* Private controls within Admin Controls → Main Administrator Only. */
export type OwnerArea = 'wholesale_page' | 'updates' | 'test_data';
export const OWNER_AREAS: { key: OwnerArea; label: string; description: string }[] = [
  { key: 'wholesale_page', label: 'Retail & Wholesale', description: 'Copy settings, invoice terms' },
  { key: 'updates', label: 'Updates & install', description: 'Install and roll back updates' },
  { key: 'test_data', label: 'Test data', description: 'Load or remove DEMO records' },
];

export interface Settings {
  id: number;
  pharmacy_name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
  tax_rate: number;
  tax_inclusive: boolean;
  receipt_footer: string | null;
  receipt_notice?: string | null;
  low_stock_threshold: number;
  expiry_alert_days: number;
  tin?: string | null;
  hide_audit_from_dispenser?: boolean;
  hide_settings_from_dispenser?: boolean;
  /** Hides the Glovo sales dashboard card for every user when enabled by an administrator. */
  hide_glovo_sales_card?: boolean;
  /** Hides the main administrator from ordinary staff lists while keeping audit attribution. */
  hide_owner_account?: boolean;
  /** Enables brief success/error sounds for all signed-in users (default to the legacy device preference until saved). */
  feedback_sounds?: boolean;
  receipt_width?: 58 | 80;
  receipt_font_size?: 'small' | 'medium' | 'large';
  receipt_margin_mm?: number;
  /** Maximum rows per page for the full-page A4 cash receipt (default 15, allowed 1-50). */
  a4_receipt_items_per_page?: number;
  /** Colour theme for every device (Admin Controls → Appearance), e.g. 'blue' or 'custom:#0d9488'. */
  theme?: string | null;
  /** Shared display preferences for dates and common screen labels. */
  date_format?: 'dd MMM yyyy' | 'dd/MM/yyyy' | 'MM/dd/yyyy' | 'yyyy-MM-dd';
  use_abbreviations?: boolean;
  /** Daily expiry pop-up (default on) and how many days ahead it looks (default 60). */
  expiry_popup_enabled?: boolean;
  expiry_popup_days?: number;
  require_prescription_ref?: boolean;
  /** Prevent POS sales whose discounted, pre-tax price is at or below the selected batch cost. */
  prevent_below_cost_price?: boolean;
  /** First month of the financial year, 1-12 (default 7: Uganda's July - June year). */
  financial_year_start_month?: number;
  /** Time of the automatic daily backup, HH:MM in pharmacy time (default 20:00). */
  backup_time?: string;
  /** Minutes without activity before signing the current device out (default 15). */
  session_timeout_minutes?: number;
  /** Business logo for receipts, reports and invoices (shared by all devices). */
  logo_data_url?: string | null;
  /** Enables audited inventory adjustments during stocktake completion and from POS stock lookup. */
  stock_adjustments_enabled?: boolean;
  website?: string | null;
  /** Default headed paper for downloaded reports (builtin:classic or an uploaded template id). */
  report_template_id?: string | null;
  /** Where the letterhead sits on reports and invoices: left, center or right (empty = the style's own). */
  letterhead_align?: 'left' | 'center' | 'right' | null;
  /** Fine position offsets for the letterhead header block, in millimetres. */
  letterhead_offset_x_mm?: number | null;
  letterhead_offset_y_mm?: number | null;
  /** Show the faint company-logo watermark on printable reports (default on). */
  report_watermark?: boolean;
  /** EFRIS sandbox settings. Credential material is never stored in this record. */
  efris_mode?: 'manual' | 'automatic';
  efris_branch_id?: string | null;
  efris_branch_name?: string | null;
  efris_device_no?: string | null;
  efris_device_mac?: string | null;
  efris_taxpayer_id?: string | null;
  efris_user_name?: string | null;
  efris_brn?: string | null;
  efris_legal_name?: string | null;
  efris_business_name?: string | null;
  efris_buyer_type?: string | null;
  efris_buyer_citizenship?: string | null;
  efris_buyer_sector?: string | null;
  efris_walkin_buyer_name?: string | null;
  efris_invoice_kind?: '1' | '2';
  efris_invoice_industry_code?: string | null;
  efris_payment_cash_code?: string | null;
  efris_payment_mobile_money_code?: string | null;
  efris_payment_bank_code?: string | null;
  efris_payment_card_code?: string | null;
  efris_payment_credit_code?: string | null;
  efris_longitude?: string | null;
  efris_latitude?: string | null;
  /** Expense categories added by staff (on top of the standard list). */
  expense_categories?: string[];
  /** System edition chosen by the main administrator: Retail only, Wholesale only, or both with a switch. */
  edition?: 'retail' | 'wholesale' | 'both' | null;
  /** Wholesale mode is available (system-wide; set in Retail). */
  wholesale_enabled?: boolean;
  /** Wholesale: default payment terms in days printed on invoices. */
  invoice_terms_days?: number;
  /** Date locks: no future dates; past dates only within allow_backdate_days unless allowed; books closed up to lock_before. */
  block_future_dates?: boolean;
  block_past_dates?: boolean;
  allow_backdate_days?: number;
  lock_before?: string | null;
  /** Optional online link (JSON or .zip) where the supplier publishes new versions. */
  update_url?: string | null;
  /** The network address other devices should use, when the computer has several. */
  preferred_lan_ip?: string | null;
}
export const DEFAULT_RECEIPT_NOTICE = 'Keep medicines out of reach of children.';

/** otc = over the counter, pom = prescription-only medicine, mixed = depends on the product */
export type MedicineClass = 'otc' | 'pom' | 'mixed';
export const MEDICINE_CLASSES: { id: MedicineClass; label: string; short: string; description: string }[] = [
  { id: 'otc', label: 'OTC - over the counter', short: 'OTC', description: 'Sold without a prescription' },
  { id: 'pom', label: 'Prescription-only (POM / Rx)', short: 'Rx', description: 'Needs a prescription reference at the POS' },
  { id: 'mixed', label: 'Mixed - set on each product', short: 'Mixed', description: 'Some products OTC, some prescription-only' },
];
export interface Category {
  id: string;
  name: string;
  medicine_class?: MedicineClass | null;
  created_at: string;
}

export interface Supplier {
  id: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  credit_days: number;
  opening_balance: number;
  opening_balance_paid?: number;
  notes: string | null;
  created_at: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  credit_limit: number;
  credit_days: number;
  opening_balance: number;
  opening_balance_paid?: number;
  notes: string | null;
  /** Business buyers (mainly Wholesale): contact person, TIN and pharmacy/NDA licence number. */
  contact_person?: string | null;
  tin?: string | null;
  licence_no?: string | null;
  efris_buyer_type?: string | null;
  efris_buyer_citizenship?: string | null;
  efris_buyer_sector?: string | null;
  created_at: string;
}

export interface Product {
  id: string;
  name: string;
  generic_name: string | null;
  brand_name: string | null;
  active_ingredient: string | null;
  strength: string | null;
  dosage_form: string | null;
  category_id: string | null;
  supplier_id: string | null;
  barcode: string | null;
  product_code: string | null;
  nda_number: string | null;
  prescription: boolean;
  controlled: boolean;
  is_otc: boolean;
  base_unit: string;
  purchase_unit: string;
  sell_unit: string;
  purchase_to_base: number;
  sell_to_base: number;
  min_stock: number;
  reorder_qty: number;
  reorder_custom?: boolean;
  reorder_unit?: string | null;
  reorder_to_base?: number | null;
  reorder_stock_at_save?: number | null;
  reorder_max_at_save?: number | null;
  max_stock?: number | null;
  purchase_price: number;
  sell_price: number;
  /** Persisted factor used for the last bulk Retail selling-price assignment; null means manual/unassigned. */
  sell_price_multiplier?: number | null;
  /** Persisted factor used for the last bulk Wholesale selling-price assignment; null means manual/unassigned. */
  ws_sell_price_multiplier?: number | null;
  wholesale_price: number;
  /** Price for a whole purchase pack (box, carton) - bulk / wholesale selling. 0 = worked out from the selling price. */
  pack_price?: number | null;
  /** Retail excludes stock-unit sales; Wholesale permits only the largest configured sale unit. */
  restrict_small_unit_sales?: boolean | null;
  /** Retail is limited to the stock unit; Wholesale permits the smallest configured sale unit. */
  restrict_to_small_unit_sales?: boolean | null;
  location: string | null;
  status: 'active' | 'inactive' | 'blocked' | 'discontinued';
  image_url: string | null;
  /** What kind of item this is (default medicine). */
  item_type?: ItemType | null;
  /** Batches and expiry dates are tracked (default true). Off for e.g. wheelchairs: one running stock, no dates. */
  track_expiry?: boolean | null;
  /** Require and display supplier batch / lot numbers (defaults to track_expiry for older products). */
  track_batch?: boolean | null;
  /** Require and display manufacturing dates (defaults to track_expiry for older products). */
  track_manufacture_date?: boolean | null;
  /** Exact codes assigned by URA; never inferred from local categories. */
  efris_item_code?: string | null;
  efris_goods_category_id?: string | null;
  efris_goods_category_name?: string | null;
  efris_tax_category_code?: string | null;
  efris_unit_of_measure?: string | null;
  efris_tax_rate?: number | null;
  efris_tax_rate_name?: string | null;
  efris_deemed_flag?: string | null;
  efris_excise_flag?: string | null;
  efris_vat_applicable_flag?: string | null;
  created_at: string;
  updated_at: string;
  category?: Category | null;
  supplier?: Supplier | null;
}

export type Edition = 'retail' | 'wholesale' | 'both';
export const editionOf = (s: { edition?: string | null; wholesale_enabled?: boolean | null }): Edition => (s.edition === 'retail' || s.edition === 'wholesale' || s.edition === 'both' ? s.edition : s.wholesale_enabled ? 'both' : 'retail');
export type ItemType = 'medicine' | 'supply' | 'device' | 'cosmetic' | 'other';
export const ITEM_TYPES: { id: ItemType; label: string; short: string; hint: string; expiry: boolean }[] = [
  { id: 'medicine', label: 'Medicine', short: 'Medicine', hint: 'Tablets, syrups, injections', expiry: true },
  { id: 'supply', label: 'Medical supply', short: 'Supply', hint: 'Gloves, syringes, sanitizer, dressings', expiry: true },
  { id: 'device', label: 'Device or equipment', short: 'Device', hint: 'Wheelchairs, BP machines, crutches', expiry: false },
  { id: 'cosmetic', label: 'Cosmetic or personal care', short: 'Cosmetic', hint: 'Lotions, soaps, baby care', expiry: true },
  { id: 'other', label: 'Other', short: 'Other', hint: 'Anything else you sell', expiry: false },
];
export const itemTypeOf = (p: { item_type?: ItemType | null } | null | undefined): ItemType => (p?.item_type as ItemType) || 'medicine';
export const isMedicine = (p: { item_type?: ItemType | null } | null | undefined) => itemTypeOf(p) === 'medicine';
/** Batches and expiry dates are needed for this product. */
export const tracksExpiry = (p: { track_expiry?: boolean | null } | null | undefined) => p?.track_expiry !== false;
export const tracksBatch = (p: { track_batch?: boolean | null; track_expiry?: boolean | null } | null | undefined) => p?.track_batch ?? tracksExpiry(p);
export const tracksManufactureDate = (p: { track_manufacture_date?: boolean | null; track_expiry?: boolean | null } | null | undefined) => p?.track_manufacture_date ?? tracksExpiry(p);

export type BatchStatus = 'active' | 'quarantined' | 'recalled' | 'expired' | 'disposed';

export interface Batch {
  id: string;
  product_id: string;
  batch_no: string;
  manufacture_date: string | null;
  expiry_date: string | null;
  quantity_base: number;
  purchase_cost: number;
  supplier_id: string | null;
  status: BatchStatus;
  received_at: string;
  created_at: string;
  product?: Product | null;
}

export interface SaleItemInput {
  product_id: string;
  batch_id: string;
  quantity_sell: number;
  quantity_base: number;
  unit: string;
  unit_price: number;
  cost_price: number;
  discount: number;
  line_total: number;
  name: string;
  batch_no: string;
  expiry_date: string | null;
  manufacture_date: string | null;
}

export interface PaymentInput {
  method: 'cash' | 'mobile_money' | 'bank' | 'card' | 'credit';
  amount: number;
  reference?: string;
}

export interface Sale {
  id: string;
  reference: string;
  customer_id: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paid: number;
  balance: number;
  payment_status: 'paid' | 'credit' | 'partial';
  status: 'completed' | 'held' | 'voided' | 'returned';
  served_by: string | null;
  notes: string | null;
  prescription_ref?: string | null;
  cash_tendered?: number | null;
  change_given?: number | null;
  void_reason?: string | null;
  voided_at?: string | null;
  created_at: string;
  customer?: Customer | null;
  sale_items?: SaleItemRow[];
  sale_payments?: SalePaymentRow[];
}

export interface SaleItemRow {
  id: string;
  sale_id: string;
  product_id: string;
  batch_id: string | null;
  quantity_sell: number;
  quantity_base: number;
  unit: string;
  unit_price: number;
  cost_price: number;
  discount: number;
  line_total: number;
  product_name?: string;
  batch_no?: string;
  expiry_date?: string | null;
  product?: Product | null;
}

export interface SalePaymentRow {
  id: string;
  sale_id: string;
  method: string;
  amount: number;
  reference: string | null;
  kind?: 'sale' | 'debt_payment';
  created_at: string;
}

export interface Purchase {
  id: string;
  reference: string;
  supplier_id: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paid: number;
  balance: number;
  payment_status: 'paid' | 'unpaid' | 'partial';
  status: 'ordered' | 'received' | 'cancelled';
  received_by: string | null;
  notes: string | null;
  invoice_no?: string | null;
  payment_method?: string | null;
  created_at: string;
  supplier?: Supplier | null;
  purchase_items?: PurchaseItemRow[];
}

export interface PurchaseItemRow {
  id: string;
  purchase_id: string;
  product_id: string;
  batch_no: string | null;
  manufacture_date: string | null;
  expiry_date: string | null;
  quantity_purchase: number;
  quantity_base: number;
  unit: string;
  unit_cost: number;
  line_total: number;
  sell_price: number | null;
  product?: Product | null;
}

export interface Expense {
  id: string;
  category: string;
  description: string | null;
  amount: number;
  payment_method: 'cash' | 'mobile_money' | 'bank' | 'card';
  reference: string | null;
  expense_date: string;
  recorded_by: string | null;
  status?: 'posted' | 'voided';
  void_reason?: string | null;
  created_at: string;
}

export interface Account {
  id: string;
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  opening_balance: number;
  due_date?: string | null;
  created_at: string;
}

export interface JournalEntry {
  id: string;
  reference: string | null;
  account_id: string;
  debit: number;
  credit: number;
  description: string | null;
  source: string | null;
  source_id?: string | null;
  entry_date: string;
  created_at: string;
  account?: Account | null;
}

export type StocktakeStatus = 'draft' | 'in_progress' | 'completed' | 'cancelled';

export interface StocktakePOSAdjustment {
  productId: string;
  stocktakeId: string;
  stocktakeItemId: string;
  stocktakeItemRevision: number;
  reference: string;
}

export interface Stocktake {
  id: string;
  reference: string | null;
  status: StocktakeStatus;
  notes: string | null;
  started_by: string | null;
  completed_at: string | null;
  adjustments_posted?: boolean;
  edit_count?: number;
  adjustment_summary?: { counted: number; shortage_qty: number; shortage_value: number; surplus_qty: number; surplus_value: number; unapplied: { product: string; quantity: number; note: string }[] } | null;
  created_at: string;
  stocktake_items?: StocktakeItemRow[];
}

export interface StocktakeItemRow {
  id: string;
  stocktake_id: string;
  product_id: string;
  system_qty: number;
  counted_qty: number | null;
  variance: number;
  notes: string | null;
  revision?: number;
  created_at: string;
  product?: Product | null;
}

/*
 * Job titles for staff. Each comes with a starting set of blocked features, which the administrator
 * can still change per person (Admin Controls → Staff & access → Restrictions). "Other" lets you type any title.
 */
const B = (...keys: DispenserPermission[]): DispenserPermissions => Object.fromEntries(keys.map((k) => [k, true]));
/** The full restriction set for a job title: listed keys blocked, everything else allowed. */
/* Rights that stay blocked in every job-title preset unless the preset lists them as allowed. */
const PRESET_KEEP_BLOCKED: DispenserPermission[] = ['can_use_wholesale', 'can_view_profits', 'can_view_net_profit', 'can_submit_efris', 'can_process_glovo_orders', 'can_view_stocktake_variances', 'can_adjust_stock_from_stocktake', 'can_view_pos_costs', 'can_discontinue_products'];
export const presetPermissions = (blocks: DispenserPermissions, allows: DispenserPermission[] = []): DispenserPermissions => Object.fromEntries(ALL_DISPENSER_PERMISSIONS.map((x) => [x.key, PRESET_KEEP_BLOCKED.includes(x.key) ? !allows.includes(x.key) : blocks[x.key] === true]));
export const JOB_TITLES: { title: string; description: string; blocks: DispenserPermissions; allows?: DispenserPermission[] }[] = [
  { title: 'Dispenser', description: 'Sells and manages stock', blocks: B('can_change_prices', 'can_edit_purchases', 'can_edit_sales', 'can_void_sales', 'can_backdate') },
  { title: 'Pharmacist', description: 'Full pharmacy work incl. prices and purchases', blocks: B('can_edit_sales', 'can_void_sales', 'can_backdate') },
  { title: 'Cashier', description: 'Sells and takes payments only', blocks: B('can_manage_products', 'can_create_stocktake', 'can_view_profits', 'can_view_purchases', 'can_view_inventory_valuation', 'can_view_suppliers', 'can_edit_suppliers', 'can_edit_records', 'can_delete_records', 'can_change_prices', 'can_view_reports', 'can_record_expenses', 'can_view_expenses', 'can_export_reports', 'can_edit_purchases', 'can_edit_sales', 'can_void_sales', 'can_backdate') },
  { title: 'Store keeper', description: 'Receives and counts stock, no selling', blocks: B('can_sell', 'can_view_profits', 'can_change_prices', 'can_view_sales', 'can_view_customers', 'can_edit_customers', 'can_record_expenses', 'can_view_expenses', 'can_delete_records', 'can_edit_sales', 'can_void_sales', 'can_backdate') },
  { title: 'Accountant', description: 'Views sales, expenses and reports', blocks: B('can_sell', 'can_manage_products', 'can_create_stocktake', 'can_change_prices', 'can_edit_customers', 'can_edit_suppliers', 'can_delete_records', 'can_edit_purchases', 'can_edit_sales', 'can_void_sales', 'can_backdate') },
  { title: 'Receptionist', description: 'Registers patients and takes payments', blocks: B('can_manage_products', 'can_create_stocktake', 'can_view_profits', 'can_view_purchases', 'can_view_inventory_valuation', 'can_view_suppliers', 'can_edit_suppliers', 'can_change_prices', 'can_delete_records', 'can_record_expenses', 'can_view_expenses', 'can_view_reports', 'can_edit_purchases', 'can_edit_sales', 'can_void_sales', 'can_backdate') },
  { title: 'Nurse', description: 'Patients and dispensing', blocks: B('can_view_profits', 'can_view_purchases', 'can_view_inventory_valuation', 'can_change_prices', 'can_delete_records', 'can_record_expenses', 'can_view_expenses', 'can_edit_suppliers', 'can_edit_purchases', 'can_edit_sales', 'can_void_sales', 'can_backdate') },
];
export const roleLabel = (p: { role: Role; is_owner?: boolean; job_title?: string | null }) => p.is_owner ? 'Main administrator' : p.job_title || (p.role === 'admin' ? 'Administrator' : 'Staff');

/* Restrictions are set separately for Retail and Wholesale. These stay the same on both sides. */
export const GLOBAL_STAFF_KEYS = new Set<string>(['can_use_retail', 'can_use_wholesale', 'can_submit_efris', 'can_process_glovo_orders']);
export const GLOBAL_ADMIN_KEYS = new Set<string>(['admin_manage_staff', 'admin_backups', 'admin_network', 'admin_device_access', 'admin_retail', 'admin_wholesale']);
const inWholesale = () => { try { return localStorage.getItem('pm-mode') === 'wholesale'; } catch { return false; } };
export const staffPermsFor = (p: Profile, key: string) => (inWholesale() && !GLOBAL_STAFF_KEYS.has(key) && p.wholesale_permissions ? p.wholesale_permissions : p.dispenser_permissions);
export const adminPermsFor = (p: Profile, key: string) => (inWholesale() && !GLOBAL_ADMIN_KEYS.has(key) && p.admin_permissions_ws ? p.admin_permissions_ws : p.admin_permissions);
