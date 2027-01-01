/* eslint-disable react-refresh/only-export-components */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest, localDb, formatUGX, formatNumber, formatMoney, daysUntil, formatDate, formatDateTime, PAYMENT_LABELS, todayKey, dayStartIso } from '@/lib/local-db';
import { displayLabel } from '@/lib/displayPreferences';
import { Product, Batch, Customer, PaymentInput, Category, StocktakePOSAdjustment, itemTypeOf, tracksExpiry, tracksBatch, DEFAULT_RECEIPT_NOTICE } from '@/lib/types';
import { ArchiveRecordAction } from '@/components/ArchiveRecords';
import { activeRecords } from '@/lib/recordArchive';
import { Button, Card, Input, Select, Textarea, Modal, Badge, PageHeader, SearchInput, Tabs, EmptyState, Loading, PhoneInput, toast, promptDialog, confirmDialog, CollapsibleSection } from '@/components/ui';
import { Plus, Minus, Trash2, ShoppingCart, Printer, CheckCircle2, Download, Pill, AlertTriangle, Receipt, X, Lock, Layers, UserPlus, Pencil, WifiOff, HandCoins, ArrowUp, FileText } from 'lucide-react';
import { jsPDF } from 'jspdf';
import { printInvoice, printInvoiceDirect } from '@/lib/invoice';
import { printHtml } from '@/lib/printFrame';
import { centeredReceiptPageCss } from '@/lib/reportLayout';
import { isWholesaleMode, setUnsavedSale } from '@/lib/mode';
import { productDisplayName } from '@/lib/productDisplay';
import { useAuth } from '@/lib/auth';
import { getSnapshot, refreshSnapshot, queueOfflineSale, isServerOnline, isUnreachableError, noteUnreachable, OFFLINE_EVENT, updateQueuedSale, attachReceipt, pendingSales, QueuedSale } from '@/lib/offline';
import { getTillId } from '@/lib/till';
import { takeAuditTarget } from '@/lib/auditTarget';
import type { AuditTarget } from '@/lib/auditTarget';
import { stockDisplayMeasure, type StockDisplayScale } from '@/lib/stockUnits';
import { hasLoose, hasPack, modeFactor, modeUnit, saleUnitIsAllowed, saleUnitModes, type SaleUnitMode } from '@/lib/productSaleUnits';

/** manual: quantity (in the line's unit) taken from each batch the cashier picked; otherwise earliest expiry first. */
type UnitMode = SaleUnitMode;
type CartLine = { key: string; product: Product; unitMode: UnitMode; qty: number; unit_price: number; manual?: Record<string, number> | null };
type Allocation = { batch: Batch; qtyBase: number };
type GlovoOrder = { id: string; order_id: string; status: string; pharmacy_sale_id?: string | null; payload: { order_code?: string; products?: { name?: string; quantity?: number }[]; allergy_info?: string; special_requirements?: string } };
type ReceiptItem = { name: string; qty: number; unit: string; unit_price: number; line_total: number; batches: string; directions?: string | null; ids?: string[] };
export type ReceiptCustomer = { name?: string | null; phone?: string | null; email?: string | null; address?: string | null; tin?: string | null; contact_person?: string | null; licence_no?: string | null; credit_days?: number | null };
export type ReceiptData = { ref: string; date: string; items: ReceiptItem[]; subtotal: number; discount: number; tax: number; total: number; payments: { method: string; amount: number; reference?: string | null }[]; tendered?: number | null; change?: number | null; balance: number; customer?: string | null; customerInfo?: ReceiptCustomer | null; servedBy?: string | null; rx?: string | null; notes?: string | null; footer?: string | null; status?: string; saleId?: string | null; offlineId?: string | null };
type Proforma = { id: string; reference: string; status: string; customer_id?: string | null; customer_details?: ReceiptCustomer | null; subtotal: number; discount: number; tax: number; total: number; lines: { product_id: string; product_name: string; batch_id: string; batch_no?: string | null; expiry_date?: string | null; quantity_base: number; quantity_sell: number; unit_price: number; unit: string; line_total: number }[]; prescription_ref?: string | null; notes?: string | null; created_at: string };
type ClassFilter = 'all' | 'otc' | 'pom' | 'controlled' | 'medicine' | 'supplies';

/* Units a product can be sold in: the whole pack it is bought in (box, carton - for bulk and
 * wholesale), the normal selling unit, and loose base units. */
