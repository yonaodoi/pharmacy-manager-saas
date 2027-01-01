/* eslint-disable react-refresh/only-export-components */
 
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { localDb, purchaseImportDrafts, formatUGX, formatNumber, formatDate, formatMoney, localDateKey, todayKey, PAYMENT_LABELS, type PurchaseImportDraftRecord } from '@/lib/local-db';
import { Product, Category, Supplier, Purchase, tracksBatch, tracksExpiry, tracksManufactureDate } from '@/lib/types';
import { Button, Card, Input, Select, Modal, Badge, PageHeader, EmptyState, ExportMenu, Loading, DateRangeBar, defaultRange, inRange, StatPill, SearchInput, toast, confirmDialog, CollapsibleSection } from '@/components/ui';
import { ArchiveRecordAction } from '@/components/ArchiveRecords';
import { activeRecords } from '@/lib/recordArchive';
import { ExportColumn } from '@/lib/exports';
import type { BulkPurchaseItemRow, BulkPurchaseNewProductRow } from '@/lib/bulkImport';
import { configuredPurchaseImportUnitChoices, defaultPurchaseImportUnit, purchaseImportUnitChoices, resolvePurchaseImportUnit, type PurchaseImportUnitChoice, type PurchaseImportUnitKind } from '@/lib/purchaseImportUnits';
import { appendPurchaseImportLines } from '@/lib/purchaseImportLines';
import { matchPurchaseImportRows } from '@/lib/purchaseImportMatching';
import { detectPurchaseSupplier, type PurchaseSupplierDetection } from '@/lib/purchaseSupplierDetection';
import { displayLabel } from '@/lib/displayPreferences';
import { downloadWorkbookWithDropdowns } from '@/lib/workbookDropdowns';
import { Plus, Eye, Trash2, AlertTriangle, Pencil, ChevronUp, ChevronDown, Upload, FileSpreadsheet, Save, RotateCcw } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { takeAuditTarget } from '@/lib/auditTarget';
import { productDisplayName, productNameWithBrand } from '@/lib/productDisplay';
import { PRODUCT_UNIT_OPTIONS } from '@/lib/productOptions';
import { SupplierModal } from '@/components/Suppliers';
import { ProductModal } from '@/components/Products';

async function downloadPurchaseImportTemplate() {
  try {
    const [xlsx, { buildPurchaseImportWorkbook }] = await Promise.all([
      import('xlsx'),
      import('@/lib/purchaseImportTemplate'),
    ]);
    const categoryResult = await localDb.from('categories').select('name').order('name');
    if (categoryResult.error) throw new Error(categoryResult.error.message);
    const { workbook, lists, rules } = buildPurchaseImportWorkbook(
      xlsx, (categoryResult.data || []).map((category: { name?: string | null }) => String(category.name || '')),
    );
    downloadWorkbookWithDropdowns(xlsx, workbook, 'pharmacy-purchase-items-template.xlsx', lists, rules);
  } catch (error) {
    toast(`Could not create the purchase import template: ${error instanceof Error ? error.message : String(error)}`, 'error');
  }
}

function fileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('The original invoice file could not be saved.'));
    reader.onerror = () => reject(new Error('The original invoice file could not be read for saving.'));
    reader.readAsDataURL(file);
  });
}

async function fileFromDataUrl(draft: PurchaseImportDraftRecord): Promise<File> {
  if (!draft.source_data_url) throw new Error('The saved original invoice file is missing from this import draft.');
  const response = await fetch(draft.source_data_url);
  if (!response.ok) throw new Error('The saved original invoice file could not be restored.');
  const blob = await response.blob();
  return new File([blob], draft.source_name, { type: draft.source_type, lastModified: draft.source_last_modified });
}

/** Administrators with the purchases right, or staff allowed "Receive & edit purchases". */
export function useCanEditPurchases() {
  const { profile, adminCan, hasPermission } = useAuth();
  return profile?.role === 'admin' ? adminCan('admin_purchases') : hasPermission('can_edit_purchases');
}

