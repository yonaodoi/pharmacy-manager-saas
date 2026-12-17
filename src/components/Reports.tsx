 
import { openReport, takeReportRequest, OPEN_REPORT_EVENT, type ReportLink } from '@/lib/reportLink';
import { auditText, ACTION_LABEL, ENTITY_LABEL } from '@/lib/auditText';
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest, localDb, formatUGX, formatNumber, formatMoney, formatDate, formatDateTime, dayStartIso, dayEndIso, localDateKey, daysUntil, todayKey, PAYMENT_LABELS } from '@/lib/local-db';
import { displayLabel } from '@/lib/displayPreferences';
import { Card, CardHeader, PageHeader, Input, SearchInput, EmptyState, ExportMenu, StatPill, Button, Modal, Loading, DateRangeBar, defaultRange, toast, confirmDialog, Select, revealIfHidden, CollapsibleSection } from '@/components/ui';
import { ExportColumn, exportAll } from '@/lib/exports';
import { reportSummaryRowSizes } from '@/lib/reportLayout';
import { calculateReorderOrder, reorderForPackCount, reorderNeed, switchReorderUnit } from '@/lib/reorder';
import { buildStocktakeReportRows } from '@/lib/stocktakeReport';
import { useAuth } from '@/lib/auth';
import { DispenserPermission, AdminPermission, itemTypeOf, ITEM_TYPES, editionOf, isBlocked, tracksBatch, tracksExpiry } from '@/lib/types';
import { getMode, modeLabel, type Mode } from '@/lib/mode';
import { EditPurchase, useCanEditPurchases } from '@/components/Purchases';
import { fetchNetProfit, ProfitBridge, NetTrend, trendPoints, useCanSeeNetProfit } from '@/components/NetProfit';
import { ExpenseModal, useCanEditExpense } from '@/components/Expenses';
import { listenForAltNumberShortcuts, sortAlphabetically } from '@/lib/keyboardShortcuts';
import { businessDayEndIso, businessDayStartIso, filterBusinessDateRows } from '@/lib/businessTime';
import { profitByUser } from '@/lib/profitByUser';
import { buildFinancialStatements } from '@/lib/financialStatements';
import { indexPaymentAllocationsBySale, indexPurchasesBySupplier } from '@/lib/reportIndexes';
import { useBusinessDay } from '@/lib/useBusinessDay';
import { Trophy, BarChart3, Banknote, TrendingUp, Receipt, Boxes, Clock, ShoppingBasket, Truck, Wallet, Users, FileHeart, ArrowLeftRight, Lock, Unlock, Pencil, Save, Tags, Percent, FileText, ClipboardCheck, Building2, HandCoins, Scale, BookOpen, ScrollText, ChevronLeft, ChevronRight, FileCheck2 } from 'lucide-react';

type ReportId = 'sales_by_user' | 'profit_by_user' | 'sales_category' | 'vat' | 'customer_statement' | 'stocktakes' | 'creditors' | 'payments_in' | 'payments_out' | 'balance_sheet' | 'profit_and_loss' | 'cash_flow' | 'statement_of_equity' | 'trial_balance' | 'audit' | 'day_closures' | 'net_profit' | 'sales_summary' | 'sales_list' | 'profit' | 'cashup' | 'inventory' | 'expiry' | 'reorder' | 'purchases' | 'expenses' | 'debtors' | 'rx_register' | 'movement' | 'efris_status' | 'glovo_sales';
type EditKind = 'purchase' | 'expense';
type Section = { title: string; columns: ExportColumn[]; rows: any[]; editKind?: EditKind; rowLink?: (r: any) => ReportLink | null };
type RowLink = (r: any) => ReportLink | null;
type Result = { rowLink?: RowLink; summary: { label: string; value: string; tone?: 'green' | 'amber' | 'red' | 'gray'; link?: ReportLink; hint?: string }[]; columns: ExportColumn[]; rows: any[]; sections?: Section[]; note?: ReactNode; visual?: ReactNode; landscape?: boolean; filter?: { label: string; all: string; options: { value: string; label: string }[] }; editKind?: EditKind; filterText?: string };
type Def = { id: ReportId; title: string; group: string; icon: typeof BarChart3; needs: DispenserPermission[]; admin?: AdminPermission; adminAlso?: AdminPermission; mode: 'range' | 'day' | 'none'; description: string };

const REPORTS: Def[] = [
  { id: 'sales_summary', title: 'Sales summary', group: 'Sales', icon: BarChart3, needs: ['can_view_sales'], mode: 'range', description: 'Totals by day, payment method, product and staff' },
  { id: 'sales_by_user', title: 'Sales by user', group: 'Sales', icon: Trophy, needs: ['can_view_sales'], mode: 'range', description: 'Each user\'s sales and the top performer' },
  { id: 'profit_by_user', title: 'Profit by user', group: 'Sales', icon: TrendingUp, needs: ['can_view_sales', 'can_view_profits'], mode: 'range', description: 'Sales revenue, cost of goods and gross profit by user' },
  { id: 'sales_list', title: 'Sales transactions', group: 'Sales', icon: Receipt, needs: ['can_view_sales'], mode: 'range', description: 'Every receipt in the period' },
  { id: 'profit', title: 'Profit by product', group: 'Sales', icon: TrendingUp, needs: ['can_view_sales', 'can_view_profits'], mode: 'range', description: 'Revenue, cost, gross margin and net profit' },
  { id: 'sales_category', title: 'Sales by category', group: 'Sales', icon: Tags, needs: ['can_view_sales'], mode: 'range', description: 'Sales by category, kind of item and staff' },
  { id: 'vat', title: 'VAT summary', group: 'Sales', icon: Percent, needs: ['can_view_sales'], mode: 'range', description: 'Sales before and after VAT, by day' },
  { id: 'customer_statement', title: 'Customer statement', group: 'Sales', icon: FileText, needs: ['can_view_customers', 'can_view_sales'], mode: 'range', description: 'One customer: credit sales, payments and running balance' },
  { id: 'cashup', title: 'Daily cash-up', group: 'Sales', icon: Banknote, needs: ['can_view_sales'], mode: 'day', description: 'Money in and out by method; expected cash in drawer' },
  { id: 'rx_register', title: 'Prescription register', group: 'Sales', icon: FileHeart, needs: ['can_view_sales'], mode: 'range', description: 'Prescription-only and controlled medicines dispensed' },
  { id: 'efris_status', title: 'EFRIS invoice status', group: 'Integrations', icon: FileCheck2, needs: ['can_view_sales'], mode: 'range', description: 'Submission status and URA fiscal document numbers; send invoices from POS' },
  { id: 'glovo_sales', title: 'Glovo sales', group: 'Integrations', icon: Truck, needs: ['can_view_sales'], mode: 'range', description: 'Completed pharmacy sales linked to Glovo orders; process orders from POS' },
  { id: 'inventory', title: 'Inventory by item type', group: 'Stock', icon: Boxes, needs: ['can_view_inventory_valuation', 'can_view_costs'], mode: 'range', description: 'Opening, sold and closing quantities by batch, with expiry and values' },
  { id: 'expiry', title: 'Expiry report', group: 'Stock', icon: Clock, needs: [], mode: 'none', description: 'Expired and soon-to-expire batches' },
  { id: 'reorder', title: 'Reorder list', group: 'Stock', icon: ShoppingBasket, needs: [], mode: 'none', description: 'Products at or below minimum stock' },
  { id: 'stocktakes', title: 'Stocktake results', group: 'Stock', icon: ClipboardCheck, needs: ['can_view_reports'], mode: 'range', description: 'Counted vs system stock, shortages and surpluses' },
  { id: 'movement', title: 'Stock movements', group: 'Stock', icon: ArrowLeftRight, needs: ['can_view_reports'], mode: 'range', description: 'Receipts, sales, adjustments and disposals' },
  { id: 'net_profit', title: 'Net profit (Profit & Loss)', group: 'Money', icon: TrendingUp, needs: ['can_view_profits', 'can_view_expenses', 'can_view_net_profit'], adminAlso: 'admin_net_profit', mode: 'range', description: 'What is left after cost of goods, stock losses and expenses' },
  { id: 'purchases', title: 'Purchases', group: 'Money', icon: Truck, needs: ['can_view_purchases'], mode: 'range', description: 'Deliveries by supplier' },
  { id: 'expenses', title: 'Expenses', group: 'Money', icon: Wallet, needs: ['can_view_expenses'], mode: 'range', description: 'Running costs by category' },
  { id: 'creditors', title: 'Creditors (what you owe)', group: 'Money', icon: Building2, needs: ['can_view_purchases'], mode: 'none', description: 'Supplier balances still to pay' },
  { id: 'payments_in', title: 'Customer payments received', group: 'Money', icon: HandCoins, needs: ['can_view_customers', 'can_view_sales'], mode: 'range', description: 'Debts collected, by method' },
  { id: 'payments_out', title: 'Supplier payments', group: 'Money', icon: Banknote, needs: ['can_view_purchases'], mode: 'range', description: 'Money paid to suppliers, by method' },
  { id: 'balance_sheet', title: 'Statement of financial position', group: 'Accounts', icon: Scale, needs: [], admin: 'admin_accounting', mode: 'range', description: 'Assets, liabilities, equity and a balance check at the end date' },
  { id: 'profit_and_loss', title: 'Profit & Loss statement', group: 'Accounts', icon: TrendingUp, needs: [], admin: 'admin_accounting', adminAlso: 'admin_net_profit', mode: 'range', description: 'Revenue, inventory-based cost of goods sold, operating profit and net profit' },
  { id: 'cash_flow', title: 'Cash flow statement', group: 'Accounts', icon: ArrowLeftRight, needs: [], admin: 'admin_accounting', mode: 'range', description: 'Indirect operating cash flow, investing, financing and ending cash' },
  { id: 'statement_of_equity', title: 'Statement of changes in equity', group: 'Accounts', icon: HandCoins, needs: [], admin: 'admin_accounting', adminAlso: 'admin_net_profit', mode: 'range', description: 'Opening equity, contributions, period profit, drawings and closing equity' },
  { id: 'trial_balance', title: 'Trial balance', group: 'Accounts', icon: BookOpen, needs: [], admin: 'admin_accounting', mode: 'range', description: 'Every account, debits and credits, at the end date' },
  { id: 'audit', title: 'Audit trail', group: 'Admin', icon: ScrollText, needs: [], admin: 'admin_audit', mode: 'range', description: 'Who did what, and when' },
  { id: 'day_closures', title: 'Closed days', group: 'Admin', icon: Lock, needs: [], admin: 'admin_day_close', mode: 'range', description: 'Business days closed and reopened' },
  { id: 'debtors', title: 'Debtors ageing', group: 'Money', icon: Users, needs: ['can_view_customers', 'can_view_sales'], mode: 'none', description: 'Who owes you, and for how long' },
];
const SORTED_REPORTS = sortAlphabetically(REPORTS, (report) => report.title);
const COMBINED_REPORTS = new Set<ReportId>(['sales_by_user', 'profit_by_user', 'sales_category', 'vat', 'customer_statement', 'creditors', 'payments_in', 'payments_out', 'balance_sheet', 'profit_and_loss', 'cash_flow', 'statement_of_equity', 'trial_balance', 'audit', 'day_closures', 'net_profit', 'sales_summary', 'sales_list', 'profit', 'cashup', 'purchases', 'expenses', 'debtors', 'rx_register']);

const money = (key: string, label: string, total = true): ExportColumn => ({ key, label, type: 'money', total });
const count = (key: string, label: string, total = false): ExportColumn => ({ key, label: label.replace(/\bqty\b/gi, displayLabel('quantity', 'qty')), type: 'number', total });
const INVENTORY_CLASSES = [
  { value: 'otc', label: 'OTC medicines' },
  { value: 'prescription', label: 'Prescription medicines (POM)' },
  { value: 'controlled', label: 'Controlled medicines' },
  { value: 'supply', label: 'Medical supplies' },
  { value: 'device', label: 'Devices & equipment' },
  { value: 'cosmetic', label: 'Cosmetics & personal care' },
  { value: 'other', label: 'Other items' },
];
const inventoryClass = (product: any) => {
  const type = itemTypeOf(product);
  if (type !== 'medicine') return type;
  return product.controlled ? 'controlled' : product.prescription ? 'prescription' : 'otc';
};