const lineFactor = (l: CartLine) => modeFactor(l.product, l.unitMode);
const lineUnit = (l: CartLine) => modeUnit(l.product, l.unitMode);
const listPrice = (p: Product, mode: UnitMode) => {
  if (mode === 'pack') return Number(p.pack_price) > 0 ? Number(p.pack_price) : Math.round((Number(p.sell_price || 0) / (Number(p.sell_to_base) || 1)) * (Number(p.purchase_to_base) || 1));
  return mode === 'base' ? Math.round(Number(p.sell_price || 0) / (Number(p.sell_to_base) || 1)) : Number(p.sell_price || 0);
};
type BuyingPriceUnit = { unit: string; factor: number; value: string };
const buyingPriceUnits = (product: Product): BuyingPriceUnit[] => {
  const choices = [
    { unit: product.purchase_unit, factor: Number(product.purchase_to_base) },
    { unit: product.sell_unit, factor: Number(product.sell_to_base) },
    { unit: product.base_unit, factor: 1 },
  ].filter((choice): choice is { unit: string; factor: number } =>
    !!choice.unit && Number.isFinite(choice.factor) && choice.factor > 0);
  const seen = new Set<string>();
  return choices
    .sort((a, b) => b.factor - a.factor)
    .filter((choice) => {
      const key = `${choice.unit.trim().toLocaleLowerCase()}:${choice.factor}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((choice) => ({ ...choice, value: `${choice.unit}:${choice.factor}` }));
};
const productLabel = (p: Product) => productDisplayName(p);
const newClientId = () => `pos-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const PRODUCT_FIELDS = 'id, name, generic_name, brand_name, strength, dosage_form, barcode, product_code, category_id, sell_unit, sell_to_base, base_unit, sell_price, purchase_price, prescription, controlled, min_stock, location, status, item_type, track_expiry, purchase_unit, purchase_to_base, pack_price, restrict_small_unit_sales, restrict_to_small_unit_sales';

function SaleLineBuyingPrice({ line, parts, offline }: { line: CartLine; parts: Allocation[]; offline: boolean }) {
  const units = useMemo(() => buyingPriceUnits(line.product), [line.product]);
  const defaultUnit = units.find((unit) => unit.unit === lineUnit(line) && unit.factor === lineFactor(line)) || units[0];
  const [selectedUnit, setSelectedUnit] = useState(defaultUnit?.value || '');
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [entries, setEntries] = useState<{ batchNo: string | null; cost: number | null }[] | null>(null);
  const [error, setError] = useState('');
  const unit = units.find((candidate) => candidate.value === selectedUnit) || defaultUnit;

  const loadCosts = async () => {
    if (entries || loading) return;
    setLoading(true);
    setError('');
    try {
      const selectedParts: (Allocation | null)[] = parts.length ? parts : [null];
      const next = await Promise.all(selectedParts.map(async (part) => {
        if (offline) {
          const rawCost = part?.batch.purchase_cost != null ? part.batch.purchase_cost : line.product.purchase_price;
          const cost = rawCost == null || !Number.isFinite(Number(rawCost)) ? null : Number(rawCost);
          return { batchNo: part?.batch.batch_no || null, cost };
        }
        const { data, error: rpcError } = await localDb.rpc('pos_buying_price', {
          p_product_id: line.product.id,
          p_batch_id: part?.batch.id || null,
        });
        if (rpcError) throw rpcError;
        const cost = data?.cost;
        return {
          batchNo: typeof data?.batch_no === 'string' ? data.batch_no : null,
          cost: cost == null || !Number.isFinite(Number(cost)) ? null : Number(cost),
        };
      }));
      setEntries(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load the buying price.');
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) void loadCosts();
  };

  return (
    <div className="mt-1">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-expanded={expanded} aria-label={`Buying price for ${line.product.name}`} onClick={toggle} className="text-[0.7rem] font-medium text-brand-700 hover:underline">
          Buying price
        </button>
        {expanded && units.length > 1 && (
          <select aria-label={`Buying price unit for ${line.product.name}`} value={unit?.value || ''} onChange={(event) => setSelectedUnit(event.target.value)} className="h-7 max-w-36 rounded border border-slate-300 bg-white px-1.5 text-[0.7rem] text-slate-700">
            {units.map((choice) => <option key={choice.value} value={choice.value}>{choice.unit} ({formatNumber(choice.factor)} {line.product.base_unit})</option>)}
          </select>
        )}
      </div>
      {expanded && (
        <div className="mt-1 space-y-0.5 text-[0.7rem] text-slate-600" aria-live="polite" data-testid="pos-buying-price-details">
          {loading && <div>Loading buying price…</div>}
          {error && <div role="alert" className="text-red-700">{error}</div>}
          {entries?.map((entry, index) => (
            <div key={`${entry.batchNo || 'product'}-${index}`} data-testid="pos-buying-price-value">
              {entry.batchNo ? `Batch ${entry.batchNo}: ` : ''}
              {entry.cost == null ? 'No buying cost recorded.' : `${formatUGX(entry.cost * (unit?.factor || 1))} / ${unit?.unit || line.product.base_unit}`}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function POS({ initialCustomerId, onCustomerPrefillHandled, stocktakeAdjustment, onStocktakeAdjustmentHandled, onReturnToStocktake }: {
  initialCustomerId?: string | null;
  onCustomerPrefillHandled?: () => void;
  stocktakeAdjustment?: StocktakePOSAdjustment | null;
  onStocktakeAdjustmentHandled?: () => void;
  onReturnToStocktake?: (stocktakeId: string) => void;
} = {}) {
  const { profile, hasPermission, adminCan, settings } = useAuth();
  const canAdjustStock = settings.stock_adjustments_enabled !== false
    && (profile?.role === 'admin' ? adminCan('admin_stocktake') : hasPermission('can_manage_products'));
  const wholesale = isWholesaleMode();
  /* The unit shown first on a product: whole packs in Wholesale, the selling unit in Retail. */
  useEffect(() => () => setUnsavedSale(0), []);
  const tileMode = (p: Product): UnitMode => {
    const modes = saleUnitModes(p, wholesale);
    const preferred: UnitMode = wholesale && hasPack(p) ? 'pack' : 'sell';
    return modes.includes(preferred) ? preferred : modes[0] || preferred;
  };
  // Correcting and voiding posted sales: administrators with the void right, or staff the
  // administrator has allowed (both blocked for staff by default).
  const canVoid = profile?.role === 'admin' ? adminCan('admin_void') : hasPermission('can_void_sales');
  const canEditSale = profile?.role === 'admin' ? adminCan('admin_void') : hasPermission('can_edit_sales');
  const canChangePrice = hasPermission('can_change_prices');
  const canSeeCosts = hasPermission('can_view_costs');
  const canSeePosCosts = profile?.role === 'admin' ? adminCan('admin_view_profits') : hasPermission('can_view_pos_costs');
  const canSeePosBuyingPrice = profile?.is_owner === true || (profile?.role !== 'admin' && hasPermission('can_view_pos_costs'));
  const canSeeCustomers = hasPermission('can_view_customers') || hasPermission('can_edit_customers');
  const canAddCustomers = hasPermission('can_edit_customers');
  const [tab, setTab] = useState<'sell' | 'stock' | 'history' | 'proformas'>('sell');
  const [proformaSaving, setProformaSaving] = useState(false);
  const [auditTarget, setAuditTarget] = useState<AuditTarget | null>(null);
  const handleAuditTargetHandled = useCallback(() => setAuditTarget(null), []);
  useEffect(() => {
    const target = takeAuditTarget('pos');
    if (target) { setAuditTarget(target); setTab('history'); }
  }, []);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [search, setSearch] = useState('');
  const [highlightedResult, setHighlightedResult] = useState(-1);
  const [stockDisplay, setStockDisplay] = useState<StockDisplayScale>('smallest');
  const [classFilter, setClassFilter] = useState<ClassFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [browseLimit, setBrowseLimit] = useState(48);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [glovoOrder, setGlovoOrder] = useState<GlovoOrder | null>(null);
  const [glovoConfirmed, setGlovoConfirmed] = useState(false);
  const [glovoSaleId, setGlovoSaleId] = useState('');
  const [glovoBusy, setGlovoBusy] = useState(false);
  useEffect(() => { setUnsavedSale(cart.length); }, [cart.length]);
  const [customerId, setCustomerId] = useState('');
  useEffect(() => {
    if (!initialCustomerId || !customers.some((customer) => customer.id === initialCustomerId)) return;
    setCustomerId(initialCustomerId);
    setTab('sell');
    onCustomerPrefillHandled?.();
    toast('Customer selected. Add products, then choose the credit or payment option.', 'info');
  }, [initialCustomerId, customers, onCustomerPrefillHandled]);
  const [walkIn, setWalkIn] = useState<ReceiptCustomer>({});
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [discount, setDiscount] = useState(0);
  const [rxRef, setRxRef] = useState('');
  const [notes, setNotes] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [proformas, setProformas] = useState<Proforma[]>([]);
  const [proformasLoading, setProformasLoading] = useState(false);
  const [editingProforma, setEditingProforma] = useState<Proforma | null>(null);
  const [selectedProforma, setSelectedProforma] = useState<Proforma | null>(null);
  const [proformaPayOpen, setProformaPayOpen] = useState(false);
  const [dayClosed, setDayClosed] = useState(false);
  const [popular, setPopular] = useState<string[]>([]);
  const [choosing, setChoosing] = useState<CartLine | null>(null);
  const [stockAdjustmentProduct, setStockAdjustmentProduct] = useState<Product | null>(null);
  const [linkedStocktakeAdjustment, setLinkedStocktakeAdjustment] = useState<StocktakePOSAdjustment | null>(null);
  const [addCustomer, setAddCustomer] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const clientId = useRef(newClientId());
  const tillId = useRef(getTillId());
  useEffect(() => {
    const check = () => { if (!isServerOnline()) return; void localDb.rpc('business_day_status').then((r) => { if (!r.error) setDayClosed(!!r.data?.closed); }); };
    check();
    window.addEventListener('pharmacy-day-status-changed', check);
    const t = window.setInterval(check, 60000);
    return () => { window.removeEventListener('pharmacy-day-status-changed', check); window.clearInterval(t); };
  }, []);

  /* Load from the main computer; if it cannot be reached, use this device's copy. */
  const fromSnapshot = useCallback(() => {
    const snap = getSnapshot();
    if (!snap) return false;
    setProducts(activeRecords([...snap.products]).sort((a, b) => a.name.localeCompare(b.name)));
    setBatches(snap.batches); setCategories(activeRecords(snap.categories || []));
    setCustomers(activeRecords(snap.customers || [])); setBalances(Object.fromEntries((snap.customers || []).map((c) => [c.id, Number(c.outstanding || 0)])));
    setOffline(true);
    return true;
  }, []);
  const loadStock = useCallback(async () => {
    if (!isServerOnline()) { fromSnapshot(); return; }
    const { data, error } = await localDb.from('batches').select('id, product_id, batch_no, manufacture_date, expiry_date, quantity_base, purchase_cost, status, received_at, created_at').eq('status', 'active').gt('quantity_base', 0).order('created_at', { ascending: true });
    if (error) { if (isUnreachableError(error.message)) { noteUnreachable(); fromSnapshot(); } return; }
    setBatches((data || []) as Batch[]);
  }, [fromSnapshot]);
  const loadAll = useCallback(async () => {
    const [p, c, bal, cat] = await Promise.all([
      localDb.from('products').select(PRODUCT_FIELDS).eq('status', 'active').order('name'),
      canSeeCustomers ? localDb.from('customers').select('*').order('name') : Promise.resolve({ data: [], error: null }),
      canSeeCustomers ? localDb.rpc('customer_balances') : Promise.resolve({ data: {}, error: null }),
      localDb.from('categories').select('*').order('name'),
    ]);
    if (p.error && isUnreachableError(p.error.message)) {
      noteUnreachable();
      if (!fromSnapshot()) toast('Main computer offline, and this device has no saved product list yet.', 'error');
      setLoading(false); return;
    }
    setOffline(false);
    setProducts(activeRecords((p.data || []) as Product[]));
    setCustomers(activeRecords((c.data || []) as Customer[]));
    setBalances((bal.data || {}) as Record<string, number>);
    setCategories(activeRecords((cat.data || []) as Category[]));
    await loadStock();
    setLoading(false);
    void refreshSnapshot();
    const since = new Date(); since.setDate(since.getDate() - 30);
    const recent = await localDb.from('sale_items').select('product_id, line_total').gte('created_at', since.toISOString());
    const score: Record<string, number> = {};
    for (const it of (recent.data || []) as any[]) score[it.product_id] = (score[it.product_id] || 0) + Number(it.line_total || 0);
    setPopular(Object.entries(score).sort((a, b) => b[1] - a[1]).map(([k]) => k));
  }, [loadStock, canSeeCustomers, fromSnapshot]);
  useEffect(() => { void loadAll(); }, [loadAll]);
  useEffect(() => {
    if (!stocktakeAdjustment || loading) return;
    const product = products.find((item) => item.id === stocktakeAdjustment.productId);
    if (!product) {
      toast('This product is no longer available for a POS stock correction.', 'error');
      onStocktakeAdjustmentHandled?.();
      return;
    }
    setLinkedStocktakeAdjustment(stocktakeAdjustment);
    setTab('stock');
    setStockAdjustmentProduct(product);
    onStocktakeAdjustmentHandled?.();
  }, [stocktakeAdjustment, loading, products, onStocktakeAdjustmentHandled]);
  const loadProformas = useCallback(async () => {
    if (offline || !isServerOnline()) { setProformas([]); return; }
    setProformasLoading(true);
    const result = await localDb.rpc('list_proformas');
    setProformasLoading(false);
    if (result.error) { toast(result.error.message, 'error'); return; }
    setProformas(activeRecords((result.data || []) as Proforma[]));
  }, [offline]);
  useEffect(() => { if (tab === 'proformas') void loadProformas(); }, [tab, loadProformas]);
  // Keep this device's copy fresh, and switch back to live data when the main computer returns.
  useEffect(() => { const t = window.setInterval(() => { if (isServerOnline()) void refreshSnapshot(); }, 5 * 60 * 1000); return () => window.clearInterval(t); }, []);
  useEffect(() => {
    const h = () => { if (isServerOnline() && offline) void loadAll(); else if (!isServerOnline() && !offline) fromSnapshot(); };
    window.addEventListener(OFFLINE_EVENT, h);
    return () => window.removeEventListener(OFFLINE_EVENT, h);
  }, [offline, loadAll, fromSnapshot]);

  const sellable = useMemo(() => {
    const map: Record<string, Batch[]> = {};
    const expiryTracking = new Map(products.map((p) => [p.id, tracksExpiry(p)]));
    for (const b of batches) { const d = daysUntil(b.expiry_date); if (expiryTracking.get(b.product_id) !== false && d !== null && d < 0) continue; if (!(Number(b.quantity_base) > 0)) continue; (map[b.product_id] ||= []).push(b); }
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const k of Object.keys(map)) map[k].sort((a, b) => tracksExpiry(byId.get(k)) ? String(a.expiry_date || '9999').localeCompare(String(b.expiry_date || '9999')) || String(a.received_at || a.created_at || '').localeCompare(String(b.received_at || b.created_at || '')) : String(a.received_at || a.created_at || '').localeCompare(String(b.received_at || b.created_at || '')));
    return map;
  }, [batches, products]);
  const stockOf = useCallback((pid: string) => (sellable[pid] || []).reduce((s, b) => s + Number(b.quantity_base), 0), [sellable]);

  // Batches for every cart line: the ones the cashier picked, otherwise first-expiry-first-out.
  const allocations = useMemo(() => {
    const left = new Map<string, number>();
    const avail = (b: Batch) => (left.has(b.id) ? left.get(b.id)! : Number(b.quantity_base));
    const result: Record<string, { parts: Allocation[]; short: number }> = {};
    for (const l of cart) {
      const parts: Allocation[] = [];
      let short = 0;
      if (l.manual) {
        for (const b of sellable[l.product.id] || []) {
          const want = (l.manual[b.id] || 0) * lineFactor(l);
          if (want <= 1e-9) continue;
          const take = Math.min(avail(b), want);
          if (take > 0) { parts.push({ batch: b, qtyBase: take }); left.set(b.id, avail(b) - take); }
          short += want - take;
        }
        const known = new Set((sellable[l.product.id] || []).map((b) => b.id));
        for (const [id, q] of Object.entries(l.manual)) if (!known.has(id)) short += q * lineFactor(l);
      } else {
        let need = l.qty * lineFactor(l);
        for (const b of sellable[l.product.id] || []) {
          if (need <= 1e-9) break;
          const take = Math.min(avail(b), need);
          if (take > 0) { parts.push({ batch: b, qtyBase: take }); left.set(b.id, avail(b) - take); need -= take; }
        }
        short = need;
      }
      result[l.key] = { parts, short: Math.max(0, short) };
    }
    return result;
  }, [cart, sellable]);

  const matchesFilter = useCallback((p: Product) => (classFilter === 'all' || (classFilter === 'medicine' ? itemTypeOf(p) === 'medicine' : classFilter === 'supplies' ? itemTypeOf(p) !== 'medicine' : classFilter === 'otc' ? !p.prescription : classFilter === 'pom' ? !!p.prescription : !!p.controlled)) && (!categoryFilter || p.category_id === categoryFilter), [classFilter, categoryFilter]);
  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return products.filter((p) => matchesFilter(p) && [p.name, p.generic_name, p.brand_name, p.barcode, p.product_code].some((v) => v?.toLowerCase().includes(q))).slice(0, 40);
  }, [products, search, matchesFilter]);
  const filtering = classFilter !== 'all' || !!categoryFilter;
  const browse = useMemo(() => (filtering ? products.filter(matchesFilter).sort((a, b) => Number(stockOf(b.id) > 0) - Number(stockOf(a.id) > 0) || a.name.localeCompare(b.name)) : []), [products, filtering, matchesFilter, stockOf]);
  useEffect(() => { setBrowseLimit(48); }, [classFilter, categoryFilter]);

  const addProduct = (p: Product, wanted?: UnitMode) => {
    const available = stockOf(p.id);
    if (available <= 0) { toast(`${p.name} is out of stock (or only expired stock is left) and cannot be sold.`, 'error'); return; }
    const modes = saleUnitModes(p, wholesale);
    if (!modes.length) { toast(`${p.name} needs a larger selling or purchase unit configured before it can be sold.`, 'error'); return; }
    if (wanted && !modes.includes(wanted)) { toast(`${p.name} is restricted to larger sale units.`, 'error'); return; }
    // Wholesale sells by the whole pack (box, carton) by default; Retail by the selling unit.
    const mode: UnitMode = wanted || tileMode(p);
    // Not enough stock for a whole pack / selling unit: fall back to a smaller unit.
    let usableMode: UnitMode;
    if (!p.restrict_small_unit_sales) {
      usableMode = available >= modeFactor(p, mode) ? mode : mode === 'pack' && available >= modeFactor(p, 'sell') ? 'sell' : hasLoose(p) || mode !== 'sell' ? 'base' : 'sell';
    } else {
      const fallback = modes.filter((candidate) => modeFactor(p, candidate) <= modeFactor(p, mode) && available >= modeFactor(p, candidate))
        .sort((a, b) => modeFactor(p, b) - modeFactor(p, a))[0];
      if (!fallback) { toast(`${p.name} does not have enough stock for an allowed sale unit.`, 'error'); return; }
      usableMode = fallback;
    }
    const existing = cart.find((l) => l.product.id === p.id && l.unitMode === usableMode && !l.manual);
    const key = existing ? existing.key : `${p.id}-${usableMode}-${Date.now()}`;
    const line = existing
      ? { ...existing, qty: existing.qty + 1 }
      : { key, product: p, unitMode: usableMode, qty: 1, unit_price: listPrice(p, usableMode) };
    setCart((c) => {
      const ex = c.find((l) => l.key === key);
      if (ex) return c.map((l) => (l === ex ? { ...l, qty: l.qty + 1 } : l));
      return [...c, line];
    });
    setSearch('');
    setFlash({ key, n: Date.now() });
  };
  /* After an item is added: if the Current sale panel is off screen (laptops, tablets and
   * phones, where it sits below the products), scroll to it; then bring the added line into
   * view inside the cart and highlight it. On wide screens the panel is already beside the
   * products, so the search box keeps focus for the next scan. */
  const cartRef = useRef<HTMLDivElement>(null);
  const cartListRef = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState<{ key: string; n: number } | null>(null);
  useEffect(() => {
    if (!flash) return;
    const raf = window.requestAnimationFrame(() => {
      const panel = cartRef.current; const list = cartListRef.current;
      const line = list?.querySelector<HTMLElement>(`[data-line="${CSS.escape(flash.key)}"]`);
      const r = panel?.getBoundingClientRect();
      const panelVisible = !!r && r.top < window.innerHeight && r.bottom > 0;
      if (line && list && panelVisible) list.scrollTop = Math.max(0, line.offsetTop - list.offsetTop - 8);
      searchRef.current?.focus({ preventScroll: true });
    });
    const t = window.setTimeout(() => setFlash((f) => (f && f.n === flash.n ? null : f)), 1400);
    return () => { window.cancelAnimationFrame(raf); window.clearTimeout(t); };
  }, [flash]);
  const backToProducts = () => { searchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); searchRef.current?.focus({ preventScroll: true }); };
  const updateLine = (key: string, patch: Partial<CartLine>) => setCart((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const setQty = (l: CartLine, qty: number) => updateLine(l.key, { qty: Math.max(0, Number.isFinite(qty) ? qty : 0), manual: null });
  const setMode = (l: CartLine, mode: UnitMode) => {
    if (!saleUnitModes(l.product, wholesale).includes(mode)) { toast(`${l.product.name} is restricted to larger sale units.`, 'error'); return; }
    updateLine(l.key, { unitMode: mode, unit_price: listPrice(l.product, mode), manual: null });
  };

  const lineTotal = (l: CartLine) => Math.round(l.qty * l.unit_price * 100) / 100;
  const subtotal = cart.reduce((s, l) => s + lineTotal(l), 0);
  const appliedDiscount = canChangePrice ? discount : 0;
  const afterDiscount = Math.max(0, subtotal - appliedDiscount);
  const taxRate = Number(settings.tax_rate || 0) / 100;
  const tax = settings.tax_inclusive ? afterDiscount - afterDiscount / (1 + taxRate) : afterDiscount * taxRate;
  const total = Math.round((settings.tax_inclusive ? afterDiscount : afterDiscount + tax) * 100) / 100;
  const needsRx = cart.some((l) => l.product.prescription) && settings.require_prescription_ref !== false;
  const shortLines = cart.filter((l) => (allocations[l.key]?.short || 0) > 1e-9);
  const customer = customers.find((c) => c.id === customerId);
  const costPriceBlocker = useMemo(() => {
    if (settings.prevent_below_cost_price !== true || !cart.length) return null;
    if (offline && !canSeeCosts) return 'Cost-price protection is enabled. Reconnect before selling because buying costs are not available on this device.';
    for (const line of cart) {
      const parts = allocations[line.key]?.parts || [];
      const qtyBase = parts.reduce((sum, part) => sum + part.qtyBase, 0);
      if (!qtyBase) continue;
      const lineRevenue = lineTotal(line) - (subtotal > 0 ? appliedDiscount * lineTotal(line) / subtotal : 0);
      const revenueBeforeTax = settings.tax_inclusive ? lineRevenue / (1 + taxRate) : lineRevenue;
      for (const part of parts) {
        const costPerBase = Number(part.batch.purchase_cost || line.product.purchase_price || 0);
        const partRevenue = revenueBeforeTax * part.qtyBase / qtyBase;
        if (partRevenue <= part.qtyBase * costPerBase + 1e-6) {
          return `${line.product.name} cannot be sold at or below its buying cost. Increase the selling price or reduce the discount.`;
        }
      }
    }
    return null;
  }, [settings.prevent_below_cost_price, settings.tax_inclusive, canSeeCosts, offline, cart, allocations, subtotal, appliedDiscount, taxRate]);
  const blockers = [
    dayClosed && !offline ? 'Today is closed. An administrator must reopen it in Reports.' : null,
    shortLines.length ? `Not enough stock for ${shortLines.map((l) => l.product.name).join(', ')}. Reduce the quantity or choose another batch.` : null,
    needsRx && !rxRef.trim() ? 'Enter the prescription number or prescriber for the Rx item(s).' : null,
    cart.some((l) => !(l.qty > 0)) ? 'Every line needs a quantity greater than zero.' : null,
    appliedDiscount > subtotal ? 'Discount is larger than the subtotal.' : null,
    costPriceBlocker,
    glovoOrder && glovoOrder.status === 'cancelled' ? 'Glovo has cancelled this order. Do not complete a sale for it.' : null,
    glovoOrder && !glovoConfirmed ? 'Review the Glovo order and confirm the cart matches before taking payment.' : null,
    glovoOrder && (offline || !isServerOnline()) ? 'Glovo orders require a live connection to the pharmacy server.' : null,
  ].filter(Boolean) as string[];
  const openPayment = () => {
    if (!cart.length) return;
    if (blockers.length) { toast(blockers[0], 'error'); return; }
    setPayOpen(true);
  };
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { setSearch(''); setHighlightedResult(-1); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (results.length < 2) return;
      e.preventDefault();
      setHighlightedResult((current) => e.key === 'ArrowDown'
        ? (current + 1 + results.length) % results.length
        : (current <= 0 ? results.length : current) - 1);
      return;
    }
    if (e.key !== 'Enter') return;
    const q = search.trim().toLowerCase();
    if (!q) return;
    const exactCode = products.find((p) => p.barcode?.toLowerCase() === q || p.product_code?.toLowerCase() === q);
    if (exactCode) { addProduct(exactCode); return; }
    const exactNames = results.filter((p) => p.name.trim().toLowerCase() === q);
    if (exactNames.length === 1) { addProduct(exactNames[0]); return; }
    if (highlightedResult >= 0 && results[highlightedResult]) { addProduct(results[highlightedResult]); return; }
    if (results.length === 1) { addProduct(results[0]); return; }
    if (results.length > 1) {
      toast('Several products match. Use the up/down arrows to choose, then press Enter.', 'info');
      setHighlightedResult(0);
    } else toast(`No product matches “${search.trim()}”.`, 'error');
  };
  useEffect(() => {
    if (highlightedResult < 0) return;
    document.querySelector<HTMLElement>(`[data-pos-result-index="${highlightedResult}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [highlightedResult]);

  const reset = () => { setCart([]); setDiscount(0); setCustomerId(''); setRxRef(''); setNotes(''); setWalkIn({}); setShowWalkIn(false); setEditingProforma(null); clientId.current = newClientId(); };
  useEffect(() => {
    const accept = (order: GlovoOrder | null) => {
      if (!order?.id) return;
      setGlovoOrder(order);
      setGlovoConfirmed(false);
      setGlovoSaleId('');
      setTab('sell');
      try { sessionStorage.removeItem('pm-glovo-selected-order'); } catch { /* ignore */ }
    };
    try {
      const saved = sessionStorage.getItem('pm-glovo-selected-order');
      if (saved) accept(JSON.parse(saved) as GlovoOrder);
    } catch { /* ignore malformed local notification */ }
    const onOrder = (event: Event) => accept((event as CustomEvent<GlovoOrder>).detail);
    window.addEventListener('pharmacy-glovo-order-selected', onOrder);
    return () => window.removeEventListener('pharmacy-glovo-order-selected', onOrder);
  }, []);
  const linkGlovoSale = async (saleId: string) => {
    if (!glovoOrder) return;
    setGlovoBusy(true);
    try {
      const result = await apiRequest('/api/glovo/order-action', { id: glovoOrder.id, action: 'link_sale', saleId }, 'POST');
      setGlovoOrder(result.order);
      setGlovoSaleId('');
      toast('Glovo order linked to the completed Pharmacy Manager sale.', 'success');
    } catch (error) {
      setGlovoSaleId(saleId);
      toast(error instanceof Error ? `Sale recorded, but the Glovo link needs attention: ${error.message}` : 'Sale recorded, but the Glovo link needs attention.', 'error');
    } finally { setGlovoBusy(false); }
  };
  const markGlovoReady = async () => {
    if (!glovoOrder) return;
    setGlovoBusy(true);
    try {
      const result = await apiRequest('/api/glovo/order-action', { id: glovoOrder.id, action: 'ready_for_pickup' }, 'POST');
      setGlovoOrder(result.order);
      toast('Glovo was notified that the order is ready for pickup.', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error');
    } finally { setGlovoBusy(false); }
  };
  const customerInfo = (): ReceiptCustomer | null => {
    const c = customer;
    const typed = Object.fromEntries(Object.entries(walkIn).filter(([, v]) => String(v || '').trim())) as ReceiptCustomer;
    if (c) return { name: c.name, phone: c.phone, email: c.email, address: c.address, ...typed };
    return Object.keys(typed).length ? typed : null;
  };

  const completeSale = async (payments: PaymentInput[], tendered: number | null, change: number | null, creditCustomerId?: string) => {
    if (costPriceBlocker) { toast(costPriceBlocker, 'error'); return false; }
    const restrictedLine = cart.find((line) => !saleUnitIsAllowed(line.product, lineUnit(line), lineFactor(line), 1, wholesale));
    if (restrictedLine) { toast(`${restrictedLine.product.name} can only be sold in the configured larger units.`, 'error'); return false; }
    const custId = creditCustomerId || customerId || null;
    const cust = customers.find((c) => c.id === custId);
    const biz = cust ? { tin: cust.tin || null, contact_person: cust.contact_person || null, licence_no: cust.licence_no || null, credit_days: cust.credit_days ?? null } : {};
    const info = custId === customerId ? { ...customerInfo(), ...biz } : cust ? { name: cust.name, phone: cust.phone, email: cust.email, address: cust.address, ...biz } : customerInfo();
    const typedDetails = Object.fromEntries(Object.entries(walkIn).filter(([, v]) => String(v || '').trim()));
    const lines = cart.flatMap((l) => (allocations[l.key]?.parts || []).map((a) => ({ product_id: l.product.id, batch_id: a.batch.id, quantity_base: Math.round(a.qtyBase * 10000) / 10000, quantity_sell: a.qtyBase / lineFactor(l), unit_price: l.unit_price, unit: lineUnit(l), discount: 0 })));
    const args = { p_customer_id: custId, p_discount: Number(appliedDiscount) || 0, p_lines: lines, p_payments: payments, p_prescription_ref: rxRef.trim() || null, p_notes: notes.trim() || null, p_cash_tendered: tendered, p_change_given: change, p_customer_details: Object.keys(typedDetails).length ? typedDetails : null, p_client_id: clientId.current, p_till_id: tillId.current };
    const items: ReceiptItem[] = cart.map((l) => ({ name: productLabel(l.product), qty: l.qty, unit: lineUnit(l), unit_price: l.unit_price, line_total: lineTotal(l), batches: (allocations[l.key]?.parts || []).map((a) => [tracksBatch(l.product) ? a.batch.batch_no : '', tracksExpiry(l.product) && a.batch.expiry_date ? `Expiry ${formatDate(a.batch.expiry_date)}` : ''].filter(Boolean).join(' ')).filter(Boolean).join('; ') }));
    const base = { subtotal, discount: appliedDiscount, tax: Math.round(tax * 100) / 100, total, payments: payments.filter((p) => p.amount > 0), tendered, change, customer: cust?.name || info?.name || null, customerInfo: info, servedBy: profile?.full_name, rx: rxRef.trim() || null, notes: notes.trim() || null };
    const saveOffline = (id?: string) => {
      const paid = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
      if (total - paid > 0.5 && !custId) { toast('A credit sale needs a customer, even offline.', 'error'); return false; }
      let q: QueuedSale;
      try {
        q = queueOfflineSale({ ...args, p_client_id: undefined }, { total, summary: cart.map((l) => l.product.name).slice(0, 3).join(', '), userId: profile?.id || '' }, id);
      } catch (error) {
        toast(error instanceof Error ? error.message : 'This device could not save the offline sale. The sale was not completed.', 'error');
        return false;
      }
      const rec: ReceiptData = { ...base, ref: q.offline_ref, date: q.created_at, balance: Math.max(0, Math.round((total - paid) * 100) / 100), items, offlineId: q.offline_id };
      attachReceipt(q.offline_id, rec);
      setReceipt(rec);
      // Show the reduced stock on this till straight away.
      fromSnapshot();
      if (custId) setBalances((b) => ({ ...b, [custId]: (b[custId] || 0) + Math.max(0, total - paid) }));
      toast(`Saved here as ${q.offline_ref}. Sent when the main computer is back.`, 'info');
      reset(); setPayOpen(false);
      return true;
    };
    if (offline || !isServerOnline()) return saveOffline(String(args.p_client_id));
    const { data, error } = await localDb.rpc('complete_sale', args);
    if (error && isUnreachableError(error.message)) {
      noteUnreachable();
      if (!getSnapshot()) { toast(error.message, 'error'); return false; }
      // The same id goes with the queued copy, so if the first attempt did arrive it is not recorded twice.
      return saveOffline(String(args.p_client_id));
    }
    if (error || !data) { toast(error?.message || 'The sale was not recorded.', 'error'); return false; }
    if (glovoOrder) await linkGlovoSale(data.id);
    setReceipt(receiptFromSale({ ...data, sale_items: (data.items || []).map((it: any) => ({ ...it, product_name: productLabel(products.find((p) => p.id === it.product_id) || ({ name: it.product_name } as Product)) })), sale_payments: payments.filter((p) => p.amount > 0), customer: cust || null, served_by_profile: { full_name: profile?.full_name }, customer_details: data.customer_details }));
    if (custId) setBalances((b) => ({ ...b, [custId]: (b[custId] || 0) + Number(data.balance || 0) }));
    if (Number(data.balance) > 0 && cust) toast(`${formatUGX(data.balance)} added to ${cust.name}'s account.`, 'info');
    toast(`Sale ${data.reference} completed. Inventory has been updated.`, 'success');
    reset(); setPayOpen(false); void loadStock();
    return true;
  };
  const createProforma = async () => {
    if (proformaSaving) return;
    if (!cart.length || blockers.length) { toast(blockers[0] || 'Add at least one product first.', 'error'); return; }
    if (offline || !isServerOnline()) { toast('Reconnect to the pharmacy server to save a proforma invoice. Stock is not reserved by a proforma.', 'error'); return; }
    if (glovoOrder) { toast('Complete or close the Glovo order before creating a proforma invoice.', 'error'); return; }
    const lines = cart.flatMap((line) => (allocations[line.key]?.parts || []).map((part) => ({
      product_id: line.product.id,
      batch_id: part.batch.id,
      quantity_base: Math.round(part.qtyBase * 10000) / 10000,
      quantity_sell: part.qtyBase / lineFactor(line),
      unit_price: line.unit_price,
      unit: lineUnit(line),
      discount: 0,
    })));
    if (!lines.length) { toast('No available stock batches were found for this proforma. Refresh stock and try again.', 'error'); return; }
    const typedDetails = Object.fromEntries(Object.entries(walkIn).filter(([, value]) => String(value || '').trim()));
    setProformaSaving(true);
    try {
      const result = await localDb.rpc(editingProforma ? 'update_proforma' : 'create_proforma', {
        ...(editingProforma ? { p_proforma_id: editingProforma.id } : {}),
        p_customer_id: customerId || null,
        p_discount: Number(appliedDiscount) || 0,
        p_lines: lines,
        p_prescription_ref: rxRef.trim() || null,
        p_notes: notes.trim() || null,
        p_customer_details: Object.keys(typedDetails).length ? typedDetails : null,
      });
      if (result.error || !result.data) {
        if (isUnreachableError(result.error?.message)) {
          noteUnreachable();
          toast('Could not reach the pharmacy server. Reconnect and try generating the proforma again; no inventory was changed.', 'error');
        } else {
          toast(result.error?.message || 'The proforma invoice could not be saved.', 'error');
        }
        return;
      }
      const proforma = result.data as Proforma;
      setProformas((previous) => [proforma, ...previous.filter((item) => item.id !== proforma.id)]);
      setReceipt(proformaReceipt(proforma, customer));
      reset();
      setTab('proformas');
      toast(`Proforma ${proforma.reference} ${editingProforma ? 'updated' : 'saved'}. Inventory has not changed or been reserved.`, 'success');
    } catch (error) {
      toast(error instanceof Error ? `The proforma invoice could not be saved: ${error.message}` : 'The proforma invoice could not be saved.', 'error');
    } finally {
      setProformaSaving(false);
    }
  };
  const confirmSavedProforma = async (payments: PaymentInput[], tendered: number | null, change: number | null, creditCustomerId?: string) => {
    if (!selectedProforma) return false;
    if (offline || !isServerOnline()) { toast('Reconnect to the pharmacy server before confirming this proforma. Inventory has not changed.', 'error'); return false; }
    const result = await localDb.rpc('confirm_proforma', {
      p_proforma_id: selectedProforma.id,
      p_customer_id: creditCustomerId || selectedProforma.customer_id || null,
      p_payments: payments,
      p_cash_tendered: tendered,
      p_change_given: change,
      p_till_id: tillId.current,
    });
    if (result.error || !result.data) { toast(result.error?.message || 'The proforma could not be converted to a sale.', 'error'); return false; }
    const sale = result.data;
    const soldItems = (sale.items || []).map((item: any) => ({
      ...item,
      product_name: products.find((product) => product.id === item.product_id)?.name || item.product_name,
    }));
    setReceipt(receiptFromSale({
      ...sale,
      sale_items: soldItems,
      sale_payments: payments.filter((payment) => payment.amount > 0),
      customer: customers.find((item) => item.id === sale.customer_id) || null,
      served_by_profile: { full_name: profile?.full_name },
      customer_details: sale.customer_details || selectedProforma.customer_details,
    }));
    setProformaPayOpen(false);
    setSelectedProforma(null);
    await loadStock();
    await loadProformas();
    toast(`Proforma ${selectedProforma.reference} confirmed as sale ${sale.reference}. Inventory has been updated.`, 'success');
    return true;
  };
  const cancelProforma = async (proforma: Proforma) => {
    if (!(await confirmDialog({ title: `Cancel invoice ${proforma.reference}?`, message: 'This only cancels the proforma invoice. Inventory has not been reserved or changed.', confirmLabel: 'Cancel invoice' }))) return;
    const result = await localDb.rpc('cancel_proforma', { p_proforma_id: proforma.id });
    if (result.error) { toast(result.error.message, 'error'); return; }
    setProformas((previous) => previous.filter((item) => item.id !== proforma.id));
    toast(`Proforma ${proforma.reference} cancelled.`, 'success');
  };
  const editProforma = async (proforma: Proforma) => {
    if (proforma.status !== 'pending') return;
    if (cart.length && !(await confirmDialog({ title: 'Replace the current sale?', message: 'Editing this invoice will replace the unsaved items in the current sale.', confirmLabel: 'Replace sale' }))) return;
    const grouped = new Map<string, CartLine>();
    for (const item of proforma.lines) {
      const product = products.find((candidate) => candidate.id === item.product_id);
      if (!product) { toast(`${item.product_name} is no longer available for editing.`, 'error'); return; }
      const unitMode = saleUnitModes(product, wholesale).find((mode) => modeUnit(product, mode) === item.unit);
      if (!unitMode) { toast(`${item.product_name} no longer supports the ${item.unit} sale unit.`, 'error'); return; }
      const key = `${product.id}-${unitMode}-${item.unit_price}`;
      const existing = grouped.get(key);
      const manual = { ...(existing?.manual || {}) };
      if (item.batch_id) manual[item.batch_id] = (manual[item.batch_id] || 0) + Number(item.quantity_sell || 0);
      grouped.set(key, {
        key: existing?.key || `edit-${key}`,
        product,
        unitMode,
        qty: (existing?.qty || 0) + Number(item.quantity_sell || 0),
        unit_price: Number(item.unit_price),
        manual: item.batch_id ? manual : null,
      });
    }
    if (!grouped.size) { toast('This invoice has no editable items.', 'error'); return; }
    setCart([...grouped.values()]);
    setEditingProforma(proforma);
    setCustomerId(proforma.customer_id || '');
    setWalkIn(proforma.customer_details || {});
    setShowWalkIn(!!proforma.customer_details);
    setDiscount(Number(proforma.discount || 0));
    setRxRef(proforma.prescription_ref || '');
    setNotes(proforma.notes || '');
    setTab('sell');
    toast(`Editing invoice ${proforma.reference}. Review stock availability before saving.`, 'info');
  };
  const returnToLinkedStocktake = () => {
    if (!linkedStocktakeAdjustment) return;
    const stocktakeId = linkedStocktakeAdjustment.stocktakeId;
    setLinkedStocktakeAdjustment(null);
    onReturnToStocktake?.(stocktakeId);
  };
  if (loading) return <Loading label="Loading products and stock…" />;
  const classChips: [ClassFilter, string][] = [['all', 'All'], ['medicine', 'Medicines'], ['supplies', 'Supplies & devices'], ['otc', 'OTC'], ['pom', 'POM / Rx'], ['controlled', 'Controlled']];
  const ProductCard = ({ p, resultIndex }: { p: Product; resultIndex?: number }) => {
    const stock = stockOf(p.id); const next = sellable[p.id]?.[0];
    const out = stock <= 0; const low = !out && stock <= Number(p.min_stock || 0);
    const noAllowedUnit = saleUnitModes(p, wholesale).length === 0;
    const stockMeasure = stockDisplayMeasure(p, stockDisplay);
    const highlighted = resultIndex !== undefined && resultIndex === highlightedResult;
    return (
      <div data-pos-result-index={resultIndex} className={`bg-white rounded-xl border p-3 transition ${out || noAllowedUnit ? 'border-slate-200 opacity-60' : highlighted ? 'border-brand-500 ring-2 ring-brand-200' : 'border-slate-200 hover:border-brand-400 hover:shadow-card'}`}>
        <button type="button" disabled={out || noAllowedUnit} aria-current={highlighted ? 'true' : undefined} onClick={() => addProduct(p)} className="w-full text-left disabled:cursor-not-allowed">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-medium text-slate-900 text-sm">{p.name} {p.strength && !p.name.includes(p.strength) ? <span className="text-slate-500 font-normal">{p.strength}</span> : null}</div>
              <div className="text-xs text-slate-500">{[p.generic_name, p.dosage_form, p.location && `Shelf ${p.location}`].filter(Boolean).join(' · ')}</div>
            </div>
            <div className="text-right shrink-0"><div className="font-semibold text-brand-700 text-sm tabular">{formatUGX(listPrice(p, tileMode(p)))}</div><div className="text-[0.7rem] text-slate-500">per {modeUnit(p, tileMode(p))}</div>{canSeePosCosts && p.purchase_price != null && Number.isFinite(Number(p.purchase_price)) && <div className="mt-1 text-[0.7rem] text-slate-600 tabular"><span className="font-medium">Buying cost:</span> {formatUGX(Number(p.purchase_price))} / {p.base_unit}</div>}</div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            {p.prescription ? <Badge color="violet">POM / Rx</Badge> : <Badge color="blue">OTC</Badge>}
            {p.controlled && <Badge color="red">Controlled</Badge>}
            <Badge color={out ? 'red' : low ? 'amber' : 'green'}>{out ? 'Out of stock' : `${formatNumber(stock / stockMeasure.factor)} ${stockMeasure.unit}`}</Badge>
            {noAllowedUnit && <Badge color="amber">Configure a larger unit</Badge>}
            {tracksExpiry(p) && next?.expiry_date && <span className="text-slate-500">next exp {formatDate(next.expiry_date)}</span>}
            {(sellable[p.id]?.length || 0) > 1 && <span className="text-brand-700">Auto-selects earliest expiry · {sellable[p.id].length} {tracksBatch(p) ? 'batches' : 'lots'}</span>}
          </div>
        </button>
        {(sellable[p.id]?.length || 0) > 1 && <div className="mt-2 border-t border-slate-100 pt-2 space-y-1" aria-label={`Batch quantities for ${p.name}`}>
          {sellable[p.id].map((b, i) => <div key={b.id} className="flex justify-between gap-2 text-[0.7rem] text-slate-600"><span className="truncate">{tracksBatch(p) ? `Batch ${b.batch_no}` : `Lot ${i + 1}`}{tracksExpiry(p) && b.expiry_date ? ` · ${displayLabel('Expiry', 'exp')} ${formatDate(b.expiry_date)}` : ''}</span><span className="shrink-0 font-medium tabular">{formatNumber(Number(b.quantity_base) / stockMeasure.factor)} {stockMeasure.unit}</span></div>)}
        </div>}
        {!out && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">{saleUnitModes(p, wholesale).filter((m) => m !== tileMode(p)).map((m) => <button key={m} type="button" onClick={() => addProduct(p, m)} className="text-xs text-brand-700 hover:underline">+ {m === 'pack' ? 'Whole' : m === 'base' ? 'Loose' : 'By'} {modeUnit(p, m)} ({formatUGX(listPrice(p, m))})</button>)}</div>}
      </div>
    );
  };
  return (
    <div>
      <PageHeader title="Point of Sale" subtitle={offline ? 'Offline - sales send when the main computer is back' : undefined} />
      <Tabs tabs={[{ id: 'sell', label: 'New sale' }, { id: 'proformas', label: 'Proforma invoices' }, { id: 'stock', label: 'Stock & prices' }, { id: 'history', label: offline ? 'Sales on this device' : 'Sales history' }]} value={tab} onChange={setTab} />
      {tab === 'stock' && linkedStocktakeAdjustment && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        <span><strong>{linkedStocktakeAdjustment.reference}</strong> · POS change updates this stocktake.</span>
        <Button size="sm" variant="outline" onClick={returnToLinkedStocktake}>Back to count</Button>
      </div>}
      {glovoOrder && <div className={`mb-4 rounded-xl border p-4 ${glovoOrder.status === 'cancelled' ? 'border-red-300 bg-red-50' : 'border-sky-200 bg-sky-50'}`} data-testid="glovo-pos-order">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-slate-900">Glovo order {glovoOrder.payload.order_code || glovoOrder.order_id} · {glovoOrder.status.replace(/_/g, ' ')}</div>
            <p className="mt-1 text-xs text-slate-700">Match each Glovo product to the correct Pharmacy Manager item, verify quantity and local price, then confirm the cart below. Glovo prices are not copied into the pharmacy sale.</p>
            <div className="mt-2 text-sm text-slate-800">{(glovoOrder.payload.products || []).map((item, index) => <div key={`${item.name}-${index}`}>{item.quantity} × {item.name}</div>)}</div>
            {glovoOrder.payload.allergy_info && <p className="mt-2 text-sm font-medium text-amber-900">Allergy information: {glovoOrder.payload.allergy_info}</p>}
            {glovoOrder.payload.special_requirements && <p className="mt-1 text-sm text-slate-700">Special requirements: {glovoOrder.payload.special_requirements}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {glovoSaleId && <Button size="sm" variant="outline" loading={glovoBusy} onClick={() => void linkGlovoSale(glovoSaleId)}>Retry sale link</Button>}
            {glovoOrder.pharmacy_sale_id && glovoOrder.status === 'sale_recorded' && <Button size="sm" loading={glovoBusy} onClick={() => void markGlovoReady()}>Mark ready for pickup</Button>}
            <Button size="sm" variant="secondary" onClick={() => { setGlovoOrder(null); setGlovoConfirmed(false); setGlovoSaleId(''); }}>Close order</Button>
          </div>
        </div>
        {glovoOrder.status !== 'cancelled' && glovoOrder.status !== 'picked_up' && <label className="mt-3 flex items-center gap-2 text-sm font-medium text-slate-800">
          <input type="checkbox" className="accent-brand-600" checked={glovoConfirmed} onChange={(event) => setGlovoConfirmed(event.target.checked)} />
          I checked the order and matched its items to the current sale cart.
        </label>}
      </div>}
      {dayClosed && !offline && tab === 'sell' && <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-center gap-2"><AlertTriangle size={16} /> Today is closed. Sales are blocked until an administrator reopens it.</div>}
      {tab === 'stock' ? <StockLookup products={products} categories={categories} sellable={sellable} offline={offline} canAdjust={canAdjustStock && !offline} onAdjust={setStockAdjustmentProduct} onSell={(p) => { addProduct(p); setTab('sell'); }} />
      : tab === 'history' ? (offline ? <OfflineSales onReprint={setReceipt} /> : <SalesHistory customers={customers} isAdmin={canVoid} canEdit={hasPermission('can_edit_records')} canEditSale={canEditSale} onReprint={setReceipt} onChanged={loadStock} auditTarget={auditTarget} onAuditTargetHandled={handleAuditTargetHandled} />)
      : tab === 'proformas' ? <CollapsibleSection id="pos-proforma-register" title="Saved proforma invoices" subtitle="Pending invoices can be confirmed as sales, edited, canceled or archived.">
        <ProformaList
        items={proformas}
        loading={proformasLoading}
        offline={offline}
        onPrint={(item) => setReceipt(proformaReceipt(item, customers.find((c) => c.id === item.customer_id)))}
        onConfirm={(item) => { setSelectedProforma(item); setProformaPayOpen(true); }}
        onEdit={(item) => void editProforma(item)}
        onCancel={(item) => void cancelProforma(item)}
        onArchive={() => void loadProformas()}
      /></CollapsibleSection> : (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(340px,40%)] gap-4 items-start">
          {editingProforma && <div className="lg:col-span-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">
            Editing invoice <strong>{editingProforma.reference}</strong>. Saving updates this pending proforma; it does not record a sale or reserve stock.
            <Button size="sm" variant="ghost" className="ml-2" onClick={() => { reset(); setTab('proformas'); }}>Stop editing</Button>
          </div>}
          <div className="min-w-0">
            <SearchInput inputRef={searchRef} autoFocus value={search} onChange={(value) => { setSearch(value); setHighlightedResult(-1); }} onKeyDown={onSearchKey} placeholder="Scan or search…" className="mb-1" />
            <p className="mb-2 text-[0.7rem] text-slate-500">Enter adds · ↑/↓ chooses a match</p>
            <div className="flex flex-wrap items-center gap-2 mb-3" role="group" aria-label="Sell by product type">
              {classChips.map(([id, label]) => <button key={id} type="button" onClick={() => setClassFilter(id)} aria-pressed={classFilter === id} className={`px-3 py-1.5 rounded-full text-xs font-medium border ${classFilter === id ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-slate-300 text-slate-700 hover:border-brand-400'}`}>{label}</button>)}
              {categories.length > 0 && <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="Category" className="h-8 rounded-full border border-slate-300 bg-white px-3 text-xs outline-none focus:border-brand-500"><option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
              <label className="flex items-center gap-1.5 text-xs text-slate-600">Stock quantity
                <select value={stockDisplay} onChange={(e) => setStockDisplay(e.target.value as StockDisplayScale)} aria-label="Show stock quantity as" className="h-8 rounded-full border border-slate-300 bg-white px-2 text-xs outline-none focus:border-brand-500">
                  <option value="smallest">Smallest unit</option>
                  <option value="selling">Selling unit</option>
                  <option value="largest">Largest pack</option>
                </select>
              </label>
              {filtering && <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => { setClassFilter('all'); setCategoryFilter(''); }}>Clear</button>}
            </div>
            {search.trim() ? (results.length === 0 ? <Card><EmptyState message={`No ${filtering ? 'product in this selection' : 'active product'} matches “${search.trim()}”.`} /></Card> : <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">{results.map((p, index) => <ProductCard key={p.id} p={p} resultIndex={index} />)}</div>)
              : filtering ? (browse.length === 0 ? <Card><EmptyState message="No products in this selection." /></Card> : <>
                <div className="text-xs text-slate-500 mb-2">{browse.length} product{browse.length === 1 ? '' : 's'} · {browse.filter((p) => stockOf(p.id) > 0).length} in stock</div>
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">{browse.slice(0, browseLimit).map((p) => <ProductCard key={p.id} p={p} />)}</div>
                {browse.length > browseLimit && <div className="text-center mt-3"><Button size="sm" variant="outline" onClick={() => setBrowseLimit(browseLimit + 48)}>Show more ({browse.length - browseLimit})</Button></div>}
              </>)
              : (() => {
                const picks = [...popular.map((id) => products.find((p) => p.id === id)).filter(Boolean) as Product[], ...products.filter((p) => !popular.includes(p.id))].filter((p) => stockOf(p.id) > 0).slice(0, 12);
                return picks.length ? (
                  <Card className="p-4">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">{popular.length ? 'Quick picks - best sellers' : 'Quick picks'}</div>
                    <div className="grid grid-cols-2 xl:grid-cols-3 gap-2">
                      {picks.map((p) => {
                        const quantity = stockOf(p.id);
                        const stockMeasure = stockDisplayMeasure(p, stockDisplay);
                        const batches = sellable[p.id] || [];
                        return <button key={p.id} type="button" onClick={() => addProduct(p)} className="text-left rounded-lg border border-slate-200 px-3 py-2 hover:border-brand-400 hover:bg-brand-50/40">
                          <div className="text-sm font-medium text-slate-800 truncate">{p.name}</div>
                          <div className="text-xs text-slate-500 tabular">{formatUGX(listPrice(p, tileMode(p)))} / {modeUnit(p, tileMode(p))}</div>
                          <div className="text-xs text-slate-500 tabular">In stock: {formatNumber(quantity / stockMeasure.factor)} {stockMeasure.unit}</div>
                          <div className="mt-1 space-y-0.5 text-[0.7rem] text-slate-500" aria-label={`Batch stock for ${p.name}`}>
                            {batches.map((batch) => {
                              return <div key={batch.id} className="break-words"><span className="font-medium text-slate-600">Batch {batch.batch_no || '-'}</span>: {formatNumber(Number(batch.quantity_base) / stockMeasure.factor)} {stockMeasure.unit}</div>;
                            })}
                          </div>
                        </button>;
                      })}
                    </div>
                    <p className="text-xs text-slate-400 mt-3">Tip: pick OTC, POM / Rx or a category above. Scan a barcode any time.</p>
                  </Card>
                ) : <Card className="p-8 text-center text-sm text-slate-500"><Pill className="mx-auto mb-2 text-slate-300" size={28} />No stock yet. Receive stock in Purchases.</Card>;
              })()}
          </div>

          <div ref={cartRef} className="lg:sticky lg:top-20 scroll-mt-20"><Card className="flex flex-col">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between"><h3 className="font-semibold text-slate-900 flex items-center gap-2"><ShoppingCart size={17} /> Current sale {cart.length > 0 && <Badge>{cart.length}</Badge>}{offline && <Badge color="amber">Offline</Badge>}</h3><span className="flex items-center gap-3"><button type="button" onClick={backToProducts} className="lg:hidden text-xs text-brand-700 hover:underline inline-flex items-center gap-1"><ArrowUp size={12} /> Add more items</button>{cart.length > 0 && <button type="button" onClick={async () => { if (await confirmDialog({ title: 'Clear this sale?', message: 'All items in the cart will be removed.', confirmLabel: 'Clear', danger: true } )) reset(); }} className="text-xs text-red-600 hover:underline">Clear</button>}</span></div>
            <div className="px-4 pt-3">
              {canSeeCustomers && (
                <div className="flex gap-2">
                  <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)} aria-label="Customer" className="flex-1 min-w-0">
                    <option value="">Walk-in customer (pays now)</option>
                    {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}
                  </Select>
                  {canAddCustomers && !offline && <Button variant="outline" title="Add a new customer" onClick={() => setAddCustomer(true)}><UserPlus size={15} /></Button>}
                </div>
              )}
              {customer && <p className="text-xs text-slate-500 mt-1">{[customer.phone, customer.email].filter(Boolean).join(' · ')}{customer.phone || customer.email ? ' · ' : ''}Owes {formatUGX(balances[customer.id] || 0)}{Number(customer.credit_limit) > 0 ? ` · limit ${formatUGX(customer.credit_limit)}` : ''}</p>}
              <button type="button" className="mt-1.5 text-xs text-brand-700 hover:underline" onClick={() => setShowWalkIn(!showWalkIn)}>{showWalkIn ? 'Hide' : customer ? 'Change' : 'Add'} customer details on receipt</button>
              {showWalkIn && (
                <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <Input label="Name" value={walkIn.name ?? ''} placeholder={customer?.name || ''} onChange={(e) => setWalkIn({ ...walkIn, name: e.target.value })} className="col-span-2" />
                  <PhoneInput label="Tel" value={walkIn.phone ?? ''} placeholder={customer?.phone || ''} onChange={(v) => setWalkIn({ ...walkIn, phone: v })} />
                  <Input label="Email" type="email" value={walkIn.email ?? ''} placeholder={customer?.email || ''} onChange={(e) => setWalkIn({ ...walkIn, email: e.target.value })} />
                  <Input label="Address" value={walkIn.address ?? ''} placeholder={customer?.address || ''} onChange={(e) => setWalkIn({ ...walkIn, address: e.target.value })} className="col-span-2" />
                  <p className="col-span-2 text-[0.7rem] text-slate-500">Printed on this receipt only.{customer ? ' Empty fields use the customer record.' : ' To sell on credit, choose or add a customer instead.'}</p>
                </div>
              )}
            </div>
            <div ref={cartListRef} className="relative px-4 py-3 space-y-2.5 max-h-[48vh] overflow-y-auto">
              {cart.length === 0 ? <p className="text-center text-sm text-slate-500 py-8">No items yet.</p> : cart.map((l, i) => {
                const al = allocations[l.key];
                const many = (sellable[l.product.id]?.length || 0) > 1;
                return (
                  <div key={l.key} data-line={l.key} className={`rounded-lg border p-2.5 transition-colors duration-700 ${flash?.key === l.key ? 'border-brand-400 bg-brand-50 ring-2 ring-brand-200' : 'border-slate-200'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0"><div className="text-sm font-medium text-slate-900">{i + 1}. {l.product.name} {l.product.prescription && <Badge color="violet">{displayLabel('Prescription', 'Rx')}</Badge>}</div>
                        <div className="text-[0.7rem] text-slate-500">
                          {al?.parts.length ? <div className="space-y-0.5">{al.parts.map((a) => {
                            const quantity = formatNumber(a.qtyBase / lineFactor(l));
                            const showBaseQuantity = lineFactor(l) > 1 && lineUnit(l).trim().toLocaleLowerCase() !== l.product.base_unit.trim().toLocaleLowerCase();
                            return <div key={a.batch.id}>{tracksBatch(l.product) && <><span className="font-medium text-slate-600">Batch {a.batch.batch_no || '-'}</span> · </>}{displayLabel('Quantity', 'Qty')}: {quantity} {lineUnit(l)}{showBaseQuantity ? ` (${formatNumber(a.qtyBase)} ${l.product.base_unit})` : ''}{tracksExpiry(l.product) && a.batch.expiry_date ? ` · ${displayLabel('Expiry', 'exp')} ${formatDate(a.batch.expiry_date)}` : ''}</div>;
                          })}</div> : '-'}
                          {l.manual ? ' · chosen by you' : al?.parts.length > 1 ? ' · first batch ran out, next batch added' : ''}
                        </div>
                        {al?.short > 0 && <div className="text-[0.7rem] text-red-600 flex items-center gap-1"><AlertTriangle size={11} /> Short by {formatNumber(al.short)} {l.product.base_unit} - only {formatNumber(stockOf(l.product.id))} in stock</div>}
                        {many && <button type="button" onClick={() => setChoosing(l)} className="mt-0.5 text-[0.7rem] text-brand-700 hover:underline inline-flex items-center gap-1"><Layers size={11} /> Choose {tracksBatch(l.product) ? 'batches' : 'lots'}</button>}
                        {canSeePosBuyingPrice && <SaleLineBuyingPrice line={l} parts={al?.parts || []} offline={offline} />}
                      </div>
                      <button type="button" aria-label={`Remove ${l.product.name}`} onClick={() => setCart((c) => c.filter((x) => x.key !== l.key))} className="text-slate-400 hover:text-red-600 p-0.5"><X size={15} /></button>
                    </div>
                    <div className="mt-2 grid grid-cols-[auto_1fr_auto] items-end gap-2">
                      <div>
                        <div className="text-[0.68rem] text-slate-500 mb-0.5">{displayLabel('Quantity', 'Qty')}</div>
                        <div className="flex items-center">
                          <button type="button" aria-label="Decrease" onClick={() => l.qty > 1 ? setQty(l, l.qty - 1) : setCart((c) => c.filter((x) => x.key !== l.key))} className="h-9 w-8 rounded-l-lg border border-slate-300 bg-white flex items-center justify-center hover:bg-slate-50"><Minus size={13} /></button>
                          <input type="number" min="0" step="any" value={l.qty} onChange={(e) => setQty(l, e.target.value.trim().startsWith('-') ? 0 : Number(e.target.value))} onFocus={(e) => e.target.select()} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); backToProducts(); } }} aria-label="Quantity" className="h-9 w-16 border-y border-slate-300 text-center font-semibold tabular outline-none focus:bg-brand-50" />
                          <button type="button" aria-label="Increase" onClick={() => setQty(l, l.qty + 1)} className="h-9 w-8 rounded-r-lg border border-slate-300 bg-white flex items-center justify-center hover:bg-slate-50"><Plus size={13} /></button>
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[0.68rem] text-slate-500 mb-0.5 flex items-center gap-1">Price per {!canChangePrice && <Lock size={10} aria-label="Price locked" />}</div>
                        <div className="flex">
                          {saleUnitModes(l.product, wholesale).length > 1 || l.product.restrict_small_unit_sales ? (
                            <select value={l.unitMode} onChange={(e) => setMode(l, e.target.value as UnitMode)} className="h-9 rounded-l-lg border border-slate-300 bg-slate-50 text-xs px-1.5 outline-none" aria-label="Unit">{!saleUnitModes(l.product, wholesale).includes(l.unitMode) && <option value={l.unitMode} disabled>{modeUnit(l.product, l.unitMode)} (restricted)</option>}{saleUnitModes(l.product, wholesale).map((m) => <option key={m} value={m}>{modeUnit(l.product, m)}{m === 'pack' ? ` (${formatNumber(modeFactor(l.product, m))})` : ''}</option>)}</select>
                          ) : <span className="h-9 px-2 rounded-l-lg border border-slate-300 bg-slate-50 text-xs flex items-center">{lineUnit(l)}</span>}
                          <input type="number" min="0" step="any" value={l.unit_price} readOnly={!canChangePrice} tabIndex={canChangePrice ? undefined : -1} title={canChangePrice ? undefined : 'Price set by the administrator'} onChange={(e) => { if (canChangePrice) updateLine(l.key, { unit_price: Math.max(0, Number(e.target.value) || 0) }); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); backToProducts(); } }} aria-label="Unit price" className={`h-9 w-full min-w-0 rounded-r-lg border border-l-0 border-slate-300 px-2 text-right tabular outline-none ${canChangePrice ? 'focus:bg-brand-50' : 'bg-slate-50 text-slate-600 cursor-not-allowed'}`} />
                        </div>
                      </div>
                      <div className="text-right"><div className="text-[0.68rem] text-slate-500 mb-0.5">Total</div><div className="h-9 flex items-center justify-end font-semibold tabular text-slate-900">{formatMoney(lineTotal(l))}</div></div>
                    </div>
                  </div>
                );
              })}
            </div>
            {cart.length > 0 && (
              <div className="px-4 pb-2 space-y-2">
                {needsRx && <Input label="Prescription no. / prescriber" value={rxRef} onChange={(e) => setRxRef(e.target.value)} placeholder="e.g. Dr. Okello, Mulago - RX 2231" required />}
                <Input label="Note on receipt (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. dosage counselling given" />
              </div>
            )}
            <div className="border-t border-slate-100 px-4 py-3 space-y-1.5 text-sm">
              <div className="flex justify-between text-slate-600"><span>Subtotal</span><span className="tabular">{formatUGX(subtotal)}</span></div>
              {canChangePrice
                ? <div className="flex justify-between items-center text-slate-600"><span>Discount</span><input type="number" min="0" value={discount || ''} placeholder="0" onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))} className="w-28 px-2 py-1 text-right rounded-md border border-slate-300 tabular outline-none focus:border-brand-500" aria-label="Discount" /></div>
                : <div className="flex justify-between items-center text-slate-400 text-xs"><span className="inline-flex items-center gap-1"><Lock size={11} /> Prices set by the administrator</span></div>}
              {taxRate > 0 && <div className="flex justify-between text-slate-600"><span>VAT {settings.tax_rate}%{settings.tax_inclusive ? ' (included)' : ''}</span><span className="tabular">{formatUGX(tax)}</span></div>}
              <div className="flex justify-between font-bold text-slate-900 text-lg pt-1"><span>Total</span><span className="tabular text-brand-700">{formatUGX(total)}</span></div>
              {blockers.length > 0 && cart.length > 0 && <div className="text-xs text-amber-800 bg-amber-50 rounded-lg px-3 py-2 space-y-0.5">{blockers.map((b) => <div key={b}>{b}</div>)}</div>}
              <Button variant="outline" className="w-full mt-2" disabled={!cart.length || blockers.length > 0 || offline || !!glovoOrder || proformaSaving} loading={proformaSaving} onClick={() => void createProforma()}><FileText size={16} /> {proformaSaving ? (editingProforma ? 'Saving changes…' : 'Saving proforma…') : editingProforma ? 'Save invoice changes' : 'Generate proforma invoice'}</Button>
              {(offline || !!glovoOrder) && <div className="text-xs text-slate-500 text-center">{offline ? 'Reconnect to save a proforma. No stock is reserved.' : 'Proformas are unavailable for Glovo orders.'}</div>}
              <Button size="lg" className="w-full mt-2" disabled={!cart.length || blockers.length > 0} onClick={openPayment}><Receipt size={17} /> Take payment</Button>
            </div>
          </Card></div>
        </div>
      )}
      {payOpen && <PaymentModal total={total} customer={customer} customers={canSeeCustomers ? customers : []} balances={balances} onClose={() => setPayOpen(false)} onComplete={completeSale} onAddCustomer={canAddCustomers && !offline ? () => setAddCustomer(true) : undefined} />}
      {proformaPayOpen && selectedProforma && <PaymentModal total={Number(selectedProforma.total)} customer={customers.find((c) => c.id === selectedProforma.customer_id)} customers={canSeeCustomers ? customers : []} balances={balances} onClose={() => { setProformaPayOpen(false); setSelectedProforma(null); }} onComplete={confirmSavedProforma} />}
      {choosing && <BatchChooser line={cart.find((l) => l.key === choosing.key) || choosing} batches={sellable[choosing.product.id] || []} usedElsewhere={(id) => cart.filter((l) => l.key !== choosing.key).reduce((s, l) => s + (allocations[l.key]?.parts.filter((a) => a.batch.id === id).reduce((t, a) => t + a.qtyBase, 0) || 0), 0)} onClose={() => setChoosing(null)} onSave={(manual) => { const sum = Object.values(manual || {}).reduce((a, b) => a + b, 0); updateLine(choosing.key, manual ? { manual, qty: Math.round(sum * 1000) / 1000 } : { manual: null }); setChoosing(null); }} />}
      {stockAdjustmentProduct && <StockAdjustmentModal
        product={stockAdjustmentProduct}
        stocktakeContext={linkedStocktakeAdjustment}
        onClose={() => setStockAdjustmentProduct(null)}
        onSaved={() => {
          setStockAdjustmentProduct(null);
          void loadStock();
          if (linkedStocktakeAdjustment) returnToLinkedStocktake();
        }}
      />}
      {addCustomer && <QuickCustomerModal onClose={() => setAddCustomer(false)} onSaved={(c) => { setCustomers((list) => [...list, c].sort((a, b) => a.name.localeCompare(b.name))); setCustomerId(c.id); setAddCustomer(false); }} />}
      {receipt && <ReceiptModal data={receipt} onChange={setReceipt} onClose={() => { setReceipt(null); window.setTimeout(() => searchRef.current?.focus(), 50); }} />}
    </div>
  );
}

/** Look up any product's price, stock, batches and expiry dates - also while offline. */
function StockLookup({ products, categories, sellable, offline, canAdjust, onAdjust, onSell }: { products: Product[]; categories: Category[]; sellable: Record<string, Batch[]>; offline: boolean; canAdjust: boolean; onAdjust: (p: Product) => void; onSell: (p: Product) => void }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [limit, setLimit] = useState(60);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return products.filter((p) => (!cat || p.category_id === cat) && (!t || [p.name, p.generic_name, p.brand_name, p.barcode, p.product_code].some((v) => v?.toLowerCase().includes(t))));
  }, [products, q, cat]);
  const stock = (id: string) => (sellable[id] || []).reduce((t, b) => t + Number(b.quantity_base), 0);
  return (
    <Card>
      <CollapsibleSection id="pos-stock-filters" title="Search & filter stock and prices" className="m-2"><div className="flex flex-wrap items-end gap-3 p-4 border-b border-slate-100">
        <SearchInput value={q} onChange={(v) => { setQ(v); setLimit(60); }} placeholder="Search name, generic, barcode or code" className="flex-1 min-w-[14rem]" />
        {categories.length > 0 && <Select label="Category" value={cat} onChange={(e) => setCat(e.target.value)} className="w-56"><option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
        <div className="text-xs text-slate-500 pb-2">{offline ? 'Offline - stock as last seen' : 'Live stock'} · {list.length} products</div>
      </div></CollapsibleSection>
      {list.length === 0 ? <EmptyState message="No products match." /> : (
        <div className="overflow-x-auto"><table className="pm-table">
          <thead><tr><th>Product</th><th>Type</th><th className="num">Price</th><th className="num">In stock</th><th>Stock lots</th><th></th></tr></thead>
          <tbody>{list.slice(0, limit).map((p) => { const n = stock(p.id); const bs = sellable[p.id] || []; return (
            <tr key={p.id} className={n <= 0 ? 'opacity-60' : ''}>
              <td><div className="font-medium">{productLabel(p)}</div><div className="text-xs text-slate-500">{[p.generic_name, p.location && `Shelf ${p.location}`].filter(Boolean).join(' · ')}</div></td>
              <td>{p.prescription ? <Badge color="violet">POM / Rx</Badge> : <Badge color="blue">OTC</Badge>}{p.controlled && <span className="ml-1"><Badge color="red">Controlled</Badge></span>}</td>
              <td className="num whitespace-nowrap">{formatMoney(p.sell_price)}<div className="text-[0.7rem] text-slate-500">per {p.sell_unit}</div>{hasPack(p) && <div className="text-[0.7rem] text-slate-500">{formatMoney(listPrice(p, 'pack'))} per {p.purchase_unit}</div>}</td>
              <td className="num whitespace-nowrap">{n > 0 ? `${formatNumber(n)} ${p.base_unit}` : <Badge color="red">Out of stock</Badge>}{n > 0 && Number(p.sell_to_base) > 1 && <div className="text-[0.7rem] text-slate-500">≈ {formatNumber(Math.floor(n / Number(p.sell_to_base)))} {p.sell_unit}</div>}</td>
              <td className="text-xs text-slate-600">{bs.length ? bs.slice(0, 3).map((b, i) => [tracksBatch(p) ? b.batch_no : `Lot ${i + 1}`, formatNumber(b.quantity_base), tracksExpiry(p) && b.expiry_date ? `${displayLabel('Expiry', 'exp')} ${formatDate(b.expiry_date)}` : ''].filter(Boolean).join(' · ')).join(' | ') + (bs.length > 3 ? ` (+${bs.length - 3} more)` : '') : '-'}</td>
              <td className="text-right whitespace-nowrap space-x-1">{canAdjust && <Button size="sm" variant="outline" onClick={() => onAdjust(p)}>Adjust</Button>}{n > 0 && <Button size="sm" variant="outline" onClick={() => onSell(p)}><Plus size={13} /> Sell</Button>}</td>
            </tr>
          ); })}</tbody>
        </table>{list.length > limit && <div className="p-3 text-center"><Button size="sm" variant="outline" onClick={() => setLimit(limit + 100)}>Show more ({list.length - limit})</Button></div>}</div>
      )}
    </Card>
  );
}

function StockAdjustmentModal({ product, stocktakeContext, onClose, onSaved }: { product: Product; stocktakeContext?: StocktakePOSAdjustment | null; onClose: () => void; onSaved: () => void }) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchId, setBatchId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState(stocktakeContext ? `Stocktake ${stocktakeContext.reference} POS correction` : '');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const batch = batches.find((item) => item.id === batchId) || null;
  const selectedBatchId = batch?.id;
  const batchQuantity = batch?.quantity_base;

  useEffect(() => {
    let active = true;
    void localDb.from('batches').select('id, product_id, batch_no, manufacture_date, expiry_date, quantity_base, purchase_cost, status, received_at, created_at')
      .eq('product_id', product.id).eq('status', 'active').order('created_at', { ascending: true })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) { toast(error.message, 'error'); setBatches([]); }
        else {
          const available = (data || []) as Batch[];
          setBatches(available);
          setBatchId(available[0]?.id || '');
        }
        setLoading(false);
      });
    return () => { active = false; };
  }, [product.id]);

  useEffect(() => { setQuantity(batchQuantity === undefined ? '' : String(Number(batchQuantity || 0))); }, [selectedBatchId, batchQuantity]);

  const save = async () => {
    const target = Number(quantity);
    if (!batch) { toast('Choose an active batch to adjust.', 'error'); return; }
    if (!Number.isFinite(target) || target < 0) { toast('Enter a non-negative stock quantity.', 'error'); return; }
    if (reason.trim().length < 3) { toast('Enter a reason for this stock adjustment.', 'error'); return; }
    if (!(await confirmDialog({
      title: 'Record stock adjustment?',
      message: `${product.name}: change ${formatNumber(Number(batch.quantity_base || 0))} to ${formatNumber(target)} ${product.base_unit}. This will update stock history and the audit trail.`,
      confirmLabel: 'Record adjustment',
    }))) return;
    setSaving(true);
    const adjustmentArgs = {
      p_batch_id: batch.id,
      p_quantity: target,
      p_reason: reason.trim(),
      ...(stocktakeContext ? {
        p_stocktake_id: stocktakeContext.stocktakeId,
        p_stocktake_item_id: stocktakeContext.stocktakeItemId,
        p_stocktake_item_revision: stocktakeContext.stocktakeItemRevision,
      } : {}),
    };
    const { data, error } = await localDb.rpc('adjust_stock_quantity', adjustmentArgs);
    setSaving(false);
    if (error) { toast(error.message, 'error'); return; }
    toast(`Stock adjusted for ${product.name} (${data?.reference || 'recorded'}).`, 'success');
    onSaved();
  };

  return (
    <Modal open onClose={onClose} title="Adjust stock" subtitle="POS stock correction · reason and audit record required" size="md" footer={<><Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={() => void save()} loading={saving} disabled={loading || !batch || reason.trim().length < 3}>Record adjustment</Button></>}>
      {loading ? <div className="py-6 text-center text-sm text-slate-500">Loading active batches…</div> : batches.length === 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">No active batch exists for this product. Receive or add a batch in Products &amp; Stock before adjusting quantities.</div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-lg bg-slate-50 p-3 text-sm"><div className="font-medium text-slate-900">{product.name}</div><div className="text-xs text-slate-600">Quantity is recorded in {product.base_unit}.</div></div>
          <Select label="Batch / lot" value={batchId} onChange={(event) => setBatchId(event.target.value)}>
            {batches.map((item, index) => <option key={item.id} value={item.id}>{item.batch_no || `Lot ${index + 1}`} · current {formatNumber(Number(item.quantity_base || 0))} {product.base_unit}</option>)}
          </Select>
          {batch && <div className="text-xs text-slate-600">Current quantity: <strong>{formatNumber(Number(batch.quantity_base || 0))} {product.base_unit}</strong>{batch.expiry_date ? ` · expires ${formatDate(batch.expiry_date)}` : ''}</div>}
          <Input label={`New quantity (${product.base_unit})`} type="number" min="0" step="any" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          <Textarea label="Reason for adjustment" rows={3} maxLength={500} required value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain why the recorded quantity is changing" />
          <p className="text-xs text-slate-500">This action is available only when enabled in Settings and for stock managers. The adjustment cannot reduce a batch below zero.</p>
        </div>
      )}
    </Modal>
  );
}

/** While offline: the sales and payments made on this device that are waiting to be sent. */
function OfflineSales({ onReprint }: { onReprint: (r: ReceiptData) => void }) {
  const [items, setItems] = useState<QueuedSale[]>(pendingSales());
  useEffect(() => { const h = () => setItems(pendingSales()); window.addEventListener(OFFLINE_EVENT, h); return () => window.removeEventListener(OFFLINE_EVENT, h); }, []);
  const sales = items.filter((x) => x.kind !== 'payment');
  const pays = items.filter((x) => x.kind === 'payment');
  const total = sales.reduce((t, x) => t + Number(x.total || 0), 0);
  return (
    <Card>
      <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2"><div className="text-sm text-slate-700 flex items-center gap-2"><WifiOff size={15} className="text-amber-600" /> Waiting to be sent to the main computer: <strong>{sales.length}</strong> sale{sales.length === 1 ? '' : 's'} ({formatUGX(total)}){pays.length ? `, ${pays.length} customer payment${pays.length === 1 ? '' : 's'}` : ''}</div><span className="text-xs text-slate-500">Full history opens when the main computer is back.</span></div>
      {items.length === 0 ? <EmptyState message="Nothing made offline on this device yet." /> : (
        <div className="overflow-x-auto"><table className="pm-table">
          <thead><tr><th>Receipt</th><th>Time</th><th>What</th><th className="num">Amount</th><th></th></tr></thead>
          <tbody>{[...items].reverse().map((x) => (
            <tr key={x.offline_id}>
              <td className="font-medium whitespace-nowrap">{x.offline_ref}</td>
              <td className="text-slate-500 whitespace-nowrap">{formatDateTime(x.created_at)}</td>
              <td className="text-xs text-slate-600">{x.summary}{x.last_error && !/cannot reach/i.test(x.last_error) ? <div className="text-red-600">{x.last_error}</div> : null}</td>
              <td className="num font-medium">{formatMoney(x.total)}</td>
              <td className="text-right">{x.kind !== 'payment' && x.receipt ? <Button size="sm" variant="ghost" onClick={() => onReprint(x.receipt as ReceiptData)} title="Reprint receipt"><Printer size={14} /></Button> : null}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Card>
  );
}

function ProformaList({ items, loading, offline, onPrint, onConfirm, onEdit, onCancel, onArchive }: {
  items: Proforma[];
  loading: boolean;
  offline: boolean;
  onPrint: (item: Proforma) => void;
  onConfirm: (item: Proforma) => void;
  onEdit: (item: Proforma) => void;
  onCancel: (item: Proforma) => void;
  onArchive: () => void;
}) {
  return (
    <Card>
      <div className="p-4 border-b border-slate-100">
        <div className="font-semibold text-slate-900">Proforma invoices</div>
        <p className="mt-1 text-sm text-slate-600">Printing a proforma does not record a sale or reserve stock. Stock and accounts change only when you confirm it after payment.</p>
        {offline && <p className="mt-2 text-sm text-amber-800">Reconnect to view or convert saved proformas.</p>}
      </div>
      {loading ? <Loading label="Loading proforma invoices…" /> : items.length === 0 ? <EmptyState message={offline ? 'Proformas are unavailable while this device is offline.' : 'No saved proforma invoices.'} /> : (
        <div className="overflow-x-auto"><table className="pm-table">
          <thead><tr><th>Proforma</th><th>Date</th><th>Customer</th><th className="num">Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>{items.map((item) => (
            <tr key={item.id}>
              <td className="font-medium whitespace-nowrap">{item.reference}</td>
              <td className="whitespace-nowrap text-slate-500">{formatDateTime(item.created_at)}</td>
              <td>{item.customer_details?.name || 'Cash customer'}</td>
              <td className="num font-medium">{formatMoney(item.total)}</td>
              <td><Badge color={item.status === 'pending' ? 'amber' : item.status === 'converted' ? 'green' : 'gray'}>{item.status}</Badge></td>
              <td className="text-right whitespace-nowrap">
                <Button size="sm" variant="ghost" onClick={() => onPrint(item)} title="View or print proforma"><Printer size={14} /></Button>
                {item.status === 'pending' && <>
                  <Button size="sm" onClick={() => onConfirm(item)}>Confirm sale</Button>
                  <Button size="sm" variant="outline" onClick={() => onEdit(item)}><Pencil size={14} /> Edit invoice</Button>
                  <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-700" onClick={() => onCancel(item)}><X size={14} /> Cancel invoice</Button>
                </>}
                {!offline && <ArchiveRecordAction table="proformas" recordId={item.id} module="sales" recordName={item.reference || 'proforma'} onArchived={onArchive} />}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Card>
  );
}

/** Pick which batches a line is sold from (e.g. finish an older batch, or split across two). */
function BatchChooser({ line, batches, usedElsewhere, onClose, onSave }: { line: CartLine; batches: Batch[]; usedElsewhere: (batchId: string) => number; onClose: () => void; onSave: (manual: Record<string, number> | null) => void }) {
  const f = lineFactor(line);
  const unit = lineUnit(line);
  const batchTracked = tracksBatch(line.product);
  const expiryTracked = tracksExpiry(line.product);
  const [q, setQ] = useState<Record<string, string>>(() => {
    if (line.manual) return Object.fromEntries(Object.entries(line.manual).map(([k, v]) => [k, String(v)]));
    // Start from the automatic split so the cashier only adjusts it.
    let need = line.qty * f; const out: Record<string, string> = {};
    for (const b of batches) { if (need <= 1e-9) break; const take = Math.min(Math.max(0, Number(b.quantity_base) - usedElsewhere(b.id)), need); if (take > 0) { out[b.id] = String(Math.round((take / f) * 1000) / 1000); need -= take; } }
    return out;
  });
  const num = (id: string) => Math.max(0, Number(q[id]) || 0);
  const total = batches.reduce((s, b) => s + num(b.id), 0);
  const over = batches.filter((b) => num(b.id) * f > Number(b.quantity_base) - usedElsewhere(b.id) + 1e-9);
  const fixedColumns = (batchTracked ? 1 : 0) + (expiryTracked ? 1 : 0);
  return (
    <Modal open onClose={onClose} title={`Choose ${batchTracked ? 'batches' : 'lots'} - ${line.product.name}`} subtitle={`Quantities in ${unit}.${expiryTracked ? ' Earliest expiry first.' : ''}`} size="md" footer={<><Button variant="ghost" className="mr-auto" onClick={() => onSave(null)}>Use {expiryTracked ? 'earliest expiry' : 'automatic'} allocation</Button><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!(total > 0) || over.length > 0} onClick={() => onSave(Object.fromEntries(batches.filter((b) => num(b.id) > 0).map((b) => [b.id, num(b.id)])))}>Use these {batchTracked ? 'batches' : 'lots'}</Button></>}>
      <table className="pm-table"><thead><tr>{batchTracked && <th>Batch</th>}{expiryTracked && <th>Expiry</th>}<th className="num">Available</th><th className="num">Sell ({unit})</th></tr></thead>
        <tbody>{batches.map((b, i) => { const avail = Math.max(0, Number(b.quantity_base) - usedElsewhere(b.id)); const d = expiryTracked ? daysUntil(b.expiry_date) : null; return (
          <tr key={b.id}>{batchTracked && <td className="font-medium">{b.batch_no}</td>}{expiryTracked && <td>{formatDate(b.expiry_date)}{d !== null && d <= 90 && <span className="ml-1 text-xs text-amber-700">({d} days)</span>}</td>}<td className="num">{formatNumber(avail / f)} {unit}{f > 1 ? <div className="text-[0.7rem] text-slate-500">{formatNumber(avail)} {line.product.base_unit}</div> : null}</td>
            <td className="num"><input type="number" min="0" step="any" value={q[b.id] ?? ''} onChange={(e) => setQ({ ...q, [b.id]: e.target.value.trim().startsWith('-') ? '' : e.target.value })} aria-label={`Quantity from ${batchTracked ? `batch ${b.batch_no}` : `lot ${i + 1}`}`} className={`w-24 h-8 rounded-md border px-2 text-right tabular outline-none ${num(b.id) * f > avail + 1e-9 ? 'border-red-400 bg-red-50' : 'border-slate-300 focus:border-brand-500'}`} /></td></tr>
        ); })}</tbody>
        <tfoot><tr><td colSpan={fixedColumns + 1}>Total</td><td className="num">{formatNumber(total)} {unit}</td></tr></tfoot></table>
      {over.length > 0 && <p className="mt-2 text-xs text-red-700">Batch {over.map((b) => b.batch_no).join(', ')}: more than is in stock. Stock cannot go below zero.</p>}
    </Modal>
  );
}

function QuickCustomerModal({ onClose, onSaved }: { onClose: () => void; onSaved: (c: Customer) => void }) {
  const [f, setF] = useState({ name: '', phone: '', email: '', address: '', credit_limit: '' });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!f.name.trim()) { toast('Enter the customer name.', 'error'); return; }
    if (Number(f.credit_limit) < 0) { toast('Credit limit cannot be negative.', 'error'); return; }
    setBusy(true);
    const { data, error } = await localDb.from('customers').insert({ name: f.name.trim(), phone: f.phone.trim() || null, email: f.email.trim() || null, address: f.address.trim() || null, credit_limit: Number(f.credit_limit) || 0, credit_days: 30, opening_balance: 0 }).select('*').single();
    setBusy(false);
    if (error || !data) { toast(error?.message || 'Could not add the customer.', 'error'); return; }
    toast(`${data.name} added.`, 'success'); onSaved(data as Customer);
  };
  return (
    <Modal open onClose={onClose} title="New customer" subtitle="Needed for credit sales." size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}><UserPlus size={15} /> Add customer</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Name" required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="col-span-2" />
        <PhoneInput label="Tel" value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />
        <Input label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Input label="Address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} className="col-span-2" />
        <Input label="Credit limit (UGX, 0 = no limit)" type="number" min="0" value={f.credit_limit} onChange={(e) => setF({ ...f, credit_limit: e.target.value.trim().startsWith('-') ? '' : e.target.value })} className="col-span-2" />
      </div>
    </Modal>
  );
}

function PaymentModal({ total, customer, customers, balances, onClose, onComplete, onAddCustomer }: { total: number; customer?: Customer; customers: Customer[]; balances: Record<string, number>; onClose: () => void; onComplete: (p: PaymentInput[], tendered: number | null, change: number | null, creditCustomerId?: string) => Promise<boolean>; onAddCustomer?: () => void }) {
  const [rows, setRows] = useState<PaymentInput[]>([{ method: 'cash', amount: total }]);
  const [busy, setBusy] = useState(false);
  const [creditId, setCreditId] = useState(customer?.id || '');
  useEffect(() => { if (customer?.id) setCreditId(customer.id); }, [customer?.id]);
  const creditCustomer = customers.find((c) => c.id === creditId) || customer;
  const paid = rows.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const cashIn = rows.filter((r) => r.method === 'cash').reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const over = Math.max(0, paid - total);
  const change = Math.min(over, cashIn);
  const nonCashOver = over - change;
  const due = Math.max(0, total - paid);
  const owing = creditCustomer ? Number(balances[creditCustomer.id] || 0) : 0;
  const limit = Number(creditCustomer?.credit_limit || 0);
  const overLimit = due >= 0.5 && !!creditCustomer && limit > 0 && owing + due > limit + 0.5;
  const ok = nonCashOver < 0.5 && (due < 0.5 || !!creditCustomer) && !overLimit && rows.every((r) => Number(r.amount) >= 0);
  const update = (i: number, patch: Partial<PaymentInput>) => setRows((r) => r.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  const quick = [total, Math.ceil(total / 1000) * 1000, Math.ceil(total / 5000) * 5000, Math.ceil(total / 10000) * 10000, 50000].filter((v, i, a) => v >= total && a.indexOf(v) === i).slice(0, 4);
  const sellOnCredit = () => setRows([{ method: 'cash', amount: 0 }]);
  const submit = async () => {
    // Cash given above the total is returned as change, so only the amount kept is recorded.
    let remainingChange = change;
    const payments = rows.map((r) => ({ ...r, amount: Number(r.amount) || 0 })).reverse().map((r) => { if (r.method === 'cash' && remainingChange > 0) { const cut = Math.min(remainingChange, r.amount); remainingChange -= cut; return { ...r, amount: r.amount - cut }; } return r; }).reverse().filter((r) => r.amount > 0);
    setBusy(true);
    const done = await onComplete(payments, cashIn > 0 ? cashIn : null, change > 0 ? change : null, due >= 0.5 ? creditCustomer?.id : undefined);
    if (!done) setBusy(false);
  };
  return (
    <Modal open onClose={onClose} title="Take payment" size="md" footer={<><Button variant="secondary" onClick={onClose}>Back to sale</Button><Button size="lg" disabled={!ok} loading={busy} onClick={() => void submit()}><CheckCircle2 size={17} /> {due >= 0.5 ? (paid > 0 ? 'Complete - part on credit' : 'Complete credit sale') : 'Complete sale'}</Button></>}>
      <div className="space-y-3">
        <div className="rounded-xl bg-brand-50 px-4 py-3 flex justify-between items-center"><span className="text-sm text-brand-900">Amount due</span><span className="text-2xl font-bold text-brand-800 tabular">{formatUGX(total)}</span></div>
        {rows.map((p, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr] sm:grid-cols-[9rem_1fr_1fr_auto] gap-2 items-end">
            <Select label={i === 0 ? 'Method' : undefined} value={p.method} onChange={(e) => update(i, { method: e.target.value as PaymentInput['method'] })}>
              {(['cash', 'mobile_money', 'bank', 'card'] as const).map((m) => <option key={m} value={m}>{PAYMENT_LABELS[m]}</option>)}
            </Select>
            <Input label={i === 0 ? (p.method === 'cash' ? 'Cash received' : 'Amount') : undefined} type="number" min="0" step="any" value={p.amount || ''} onChange={(e) => update(i, { amount: Math.max(0, Number(e.target.value) || 0) })} onFocus={(e) => e.target.select()} autoFocus={i === 0} inputClassName="text-right font-semibold" />
            <Input label={i === 0 ? 'Reference' : undefined} value={p.reference || ''} onChange={(e) => update(i, { reference: e.target.value })} placeholder={p.method === 'mobile_money' ? 'Transaction ID' : 'optional'} className="col-span-2 sm:col-span-1" />
            {rows.length > 1 ? <Button variant="ghost" size="sm" aria-label="Remove payment" onClick={() => setRows((r) => r.filter((_, idx) => idx !== i))}><Trash2 size={14} /></Button> : <span className="hidden sm:block w-8" />}
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          {rows.length === 1 && rows[0].method === 'cash' && quick.map((v) => <Button key={v} size="sm" variant="outline" onClick={() => update(0, { amount: v })}>{formatMoney(v)}</Button>)}
          <button type="button" onClick={() => setRows((r) => [...r, { method: 'mobile_money', amount: Math.max(0, due) }])} className="text-sm text-brand-700 hover:underline ml-auto">+ Split payment</button>
        </div>
        {customers.length > 0 || onAddCustomer ? (
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium text-slate-800 flex items-center gap-1.5"><HandCoins size={15} className="text-amber-600" /> Sell on credit (pay later)</div>
              <Button size="sm" variant="outline" onClick={sellOnCredit}>Whole amount on credit</Button>
            </div>
            <p className="text-xs text-slate-500 mt-1">Anything not paid now goes on the customer's account.</p>
            <div className="mt-2 flex gap-2">
              <Select value={creditId} onChange={(e) => setCreditId(e.target.value)} aria-label="Credit customer" className="flex-1 min-w-0"><option value="">Choose the customer…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}</Select>
              {onAddCustomer && <Button variant="outline" onClick={onAddCustomer} title="Add a new customer"><UserPlus size={15} /></Button>}
            </div>
            {creditCustomer && <p className="text-xs text-slate-500 mt-1">Already owes {formatUGX(owing)}{limit > 0 ? ` · limit ${formatUGX(limit)}` : ' · no credit limit'}</p>}
          </div>
        ) : null}
        <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-sm">
          <div className="flex justify-between px-4 py-2"><span className="text-slate-600">Received</span><span className="tabular font-medium">{formatUGX(paid)}</span></div>
          {change > 0 && <div className="flex justify-between px-4 py-2.5 bg-brand-50"><span className="font-semibold text-brand-900">Change to give</span><span className="tabular text-xl font-bold text-brand-800">{formatUGX(change)}</span></div>}
          {due > 0 && <div className="flex justify-between px-4 py-2"><span className="text-amber-800">{creditCustomer ? `On credit - ${creditCustomer.name}'s account` : 'Still due'}</span><span className="tabular font-semibold text-amber-800">{formatUGX(due)}</span></div>}
        </div>
        {due >= 0.5 && !creditCustomer && <p className="text-xs text-amber-800 bg-amber-50 rounded-lg px-3 py-2">{customers.length || onAddCustomer ? 'Choose the customer who will pay later, or collect the full amount.' : 'Walk-ins must pay in full.'}</p>}
        {overLimit && <p className="text-xs text-red-700 bg-red-50 rounded-lg px-3 py-2">This would take {creditCustomer!.name} to {formatUGX(owing + due)}, over the credit limit of {formatUGX(limit)}. Collect more now or raise the limit in Customers.</p>}
        {nonCashOver >= 0.5 && <p className="text-xs text-amber-800 bg-amber-50 rounded-lg px-3 py-2">Only cash can be more than the amount due (for change).</p>}
      </div>
    </Modal>
  );
}

function SalesHistory({ customers, isAdmin, canEdit, canEditSale, onReprint, onChanged, auditTarget, onAuditTargetHandled }: { customers: Customer[]; isAdmin: boolean; canEdit: boolean; canEditSale: boolean; onReprint: (r: ReceiptData) => void; onChanged: () => void; auditTarget: AuditTarget | null; onAuditTargetHandled: () => void }) {
  const [day, setDay] = useState(todayKey());
  const [term, setTerm] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [editing, setEditing] = useState<any | null>(null);
  const load = useCallback(async () => {
    setRows(null);
    const nextDay = new Date(`${day}T00:00:00`); nextDay.setDate(nextDay.getDate() + 1);
    const { data, error } = await localDb.from('sales').select('*, customer:customers(name, phone, email, address, tin, contact_person, licence_no, credit_days), served_by_profile:profiles(full_name), sale_items(*), sale_payments(*)').gte('created_at', dayStartIso(day)).lt('created_at', nextDay.toISOString()).order('created_at', { ascending: false });
    if (error) toast(error.message, 'error');
    setRows(activeRecords(data || []));
  }, [day]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!auditTarget?.entity_id) return;
    let active = true;
    void (async () => {
      let saleId = auditTarget.entity_id!;
      if (auditTarget.entity === 'sale_items') {
        const { data, error } = await localDb.from('sale_items').select('sale_id').eq('id', saleId).maybeSingle();
        if (error) { toast(error.message, 'error'); onAuditTargetHandled(); return; }
        if (!data?.sale_id) { toast('The sale item from this audit entry is no longer available.', 'error'); onAuditTargetHandled(); return; }
        saleId = data.sale_id;
      } else if (auditTarget.entity === 'sale_payments') {
        const { data, error } = await localDb.from('sale_payments').select('sale_id').eq('id', saleId).maybeSingle();
        if (error) { toast(error.message, 'error'); onAuditTargetHandled(); return; }
        if (!data?.sale_id) { toast('The payment from this audit entry is no longer available.', 'error'); onAuditTargetHandled(); return; }
        saleId = data.sale_id;
      }
      const { data, error } = await localDb.from('sales').select('*, customer:customers(name, phone, email, address, tin, contact_person, licence_no, credit_days), served_by_profile:profiles(full_name), sale_items(*), sale_payments(*)').eq('id', saleId).maybeSingle();
      if (error) { toast(error.message, 'error'); onAuditTargetHandled(); return; }
      if (!data) { toast('The sale from this audit entry is no longer available.', 'error'); onAuditTargetHandled(); return; }
      if (active) {
        setDay(String(data.created_at || '').slice(0, 10) || todayKey());
        setTerm(data.reference || '');
        onReprint(receiptFromSale(data));
        onAuditTargetHandled();
      }
    })();
    return () => { active = false; };
  }, [auditTarget, onReprint, onAuditTargetHandled]);
  const filtered = (rows || []).filter((s) => { const q = term.trim().toLowerCase(); return !q || `${s.reference} ${s.customer?.name || ''} ${s.customer_details?.name || ''} ${s.notes || ''} ${(s.sale_items || []).map((i: any) => i.product_name).join(' ')}`.toLowerCase().includes(q); });
  const totalDay = filtered.filter((s) => s.status === 'completed').reduce((t, s) => t + Number(s.total), 0);
  const voidSale = async (s: any) => {
    const reason = await promptDialog({ title: `Void sale ${s.reference}?`, message: 'Stock goes back. The sale shows as VOIDED.', input: { label: 'Reason for voiding', required: true, placeholder: 'e.g. wrong item keyed' }, confirmLabel: 'Void sale', danger: true });
    if (!reason) return;
    const r = await localDb.rpc('void_sale', { p_sale_id: s.id, p_reason: reason });
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast(`Sale ${s.reference} voided and stock restored.`, 'success'); void load(); onChanged();
  };
  return (
    <Card>
      <CollapsibleSection id="sales-history-filters" title="Date & receipt filters" className="m-2"><div className="flex flex-wrap items-end gap-3 p-4 border-b border-slate-100">
        <Input label="Date" type="date" value={day} max={todayKey()} onChange={(e) => setDay(e.target.value || todayKey())} className="w-44" />
        <SearchInput value={term} onChange={setTerm} placeholder="Receipt no., customer, product or note" className="flex-1 min-w-[14rem]" />
        <div className="text-sm text-slate-600 pb-2">Total: <strong className="tabular">{formatUGX(totalDay)}</strong> · {filtered.length} sale(s)</div>
      </div></CollapsibleSection>
      {rows === null ? <Loading /> : filtered.length === 0 ? <EmptyState message="No sales on this date." /> : (
        <div className="overflow-x-auto"><table className="pm-table">
          <thead><tr><th>Receipt</th><th>Time</th><th>Customer</th><th>Items</th><th>Paid by</th><th className="num">Total</th><th>Status</th><th></th></tr></thead>
          <tbody>{filtered.map((s) => (
            <tr key={s.id} className={s.status === 'voided' ? 'opacity-60' : ''}>
              <td className="font-medium whitespace-nowrap">{s.reference}{s.sync_warnings?.length ? (
                <details data-testid="offline-sync-review" className="max-w-[12rem] whitespace-normal text-[0.7rem]">
                  <summary className="cursor-pointer font-medium text-amber-700" aria-label={`Review offline sync warnings for ${s.reference}`}>
                    {s.sync_warnings.some((warning: string) => /oversold offline/i.test(warning)) ? 'Stock conflict - review' : 'Offline warning - review'}
                  </summary>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-amber-800">{s.sync_warnings.map((warning: string, index: number) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul>
                </details>
              ) : s.synced_at ? <div className="text-[0.7rem] text-slate-500">made offline</div> : null}</td>
              <td className="text-slate-500 whitespace-nowrap">{new Date(s.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}<div className="text-[0.7rem]">{s.served_by_profile?.full_name || ''}</div></td>
              <td>{s.customer?.name || s.customer_details?.name || 'Walk-in'}</td>
              <td className="text-slate-600 text-xs max-w-[18rem]">{(s.sale_items || []).map((i: any) => i.product_name).filter(Boolean).join(', ')}</td>
              <td className="text-xs">{[...new Set((s.sale_payments || []).filter((p: any) => p.kind !== 'debt_payment').map((p: any) => PAYMENT_LABELS[p.method] || p.method))].join(', ') || 'Credit'}</td>
              <td className="num font-medium">{formatMoney(s.total)}</td>
              <td>{s.status === 'voided' ? <Badge color="red">Voided</Badge> : s.payment_status === 'paid' ? <Badge color="green">Paid</Badge> : <Badge color="amber">Owes {formatMoney(s.balance)}</Badge>}</td>
              <td className="whitespace-nowrap text-right">
                <Button size="sm" variant="ghost" onClick={() => onReprint(receiptFromSale(s))} title="View, edit or reprint the receipt"><Printer size={14} /></Button>
                {(canEditSale || canEdit) && s.status === 'completed' && <Button size="sm" variant="ghost" onClick={() => setEditing(s)} title={canEditSale ? 'Open the sale and correct quantities, prices, items or payments' : 'Change the customer or note'}><Pencil size={13} /> Edit</Button>}
                {isAdmin && s.status === 'completed' && <Button size="sm" variant="ghost" className="!text-red-600" onClick={() => void voidSale(s)}>Void</Button>}
                <ArchiveRecordAction table="sales" recordId={s.id} module="sales" recordName={s.reference || 'sale'} onArchived={() => void load()} />
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {editing && (canEditSale
        ? <SaleEditor sale={editing} customers={customers} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); onChanged(); }} onVoid={isAdmin ? () => { const s0 = editing; setEditing(null); void voidSale(s0); } : undefined} />
        : <EditSaleModal sale={editing} customers={customers} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />)}
    </Card>
  );
}

type EditLine = { key: string; product: Product; unitMode: UnitMode; qty: number; unit_price: number; orig: string[] };
/*
 * Open a posted sale and correct it: quantities, prices, items, discount, payments and the
 * customer. Saved as the same receipt number; stock, the customer's balance and the accounts
 * follow. Prices can only be changed by people allowed to change prices.
 */
function SaleEditor({ sale, customers, onClose, onSaved, onVoid }: { sale: any; customers: Customer[]; onClose: () => void; onSaved: () => void; onVoid?: () => void }) {
  const { settings, hasPermission } = useAuth();
  const wholesale = isWholesaleMode();
  const canPrice = hasPermission('can_change_prices');
  const [products, setProducts] = useState<Product[] | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [lines, setLines] = useState<EditLine[]>([]);
  const [payments, setPayments] = useState<PaymentInput[]>(() => (sale.sale_payments || []).filter((p: any) => p.kind !== 'debt_payment').map((p: any) => ({ method: p.method, amount: Number(p.amount), reference: p.reference || '' })));
  const [customerId, setCustomerId] = useState<string>(sale.customer_id || '');
  const [discount, setDiscount] = useState<number>(Number(sale.discount || 0));
  const [rx, setRx] = useState<string>(sale.prescription_ref || '');
  const [notes, setNotes] = useState<string>(sale.notes || '');
  const [reason, setReason] = useState('');
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const items: any[] = useMemo(() => sale.sale_items || [], [sale]);
  const debtPaid = (sale.sale_payments || []).filter((p: any) => p.kind === 'debt_payment').reduce((t: number, p: any) => t + Number(p.amount || 0), 0);
  useEffect(() => {
    void (async () => {
      const ids = [...new Set(items.map((i) => i.product_id))];
      const [pr, bt] = await Promise.all([
        localDb.from('products').select(PRODUCT_FIELDS).order('name'),
        localDb.from('batches').select('id, product_id, batch_no, manufacture_date, expiry_date, quantity_base, status, received_at, created_at').order('created_at', { ascending: true }),
      ]);
      const all = (pr.data || []) as Product[];
      const list = all.filter((p) => p.status === 'active' || ids.includes(p.id));
      const origIds = new Set(items.map((i) => i.batch_id));
      const expiryTracking = new Map(all.map((p) => [p.id, tracksExpiry(p)]));
      setBatches(((bt.data || []) as Batch[]).filter((b) => origIds.has(b.id) || (b.status === 'active' && Number(b.quantity_base) > 0 && (expiryTracking.get(b.product_id) === false || !((daysUntil(b.expiry_date) ?? 1) < 0)))));
      setProducts(list);
      const groups = new Map<string, EditLine>();
      for (const it of items) {
        const p = all.find((x) => x.id === it.product_id); if (!p) continue;
        const mode: UnitMode = it.unit === p.base_unit && it.unit !== p.sell_unit ? 'base' : it.unit === p.purchase_unit && it.unit !== p.sell_unit && hasPack(p) ? 'pack' : 'sell';
        const k = `${p.id}|${mode}|${it.unit_price}`;
        const g = groups.get(k) || { key: k, product: p, unitMode: mode, qty: 0, unit_price: Number(it.unit_price), orig: [] };
        g.qty = Math.round((g.qty + Number(it.quantity_sell)) * 1000) / 1000; g.orig.push(it.batch_id);
        groups.set(k, g);
      }
      setLines([...groups.values()]);
    })();
  }, [items]);
  // Stock this sale may use: what is on the shelf now plus what this sale had taken.
  const avail0 = useMemo(() => { const m = new Map<string, number>(); for (const b of batches) m.set(b.id, Number(b.quantity_base)); for (const it of items) m.set(it.batch_id, (m.get(it.batch_id) || 0) + Number(it.quantity_base)); return m; }, [batches, items]);
  const factor = (l: EditLine) => modeFactor(l.product, l.unitMode);
  const unit = (l: EditLine) => modeUnit(l.product, l.unitMode);
  const alloc = useMemo(() => {
    const left = new Map(avail0);
    const out: Record<string, { parts: { batch: Batch; qty: number }[]; short: number }> = {};
    for (const l of lines) {
      let need = l.qty * factor(l); const parts: { batch: Batch; qty: number }[] = [];
      const own = batches.filter((b) => b.product_id === l.product.id && l.orig.includes(b.id));
      const others = batches.filter((b) => b.product_id === l.product.id && !l.orig.includes(b.id) && b.status === 'active');
      for (const b of [...own, ...others]) { if (need <= 1e-9) break; const take = Math.min(left.get(b.id) || 0, need); if (take > 0) { parts.push({ batch: b, qty: take }); left.set(b.id, (left.get(b.id) || 0) - take); need -= take; } }
      out[l.key] = { parts, short: Math.max(0, need) };
    }
    return out;
  }, [lines, batches, avail0]);
  const lineTotal = (l: EditLine) => Math.round(l.qty * l.unit_price * 100) / 100;
  const subtotal = lines.reduce((t, l) => t + lineTotal(l), 0);
  const after = Math.max(0, subtotal - discount);
  const rate = Number(settings.tax_rate || 0) / 100;
  const tax = settings.tax_inclusive ? after - after / (1 + rate) : after * rate;
  const total = Math.round((settings.tax_inclusive ? after : after + tax) * 100) / 100;
  const paidNow = payments.reduce((t, p) => t + (Number(p.amount) || 0), 0);
  const balance = Math.max(0, Math.round((total - paidNow - debtPaid) * 100) / 100);
  const over = paidNow + debtPaid - total;
  const needsRx = lines.some((l) => l.product.prescription) && settings.require_prescription_ref !== false;
  const problems = [
    !lines.length ? 'The sale needs at least one item. To cancel the whole sale, use Void.' : '',
    lines.some((l) => !(l.qty > 0)) ? 'Every item needs a quantity greater than zero.' : '',
    lines.some((l) => !saleUnitModes(l.product, wholesale).includes(l.unitMode)) ? 'Change restricted products to an allowed larger sale unit.' : '',
    ...lines.filter((l) => alloc[l.key]?.short > 1e-9).map((l) => `Not enough stock for ${l.product.name} (short by ${formatNumber(alloc[l.key].short)} ${l.product.base_unit}).`),
    discount > subtotal ? 'Discount is larger than the subtotal.' : '',
    over > 0.5 ? `Payments are ${formatUGX(over)} more than the new total${debtPaid ? ` (the customer already paid ${formatUGX(debtPaid)} towards it)` : ''}. Reduce them.` : '',
    balance > 0.5 && !customerId ? 'Unpaid balance needs a customer.' : '',
    needsRx && !rx.trim() ? 'Enter the prescription number or prescriber.' : '',
    reason.trim().length < 3 ? 'Enter the reason for the change.' : '',
  ].filter(Boolean);
  const matches = useMemo(() => { const q = find.trim().toLowerCase(); if (!q || !products) return []; return products.filter((p) => p.status === 'active' && [p.name, p.generic_name, p.barcode, p.product_code].some((v) => v?.toLowerCase().includes(q))).slice(0, 8); }, [find, products]);
  const addLine = (p: Product) => {
    const modes = saleUnitModes(p, wholesale);
    if (!modes.length) { toast(`${p.name} needs a larger selling or purchase unit configured before it can be sold.`, 'error'); return; }
    const preferred: UnitMode = wholesale && hasPack(p) ? 'pack' : 'sell';
    const mode = modes.includes(preferred) ? preferred : modes[0];
    setLines((ls) => [...ls, { key: `${p.id}|${mode}|new-${Date.now()}`, product: p, unitMode: mode, qty: 1, unit_price: listPrice(p, mode), orig: [] }]);
    setFind('');
  };
  const upd = (key: string, patch: Partial<EditLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const save = async () => {
    if (problems.length) { toast(problems[0], 'error'); return; }
    if (!(await confirmDialog({ title: `Save changes to sale ${sale.reference}?`, message: `New total ${formatUGX(total)} (was ${formatUGX(sale.total)}). Stock, the customer's balance and the accounts are corrected, and the change is recorded in the Audit Trail.`, confirmLabel: 'Save changes' }))) return;
    setBusy(true);
    const p_lines = lines.flatMap((l) => (alloc[l.key]?.parts || []).map((a) => ({ product_id: l.product.id, batch_id: a.batch.id, quantity_base: Math.round(a.qty * 10000) / 10000, quantity_sell: a.qty / factor(l), unit_price: l.unit_price, unit: unit(l), discount: 0 })));
    const r = await localDb.rpc('update_sale', { p_sale_id: sale.id, p_lines, p_payments: payments.filter((p) => Number(p.amount) > 0).map((p) => ({ ...p, amount: Number(p.amount) })), p_discount: discount, p_customer_id: customerId || null, p_prescription_ref: rx.trim() || null, p_notes: notes.trim() || null, p_reason: reason.trim(), p_cash_tendered: null, p_change_given: null });
    setBusy(false);
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast(`Sale ${sale.reference} corrected. New total ${formatUGX(r.data.total)}${Number(r.data.balance) > 0 ? `, ${formatUGX(r.data.balance)} on credit` : ''}.`, 'success');
    onSaved();
  };
  return (
    <Modal open onClose={onClose} size="xl" title={`Edit sale ${sale.reference}`} subtitle={`${formatDateTime(sale.created_at)} · ${sale.served_by_profile?.full_name || ''}. Fix items or payments. Same receipt number.`} footer={<>
      {onVoid && <Button variant="ghost" className="mr-auto !text-red-600" onClick={onVoid}>Void whole sale</Button>}
      <Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!products} onClick={() => void save()}>Save changes</Button>
    </>}>
      {!products ? <Loading /> : (
        <div className="space-y-4">
          <div className="space-y-2">
            {lines.map((l) => { const a = alloc[l.key]; return (
              <div key={l.key} className="rounded-lg border border-slate-200 p-2.5 grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto] gap-2 items-end">
                <div className="col-span-2 sm:col-span-1 min-w-0"><div className="text-sm font-medium text-slate-900">{productLabel(l.product)} {l.product.prescription && <Badge color="violet">{displayLabel('Prescription', 'Rx')}</Badge>}</div><div className="text-[0.7rem] text-slate-500">{a?.parts.length ? a.parts.map((x) => `Batch ${x.batch.batch_no} × ${formatNumber(x.qty)}`).join(' + ') : '-'}{a?.short > 0 && <span className="text-red-600"> · short by {formatNumber(a.short)} {l.product.base_unit}</span>}</div></div>
                <div><div className="text-[0.68rem] text-slate-500 mb-0.5">Qty ({unit(l)})</div><input type="number" min="0" step="any" value={l.qty} aria-label={`Quantity of ${l.product.name}`} onChange={(e) => upd(l.key, { qty: e.target.value.trim().startsWith('-') ? 0 : Math.max(0, Number(e.target.value) || 0) })} className="h-9 w-20 rounded-lg border border-slate-300 px-2 text-right tabular outline-none focus:border-brand-500" /></div>
                {saleUnitModes(l.product, wholesale).length > 1 || l.product.restrict_small_unit_sales ? <div><div className="text-[0.68rem] text-slate-500 mb-0.5">Unit</div><select value={l.unitMode} aria-label="Unit" onChange={(e) => { const m = e.target.value as UnitMode; upd(l.key, { unitMode: m, unit_price: listPrice(l.product, m) }); }} className="h-9 rounded-lg border border-slate-300 bg-white px-1.5 text-xs">{!saleUnitModes(l.product, wholesale).includes(l.unitMode) && <option value={l.unitMode} disabled>{modeUnit(l.product, l.unitMode)} (restricted)</option>}{saleUnitModes(l.product, wholesale).map((m) => <option key={m} value={m}>{modeUnit(l.product, m)}</option>)}</select></div> : <span />}
                <div><div className="text-[0.68rem] text-slate-500 mb-0.5 flex items-center gap-1">Price {!canPrice && <Lock size={10} />}</div><input type="number" min="0" step="any" value={l.unit_price} readOnly={!canPrice} aria-label={`Price of ${l.product.name}`} title={canPrice ? undefined : 'Your account cannot change prices'} onChange={(e) => { if (canPrice) upd(l.key, { unit_price: Math.max(0, Number(e.target.value) || 0) }); }} className={`h-9 w-24 rounded-lg border border-slate-300 px-2 text-right tabular outline-none ${canPrice ? 'focus:border-brand-500' : 'bg-slate-50 text-slate-600'}`} /></div>
                <div className="flex items-center gap-2 justify-end"><span className="font-semibold tabular text-sm w-20 text-right">{formatMoney(lineTotal(l))}</span><button type="button" aria-label={`Remove ${l.product.name}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="text-slate-400 hover:text-red-600 p-1"><Trash2 size={15} /></button></div>
              </div>
            ); })}
            <div className="relative">
              <SearchInput value={find} onChange={setFind} placeholder="Add an item: search product…" />
              {matches.length > 0 && <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white shadow-pop max-h-56 overflow-y-auto">{matches.map((p) => <button key={p.id} type="button" onClick={() => addLine(p)} className="w-full text-left px-3 py-2 text-sm hover:bg-brand-50 border-b border-slate-50">{productLabel(p)} <span className="text-xs text-slate-500">· {formatUGX(p.sell_price)}</span></button>)}</div>}
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-3">
              <Select label="Customer" value={customerId} disabled={debtPaid > 0} onChange={(e) => setCustomerId(e.target.value)} hint={debtPaid > 0 ? 'Fixed: customer already paid part' : undefined}><option value="">Walk-in customer</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
              {needsRx && <Input label="Prescription no. / prescriber" value={rx} onChange={(e) => setRx(e.target.value)} />}
              <Input label="Note" value={notes} onChange={(e) => setNotes(e.target.value)} />
              <Input label="Reason for the change (required)" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. returned 1 strip" />
            </div>
            <div className="space-y-2">
              <div className="text-sm font-medium text-slate-800">Payments taken with the sale</div>
              {payments.map((p, i) => (
                <div key={i} className="grid grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 items-center">
                  <select value={p.method} aria-label="Payment method" onChange={(e) => setPayments((ps) => ps.map((x, j) => (j === i ? { ...x, method: e.target.value as PaymentInput['method'] } : x)))} className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm">{(['cash', 'mobile_money', 'bank', 'card'] as const).map((m) => <option key={m} value={m}>{PAYMENT_LABELS[m]}</option>)}</select>
                  <input type="number" min="0" value={p.amount || ''} aria-label="Payment amount" onChange={(e) => setPayments((ps) => ps.map((x, j) => (j === i ? { ...x, amount: Math.max(0, Number(e.target.value) || 0) } : x)))} className="h-9 w-full min-w-0 rounded-lg border border-slate-300 px-2 text-right tabular" />
                  <input value={p.reference || ''} placeholder="Reference" aria-label="Payment reference" onChange={(e) => setPayments((ps) => ps.map((x, j) => (j === i ? { ...x, reference: e.target.value } : x)))} className="h-9 w-full min-w-0 rounded-lg border border-slate-300 px-2 text-sm" />
                  <button type="button" aria-label="Remove payment" onClick={() => setPayments((ps) => ps.filter((_, j) => j !== i))} className="text-slate-400 hover:text-red-600 p-1"><Trash2 size={14} /></button>
                </div>
              ))}
              <div className="flex flex-wrap gap-3 text-sm"><button type="button" className="text-brand-700 hover:underline" onClick={() => setPayments((ps) => [...ps, { method: 'cash', amount: Math.max(0, balance) }])}>+ Add payment</button>{payments.length === 1 && <button type="button" className="text-brand-700 hover:underline" onClick={() => setPayments((ps) => [{ ...ps[0], amount: Math.max(0, total - debtPaid) }])}>Set to new total</button>}</div>
              <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-sm mt-2">
                <div className="flex justify-between px-3 py-1.5"><span className="text-slate-600">Subtotal</span><span className="tabular">{formatUGX(subtotal)}</span></div>
                <div className="flex justify-between items-center px-3 py-1.5"><span className="text-slate-600">Discount</span>{canPrice ? <input type="number" min="0" value={discount || ''} placeholder="0" aria-label="Discount" onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))} className="w-28 px-2 py-1 text-right rounded-md border border-slate-300 tabular" /> : <span className="tabular">{formatUGX(discount)}</span>}</div>
                {rate > 0 && <div className="flex justify-between px-3 py-1.5"><span className="text-slate-600">VAT</span><span className="tabular">{formatUGX(tax)}</span></div>}
                <div className="flex justify-between px-3 py-1.5 font-semibold"><span>New total</span><span className="tabular">{formatUGX(total)} <span className="text-xs font-normal text-slate-500">(was {formatUGX(sale.total)})</span></span></div>
                {debtPaid > 0 && <div className="flex justify-between px-3 py-1.5"><span className="text-slate-600">Paid later by the customer</span><span className="tabular">{formatUGX(debtPaid)}</span></div>}
                <div className={`flex justify-between px-3 py-1.5 ${balance > 0 ? 'text-amber-800 font-medium' : 'text-slate-600'}`}><span>{balance > 0 ? 'On credit' : 'Balance'}</span><span className="tabular">{formatUGX(balance)}</span></div>
              </div>
            </div>
          </div>
          {problems.length > 0 && <div className="text-xs text-amber-800 bg-amber-50 rounded-lg px-3 py-2 space-y-0.5">{problems.map((p) => <div key={p}>{p}</div>)}</div>}
        </div>
      )}
    </Modal>
  );
}

function EditSaleModal({ sale, customers, onClose, onSaved }: { sale: any; customers: Customer[]; onClose: () => void; onSaved: () => void }) {
  const [customerId, setCustomerId] = useState(sale.customer_id || '');
  const [notes, setNotes] = useState(sale.notes || '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await localDb.rpc('update_sale_details', { p_sale_id: sale.id, p_customer_id: customerId || null, p_notes: notes });
    setBusy(false);
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast('Sale updated.', 'success'); onSaved();
  };
  return (
    <Modal open onClose={onClose} title={`Edit sale ${sale.reference}`} subtitle="Only customer and note can change" size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save</Button></>}>
      <div className="space-y-3">
        <Select label="Customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)}><option value="">Walk-in customer</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <Input label="Note" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
    </Modal>
  );
}

export function receiptFromSale(s: any): ReceiptData {
  const groups = new Map<string, ReceiptItem>();
  for (const it of s.sale_items || []) {
    const k = `${it.product_id}|${it.unit}|${it.unit_price}|${it.receipt_label || ''}|${it.directions || ''}`;
    const g: ReceiptItem = groups.get(k) || { name: it.receipt_label || it.product_name || it.product?.name || 'Item', qty: 0, unit: it.unit, unit_price: Number(it.unit_price), line_total: 0, batches: '', directions: it.directions || null, ids: [] as string[] };
    g.qty += Number(it.quantity_sell); g.line_total += Number(it.line_total);
    if (it.expiry_date || (it.batch_no && it.batch_no !== 'STOCK')) g.batches = [g.batches, `${it.batch_no || ''}${it.expiry_date ? ' exp ' + formatDate(it.expiry_date) : ''}`].filter(Boolean).join('; ');
    if (it.id) g.ids!.push(it.id);
    groups.set(k, g);
  }
  const c = s.customer || null; const d = s.customer_details || {};
  const info: ReceiptCustomer = { name: d.name || c?.name || null, phone: d.phone || c?.phone || null, email: d.email || c?.email || null, address: d.address || c?.address || null, tin: c?.tin || null, contact_person: c?.contact_person || null, licence_no: c?.licence_no || null, credit_days: c?.credit_days ?? null };
  return { ref: s.reference, date: s.created_at, items: [...groups.values()].map((g) => ({ ...g, qty: Math.round(g.qty * 1000) / 1000 })), subtotal: s.subtotal, discount: s.discount, tax: s.tax, total: s.total, balance: s.balance, payments: (s.sale_payments || []).filter((p: any) => p.kind !== 'debt_payment'), tendered: s.cash_tendered, change: s.change_given, customer: info.name, customerInfo: Object.values(info).some(Boolean) ? info : null, servedBy: s.served_by_profile?.full_name, rx: s.prescription_ref, notes: s.notes, footer: s.receipt_footer || null, status: s.status, saleId: s.id };
}

function proformaReceipt(proforma: Proforma, customer?: Customer): ReceiptData {
  const groups = new Map<string, ReceiptItem>();
  for (const line of proforma.lines || []) {
    const key = `${line.product_id}|${line.unit}|${line.unit_price}`;
    const item = groups.get(key) || { name: line.product_name, qty: 0, unit: line.unit, unit_price: Number(line.unit_price), line_total: 0, batches: '' };
    item.qty += Number(line.quantity_sell);
    item.line_total += Number(line.line_total);
    if (line.batch_no || line.expiry_date) {
      const batch = [line.batch_no && line.batch_no !== 'STOCK' ? line.batch_no : '', line.expiry_date ? `exp ${formatDate(line.expiry_date)}` : ''].filter(Boolean).join(' ');
      item.batches = [item.batches, batch].filter(Boolean).join('; ');
    }
    groups.set(key, item);
  }
  const details = proforma.customer_details || {};
  const customerInfo = { name: details.name || customer?.name || null, phone: details.phone || customer?.phone || null, email: details.email || customer?.email || null, address: details.address || customer?.address || null, tin: customer?.tin || null, contact_person: customer?.contact_person || null, licence_no: customer?.licence_no || null, credit_days: customer?.credit_days ?? null };
  return {
    ref: proforma.reference,
    date: proforma.created_at,
    items: [...groups.values()].map((item) => ({ ...item, qty: Math.round(item.qty * 1000) / 1000 })),
    subtotal: Number(proforma.subtotal),
    discount: Number(proforma.discount),
    tax: Number(proforma.tax),
    total: Number(proforma.total),
    payments: [],
    balance: Number(proforma.total),
    customer: customerInfo.name,
    customerInfo: Object.values(customerInfo).some(Boolean) ? customerInfo : null,
    rx: proforma.prescription_ref || null,
    notes: proforma.notes || null,
    status: 'proforma',
  };
}

/* The receipt after a sale (or a reprint). "Edit receipt" changes what is printed - customer
 * details, item names and directions, notes, footer - and saves it with the sale.
 * Amounts, quantities and payments are never changed here. */
function ReceiptModal({ data, onClose, onChange }: { data: ReceiptData; onClose: () => void; onChange: (r: ReceiptData) => void }) {
  const { settings } = useAuth();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ReceiptData>(data);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDraft(data); if (data.status === 'proforma') setEditing(false); }, [data]);
  const footer = data.footer ?? settings.receipt_footer ?? '';
  const saveEdits = async () => {
    const info = draft.customerInfo || {};
    const details = Object.fromEntries(Object.entries(info).filter(([, v]) => String(v || '').trim()));
    const itemDetails: Record<string, { label: string; directions: string }> = {};
    draft.items.forEach((it, i) => { const orig = data.items[i]; if (it.name === orig?.name && (it.directions || '') === (orig?.directions || '')) return; for (const id of it.ids || []) itemDetails[id] = { label: it.name, directions: it.directions || '' }; });
    const patch = { p_customer_details: Object.keys(details).length ? details : null, p_notes: draft.notes || null, p_receipt_footer: draft.footer ?? null, p_prescription_ref: draft.rx || null };
    setBusy(true);
    try {
      if (data.offlineId) {
        updateQueuedSale(data.offlineId, patch);
        attachReceipt(data.offlineId, { ...draft, customer: draft.customerInfo?.name || draft.customer || null });
      } else if (data.saleId) {
        const r = await localDb.rpc('update_sale_details', { p_sale_id: data.saleId, ...patch, ...(Object.keys(itemDetails).length ? { p_item_details: itemDetails } : {}) });
        if (r.error) { toast(r.error.message, 'error'); return; }
      }
      onChange({ ...draft, customer: draft.customerInfo?.name || draft.customer || null });
      setEditing(false);
      toast(data.saleId || data.offlineId ? 'Receipt updated and saved with the sale.' : 'Receipt updated.', 'success');
    } finally { setBusy(false); }
  };
  const setInfo = (k: keyof ReceiptCustomer, v: string) => setDraft({ ...draft, customerInfo: { ...(draft.customerInfo || {}), [k]: v } });
  if (editing) return (
    <Modal open onClose={() => setEditing(false)} title={`Edit receipt ${data.ref}`} subtitle="Amounts stay as sold" size="lg" footer={<><Button variant="secondary" onClick={() => { setDraft(data); setEditing(false); }}>Cancel</Button><Button loading={busy} onClick={() => void saveEdits()}>Save receipt</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Input label="Customer name" value={draft.customerInfo?.name || ''} onChange={(e) => setInfo('name', e.target.value)} className="col-span-2" />
          <PhoneInput label="Tel" value={draft.customerInfo?.phone || ''} onChange={(v) => setInfo('phone', v)} />
          <Input label="Email" type="email" value={draft.customerInfo?.email || ''} onChange={(e) => setInfo('email', e.target.value)} />
          <Input label="Address" value={draft.customerInfo?.address || ''} onChange={(e) => setInfo('address', e.target.value)} className="col-span-2" />
          <Input label="Prescription / prescriber" value={draft.rx || ''} onChange={(e) => setDraft({ ...draft, rx: e.target.value })} />
          <Input label="Note on receipt" value={draft.notes || ''} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
        </div>
        <div>
          <div className="text-sm font-medium text-slate-800 mb-1.5">Items</div>
          <div className="space-y-2">{draft.items.map((it, i) => (
            <div key={i} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 items-end rounded-lg border border-slate-200 p-2">
              <Input label="Name on receipt" value={it.name} onChange={(e) => setDraft({ ...draft, items: draft.items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <Input label="Directions (how to take)" value={it.directions || ''} placeholder="e.g. 1 tablet 3 times a day after meals" onChange={(e) => setDraft({ ...draft, items: draft.items.map((x, j) => (j === i ? { ...x, directions: e.target.value } : x)) })} />
              <div className="text-xs text-slate-500 text-right pb-2 tabular whitespace-nowrap">{formatNumber(it.qty)} {it.unit} · {formatMoney(it.line_total)}</div>
            </div>
          ))}</div>
        </div>
        <Input label="Receipt footer" value={draft.footer ?? footer} onChange={(e) => setDraft({ ...draft, footer: e.target.value })} />
      </div>
    </Modal>
  );
  return (
    <Modal open onClose={onClose} title={data.status === 'proforma' ? 'Proforma invoice' : data.status === 'voided' ? 'Receipt (VOIDED)' : data.offlineId ? 'Sale saved on this device' : 'Sale completed'} subtitle={data.status === 'proforma' ? 'Not a sale. Inventory is unchanged and not reserved.' : data.offlineId ? 'Main computer offline. This sale is sent when it is back.' : undefined} size="md" footer={data.status === 'proforma' ? <><Button variant="outline" onClick={() => { if (!printInvoice(data, settings, 'invoice')) toast('Allow pop-ups for this site to print.', 'error'); }} title="Print proforma invoice on headed A4 paper"><FileText size={15} /> A4 print</Button><Button onClick={onClose}>Close</Button></> : <><Button variant="ghost" className="mr-auto" onClick={() => setEditing(true)}><Pencil size={14} /> Edit receipt</Button><Button variant="outline" onClick={() => downloadReceiptPDF(data, settings)} title="Save the thermal receipt as PDF"><Download size={15} /> PDF</Button><Button variant="outline" onClick={() => printReceipt(data, settings)} title={settings?.receipt_width === 58 ? 'Print on 58 mm thermal paper (A1)' : 'Print on 80 mm thermal paper (A2)'}><Printer size={15} /> {settings?.receipt_width === 58 ? 'A1 thermal print' : 'A2 thermal print'}</Button><Button variant="outline" onClick={() => printInvoiceDirect(data, settings, 'receipt', 'compact')} title="Print on A4 paper using the item count configured in Business settings"><Printer size={15} /> A4 print</Button><Button onClick={onClose}>New sale</Button></>}>
      {data.change ? <div className="mb-3 rounded-xl bg-brand-50 px-4 py-3 flex justify-between"><span className="font-medium text-brand-900">Give change</span><span className="text-xl font-bold text-brand-800 tabular">{formatUGX(data.change)}</span></div> : null}
      <div className="border border-slate-200 rounded-lg p-4 bg-white" dangerouslySetInnerHTML={{ __html: receiptBody(data, settings) }} />
    </Modal>
  );
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function customerLines(d: ReceiptData): [string, string][] {
  const c = d.customerInfo || {};
  const out: [string, string][] = [['Customer', c.name || d.customer || 'Walk-in']];
  if (c.phone) out.push(['Tel', c.phone]);
  if (c.email) out.push(['Email', c.email]);
  if (c.address) out.push(['Address', c.address]);
  if (c.tin) out.push(['TIN', c.tin]);
  return out;
}
function receiptBody(d: ReceiptData, s: any): string {
  const row = (a: string, b: string, cls = '') => `<div class="r ${cls}"><span>${a}</span><span>${b}</span></div>`;
  const footer = d.footer ?? s?.receipt_footer;
  const notice = s?.receipt_notice === undefined ? DEFAULT_RECEIPT_NOTICE : s.receipt_notice || '';
  const fontSize = s?.receipt_font_size === 'small' ? 10 : s?.receipt_font_size === 'large' ? 14 : 12;
  const logo = typeof s?.logo_data_url === 'string' && /^data:image\/(?:png|jpeg);base64,/i.test(s.logo_data_url) ? `<div class="c"><img class="logo" src="${esc(s.logo_data_url)}" alt=""></div>` : '';
  const documentLabel = d.status === 'proforma' ? 'Proforma' : 'Receipt';
  return `<div class="rc" style="font-family:'Courier New',monospace;font-size:${fontSize}px;color:#111;line-height:1.35;max-width:100%">
  <style>.rc .c{text-align:center}.rc .logo{display:block;max-width:42mm;max-height:18mm;object-fit:contain;margin:0 auto 4px}.rc .r{display:flex;justify-content:space-between;gap:.45em}.rc .r span:last-child{text-align:right;word-break:break-word}.rc .b{font-weight:bold}.rc hr{border:0;border-top:1px dashed #888;margin:.5em 0}.rc .s{font-size:.83em;color:#444;overflow-wrap:anywhere}.rc .big{font-size:1.17em;font-weight:bold}</style>
  ${logo}<div class="c b" style="font-size:1.25em">${esc(s?.pharmacy_name || 'Pharmacy')}</div>
  ${s?.address ? `<div class="c s">${esc(s.address)}</div>` : ''}${s?.phone ? `<div class="c s">Tel: ${esc(s.phone)}</div>` : ''}${s?.email ? `<div class="c s">${esc(s.email)}</div>` : ''}${s?.tin ? `<div class="c s">TIN: ${esc(s.tin)}</div>` : ''}
  <hr>${row(documentLabel, esc(d.ref))}${row('Date', esc(formatDateTime(d.date)))}${d.servedBy ? row('Served by', esc(d.servedBy)) : ''}${d.rx ? row('Rx', esc(d.rx)) : ''}
  <hr>${customerLines(d).map(([a, b]) => row(a, esc(b))).join('')}
  ${d.status === 'voided' ? '<div class="c b" style="margin-top:4px">*** VOIDED ***</div>' : ''}${d.offlineId ? '<div class="c s" style="margin-top:4px">Recorded offline</div>' : ''}<hr>
  ${d.items.map((it) => `<div><div class="b">${esc(it.name)}</div>${row(`${formatNumber(it.qty)} ${esc(it.unit)} × ${formatMoney(it.unit_price)}`, formatMoney(it.line_total))}${it.directions ? `<div class="s">Directions: ${esc(it.directions)}</div>` : ''}${it.batches ? `<div class="s">Batch ${esc(it.batches)}</div>` : ''}</div>`).join('')}
  <hr>${row('Subtotal', formatMoney(d.subtotal))}${Number(d.discount) > 0 ? row('Discount', '-' + formatMoney(d.discount)) : ''}${Number(d.tax) > 0 ? row('VAT', formatMoney(d.tax)) : ''}
  ${row('TOTAL UGX', formatMoney(d.total), 'big')}<hr>
  ${d.payments.map((p) => row(esc(PAYMENT_LABELS[p.method] || p.method) + (p.reference ? ` (${esc(p.reference)})` : ''), formatMoney(p.amount))).join('')}
  ${d.tendered ? row('Cash given', formatMoney(d.tendered)) : ''}${d.change ? row('Change', formatMoney(d.change), 'b') : ''}${Number(d.balance) > 0 ? row(d.status === 'proforma' ? 'AMOUNT DUE' : 'ON CREDIT / BALANCE DUE', formatMoney(d.balance), 'b') : ''}
  ${d.status === 'proforma' ? '<hr><div class="c b">PROFORMA ONLY - NOT A CONFIRMED SALE. STOCK IS NOT RESERVED.</div>' : ''}
  ${d.notes ? `<hr><div class="s">${esc(d.notes)}</div>` : ''}
  ${footer ? `<hr><div class="c s">${esc(footer)}</div>` : ''}${notice ? `<div class="c s" style="margin-top:6px">${esc(notice)}</div>` : ''}</div>`;
}
function printReceipt(d: ReceiptData, s: any) {
  printHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Receipt ${esc(d.ref)}</title><style>${centeredReceiptPageCss(s?.receipt_width === 58 ? 58 : 80, Number(s?.receipt_margin_mm ?? 3))}</style></head><body>${receiptBody(d, s)}</body></html>`);
}
function downloadReceiptPDF(d: ReceiptData, s: any) {
  const W = s?.receipt_width === 58 ? 58 : 80;
  const requestedMargin = Number(s?.receipt_margin_mm ?? 3);
  const margin = Number.isFinite(requestedMargin) ? Math.min(8, Math.max(0, requestedMargin)) : 3;
  const contentW = W - margin * 2;
  const fontSize = s?.receipt_font_size === 'small' ? 6.2 : s?.receipt_font_size === 'large' ? 8.2 : 7.2;
  const probe = new jsPDF({ unit: 'mm', format: [W, 200] });
  probe.setFontSize(fontSize);
  const custRows = customerLines(d);
  const wraps = (text: string, width = contentW) => Math.max(1, probe.splitTextToSize(text || ' ', Math.max(14, width)).length);
  const rowLines = (left: string, right: string) => Math.max(wraps(left, contentW - 22), wraps(right, contentW - 25));
  const headerLines = [s?.pharmacy_name || 'Pharmacy', s?.address, s?.phone && `Tel: ${s.phone}`, s?.email, s?.tin && `TIN: ${s.tin}`].filter(Boolean).reduce((n, text) => n + wraps(String(text)), 0);
  const itemLines = d.items.reduce((n, item) => n + wraps(item.name) + rowLines(`${formatNumber(item.qty)} ${item.unit} x ${formatMoney(item.unit_price)}`, formatMoney(item.line_total)) + (item.directions ? wraps(`Directions: ${item.directions}`) : 0) + (item.batches ? wraps(`Batch ${item.batches}`) : 0), 0);
  const paymentLines = d.payments.reduce((n, payment) => n + rowLines(PAYMENT_LABELS[payment.method] || payment.method, formatMoney(payment.amount)), 0);
  const customerLinesCount = custRows.reduce((n, [label, value]) => n + rowLines(label, value), 0);
  const footer = d.footer ?? s?.receipt_footer;
  const notice = s?.receipt_notice === undefined ? DEFAULT_RECEIPT_NOTICE : s.receipt_notice || '';
  const lines = 12 + headerLines + customerLinesCount + itemLines + paymentLines + (d.servedBy ? rowLines('Served by', d.servedBy) : 0) + (d.rx ? rowLines('Rx', d.rx) : 0) + (d.notes ? wraps(d.notes) : 0) + (footer ? wraps(footer) : 0) + (notice ? wraps(notice) : 0);
  const hasLogo = typeof s?.logo_data_url === 'string' && /^data:image\/(?:png|jpeg);base64,/i.test(s.logo_data_url);
  const doc = new jsPDF({ unit: 'mm', format: [W, Math.max(120, margin * 2 + 12 + (hasLogo ? 14 : 0) + lines * 4.2 + 8)] });
  let y = Math.max(3, margin);
  const center = (t: string, size = fontSize, bold = false) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); const parts = doc.splitTextToSize(t, contentW) as string[]; doc.text(parts, W / 2, y, { align: 'center' }); y += Math.max(1, parts.length) * size * 0.5; };
  const row = (a: string, b: string, bold = false) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(bold ? fontSize + 1.3 : fontSize); const labels = doc.splitTextToSize(a, Math.max(15, contentW - 22)) as string[]; const values = doc.splitTextToSize(b, Math.max(18, contentW - 25)) as string[]; doc.text(labels, margin, y); values.forEach((t, i) => { doc.text(t, W - margin, y + i * 3.2, { align: 'right' }); }); y += (bold ? 4.6 : 3.8) + (Math.max(labels.length, values.length) - 1) * 3.2; };
  const rule = () => { doc.setLineDashPattern([0.6, 0.6], 0); doc.line(margin, y - 1.5, W - margin, y - 1.5); y += 2; };
  const small = (t: string) => { doc.setFontSize(Math.max(5, fontSize - 1.4)); doc.setFont('helvetica', 'normal'); const parts = doc.splitTextToSize(t, contentW) as string[]; doc.text(parts, margin, y); y += Math.max(1, parts.length) * 3.2; };
  if (hasLogo) {
    const format = s.logo_data_url.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG';
    doc.addImage(s.logo_data_url, format, (W - 18) / 2, y, 18, 12);
    y += 14;
  }
  center(s?.pharmacy_name || 'Pharmacy', fontSize + 4, true); y += 1;
  if (s?.address) center(s.address); if (s?.phone) center(`Tel: ${s.phone}`); if (s?.email) center(s.email); if (s?.tin) center(`TIN: ${s.tin}`);
  y += 2; rule();
  row('Receipt', d.ref); row('Date', formatDateTime(d.date)); if (d.servedBy) row('Served by', d.servedBy); if (d.rx) row('Rx', d.rx.slice(0, 60));
  rule();
  for (const [a, b] of custRows) row(a, b);
  if (d.status === 'voided') center('*** VOIDED ***', 9, true);
  if (d.offlineId) center('Recorded offline', 6);
  rule();
  for (const it of d.items) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(fontSize + 0.2); const nameLines = doc.splitTextToSize(it.name, contentW) as string[]; doc.text(nameLines, margin, y); y += nameLines.length * 3.6;
    row(`${formatNumber(it.qty)} ${it.unit} x ${formatMoney(it.unit_price)}`, formatMoney(it.line_total));
    if (it.directions) small(`Directions: ${it.directions}`);
    if (it.batches) small(`Batch ${it.batches}`);
  }
  rule(); row('Subtotal', formatMoney(d.subtotal)); if (Number(d.discount) > 0) row('Discount', `-${formatMoney(d.discount)}`); if (Number(d.tax) > 0) row('VAT', formatMoney(d.tax));
  row('TOTAL UGX', formatMoney(d.total), true); rule();
  for (const p of d.payments) row(PAYMENT_LABELS[p.method] || p.method, formatMoney(p.amount));
  if (d.tendered) row('Cash given', formatMoney(d.tendered)); if (d.change) row('Change', formatMoney(d.change), true); if (Number(d.balance) > 0) row('On credit / balance due', formatMoney(d.balance), true);
  if (d.notes) { rule(); small(d.notes); }
  if (footer) { rule(); doc.setFontSize(Math.max(5, fontSize - 0.7)); doc.setFont('helvetica', 'normal'); (doc.splitTextToSize(footer, contentW) as string[]).forEach((t) => { doc.text(t, W / 2, y, { align: 'center' }); y += 3; }); }
  if (notice) { y += 2; small(notice); }
  doc.save(`receipt-${d.ref}.pdf`);
}