export function Purchases() {
  const canEdit = useCanEditPurchases();
  const [edit, setEdit] = useState<Purchase | null>(null);
  const [rows, setRows] = useState<Purchase[] | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [range, setRange] = useState(defaultRange(30));
  const [all, setAll] = useState(false);
  const [supplierFilter, setSupplierFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [startImport, setStartImport] = useState(false);
  const [view, setView] = useState<Purchase | null>(null);

  const load = useCallback(async () => {
    const [p, s, pr] = await Promise.all([
      localDb.from('purchases').select('*, supplier:suppliers(name), purchase_items(id)').order('created_at', { ascending: false }),
      localDb.from('suppliers').select('*').order('name'),
      localDb.from('products').select('*').neq('status', 'discontinued').order('name'),
    ]);
    setRows(activeRecords((p.data || []) as Purchase[])); setSuppliers(activeRecords((s.data || []) as Supplier[])); setProducts(activeRecords((pr.data || []) as Product[]));
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!rows) return;
    const target = takeAuditTarget('purchases');
    if (!target) return;
    void (async () => {
      let purchaseId = target.entity_id || '';
      if (target.entity === 'purchase_items' && purchaseId) {
        const { data, error } = await localDb.from('purchase_items').select('purchase_id').eq('id', purchaseId).maybeSingle();
        if (error) { toast(error.message, 'error'); return; }
        purchaseId = data?.purchase_id || '';
      }
      const purchase = rows.find((p) => p.id === purchaseId);
      if (!purchase) { toast('The purchase from this audit entry is no longer available.', 'error'); return; }
      setAll(true);
      setSupplierFilter('');
      if (canEdit) setEdit(purchase);
      else setView(purchase);
    })();
  }, [rows, canEdit]);

  const filtered = useMemo(() => (rows || []).filter((p) => inRange(localDateKey(p.created_at), range, all) && (!supplierFilter || p.supplier_id === supplierFilter)), [rows, range, all, supplierFilter]);
  const total = filtered.reduce((s, p) => s + Number(p.total), 0);
  const owed = filtered.reduce((s, p) => s + Number(p.balance), 0);
  const cols: ExportColumn[] = [
    { key: 'created_at', label: 'Date', type: 'date' }, { key: 'reference', label: 'Reference' }, { key: 'invoice_no', label: 'Supplier invoice' },
    { key: 'supplier', label: 'Supplier', value: (r) => r.supplier?.name || '' }, { key: 'total', label: 'Total', type: 'money', total: true },
    { key: 'paid', label: 'Paid', type: 'money', total: true }, { key: 'balance', label: 'Balance', type: 'money', total: true }, { key: 'payment_status', label: 'Status' },
  ];

  if (rows === null) return <Loading />;
  return (
    <div>
      <PageHeader title="Purchases" subtitle="Stock received from suppliers" action={<>
        <ExportMenu baseName="purchases" columns={cols} rows={filtered} options={{ title: 'Purchases Register', subtitle: all ? 'All dates' : `${formatDate(range.from)} - ${formatDate(range.to)}`, summary: [{ label: 'Purchases', value: String(filtered.length) }, { label: 'Total', value: formatUGX(total) }, { label: 'Unpaid', value: formatUGX(owed) }] }} />
        <Button size="sm" variant="outline" disabled={!canEdit} title={!canEdit ? 'Your account needs Receive & edit purchases permission to import items' : 'Open purchase import'} onClick={() => { setStartImport(true); setCreateOpen(true); }}><Upload size={14} /> Import items</Button>
        {canEdit && <Button onClick={() => setCreateOpen(true)} disabled={!suppliers.length} title={suppliers.length ? undefined : 'Add a supplier first'}><Plus size={16} /> Receive stock</Button>}
      </>} />
      {!suppliers.length && canEdit && <Card className="p-4 mb-4 text-sm text-amber-900 bg-amber-50 border-amber-200">Add at least one supplier (Suppliers page) before receiving stock.</Card>}
      <CollapsibleSection id="purchases-filters" title="Date & supplier filters" className="mb-4"><div className="p-3"><DateRangeBar value={range} onChange={setRange} allowAll all={all} onAll={setAll}><Select label="Supplier" value={supplierFilter} onChange={(e) => setSupplierFilter(e.target.value)} className="w-56"><option value="">All suppliers</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></DateRangeBar></div></CollapsibleSection>
      <div className="grid grid-cols-3 gap-3 mb-4"><StatPill label="Deliveries" value={formatNumber(filtered.length)} /><StatPill label="Total value" value={formatUGX(total)} /><StatPill label="Still unpaid" value={formatUGX(owed)} tone={owed ? 'amber' : 'gray'} /></div>
      <Card className="overflow-hidden">
        {filtered.length === 0 ? <EmptyState message={rows.length ? 'No purchases in this period.' : 'No purchases yet. Click “Receive stock” when a delivery arrives.'} /> : (
          <div className="overflow-x-auto"><table className="pm-table">
            <thead><tr><th>Date</th><th>Reference</th><th>Supplier</th><th>Invoice</th><th className="num">Lines</th><th className="num">Total</th><th className="num">Balance</th><th>Status</th><th></th></tr></thead>
            <tbody>{filtered.map((p) => (
              <tr key={p.id}>
                <td className="whitespace-nowrap">{formatDate(p.created_at)}</td><td className="font-medium">{p.reference}{Number((p as any).edit_count) > 0 && <span className="ml-1.5 text-[0.7rem] text-slate-500" title="This purchase was corrected after it was entered">edited</span>}</td><td>{p.supplier?.name || '-'}</td><td className="text-slate-600">{p.invoice_no || '-'}</td>
                <td className="num">{(p as any).purchase_items?.length || 0}</td><td className="num font-medium">{formatMoney(p.total)}</td>
                <td className={`num ${Number(p.balance) > 0 ? 'text-amber-700 font-medium' : 'text-slate-500'}`}>{formatMoney(p.balance)}</td>
                <td><Badge color={p.payment_status === 'paid' ? 'green' : p.payment_status === 'partial' ? 'amber' : 'red'}>{p.payment_status}</Badge></td>
                <td className="text-right whitespace-nowrap"><Button size="sm" variant="ghost" onClick={() => setView(p)}><Eye size={14} /> View</Button>{canEdit && <Button size="sm" variant="ghost" onClick={() => setEdit(p)}><Pencil size={13} /> Edit</Button>}<ArchiveRecordAction table="purchases" recordId={p.id} module="purchases" recordName={p.reference || 'purchase'} onArchived={() => void load()} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {createOpen && <PurchaseForm suppliers={suppliers} products={products} startImport={startImport} onImportStarted={() => setStartImport(false)} onClose={() => { setCreateOpen(false); setStartImport(false); }} onSaved={() => { setCreateOpen(false); void load(); }} />}
      {view && <ViewPurchase purchase={view} onClose={() => setView(null)} onEdit={canEdit ? () => { setEdit(view); setView(null); } : undefined} />}
      {edit && <EditPurchase purchase={edit} suppliers={suppliers} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void load(); }} />}
    </div>
  );
}

type UnitKind = 'purchase' | 'sell' | 'base' | 'saved';
type ImportReceiptPaymentMode = 'unpaid' | 'fully_paid' | 'partial';
type ImportReceiptRequest = { rowIndexes: number[] };
type PurchaseImportDraft = BulkPurchaseItemRow;
type Line = { id: number; product: Product | null; new_product?: BulkPurchaseNewProductRow; new_product_key?: string; unit: UnitKind; saved?: { name: string; factor: number }; batch_no: string; manufacture_date: string; expiry_date: string; original_expiry?: string; quantity: string; unit_cost: string; sell_price: string; collapsed?: boolean };
const importUnitKind = (value?: string): PurchaseImportUnitKind | undefined => {
  const kind = String(value || '').trim().toLowerCase();
  return kind === 'purchase' ? 'purchase' : kind === 'sell' || kind === 'selling' ? 'sell' : kind === 'base' || kind === 'stock' ? 'base' : undefined;
};
const purchaseImportRowMatchesFilter = (row: PurchaseImportDraft | undefined, product: Product | undefined, search: string, status: string) => {
  if (!row) return false;
  const searchable = [
    product?.name, product?.product_code, row.name, row.product_code, row.batch_no,
    row.expiry_date, row.manufacture_date, row.unit, row.quantity, row.unit_cost, status,
  ].filter((value) => value !== null && value !== undefined).join(' ').toLowerCase();
  return searchable.includes(search);
};
const emptyLine = (id: number): Line => ({ id, product: null, unit: 'purchase', batch_no: '', manufacture_date: '', expiry_date: '', quantity: '', unit_cost: '', sell_price: '' });
const PACK_UNITS = ['box', 'carton', 'strip', 'blister', 'pack', 'packet', 'bottle', 'tin', 'jar', 'tube', 'sachet', 'ampoule', 'vial', 'bag', 'roll', 'dozen', 'set', 'kit', 'piece', 'pair', 'tablet', 'capsule', 'unit'];
const factorOf = (p: Product | null, u: UnitKind, l?: Line) => u === 'saved' && l?.saved ? l.saved.factor : !p ? 1 : u === 'purchase' ? Number(p.purchase_to_base) || 1 : u === 'sell' ? Number(p.sell_to_base) || 1 : 1;
const unitName = (p: Product | null, u: UnitKind, l?: Line) => u === 'saved' && l?.saved ? l.saved.name : !p ? '' : u === 'purchase' ? p.purchase_unit : u === 'sell' ? p.sell_unit : p.base_unit;
/* No negative numbers: typing "-" is ignored. */
const nonNeg = (v: string) => (v.trim().startsWith('-') ? '' : v);

function ProductPicker({ products, value, onPick, autoFocus }: { products: Product[]; value: Product | null; onPick: (p: Product) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(!!autoFocus && !value); const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  const list = useMemo(() => { const s = q.trim().toLowerCase(); return (s ? products.filter((p) => [p.name, p.generic_name, p.brand_name, p.barcode, p.product_code].some((v) => v?.toLowerCase().includes(s))) : products).slice(0, 30); }, [q, products]);
  if (value && !open) return <button type="button" onClick={() => { setOpen(true); setQ(''); }} className="w-full text-left px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm hover:border-brand-400"><span className="font-medium">{productDisplayName(value)}</span></button>;
  return (
    <div className="relative" ref={ref}>
      <SearchInput autoFocus={open} value={q} onChange={(v) => { setQ(v); setOpen(true); }} placeholder="Search or scan product…" onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) { e.preventDefault(); onPick(list[0]); setOpen(false); } if (e.key === 'Escape') setOpen(false); }} />
      {open && (
        <div className="absolute z-30 mt-1 w-full max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-pop">
          {list.length === 0 ? <div className="p-3 text-sm text-slate-500">No match. Add the product in Products first.</div> : list.map((p) => (
            <button key={p.id} type="button" onClick={() => { onPick(p); setOpen(false); }} className="w-full text-left px-3 py-2 text-sm hover:bg-brand-50 border-b border-slate-50"><div className="font-medium">{productDisplayName(p)}</div><div className="text-xs text-slate-500">{p.generic_name || ''} · buy per {p.purchase_unit} of {p.purchase_to_base} {p.base_unit}</div></button>
          ))}
        </div>
      )}
    </div>
  );
}

export function EditPurchase({ purchase, suppliers, onClose, onSaved }: { purchase: Purchase; suppliers: Supplier[]; onClose: () => void; onSaved: () => void }) {
  const [data, setData] = useState<{ products: Product[]; lines: Line[]; onPaid: number; later: number } | null>(null);
  useEffect(() => {
    void (async () => {
      const [it, pr, sp] = await Promise.all([
        localDb.from('purchase_items').select('*').eq('purchase_id', purchase.id),
        localDb.from('products').select('*').order('name'),
        localDb.from('supplier_payments').select('*').eq('supplier_id', purchase.supplier_id),
      ]);
      const products = (pr.data || []) as Product[];
      const byId = new Map(products.map((p) => [p.id, p]));
      let onPaid = 0; let later = 0;
      for (const p of (sp.data || []) as any[]) {
        const share = (p.allocations || []).filter((a: any) => a.purchase_id === purchase.id).reduce((t: number, a: any) => t + Number(a.amount || 0), 0);
        if (p.kind === 'on_purchase') onPaid += share; else later += share;
      }
      if (!onPaid && !later) onPaid = Number(purchase.paid || 0);
      const lines: Line[] = ((it.data || []) as any[]).map((i, n) => {
        const product = byId.get(i.product_id) || null;
        const factor = Number(i.purchase_to_base) || 1;
        const kind = (['purchase', 'sell', 'base'] as const).find((u) => product && factorOf(product, u) === factor && unitName(product, u) === i.unit);
        return { id: n + 1, product, unit: kind || 'saved', saved: { name: i.unit, factor }, batch_no: i.batch_no || '', manufacture_date: i.manufacture_date || '', expiry_date: i.expiry_date || '', original_expiry: i.expiry_date || '', quantity: String(i.quantity_purchase ?? ''), unit_cost: i.unit_cost != null ? String(i.unit_cost) : '', sell_price: i.sell_price ? String(i.sell_price) : '', collapsed: true };
      });
      setData({ products, lines, onPaid, later });
    })();
  }, [purchase]);
  if (!data) return <Modal open onClose={onClose} title={`Edit purchase ${purchase.reference}`}><Loading /></Modal>;
  return <PurchaseForm suppliers={suppliers} products={data.products} onClose={onClose} onSaved={onSaved} edit={{ purchase, lines: data.lines, onPaid: data.onPaid, later: data.later }} />;
}

function PurchaseForm({ suppliers, products, onClose, onSaved, edit, startImport, onImportStarted }: { suppliers: Supplier[]; products: Product[]; onClose: () => void; onSaved: () => void; edit?: { purchase: Purchase; lines: Line[]; onPaid: number; later: number }; startImport?: boolean; onImportStarted?: () => void }) {
  const { hasPermission, isOwner, adminCan, profile } = useAuth();
  const canPrice = hasPermission('can_change_prices');
  const canCreateProducts = hasPermission('can_manage_products');
  const canCreateSuppliers = hasPermission('can_edit_suppliers');
  const canConfigureProductSettings = profile?.role === 'admin' && adminCan('admin_settings');
  const [supplierId, setSupplierId] = useState(edit?.purchase.supplier_id || '');
  const [supplierConfirmed, setSupplierConfirmed] = useState(!!edit?.purchase.supplier_id);
  const [invoice, setInvoice] = useState(edit?.purchase.invoice_no || '');
  const [paid, setPaid] = useState(edit ? String(edit.onPaid || '') : '');
  const [method, setMethod] = useState(edit?.purchase.payment_method || 'cash');
  const [editPaymentMode, setEditPaymentMode] = useState<ImportReceiptPaymentMode>(() => {
    if (!edit) return 'unpaid';
    const paidTotal = Number(edit.purchase.paid || 0);
    return paidTotal <= 0 ? 'unpaid' : paidTotal >= Number(edit.purchase.total || 0) - 0.5 ? 'fully_paid' : 'partial';
  });
  const [notes, setNotes] = useState(edit?.purchase.notes || '');
  const [lines, setLines] = useState<Line[]>(edit?.lines.length ? edit.lines : [emptyLine(1)]);
  // Products as changed here (pack units updated during this delivery).
  const [prodList, setProdList] = useState<Product[]>(products);
  const [supplierList, setSupplierList] = useState<Supplier[]>(suppliers);
  useEffect(() => { setProdList(products); }, [products]);
  useEffect(() => { setSupplierList(suppliers); }, [suppliers]);
  const [busy, setBusy] = useState(false);
  const seq = useRef((edit?.lines.length || 1) + 1);
  const importFileRef = useRef<HTMLInputElement>(null);
  const importJobId = useRef(0);
  const importController = useRef<AbortController | null>(null);
  const importRequested = useRef(false);
  useEffect(() => () => {
    importJobId.current++;
    importController.current?.abort();
  }, []);
  const [importOpen, setImportOpen] = useState(!!startImport);
  const [importSetupExpanded, setImportSetupExpanded] = useState(true);
  const [savedImportExpanded, setSavedImportExpanded] = useState(true);
  const [importPreview, setImportPreview] = useState<Line[]>([]);
  const [importDrafts, setImportDrafts] = useState<PurchaseImportDraft[]>([]);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importSourceText, setImportSourceText] = useState('');
  const [importSourceDataUrl, setImportSourceDataUrl] = useState('');
  const [supplierDetection, setSupplierDetection] = useState<PurchaseSupplierDetection | null>(null);
  const [supplierCreateOpen, setSupplierCreateOpen] = useState(false);
  const [importTab, setImportTab] = useState<'matched' | 'new' | 'unmatched'>('matched');
  const [importRowSearch, setImportRowSearch] = useState('');
  const [matchedRows, setMatchedRows] = useState<number[]>([]);
  const [readyImportRows, setReadyImportRows] = useState<number[]>([]);
  const [matchedProducts, setMatchedProducts] = useState<Record<number, Product>>({});
  const [newProductRows, setNewProductRows] = useState<number[]>([]);
  const [manualCorrectionRowIndex, setManualCorrectionRowIndex] = useState<number | null>(null);
  const [addProductRowIndex, setAddProductRowIndex] = useState<number | null>(null);
  const [productCategories, setProductCategories] = useState<Category[]>([]);
  const [loadingProductCategories, setLoadingProductCategories] = useState(false);
  const [dismissedCorrectionRowIndex, setDismissedCorrectionRowIndex] = useState<number | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [unmatchedRows, setUnmatchedRows] = useState<number[]>([]);
  const [unmatchedLimit, setUnmatchedLimit] = useState(200);
  const [importMessage, setImportMessage] = useState('');
  const showImportError = (message: string) => { setImportMessage(message); toast(message, 'error'); };
  const [importProgress, setImportProgress] = useState('');
  const [savedImportDrafts, setSavedImportDrafts] = useState<PurchaseImportDraftRecord[]>([]);
  const [activeImportDraftId, setActiveImportDraftId] = useState<string | null>(null);
  const [purchaseImportDraftIds, setPurchaseImportDraftIds] = useState<string[]>([]);
  const [importedToPurchase, setImportedToPurchase] = useState(false);
  const [receivedImportRows, setReceivedImportRows] = useState<Record<number, string>>({});
  const [importReceiptPaymentMode, setImportReceiptPaymentMode] = useState<ImportReceiptPaymentMode>('unpaid');
  const [importReceiptPartialPaid, setImportReceiptPartialPaid] = useState('');
  const [importReceiptPaymentMethod, setImportReceiptPaymentMethod] = useState('cash');
  const [importReceiptRequest, setImportReceiptRequest] = useState<ImportReceiptRequest | null>(null);
  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false);
  const [draftBusy, setDraftBusy] = useState(false);
  const firstImportError = importErrors.find((error) => /^Row \d+/.test(error));
  const firstErrorRowIndex = firstImportError ? Number(firstImportError.match(/^Row (\d+)/)?.[1]) - 2 : null;
  const correctionRowIndex = manualCorrectionRowIndex ?? (firstErrorRowIndex !== dismissedCorrectionRowIndex ? firstErrorRowIndex : null);
  const correctionMatch = correctionRowIndex === null ? null : matchPurchaseImportRows(importDrafts, prodList)[correctionRowIndex];
  const correctionProduct = correctionMatch?.status === 'matched' ? correctionMatch.product : null;
  const correctionDraft = correctionRowIndex === null ? null : importDrafts[correctionRowIndex] || null;
  const correctionUnitChoices = correctionProduct ? configuredPurchaseImportUnitChoices(correctionProduct) : [];
  const correctionSellingUnit = correctionProduct?.sell_unit || correctionDraft?.new_product?.sell_unit || '';
  const correctionSelectedUnit = correctionProduct && correctionDraft
    ? resolvePurchaseImportUnit(correctionProduct, String(correctionDraft.unit || ''), importUnitKind(correctionDraft.unit_kind))
    : null;
  const importSearchTerm = importRowSearch.trim().toLowerCase();
  const purchaseRowsContainMinimumStock = importDrafts.some((row) => row.min_stock !== undefined && row.min_stock !== null && String(row.min_stock).trim() !== '');
  const readyImportRowSet = useMemo(() => new Set(readyImportRows), [readyImportRows]);
  const filteredMatchedRows = useMemo(
    () => matchedRows.filter((rowIndex) => purchaseImportRowMatchesFilter(
      importDrafts[rowIndex],
      matchedProducts[rowIndex],
      importSearchTerm,
      receivedImportRows[rowIndex] ? 'received' : readyImportRowSet.has(rowIndex) ? 'ready' : 'needs correction unresolved',
    )),
    [matchedRows, matchedProducts, importDrafts, importSearchTerm, receivedImportRows, readyImportRowSet],
  );
  const filteredUnmatchedRows = useMemo(
    () => unmatchedRows.filter((rowIndex) => purchaseImportRowMatchesFilter(
      importDrafts[rowIndex],
      undefined,
      importSearchTerm,
      'unmatched needs correction unresolved',
    )),
    [unmatchedRows, importDrafts, importSearchTerm],
  );
  const filteredNewProductRows = useMemo(
    () => newProductRows.filter((rowIndex) => purchaseImportRowMatchesFilter(
      importDrafts[rowIndex],
      undefined,
      importSearchTerm,
      'new product will be created on receipt',
    )),
    [newProductRows, importDrafts, importSearchTerm],
  );
  const pendingImportRows = importDrafts.map((_, index) => index).filter((index) => !receivedImportRows[index]);
  const readyToReceiveRows = readyImportRows.filter((index) => !receivedImportRows[index]);
  const importReceiptTotal = importReceiptRequest
    ? Math.round(importReceiptRequest.rowIndexes.reduce((total, index) => total + Number(importDrafts[index]?.quantity || 0) * Number(importDrafts[index]?.unit_cost || 0), 0) * 100) / 100
    : 0;
  const importReceiptPaidAmount = importReceiptPaymentMode === 'fully_paid'
    ? importReceiptTotal
    : importReceiptPaymentMode === 'partial'
      ? Number(importReceiptPartialPaid)
      : 0;
  const importReceiptPaymentError = importReceiptPaymentMode === 'partial' && (!Number.isFinite(importReceiptPaidAmount) || importReceiptPaidAmount <= 0)
    ? 'Enter a partial payment greater than zero, or choose unpaid or fully paid.'
    : importReceiptPaidAmount < 0 || importReceiptPaidAmount > importReceiptTotal + 0.5
      ? `Payment cannot be more than this receipt total of ${formatUGX(importReceiptTotal)}.`
      : '';
  const unresolvedImportRows = pendingImportRows.filter((index) => !readyImportRows.includes(index));
  const allImportRowsReceived = importDrafts.length > 0 && pendingImportRows.length === 0;
  const hasPreviouslyReceivedImportRows = Object.keys(receivedImportRows).length > 0 && !allImportRowsReceived;
  const importMessageIsError = /^(Could not|Error:|Cannot |This row is not ready|This import|Choose and confirm|There are no|This imported row)/i.test(importMessage);
  useEffect(() => {
    if (!startImport) { importRequested.current = false; return; }
    if (importRequested.current) return;
    importRequested.current = true;
    setImportSetupExpanded(true);
    setImportOpen(true);
    onImportStarted?.();
  }, [startImport, onImportStarted]);
  const refreshSavedImportDrafts = useCallback(async () => {
    try { setSavedImportDrafts(await purchaseImportDrafts.list()); }
    catch (error) { setImportMessage(`Could not load saved import progress: ${error instanceof Error ? error.message : String(error)}`); }
  }, []);
  useEffect(() => { if (importOpen) void refreshSavedImportDrafts(); }, [importOpen, refreshSavedImportDrafts]);
  const later = edit?.later || 0;
  const upd = (id: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const pick = (l: Line, p: Product) => upd(l.id, { product: p, unit: 'purchase', batch_no: '', manufacture_date: '', expiry_date: '', original_expiry: undefined, unit_cost: p.purchase_price ? String(Math.round(Number(p.purchase_price) * (Number(p.purchase_to_base) || 1))) : '', sell_price: p.sell_price ? String(p.sell_price) : '' });
  const lineTotal = (l: Line) => (Number(l.quantity) || 0) * (Number(l.unit_cost) || 0);
  const total = lines.reduce((s, l) => s + lineTotal(l), 0);
  const paidToRecord = edit
    ? editPaymentMode === 'unpaid' ? 0 : editPaymentMode === 'fully_paid' ? Math.max(0, total - later) : Number(paid) || 0
    : Number(paid) || 0;
  const paidForDelivery = paidToRecord + later;
  const used = lines.filter((l) => l.product);
  const problems = (l: Line) => {
    if (!l.product && !l.new_product) return null;
    const batchRequired = l.product ? tracksBatch(l.product) : !!l.new_product?.track_batch;
    const manufactureRequired = l.product ? tracksManufactureDate(l.product) : !!l.new_product?.track_manufacture_date;
    const expiryRequired = l.product ? tracksExpiry(l.product) : !!l.new_product?.track_expiry;
    if (batchRequired && !l.batch_no.trim()) return 'Batch number needed';
    if (manufactureRequired && !l.manufacture_date) return 'Manufacturing date needed';
    if (expiryRequired && !l.expiry_date) return 'Expiry date needed';
    if (manufactureRequired && expiryRequired && l.expiry_date && l.manufacture_date && l.expiry_date <= l.manufacture_date) return 'Expiry must be after manufacture';
    if (expiryRequired && l.expiry_date && l.expiry_date < todayKey() && l.expiry_date !== l.original_expiry) return 'Already expired';
    if (!(Number(l.quantity) > 0)) return 'Enter quantity';
    if (Number(l.unit_cost) < 0 || l.unit_cost === '') return 'Enter cost';
    return null;
  };
  const validateImportRecords = (records: PurchaseImportDraft[], availableProducts = prodList) => {
    setImportErrors([]);
    setImportPreview([]);
    setReadyImportRows([]);
    setUnmatchedRows([]);
    const errors: string[] = [];
    const imported: Line[] = [];
    const importedRows: Array<{ rowIndex: number; line: Line }> = [];
    const unmatched: number[] = [];
    const matched: number[] = [];
    const plannedNewProducts: number[] = [];
    const matchedProductByRow: Record<number, Product> = {};
    const rowMatches = matchPurchaseImportRows(records, availableProducts);
    let draftsChanged = false;
    const resolvedRecords = records.map((record, index) => {
      const rowMatch = rowMatches[index];
      if (record.new_product || rowMatch.status !== 'matched') return record;
      const unitName = String(record.unit || '').trim();
      const selectedKind = importUnitKind(record.unit_kind);
      if (record.unit_kind && !selectedKind) return record;
      const selectedUnit = selectedKind
        ? resolvePurchaseImportUnit(rowMatch.product, unitName, selectedKind)
        : defaultPurchaseImportUnit(rowMatch.product, unitName);
      if (!selectedUnit || (record.unit === selectedUnit.name && record.unit_kind === selectedUnit.kind)) return record;
      draftsChanged = true;
      return { ...record, unit: selectedUnit.name, unit_kind: selectedUnit.kind };
    });
    const parseImportDate = (value?: string): string | null => {
      const date = String(value || '').trim();
      if (!date) return '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
      const timestamp = Date.parse(`${date}T00:00:00Z`);
      return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? date : null;
    };
    const normalizeText = (value?: string | null) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    resolvedRecords.forEach((record, index) => {
      const rowNumber = record.source_row_number || index + 2;
      const code = String(record.product_code || '').trim().toLowerCase();
      const name = String(record.name || '').trim();
      const rowMatch = rowMatches[index];
      if (record.new_product) {
        plannedNewProducts.push(index);
        const detail = record.new_product;
        const productRow = detail.source_row_number || record.new_product_sheet_row || 2;
        const productIssue = (message: string) => errors.push(`New Products row ${productRow} for Purchase items row ${rowNumber}: ${message}`);
        if (!canCreateProducts) productIssue('Your account needs product-management permission to create new products from a purchase.');
        if (rowMatch.status === 'matched') productIssue('This product already exists in Pharmacy Manager. Remove it from New Products and use the existing item.');
        if (rowMatch.status === 'ambiguous') productIssue('This name and strength match more than one existing product. Add a unique product code or barcode, then resolve the existing product first.');
        if (record.new_product_link_error) productIssue(record.new_product_link_error);
        if (normalizeText(name) !== normalizeText(detail.name)) productIssue('Product name must match the Purchase items sheet.');
        if (record.strength && normalizeText(record.strength) !== normalizeText(detail.strength)) productIssue('Strength / size must match the New Products sheet.');
        if (record.product_code && normalizeText(record.product_code) !== normalizeText(detail.product_code) && normalizeText(record.product_code) !== normalizeText(detail.barcode)) productIssue('Product code must match the New Products sheet.');
        if (record.barcode && normalizeText(record.barcode) !== normalizeText(detail.barcode)) productIssue('Barcode must match the New Products sheet.');
        if (!record.new_product_key) productIssue('The workbook product link is missing. Re-download the template and link by product code, barcode, or exact name and strength.');
        const requiredText: Array<[keyof BulkPurchaseNewProductRow, string]> = [
          ['name', 'Product name'], ['base_unit', 'Smallest stock unit'], ['sell_unit', 'Unit sold to customer'], ['purchase_unit', 'Unit bought from supplier'],
        ];
        for (const [field, label] of requiredText) if (!String(detail[field] || '').trim()) productIssue(`${label} is required.`);
        const itemType = normalizeText(detail.item_type || 'medicine');
        if (!['medicine', 'supply', 'device', 'cosmetic', 'other'].includes(itemType)) productIssue('Item type must be medicine, supply, device, cosmetic, or other.');
        if (itemType !== 'medicine' && (detail.prescription || detail.controlled)) productIssue('Prescription-only and controlled flags are only valid for medicines.');
        const status = normalizeText(detail.status || 'active');
        if (!['active', 'inactive'].includes(status)) productIssue('Status must be Active or Inactive for a new product.');
        const positiveFields: Array<[keyof BulkPurchaseNewProductRow, string]> = [
          ['sell_to_base', 'Stock units in one selling unit'], ['purchase_to_base', 'Stock units in one purchase unit'],
        ];
        const numericProduct: Record<string, number> = {};
        for (const [field, label] of positiveFields) {
          const value = Number(detail[field]);
          numericProduct[field] = value;
          if (!Number.isFinite(value) || value <= 0) productIssue(`${label} must be a number greater than zero.`);
        }
        const optionalNumberFields: Array<[keyof BulkPurchaseNewProductRow, string]> = [
          ['sell_price', 'Selling price per selling unit'], ['wholesale_price', 'Wholesale selling price'], ['pack_price', 'Price per purchase pack'],
          ['min_stock', 'Minimum stock'], ['max_stock', 'Maximum stock'], ['reorder_to_base', 'Stock units in one reorder unit'],
        ];
        for (const [field, label] of optionalNumberFields) {
          const value = detail[field];
          if (value !== undefined && (!Number.isFinite(Number(value)) || Number(value) < 0)) productIssue(`${label} must be a non-negative number.`);
        }
        if (!canPrice && [detail.sell_price, detail.wholesale_price, detail.pack_price].some((value) => Number(value || 0) > 0)) {
          productIssue('Your account cannot set selling prices. Leave selling-price fields blank or 0; purchase cost is entered separately on Purchase items.');
        }
        const trackingFields: Array<[keyof BulkPurchaseNewProductRow, string]> = [
          ['track_batch', 'Track batch number'], ['track_expiry', 'Track expiry'], ['track_manufacture_date', 'Track manufactured date'],
          ['prescription', 'Prescription only'], ['controlled', 'Controlled medicine'],
          ['restrict_small_unit_sales', 'Restrict sales to larger units'], ['restrict_to_small_unit_sales', 'Restrict sales to smaller units'],
        ];
        for (const [field, label] of trackingFields) if (typeof detail[field] !== 'boolean') productIssue(`${label} must be Yes or No.`);
        const defaultTracksDetails = ['medicine', 'supply', 'cosmetic'].includes(itemType);
        if (!canConfigureProductSettings && (
          detail.track_batch !== defaultTracksDetails
          || detail.track_expiry !== defaultTracksDetails
          || detail.track_manufacture_date !== defaultTracksDetails
          || detail.restrict_small_unit_sales === true
          || detail.restrict_to_small_unit_sales === true
        )) productIssue('Only an administrator with business-settings permission can change tracking or sale-unit restrictions. Use the default tracking values for this item type.');
        const baseUnit = normalizeText(detail.base_unit);
        const sellUnit = normalizeText(detail.sell_unit);
        const purchaseUnit = normalizeText(detail.purchase_unit);
        const sellFactor = Number(detail.sell_to_base);
        const purchaseFactor = Number(detail.purchase_to_base);
        const reorderUnit = normalizeText(detail.reorder_unit || detail.purchase_unit);
        const reorderFactor = Number(detail.reorder_to_base ?? (
          reorderUnit === baseUnit ? 1
            : reorderUnit === normalizeText(detail.sell_unit) ? sellFactor : purchaseFactor
        ));
        const allowedReorder = [
          { unit: baseUnit, factor: 1 },
          { unit: normalizeText(detail.sell_unit), factor: sellFactor },
          { unit: purchaseUnit, factor: purchaseFactor },
        ];
        if (!allowedReorder.some((choice) => choice.unit === reorderUnit && Math.abs(choice.factor - reorderFactor) < 0.0001)) {
          productIssue('Reorder unit must be the smallest stock, selling, or purchase unit, with its matching conversion.');
        }
        if (baseUnit && sellUnit === baseUnit && sellFactor !== 1) productIssue('When the selling unit is the smallest stock unit, its conversion must be 1.');
        if (baseUnit && purchaseUnit === baseUnit && purchaseFactor !== 1) productIssue('When the purchase unit is the smallest stock unit, its conversion must be 1.');
        if (sellFactor > purchaseFactor) productIssue('The selling unit cannot contain more stock units than the purchase unit.');
        if (detail.restrict_small_unit_sales && detail.restrict_to_small_unit_sales) productIssue('Choose only one sale-unit restriction.');
        if (detail.restrict_small_unit_sales && sellFactor <= 1 && purchaseFactor <= 1) productIssue('Restricting sales to larger units requires a selling or purchase unit larger than the stock unit.');
        if (Number(detail.max_stock || 0) > 0 && Number(detail.max_stock) < Number(detail.min_stock || 0)) productIssue('Maximum stock must be at least minimum stock.');
        if (availableProducts.some((product) => normalizeText(product.name) === normalizeText(detail.name) && normalizeText(product.strength) === normalizeText(detail.strength))) {
          productIssue('A product with this name and strength already exists. Use the existing product instead of creating a duplicate.');
        }
        if (detail.product_code && availableProducts.some((product) => normalizeText(product.product_code) === normalizeText(detail.product_code) || normalizeText(product.barcode) === normalizeText(detail.product_code))) productIssue(`Product code "${detail.product_code}" is already in use.`);
        if (detail.barcode && availableProducts.some((product) => normalizeText(product.barcode) === normalizeText(detail.barcode) || normalizeText(product.product_code) === normalizeText(detail.barcode))) productIssue(`Barcode "${detail.barcode}" is already in use.`);
        const efrisFields: Array<keyof BulkPurchaseNewProductRow> = [
          'efris_item_code', 'efris_goods_category_id', 'efris_goods_category_name', 'efris_tax_category_code',
          'efris_unit_of_measure', 'efris_tax_rate', 'efris_tax_rate_name', 'efris_deemed_flag',
          'efris_excise_flag', 'efris_vat_applicable_flag',
        ];
        if (efrisFields.some((field) => detail[field] !== undefined && detail[field] !== null && String(detail[field]).trim() !== '') && !isOwner) {
          productIssue('EFRIS product mappings can only be set by the main administrator. Leave those optional fields blank.');
        }
        if (detail.efris_tax_rate !== undefined && (!Number.isFinite(detail.efris_tax_rate) || detail.efris_tax_rate < 0 || detail.efris_tax_rate > 1)) {
          productIssue('EFRIS tax rate must be a decimal from 0 to 1, for example 0.18.');
        }
        const productUnits = {
          base_unit: String(detail.base_unit || ''),
          sell_unit: String(detail.sell_unit || ''),
          sell_to_base: sellFactor,
          purchase_unit: String(detail.purchase_unit || ''),
          purchase_to_base: purchaseFactor,
        };
        const requestedUnit = String(record.unit || detail.purchase_unit || '').trim();
        const rawKind = normalizeText(record.unit_kind);
        const explicitKind: PurchaseImportUnitKind | undefined = rawKind === 'purchase' ? 'purchase'
          : rawKind === 'sell' || rawKind === 'selling' ? 'sell'
            : rawKind === 'base' || rawKind === 'stock' ? 'base' : undefined;
        if (rawKind && !explicitKind) productIssue('Received unit type must be Purchase, Selling, or Stock.');
        const unitChoices = purchaseImportUnitChoices(productUnits, requestedUnit);
        const selectedUnit = explicitKind
          ? resolvePurchaseImportUnit(productUnits, requestedUnit, explicitKind)
          : defaultPurchaseImportUnit(productUnits, requestedUnit);
        if (!selectedUnit) {
          const factors = new Set(unitChoices.map((choice) => choice.factor));
          productIssue(`${requestedUnit ? `Received in unit "${requestedUnit}" is ${unitChoices.length ? 'ambiguous' : 'unknown'}` : 'Purchase unit is missing'}. ${factors.size > 1 ? 'Set Received unit type to Purchase, Selling, or Stock.' : 'Use a unit listed on the New Products sheet.'}`);
        } else if (record.unit !== selectedUnit.name || record.unit_kind !== selectedUnit.kind) {
          resolvedRecords[index] = { ...record, unit: selectedUnit.name, unit_kind: selectedUnit.kind };
          draftsChanged = true;
        }
        const manufactureDate = parseImportDate(record.manufacture_date);
        const expiryDate = parseImportDate(record.expiry_date);
        if (manufactureDate === null || expiryDate === null) productIssue('Manufactured and expiry dates must be valid YYYY-MM-DD dates or Excel dates.');
        const quantity = record.quantity;
        const unitCost = record.unit_cost;
        if (!Number.isFinite(quantity) || quantity! <= 0) productIssue('Quantity must be a number greater than zero.');
        if (!Number.isFinite(unitCost) || unitCost! < 0) productIssue('Cost per unit must be a non-negative number in UGX.');
        if (record.sell_price !== undefined && (!Number.isFinite(record.sell_price) || record.sell_price < 0)) productIssue('Selling price must be a non-negative number in UGX.');
        if (errors.some((error) => error.startsWith(`New Products row ${productRow} for Purchase items row ${rowNumber}:`))) return;
        const normalizedProduct: BulkPurchaseNewProductRow = {
          ...detail,
          item_type: itemType,
          status,
          reorder_unit: String(detail.reorder_unit || detail.purchase_unit || '').trim(),
          reorder_to_base: reorderFactor,
          sell_to_base: sellFactor,
          purchase_to_base: purchaseFactor,
        };
        const line: Line = {
          id: seq.current + imported.length,
          product: null,
          new_product: normalizedProduct,
          new_product_key: record.new_product_key,
          unit: 'saved',
          saved: selectedUnit ? { name: selectedUnit.name, factor: selectedUnit.factor } : undefined,
          batch_no: String(record.batch_no || '').trim(),
          manufacture_date: manufactureDate || '',
          expiry_date: expiryDate || '',
          quantity: String(quantity ?? ''),
          unit_cost: String(unitCost ?? ''),
          sell_price: String(record.sell_price ?? detail.sell_price ?? ''),
        };
        const issue = problems(line);
        if (issue) { errors.push(`Purchase items row ${rowNumber} (${detail.name}): ${issue}.`); return; }
        imported.push(line);
        importedRows.push({ rowIndex: index, line });
        return;
      }
      if (!code && !name) { unmatched.push(index); errors.push(`Row ${rowNumber}: Enter a product code or product name.`); return; }
      if (rowMatch.status !== 'matched') {
        unmatched.push(index);
        if (rowMatch.status === 'ambiguous') errors.push(`Row ${rowNumber}: Product code/name matches more than one product. Use an exact product code.`);
        return;
      }
      const product = rowMatch.product;
      matched.push(index);
      matchedProductByRow[index] = product;
      if (code && name && ![product.name, product.generic_name, product.brand_name].some((value) => value?.trim().toLowerCase() === name.toLowerCase())) {
        errors.push(`Row ${rowNumber}: Product name does not match product code "${code}".`);
        return;
      }
      const unitName = String(record.unit || '').trim();
      const matchingUnits = purchaseImportUnitChoices(product, unitName);
      const selectedKind = importUnitKind(record.unit_kind);
      if (record.unit_kind && !selectedKind) {
        errors.push(`Row ${rowNumber}: Received unit type must be Purchase, Selling, or Stock.`);
        return;
      }
      const selectedUnit = selectedKind
        ? resolvePurchaseImportUnit(product, unitName, selectedKind)
        : defaultPurchaseImportUnit(product, unitName);
      if (!selectedUnit) {
        const factors = new Set(matchingUnits.map((choice) => choice.factor));
        errors.push(`Row ${rowNumber}: ${unitName ? `Received in unit "${unitName}" is ${matchingUnits.length ? 'ambiguous' : 'unknown'}` : 'Product purchase unit is unavailable'}. ${factors.size > 1 ? 'Choose whether it is the purchase, selling, or stock unit.' : 'Use a configured product unit.'}`);
        return;
      }
      const batchNo = String(record.batch_no || '').trim();
      const manufactureDate = parseImportDate(record.manufacture_date);
      const expiryDate = parseImportDate(record.expiry_date);
      if (manufactureDate === null || expiryDate === null) {
        errors.push(`Row ${rowNumber}: Dates must be valid YYYY-MM-DD dates or Excel dates.`);
        return;
      }
      const quantity = record.quantity;
      const unitCost = record.unit_cost;
      const sellPrice = record.sell_price;
      if (!Number.isFinite(quantity) || !Number.isFinite(unitCost) || (sellPrice !== undefined && !Number.isFinite(sellPrice))) {
        errors.push(`Row ${rowNumber}: Quantity and cost must be numbers; optional selling price must also be a number when entered.`);
        return;
      }
      const line: Line = {
        id: seq.current + imported.length,
        product,
        unit: selectedUnit.kind,
        batch_no: batchNo,
        manufacture_date: manufactureDate,
        expiry_date: expiryDate,
        quantity: String(quantity),
        unit_cost: String(unitCost),
        sell_price: String(sellPrice ?? product.sell_price ?? ''),
      };
      const issue = problems(line);
      if (issue) { errors.push(`Row ${rowNumber} (${product.name}): ${issue}.`); return; }
      imported.push(line);
      importedRows.push({ rowIndex: index, line });
    });
    if (draftsChanged) setImportDrafts(resolvedRecords);
    setUnmatchedRows(unmatched);
    setMatchedRows(matched);
    setMatchedProducts(matchedProductByRow);
    setNewProductRows(plannedNewProducts);
    if (errors.length) setImportErrors(errors);
    setImportPreview(imported);
    setReadyImportRows(importedRows.map(({ rowIndex }) => rowIndex));
    return {
      rows: resolvedRecords,
      errors,
      imported,
      importedRows,
      unmatched,
      matched,
      newProducts: plannedNewProducts,
      matchedProducts: matchedProductByRow,
      complete: errors.length === 0 && unmatched.length === 0,
    };
  };
  const importItems = async (file: File) => {
    importController.current?.abort();
    const jobId = ++importJobId.current;
    const controller = new AbortController();
    importController.current = controller;
    setImportFile(file);
    setReceivedImportRows({});
    setImportReceiptPaymentMode('unpaid');
    setImportReceiptPartialPaid('');
    setImportReceiptPaymentMethod('cash');
    setReadyImportRows([]);
    setImportSourceText('');
    setImportSourceDataUrl('');
    setActiveImportDraftId(null);
    setImportedToPurchase(false);
    setOverwriteConfirmed(false);
    setImportTab('matched');
    setManualCorrectionRowIndex(null);
    setDismissedCorrectionRowIndex(null);
    setImportErrors([]);
    setImportPreview([]);
    setImportDrafts([]);
    setMatchedRows([]);
    setMatchedProducts({});
    setNewProductRows([]);
    setUnmatchedRows([]);
    setUnmatchedLimit(200);
    setImportMessage('');
    setImportProgress('Loading file parser…');
    try {
      const { parsePurchaseItemFile } = await import('@/lib/bulkImport');
      if (controller.signal.aborted || jobId !== importJobId.current) return;
      setImportProgress('Reading file…');
      let supplierSourceText = '';
      const records: BulkPurchaseItemRow[] = await parsePurchaseItemFile(file, (status, progress) => {
        setImportProgress(`${status}${progress > 0 ? ` (${Math.round(progress * 100)}%)` : ''}`);
      }, (text) => { supplierSourceText = text; }, controller.signal);
      if (controller.signal.aborted || jobId !== importJobId.current) return;
      if (!records.length) throw new Error('No purchase item rows were found. Fill in the template with a Product Name column and try again.');
      setImportSourceText(supplierSourceText);
      const detectedSupplier = detectPurchaseSupplier(supplierSourceText, records, supplierList);
      setSupplierDetection(detectedSupplier);
      if (!supplierConfirmed) {
        setSupplierId(detectedSupplier.supplier?.id || '');
        setSupplierConfirmed(false);
      }
      setImportDrafts(records);
      setImportSetupExpanded(false);
      validateImportRecords(records);
      toast(`${records.length} purchase item row(s) loaded for review. Stock and accounting are unchanged.`, 'success');
    } catch (error) {
      if (!controller.signal.aborted && jobId === importJobId.current) {
        const message = error instanceof Error ? error.message : 'The file could not be read.';
        setImportErrors([message]);
        toast(message, 'error');
      }
    } finally {
      if (jobId === importJobId.current) {
        setImportProgress('');
        importController.current = null;
      }
    }
  };
  const cancelImportParsing = () => {
    if (!importController.current) return;
    importJobId.current++;
    importController.current.abort();
    importController.current = null;
    setImportProgress('');
    setImportErrors(['Import cancelled. Choose a file to start again.']);
  };
  const matchImportProduct = (rowIndex: number, product: Product) => {
    const updated = importDrafts.map((draft, index) => index !== rowIndex ? draft : {
      ...draft,
      name: productNameWithBrand(product),
      strength: product.strength || draft.strength,
      product_code: product.product_code || product.barcode || undefined,
    });
    setImportDrafts(updated);
    setImportTab('matched');
    validateImportRecords(updated);
  };
  const openMissingProductForm = async (rowIndex: number) => {
    if (!canCreateProducts) return;
    setLoadingProductCategories(true);
    try {
      const { data, error } = await localDb.from('categories').select('*').order('name');
      if (error) throw new Error(error.message);
      setProductCategories((data || []) as Category[]);
      setAddProductRowIndex(rowIndex);
    } catch (error) {
      toast(`Could not load product categories: ${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      setLoadingProductCategories(false);
    }
  };
  const updateImportDraft = (index: number, field: keyof BulkPurchaseItemRow, value: string) => {
    const numericFields: Array<keyof BulkPurchaseItemRow> = ['quantity', 'unit_cost', 'sell_price'];
    setImportDrafts((drafts) => drafts.map((draft, row) => row !== index ? draft : {
      ...draft,
      [field]: numericFields.includes(field) ? (value.trim() ? Number(value) : undefined) : value,
      ...(field === 'unit' ? { unit_kind: undefined } : {}),
    }));
    setImportPreview([]);
  };
  const updateImportUnitChoice = (index: number, choice: PurchaseImportUnitChoice) => {
    setImportDrafts((drafts) => drafts.map((draft, row) => row === index ? { ...draft, unit: choice.name, unit_kind: choice.kind } : draft));
    setImportPreview([]);
    setReadyImportRows([]);
  };
  const saveImportProgress = async (validation?: ReturnType<typeof validateImportRecords>, options?: { formLines?: Line[]; importedToPurchase?: boolean; notifySuccess?: boolean }) => {
    if (!importFile || !importDrafts.length) {
      showImportError('Choose and parse an invoice before saving import progress.');
      return null;
    }
    if (importFile.size > 100 * 1024 * 1024) {
      showImportError('The invoice file is larger than 100 MB and cannot be saved with import progress.');
      return null;
    }
    if (activeImportDraftId && !overwriteConfirmed && !(await confirmDialog({
      title: 'Update saved import progress?',
      message: 'This replaces the saved snapshot for this draft. It will not post stock, purchases, supplier balances, or accounting entries.',
      confirmLabel: 'Update draft',
    }))) return null;
    const updatingExisting = !!activeImportDraftId;
    setDraftBusy(true);
    try {
      const sourceDataUrl = importSourceDataUrl || await fileAsDataUrl(importFile);
      const rowsToSave = validation?.rows ?? importDrafts;
      const previewToSave = validation?.imported ?? importPreview;
      const matchedToSave = validation?.matched ?? matchedRows;
      const unmatchedToSave = validation?.unmatched ?? unmatchedRows;
      const errorsToSave = validation?.errors ?? importErrors;
      const productsToSave = validation?.matchedProducts ?? matchedProducts;
      const newProductsToSave = validation?.newProducts ?? newProductRows;
      const savedToPurchase = options?.importedToPurchase ?? importedToPurchase;
      const saveLine = (line: Line) => {
        const { product, ...fields } = line;
        return { ...fields, product_id: product?.id || null };
      };
      const state = {
        rows: rowsToSave,
        matched_rows: matchedToSave,
        unmatched_rows: unmatchedToSave,
        new_product_rows: newProductsToSave,
        matched_product_ids: Object.fromEntries(Object.entries(productsToSave).map(([row, product]) => [row, product.id])),
        errors: errorsToSave,
        preview: previewToSave.map(saveLine),
        ready_rows: validation?.importedRows.map(({ rowIndex }) => rowIndex) ?? readyImportRows,
        tab: importTab,
        manual_row: manualCorrectionRowIndex,
        dismissed_row: dismissedCorrectionRowIndex,
        line_sequence: seq.current,
        supplier_id: supplierId,
        supplier_confirmed: supplierConfirmed,
        supplier_detection: supplierDetection,
        imported_to_purchase: savedToPurchase,
        received_rows: receivedImportRows,
        purchase_import_draft_ids: savedToPurchase && activeImportDraftId
          ? [...new Set([...purchaseImportDraftIds, activeImportDraftId])]
          : purchaseImportDraftIds,
        receipt_payment_mode: importReceiptPaymentMode,
        receipt_partial_paid: importReceiptPartialPaid,
        receipt_payment_method: importReceiptPaymentMethod,
        invoice_supplier_text: importSourceText,
        form: {
          invoice,
          paid,
          method,
          notes,
          lines: (options?.formLines || lines).map(saveLine),
        },
      };
      const saved = await purchaseImportDrafts.save({
        id: activeImportDraftId || undefined,
        title: importFile.name,
        source_name: importFile.name,
        source_type: importFile.type || 'application/octet-stream',
        source_size: importFile.size,
        source_last_modified: importFile.lastModified,
        source_data_url: sourceDataUrl,
        state,
      });
      setImportSourceDataUrl(sourceDataUrl);
      setActiveImportDraftId(saved.id);
      setOverwriteConfirmed(true);
      const feedback = updatingExisting ? 'Import progress updated.' : 'Import progress saved.';
      setImportMessage(`${feedback} This save did not post stock, purchases, supplier balances, or accounting entries.`);
      await refreshSavedImportDrafts();
      if (options?.notifySuccess !== false) toast(feedback, 'success');
      return saved.id;
    } catch (error) {
      const message = `Could not save import progress: ${error instanceof Error ? error.message : String(error)}`;
      setImportMessage(message);
      toast(message, 'error');
      return null;
    } finally {
      setDraftBusy(false);
    }
  };
  const openImportReceipt = () => {
    if (!supplierId || !supplierConfirmed) {
      showImportError('Choose and confirm the supplier before receiving this delivery.');
      return;
    }
    const validation = validateImportRecords(importDrafts);
    const readyByRow = new Map(validation.importedRows.map(({ rowIndex, line }) => [rowIndex, line]));
    if (hasPreviouslyReceivedImportRows) {
      showImportError('This import was partly received as separate deliveries in an earlier version. To avoid splitting it further, manage its existing purchases from Purchases.');
      return;
    }
    const rowIndexes = importDrafts.map((_, index) => index);
    const unresolved = rowIndexes.filter((index) => !readyByRow.has(index));
    if (unresolved.length) {
      showImportError(`Cannot receive this delivery: ${unresolved.length} unresolved row(s) remain. Resolve or skip every row first.`);
      return;
    }
    if (!rowIndexes.length) {
      showImportError('There are no import rows to receive.');
      return;
    }
    setImportMessage('');
    setImportReceiptPaymentMode('unpaid');
    setImportReceiptPartialPaid('');
    setImportReceiptPaymentMethod('cash');
    setImportReceiptRequest({ rowIndexes });
  };
  const receiveImportRows = async () => {
    const request = importReceiptRequest;
    if (!request) return;
    if (!supplierId || !supplierConfirmed) {
      showImportError('Choose and confirm the supplier before receiving this delivery.');
      return;
    }
    const validation = validateImportRecords(importDrafts);
    const readyByRow = new Map(validation.importedRows.map(({ rowIndex, line }) => [rowIndex, line]));
    if (hasPreviouslyReceivedImportRows) {
      showImportError('This import was partly received as separate deliveries in an earlier version. To avoid splitting it further, manage its existing purchases from Purchases.');
      return;
    }
    const rowIndexes = importDrafts.map((_, index) => index);
    const unresolved = rowIndexes.filter((index) => !readyByRow.has(index));
    if (unresolved.length || rowIndexes.join(',') !== request.rowIndexes.join(',')) {
      showImportError('The import rows changed. Resolve every row and reopen Receive entire delivery to review the complete receipt.');
      return;
    }
    if (!rowIndexes.length) {
      showImportError('There are no import rows to receive.');
      return;
    }
    const receiptTotal = Math.round(rowIndexes.reduce((total, index) => {
      const line = readyByRow.get(index);
      return total + Number(line?.quantity || 0) * Number(line?.unit_cost || 0);
    }, 0) * 100) / 100;
    const paidAmount = importReceiptPaymentMode === 'fully_paid'
      ? receiptTotal
      : importReceiptPaymentMode === 'partial'
        ? Number(importReceiptPartialPaid)
        : 0;
    if (importReceiptPaymentMode === 'partial' && (!Number.isFinite(paidAmount) || paidAmount <= 0)) {
      showImportError('Enter a partial payment greater than zero, or choose unpaid or fully paid.');
      return;
    }
    if (paidAmount < 0 || paidAmount > receiptTotal + 0.5) {
      showImportError(`Payment cannot be more than this receipt total of ${formatUGX(receiptTotal)}.`);
      return;
    }
    const draftId = await saveImportProgress(validation, { notifySuccess: false });
    if (!draftId) return;
    const receiptLines = rowIndexes.map((rowIndex) => {
      const line = readyByRow.get(rowIndex)!;
      const sourceRow = importDrafts[rowIndex];
      return {
        product_id: line.product?.id || null,
        new_product_key: line.new_product_key || null,
        new_product: sourceRow?.new_product || null,
        purchase_unit: unitName(line.product, line.unit, line),
        purchase_to_base: factorOf(line.product, line.unit, line),
        batch_no: line.batch_no.trim(),
        manufacture_date: line.manufacture_date || null,
        expiry_date: line.expiry_date || null,
        quantity: Number(line.quantity),
        unit_cost: Number(line.unit_cost),
        sell_price: Number(line.sell_price) || 0,
        import_row_index: rowIndex,
      };
    });
    setDraftBusy(true);
    try {
      const { data, error } = await localDb.rpc('complete_purchase', {
        p_supplier_id: supplierId,
        p_paid: paidAmount,
        p_payment_method: importReceiptPaymentMethod,
        p_invoice_no: invoice.trim() || null,
        p_notes: notes.trim() || null,
        p_import_draft_id: draftId,
        p_import_row_indices: rowIndexes,
        p_import_receive_all: true,
        p_import_supplier_id: supplierId,
        p_import_supplier_confirmed: supplierConfirmed,
        p_lines: receiptLines,
      });
      if (error) {
        setImportMessage(`Could not receive imported items: ${error.message}`);
        toast(error.message, 'error');
        return;
      }
      setImportReceiptRequest(null);
      const purchaseId = String(data?.id || '');
      const received = Object.fromEntries(rowIndexes.map((index) => [index, purchaseId]));
      setReceivedImportRows((rows) => ({ ...rows, ...received }));
      setImportPreview(validation.importedRows.filter(({ rowIndex }) => !rowIndexes.includes(rowIndex) && !receivedImportRows[rowIndex]).map(({ line }) => line));
      setActiveImportDraftId(null);
      setOverwriteConfirmed(false);
      setImportMessage(`${rowIndexes.length} imported item(s) were received together as one delivery. Supplier balance and accounting were updated.`);
      toast(`One delivery with ${rowIndexes.length} imported item(s) received.`, 'success');
      onSaved();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setImportMessage(`Could not receive imported items: ${message}`);
      toast(message, 'error');
    } finally {
      setDraftBusy(false);
    }
  };
  const applyCorrectionAndSave = async () => {
    if (correctionRowIndex === null) return;
    const rowIndex = correctionRowIndex;
    const validation = validateImportRecords(importDrafts);
    if (!await saveImportProgress(validation, { notifySuccess: false })) return;
    setManualCorrectionRowIndex(null);
    setDismissedCorrectionRowIndex(rowIndex);
    const rowHasError = validation.errors.some((error) => error.startsWith(`Row ${rowIndex + 2}:`)) || validation.unmatched.includes(rowIndex);
    const message = rowHasError
      ? `Row ${rowIndex + 2} saved. It still needs a product match or correction; other rows remain available.`
      : `Row ${rowIndex + 2} corrected and saved. Other unresolved rows remain available.`;
    setImportMessage(message);
    toast(message, rowHasError ? 'info' : 'success');
  };
  const resumeImportDraft = async (id: string, openPurchaseDraft = false) => {
    if (!(await confirmDialog({
      title: openPurchaseDraft ? 'Open saved purchase draft?' : 'Resume saved import progress?',
      message: openPurchaseDraft
        ? 'This restores the saved purchase lines in Receive stock for review. Nothing posts until you explicitly receive stock.'
        : 'This restores the invoice and every saved row. Later saves replace this draft only after this confirmation. Resuming does not post stock or accounting.',
      confirmLabel: openPurchaseDraft ? 'Open draft' : 'Resume draft',
    }))) return;
    setDraftBusy(true);
    try {
      const saved = await purchaseImportDrafts.get(id);
      const restoredFile = await fileFromDataUrl(saved);
      const state = saved.state as {
        rows?: PurchaseImportDraft[];
        matched_rows?: number[];
        unmatched_rows?: number[];
        new_product_rows?: number[];
        matched_product_ids?: Record<string, string>;
        errors?: string[];
        preview?: Array<Omit<Line, 'product'> & { product_id?: string | null }>;
        ready_rows?: number[];
        received_rows?: Record<string, string>;
        tab?: 'matched' | 'new' | 'unmatched';
        manual_row?: number | null;
        dismissed_row?: number | null;
        line_sequence?: number;
        supplier_id?: string;
        supplier_confirmed?: boolean;
        supplier_detection?: PurchaseSupplierDetection | null;
        invoice_supplier_text?: string;
        imported_to_purchase?: boolean;
        purchase_import_draft_ids?: string[];
        receipt_payment_mode?: ImportReceiptPaymentMode;
        receipt_partial_paid?: string;
        receipt_payment_method?: string;
        form?: { invoice?: string; paid?: string; method?: string; notes?: string; lines?: Array<Omit<Line, 'product'> & { product_id?: string | null }> };
      };
      const productsById = new Map(prodList.map((product) => [product.id, product]));
      const restoreLine = (line: Omit<Line, 'product'> & { product_id?: string | null }): Line => {
        const { product_id: productId, ...fields } = line;
        return { ...fields, product: productId ? productsById.get(productId) || null : null };
      };
      const rows = Array.isArray(state.rows) ? state.rows : [];
      const detected = state.supplier_detection || null;
      const restoredReceivedRows = Object.fromEntries(Object.entries(state.received_rows || {}).map(([row, purchaseId]) => [Number(row), String(purchaseId)]));
      const restoredReadyRows = Array.isArray(state.ready_rows) ? state.ready_rows : [];
      const restoredPreview = Array.isArray(state.preview) ? state.preview.map(restoreLine) : [];
      setImportFile(restoredFile);
      setImportSourceDataUrl(saved.source_data_url || '');
      setImportSourceText(state.invoice_supplier_text || '');
      setImportDrafts(rows);
      setMatchedRows(Array.isArray(state.matched_rows) ? state.matched_rows : []);
      setUnmatchedRows(Array.isArray(state.unmatched_rows) ? state.unmatched_rows : []);
      setNewProductRows(Array.isArray(state.new_product_rows) ? state.new_product_rows : []);
      setMatchedProducts(Object.fromEntries(Object.entries(state.matched_product_ids || {}).flatMap(([row, productId]) => {
        const product = productsById.get(productId);
        return product ? [[Number(row), product]] : [];
      })));
      setImportErrors(Array.isArray(state.errors) ? state.errors : []);
      setImportPreview(restoredPreview.filter((_, index) => !restoredReceivedRows[restoredReadyRows[index]]));
      setReadyImportRows(restoredReadyRows);
      setImportTab(state.tab === 'unmatched' || state.tab === 'new' ? state.tab : 'matched');
      setManualCorrectionRowIndex(typeof state.manual_row === 'number' ? state.manual_row : null);
      setDismissedCorrectionRowIndex(typeof state.dismissed_row === 'number' ? state.dismissed_row : null);
      const restoredLines = Array.isArray(state.form?.lines) ? state.form!.lines!.map(restoreLine) : [emptyLine(1)];
      setLines(restoredLines);
      seq.current = Math.max(Number(state.line_sequence) || 1, ...restoredLines.map((line) => line.id + 1), 1);
      setSupplierId(state.supplier_id && supplierList.some((supplier) => supplier.id === state.supplier_id) ? state.supplier_id : '');
      setSupplierConfirmed(!!state.supplier_confirmed && !!state.supplier_id && supplierList.some((supplier) => supplier.id === state.supplier_id));
      setSupplierDetection(detected ? {
        ...detected,
        supplier: detected.supplier ? supplierList.find((supplier) => supplier.id === detected.supplier?.id) || null : null,
      } : null);
      const linkedDraftIds = Array.isArray(state.purchase_import_draft_ids) ? state.purchase_import_draft_ids : [];
      setPurchaseImportDraftIds([...new Set(state.imported_to_purchase ? [...linkedDraftIds, saved.id] : linkedDraftIds)]);
      setImportedToPurchase(!!state.imported_to_purchase);
      setReceivedImportRows(restoredReceivedRows);
      setInvoice(state.form?.invoice || '');
      setPaid(state.form?.paid || '');
      setMethod(state.form?.method || 'cash');
      setNotes(state.form?.notes || '');
      setImportReceiptPaymentMode(state.receipt_payment_mode || 'unpaid');
      setImportReceiptPartialPaid(state.receipt_partial_paid || '');
      setImportReceiptPaymentMethod(state.receipt_payment_method || 'cash');
      setActiveImportDraftId(saved.id);
      setOverwriteConfirmed(true);
      setImportOpen(!openPurchaseDraft);
      setImportSetupExpanded(false);
      const alreadyReceived = Object.keys(restoredReceivedRows).length;
      setImportMessage(openPurchaseDraft
        ? 'Purchase draft restored. No stock or accounting was posted.'
        : `Saved import progress restored. ${alreadyReceived} row(s) were already received; no additional stock or accounting was posted.`);
      toast(openPurchaseDraft ? 'Purchase draft restored. Nothing was posted.' : 'Import progress resumed. No additional stock or accounting was posted.', 'success');
    } catch (error) {
      const message = `Could not resume saved import progress: ${error instanceof Error ? error.message : String(error)}`;
      setImportMessage(message);
      toast(message, 'error');
    } finally {
      setDraftBusy(false);
    }
  };
  const deleteSavedImportDraft = async (draft: PurchaseImportDraftRecord) => {
    if (!(await confirmDialog({
      title: 'Delete saved import progress?',
      message: `Delete "${draft.title}" and its saved invoice and row progress? This cannot be undone. No stock or accounting will be changed.`,
      confirmLabel: 'Delete draft',
      danger: true,
    }))) return;
    setDraftBusy(true);
    try {
      await purchaseImportDrafts.remove(draft.id);
      if (activeImportDraftId === draft.id) { setActiveImportDraftId(null); setOverwriteConfirmed(false); }
      setPurchaseImportDraftIds((ids) => ids.filter((id) => id !== draft.id));
      setImportMessage(`Saved import progress "${draft.title}" deleted.`);
      await refreshSavedImportDrafts();
      toast('Saved import progress deleted.', 'success');
    } catch (error) {
      const message = `Could not delete saved import progress: ${error instanceof Error ? error.message : String(error)}`;
      setImportMessage(message);
      toast(message, 'error');
    } finally {
      setDraftBusy(false);
    }
  };
  const checkImportDrafts = () => {
    setManualCorrectionRowIndex(null);
    setDismissedCorrectionRowIndex(null);
    const rowIndex = manualCorrectionRowIndex ?? correctionRowIndex;
    if (rowIndex !== null && matchPurchaseImportRows(importDrafts, prodList)[rowIndex]?.status === 'matched') setImportTab('matched');
    validateImportRecords(importDrafts);
  };
  const skipImportRow = () => {
    if (correctionRowIndex === null) return;
    const remaining = importDrafts.filter((_, index) => index !== correctionRowIndex);
    setImportDrafts(remaining);
    setManualCorrectionRowIndex(null);
    setDismissedCorrectionRowIndex(null);
    validateImportRecords(remaining);
    toast('Import row skipped. This changes only the draft; no stock or accounting was posted.', 'success');
  };
  const addImportedLines = async () => {
    if (newProductRows.length) {
      showImportError('New products are created only when you receive the complete delivery. Use Receive entire delivery instead.');
      return;
    }
    if (importedToPurchase) {
      setImportMessage('These import rows have already been added to the purchase draft. Resume restores them without adding duplicates.');
      return;
    }
    const retained = lines.filter((line) => line.product || line.batch_no || line.manufacture_date || line.expiry_date || line.quantity || line.unit_cost || line.sell_price);
    const appended = appendPurchaseImportLines(retained, importPreview, seq.current);
    const validation = validateImportRecords(importDrafts);
    const savedDraftId = await saveImportProgress(validation, { formLines: appended.lines, importedToPurchase: true, notifySuccess: false });
    if (!savedDraftId) return;
    setPurchaseImportDraftIds((ids) => [...new Set([...ids, savedDraftId])]);
    toast(`Saved ${appended.lines.length} purchase draft line(s). No stock or accounting changed. Open the saved purchase draft when you are ready to receive it.`, 'success');
    onClose();
  };
  const closeImport = () => {
    importJobId.current++;
    importController.current?.abort();
    importController.current = null;
    setImportFile(null);
    setImportSourceText('');
    setImportSourceDataUrl('');
    setSupplierDetection(null);
    setImportTab('matched');
    setImportPreview([]);
    setImportDrafts([]);
    setMatchedRows([]);
    setReadyImportRows([]);
    setMatchedProducts({});
    setNewProductRows([]);
    setManualCorrectionRowIndex(null);
    setDismissedCorrectionRowIndex(null);
    setImportErrors([]);
    setUnmatchedRows([]);
    setUnmatchedLimit(200);
    setImportMessage('');
    setImportProgress('');
    setActiveImportDraftId(null);
    setImportedToPurchase(false);
    setReceivedImportRows({});
    setOverwriteConfirmed(false);
    onClose();
  };
  const openImport = () => {
    setImportErrors([]);
    setImportPreview([]);
    setImportSetupExpanded(true);
    setImportOpen(true);
  };
  const marginWarn = (l: Line) => {
    if (!l.product || !(Number(l.sell_price) > 0) || !(Number(l.unit_cost) > 0)) return null;
    const costPerSell = (Number(l.unit_cost) / factorOf(l.product, l.unit, l)) * (Number(l.product.sell_to_base) || 1);
    return Number(l.sell_price) < costPerSell ? `Selling price is below cost (${formatUGX(costPerSell)} per ${l.product.sell_unit})` : null;
  };
  const save = async () => {
    if (!supplierId || !supplierConfirmed) { toast('Choose and confirm the supplier.', 'error'); return; }
    if (!used.length) { toast('Add at least one product.', 'error'); return; }
    const bad = used.find((l) => problems(l));
    if (bad) { setLines((ls) => ls.map((x) => (x.id === bad.id ? { ...x, collapsed: false } : x))); toast(`${bad.product!.name}: ${problems(bad)}`, 'error'); return; }
    if (edit && editPaymentMode === 'partial' && (paidForDelivery <= 0 || paidForDelivery >= total - 0.5)) { toast('Enter a partial amount greater than zero and less than the delivery total.', 'error'); return; }
    if (paidToRecord < 0) { toast('Amount paid cannot be negative.', 'error'); return; }
    if (paidForDelivery > total + 0.5) { toast(later ? `${formatUGX(later)} was already paid to the supplier for this purchase, so the total cannot be less than ${formatUGX(paidForDelivery)}.` : 'Amount paid is more than the total.', 'error'); return; }
    const warns = used.map(marginWarn).filter(Boolean);
    if (warns.length && !(await confirmDialog({ title: 'Selling price below cost', message: `${warns.length} line(s) would sell at a loss. Continue anyway?`, confirmLabel: 'Continue' }))) return;
    if (edit && !(await confirmDialog({ title: `Save changes to ${edit.purchase.reference}?`, message: 'Stock, supplier balance and accounts will be corrected.', confirmLabel: 'Save changes' }))) return;
    setBusy(true);
    const payload = {
      p_supplier_id: supplierId, p_paid: paidToRecord, p_payment_method: method === 'credit' ? 'cash' : method, p_invoice_no: invoice.trim() || null, p_notes: notes.trim() || null,
      p_import_draft_ids: purchaseImportDraftIds,
      p_import_supplier_id: supplierId,
      p_import_supplier_confirmed: supplierConfirmed,
      p_lines: used.map((l) => ({ product_id: l.product!.id, purchase_unit: unitName(l.product, l.unit, l), purchase_to_base: factorOf(l.product, l.unit, l), batch_no: l.batch_no.trim(), manufacture_date: l.manufacture_date || null, expiry_date: l.expiry_date || null, quantity: Number(l.quantity), unit_cost: Number(l.unit_cost), sell_price: Number(l.sell_price) || 0 })),
    };
    const { error } = edit ? await localDb.rpc('update_purchase', { ...payload, p_purchase_id: edit.purchase.id }) : await localDb.rpc('complete_purchase', payload);
    setBusy(false);
    if (error) { toast(error.message, 'error'); return; }
    if (edit) { toast(`Purchase ${edit.purchase.reference} updated.`, 'success'); onSaved(); return; }
    toast('Stock received and supplier balance updated.', 'success'); onSaved();
  };
  // Entering several lines: each finished line folds into a one-row summary when the next
  // line is added, so the whole delivery stays visible while typing.
  const [focusId, setFocusId] = useState<number | null>(null);
  const addLine = () => {
    const open = lines.filter((l) => !l.collapsed && l.product);
    const notReady = open.find((l) => problems(l));
    const id = seq.current++;
    setLines((ls) => [...ls.map((l) => (l.product && !problems(l) ? { ...l, collapsed: true } : l)), emptyLine(id)]);
    setFocusId(id);
    // Bring the new line into view inside the form (long deliveries).
    window.setTimeout(() => document.querySelector(`[data-purchase-line="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60);
    if (notReady) toast(`Line ${lines.indexOf(notReady) + 1} (${notReady.product!.name}) stays open: ${problems(notReady)}.`, 'info');
  };
  const setOpen = (id: number) => { setLines((ls) => ls.map((l) => (l.id === id ? { ...l, collapsed: false } : l.product && !problems(l) ? { ...l, collapsed: true } : l))); window.setTimeout(() => document.querySelector(`[data-purchase-line="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60); };
  const folded = lines.filter((l) => l.collapsed && l.product).length;
  return (
    <>
    <Modal open={!importReceiptRequest} onClose={() => importOpen ? closeImport() : onClose()} title={importOpen ? 'Import purchase items' : edit ? `Edit purchase ${edit.purchase.reference}` : 'Receive stock'} subtitle={importOpen ? 'Upload a purchase file. Missing details are flagged before the whole delivery is received.' : edit ? `Entered ${formatDate(edit.purchase.created_at)}` : 'One line per batch'} size={importOpen ? 'xl' : 'full'} footer={importOpen ? <>
      <Button variant="secondary" onClick={closeImport}>Close</Button>
      {importDrafts.length > 0 && !allImportRowsReceived && <Button variant="outline" loading={draftBusy} disabled={draftBusy} onClick={() => void saveImportProgress()}><Save size={14} /> {activeImportDraftId ? 'Update saved progress' : 'Save import progress'}</Button>}
      {importedToPurchase ? <p className="self-center text-sm text-green-800" role="status">These rows are already in the purchase draft. Stock and accounting change only when you receive the complete delivery.</p> : (importPreview.length > 0 || unmatchedRows.length > 0) && <Button loading={busy} disabled={importErrors.length > 0 || unmatchedRows.length > 0 || newProductRows.length > 0 || !supplierId || !supplierConfirmed || importPreview.length === 0 || Object.keys(receivedImportRows).length > 0} title={newProductRows.length ? 'New products are created only when the complete delivery is received.' : Object.keys(receivedImportRows).length > 0 ? 'This import already has received rows; do not post another delivery from the remaining rows' : !supplierId || !supplierConfirmed ? 'Choose and confirm the supplier before adding imported lines' : unmatchedRows.length ? 'Resolve unmatched products first' : undefined} onClick={() => void addImportedLines()}>Add {importPreview.length} item(s) to purchase</Button>}
    </> : <>
      <div className="mr-auto text-sm text-slate-600 self-center">Total <strong className="tabular text-slate-900">{formatUGX(total)}</strong> · Balance to owe <strong className="tabular">{formatUGX(Math.max(0, total - paidForDelivery))}</strong>{later > 0 && <span className="ml-2 text-xs">(includes {formatUGX(later)} paid later)</span>}</div>
      <Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>{edit ? 'Save changes' : 'Receive stock'}</Button>
    </>}>
      {importOpen ? <div>
        <div className={`mb-3 rounded-lg border p-3 text-sm ${supplierConfirmed ? 'border-brand-200 bg-brand-50 text-brand-900' : 'border-amber-200 bg-amber-50 text-amber-950'}`} role={supplierConfirmed ? 'status' : 'alert'}>
          {supplierDetection && <p className="mb-2">
            {supplierDetection.status === 'matched' ? <>Detected supplier: <strong>{supplierDetection.supplier?.name}</strong> ({supplierDetection.confidence} confidence, {supplierDetection.score}%).</>
              : supplierDetection.status === 'needs-confirmation' ? <>Possible supplier match: <strong>{supplierDetection.supplier?.name}</strong> ({supplierDetection.confidence} confidence, {supplierDetection.score}%). Confirm it or choose another supplier.</>
                : supplierDetection.status === 'not-found' ? <>Supplier on the invoice: <strong>{supplierDetection.candidateName || supplierDetection.candidateEmail || supplierDetection.candidatePhone}</strong>. No existing supplier matched.</>
                  : supplierDetection.status === 'ambiguous' ? 'Multiple supplier names were found in the import rows. Choose the correct supplier.'
                    : 'No supplier was detected from the invoice. Choose one before adding the purchase.'}
            {supplierDetection.source !== 'none' && <span className="ml-1 text-xs opacity-75">Source: {supplierDetection.source}.</span>}
          </p>}
          <div className="flex flex-wrap items-end gap-2">
            <Select label="Supplier" required value={supplierId} onChange={(event) => { setSupplierId(event.target.value); setSupplierConfirmed(!!event.target.value); }} className="min-w-64 max-w-md flex-1">
              <option value="">Choose supplier…</option>{supplierList.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
            </Select>
            {supplierDetection?.supplier && !supplierConfirmed && supplierDetection.supplier.id === supplierId && <Button size="sm" onClick={() => setSupplierConfirmed(true)}>Confirm supplier</Button>}
            {(supplierDetection?.status === 'not-found' || supplierDetection?.status === 'not-detected') && !supplierConfirmed && canCreateSuppliers && <Button size="sm" variant="outline" onClick={() => setSupplierCreateOpen(true)}><Plus size={14} /> Add supplier</Button>}
            {supplierConfirmed && supplierId && <Badge color="green">Supplier confirmed</Badge>}
          </div>
          {!supplierId && <p className="mt-2 font-medium">Confirm the supplier before adding imported lines or receiving stock.</p>}
        </div>
        {importMessage && <div className={`mb-3 rounded-lg border px-3 py-2 text-sm ${importMessageIsError ? 'border-red-200 bg-red-50 text-red-800' : 'border-sky-200 bg-sky-50 text-sky-900'}`} role={importMessageIsError ? 'alert' : 'status'}>{importMessage}</div>}
        {importErrors.length > 0 && correctionRowIndex === null && <ul className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3 list-disc list-inside space-y-1" role="alert">{importErrors.map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}</ul>}
        {importProgress && <div data-testid="purchase-import-progress" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900" role="status"><span>Reading invoice locally: {importProgress}. Your file stays on this computer.</span><Button size="sm" variant="outline" onClick={cancelImportParsing}>Cancel import</Button></div>}
        {importFile && <p className="mb-2 text-xs text-slate-500" role="status">Loaded from <strong>{importFile.name}</strong> · {importDrafts.length} source row(s) retained while completing product details.</p>}
        <section className="mb-3 rounded-lg border border-slate-200 bg-slate-50" aria-label="Import setup">
          <button type="button" className="flex w-full items-center justify-between gap-3 p-3 text-left" aria-expanded={importSetupExpanded} aria-controls="purchase-import-setup" onClick={() => setImportSetupExpanded((expanded) => !expanded)}>
            <span className="font-semibold text-slate-800">{importSetupExpanded ? <ChevronUp size={15} className="mr-1 inline" aria-hidden="true" /> : <ChevronDown size={15} className="mr-1 inline" aria-hidden="true" />}Import setup <span className="ml-1 text-xs font-normal text-slate-500">Upload invoice or download template</span></span>
            <span className="text-xs text-brand-700">{importSetupExpanded ? 'Hide setup' : 'Show setup'}</span>
          </button>
          <div id="purchase-import-setup" className="border-t border-slate-200 p-3" hidden={!importSetupExpanded}>
            <div className="mb-3 rounded-lg border border-slate-200 bg-white p-3" aria-label="Saved purchase import progress" hidden={savedImportDrafts.length === 0}>
              <button type="button" className="flex w-full items-center justify-between text-left text-sm font-semibold text-slate-800" aria-expanded={savedImportExpanded} aria-controls="saved-purchase-import-list" onClick={() => setSavedImportExpanded((expanded) => !expanded)}>
                <span>{savedImportExpanded ? <ChevronUp size={14} className="mr-1 inline" aria-hidden="true" /> : <ChevronDown size={14} className="mr-1 inline" aria-hidden="true" />}Saved import progress <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs">{savedImportDrafts.length}</span></span>
                <span className="text-xs font-normal text-brand-700">{savedImportExpanded ? 'Hide drafts' : 'Show drafts'}</span>
              </button>
              <div id="saved-purchase-import-list" className="mt-2 space-y-2" hidden={!savedImportExpanded}>{savedImportDrafts.map((draft) => <div key={draft.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 p-2 text-sm">
                <div className="min-w-0 flex-1"><div className="truncate font-medium">{draft.title}</div><div className="text-xs text-slate-500">{draft.row_count} row(s) · saved {formatDate(draft.updated_at)}</div></div>
                <div className="flex gap-1">{draft.status === 'received' ? <Badge color="green">Received · resume disabled</Badge> : <>{draft.status === 'partial' && <Badge color="amber">Partially received</Badge>}{draft.status === 'open' && draft.state.imported_to_purchase === true && <Button size="sm" variant="outline" loading={draftBusy} disabled={draftBusy} onClick={() => void resumeImportDraft(draft.id, true)}>Receive stock</Button>}<Button size="sm" variant="outline" loading={draftBusy} disabled={draftBusy} onClick={() => void resumeImportDraft(draft.id)}><RotateCcw size={13} /> Resume</Button><Button size="sm" variant="ghost" disabled={draftBusy} onClick={() => void deleteSavedImportDraft(draft)}><Trash2 size={13} /> Delete</Button></>}</div>
              </div>)}</div>
            </div>
            <button type="button" onClick={() => importFileRef.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files?.[0]; if (file) void importItems(file); }} className="w-full border-2 border-dashed border-slate-300 hover:border-brand-400 rounded-xl p-6 text-center">
              <Upload size={28} className="mx-auto text-slate-400 mb-2" /><div className="text-sm font-medium text-slate-700">Drop an invoice or purchase file here, or click to choose</div><div className="text-xs text-slate-500 mt-1">Excel, CSV, Word (.docx), text-based PDF, or JPG/PNG/WebP photo (OCR runs locally)</div>
            </button>
            <input ref={importFileRef} type="file" accept=".csv,.xlsx,.xls,.xlsm,.xlsb,.docx,.pdf,.txt,.jpg,.jpeg,.png,.webp" className="hidden" aria-label="Choose purchase items file" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importItems(file); }} />
            <button type="button" onClick={() => { void downloadPurchaseImportTemplate(); }} className="mt-3 inline-flex items-center gap-1.5 text-sm text-brand-700 hover:underline"><FileSpreadsheet size={15} /> Download the Excel template</button>
          </div>
        </section>
        {importDrafts.length > 0 && <div className="mt-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3" role="status" aria-live="polite">
            <span>{allImportRowsReceived ? 'All imported rows have been received as one delivery.' : hasPreviouslyReceivedImportRows ? `${readyToReceiveRows.length} row(s) remain, but this import already has separate receipts from an earlier version.` : `${readyToReceiveRows.length} ready · ${unresolvedImportRows.length} unresolved · receipt creates one delivery for the whole import`}</span>
            {!allImportRowsReceived && !hasPreviouslyReceivedImportRows && readyToReceiveRows.length > 0 && <Button size="sm" variant="outline" data-testid="import-receive-whole-delivery" loading={draftBusy} disabled={draftBusy || !supplierConfirmed || unresolvedImportRows.length > 0} title={!supplierConfirmed ? 'Choose and confirm the supplier first' : unresolvedImportRows.length ? 'Resolve or skip every row before receiving one complete delivery' : 'Posts every imported row together as one purchase, with one supplier and one payment transaction'} onClick={() => openImportReceipt()}>Receive entire delivery</Button>}
          </div>
          {purchaseRowsContainMinimumStock && <p className="mb-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950" role="note">Minimum stock is a product setting, not a purchase quantity. Values in Purchase items rows are not applied. Set it in Products &amp; Stock for existing products or on the New Products sheet for new products.</p>}
          <div className="mb-3 flex flex-wrap gap-2 border-b border-slate-200" role="tablist" aria-label="Purchase import items">
            <button type="button" role="tab" aria-selected={importTab === 'matched'} onClick={() => setImportTab('matched')} className={`px-3 py-2 text-sm font-medium border-b-2 ${importTab === 'matched' ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>Items already in the system <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs">{matchedRows.length}</span></button>
            <button type="button" role="tab" aria-selected={importTab === 'new'} onClick={() => setImportTab('new')} className={`px-3 py-2 text-sm font-medium border-b-2 ${importTab === 'new' ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>New products on receipt <span className="ml-1 rounded-full bg-blue-100 px-2 py-0.5 text-xs">{newProductRows.length}</span></button>
            <button type="button" role="tab" aria-selected={importTab === 'unmatched'} onClick={() => setImportTab('unmatched')} className={`px-3 py-2 text-sm font-medium border-b-2 ${importTab === 'unmatched' ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>Items not in the system <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs">{unmatchedRows.length}</span></button>
          </div>
          <div className="mb-3 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3" data-testid="import-row-filter">
            <label className="min-w-[16rem] flex-1 text-xs font-medium text-slate-700" htmlFor="purchase-import-row-search">
              Search this tab's rows
              <input id="purchase-import-row-search" type="search" value={importRowSearch} onChange={(event) => setImportRowSearch(event.target.value)} placeholder="Product, code, batch, unit, expiry or status" className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
            </label>
            {importRowSearch && <Button size="sm" variant="outline" aria-label="Clear import row filter" onClick={() => setImportRowSearch('')}>Clear</Button>}
            {importSearchTerm && <p className="w-full text-xs text-slate-500" role="status" data-testid="import-row-filter-summary">
              Showing {importTab === 'matched' ? filteredMatchedRows.length : importTab === 'new' ? filteredNewProductRows.length : filteredUnmatchedRows.length} of {importTab === 'matched' ? matchedRows.length : importTab === 'new' ? newProductRows.length : unmatchedRows.length} rows in this tab.
            </p>}
          </div>
          {importTab === 'matched' ? <div role="tabpanel" aria-label="Items already in the system">
            {matchedRows.length === 0 && !importSearchTerm ? <p className="rounded-lg border border-slate-200 p-4 text-sm text-slate-500">No imported rows currently match a product. Check the other tab to recheck or add products.</p> : <>
              <p className="text-sm text-slate-600 mb-2"><strong>{matchedRows.length}</strong> source row(s) match products. Edit any row to complete batch, expiry, received unit, quantity, supplier cost, or the product's selling price. Receipt is posted once for the complete delivery, not one row at a time.</p>
              {filteredMatchedRows.length === 0 ? <p className="rounded-lg border border-slate-200 p-4 text-sm text-slate-500" role="status">No rows in this tab match “{importRowSearch}”. Clear the search to see all {matchedRows.length} matched rows.</p> :
              <div className="max-h-[45vh] overflow-auto border border-slate-200 rounded-lg"><table className="pm-table"><thead><tr><th>Product</th><th>Batch</th><th>Expiry</th><th>Received in</th><th className="num">Quantity</th><th className="num">Cost / received unit (UGX)</th><th className="num">POS price / selling unit (UGX)</th><th>Status</th><th></th></tr></thead><tbody>
                {filteredMatchedRows.slice(0, 300).map((rowIndex) => {
                  const row = importDrafts[rowIndex];
                  return <tr key={rowIndex}><td className="font-medium">{matchedProducts[rowIndex]?.name || row?.name || '-'}</td><td>{row?.batch_no || '—'}</td><td>{row?.expiry_date || '—'}</td><td>{row?.unit || '—'}</td><td className="num">{row?.quantity === undefined ? '—' : formatNumber(row.quantity)}</td><td className="num">{row?.unit_cost === undefined ? '—' : formatUGX(row.unit_cost)}</td><td className="num">{row?.sell_price === undefined ? '—' : formatUGX(row.sell_price)}</td><td>{receivedImportRows[rowIndex] ? <Badge color="green">Received</Badge> : readyImportRows.includes(rowIndex) ? <Badge color="blue">Ready</Badge> : <span className="text-xs text-amber-800">Needs correction</span>}</td><td><Button size="sm" variant="ghost" onClick={() => setManualCorrectionRowIndex(rowIndex)}><Pencil size={13} /> Edit details</Button></td></tr>;
                })}
              </tbody></table></div>}
              {filteredMatchedRows.length > 300 && <p className="text-xs text-slate-500 mt-1">{importSearchTerm ? `Showing first 300 of ${filteredMatchedRows.length} matching rows.` : 'Showing first 300 rows.'}</p>}
            </>}
          </div> : importTab === 'new' ? <div role="tabpanel" aria-label="New products on receipt">
            {newProductRows.length === 0 && !importSearchTerm ? <p className="rounded-lg border border-slate-200 p-4 text-sm text-slate-500">No new products are linked to this purchase workbook.</p> : <>
              <p className="mb-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">These catalog records will be created together with the stock receipt after you confirm the complete delivery. No product or stock data is saved before that confirmation. Product details come from the New Products sheet.</p>
              {filteredNewProductRows.length === 0 ? <p className="rounded-lg border border-slate-200 p-4 text-sm text-slate-500" role="status">No rows in this tab match “{importRowSearch}”. Clear the search to see all {newProductRows.length} new-product rows.</p> : <div className="max-h-[45vh] overflow-auto border border-slate-200 rounded-lg"><table className="pm-table"><thead><tr><th>Product details</th><th>Product code / barcode</th><th>Units</th><th>Batch</th><th className="num">Quantity</th><th className="num">Cost / unit</th><th>Status</th></tr></thead><tbody>
                {filteredNewProductRows.slice(0, 300).map((rowIndex) => {
                  const row = importDrafts[rowIndex];
                  const product = row?.new_product;
                  return <tr key={rowIndex}><td className="font-medium">{product?.name || row?.name || '-'}{product?.strength && <div className="text-xs text-slate-500">{product.strength}{product.dosage_form ? ` · ${product.dosage_form}` : ''}{product.item_type ? ` · ${product.item_type}` : ''}</div>}</td><td>{product?.product_code || product?.barcode || '—'}</td><td>{product ? `${product.base_unit || '—'} · sell ${product.sell_unit || '—'} × ${product.sell_to_base ?? '—'} · buy ${product.purchase_unit || '—'} × ${product.purchase_to_base ?? '—'}` : '—'}</td><td>{row?.batch_no || '—'}{row?.expiry_date && <div className="text-xs text-slate-500">Expires {row.expiry_date}</div>}</td><td className="num">{row?.quantity === undefined ? '—' : formatNumber(row.quantity)}</td><td className="num">{row?.unit_cost === undefined ? '—' : formatUGX(row.unit_cost)}</td><td>{receivedImportRows[rowIndex] ? <Badge color="green">Received</Badge> : readyImportRows.includes(rowIndex) ? <Badge color="blue">Ready to create</Badge> : <span className="text-xs text-amber-800">Needs correction</span>}</td></tr>;
                })}
              </tbody></table></div>}
            </>}
          </div> : <div role="tabpanel" aria-label="Items not in the system">
            {unmatchedRows.length === 0 && !importSearchTerm ? <p className="rounded-lg border border-slate-200 p-4 text-sm text-slate-500">All imported products match products in the system.</p> : <>
              <p className="text-sm font-semibold text-amber-950">{unmatchedRows.length} item(s) need a product match, an in-system product entry, or complete details on the Excel template’s New Products sheet.</p>
              {filteredUnmatchedRows.length === 0 ? <p className="mt-2 rounded-lg border border-slate-200 p-4 text-sm text-slate-500" role="status">No rows in this tab match “{importRowSearch}”. Clear the search to see all {unmatchedRows.length} unmatched rows.</p> : <div className="mt-2 space-y-2">{filteredUnmatchedRows.slice(0, unmatchedLimit).map((rowIndex) => {
                const row = importDrafts[rowIndex];
                return <div key={rowIndex} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-sm">
                  <div className="min-w-[16rem] flex-1">
                    <Input label="Confirm or correct product name" aria-label={`Imported product name, row ${rowIndex + 2}`} value={row?.name || ''} onChange={(event) => updateImportDraft(rowIndex, 'name', event.target.value)} />
                    <div className="mt-1 text-xs text-slate-600">{row?.batch_no && <>Batch {row.batch_no} · </>}{row?.quantity !== undefined && <>{formatNumber(row.quantity)} {row.unit || ''}</>}{row?.unit_cost !== undefined && <> · Cost {formatUGX(row.unit_cost)}</>}</div>
                    <div className="mt-2 max-w-md"><ProductPicker products={prodList} value={null} onPick={(product) => matchImportProduct(rowIndex, product)} /></div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setManualCorrectionRowIndex(rowIndex)}><Pencil size={13} /> Complete row</Button>
                    {canCreateProducts && <Button size="sm" variant="outline" loading={loadingProductCategories} disabled={loadingProductCategories} onClick={() => void openMissingProductForm(rowIndex)}><Plus size={13} /> Add to Products</Button>}
                    <Button size="sm" variant="ghost" onClick={checkImportDrafts}>Recheck name</Button>
                    {!canCreateProducts && <span className="self-center text-xs text-slate-600">Your account needs Manage products &amp; stock permission to add this product.</span>}
                  </div>
                </div>;
              })}</div>}
              {filteredUnmatchedRows.length > unmatchedLimit && <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-500">Showing {unmatchedLimit.toLocaleString()} of {filteredUnmatchedRows.length.toLocaleString()} {importSearchTerm ? 'matching ' : ''}unmatched rows.</p><Button size="sm" variant="outline" onClick={() => setUnmatchedLimit((limit) => Math.min(limit + 200, filteredUnmatchedRows.length))}>Show 200 more unmatched rows</Button></div>}
              <p className="mt-2 text-xs text-amber-900">The original upload and extracted fields stay here while you match or correct these rows.</p>
            </>}
          </div>}
          {!allImportRowsReceived && !hasPreviouslyReceivedImportRows && readyToReceiveRows.length > 0 && <div className="mt-3 flex justify-end"><Button size="sm" variant="outline" data-testid="import-receive-whole-delivery-footer" loading={draftBusy} disabled={draftBusy || !supplierConfirmed || unresolvedImportRows.length > 0} title={!supplierConfirmed ? 'Choose and confirm the supplier first' : unresolvedImportRows.length ? 'Resolve or skip every row before receiving one complete delivery' : 'Posts every imported row together as one purchase and one payment transaction'} onClick={() => openImportReceipt()}>Receive entire delivery</Button></div>}
          {importPreview.length > 0 && <p className="mt-3 text-xs text-slate-600"><strong>{importPreview.length}</strong> valid purchase line(s) are ready. They remain draft-only until you add them to the purchase or select <strong>Receive entire delivery</strong>.</p>}
        </div>}
        {correctionRowIndex !== null && importDrafts[correctionRowIndex] && <Modal open onClose={() => { if (manualCorrectionRowIndex !== null) setManualCorrectionRowIndex(null); else setDismissedCorrectionRowIndex(correctionRowIndex); }} title={`Complete purchase row ${correctionRowIndex + 2}`} subtitle={importErrors.find((error) => error.startsWith(`Row ${correctionRowIndex + 2}`)) || 'Apply and save this row; other unresolved rows stay in the import.'} size="lg" footer={<><Button variant="secondary" onClick={() => { if (manualCorrectionRowIndex !== null) setManualCorrectionRowIndex(null); else setDismissedCorrectionRowIndex(correctionRowIndex); }}>Close</Button><Button variant="secondary" onClick={skipImportRow}>Skip row</Button><Button loading={draftBusy} disabled={draftBusy} onClick={() => void applyCorrectionAndSave()}><Save size={14} /> Apply correction &amp; save row</Button></>}>
          <div className="space-y-4">
            <section aria-label="Product and received quantity" className="rounded-xl border border-brand-100 bg-brand-50/30 p-4">
              <div className="mb-3 flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-800">1</span>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-semibold text-slate-900">Product and received quantity</h3>
                  <p className="mt-0.5 text-xs text-slate-600">Confirm the catalog item, then choose the invoice unit and quantity.</p>
                </div>
                {correctionProduct ? <Badge color="green">Product matched</Badge> : <Badge color="amber">Match required</Badge>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="Product name" value={importDrafts[correctionRowIndex].name || ''} onChange={(event) => updateImportDraft(correctionRowIndex, 'name', event.target.value)} />
                <Input label="Product code (optional)" value={importDrafts[correctionRowIndex].product_code || ''} onChange={(event) => updateImportDraft(correctionRowIndex, 'product_code', event.target.value)} />
                {correctionProduct && correctionUnitChoices.length > 0 ? <Select label="Received quantity unit" value={correctionSelectedUnit?.kind || ''} onChange={(event) => {
                  const choice = correctionUnitChoices.find((unit) => unit.kind === event.target.value);
                  if (choice) updateImportUnitChoice(correctionRowIndex, choice);
                }} required hint="Choose the unit printed on the supplier invoice. Its saved conversion determines stock units.">
                  <option value="">Choose a configured unit…</option>
                  {correctionUnitChoices.map((choice) => <option key={choice.kind} value={choice.kind}>{choice.kind === 'purchase' ? 'Purchase pack' : choice.kind === 'sell' ? 'Selling unit' : 'Smallest stock unit'} — {choice.name} ({formatNumber(choice.factor)} {choice.baseUnit})</option>)}
                </Select> : correctionProduct ? <div className="self-end rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">This product has no configured purchase, selling, or stock unit. Configure its units before importing.</div> : <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
                  <p>Match an existing product or add it to the catalog to load its saved quantity unit and pack conversion. Do not guess a stock conversion.</p>
                  <div className="mt-2"><ProductPicker products={prodList} value={null} onPick={(product) => matchImportProduct(correctionRowIndex, product)} autoFocus /></div>
                  {canCreateProducts
                    ? <Button size="sm" variant="outline" className="mt-2" loading={loadingProductCategories} disabled={loadingProductCategories} onClick={() => void openMissingProductForm(correctionRowIndex)}><Plus size={14} /> Add new product to Products</Button>
                    : <p className="mt-2 text-xs text-slate-500">Your account needs Manage products &amp; stock permission to add a product here.</p>}
                  <p className="mt-1 text-xs text-slate-500">The catalog entry is saved now; no stock is added until you receive the purchase.</p>
                </div>}
                <Input
                  label={correctionSelectedUnit ? `Quantity (${correctionSelectedUnit.name})` : 'Quantity'}
                  type="number"
                  min="0"
                  value={importDrafts[correctionRowIndex].quantity ?? ''}
                  hint={correctionSelectedUnit
                    ? `1 ${correctionSelectedUnit.name} = ${formatNumber(correctionSelectedUnit.factor)} ${correctionSelectedUnit.baseUnit}; received stock is recorded in ${correctionSelectedUnit.baseUnit}.`
                    : correctionProduct ? 'Choose the saved quantity unit above before receiving this row.' : 'Match a product to select its saved quantity unit.'}
                  onChange={(event) => updateImportDraft(correctionRowIndex, 'quantity', event.target.value)}
                />
              </div>
            </section>
            <section aria-label="Batch and date details" className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-700">2</span>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Batch and date details</h3>
                  <p className="mt-0.5 text-xs text-slate-600">Keep these values aligned with the supplier pack.</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="Batch / lot number" value={importDrafts[correctionRowIndex].batch_no || ''} onChange={(event) => updateImportDraft(correctionRowIndex, 'batch_no', event.target.value)} />
                <Input label="Manufacturing date" type="date" value={importDrafts[correctionRowIndex].manufacture_date || ''} onChange={(event) => updateImportDraft(correctionRowIndex, 'manufacture_date', event.target.value)} />
                <Input label="Expiry date" type="date" value={importDrafts[correctionRowIndex].expiry_date || ''} onChange={(event) => updateImportDraft(correctionRowIndex, 'expiry_date', event.target.value)} />
              </div>
            </section>
            <section aria-label="Supplier cost and selling price" className="rounded-xl border border-emerald-100 bg-emerald-50/40 p-4">
              <div className="mb-3 flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800">3</span>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Supplier cost and product selling price</h3>
                  <p className="mt-0.5 text-xs text-slate-600">Supplier cost uses the received unit; POS price uses the configured selling unit.</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={correctionSelectedUnit ? `Cost per ${correctionSelectedUnit.name} (UGX)` : 'Cost per received unit (UGX)'}
                  type="number"
                  min="0"
                  value={importDrafts[correctionRowIndex].unit_cost ?? ''}
                  hint="The supplier's cost for one unit selected above."
                  onChange={(event) => updateImportDraft(correctionRowIndex, 'unit_cost', event.target.value)}
                />
                <Input
                  label={correctionSellingUnit ? `Selling price per ${correctionSellingUnit} (UGX)` : 'Selling price (UGX)'}
                  type="number"
                  min="0"
                  value={importDrafts[correctionRowIndex].sell_price ?? ''}
                  disabled={!canPrice}
                  hint={canPrice ? 'Updates the POS price; leave blank to keep the current price.' : 'Price changes require administrator permission.'}
                  onChange={(event) => updateImportDraft(correctionRowIndex, 'sell_price', event.target.value)}
                />
              </div>
            </section>
          </div>
        </Modal>}
        {addProductRowIndex !== null && importDrafts[addProductRowIndex] && <ProductModal
          initialName={importDrafts[addProductRowIndex].name || ''}
          initialProduct={{
            base_unit: '',
            sell_unit: '',
            sell_to_base: 0,
            purchase_unit: PRODUCT_UNIT_OPTIONS.find((unit) => unit.toLowerCase() === String(importDrafts[addProductRowIndex].unit || '').trim().toLowerCase()) || '',
            purchase_to_base: 0,
          }}
          products={prodList}
          categories={productCategories}
          suppliers={supplierList}
          canViewCosts={hasPermission('can_view_costs')}
          canViewProfits={hasPermission('can_view_profits')}
          canConfigureEfris={isOwner}
          onCategoryAdded={(category) => setProductCategories((current) => [...current, category].sort((left, right) => left.name.localeCompare(right.name)))}
          onClose={() => setAddProductRowIndex(null)}
          onSaved={(product) => {
            if (!product) {
              toast('The product was saved, but its catalog record could not be loaded for this purchase row.', 'error');
              return;
            }
            const rowIndex = addProductRowIndex;
            setProdList((current) => [...current.filter((item) => item.id !== product.id), product].sort((left, right) => left.name.localeCompare(right.name)));
            matchImportProduct(rowIndex, product);
            if (manualCorrectionRowIndex !== rowIndex) setManualCorrectionRowIndex(rowIndex);
            setAddProductRowIndex(null);
          }}
        />}
      </div> : <div className="space-y-4">
        {edit ? <>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Select label="Supplier" required value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setSupplierConfirmed(!!e.target.value); }} disabled={later > 0} hint={later > 0 ? 'Fixed: supplier payments are allocated to this purchase' : undefined}><option value="">Choose…</option>{supplierList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
            <Input label="Supplier invoice / delivery note no." value={invoice} onChange={(e) => setInvoice(e.target.value)} />
            <Input label="Note" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3" data-testid="purchase-payment-management">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Select label="Payment state" value={editPaymentMode} onChange={(event) => {
                const next = event.target.value as ImportReceiptPaymentMode;
                setEditPaymentMode(next);
                if (next === 'unpaid') setPaid('0');
                else if (next === 'fully_paid') setPaid(String(Math.max(0, total - later)));
                else if (paidForDelivery >= total - 0.5) setPaid('');
              }}>
                <option value="unpaid" disabled={later > 0}>Unpaid</option>
                <option value="fully_paid">Fully paid</option>
                <option value="partial">Partially paid</option>
              </Select>
              {editPaymentMode === 'partial' && <Input label="Partial amount paid (UGX)" type="number" min="0" max={Math.max(0, total - later)} value={paid} onChange={(event) => setPaid(nonNeg(event.target.value))} hint={later > 0 ? `${formatUGX(later)} in later payments remains applied to this delivery.` : undefined} />}
              {editPaymentMode !== 'unpaid' && <Select label="Paid by" value={method} onChange={(event) => setMethod(event.target.value)}><option value="cash">{PAYMENT_LABELS.cash}</option><option value="mobile_money">{PAYMENT_LABELS.mobile_money}</option><option value="bank">{PAYMENT_LABELS.bank}</option></Select>}
            </div>
            <p className="text-sm text-slate-700" role="status" data-testid="purchase-payment-summary">Delivery total <strong>{formatUGX(total)}</strong> · Paid <strong>{formatUGX(paidForDelivery)}</strong> · Balance due <strong>{formatUGX(Math.max(0, total - paidForDelivery))}</strong></p>
          </div>
        </> : <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Select label="Supplier" required value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setSupplierConfirmed(!!e.target.value); }} className="col-span-2 md:col-span-1"><option value="">Choose…</option>{supplierList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
          <Input label="Supplier invoice / delivery note no." value={invoice} onChange={(e) => setInvoice(e.target.value)} />
          <Input label="Amount paid now (UGX)" type="number" min="0" value={paid} disabled={method === 'credit'} onChange={(e) => setPaid(nonNeg(e.target.value))} hint={method === 'credit' ? 'Nothing is paid now; the full amount is added to the supplier balance.' : <button type="button" className="text-brand-700 hover:underline" onClick={() => setPaid(String(Math.max(0, total - later)))}>Fill in full amount</button>} />
          <Select label="Paid by" value={method} onChange={(e) => { const next = e.target.value; setMethod(next); if (next === 'credit') setPaid('0'); }}><option value="cash">{PAYMENT_LABELS.cash}</option><option value="mobile_money">{PAYMENT_LABELS.mobile_money}</option><option value="bank">{PAYMENT_LABELS.bank}</option><option value="credit">{PAYMENT_LABELS.credit}</option></Select>
          <Input label="Note" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-slate-600">{used.length} line{used.length === 1 ? '' : 's'} · total <strong className="tabular text-slate-900">{formatUGX(total)}</strong></span>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="outline" onClick={openImport}><Upload size={14} /> Import items</Button>
            {used.length > 1 && <span className="flex gap-1">{folded < used.length && <Button size="sm" variant="ghost" onClick={() => setLines((ls) => ls.map((l) => (l.product && !problems(l) ? { ...l, collapsed: true } : l)))}><ChevronUp size={13} /> Fold finished lines</Button>}{folded > 0 && <Button size="sm" variant="ghost" onClick={() => setLines((ls) => ls.map((l) => ({ ...l, collapsed: false })))}><ChevronDown size={13} /> Open all lines</Button>}</span>}
          </div>
        </div>
        {importMessage && <p className="text-sm text-green-800 bg-green-50 rounded-lg px-3 py-2" role="status">{importMessage}</p>}
        <div className="space-y-2">
          {lines.map((l, i) => {
            const prob = l.product ? problems(l) : null; const warn = marginWarn(l); const f = factorOf(l.product, l.unit, l);
            const remove = () => setLines((ls) => ls.filter((x) => x.id !== l.id));
            if (l.collapsed && l.product) return (
              /* A finished line, folded into one summary row so the next entries have room. */
              <div key={l.id} className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" data-testid="purchase-line-summary">
                <button type="button" onClick={() => setOpen(l.id)} className="flex-1 min-w-[16rem] text-left flex flex-wrap items-center gap-x-3 gap-y-0.5" title="Click to change this line">
                  <span className="text-xs font-semibold text-slate-500 w-5">{i + 1}.</span>
                  <span className="font-medium text-slate-900">{l.product.name}{l.product.strength && !l.product.name.includes(l.product.strength) ? ` ${l.product.strength}` : ''}</span>
                  {tracksBatch(l.product) && l.batch_no && <span className="text-slate-600">Batch <strong className="font-medium">{l.batch_no}</strong></span>}
                  {tracksExpiry(l.product) && l.expiry_date && <span className="text-slate-600">Exp {formatDate(l.expiry_date)}</span>}
                  <span className="text-slate-600 tabular">{formatNumber(Number(l.quantity))} {unitName(l.product, l.unit, l)} × {formatMoney(Number(l.unit_cost))}{f > 1 ? <span className="text-slate-400"> ({formatNumber(Number(l.quantity) * f)} {l.product.base_unit})</span> : null}</span>
                  {warn && <span className="text-amber-700 text-xs inline-flex items-center gap-1"><AlertTriangle size={12} /> below cost</span>}
                </button>
                <span className="font-semibold tabular text-slate-900">{formatUGX(lineTotal(l))}</span>
                <span className="flex items-center"><Button size="sm" variant="ghost" onClick={() => setOpen(l.id)} aria-label={`Change line ${i + 1}`}><Pencil size={13} /> Edit</Button>{lines.length > 1 && <Button size="sm" variant="ghost" onClick={remove} aria-label={`Remove line ${i + 1}`}><Trash2 size={13} /></Button>}</span>
              </div>
            );
            return (
              <div key={l.id} data-purchase-line={l.id} className="rounded-xl border border-brand-200 p-3 shadow-sm scroll-mt-4">
                <div className="flex items-center justify-between mb-2"><span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Line {i + 1}</span><span className="flex items-center gap-1">{l.product && !prob && <Button size="sm" variant="outline" onClick={() => setLines((ls) => ls.map((x) => (x.id === l.id ? { ...x, collapsed: true } : x)))}><ChevronUp size={13} /> Done</Button>}{lines.length > 1 && <Button size="sm" variant="ghost" onClick={remove}><Trash2 size={13} /> Remove</Button>}</span></div>
                <div className="grid grid-cols-2 md:grid-cols-12 gap-2.5 items-start">
                  <div className="col-span-2 md:col-span-4"><label className="block text-[0.8rem] font-medium text-slate-700 mb-1">Product</label><ProductPicker products={prodList} value={l.product} onPick={(p) => pick(l, p)} autoFocus={l.id === focusId} /></div>
                  {l.product && tracksBatch(l.product) && <Input label="Batch / lot no." required value={l.batch_no} onChange={(e) => upd(l.id, { batch_no: e.target.value })} className="md:col-span-2" />}
                  {l.product && tracksManufactureDate(l.product) && <Input label="Manufacturing date" type="date" required value={l.manufacture_date} max={todayKey()} onChange={(e) => upd(l.id, { manufacture_date: e.target.value })} className="md:col-span-2" />}
                  {l.product && tracksExpiry(l.product) && <Input label="Expiry date" type="date" required value={l.expiry_date} min={l.original_expiry && l.original_expiry < todayKey() ? undefined : todayKey()} onChange={(e) => upd(l.id, { expiry_date: e.target.value })} className="md:col-span-2" />}
                  <div className="col-span-2 md:col-span-12 mt-1 flex flex-wrap items-center justify-between gap-1 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs">
                    <span className="font-semibold uppercase tracking-wide text-blue-900">Supplier delivery</span>
                    <span className="text-blue-800">Quantity and cost are per the selected received unit.</span>
                  </div>
                  <Select label="Received in" value={l.unit} disabled={!l.product} onChange={(e) => { const u = e.target.value as UnitKind; const p = l.product; upd(l.id, { unit: u, unit_cost: p?.purchase_price ? String(Math.round(Number(p.purchase_price) * factorOf(p, u, l))) : l.unit_cost }); }} className="md:col-span-2">
                    {l.product ? [...new Map(([...(l.unit === 'saved' ? ['saved'] : []), 'purchase', 'sell', 'base'] as UnitKind[]).map((u) => [unitName(l.product, u, l) + factorOf(l.product, u, l), u])).values()].map((u) => <option key={u} value={u}>{unitName(l.product, u, l)} ({formatNumber(factorOf(l.product, u, l))} {l.product!.base_unit})</option>) : <option>-</option>}
                  </Select>
                  <Input label={`Quantity (${unitName(l.product, l.unit, l) || 'units'})`} type="number" min="0" value={l.quantity} onChange={(e) => upd(l.id, { quantity: nonNeg(e.target.value) })} className="md:col-span-2" hint={l.product && Number(l.quantity) > 0 ? `= ${formatNumber(Number(l.quantity) * f)} ${l.product.base_unit}s` : undefined} />
                  <Input label={`Cost per ${unitName(l.product, l.unit, l) || 'unit'} (UGX)`} type="number" min="0" value={l.unit_cost} onChange={(e) => upd(l.id, { unit_cost: nonNeg(e.target.value) })} className="md:col-span-2" hint={l.product && Number(l.unit_cost) > 0 && f > 1 ? `${formatUGX(Number(l.unit_cost) / f)} per ${l.product.base_unit}` : undefined} />
                  <div className="col-span-2 md:col-span-12 mt-1 flex flex-wrap items-center justify-between gap-1 rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs">
                    <span className="font-semibold uppercase tracking-wide text-emerald-900">POS selling price</span>
                    <span className="text-emerald-800">Optional update, per the configured selling unit.</span>
                  </div>
                  <Input label={`Selling price per ${l.product?.sell_unit || 'sell unit'} (UGX)`} type="number" min="0" value={l.sell_price} disabled={!canPrice} onChange={(e) => upd(l.id, { sell_price: nonNeg(e.target.value) })} className="md:col-span-3" hint={canPrice ? 'Updates the POS price; leave the current value to keep it unchanged.' : 'Price changes require administrator permission.'} />
                  <div className="md:col-span-9 text-right self-end pb-2"><div className="text-[0.7rem] text-slate-500">Line total</div><div className="font-semibold tabular">{formatUGX(lineTotal(l))}</div></div>
                </div>
                {l.product && <PackUnits line={l} onUnit={(u, saved) => { const p = l.product!; const f2 = u === 'saved' ? saved!.factor : factorOf(p, u); upd(l.id, { unit: u, saved: u === 'saved' ? saved : l.saved, unit_cost: p.purchase_price ? String(Math.round(Number(p.purchase_price) * f2)) : l.unit_cost && Number(l.unit_cost) > 0 ? String(Math.round((Number(l.unit_cost) / f) * f2)) : l.unit_cost }); }} onPackChanged={(next) => {
                  // Everything that depends on the pack sizes follows: cost per pack, selling price per selling pack, every line of this product.
                  const old = l.product!;
                  setProdList((ps) => ps.map((p) => (p.id === next.id ? next : p)));
                  setLines((ls) => ls.map((x) => {
                    if (x.product?.id !== next.id) return x;
                    const oldF = factorOf(old, x.unit, x); const newF = factorOf(next, x.unit, x);
                    const ks = (Number(next.sell_to_base) || 1) / (Number(old.sell_to_base) || 1);
                    return { ...x, product: next, unit_cost: x.unit_cost !== '' && oldF ? String(Math.round((Number(x.unit_cost) / oldF) * newF * 100) / 100) : x.unit_cost, sell_price: x.sell_price !== '' ? String(Math.round(Number(x.sell_price) * ks * 100) / 100) : x.sell_price };
                  }));
                }} />}
                {(prob || warn) && <div className="mt-2 text-xs flex items-center gap-1.5 text-amber-800"><AlertTriangle size={13} /> {prob || warn}</div>}
              </div>
            );
          })}
        </div>
        <Button variant="outline" onClick={addLine}><Plus size={14} /> Add another line</Button>
      </div>}
    </Modal>
    {importReceiptRequest && <Modal
      open
      onClose={() => setImportReceiptRequest(null)}
      title="Receive imported delivery?"
      subtitle={`${importReceiptRequest.rowIndexes.length} item(s) · ${importReceiptRequest.rowIndexes.slice(0, 3).map((index) => importDrafts[index]?.name || `row ${index + 2}`).join(', ')}${importReceiptRequest.rowIndexes.length > 3 ? ` and ${importReceiptRequest.rowIndexes.length - 3} more` : ''}`}
      size="md"
      footer={<>
        <Button variant="secondary" onClick={() => setImportReceiptRequest(null)}>Cancel</Button>
        <Button
          loading={draftBusy}
          disabled={draftBusy || !!importReceiptPaymentError || importReceiptTotal <= 0}
          data-testid="import-receipt-confirm"
          onClick={() => void receiveImportRows()}
        >Receive delivery</Button>
      </>}
    >
      <div className="space-y-4" data-testid="bulk-import-receipt-payment">
        <div className="grid grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
          <div><div className="text-xs text-slate-500">Receipt total</div><strong className="tabular" data-testid="import-receipt-total">{formatUGX(importReceiptTotal)}</strong></div>
          <div><div className="text-xs text-slate-500">Paid now</div><strong className="tabular" data-testid="import-receipt-paid">{formatUGX(importReceiptPaidAmount)}</strong></div>
          <div><div className="text-xs text-slate-500">Balance due</div><strong className="tabular" data-testid="import-receipt-balance">{formatUGX(Math.max(0, importReceiptTotal - importReceiptPaidAmount))}</strong></div>
        </div>
        <Select
          label="Payment state"
          value={importReceiptPaymentMode}
          data-testid="import-receipt-payment-mode"
          onChange={(event) => setImportReceiptPaymentMode(event.target.value as ImportReceiptPaymentMode)}
        >
          <option value="unpaid">Unpaid</option>
          <option value="fully_paid">Fully paid</option>
          <option value="partial">Partially paid</option>
        </Select>
        {importReceiptPaymentMode === 'partial' && <Input
          label="Partial amount paid (UGX)"
          type="number"
          min="0.01"
          step="0.01"
          max={importReceiptTotal}
          required
          data-testid="import-receipt-partial-paid"
          value={importReceiptPartialPaid}
          onChange={(event) => setImportReceiptPartialPaid(event.target.value)}
        />}
        {importReceiptPaymentMode !== 'unpaid' && <Select
          label="Paid by"
          value={importReceiptPaymentMethod}
          data-testid="import-receipt-payment-method"
          onChange={(event) => setImportReceiptPaymentMethod(event.target.value)}
        >
          <option value="cash">{PAYMENT_LABELS.cash}</option>
          <option value="mobile_money">{PAYMENT_LABELS.mobile_money}</option>
          <option value="bank">{PAYMENT_LABELS.bank}</option>
        </Select>}
        {importReceiptPaymentError && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert" data-testid="import-receipt-payment-error">{importReceiptPaymentError}</p>}
        {importMessageIsError && importMessage && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{importMessage}</p>}
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">Confirming posts stock, supplier balance, and accounting together. Canceling this dialog records no receipt or payment.</p>
      </div>
    </Modal>}
    {supplierCreateOpen && <SupplierModal
      compact
      initialSupplier={{ name: supplierDetection?.candidateName || '', email: supplierDetection?.candidateEmail || '', phone: supplierDetection?.candidatePhone || '', credit_days: 30 }}
      showBalance={false}
      onClose={() => setSupplierCreateOpen(false)}
      onSaved={(saved) => {
        setSupplierCreateOpen(false);
        if (!saved) { showImportError('Supplier was saved, but its details could not be reloaded. Refresh suppliers and select it before receiving stock.'); return; }
        setSupplierList((list) => [...list.filter((supplier) => supplier.id !== saved.id), saved]);
        setSupplierId(saved.id);
        setSupplierConfirmed(true);
        setImportMessage(`Supplier ${saved.name} added and confirmed. The import remains open; stock and balances are unchanged until Receive stock.`);
        toast(`Supplier ${saved.name} added and confirmed.`, 'success');
      }}
    />}
    </>
  );
}

/* Pack units of the product on a receive-stock line: the units set in Products (purchase pack,
 * selling pack, loose units), another pack for this delivery only, and changing the product's
 * pack sizes (saved to the product; prices per pack adjust so the price per unit stays the same). */
function PackUnits({ line, onUnit, onPackChanged }: { line: Line; onUnit: (u: UnitKind, saved?: { name: string; factor: number }) => void; onPackChanged: (p: Product) => void }) {
  const p = line.product!;
  const [mode, setMode] = useState<'none' | 'other' | 'change'>('none');
  const [other, setOther] = useState({ name: 'carton', size: '' });
  const [pack, setPack] = useState({ purchase_unit: p.purchase_unit, purchase_to_base: String(p.purchase_to_base || 1), sell_unit: p.sell_unit, sell_to_base: String(p.sell_to_base || 1) });
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPack({ purchase_unit: p.purchase_unit, purchase_to_base: String(p.purchase_to_base || 1), sell_unit: p.sell_unit, sell_to_base: String(p.sell_to_base || 1) }); }, [p.id, p.purchase_unit, p.purchase_to_base, p.sell_unit, p.sell_to_base]);
  const base = p.base_unit;
  const chips: { u: UnitKind; label: string; key: string }[] = [];
  const seen = new Set<string>();
  const add = (u: UnitKind, label: string) => { const k = unitName(p, u, line) + factorOf(p, u, line); if (seen.has(k)) return; seen.add(k); chips.push({ u, label, key: k }); };
  add('purchase', `${p.purchase_unit} of ${formatNumber(Number(p.purchase_to_base) || 1)} ${base}`);
  if ((Number(p.sell_to_base) || 1) > 1) add('sell', `${p.sell_unit} of ${formatNumber(Number(p.sell_to_base))} ${base}`);
  add('base', `${base} (loose)`);
  if (line.unit === 'saved' && line.saved) add('saved', `${line.saved.name} of ${formatNumber(line.saved.factor)} ${base}`);
  const active = unitName(p, line.unit, line) + factorOf(p, line.unit, line);
  const applyOther = () => { const n = Number(other.size); if (!other.name.trim() || !(n > 0)) { toast(`Enter the pack name and how many ${base}s are in it.`, 'error'); return; } onUnit('saved', { name: other.name.trim().toLowerCase(), factor: n }); setMode('none'); };
  const savePack = async () => {
    const pb = Number(pack.purchase_to_base); const sb = Number(pack.sell_to_base);
    if (!(pb > 0) || !(sb > 0)) { toast('Units per pack must be more than 0.', 'error'); return; }
    if (sb > pb) { toast(`A ${pack.sell_unit} cannot hold more ${base}s than a ${pack.purchase_unit}.`, 'error'); return; }
    setBusy(true);
    const r = await localDb.rpc('update_pack_units', { p_product_id: p.id, p_purchase_unit: pack.purchase_unit, p_purchase_to_base: pb, p_sell_unit: pack.sell_unit, p_sell_to_base: sb });
    setBusy(false);
    if (r.error) { toast(r.error.message, 'error'); return; }
    const next = { ...p, ...(r.data || {}) } as Product;
    onPackChanged(next); setMode('none');
    toast(`${p.name}: pack units saved, prices adjusted.`, 'success');
  };
  return (
    <div className="mt-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs" data-testid="pack-units">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-slate-500 mr-1">Pack units:</span>
        {chips.map((c) => <button key={c.key} type="button" onClick={() => onUnit(c.u, c.u === 'saved' ? line.saved : undefined)} className={`rounded-full border px-2.5 py-0.5 ${active === c.key ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-slate-300 text-slate-700 hover:border-brand-400'}`}>{c.label}</button>)}
        <button type="button" onClick={() => setMode(mode === 'other' ? 'none' : 'other')} className="rounded-full border border-dashed border-slate-400 px-2.5 py-0.5 text-slate-600 hover:border-brand-500">+ Other pack</button>
        <button type="button" onClick={() => setMode(mode === 'change' ? 'none' : 'change')} className="ml-auto text-brand-700 hover:underline">Change pack sizes…</button>
      </div>
      {mode === 'other' && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-0.5"><span className="text-slate-600">Pack name</span><input list="pm-pack-units" value={other.name} onChange={(e) => setOther({ ...other, name: e.target.value })} className="w-32 rounded-md border border-slate-300 px-2 py-1" /></label>
          <label className="flex flex-col gap-0.5"><span className="text-slate-600">{base}s in one</span><input type="number" min="0" value={other.size} onChange={(e) => setOther({ ...other, size: nonNeg(e.target.value) })} className="w-28 rounded-md border border-slate-300 px-2 py-1" /></label>
          <Button size="sm" onClick={applyOther}>Use for this line</Button>
          <span className="text-slate-500">This delivery only.</span>
        </div>
      )}
      {mode === 'change' && (
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-0.5"><span className="text-slate-600">Purchase pack</span><input list="pm-pack-units" value={pack.purchase_unit} onChange={(e) => setPack({ ...pack, purchase_unit: e.target.value })} className="w-28 rounded-md border border-slate-300 px-2 py-1" aria-label="Purchase pack" /></label>
            <label className="flex flex-col gap-0.5"><span className="text-slate-600">{base}s per {pack.purchase_unit || 'pack'}</span><input type="number" min="0" value={pack.purchase_to_base} onChange={(e) => setPack({ ...pack, purchase_to_base: nonNeg(e.target.value) })} className="w-24 rounded-md border border-slate-300 px-2 py-1" aria-label="Units per purchase pack" /></label>
            <label className="flex flex-col gap-0.5"><span className="text-slate-600">Selling pack</span><input list="pm-pack-units" value={pack.sell_unit} onChange={(e) => setPack({ ...pack, sell_unit: e.target.value })} className="w-28 rounded-md border border-slate-300 px-2 py-1" aria-label="Selling pack" /></label>
            <label className="flex flex-col gap-0.5"><span className="text-slate-600">{base}s per {pack.sell_unit || 'pack'}</span><input type="number" min="0" value={pack.sell_to_base} onChange={(e) => setPack({ ...pack, sell_to_base: nonNeg(e.target.value) })} className="w-24 rounded-md border border-slate-300 px-2 py-1" aria-label="Units per selling pack" /></label>
            <Button size="sm" loading={busy} onClick={() => void savePack()}>Save pack units</Button>
            <Button size="sm" variant="ghost" onClick={() => setMode('none')}>Cancel</Button>
          </div>
          <p className="text-slate-500">Saved to the product. Stock is not changed. Pack prices adjust; price per {base} stays the same.</p>
        </div>
      )}
      <datalist id="pm-pack-units">{PACK_UNITS.map((u) => <option key={u} value={u} />)}</datalist>
    </div>
  );
}

function ViewPurchase({ purchase, onClose, onEdit }: { purchase: Purchase; onClose: () => void; onEdit?: () => void }) {
  const [items, setItems] = useState<any[] | null>(null);
  useEffect(() => { void localDb.from('purchase_items').select('*, product:products(name, base_unit)').eq('purchase_id', purchase.id).then(({ data }) => setItems(data || [])); }, [purchase.id]);
  const cols: ExportColumn[] = [{ key: 'product', label: 'Product', value: (r) => r.product?.name }, { key: 'batch_no', label: 'Batch' }, { key: 'manufacture_date', label: displayLabel('Manufactured', 'Mfg'), type: 'date' }, { key: 'expiry_date', label: 'Expiry', type: 'date' }, { key: 'quantity_purchase', label: displayLabel('Quantity', 'Qty'), type: 'number' }, { key: 'unit', label: 'Unit' }, { key: 'unit_cost', label: 'Unit cost', type: 'money' }, { key: 'line_total', label: 'Total', type: 'money', total: true }];
  const purchaseExportMenu = <ExportMenu baseName={`purchase-${purchase.reference}`} columns={cols} rows={items || []} placement="responsive-side" options={{ title: `Goods Received Note ${purchase.reference}`, subtitle: `Supplier: ${purchase.supplier?.name || ''}${purchase.invoice_no ? ` · Invoice ${purchase.invoice_no}` : ''} · ${formatDate(purchase.created_at)}`, summary: [{ label: 'Total', value: formatUGX(purchase.total) }, { label: 'Paid', value: formatUGX(purchase.paid) }, { label: 'Balance', value: formatUGX(purchase.balance) }] }} />;
  return (
    <Modal open onClose={onClose} title={`Purchase ${purchase.reference}`} subtitle={`${purchase.supplier?.name || ''} · ${formatDate(purchase.created_at)}${purchase.invoice_no ? ` · Invoice ${purchase.invoice_no}` : ''}`} size="xl" footer={<>{onEdit && <Button variant="outline" onClick={onEdit}><Pencil size={14} /> Manage payment & edit lines</Button>}<Button onClick={onClose}>Close</Button></>}>
      {items === null ? <Loading /> : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]" data-testid="purchase-detail-layout">
          <aside className="order-first rounded-xl border border-slate-200 bg-slate-50 p-3 lg:col-start-2 lg:row-start-1" data-testid="purchase-export-panel">
            <h4 className="text-sm font-semibold text-slate-800">Download / print</h4>
            <p className="mt-1 text-xs text-slate-500">Choose a format for this delivery.</p>
            <div className="mt-2 flex justify-end">{purchaseExportMenu}</div>
          </aside>
          <div className="min-w-0 lg:col-start-1 lg:row-start-1">
            <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Product</th><th>Batch</th><th>Manufactured</th><th>Expiry</th><th className="num">Quantity</th><th className="num">Unit cost</th><th className="num">Sell price</th><th className="num">Total</th></tr></thead>
              <tbody>{items.map((it) => <tr key={it.id}><td className="font-medium">{it.product?.name}</td><td>{it.batch_no}</td><td>{formatDate(it.manufacture_date)}</td><td>{formatDate(it.expiry_date)}</td><td className="num">{formatNumber(it.quantity_purchase)} {it.unit}</td><td className="num">{it.unit_cost != null ? formatMoney(it.unit_cost) : '-'}</td><td className="num">{it.sell_price ? formatMoney(it.sell_price) : '-'}</td><td className="num">{it.line_total != null ? formatMoney(it.line_total) : '-'}</td></tr>)}</tbody>
              <tfoot><tr><td colSpan={7}>Total</td><td className="num">{formatMoney(purchase.total)}</td></tr></tfoot></table></div>
            <div className="mt-3 flex justify-end gap-6 text-sm"><span>Paid: <strong>{formatUGX(purchase.paid)}</strong>{purchase.payment_method ? ` (${PAYMENT_LABELS[purchase.payment_method] || purchase.payment_method})` : ''}</span><span>Balance: <strong className="text-amber-700">{formatUGX(purchase.balance)}</strong></span></div>
            {purchase.notes && <p className="text-sm text-slate-600 mt-2">Note: {purchase.notes}</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}