export function Reports() {
  const { hasPermission, profile, adminCan, settings } = useAuth();
  const canManageProducts = hasPermission('can_manage_products');
  const canChangePrices = hasPermission('can_change_prices');
  const canViewCosts = hasPermission('can_view_costs');
  const canExportReports = hasPermission('can_export_reports');
  const canSeeNetProfit = useCanSeeNetProfit();
  const { businessDay } = useBusinessDay();
  const isAdmin = profile?.role === 'admin' && adminCan('admin_day_close');
  const available = SORTED_REPORTS.filter((r) => (r.admin ? profile?.role === 'admin' && adminCan(r.admin) : true) && (r.adminAlso && profile?.role === 'admin' ? adminCan(r.adminAlso) : true) && r.needs.every((p) => hasPermission(p)));
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [navSearch, setNavSearch] = useState('');
  const availableRef = useRef(available); availableRef.current = available;
  const [combined, setCombined] = useState(false);
  const [firstRequest] = useState(() => takeReportRequest());
  const request = useRef(firstRequest);
  const [id, setId] = useState<ReportId>(() => (available.find((r) => r.id === request.current.report)?.id) || available[0]?.id || 'expiry');
  const [range, setRange] = useState(() => request.current.range || defaultRange(30));
  const [day, setDay] = useState(todayKey());
  const dayEdited = useRef(false);
  const previousBusinessDate = useRef<string | null>(null);
  const [expDays, setExpDays] = useState(Number(settings.expiry_alert_days || 90));
  const [float, setFloat] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dayClosed, setDayClosed] = useState(false);
  const [filter, setFilter] = useState(request.current.filter);
  const keepFilter = useRef(!!request.current.filter);
  const reportRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<{ kind: EditKind; row: any; suppliers?: any[] } | null>(null);
  const canEditPurchases = useCanEditPurchases();
  const canEditExpense = useCanEditExpense();
  useEffect(() => listenForAltNumberShortcuts(() => Math.min(10, availableRef.current.length), (index) => {
    const report = availableRef.current[index];
    if (!report) return;
    setNavSearch('');
    setId(report.id);
    revealIfHidden(reportRef.current);
  }), []);
  const def = REPORTS.find((r) => r.id === id) || available[0];
  useEffect(() => {
    if (!businessDay) return;
    const previous = previousBusinessDate.current;
    previousBusinessDate.current = businessDay.businessDate;
    if (previous === null) {
      if (!dayEdited.current) setDay(businessDay.businessDate);
    } else if (previous !== businessDay.businessDate && day === previous) {
      setDay(businessDay.businessDate);
    }
  }, [businessDay, day]);
  const summaryRows: Result['summary'][] = [];
  if (result) {
    let offset = 0;
    for (const size of reportSummaryRowSizes(result.summary.length)) {
      summaryRows.push(result.summary.slice(offset, offset + size));
      offset += size;
    }
  }
  const activeMode = getMode();
  const reportAllowedInMode = useCallback((report: Def, mode: Mode) => {
    if (!profile) return false;
    if (profile.role === 'admin') {
      if (profile.is_owner) return true;
      const permissions = mode === 'wholesale' ? profile.admin_permissions_ws ?? profile.admin_permissions : profile.admin_permissions;
      const restricted = (permission?: AdminPermission) => !!permission && permissions?.[permission] === true;
      const mapped: Partial<Record<DispenserPermission, AdminPermission>> = { can_view_costs: 'admin_view_profits', can_view_profits: 'admin_view_profits', can_view_net_profit: 'admin_net_profit' };
      return !restricted(mode === 'wholesale' ? 'admin_wholesale' : 'admin_retail') && !restricted(report.admin) && !restricted(report.adminAlso) && report.needs.every((need) => !restricted(mapped[need]));
    }
    if (report.admin) return false;
    if (isBlocked(profile.dispenser_permissions, mode === 'wholesale' ? 'can_use_wholesale' : 'can_use_retail')) return false;
    const permissions = mode === 'wholesale' ? profile.wholesale_permissions ?? profile.dispenser_permissions : profile.dispenser_permissions;
    return report.needs.every((need) => need !== 'can_view_profits' && need !== 'can_view_net_profit' && !isBlocked(permissions, need));
  }, [profile]);
  const mayCombineThisReport = editionOf(settings) === 'both' && COMBINED_REPORTS.has(id) && reportAllowedInMode(def, 'retail') && reportAllowedInMode(def, 'wholesale');
  const netReport = REPORTS.find((r) => r.id === 'net_profit')!;
  useEffect(() => { if (keepFilter.current) { keepFilter.current = false; return; } setFilter(''); }, [id]);
  // Opened from elsewhere while Reports is already open (Dashboard tile, a linked row, a notice).
  useEffect(() => {
    const h = () => { const r = takeReportRequest(); const want = available.find((x) => x.id === r.report)?.id; if (!want) return; if (r.filter) keepFilter.current = want !== id; setId(want); setFilter(r.filter); if (r.range) setRange(r.range); revealIfHidden(reportRef.current); };
    window.addEventListener(OPEN_REPORT_EVENT, h); return () => window.removeEventListener(OPEN_REPORT_EVENT, h);
  });

  const run = useCallback(async () => {
    if (id === 'cashup' && !businessDay) { setBusy(true); return; }
    setBusy(true); setError('');
    try { setResult(await build(id, range, day, expDays, float, filter, combined && mayCombineThisReport ? 'combined' : activeMode, canSeeNetProfit, (mode) => reportAllowedInMode(netReport, mode), businessDay?.businessTimeZone)); }
    catch (e) { setResult(null); setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }, [id, range, day, expDays, float, filter, combined, mayCombineThisReport, activeMode, canSeeNetProfit, reportAllowedInMode, netReport, businessDay]);
  const openEdit = async (kind: EditKind, row: any) => {
    if (kind === 'purchase') { const { data } = await localDb.from('suppliers').select('*').order('name'); setEditing({ kind, row, suppliers: data || [] }); }
    else setEditing({ kind, row });
  };
  const actionFor = (kind?: EditKind) => {
    if (kind === 'purchase' && canEditPurchases) return (r: any) => <Button size="sm" variant="ghost" onClick={() => void openEdit('purchase', r)}><Pencil size={13} /> Edit</Button>;
    if (kind === 'expense') return (r: any) => (canEditExpense(r) ? <Button size="sm" variant="ghost" onClick={() => void openEdit('expense', r)}><Pencil size={13} /> Edit</Button> : null);
    return undefined;
  };
  useEffect(() => { void run(); }, [run]);
  // Reports stay up to date by themselves: again when the window comes back into view and when stock changes.
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') void run(); };
    document.addEventListener('visibilitychange', again); window.addEventListener('pharmacy-stock-event', again);
    return () => { document.removeEventListener('visibilitychange', again); window.removeEventListener('pharmacy-stock-event', again); };
  }, [run]);
  const checkDay = useCallback(async () => { if (!isAdmin || !businessDay) return; const { data } = await localDb.from('day_closures').select('*').eq('business_date', businessDay.businessDate); setDayClosed((data || []).some((c: any) => ['closed', 'sent'].includes(c.status))); }, [isAdmin, businessDay]);
  useEffect(() => { void checkDay(); }, [checkDay]);

  const toggleDay = async () => {
    if (!businessDay) return;
    const businessDate = businessDay.businessDate;
    const closing = !dayClosed;
    if (!(await confirmDialog({ title: closing ? `Close business day ${formatDate(businessDate)}?` : 'Reopen today?', message: closing ? 'Nothing more can be recorded today until it is reopened. Print the cash-up first.' : 'Staff will be able to record transactions for today again.', confirmLabel: closing ? 'Close day' : 'Reopen day', danger: closing }))) return;
    const r = await localDb.rpc(closing ? 'close_business_day' : 'reopen_business_day', { p_date: businessDate });
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast(r.data?.message || 'Done.', 'success'); void checkDay(); window.dispatchEvent(new Event('pharmacy-day-status-changed'));
  };

  if (!available.length) return <div><PageHeader title="Reports" /><Card><EmptyState message="You have no reports. Ask an administrator." /></Card></div>;
  const periodText = def.mode === 'range' ? `${formatDate(range.from)} - ${formatDate(range.to)}` : def.mode === 'day' ? formatDate(day) : `As at ${formatDateTime(new Date())}`;
  const searchReports = navSearch.trim().toLowerCase();
  const filteredReports = available.filter((r) => !searchReports || `${r.title} ${r.description} ${r.group}`.toLowerCase().includes(searchReports));
  return (
    <div>
      <PageHeader title="Reports" subtitle="Pick a report and period" action={isAdmin ? <Button variant={dayClosed ? 'outline' : 'secondary'} onClick={() => void toggleDay()}>{dayClosed ? <><Unlock size={15} /> Reopen today</> : <><Lock size={15} /> Close business day</>}</Button> : undefined} />
      <div className={`grid grid-cols-1 ${navCollapsed ? 'lg:grid-cols-[64px_minmax(0,1fr)]' : 'lg:grid-cols-[260px_minmax(0,1fr)]'} gap-4 items-start`}>
        <Card className="p-2 lg:sticky lg:top-20">
          <div className={`flex items-center mb-2 ${navCollapsed ? 'justify-center' : 'justify-between px-1'}`}>
            {!navCollapsed && <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reports</span>}
            <Button size="sm" variant="ghost" aria-label={navCollapsed ? 'Expand reports navigation' : 'Collapse reports navigation'} title={navCollapsed ? 'Expand reports navigation' : 'Collapse reports navigation'} onClick={() => setNavCollapsed((value) => !value)}>
              {navCollapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
            </Button>
          </div>
          {!navCollapsed && <SearchInput value={navSearch} onChange={setNavSearch} placeholder="Search reports…" className="mb-2" />}
          {filteredReports.map((r) => { const Icon = r.icon; return (
            <button key={r.id} type="button" aria-label={r.title} title={navCollapsed ? r.title : undefined} onClick={() => { setId(r.id); revealIfHidden(reportRef.current); }} className={`w-full text-left flex items-center ${navCollapsed ? 'justify-center' : 'gap-2.5'} px-2.5 py-2 rounded-lg text-sm ${id === r.id ? 'bg-brand-50 text-brand-800 font-medium' : 'text-slate-700 hover:bg-slate-50'}`}><Icon size={15} className="shrink-0" />{!navCollapsed && <span className="min-w-0 flex-1 truncate">{r.title}</span>}</button>
          ); })}
          {filteredReports.length === 0 && !navCollapsed && <p className="px-2 py-3 text-sm text-slate-500">No reports match that search.</p>}
        </Card>
        <div ref={reportRef} className="min-w-0 space-y-4 scroll-mt-20">
          <Card className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3"><div><h2 className="text-lg font-semibold text-slate-900">{def.title}</h2><p className="text-sm text-slate-500">{def.description}</p></div>
              {result && <ExportMenu baseName={def.id.replace(/_/g, '-')} columns={result.columns} rows={result.rows} options={{ title: def.title, subtitle: result.filterText ? `${periodText} · ${result.filterText}` : periodText, summary: result.summary.map(({ label, value }) => ({ label, value })), sections: result.sections, landscape: result.landscape }} />}</div>
            {(mayCombineThisReport || def.mode === 'range' || def.id === 'expiry') && <CollapsibleSection id={`report-filters-${def.id}`} title="Report filters & scope" className="mb-3"><div className="p-3 space-y-3">
              {mayCombineThisReport && <Select label="Report data" value={combined ? 'combined' : 'current'} onChange={(e) => { setCombined(e.target.value === 'combined'); setFilter(''); }} className="w-64"><option value="current">{modeLabel(activeMode)} only</option><option value="combined">Retail + Wholesale</option></Select>}
              {def.mode === 'range' && <DateRangeBar value={range} onChange={setRange} fyStartMonth={Number(settings.financial_year_start_month) || 7}>{result?.filter && <Select label={result.filter.label} value={filter} onChange={(e) => setFilter(e.target.value)} className="w-60"><option value="">{result.filter.all}</option>{result.filter.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>}</DateRangeBar>}
              {def.id === 'expiry' && <Input label="Show batches expiring within (days)" type="number" min="0" value={expDays} onChange={(e) => setExpDays(Math.max(0, Number(e.target.value)))} className="w-64" />}
            </div></CollapsibleSection>}
            {def.mode === 'day' && <div className="flex flex-wrap gap-3"><Input label="Day" type="date" max={id === 'cashup' ? businessDay?.businessDate || todayKey() : todayKey()} value={day} onChange={(e) => { dayEdited.current = true; setDay(e.target.value || businessDay?.businessDate || todayKey()); }} className="w-48" /><Input label="Opening cash float (UGX)" type="number" min="0" value={float || ''} placeholder="0" onChange={(e) => setFloat(Math.max(0, Number(e.target.value)))} className="w-56" hint="Cash in the drawer at opening" /></div>}
          </Card>
          {busy && !result ? <Loading label="Preparing report…" /> : error ? <Card className="p-5 border-amber-200 bg-amber-50 text-sm text-amber-900">This report could not be prepared: {error} <Button size="sm" variant="outline" className="ml-2" onClick={() => void run()}>Try again</Button></Card> : result && (
            <div className={`space-y-4 ${busy ? 'opacity-60' : ''}`}>
              {result.summary.length > 0 && def.id !== 'reorder' && <div className="space-y-3">{summaryRows.map((cards, row) => <div key={row} className={`grid gap-3 ${cards.length === 1 ? 'grid-cols-1' : cards.length === 2 ? 'grid-cols-1 sm:grid-cols-2 max-w-3xl mx-auto' : 'grid-cols-1 md:grid-cols-3'}`}>{cards.map((s) => <button key={s.label} type="button" data-testid="report-card" className="text-left rounded-xl transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" title={s.link ? 'Open the report' : 'Go to the details'} onClick={() => (s.link ? openReport(s.link) : document.getElementById('report-rows')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))}><StatPill label={s.label} value={s.value} tone={s.tone || 'gray'} hint={s.hint} /></button>)}</div>)}</div>}
              {result.note && <Card className="p-3 text-sm text-slate-600 bg-slate-50">{result.note}</Card>}
              {result.visual}
              <div id="report-rows" className="scroll-mt-4" />
              {def.id === 'reorder' ? <ReorderList rows={result.rows} canEdit={canManageProducts} canEditCost={canChangePrices} canViewCost={canViewCosts} canExport={canExportReports} onSaved={run} /> : <ResultTable title={def.id === 'stocktakes' ? 'Stocktake product results' : def.title} columns={result.columns} rows={result.rows} action={actionFor(result.editKind)} rowLink={result.rowLink} emptyMessage={def.id === 'stocktakes' ? 'No product lines were recorded for these stocktakes. See the stocktake list below.' : undefined} />}
              {(result.sections || []).map((s) => <ResultTable key={s.title} title={s.title} columns={s.columns} rows={s.rows} action={actionFor(s.editKind)} rowLink={s.rowLink} />)}
            </div>
          )}
        </div>
      </div>
      {editing?.kind === 'purchase' && <EditPurchase purchase={editing.row} suppliers={editing.suppliers || []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void run(); }} />}
      {editing?.kind === 'expense' && <ExpenseModal expense={editing.row} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void run(); }} />}
    </div>
  );
}

function cell(c: ExportColumn, r: any) {
  const v = c.value ? c.value(r) : r[c.key];
  if (c.format) return c.format(r[c.key], r);
  if (v === null || v === undefined || v === '') return '-';
  if (c.type === 'money') return formatMoney(v);
  if (c.type === 'number') return formatNumber(v);
  if (c.type === 'date') return formatDate(v);
  if (c.type === 'datetime') return formatDateTime(v);
  return String(v);
}
function ResultTable({ title, columns, rows, action, rowLink, emptyMessage }: { title: string; columns: ExportColumn[]; rows: any[]; action?: (r: any) => ReactNode; rowLink?: RowLink; emptyMessage?: string }) {
  const [limit, setLimit] = useState(300);
  const [detail, setDetail] = useState<any | null>(null);
  const shown = rows.slice(0, limit);
  const totals = useMemo(() => columns.some((c) => c.total) ? columns.map((c) => (c.total ? rows.reduce((s, r) => s + (Number(c.value ? c.value(r) : r[c.key]) || 0), 0) : null)) : null, [columns, rows]);
  const numeric = (c: ExportColumn) => c.type === 'money' || c.type === 'number';
  return (
    <Card className="overflow-visible">
      <CardHeader title={title} subtitle={`${rows.length} row${rows.length === 1 ? '' : 's'}`} />
      {rows.length === 0 ? <EmptyState message={emptyMessage || 'Nothing to show for this selection.'} /> : (
        <div className="overflow-x-auto max-h-[65vh]"><table className="pm-table">
          <thead><tr>{columns.map((c) => <th key={c.label} className={numeric(c) ? 'num' : ''}>{c.label}</th>)}{action && <th className="w-px" />}</tr></thead>
          <tbody>{shown.map((r, i) => { const link = rowLink?.(r) || null; return (
            // Every row opens: the linked report when there is one, otherwise the row's details.
            <tr key={r.id || i} className="cursor-pointer hover:bg-brand-50/60" title={link ? 'Open the linked report' : 'See details'} onClick={() => (link ? openReport(link) : setDetail(r))} data-testid="report-row">
              {columns.map((c, ci) => <td key={c.label} className={`${numeric(c) ? 'num' : ''} ${ci === 0 ? 'font-medium' : ''}`}>{ci === 0 && link ? <span className="text-brand-700 underline-offset-2 hover:underline">{cell(c, r)}</span> : cell(c, r)}</td>)}
              {action && <td className="whitespace-nowrap" onClick={(e) => e.stopPropagation()}>{action(r)}</td>}
            </tr>); })}</tbody>
          {totals && <tfoot><tr>{columns.map((c, i) => <td key={c.label} className={numeric(c) ? 'num' : ''}>{totals[i] !== null ? (c.type === 'money' ? formatMoney(totals[i]!) : formatNumber(totals[i]!)) : i === 0 ? 'Total' : ''}</td>)}{action && <td />}</tr></tfoot>}
        </table>{rows.length > limit && <div className="p-3 text-center"><Button size="sm" variant="outline" onClick={() => setLimit(limit + 500)}>Show more ({rows.length - limit} remaining) - exports always include every row</Button></div>}</div>
      )}
      {detail && (
        <Modal open onClose={() => setDetail(null)} title={String(columns[0] ? (columns[0].value ? columns[0].value(detail) : detail[columns[0].key]) ?? title : title)} subtitle={title} size="md" footer={<>{action && <div className="mr-auto">{action(detail)}</div>}<Button onClick={() => setDetail(null)}>Close</Button></>}>
          <dl className="divide-y divide-slate-100 text-sm" data-testid="row-detail">
            {columns.map((c) => <div key={c.label} className="flex justify-between gap-4 py-2"><dt className="text-slate-500">{c.label}</dt><dd className={`text-right font-medium text-slate-800 ${numeric(c) ? 'tabular' : ''}`}>{cell(c, detail) || '-'}</dd></div>)}
          </dl>
        </Modal>
      )}
    </Card>
  );
}

type ReorderRow = {
  id: string;
  name: string;
  status: string;
  supplier: string;
  supplierId: string;
  itemType: string;
  category: string;
  have: number;
  min: number;
  max: number;
  needBase: number;
  orderBase: number;
  unit: string;
  suggest: number;
  pack: string;
  purchaseToBase: number;
  purchaseUnit: string;
  purchaseFactor: number;
  sellUnit: string;
  sellToBase: number;
  orderCost: number;
  est: number;
};

function reorderUnits(row: ReorderRow) {
  const values = [
    { name: row.pack, factor: row.purchaseToBase },
    { name: row.purchaseUnit, factor: row.purchaseFactor },
    { name: row.sellUnit, factor: row.sellToBase },
    { name: row.unit, factor: 1 },
  ].filter((x) => x.name && Number(x.factor) > 0);
  return [...new Map(values.map((x) => [`${x.name}|${x.factor}`, x])).values()];
}

function ReorderList({ rows, canEdit, canEditCost, canViewCost, canExport, onSaved }: { rows: ReorderRow[]; canEdit: boolean; canEditCost: boolean; canViewCost: boolean; canExport: boolean; onSaved: () => Promise<void> }) {
  const [drafts, setDrafts] = useState(rows);
  const [saving, setSaving] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [supplier, setSupplier] = useState('');
  const [category, setCategory] = useState('');
  const [printColumnsOpen, setPrintColumnsOpen] = useState(false);
  const printColumnsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!printColumnsOpen) return;
    const handler = (event: MouseEvent) => {
      if (printColumnsRef.current && !printColumnsRef.current.contains(event.target as Node)) setPrintColumnsOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [printColumnsOpen]);
  const printColumns: ExportColumn[] = [
    { key: 'name', label: 'Product' }, { key: 'supplier', label: 'Supplier' }, { key: 'category', label: 'Category' }, { key: 'itemType', label: 'Item type' },
    { key: 'have', label: 'Physical stock', type: 'number' }, { key: 'min', label: 'Minimum stock', type: 'number' },
    { key: 'max', label: 'Maximum stock', type: 'number' }, { key: 'needBase', label: 'Exact quantity needed to reach maximum (stock units)', type: 'number' },
    { key: 'suggest', label: 'Packs to order', type: 'number' }, { key: 'pack', label: 'Order unit' }, { key: 'purchaseToBase', label: 'Stock units per order pack', type: 'number' },
    ...(canViewCost ? [{ key: 'est', label: 'Estimated cost', type: 'money', total: true } as ExportColumn] : []),
  ];
  const [selectedPrintColumns, setSelectedPrintColumns] = useState<string[]>(() => printColumns.map((column) => column.key));
  const selectedColumns = printColumns.filter((column) => selectedPrintColumns.includes(column.key));
  useEffect(() => { setDrafts(rows); }, [rows]);
  const update = (id: string, patch: Partial<ReorderRow>) => setDrafts((current) => current.map((row) => row.id === id ? { ...row, ...patch } : row));
  const visible = drafts.filter((row) =>
    (!search || `${row.name} ${row.category}`.toLowerCase().includes(search.trim().toLowerCase())) &&
    (!supplier || row.supplierId === supplier) &&
    (!category || row.category === category || row.itemType === category));
  const save = async (row: ReorderRow) => {
    if (!Number.isInteger(row.suggest) || row.suggest < 0 || !Number.isFinite(row.orderCost) || row.orderCost < 0 || !(row.purchaseToBase > 0) || !row.pack.trim()) {
      toast('Enter a valid order quantity, unit and cost.', 'error');
      return;
    }
    setSaving(row.id);
    const changes: Record<string, string | number | boolean> = {
      reorder_qty: row.orderBase,
      reorder_custom: true,
      reorder_unit: row.pack.trim(),
      reorder_to_base: row.purchaseToBase,
      reorder_stock_at_save: row.have,
      reorder_max_at_save: row.max,
    };
    if (canEditCost) changes.purchase_price = row.orderCost / row.purchaseToBase;
    const { error } = await localDb.from('products').update(changes).eq('id', row.id);
    setSaving(null);
    if (error) { toast(error.message, 'error'); return; }
    toast(`${row.name} reorder details saved.`, 'success');
    await onSaved();
  };
  const exportSelected = async (format: 'pdf' | 'print') => {
    setPrintColumnsOpen(false);
    try {
      await exportAll(format, 'custom-reorder-list', selectedColumns.length ? selectedColumns : printColumns.slice(0, 1), visible, {
        title: 'Customized Reorder List',
        subtitle: [supplier ? `Supplier: ${visible.find((r) => r.supplierId === supplier)?.supplier || ''}` : '', category ? `Category/type: ${category}` : '', search ? `Product search: ${search}` : ''].filter(Boolean).join(' · ') || 'All products at or below minimum stock',
        landscape: true,
      });
      toast(format === 'pdf' ? 'PDF file downloaded.' : 'Reorder list opened for printing.', 'success');
    } catch (error) {
      console.error('Reorder list export failed:', error);
      toast('The file could not be created. Please try again.', 'error');
    }
  };
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Reorder list" subtitle={`${visible.length} product${visible.length === 1 ? '' : 's'} at or below minimum stock`}
        action={<div className="flex items-center gap-2">
          <div className="relative" ref={printColumnsRef}>
            <Button size="sm" variant="outline" aria-expanded={printColumnsOpen} onClick={() => setPrintColumnsOpen((open) => !open)}>Print columns</Button>
            {printColumnsOpen && <div className="absolute right-0 mt-1 w-64 rounded-xl border border-slate-200 bg-white p-3 shadow-pop z-30">
              <p className="mb-2 text-xs text-slate-500">Choose columns for downloads and printouts.</p>
              <div className="max-h-64 overflow-y-auto space-y-1.5">{printColumns.map((column) => <label key={column.key} className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={selectedPrintColumns.includes(column.key)} disabled={selectedPrintColumns.includes(column.key) && selectedPrintColumns.length === 1} onChange={(e) => setSelectedPrintColumns((current) => e.target.checked ? [...current, column.key] : current.filter((key) => key !== column.key))} />
                {column.label}
              </label>)}</div>
              <button type="button" className="mt-2 text-xs text-brand-700 hover:underline" onClick={() => setSelectedPrintColumns(printColumns.map((column) => column.key))}>Show all columns</button>
              <div className="mt-3 flex justify-end gap-2 border-t border-slate-100 pt-3">
                <Button size="sm" variant="outline" onClick={() => setPrintColumnsOpen(false)}>Close</Button>
                {canExport && <>
                  <Button size="sm" variant="outline" disabled={visible.length === 0} onClick={() => void exportSelected('pdf')}>Download</Button>
                  <Button size="sm" disabled={visible.length === 0} onClick={() => void exportSelected('print')}>Print</Button>
                </>}
              </div>
            </div>}
          </div>
          <ExportMenu baseName="custom-reorder-list" columns={selectedColumns.length ? selectedColumns : printColumns.slice(0, 1)} rows={visible} options={{ title: 'Customized Reorder List', subtitle: [supplier ? `Supplier: ${visible.find((r) => r.supplierId === supplier)?.supplier || ''}` : '', category ? `Category/type: ${category}` : '', search ? `Product search: ${search}` : ''].filter(Boolean).join(' · ') || 'All products at or below minimum stock', landscape: true }} />
        </div>}
      />
      {canEdit && <p className="px-4 pb-3 text-xs text-slate-500">Exact quantity needed = maximum stock − usable physical stock (or twice the minimum when maximum is not set). Choose an order unit; the pack count is rounded up to whole packs so the order covers the need. Stock units are the smallest units used to count this product, such as tablets or bottles.</p>}
      <div className="px-4 pb-3 flex flex-wrap gap-2">
        <Input aria-label="Search products in reorder list" placeholder="Find product…" value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-52 flex-1" />
        <Select aria-label="Filter reorder list by supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)} className="w-56"><option value="">All suppliers</option>{[...new Map(drafts.filter((r) => r.supplierId).map((r) => [r.supplierId, r.supplier])).entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>
        <Select aria-label="Filter reorder list by category or item type" value={category} onChange={(e) => setCategory(e.target.value)} className="w-56"><option value="">All categories and types</option>{[...new Set(drafts.flatMap((r) => [r.category, r.itemType]).filter(Boolean))].sort().map((name) => <option key={name}>{name}</option>)}</Select>
      </div>
      <div className={`grid ${drafts.some((row) => row.est) ? 'grid-cols-2 md:grid-cols-3' : 'grid-cols-2 max-w-3xl mx-auto'} gap-3 px-4 pb-3`}>
        <StatPill label="Products to reorder" value={formatNumber(drafts.length)} tone={drafts.length ? 'amber' : 'gray'} />
        <StatPill label="Out of stock" value={formatNumber(drafts.filter((row) => row.have <= 0).length)} tone="red" />
        {drafts.some((row) => row.est) && <StatPill label="Estimated order cost" value={formatUGX(drafts.reduce((sum, row) => sum + row.suggest * row.orderCost, 0))} />}
      </div>
      {visible.length === 0 ? <EmptyState message={drafts.length ? 'No reorder items match these filters.' : 'Nothing to show for this selection.'} /> : (
        <div className="overflow-x-auto max-h-[65vh]"><table className="pm-table">
          <thead><tr><th>Product</th><th>Status</th><th>Usual supplier</th><th className="num">Physical stock</th><th className="num">Minimum</th><th className="num">Maximum</th><th className="num">Exact qty needed</th><th className="num">Packs to order</th><th>Order unit</th><th className="num">Units per pack</th>{canViewCost && <th className="num">Cost / order unit</th>}{canViewCost && <th className="num">Est. cost</th>}{canEdit && <th />}</tr></thead>
          <tbody>{visible.map((row) => {
            const choices = reorderUnits(row);
            const editing = canEdit;
            return <tr key={row.id}>
              <td className="font-medium">{row.name}</td>
              <td>{row.status}</td>
              <td>{row.supplier || '-'}</td>
              <td className="num">{formatNumber(row.have)} {row.unit}</td>
              <td className="num">{formatNumber(row.min)} {row.unit}</td>
              <td className="num">{formatNumber(row.max)} {row.unit}</td>
              <td className="num" title={`${formatNumber(row.max)} maximum − ${formatNumber(row.have)} usable physical stock`}>{formatNumber(row.needBase)} {row.unit}</td>
              <td className="num">{editing ? <input aria-label={`Packs to order for ${row.name}`} type="number" min="0" step="1" value={row.suggest} onChange={(e) => { const order = reorderForPackCount(Number(e.target.value) || 0, row.purchaseToBase, row.orderCost); update(row.id, { suggest: order.packs, orderBase: order.quantityBase, est: order.estimatedCost }); }} className="w-24 rounded-md border border-slate-300 px-2 py-1 text-right text-sm" /> : formatNumber(row.suggest)}</td>
              <td>{editing ? <Select aria-label={`Reorder pack unit for ${row.name}`} value={String(Math.max(0, choices.findIndex((unit) => unit.name === row.pack && unit.factor === row.purchaseToBase)))} onChange={(e) => {
                const unit = choices[Number(e.target.value)];
                if (!unit) return;
                const order = switchReorderUnit(row.needBase, row.purchaseToBase, row.orderCost, unit.factor);
                update(row.id, { pack: unit.name, purchaseToBase: unit.factor, suggest: order.packs, orderBase: order.quantityBase, orderCost: order.costPerPack, est: order.estimatedCost });
              }}>{choices.map((unit, index) => <option key={`${unit.name}-${unit.factor}`} value={index}>{unit.name} ({formatNumber(unit.factor)} {row.unit})</option>)}</Select> : row.pack}</td>
              <td className="num">{formatNumber(row.purchaseToBase)}</td>
              {canViewCost && <td className="num">{canEditCost ? <input aria-label={`Cost per ${row.pack} for ${row.name}`} type="number" min="0" step="any" value={row.orderCost} onChange={(e) => { const orderCost = Math.max(0, Number(e.target.value) || 0); update(row.id, { orderCost, est: row.suggest * orderCost }); }} className="w-28 rounded-md border border-slate-300 px-2 py-1 text-right text-sm" /> : formatMoney(row.orderCost)}</td>}
              {canViewCost && <td className="num">{formatMoney(row.suggest * row.orderCost)}</td>}
              {editing && <td className="text-right"><Button size="sm" variant="outline" loading={saving === row.id} onClick={() => void save(row)}><Save size={13} /> Save</Button></td>}
            </tr>;
          })}</tbody>
          {canViewCost && <tfoot><tr><td colSpan={10}>Total estimated cost</td><td /><td className="num">{formatMoney(visible.reduce((sum, row) => sum + row.suggest * row.orderCost, 0))}</td>{canEdit && <td />}</tr></tfoot>}
        </table></div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ report builders */
async function globalQuery(table: string, select: string, apply?: (x: any) => any, mode?: Mode) {
  let query: any = localDb.from(table, mode).select(select);
  if (apply) query = apply(query);
  const { data, error } = await query;
  if (error) throw new Error(`${table}: ${error.message}`);
  return (data || []) as any[];
}
const globalSalesIn = (from: string, to: string, extra = '', mode?: Mode) => globalQuery('sales', `*, customer:customers(name), served_by_profile:profiles(full_name), sale_items(*${extra}), sale_payments(*)`, (x) => x.eq('status', 'completed').gte('created_at', dayStartIso(from)).lte('created_at', dayEndIso(to)).order('created_at', { ascending: true }), mode);
const group = <T,>(list: T[], key: (t: T) => string) => { const m = new Map<string, T[]>(); for (const t of list) { const k = key(t); if (!m.has(k)) m.set(k, []); m.get(k)!.push(t); } return m; };

async function build(id: ReportId, range: { from: string; to: string }, day: string, expDays: number, float = 0, filter = '', mode: Mode | 'combined' = getMode(), canSeeNetProfit = false, canSeeInMode?: (mode: Mode) => boolean, businessTimeZone = 'Africa/Kampala'): Promise<Result> {
  if (mode !== 'combined' || !COMBINED_REPORTS.has(id)) return buildOne(id, range, day, expDays, float, filter, mode === 'combined' ? getMode() : mode, canSeeNetProfit, businessTimeZone);
  const parsedFilter = filter.match(/^(retail|wholesale)::(.*)$/);
  const selectedMode = parsedFilter?.[1] as Mode | undefined;
  const selectedFilter = parsedFilter?.[2] || '';
  const localFilter = (side: Mode) => parsedFilter ? side === selectedMode ? selectedFilter : '__pm_no_match__' : '';
  const [retail, wholesale] = await Promise.all([
    buildOne(id, range, day, expDays, float, localFilter('retail'), 'retail', canSeeNetProfit && (canSeeInMode?.('retail') ?? true), businessTimeZone),
    buildOne(id, range, day, expDays, float, localFilter('wholesale'), 'wholesale', canSeeNetProfit && (canSeeInMode?.('wholesale') ?? true), businessTimeZone),
  ]);
  return combineResults(retail, wholesale, parsedFilter ? `${modeLabel(selectedMode!)} filter: ${retail.filterText || wholesale.filterText || selectedFilter}` : '');
}

function combineResults(retail: Result, wholesale: Result, filterText: string): Result {
  const sideColumn: ExportColumn = { key: '_report_side', label: 'Report side' };
  const withSide = (rows: any[], side: Mode) => rows.map((row) => ({ ...row, _report_side: modeLabel(side) }));
  const sections = [
    ...(retail.sections || []).map((s) => ({ ...s, title: `Retail · ${s.title}`, columns: [sideColumn, ...s.columns], rows: withSide(s.rows, 'retail'), rowLink: undefined })),
    ...(wholesale.sections || []).map((s) => ({ ...s, title: `Wholesale · ${s.title}`, columns: [sideColumn, ...s.columns], rows: withSide(s.rows, 'wholesale'), rowLink: undefined })),
  ];
  const summary = [
    ...retail.summary.map((s) => ({ ...s, label: `Retail · ${s.label}`, link: undefined })),
    ...wholesale.summary.map((s) => ({ ...s, label: `Wholesale · ${s.label}`, link: undefined })),
  ];
  const filterOptions = [
    ...(retail.filter?.options || []).map((o) => ({ ...o, value: `retail::${o.value}`, label: `Retail · ${o.label}` })),
    ...(wholesale.filter?.options || []).map((o) => ({ ...o, value: `wholesale::${o.value}`, label: `Wholesale · ${o.label}` })),
  ];
  const filters = [retail.filter, wholesale.filter].filter((f): f is NonNullable<Result['filter']> => !!f);
  const notes = [
    retail.note && <span key="retail"><strong>Retail:</strong> {retail.note}</span>,
    wholesale.note && <span key="wholesale"><strong>Wholesale:</strong> {wholesale.note}</span>,
  ].filter(Boolean);
  const visuals = [
    retail.visual && <div key="retail"><h3 className="font-semibold text-slate-800 mb-2">Retail</h3>{retail.visual}</div>,
    wholesale.visual && <div key="wholesale"><h3 className="font-semibold text-slate-800 mb-2">Wholesale</h3>{wholesale.visual}</div>,
  ].filter(Boolean);
  return {
    landscape: retail.landscape || wholesale.landscape,
    summary,
    columns: [sideColumn, ...retail.columns],
    rows: [...withSide(retail.rows, 'retail'), ...withSide(wholesale.rows, 'wholesale')],
    sections: sections.length ? sections : undefined,
    note: notes.length ? <div className="space-y-1">{notes}</div> : undefined,
    visual: visuals.length ? <div className="space-y-4">{visuals}</div> : undefined,
    filter: filters.length ? { label: filters[0].label, all: 'All Retail + Wholesale', options: filterOptions } : undefined,
    filterText: filterText || [retail.filterText && `Retail: ${retail.filterText}`, wholesale.filterText && `Wholesale: ${wholesale.filterText}`].filter(Boolean).join(' · ') || undefined,
  };
}

async function buildOne(id: ReportId, range: { from: string; to: string }, day: string, expDays: number, float: number, filter: string, mode: Mode, canSeeNetProfit: boolean, businessTimeZone = 'Africa/Kampala'): Promise<Result> {
  const q = (table: string, select: string, apply?: (x: any) => any) => globalQuery(table, select, apply, mode);
  const salesIn = (from: string, to: string, extra = '') => {
    if (from !== to) return globalSalesIn(from, to, extra, mode);
    const start = businessDayStartIso(from, businessTimeZone);
    const end = businessDayEndIso(to, businessTimeZone);
    return globalQuery('sales', `*, customer:customers(name), served_by_profile:profiles(full_name), sale_items(*${extra}), sale_payments(*)`, (x) => x.eq('status', 'completed').gte('created_at', start).lte('created_at', end).order('created_at', { ascending: true }), mode)
      .then((rows) => filterBusinessDateRows(rows, from, businessTimeZone));
  };
  if (id === 'efris_status') {
    const sales = await salesIn(range.from, range.to);
    const rows = sales.map((sale) => ({
      reference: sale.reference || sale.id,
      date: sale.created_at,
      total: Number(sale.total || 0),
      status: sale.efris_status || 'not submitted',
      fdn: sale.efris_fdn || '',
      result: sale.efris_error || '',
    }));
    const accepted = rows.filter((row) => row.status === 'accepted').length;
    const pending = rows.filter((row) => ['queued', 'submitting'].includes(row.status)).length;
    const needsReview = rows.filter((row) => ['failed', 'unknown'].includes(row.status)).length;
    return {
      summary: [
        { label: 'Completed invoices', value: formatNumber(rows.length) },
        { label: 'Accepted by EFRIS', value: formatNumber(accepted), tone: 'green' },
        { label: 'Pending / needs review', value: formatNumber(pending + needsReview), tone: needsReview ? 'amber' : 'gray' },
      ],
      columns: [{ key: 'reference', label: 'Invoice / receipt' }, { key: 'date', label: 'Date', type: 'date' }, money('total', 'Amount'), { key: 'status', label: 'EFRIS status' }, { key: 'fdn', label: 'Fiscal document number' }, { key: 'result', label: 'Result / reason' }],
      rows,
      note: 'Read-only status report. Select invoices and start EFRIS submissions from POS.',
    };
  }
  if (id === 'glovo_sales') {
    const rows = await apiRequest(`/api/reports/glovo-sales?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`);
    const total = rows.reduce((sum: number, row: any) => sum + Number(row.total || 0), 0);
    return {
      summary: [
        { label: 'Linked completed sales', value: formatNumber(rows.length) },
        { label: 'Glovo sales total', value: formatUGX(total), tone: 'green' },
      ],
      columns: [{ key: 'order_code', label: 'Glovo order' }, { key: 'reference', label: 'Receipt' }, { key: 'created_at', label: 'Sale date', type: 'date' }, money('total', 'Sale total'), { key: 'status', label: 'Order status' }],
      rows,
      note: 'Only completed pharmacy sales linked to a Glovo order are included. Review and process Glovo orders from POS.',
    };
  }
  if (id === 'sales_category') {
    const [sales, products, cats] = await Promise.all([salesIn(range.from, range.to), q('products', 'id, category_id, item_type'), q('categories', 'id, name')]);
    const pmap = new Map(products.map((p) => [p.id, p])); const cmap = new Map(cats.map((c) => [c.id, c.name]));
    const items = sales.flatMap((s) => (s.sale_items || []).map((i: any) => ({ ...i, staff: s.served_by_profile?.full_name || 'Unknown' })));
    const sum = (l: any[], k: (i: any) => string) => [...group(l, k).entries()].map(([name, li]) => ({ name, lines: li.length, total: li.reduce((t, i) => t + Number(i.line_total || 0), 0) })).sort((a, b) => b.total - a.total);
    const KIND: Record<string, string> = { medicine: 'Medicines', supply: 'Medical supplies', device: 'Devices & equipment', cosmetic: 'Cosmetics & personal care', other: 'Other' };
    const byCat = sum(items, (i) => cmap.get(pmap.get(i.product_id)?.category_id) || 'No category');
    const total = byCat.reduce((t, r) => t + r.total, 0);
    const share = (l: any[]) => l.map((r) => ({ ...r, share: total ? Math.round((r.total / total) * 1000) / 10 : 0 }));
    const cols = (label: string): ExportColumn[] => [{ key: 'name', label }, count('lines', 'Lines sold', true), money('total', 'Sales'), { key: 'share', label: 'Share %', type: 'number' }];
    return { summary: [{ label: 'Sales (before VAT and sale discounts)', value: formatUGX(total), tone: 'green' }, { label: 'Categories', value: formatNumber(byCat.length) }, { label: 'Top category', value: byCat[0]?.name || '-' }],
      columns: cols('Category'), rows: share(byCat),
      sections: [{ title: 'By kind of item', columns: cols('Kind of item'), rows: share(sum(items, (i) => KIND[pmap.get(i.product_id)?.item_type || 'medicine'] || 'Medicines')) }, { title: 'By staff member', columns: cols('Served by'), rows: share(sum(items, (i) => i.staff)) }] };
  }
  if (id === 'vat') {
    const sales = await salesIn(range.from, range.to);
    const days = [...group(sales, (s) => localDateKey(s.created_at)).entries()].map(([date, l]) => { const tot = l.reduce((t, s) => t + Number(s.total), 0); const tax = l.reduce((t, s) => t + Number(s.tax || 0), 0); return { date, receipts: l.length, net: tot - tax, tax, total: tot }; }).sort((a, b) => a.date.localeCompare(b.date));
    const tax = days.reduce((t, d) => t + d.tax, 0); const tot = days.reduce((t, d) => t + d.total, 0);
    return { summary: [{ label: 'Sales without VAT', value: formatUGX(tot - tax) }, { label: 'VAT collected', value: formatUGX(tax), tone: 'amber' }, { label: 'Sales with VAT', value: formatUGX(tot), tone: 'green' }],
      columns: [{ key: 'date', label: 'Date', type: 'date' }, count('receipts', 'Receipts', true), money('net', 'Without VAT'), money('tax', 'VAT'), money('total', 'With VAT')], rows: days,
      note: tax ? undefined : 'No VAT was charged in this period. Set the VAT rate in Admin Controls → Business if you are VAT registered.' };
  }
  if (id === 'customer_statement') {
    const customers = await q('customers', '*', (x) => x.order('name'));
    const c = customers.find((x) => x.id === filter) || null;
    const base = { filter: { label: 'Customer', all: 'Choose a customer', options: customers.map((x) => ({ value: x.id, label: x.name })) } };
    if (!c) return { ...base, summary: [], columns: [{ key: 'msg', label: 'Statement' }], rows: [], note: 'Choose a customer above to see their statement.' };
    const [sales, pays] = await Promise.all([
      q('sales', 'id, reference, created_at, total, paid, balance, status', (x) => x.eq('customer_id', c.id).eq('status', 'completed').order('created_at', { ascending: true })),
      q('customer_payments', '*', (x) => x.eq('customer_id', c.id).order('created_at', { ascending: true })),
    ]);
    // Opening for the period: opening balance plus credit before the start date.
    const startIso = dayStartIso(range.from); const endIso = dayEndIso(range.to);
    const paidAllocationBySale = indexPaymentAllocationsBySale(pays);
    const credit = (s: any) => Math.max(0, Number(s.total) - (Number(s.paid) - (paidAllocationBySale.get(s.id) || 0)));
    let bal = Number(c.opening_balance || 0) + sales.filter((s) => s.created_at < startIso).reduce((t, s) => t + credit(s), 0) - pays.filter((p) => p.created_at < startIso).reduce((t, p) => t + Number(p.amount || 0), 0);
    const opening = bal;
    const lines = [...sales.filter((s) => s.created_at >= startIso && s.created_at <= endIso && credit(s) > 0.5).map((s) => ({ at: s.created_at, ref: s.reference, what: 'Sale on credit', debit: credit(s), credit: 0 })),
      ...pays.filter((p) => p.created_at >= startIso && p.created_at <= endIso).map((p) => ({ at: p.created_at, ref: p.reference, what: `Payment (${PAYMENT_LABELS[p.method] || p.method})`, debit: 0, credit: Number(p.amount) }))].sort((a, b) => a.at.localeCompare(b.at));
    const rows = [{ at: range.from, ref: '', what: 'Balance brought forward', debit: 0, credit: 0, balance: opening }, ...lines.map((l) => { bal += l.debit - l.credit; return { ...l, balance: bal }; })];
    return { ...base, filterText: `Customer: ${c.name}${c.phone ? ` (${c.phone})` : ''}`,
      summary: [{ label: 'Brought forward', value: formatUGX(opening) }, { label: 'Credit sales', value: formatUGX(lines.reduce((t, l) => t + l.debit, 0)) }, { label: 'Payments', value: formatUGX(lines.reduce((t, l) => t + l.credit, 0)), tone: 'green' }, { label: 'Balance due', value: formatUGX(bal), tone: bal > 0.5 ? 'amber' : 'gray' }],
      columns: [{ key: 'at', label: 'Date', type: 'date' }, { key: 'ref', label: 'Reference' }, { key: 'what', label: 'Details' }, money('debit', 'Charged'), money('credit', 'Paid'), money('balance', 'Balance', false)], rows };
  }
  if (id === 'stocktakes') {
    const sts = await q('stocktakes', '*', (x) => x.gte('created_at', dayStartIso(range.from)).lte('created_at', dayEndIso(range.to)).order('created_at', { ascending: false }));
    const stocktakeLabels = sts.map((stocktake) => ({ ...stocktake, display_name: stocktake.name || stocktake.reference || formatDate(stocktake.created_at) }));
    const items = sts.length ? await q('stocktake_items', '*, product:products(name, base_unit, purchase_price, sell_price, sell_to_base)', (x) => x.in('stocktake_id', sts.map((t) => t.id))) : [];
    const report = buildStocktakeReportRows(stocktakeLabels, items);
    const noDifferences = report.differenceLines === 0;
    return { landscape: true, summary: [
      { label: 'Stocktakes in period', value: formatNumber(sts.length) },
      { label: 'Counted product lines', value: formatNumber(report.countedLines) },
      { label: 'Lines with a difference', value: formatNumber(report.differenceLines), tone: report.differenceLines ? 'amber' : 'gray' },
      { label: 'Shortage · buying cost', value: formatUGX(report.shortageBuyValue), tone: report.shortageBuyValue ? 'red' : 'gray' },
      { label: 'Shortage · selling value', value: formatUGX(report.shortageSellValue), tone: report.shortageSellValue ? 'red' : 'gray' },
      { label: 'Surplus · buying cost', value: formatUGX(report.surplusBuyValue), tone: 'green' },
      { label: 'Surplus · selling value', value: formatUGX(report.surplusSellValue), tone: 'green' },
    ],
      note: noDifferences
        ? `No differences found across ${formatNumber(report.countedLines)} counted product line${report.countedLines === 1 ? '' : 's'}. Stocktake dates are filtered by start date. Values use current product prices per base unit.`
        : 'Difference = counted quantity minus system quantity, in each product’s base unit. Buying cost uses the current purchase cost per base unit; selling value uses the current selling price converted to a base unit. Financial row values are signed (shortage negative, surplus positive); summary shortage and surplus values are separate positive magnitudes.',
      columns: [
        { key: 'stocktake', label: 'Stocktake' },
        { key: 'product', label: 'Product' },
        { key: 'unit', label: 'Base unit' },
        { key: 'result', label: 'Result' },
        count('system', 'System qty'),
        count('counted', 'Counted qty'),
        { key: 'variance', label: 'Difference', type: 'number', format: (v) => v === null || v === undefined ? 'Not counted' : formatNumber(Number(v)) },
        money('unitBuyCost', 'Buy cost / base unit (UGX)', false),
        money('unitSellPrice', 'Sell price / base unit (UGX)', false),
        money('buyVarianceValue', 'Difference at buying cost (UGX)'),
        money('sellVarianceValue', 'Difference at selling price (UGX)'),
      ],
      rows: report.rows,
      sections: [{ title: 'Stocktakes in the period', columns: [{ key: 'created_at', label: 'Started', type: 'date' }, { key: 'name', label: 'Name', value: (r) => r.name || r.reference || '' }, { key: 'status', label: 'Status' }, { key: 'completed_at', label: 'Completed', type: 'date' }], rows: sts }] };
  }
  if (id === 'creditors') {
    const [sups, bal, purchases] = await Promise.all([q('suppliers', '*', (x) => x.order('name')), localDb.rpc('supplier_balances', {}, mode), q('purchases', 'id, supplier_id, created_at, balance, total, paid, status')]);
    const b = (bal.data || {}) as Record<string, number>; const now = Date.now();
    const purchasesBySupplier = indexPurchasesBySupplier(purchases.filter((purchase) => purchase.status !== 'cancelled'));
    const rows = sups.map((sp) => {
      const mine = purchasesBySupplier.get(sp.id) || [];
      const total = Number(b[sp.id] || 0);
      const paid = Number(sp.opening_balance_paid || 0) + mine.reduce((sum, p) => sum + Number(p.paid || 0), 0);
      const supplied = Number(sp.opening_balance || 0) + mine.reduce((sum, p) => sum + Number(p.total || 0), 0);
      const r = { id: sp.id, name: sp.name, phone: sp.phone || '', supplied, paid, d30: 0, d60: 0, d90: 0, d90p: 0, total };
      for (const pu of mine) {
        const age = (now - new Date(pu.created_at).getTime()) / 86400000; const v = Number(pu.balance || 0);
        if (age <= 30) r.d30 += v; else if (age <= 60) r.d60 += v; else if (age <= 90) r.d90 += v; else r.d90p += v;
      }
      r.d90p += Math.max(0, r.total - (r.d30 + r.d60 + r.d90 + r.d90p));
      return r;
    }).filter((r) => r.total > 0.5).sort((a, c) => c.total - a.total);
    return { landscape: true, summary: [{ label: 'Suppliers to pay', value: formatNumber(rows.length) }, { label: 'Total you owe', value: formatUGX(rows.reduce((t, r) => t + r.total, 0)), tone: 'amber' }, { label: 'Over 90 days', value: formatUGX(rows.reduce((t, r) => t + r.d90p, 0)), tone: 'red' }],
      columns: [{ key: 'name', label: 'Supplier' }, { key: 'phone', label: 'Phone' }, money('supplied', 'Total supplied'), money('paid', 'Amount paid'), money('total', 'Still owed'), money('d30', '0-30 days'), money('d60', '31-60 days'), money('d90', '61-90 days'), money('d90p', 'Over 90 days')], rows, rowLink: (r) => ({ report: 'purchases', filter: r.id, from: '2000-01-01', to: todayKey() }) };
  }
  if (id === 'payments_in' || id === 'payments_out') {
    const inbound = id === 'payments_in';
    const rows = await q(inbound ? 'customer_payments' : 'supplier_payments', `*, ${inbound ? 'customer:customers(name)' : 'supplier:suppliers(name)'}`, (x) => x.gte('created_at', dayStartIso(range.from)).lte('created_at', dayEndIso(range.to)).order('created_at', { ascending: false }));
    const byM = [...group(rows, (r) => r.method).entries()].map(([m, l]) => ({ method: PAYMENT_LABELS[m] || m, count: l.length, total: l.reduce((t, r) => t + Number(r.amount), 0) }));
    return { summary: [{ label: inbound ? 'Collected' : 'Paid out', value: formatUGX(rows.reduce((t, r) => t + Number(r.amount), 0)), tone: inbound ? 'green' : 'amber' }, { label: 'Payments', value: formatNumber(rows.length) }, ...byM.map((m) => ({ label: m.method, value: formatUGX(m.total) }))],
      columns: [{ key: 'created_at', label: 'Date & time', type: 'datetime' }, { key: 'reference', label: 'Receipt' }, { key: 'party', label: inbound ? 'Customer' : 'Supplier', value: (r) => (inbound ? r.customer?.name : r.supplier?.name) || '' }, { key: 'method', label: 'Method', value: (r) => PAYMENT_LABELS[r.method] || r.method }, { key: 'reference_no', label: 'Ref. no.' }, money('amount', 'Amount')], rows,
      sections: [{ title: 'By method', columns: [{ key: 'method', label: 'Method' }, count('count', 'Payments', true), money('total', 'Total')], rows: byM }] };
  }
  if (id === 'balance_sheet' || id === 'profit_and_loss' || id === 'trial_balance' || id === 'cash_flow' || id === 'statement_of_equity') {
    const [accounts, entries] = await Promise.all([q('accounts', '*', (x) => x.order('code')), q('journal_entries', 'id, reference, account_id, debit, credit, description, source, source_id, entry_date, created_at', (x) => x.lte('entry_date', range.to))]);
    const sums = new Map<string, { dr: number; cr: number }>(); for (const e of entries) { const m = sums.get(e.account_id) || { dr: 0, cr: 0 }; m.dr += Number(e.debit); m.cr += Number(e.credit); sums.set(e.account_id, m); }
    const bal = accounts.map((a) => { const m = sums.get(a.id) || { dr: 0, cr: 0 }; const debitNature = a.type === 'asset' || a.type === 'expense'; const raw = m.dr - m.cr + (debitNature ? Number(a.opening_balance || 0) : -Number(a.opening_balance || 0)); return { code: a.code, name: a.name, type: a.type, dr: raw > 0 ? raw : 0, cr: raw < 0 ? -raw : 0, balance: debitNature ? raw : -raw }; });
    if (id === 'trial_balance') {
      const dr = bal.reduce((t, b) => t + b.dr, 0); const cr = bal.reduce((t, b) => t + b.cr, 0);
      return { summary: [{ label: 'Total debits', value: formatUGX(dr) }, { label: 'Total credits', value: formatUGX(cr) }, { label: Math.abs(dr - cr) < 1 ? 'Books balance' : 'Difference', value: Math.abs(dr - cr) < 1 ? 'Yes' : formatUGX(dr - cr), tone: Math.abs(dr - cr) < 1 ? 'green' : 'red' }],
        columns: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Account' }, { key: 'type', label: 'Type' }, money('dr', 'Debit'), money('cr', 'Credit')], rows: bal.filter((b) => b.dr || b.cr), note: `As at ${formatDate(range.to)} (only the end date is used).` };
    }
    const statements = buildFinancialStatements(accounts, entries, range.from, range.to);
    const columns = [{ key: 'section', label: 'Section' }, { key: 'name', label: 'Line item' }, money('amount', 'Amount (UGX)', false)];
    if (id === 'profit_and_loss') {
      return { summary: [
        { label: 'Revenue', value: formatUGX(statements.profitAndLoss.revenue) },
        { label: 'Gross profit', value: formatUGX(statements.profitAndLoss.grossProfit), tone: statements.profitAndLoss.grossProfit >= 0 ? 'green' : 'red' },
        { label: 'Operating profit', value: formatUGX(statements.profitAndLoss.operatingProfit), tone: statements.profitAndLoss.operatingProfit >= 0 ? 'green' : 'red' },
        { label: 'Net profit', value: formatUGX(statements.profitAndLoss.netProfit), tone: statements.profitAndLoss.netProfit >= 0 ? 'green' : 'red' },
      ], columns, rows: statements.profitAndLoss.lines, note: `Period ${formatDate(range.from)} - ${formatDate(range.to)}. Cost of goods sold = opening inventory + purchases + landed costs - closing inventory. Profit before tax feeds Cash Flows and period profit feeds Equity.` };
    }
    if (id === 'cash_flow') {
      return { summary: [
        { label: 'Operating cash flow', value: formatUGX(statements.cashFlow.operatingCash), tone: statements.cashFlow.operatingCash >= 0 ? 'green' : 'red' },
        { label: 'Investing cash flow', value: formatUGX(statements.cashFlow.investingCash) },
        { label: 'Financing cash flow', value: formatUGX(statements.cashFlow.financingCash) },
        { label: 'Closing cash', value: formatUGX(statements.cashFlow.closingCash) },
        { label: Math.abs(statements.cashFlow.balanceCheck) < 1 ? 'Cash reconciliation' : 'Cash difference', value: formatUGX(statements.cashFlow.balanceCheck), tone: Math.abs(statements.cashFlow.balanceCheck) < 1 ? 'green' : 'red' },
      ], columns, rows: statements.cashFlow.lines, note: `Indirect method for ${formatDate(range.from)} - ${formatDate(range.to)}. Operating cash starts with Profit and Loss profit before tax, adds identified non-cash expenses and working-capital movements, then reconciles to posted cash activity.` };
    }
    if (id === 'statement_of_equity') {
      return { summary: [
        { label: 'Opening equity', value: formatUGX(statements.equity.openingEquity) },
        { label: 'Current-period profit', value: formatUGX(statements.equity.profit), tone: statements.equity.profit >= 0 ? 'green' : 'red' },
        { label: 'Closing equity', value: formatUGX(statements.equity.closingEquity) },
      ], columns, rows: statements.equity.lines, note: `Equity movements for ${formatDate(range.from)} - ${formatDate(range.to)}. Current-period profit comes from Profit and Loss; closing equity feeds Financial Position. Contributions and drawings are identified from equity journal descriptions.` };
    }
    const position = statements.financialPosition;
    return { summary: [
      { label: 'Total assets', value: formatUGX(position.assets), tone: 'green' },
      { label: 'Total liabilities', value: formatUGX(position.liabilities), tone: 'amber' },
      { label: 'Total equity', value: formatUGX(position.equity) },
      { label: Math.abs(position.balanceCheck) < 1 ? 'Balance check' : 'Difference', value: formatUGX(position.balanceCheck), tone: Math.abs(position.balanceCheck) < 1 ? 'green' : 'red' },
    ], columns, rows: position.lines, note: `As at ${formatDate(range.to)}. Equity carries forward the Statement of Equity closing balance; the balance check is assets less liabilities and equity.` };
  }
  if (id === 'audit') {
    const rows = await q('audit_log', '*, actor:profiles(full_name)', (x) => x.gte('created_at', dayStartIso(range.from)).lte('created_at', dayEndIso(range.to)).order('created_at', { ascending: false }));
    const byUser = [...group(rows, (r) => r.actor?.full_name || 'System').entries()].map(([n, l]) => ({ name: n, count: l.length }));
    return { landscape: true, summary: [{ label: 'Actions', value: formatNumber(rows.length) }, { label: 'People', value: formatNumber(byUser.length) }],
      columns: [{ key: 'created_at', label: 'Date & time', type: 'datetime' }, { key: 'actor', label: 'Who', value: (r) => r.actor?.full_name || 'System' }, { key: 'action', label: 'Action', value: (r) => ACTION_LABEL(String(r.action || '')) }, { key: 'entity', label: 'Record', value: (r) => ENTITY_LABEL(r.entity) }, { key: 'details', label: 'What happened', value: (r) => auditText(r) }], rows,
      sections: [{ title: 'By person', columns: [{ key: 'name', label: 'Person' }, count('count', 'Actions', true)], rows: byUser }] };
  }
  if (id === 'day_closures') {
    const rows = await q('day_closures', '*', (x) => x.gte('business_date', range.from).lte('business_date', range.to).order('business_date', { ascending: false }));
    return { summary: [{ label: 'Days closed', value: formatNumber(rows.filter((r) => r.status !== 'reopened').length) }, { label: 'Reopened', value: formatNumber(rows.filter((r) => r.status === 'reopened').length) }],
      columns: [{ key: 'business_date', label: 'Business day', type: 'date' }, { key: 'status', label: 'Status' }, { key: 'closed_at', label: 'Closed at', type: 'datetime' }, { key: 'reopened_at', label: 'Reopened at', type: 'datetime' }, { key: 'sales', label: 'Sales', type: 'money', total: true, value: (r: any) => Number(r.summary?.sales_total ?? r.summary?.total_sales ?? r.summary?.sales ?? 0) }], rows };
  }
  if (id === 'net_profit') {
    const d = await fetchNetProfit(range.from, range.to, mode); const t = d.totals;
    const nDays = Math.round((new Date(`${d.to}T12:00:00`).getTime() - new Date(`${d.from}T12:00:00`).getTime()) / 86400000) + 1;
    const byMonth = nDays > 62;
    const plCols: ExportColumn[] = [money('revenue', 'Sales (net)'), money('cogs', 'Cost of goods'), money('gross', 'Gross profit'), money('losses', 'Stock losses'), money('expenses', 'Expenses'), money('net', 'Net profit'), { key: 'net_margin', label: 'Net margin %', type: 'number' }];
    const statement = [
      { line: 'Sales (before discounts, without VAT)', amount: t.sales },
      ...(t.discounts ? [{ line: 'Less: discounts given', amount: -t.discounts }] : []),
      ...(t.other_income ? [{ line: 'Other income', amount: t.other_income }] : []),
      { line: 'Revenue', amount: t.revenue },
      { line: 'Less: cost of goods sold', amount: -t.cogs },
      { line: 'GROSS PROFIT', amount: t.gross },
      { line: 'Less: stock losses (expired, damaged, count differences)', amount: -t.losses },
      ...d.expense_categories.map((c) => ({ line: `Less: ${c.category}`, amount: -c.amount })),
      ...(Math.abs(t.expenses - d.expense_categories.reduce((s, c) => s + c.amount, 0)) > 0.5 ? [{ line: 'Less: other expenses', amount: -(t.expenses - d.expense_categories.reduce((s, c) => s + c.amount, 0)) }] : []),
      { line: t.net >= 0 ? 'NET PROFIT' : 'NET LOSS', amount: t.net },
    ];
    return {
      landscape: true,
      summary: [{ label: 'Revenue', value: formatUGX(t.revenue) }, { label: 'Gross profit', value: formatUGX(t.gross), tone: 'green' }, { label: 'Expenses', value: formatUGX(t.expenses), tone: 'amber' }, { label: 'Stock losses', value: formatUGX(t.losses), tone: t.losses ? 'red' : 'gray' }, { label: t.net >= 0 ? 'Net profit' : 'Net loss', value: formatUGX(t.net), tone: t.net >= 0 ? 'green' : 'red' }, { label: 'Net margin', value: t.net_margin === null ? '-' : `${t.net_margin}%` }, { label: 'Gross margin', value: t.gross_margin === null ? '-' : `${t.gross_margin}%` }],
      visual: (
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
          <Card><CardHeader title="From sales to net profit" subtitle="Each step takes away a cost" /><div className="px-5 pb-5"><ProfitBridge t={t} /></div></Card>
          <Card><CardHeader title={byMonth ? 'Net profit by month' : 'Net profit by day'} subtitle="Bars below the line are losses" /><div className="px-5 pb-5"><NetTrend points={trendPoints(d)} /></div></Card>
        </div>
      ),
      columns: [{ key: 'line', label: 'Profit & Loss statement' }, { key: 'amount', label: 'Amount (UGX)', type: 'money' }],
      rows: statement.map((r) => ({ ...r, amount: r.amount || 0 })),
      sections: [
        { title: byMonth ? 'By month' : 'By day', columns: [byMonth ? { key: 'month', label: 'Month' } : { key: 'date', label: 'Date', type: 'date' }, ...plCols], rows: byMonth ? d.by_month : d.by_day },
        { title: 'Expenses by category', rowLink: (r: any) => ({ report: 'expenses', filter: r.category, from: range.from, to: range.to }), columns: [{ key: 'category', label: 'Category' }, money('amount', 'Amount'), { key: 'share', label: 'Share of expenses %', type: 'number' }], rows: d.expense_categories.map((c) => ({ ...c, share: t.expenses ? Math.round((c.amount / t.expenses) * 1000) / 10 : 0 })) },
      ],
      note: <>Net profit = sales after discounts (without VAT) - cost of goods sold - stock losses - running expenses. Purchases are not costs until the stock is sold; paying a supplier is not an expense.</>,
    };
  }
  if (id === 'sales_by_user' || id === 'profit_by_user') {
    const sales = await salesIn(range.from, range.to);
    if (id === 'profit_by_user') {
      const byUser = profitByUser(sales);
      const revenue = byUser.reduce((sum, row) => sum + row.revenue, 0);
      const cost = byUser.reduce((sum, row) => sum + row.cost, 0);
      const profit = byUser.reduce((sum, row) => sum + row.profit, 0);
      return {
        summary: [
          { label: 'Sales revenue (excl. VAT)', value: formatUGX(revenue) },
          { label: 'Cost of goods sold', value: formatUGX(cost), tone: 'amber' },
          { label: 'Gross profit', value: formatUGX(profit), tone: profit >= 0 ? 'green' : 'red' },
        ],
        columns: [{ key: 'name', label: 'User' }, count('receipts', 'Receipts', true), money('revenue', 'Sales revenue', true), money('cost', 'Cost of goods', true), money('profit', 'Gross profit', true), { key: 'margin', label: 'Gross margin %', type: 'number' }],
        rows: byUser,
        note: <>Gross profit is sales revenue after VAT less cost of goods sold. Shared expenses and stock losses are not allocated to individual users.</>,
      };
    }
    const voided = await q('sales', 'id, served_by, total', (x) => x.eq('status', 'voided').gte('created_at', dayStartIso(range.from)).lte('created_at', dayEndIso(range.to)));
    const total = sales.reduce((t, x) => t + Number(x.total), 0);
    const hasCost = sales.some((x) => (x.sale_items || []).some((i: any) => i.cost_price !== undefined && i.cost_price !== null));
    const rows = [...group(sales, (x) => x.served_by || 'unknown').entries()].map(([uid, l]) => {
      const items = l.flatMap((x) => x.sale_items || []);
      const sum = l.reduce((t, x) => t + Number(x.total), 0);
      const net = l.reduce((t, x) => t + Number(x.total) - Number(x.tax || 0), 0);
      const cost = items.reduce((t: number, i: any) => t + Number(i.cost_price || 0) * Number(i.quantity_base), 0);
      const days = new Set(l.map((x) => localDateKey(x.created_at))).size;
      return { uid, name: l[0].served_by_profile?.full_name || 'Unknown', receipts: l.length, lines: items.length, total: sum, average: l.length ? sum / l.length : 0, per_day: days ? sum / days : 0, days, discount: l.reduce((t, x) => t + Number(x.discount || 0), 0), profit: net - cost, share: total ? Math.round((sum / total) * 1000) / 10 : 0, voids: voided.filter((v: any) => v.served_by === uid).length, credit: l.reduce((t, x) => t + Number(x.balance || 0), 0) };
    }).sort((a, b) => b.total - a.total).map((r, i) => ({ ...r, rank: i + 1, medal: i === 0 ? 'No. 1 (top)' : `No. ${i + 1}` }));
    const top = rows[0];
    const bestAvg = [...rows].sort((a, b) => b.average - a.average)[0];
    const most = [...rows].sort((a, b) => b.receipts - a.receipts)[0];
    return {
      summary: [
        { label: 'Top performer', value: top ? `${top.name}` : 'No sales yet', hint: top ? `${formatUGX(top.total)} · ${top.share}% of sales` : undefined, tone: 'green', link: top ? { report: 'sales_list', filter: top.uid, from: range.from, to: range.to } : undefined },
        { label: 'Most receipts', value: most ? most.name : '-', hint: most ? `${formatNumber(most.receipts)} receipts` : undefined, link: most ? { report: 'sales_list', filter: most.uid, from: range.from, to: range.to } : undefined },
        { label: 'Biggest average sale', value: bestAvg ? bestAvg.name : '-', hint: bestAvg ? formatUGX(bestAvg.average) : undefined, link: bestAvg ? { report: 'sales_list', filter: bestAvg.uid, from: range.from, to: range.to } : undefined },
        { label: 'Total sales', value: formatUGX(total), hint: `${rows.length} user${rows.length === 1 ? '' : 's'} sold`, link: { report: 'sales_summary', from: range.from, to: range.to } },
      ],
      columns: [{ key: 'name', label: 'User' }, { key: 'medal', label: 'Rank' }, count('receipts', 'Receipts', true), count('lines', 'Items sold', true), money('total', 'Sales'), { key: 'share', label: 'Share %', type: 'number' }, money('average', 'Average sale', false), money('per_day', 'Per working day', false), money('discount', 'Discounts'), ...(hasCost ? [money('profit', 'Gross profit')] : []), money('credit', 'Unpaid'), count('voids', 'Voided', true)],
      rows, rowLink: (r) => (r.uid !== 'unknown' ? { report: 'sales_list', filter: r.uid, from: range.from, to: range.to } : null),
      note: top && rows.length > 1 ? <span><strong>{top.name}</strong> sold the most: {formatUGX(top.total)} ({top.share}% of all sales). Tap a user to see their receipts.</span> : undefined,
    };
  }
  if (id === 'sales_summary' || id === 'sales_list' || id === 'profit') {
    const sales = await salesIn(range.from, range.to);
    const total = sales.reduce((s, x) => s + Number(x.total), 0);
    const items = sales.flatMap((s) => (s.sale_items || []).map((i: any) => ({ ...i, sale: s })));
    const cost = items.reduce((s, i) => s + Number(i.cost_price || 0) * Number(i.quantity_base), 0);
    const tax = sales.reduce((s, x) => s + Number(x.tax || 0), 0);
    const revenue = total - tax;
    if (id === 'sales_list') {
      const users = [...new Map(sales.filter((x) => x.served_by).map((x) => [x.served_by, x.served_by_profile?.full_name || 'Unknown'])).entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
      const userName = users.find((u) => u.value === filter)?.label;
      const list = filter ? sales.filter((x) => x.served_by === filter) : sales;
      const ltotal = list.reduce((t, x) => t + Number(x.total), 0);
      return { landscape: true, filter: { label: 'Served by', all: 'All users', options: users }, filterText: userName ? `Served by: ${userName}` : undefined,
        summary: [{ label: 'Receipts', value: formatNumber(list.length) }, { label: 'Total sales', value: formatUGX(ltotal), tone: 'green', link: { report: 'sales_summary', from: range.from, to: range.to } }, { label: 'Unpaid on these sales', value: formatUGX(list.reduce((t, x) => t + Number(x.balance), 0)), tone: 'amber', link: { report: 'debtors' } }],
        rowLink: (r) => (r.customer_id ? { report: 'customer_statement', filter: r.customer_id, from: '2000-01-01', to: todayKey() } : null),
        columns: [{ key: 'created_at', label: 'Date & time', type: 'datetime' }, { key: 'reference', label: 'Receipt' }, { key: 'customer', label: 'Customer', value: (r) => r.customer?.name || 'Walk-in' }, { key: 'items', label: 'Items', value: (r) => (r.sale_items || []).map((i: any) => `${i.product_name} ×${formatNumber(i.quantity_sell)}`).join(', ') }, { key: 'paid_by', label: 'Paid by', value: (r) => [...new Set((r.sale_payments || []).filter((p: any) => p.kind !== 'debt_payment').map((p: any) => PAYMENT_LABELS[p.method]))].join(', ') || 'Credit' }, { key: 'served', label: 'Served by', value: (r) => r.served_by_profile?.full_name || '' }, money('discount', 'Discount'), money('total', 'Total'), money('balance', 'Balance')], rows: [...list].reverse() };
    }
    const byProduct = [...group(items, (i) => i.product_id).values()].map((list) => {
      const qty = list.reduce((s, i) => s + Number(i.quantity_base), 0); const rev = list.reduce((s, i) => s + Number(i.line_total), 0); const c = list.reduce((s, i) => s + Number(i.cost_price || 0) * Number(i.quantity_base), 0);
      return { name: list[0].product_name || 'Unknown', unit: list[0].unit, qty, receipts: new Set(list.map((i) => i.sale_id)).size, revenue: rev, cost: c, profit: rev - c, margin: rev ? Math.round(((rev - c) / rev) * 1000) / 10 : 0 };
    }).sort((a, b) => b.revenue - a.revenue);
    if (id === 'profit') {
      const net = canSeeNetProfit ? await fetchNetProfit(range.from, range.to, mode) : null;
      return { summary: [{ label: 'Revenue', value: formatUGX(revenue) }, { label: 'Cost of goods', value: formatUGX(cost) }, { label: 'Gross profit', value: formatUGX(revenue - cost), tone: 'green' }, { label: 'Gross margin', value: revenue ? `${Math.round(((revenue - cost) / revenue) * 1000) / 10}%` : '-' }, ...(net ? [{ label: net.totals.net >= 0 ? 'Net profit' : 'Net loss', value: formatUGX(net.totals.net), tone: net.totals.net >= 0 ? 'green' as const : 'red' as const, hint: 'Overall for this period; not allocated to individual products' }] : [])],
        columns: [{ key: 'name', label: 'Product' }, count('qty', 'Qty (base units)', true), money('revenue', 'Revenue'), money('cost', 'Cost'), money('profit', 'Gross profit'), { key: 'margin', label: 'Margin %', type: 'number' }], rows: byProduct,
        note: <>{byProduct.some((p) => p.margin < 0) && <span className="text-red-700">Some products were sold below cost - check their selling prices. </span>}{net && <>Net profit is shown for the whole business period because shared expenses and stock losses are not allocated to individual products.</>}</> };
    }
    const pays = sales.flatMap((s) => (s.sale_payments || []).filter((p: any) => p.kind !== 'debt_payment'));
    const byMethod = [...group(pays, (p) => p.method).entries()].map(([m, l]) => ({ method: PAYMENT_LABELS[m] || m, count: l.length, amount: l.reduce((s, p) => s + Number(p.amount), 0) }));
    const credit = sales.reduce((s, x) => s + Number(x.total), 0) - pays.reduce((s, p) => s + Number(p.amount), 0);
    if (credit > 0.5) byMethod.push({ method: 'On credit (unpaid at sale)', count: sales.filter((s) => s.payment_status !== 'paid').length, amount: credit });
    const byDay = [...group(sales, (s) => localDateKey(s.created_at)).entries()].map(([d, l]) => ({ day: d, receipts: l.length, total: l.reduce((s, x) => s + Number(x.total), 0) }));
    const byStaff = [...group(sales, (s) => s.served_by_profile?.full_name || 'Unknown').entries()].map(([n, l]) => ({ name: n, receipts: l.length, total: l.reduce((s, x) => s + Number(x.total), 0) })).sort((a, b) => b.total - a.total);
    return {
      summary: [{ label: 'Total sales', value: formatUGX(total), tone: 'green' }, { label: 'Receipts', value: formatNumber(sales.length) }, { label: 'Average sale', value: formatUGX(sales.length ? total / sales.length : 0) }, { label: 'Discounts given', value: formatUGX(sales.reduce((s, x) => s + Number(x.discount || 0), 0)) }, ...(tax ? [{ label: 'VAT collected', value: formatUGX(tax) }] : []), ...(items.some((i) => i.cost_price !== undefined) ? [{ label: 'Gross profit', value: formatUGX(revenue - cost), tone: 'green' as const }] : [])],
      columns: [{ key: 'day', label: 'Day', type: 'date' }, count('receipts', 'Receipts', true), money('total', 'Sales')], rows: byDay, rowLink: (r) => ({ report: 'sales_list', from: r.day, to: r.day }),
      sections: [
        { title: 'By payment method', columns: [{ key: 'method', label: 'Method' }, count('count', 'Payments', true), money('amount', 'Amount')], rows: byMethod },
        { title: 'Top products', columns: [{ key: 'name', label: 'Product' }, count('qty', 'Qty (base units)', true), count('receipts', 'Receipts'), money('revenue', 'Revenue')], rows: byProduct.slice(0, 50) },
        { title: 'By staff member', rowLink: () => ({ report: 'sales_by_user', from: range.from, to: range.to }), columns: [{ key: 'name', label: 'Staff' }, count('receipts', 'Receipts', true), money('total', 'Sales')], rows: byStaff },
      ],
    };
  }
  if (id === 'cashup') {
    const start = businessDayStartIso(day, businessTimeZone);
    const end = businessDayEndIso(day, businessTimeZone);
    const [sales, salePays, custPays, expenses, supPays] = await Promise.all([
      q('sales', '*, customer:customers(name), served_by_profile:profiles(full_name), sale_items(*), sale_payments(*)', (x) => x.eq('status', 'completed').gte('created_at', start).lte('created_at', end).order('created_at', { ascending: true })).then((rows) => filterBusinessDateRows(rows, day, businessTimeZone)),
      q('sale_payments', '*, sale:sales(reference, status)', (x) => x.gte('created_at', start).lte('created_at', end)),
      q('customer_payments', '*, customer:customers(name)', (x) => x.gte('created_at', start).lte('created_at', end)).catch(() => []),
      q('expenses', '*', (x) => x.eq('expense_date', day)).catch(() => []),
      q('supplier_payments', '*, supplier:suppliers(name)', (x) => x.gte('created_at', start).lte('created_at', end)).catch(() => []),
    ]);
    const methods = ['cash', 'mobile_money', 'bank', 'card'];
    const live = salePays.filter((p) => p.sale?.status !== 'voided');
    const rows = methods.map((m) => {
      const salesIn2 = live.filter((p) => p.method === m && p.kind !== 'debt_payment').reduce((s, p) => s + Number(p.amount), 0);
      const debtIn = live.filter((p) => p.method === m && p.kind === 'debt_payment').reduce((s, p) => s + Number(p.amount), 0) + custPays.filter((p) => p.method === m).reduce((s, p) => s + Number(p.allocations?.find((a: any) => a.opening_balance)?.amount || 0), 0);
      const expOut = expenses.filter((e) => e.payment_method === m && e.status !== 'voided').reduce((s, e) => s + Number(e.amount), 0);
      const supOut = supPays.filter((p) => p.method === m).reduce((s, p) => s + Number(p.amount), 0);
      return { method: PAYMENT_LABELS[m], sales: salesIn2, debt: debtIn, expenses: expOut, suppliers: supOut, net: salesIn2 + debtIn - expOut - supOut };
    });
    const cash = rows[0];
    return {
      summary: [{ label: 'Sales today', value: formatUGX(sales.reduce((s, x) => s + Number(x.total), 0)), tone: 'green' }, { label: 'Receipts', value: formatNumber(sales.length) }, { label: 'Expected cash in drawer', value: formatUGX(cash.net + float), tone: cash.net + float < 0 ? 'red' : 'green' }, { label: 'Mobile Money (net)', value: formatUGX(rows[1].net) }, { label: 'Credit given today', value: formatUGX(sales.reduce((s, x) => s + Number(x.balance), 0)), tone: 'amber' }],
      note: `Expected cash = opening float${float ? ` (${formatUGX(float)})` : ''} + cash sales + cash debt collections - cash expenses - cash paid to suppliers. Count the drawer and compare; investigate any difference.`,
      columns: [{ key: 'method', label: 'Method' }, money('sales', 'Sales received'), money('debt', 'Debt collected'), money('expenses', 'Expenses paid'), money('suppliers', 'Paid to suppliers'), money('net', 'Net')], rows,
      sections: [
        { title: 'Expenses paid', columns: [{ key: 'category', label: 'Category' }, { key: 'description', label: 'Description' }, { key: 'payment_method', label: 'Method', value: (r) => PAYMENT_LABELS[r.payment_method] }, money('amount', 'Amount')], rows: expenses.filter((e) => e.status !== 'voided') },
        { title: 'Customer debt payments', columns: [{ key: 'reference', label: 'Receipt' }, { key: 'customer', label: 'Customer', value: (r) => r.customer?.name }, { key: 'method', label: 'Method', value: (r) => PAYMENT_LABELS[r.method] }, money('amount', 'Amount')], rows: custPays },
      ],
    };
  }
  if (id === 'rx_register') {
    const [sales, products] = await Promise.all([salesIn(range.from, range.to), q('products', 'id, prescription, controlled, strength, track_batch, track_expiry')]);
    const flags = new Map(products.map((p) => [p.id, p]));
    const rows = sales.flatMap((s) => (s.sale_items || []).filter((i: any) => flags.get(i.product_id)?.prescription || flags.get(i.product_id)?.controlled).map((i: any) => ({ id: i.id, date: s.created_at, receipt: s.reference, product: i.product_name, batch: tracksBatch(flags.get(i.product_id)) ? i.batch_no : '', qty: Number(i.quantity_base), unit: i.unit, rx: s.prescription_ref || '', customer: s.customer?.name || 'Walk-in', by: s.served_by_profile?.full_name || '', controlled: flags.get(i.product_id)?.controlled ? 'Yes' : '' })));
    return { landscape: true, summary: [{ label: 'Lines dispensed', value: formatNumber(rows.length) }, { label: 'Missing Rx reference', value: formatNumber(rows.filter((r) => !r.rx).length), tone: rows.some((r) => !r.rx) ? 'red' : 'gray' }, { label: 'Controlled lines', value: formatNumber(rows.filter((r) => r.controlled).length) }],
      columns: [{ key: 'date', label: 'Date & time', type: 'datetime' }, { key: 'receipt', label: 'Receipt' }, { key: 'product', label: 'Medicine' }, { key: 'batch', label: 'Batch' }, count('qty', 'Qty (base)'), { key: 'rx', label: 'Prescription / prescriber' }, { key: 'customer', label: 'Patient / customer' }, { key: 'by', label: 'Dispensed by' }, { key: 'controlled', label: 'Controlled' }], rows };
  }
  if (id === 'inventory') {
    const start = dayStartIso(range.from); const end = dayEndIso(range.to);
    const [products, batches, movements, sales] = await Promise.all([
      q('products', '*, category:categories(name)'),
      q('batches', '*, product:products(name, base_unit)'),
      q('stock_ledger', 'batch_id, quantity_base, created_at', (x) => x.gte('created_at', start).order('created_at')),
      salesIn(range.from, range.to),
    ]);
    const productMap = new Map(products.map((p) => [p.id, p]));
    const ledgerByBatch = new Map<string, { all: number; inPeriod: number }>();
    for (const movement of movements) {
      if (!movement.batch_id) continue;
      const sums = ledgerByBatch.get(movement.batch_id) || { all: 0, inPeriod: 0 };
      const quantity = Number(movement.quantity_base || 0);
      sums.all += quantity;
      if (movement.created_at <= end) sums.inPeriod += quantity;
      ledgerByBatch.set(movement.batch_id, sums);
    }
    const soldByBatch = new Map<string, number>();
    for (const sale of sales) for (const item of sale.sale_items || []) {
      if (item.batch_id) soldByBatch.set(item.batch_id, (soldByBatch.get(item.batch_id) || 0) + Number(item.quantity_base || 0));
    }
    const rows = batches.flatMap((batch) => {
      const product = productMap.get(batch.product_id);
      if (!product || (filter && inventoryClass(product) !== filter)) return [];
      const movementsForBatch = ledgerByBatch.get(batch.id) || { all: 0, inPeriod: 0 };
      const opening = Number(batch.quantity_base || 0) - movementsForBatch.all;
      const closing = opening + movementsForBatch.inPeriod;
      const sold = soldByBatch.get(batch.id) || 0;
      if (Math.abs(opening) < 0.0001 && Math.abs(closing) < 0.0001 && sold <= 0) return [];
      const cost = Number(batch.purchase_cost ?? product.purchase_price ?? 0);
      const sellPrice = Number(product.sell_price || 0) / (Number(product.sell_to_base) || 1);
      const purchaseDate = batch.received_at ? localDateKey(batch.received_at) : null;
      const purchaseDateMs = purchaseDate ? Date.parse(`${purchaseDate}T00:00:00Z`) : NaN;
      const reportDateMs = Date.parse(`${range.to}T00:00:00Z`);
      const ageDays = Number.isFinite(purchaseDateMs) && Number.isFinite(reportDateMs) && reportDateMs >= purchaseDateMs
        ? Math.round((reportDateMs - purchaseDateMs) / 86400000)
        : null;
      return [{ name: product.name, category: INVENTORY_CLASSES.find((c) => c.value === inventoryClass(product))?.label || 'Other items', batch: tracksBatch(product) ? batch.batch_no || '-' : '', purchaseDate, ageDays, expiry: tracksExpiry(product) ? batch.expiry_date || null : null, status: batch.status || 'active', opening, sold, closing, unit: product.base_unit || batch.product?.base_unit || '', buying: closing * cost, selling: closing * sellPrice }];
    }).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name) || String(a.batch).localeCompare(String(b.batch)));
    const buying = rows.reduce((sum, row) => sum + row.buying, 0);
    const selling = rows.reduce((sum, row) => sum + row.selling, 0);
    return {
      landscape: true,
      filter: { label: 'Item category', all: 'All item categories', options: INVENTORY_CLASSES },
      filterText: filter ? `Item category: ${INVENTORY_CLASSES.find((c) => c.value === filter)?.label || ''}` : undefined,
      summary: [{ label: 'Batches shown', value: formatNumber(rows.length) }, { label: 'Value at buying', value: formatUGX(buying), tone: 'green' }, { label: 'Value at selling', value: formatUGX(selling) }, { label: 'Potential gross profit', value: formatUGX(selling - buying), tone: 'green' }],
      columns: [{ key: 'category', label: 'Item category' }, { key: 'name', label: 'Product' }, { key: 'batch', label: 'Batch' }, { key: 'purchaseDate', label: 'Purchase date', type: 'date' }, { key: 'ageDays', label: 'Stock age', format: (value) => value == null ? '-' : `${formatNumber(value)} ${Number(value) === 1 ? 'day' : 'days'}` }, { key: 'expiry', label: 'Expiry', type: 'date' }, { key: 'status', label: 'Stock status' }, count('opening', 'Opening qty'), count('sold', 'Sold in period'), count('closing', 'Balance qty'), { key: 'unit', label: 'Unit' }, money('buying', 'Value at buying'), money('selling', 'Value at selling')],
      rows,
      note: `Opening and balance quantities are as at ${formatDate(range.from)} and ${formatDate(range.to)}. Stock age is measured from each batch's purchase date through ${formatDate(range.to)}. Quantities are in each product's base unit; totals are shown per batch.`,
    };
  }
  if (id === 'reorder' || id === 'expiry') {
    const [products, batches] = await Promise.all([q('products', '*, category:categories(name), supplier:suppliers(name)', (x) => x.eq('status', 'active')), q('batches', '*, product:products(name, base_unit, track_expiry), supplier:suppliers(name)', (x) => x.gt('quantity_base', 0).neq('status', 'disposed'))]);
    const good = batches.filter((b) => b.status === 'active' && (b.product?.track_expiry === false || (daysUntil(b.expiry_date) ?? 1) >= 0));
    const qty = new Map<string, number>(); const cost = new Map<string, number>();
    for (const b of good) { qty.set(b.product_id, (qty.get(b.product_id) || 0) + Number(b.quantity_base)); cost.set(b.product_id, (cost.get(b.product_id) || 0) + Number(b.quantity_base) * Number(b.purchase_cost || 0)); }
    if (id === 'reorder') {
      const rows = products.filter((p) => Number(p.min_stock || 0) > 0 && (qty.get(p.id) || 0) <= Number(p.min_stock)).map((p) => {
        const have = qty.get(p.id) || 0;
        const min = Number(p.min_stock);
        const max = Number(p.max_stock) > 0 ? Number(p.max_stock) : min * 2;
        const needBase = Math.max(0, max - have);
        const factor = Number(p.reorder_to_base) || Number(p.purchase_to_base) || 1;
        const requestedBase = reorderNeed(max, have, {
          custom: p.reorder_custom === true,
          quantity: Number(p.reorder_qty) || 0,
          stockAtSave: p.reorder_stock_at_save,
          maximumAtSave: p.reorder_max_at_save,
        });
        const order = calculateReorderOrder(requestedBase, factor, Number(p.purchase_price || 0));
        return { id: p.id, name: p.name, category: p.category?.name || '', itemType: ITEM_TYPES.find((t) => t.id === itemTypeOf(p))?.label || '', status: have <= 0 ? 'Out of stock' : 'Low', supplier: p.supplier?.name || '', supplierId: p.supplier_id || '', have, min, max, needBase, orderBase: order.quantityBase, unit: p.base_unit, suggest: order.packs, pack: p.reorder_unit || p.purchase_unit, purchaseToBase: factor, purchaseUnit: p.purchase_unit, purchaseFactor: Number(p.purchase_to_base) || 1, sellUnit: p.sell_unit, sellToBase: Number(p.sell_to_base) || 1, orderCost: order.costPerPack, est: order.estimatedCost };
      }).sort((a, b) => a.have / (a.min || 1) - b.have / (b.min || 1));
      // Made automatically from the stock levels each time it is opened; it is always up to date.
      const noMin = products.filter((p) => !Number(p.min_stock)).length;
      return { summary: [{ label: 'Products to reorder', value: formatNumber(rows.length), tone: rows.length ? 'amber' : 'gray' }, { label: 'Out of stock', value: formatNumber(rows.filter((r) => r.have <= 0).length), tone: 'red' }, ...(rows.some((r) => r.est) ? [{ label: 'Estimated order cost', value: formatUGX(rows.reduce((s, r) => s + r.est, 0)) }] : [])],
        note: noMin ? `${noMin} active product(s) have no minimum stock set, so they never appear here. Set a minimum in Products.` : undefined,
        columns: [{ key: 'name', label: 'Product' }, { key: 'category', label: 'Category' }, { key: 'itemType', label: 'Item type' }, { key: 'status', label: 'Status' }, { key: 'supplier', label: 'Usual supplier' }, count('have', 'Physical stock'), count('min', 'Minimum'), count('max', 'Maximum'), count('needBase', 'Exact quantity needed to reach maximum (stock units)'), { key: 'unit', label: 'Stock unit' }, count('suggest', 'Suggested order packs'), { key: 'pack', label: 'Order unit' }, count('purchaseToBase', 'Stock units per order pack'), ...(rows.some((r) => r.est) ? [money('est', 'Est. cost')] : [])], rows };
    }
    const rows = batches.filter((b) => b.status !== 'disposed' && b.product?.track_expiry !== false).map((b) => ({ id: b.id, name: b.product?.name || '', batch: b.batch_no, expiry: b.expiry_date, days: daysUntil(b.expiry_date), qty: Number(b.quantity_base), unit: b.product?.base_unit || '', status: b.status, supplier: b.supplier?.name || '', value: Number(b.quantity_base) * Number(b.purchase_cost || 0) })).filter((r) => r.days !== null && r.days <= expDays).sort((a, b) => (a.days ?? 0) - (b.days ?? 0));
    const hasCost = batches.some((b) => b.purchase_cost !== undefined);
    return { summary: [{ label: 'Expired batches', value: formatNumber(rows.filter((r) => (r.days ?? 0) < 0).length), tone: 'red' }, { label: `Expiring within ${expDays} days`, value: formatNumber(rows.filter((r) => (r.days ?? 0) >= 0).length), tone: 'amber' }, ...(hasCost ? [{ label: 'Value at risk (cost)', value: formatUGX(rows.reduce((s, r) => s + r.value, 0)) }] : [])],
      note: 'Return near-expiry stock where you can. Dispose of expired stock in Products → Expired batches.',
      columns: [{ key: 'name', label: 'Product' }, { key: 'batch', label: 'Batch' }, { key: 'expiry', label: 'Expiry', type: 'date' }, { key: 'days', label: 'Days left', format: (v) => (v < 0 ? `Expired ${-v}d ago` : String(v)) }, count('qty', 'Qty'), { key: 'unit', label: 'Unit' }, { key: 'status', label: 'Status' }, { key: 'supplier', label: 'Supplier' }, ...(hasCost ? [money('value', 'Value')] : [])], rows };
  }
  if (id === 'movement') {
    const rows = await q('stock_ledger', '*, product:products(name, base_unit, track_batch, track_expiry), batch:batches(batch_no)', (x) => x.gte('created_at', dayStartIso(range.from)).lte('created_at', dayEndIso(range.to)).order('created_at', { ascending: false }));
    const types = [...group(rows, (r) => r.movement_type).entries()].map(([t, l]) => ({ type: t.replace(/_/g, ' '), lines: l.length, qty: l.reduce((s, r) => s + Number(r.quantity_base), 0) }));
    return { landscape: true, summary: types.slice(0, 6).map((t) => ({ label: t.type, value: `${formatNumber(t.lines)} lines` })), columns: [{ key: 'created_at', label: 'Date & time', type: 'datetime' }, { key: 'product', label: 'Product', value: (r) => r.product?.name }, { key: 'batch', label: 'Batch', value: (r) => tracksBatch(r.product) ? r.batch?.batch_no : '' }, { key: 'movement_type', label: 'Movement', value: (r) => String(r.movement_type).replace(/_/g, ' ') }, count('quantity_base', 'Qty (base)'), { key: 'reference', label: 'Reference' }, { key: 'reason', label: 'Reason' }], rows };
  }
  if (id === 'purchases') {
    const [all, suppliers] = await Promise.all([
      q('purchases', '*, supplier:suppliers(name), purchase_items(id)', (x) => x.gte('created_at', dayStartIso(range.from)).lte('created_at', dayEndIso(range.to)).order('created_at', { ascending: false })),
      q('suppliers', 'id, name', (x) => x.order('name')).catch(() => []),
    ]);
    const rows = filter ? all.filter((r) => r.supplier_id === filter) : all;
    const supName = suppliers.find((x) => x.id === filter)?.name;
    const bySup = [...group(rows, (r) => r.supplier?.name || 'Unknown').entries()].map(([n, l]) => ({ name: n, count: l.length, total: l.reduce((s, r) => s + Number(r.total), 0), paid: l.reduce((s, r) => s + Number(r.paid), 0), balance: l.reduce((s, r) => s + Number(r.balance), 0) })).sort((a, b) => b.total - a.total);
    return { summary: [{ label: 'Deliveries', value: formatNumber(rows.length) }, { label: 'Total purchased', value: formatUGX(rows.reduce((s, r) => s + Number(r.total), 0)) }, { label: 'Paid', value: formatUGX(rows.reduce((s, r) => s + Number(r.paid), 0)), tone: 'green' }, { label: 'Still unpaid', value: formatUGX(rows.reduce((s, r) => s + Number(r.balance), 0)), tone: 'amber' }],
      filter: { label: 'Supplier', all: 'All suppliers', options: suppliers.map((x) => ({ value: x.id, label: x.name })) }, filterText: supName ? `Supplier: ${supName}` : undefined, editKind: 'purchase',
      columns: [{ key: 'created_at', label: 'Date', type: 'date' }, { key: 'reference', label: 'Reference' }, { key: 'supplier', label: 'Supplier', value: (r) => r.supplier?.name }, { key: 'invoice_no', label: 'Invoice' }, { key: 'lines', label: 'Lines', type: 'number', value: (r: any) => r.purchase_items?.length || 0 }, money('total', 'Total'), money('paid', 'Paid'), money('balance', 'Balance')], rows,
      sections: filter ? [] : [{ title: 'By supplier', columns: [{ key: 'name', label: 'Supplier' }, count('count', 'Deliveries', true), money('total', 'Total supplied'), money('paid', 'Amount paid'), money('balance', 'Still owed')], rows: bySup }] };
  }
  if (id === 'expenses') {
    const all = (await q('expenses', '*', (x) => x.gte('expense_date', range.from).lte('expense_date', range.to).order('expense_date', { ascending: false }))).filter((e) => e.status !== 'voided');
    const rows = filter ? all.filter((e) => e.category === filter) : all;
    const byCat = [...group(rows, (r) => r.category).entries()].map(([c, l]) => ({ category: c, count: l.length, total: l.reduce((s, r) => s + Number(r.amount), 0) })).sort((a, b) => b.total - a.total);
    const cats = [...new Set([...all.map((e) => e.category), ...(filter ? [filter] : [])])].sort();
    return { summary: [{ label: 'Total expenses', value: formatUGX(rows.reduce((s, r) => s + Number(r.amount), 0)), tone: 'amber' }, { label: 'Entries', value: formatNumber(rows.length) }, { label: filter ? 'Category' : 'Largest category', value: filter || byCat[0]?.category || '-' }],
      filter: { label: 'Category', all: 'All categories', options: cats.map((c) => ({ value: c, label: c })) }, filterText: filter ? `Category: ${filter}` : undefined,
      columns: [{ key: 'category', label: 'Category' }, count('count', 'Entries', true), money('total', 'Total')], rows: byCat, rowLink: filter ? undefined : (r) => ({ report: 'expenses', filter: r.category, from: range.from, to: range.to }),
      sections: [{ title: filter ? `${filter} - entries` : 'All expense entries', editKind: 'expense', columns: [{ key: 'expense_date', label: 'Date', type: 'date' }, { key: 'category', label: 'Category' }, { key: 'description', label: 'Description' }, { key: 'payment_method', label: 'Paid by', value: (r) => PAYMENT_LABELS[r.payment_method] }, { key: 'reference', label: 'Reference' }, money('amount', 'Amount')], rows }] };
  }
  // debtors
  const [customers, sales] = await Promise.all([q('customers', '*'), q('sales', 'id, customer_id, created_at, balance, status', (x) => x.eq('status', 'completed').gt('balance', 0))]);
  const now = Date.now();
  const rows = customers.map((c) => {
    const b = { id: c.id, name: c.name, phone: c.phone || '', limit: Number(c.credit_limit || 0), d30: 0, d60: 0, d90: 0, d90p: Math.max(0, Number(c.opening_balance || 0) - Number(c.opening_balance_paid || 0)), total: 0 };
    for (const s of sales.filter((x) => x.customer_id === c.id)) { const age = (now - new Date(s.created_at).getTime()) / 86400000; const v = Number(s.balance); if (age <= 30) b.d30 += v; else if (age <= 60) b.d60 += v; else if (age <= 90) b.d90 += v; else b.d90p += v; }
    b.total = b.d30 + b.d60 + b.d90 + b.d90p; return b;
  }).filter((r) => r.total > 0.5).sort((a, b) => b.total - a.total);
  return { summary: [{ label: 'Customers owing', value: formatNumber(rows.length) }, { label: 'Total owed', value: formatUGX(rows.reduce((s, r) => s + r.total, 0)), tone: 'amber' }, { label: 'Over 90 days', value: formatUGX(rows.reduce((s, r) => s + r.d90p, 0)), tone: 'red' }],
    note: 'Old opening balances show under "Over 90 days".',
    columns: [{ key: 'name', label: 'Customer' }, { key: 'phone', label: 'Phone' }, money('d30', '0-30 days'), money('d60', '31-60 days'), money('d90', '61-90 days'), money('d90p', 'Over 90 days'), money('total', 'Total owed'), { key: 'limit', label: 'Credit limit', type: 'money' }], rows, landscape: true, rowLink: (r) => ({ report: 'customer_statement', filter: r.id, from: '2000-01-01', to: todayKey() }) };
}
