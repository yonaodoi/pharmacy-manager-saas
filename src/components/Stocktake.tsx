import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { localDb, formatUGX, formatNumber, formatDate, formatDateTime, daysUntil, createUuid } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { Product, Batch, Category, Supplier, Stocktake as StocktakeType, StocktakeItemRow, StocktakeStatus, StocktakePOSAdjustment, tracksExpiry, tracksBatch, tracksManufactureDate } from '@/lib/types';
import { ArchiveRecordAction } from '@/components/ArchiveRecords';
import { activeRecords } from '@/lib/recordArchive';
import { Button, Card, Textarea, Modal, Badge, PageHeader, EmptyState, ExportMenu, StatPill, toast, confirmDialog, CollapsibleSection, Input } from '@/components/ui';
import { ExportColumn } from '@/lib/exports';
import { stocktakePriceValues } from '@/lib/stocktakeReport';
import { takeAuditTarget } from '@/lib/auditTarget';
import { readLocalJson, writeLocalJson } from '@/lib/offlineStorage';
import { reconcileStocktakeDraft, StocktakeDraftItem } from '@/lib/stocktakeDraft';
import * as XLSX from 'xlsx';
import { buildStocktakeWorkbook, parseStocktakeWorkbook, StocktakeWorkbookImport } from '@/lib/stocktakeWorkbook';
import { readStocktakeDocument } from '@/lib/stocktakeDocumentImport';
import { downloadWorkbookWithDropdowns } from '@/lib/workbookDropdowns';
import { PRODUCT_UNIT_OPTIONS } from '@/lib/productOptions';
import { Plus, ClipboardList, ArrowLeft, Search, Check, ChevronDown, X, Edit2, Lock, CheckCircle2, Package, Save, ShoppingCart, FileSpreadsheet, Upload } from 'lucide-react';
import { ProductModal } from '@/components/Products';

type ProductWithStock = Product & { system_stock: number; batch_count: number };

const blankFieldClass = (isBlank: boolean, isTarget = false) =>
  isBlank
    ? isTarget
      ? 'border-indigo-600 bg-indigo-50 ring-2 ring-indigo-100'
      : 'border-indigo-300 bg-indigo-50/60'
    : 'border-slate-300 bg-white';

const fieldHint = (required: boolean) =>
  required
    ? 'Required field — enter a value before saving this section.'
    : 'Optional field — enter N/A or leave it blank and use the skip option.';

function StocktakeUnitField({ label, value, onChange, field, optional = false, targetField = '' }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  field?: string;
  optional?: boolean;
  targetField?: string;
}) {
  const normalizedValue = String(value || '').trim().toLowerCase();
  const initialCustom = normalizedValue !== '' && !PRODUCT_UNIT_OPTIONS.some((option) => option.toLowerCase() === normalizedValue);
  const [custom, setCustom] = useState(initialCustom);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  useEffect(() => {
    setCustom(normalizedValue !== '' && !PRODUCT_UNIT_OPTIONS.some((option) => option.toLowerCase() === normalizedValue));
  }, [normalizedValue]);
  const filtered = PRODUCT_UNIT_OPTIONS.filter((option) => option.toLowerCase().includes(search.trim().toLowerCase()));
  const normalizeValue = (option: string) => option.trim().toLowerCase();
  return (
    <div ref={ref} className="relative space-y-2">
      <div className="mb-1 flex items-center gap-1.5">
        <label className="block text-[0.8rem] font-medium text-slate-700" title={fieldHint(!optional)}>
          {label}{optional ? '' : <span className="ml-0.5 text-red-600" title={fieldHint(true)}>*</span>}
        </label>
        {optional && <span className="text-[0.65rem] text-slate-400" title={fieldHint(false)}>Optional</span>}
      </div>
      <button
        type="button"
        data-import-field={field}
        onClick={() => setOpen((current) => !current)}
        title={fieldHint(!optional)}
        className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm text-slate-800 shadow-sm transition hover:border-indigo-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 ${blankFieldClass(normalizedValue === '' || custom, targetField === field)}`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span>{custom ? 'Other — enter your own unit' : value || 'Choose a unit…'}</span>
        <ChevronDown size={16} className={`text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              autoFocus
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search units"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <div className="max-h-48 overflow-y-auto p-1" role="listbox">
            {filtered.map((option) => (
              <button
                key={option}
                type="button"
                role="option"
                aria-selected={normalizeValue(option) === normalizedValue}
                onClick={() => { setCustom(false); onChange(option); setOpen(false); setSearch(''); }}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-indigo-50 hover:text-indigo-800"
              >
                <span>{option}</span>
                {normalizeValue(option) === normalizedValue && <Check size={15} className="text-indigo-600" />}
              </button>
            ))}
            {filtered.length === 0 && <div className="px-3 py-2 text-xs text-slate-500">No standard unit matches</div>}
            <button
              type="button"
              role="option"
              onClick={() => { setCustom(true); setOpen(false); setSearch(''); }}
              className="mt-1 flex w-full items-center justify-between rounded-lg border-t border-slate-100 px-3 py-2 text-left text-sm text-indigo-700 hover:bg-indigo-50"
            >
              <span>Other — enter your own unit</span>
              <Plus size={15} />
            </button>
          </div>
        </div>
      )}
      {custom && (
        <Input
          label={`Other ${label.toLowerCase()}`}
          value={value || ''}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Type the unit you use"
          title={fieldHint(!optional)}
          inputClassName={blankFieldClass(String(value || '').trim() === '', targetField === field)}
          data-import-field={field}
          required
        />
      )}
    </div>
  );
}

function stocktakeWorkbookImportId(stocktakeId: string, contents: ArrayBuffer) {
  let first = 0xdeadbeef ^ stocktakeId.length;
  let second = 0x41c6ce57 ^ stocktakeId.length;
  let third = 0xc0decafe ^ stocktakeId.length;
  let fourth = 0x12345678 ^ stocktakeId.length;
  const mix = (value: number) => {
    first = Math.imul(first ^ value, 2654435761);
    second = Math.imul(second ^ value, 1597334677);
    third = Math.imul(third ^ value, 2246822507);
    fourth = Math.imul(fourth ^ value, 3266489909);
  };
  for (let index = 0; index < stocktakeId.length; index += 1) mix(stocktakeId.charCodeAt(index));
  mix(0);
  for (const value of new Uint8Array(contents)) mix(value);
  const finalize = (value: number) => {
    let result = Math.imul(value ^ (value >>> 16), 2246822507);
    result = Math.imul(result ^ (result >>> 13), 3266489909);
    return (result ^ (result >>> 16)) >>> 0;
  };
  const hex = [first, second, third, fourth]
    .map((value) => finalize(value).toString(16).padStart(8, '0'))
    .join('')
    .split('');
  hex[12] = '4';
  hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  const value = hex.join('');
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

export function Stocktake({ onAdjustInPOS, resumeStocktakeId, onResumeHandled }: {
  onAdjustInPOS?: (request: StocktakePOSAdjustment) => void;
  resumeStocktakeId?: string | null;
  onResumeHandled?: () => void;
} = {}) {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('can_create_stocktake');
  const canExport = hasPermission('can_export_reports');
  const [rows, setRows] = useState<StocktakeType[]>([]);
  const [itemCounts, setItemCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<StocktakeType | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [recordSearch, setRecordSearch] = useState('');
  const [recordStatus, setRecordStatus] = useState<'all' | StocktakeStatus>('all');

  const load = async () => {
    setLoading(true);
    const { data } = await localDb.from('stocktakes').select('*').order('created_at', { ascending: false });
    setRows(activeRecords((data || []) as StocktakeType[]));

    const ids = activeRecords(data || []).map((s: any) => s.id);
    if (ids.length > 0) {
      const { data: items } = await localDb.from('stocktake_items').select('stocktake_id, counted_qty').in('stocktake_id', ids);
      const countMap: Record<string, number> = {};
      (items || []).forEach((it: any) => {
        if (it.counted_qty !== null && it.counted_qty !== undefined) {
          countMap[it.stocktake_id] = (countMap[it.stocktake_id] || 0) + 1;
        }
      });
      setItemCounts(countMap);
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (loading) return;
    const target = takeAuditTarget('stocktake');
    if (!target) return;
    void (async () => {
      let stocktakeId = target.entity_id || '';
      if (target.entity === 'stocktake_items' && stocktakeId) {
        const { data, error } = await localDb.from('stocktake_items').select('stocktake_id').eq('id', stocktakeId).maybeSingle();
        if (error) { toast(error.message, 'error'); return; }
        stocktakeId = data?.stocktake_id || '';
      }
      const stocktake = rows.find((s) => s.id === stocktakeId);
      if (!stocktake) { toast('The stocktake from this audit entry is no longer available.', 'error'); return; }
      setDetail(stocktake);
    })();
  }, [loading, rows]);
  useEffect(() => {
    if (loading || !resumeStocktakeId) return;
    const stocktake = rows.find((row) => row.id === resumeStocktakeId);
    if (!stocktake) {
      toast('The stocktake you returned to is no longer available.', 'error');
      onResumeHandled?.();
      return;
    }
    setDetail(stocktake);
    onResumeHandled?.();
  }, [loading, rows, resumeStocktakeId, onResumeHandled]);

  const statusBadge = (st: StocktakeStatus) => {
    const map: Record<StocktakeStatus, { color: 'gray' | 'amber' | 'green' | 'red'; label: string }> = {
      draft: { color: 'gray', label: 'Draft' },
      in_progress: { color: 'amber', label: 'In Progress' },
      completed: { color: 'green', label: 'Completed' },
      cancelled: { color: 'red', label: 'Cancelled' },
    };
    const cfg = map[st];
    return <Badge color={cfg.color}>{cfg.label}</Badge>;
  };
  const visibleRows = rows.filter((s) => {
    const query = recordSearch.trim().toLowerCase();
    return (recordStatus === 'all' || s.status === recordStatus)
      && (!query || `${s.reference || ''} ${s.notes || ''}`.toLowerCase().includes(query));
  });
  const registerRows = visibleRows.map((s) => ({
    reference: s.reference || '',
    status: s.status.replace('_', ' '),
    notes: s.notes || '',
    items_counted: itemCounts[s.id] || 0,
    shortage_qty: s.adjustment_summary?.shortage_qty || 0,
    surplus_qty: s.adjustment_summary?.surplus_qty || 0,
    adjustments: s.status !== 'completed' ? 'Not posted' : s.adjustments_posted ? 'Posted' : 'Count only',
    created_at: s.created_at,
    completed_at: s.completed_at || '',
  }));
  const registerColumns: ExportColumn[] = [
    { key: 'reference', label: 'Reference' },
    { key: 'status', label: 'Status' },
    { key: 'notes', label: 'Notes' },
    { key: 'items_counted', label: 'Items counted', type: 'number' },
    { key: 'shortage_qty', label: 'Shortage quantity', type: 'number' },
    { key: 'surplus_qty', label: 'Surplus quantity', type: 'number' },
    { key: 'adjustments', label: 'Stock adjustments' },
    { key: 'created_at', label: 'Created', type: 'datetime' },
    { key: 'completed_at', label: 'Completed', type: 'datetime' },
  ];

  if (detail) {
    return <StocktakeDetail stocktake={detail} onBack={() => { setDetail(null); load(); }} onAdjustInPOS={onAdjustInPOS} />;
  }

  return (
    <div>
      <PageHeader
        title="Stocktake"
        subtitle="Count, review variances, and track posted stock changes"
        action={
          <div className="flex items-center gap-2">
            {canExport && rows.length > 0 && <ExportMenu baseName="stocktake-register" columns={registerColumns} rows={registerRows} options={{ title: 'Stocktake Register', subtitle: `${visibleRows.length} records` }} />}
            {canCreate && <Button onClick={() => setCreateOpen(true)}><Plus size={16} /> New Stocktake</Button>}
          </div>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
        <StatPill label="Total Stocktakes" value={String(rows.length)} />
        <StatPill label="In Progress" value={String(rows.filter((r) => r.status === 'in_progress').length)} tone="amber" />
        <StatPill label="Completed" value={String(rows.filter((r) => r.status === 'completed').length)} tone="emerald" />
      </div>

      {loading ? (
        <div className="text-center py-10 text-sm text-gray-400">Loading…</div>
      ) : rows.length === 0 ? (
        <Card className="p-8">
          <div className="text-center">
            <div className="w-14 h-14 rounded-full bg-blue-50 mx-auto mb-3 flex items-center justify-center">
              <ClipboardList size={28} className="text-blue-600" />
            </div>
            <p className="text-sm text-gray-500 mb-4">No stocktakes yet. Start one to count your stock.</p>
            {canCreate && <Button onClick={() => setCreateOpen(true)}><Plus size={16} /> Start First Stocktake</Button>}
          </div>
        </Card>
      ) : (
        <>
        <CollapsibleSection id="stocktake-list-filters" title="Search & filter stocktakes" className="mb-4"><div className="p-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="search"
              aria-label="Search stocktake records"
              value={recordSearch}
              onChange={(event) => setRecordSearch(event.target.value)}
              placeholder="Search reference or notes"
              className="h-9 flex-1 rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-brand-500"
            />
            <select
              aria-label="Filter stocktake records by status"
              value={recordStatus}
              onChange={(event) => setRecordStatus(event.target.value as 'all' | StocktakeStatus)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-brand-500"
            >
              <option value="all">All statuses</option>
              <option value="in_progress">In progress</option>
              <option value="completed">Completed</option>
              <option value="draft">Draft</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        </div></CollapsibleSection>
        {visibleRows.length === 0 ? <EmptyState message="No stocktake records match this search or status." /> : <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead className="bg-gray-50 text-xs uppercase text-gray-600">
                <tr>
                  <th className="text-left px-4 py-3">Reference</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-left px-4 py-3">Notes</th>
                  <th className="text-center px-4 py-3">Items counted</th>
                  <th className="text-left px-4 py-3">Stock changes</th>
                  <th className="text-left px-4 py-3">Created</th>
                  <th className="text-left px-4 py-3">Completed</th>
                  <th className="text-right px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((s) => (
                  <tr key={s.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => { setDetail(s); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                    <td className="px-4 py-3 font-medium text-gray-800">{s.reference || '-'}</td>
                    <td className="px-4 py-3">{statusBadge(s.status)}</td>
                    <td className="px-4 py-3 text-gray-500 max-w-xs truncate">{s.notes || '-'}</td>
                    <td className="px-4 py-3 text-center text-gray-600">{itemCounts[s.id] || 0}</td>
                    <td className="px-4 py-3 text-xs text-gray-600">{s.status !== 'completed' ? 'Not posted' : s.adjustments_posted
                      ? `${formatNumber(s.adjustment_summary?.shortage_qty || 0)} short · ${formatNumber(s.adjustment_summary?.surplus_qty || 0)} surplus`
                      : 'Count only · no stock change'}</td>
                    <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{formatDate(s.created_at)}</td>
                    <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{s.completed_at ? formatDate(s.completed_at) : '-'}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <Button size="sm" variant="ghost" onClick={() => { setDetail(s); window.scrollTo({ top: 0, behavior: 'smooth' }); }} title="Edit stocktake">
                        <Edit2 size={14} /> Edit
                      </Button>
                      <ArchiveRecordAction table="stocktakes" recordId={s.id} module="stocktake" recordName={s.reference || 'stocktake'} onArchived={() => void load()} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>}
        </>
      )}

      {createOpen && (
        <CreateStocktakeModal onClose={() => setCreateOpen(false)} onCreated={(s) => { setCreateOpen(false); setDetail(s); }} />
      )}
    </div>
  );
}

function CreateStocktakeModal({ onClose, onCreated }: { onClose: () => void; onCreated: (s: StocktakeType) => void }) {
  const { profile } = useAuth();
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');

  const create = async () => {
    setBusy(true);
    setProgress('Creating stocktake…');

    const { data: existing } = await localDb
      .from('stocktakes')
      .select('reference')
      .order('created_at', { ascending: false })
      .limit(1);

    let nextNum = 1;
    if (existing && existing.length > 0 && existing[0].reference) {
      const m = existing[0].reference.match(/ST-(\d+)-(\d+)/);
      if (m) nextNum = parseInt(m[2], 10) + 1;
    }
    const year = new Date().getFullYear();
    const reference = `ST-${year}-${String(nextNum).padStart(3, '0')}`;

    const { data: st, error: stError } = await localDb
      .from('stocktakes')
      .insert({
        reference,
        status: 'in_progress',
        notes: notes || null,
        started_by: profile?.id || null,
      })
      .select()
      .single();

    if (stError || !st) {
      setBusy(false);
      toast(stError?.message || 'Could not create stocktake', 'error');
      return;
    }

    setProgress('Loading products and current stock…');
    const { data: products } = await localDb
      .from('products')
      .select('id, name')
      .eq('status', 'active')
      .order('name');

    if (!products || products.length === 0) {
      setBusy(false);
      toast('No active products found. Add products before running a stocktake.', 'error');
      return;
    }

    setProgress('Snapshotting system stock levels…');
    const { data: batches } = await localDb
      .from('batches')
      .select('product_id, manufacture_date, expiry_date, quantity_base')
      .eq('status', 'active')
      .gt('quantity_base', 0);

    const stockMap: Record<string, number> = {};
    (batches || []).forEach((b: any) => {
      stockMap[b.product_id] = (stockMap[b.product_id] || 0) + Number(b.quantity_base);
    });

    setProgress(`Adding ${products.length} products to stocktake…`);
    const items = (products as Product[]).map((p) => ({
      stocktake_id: st.id,
      product_id: p.id,
      system_qty: stockMap[p.id] || 0,
      counted_qty: null,
    }));

    const { error: itemError } = await localDb.from('stocktake_items').insert(items);
    if (itemError) {
      setBusy(false);
      toast('Could not add products to the stocktake: ' + itemError.message, 'error');
      return;
    }

    setBusy(false);
    onCreated(st as StocktakeType);
  };

  return (
    <Modal open onClose={onClose} title="New Stocktake">
      <div className="space-y-4">
        <div className="bg-blue-50 rounded-lg p-3 text-sm text-blue-800">
          <p className="font-medium mb-1">How it works:</p>
          <ol className="list-decimal list-inside space-y-1 text-blue-700">
            <li>All active products are added with their current system stock</li>
            <li>You walk the shelves and enter what you actually count</li>
            <li>The system shows the difference (variance) for each product</li>
            <li>When done, complete it: stock is set to your counts</li>
            <li>Avoid selling while counting</li>
          </ol>
        </div>
        <Textarea label="Notes (optional)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Quarterly count - October 2026" />
        {busy && (
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <div className="w-4 h-4 border-2 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
            {progress}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Start Stocktake'}</Button>
        </div>
      </div>
    </Modal>
  );
}

const SAVE_DEBOUNCE = 800;
const SAVE_INTERVAL = 15_000;
type SavedDraft = { items: Record<string, StocktakeDraftItem> };
type DraftSaveState = 'saved' | 'pending' | 'saving' | 'error';

function StocktakeDetail({ stocktake, onBack, onAdjustInPOS }: { stocktake: StocktakeType; onBack: () => void; onAdjustInPOS?: (request: StocktakePOSAdjustment) => void }) {
  const { hasPermission, profile, adminCan, settings, isOwner } = useAuth();
  const canManage = hasPermission('can_manage_products');
  const canExport = hasPermission('can_export_reports');
  const canViewVariances = profile?.role === 'admin'
    ? adminCan('admin_view_stocktake_variances')
    : hasPermission('can_view_stocktake_variances');
  const canAdjustFromStocktake = profile?.role === 'admin'
    ? adminCan('admin_stocktake') && adminCan('admin_adjust_stock_from_stocktake')
    : canManage && hasPermission('can_adjust_stock_from_stocktake');
  const stockAdjustmentsEnabled = settings.stock_adjustments_enabled !== false;
  const canImportWorkbook = canManage && canAdjustFromStocktake && stockAdjustmentsEnabled;
  const canEditSavedResults = profile?.role !== 'admin' || adminCan('admin_edit_stocktake');
  const [items, setItems] = useState<StocktakeItemRow[]>([]);
  const [products, setProducts] = useState<Record<string, ProductWithStock>>({});
  const [batchDetails, setBatchDetails] = useState<Record<string, Batch[]>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StocktakeStatus>(stocktake.status);
  const [adjustmentsPosted, setAdjustmentsPosted] = useState(stocktake.adjustments_posted === true);
  const [notes, setNotes] = useState(stocktake.notes || '');
  const [savingNotes, setSavingNotes] = useState(false);
  const [savingProgress, setSavingProgress] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [itemNotes, setItemNotes] = useState<Record<string, string>>({});
  const [filterMode, setFilterMode] = useState<'all' | 'uncounted' | 'variances' | 'matched'>('all');
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [saveState, setSaveState] = useState<DraftSaveState>('saved');
  const [saveMessage, setSaveMessage] = useState('');
  const [draftConflicts, setDraftConflicts] = useState<Set<string>>(new Set());
  const [savingForPOS, setSavingForPOS] = useState(false);
  const [batchModalProduct, setBatchModalProduct] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<StocktakeWorkbookImport | null>(null);
  const [importFileName, setImportFileName] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [skipOptionalFields, setSkipOptionalFields] = useState(false);
  const [importVerified, setImportVerified] = useState(false);
  const [importReviewTab, setImportReviewTab] = useState<'existing' | 'new'>('existing');
  const [importReviewIndex, setImportReviewIndex] = useState(0);
  const [importExistingExpandedKey, setImportExistingExpandedKey] = useState('');
  const [importNewExpanded, setImportNewExpanded] = useState(false);
  const [importVerifiedRows, setImportVerifiedRows] = useState<Set<string>>(new Set());
  const [importActiveSection, setImportActiveSection] = useState<'identity' | 'units' | 'batch' | 'count'>('identity');
  const [importCompletedSections, setImportCompletedSections] = useState<Set<string>>(new Set());
  const [importTargetField, setImportTargetField] = useState('');
  const [importCatalog, setImportCatalog] = useState<Product[]>([]);
  const [importCategories, setImportCategories] = useState<Category[]>([]);
  const [importSuppliers, setImportSuppliers] = useState<Supplier[]>([]);
  const [addProductRowIndex, setAddProductRowIndex] = useState<number | null>(null);
  const [unresolvedMatchSearch, setUnresolvedMatchSearch] = useState('');
  const [unresolvedMatchProductId, setUnresolvedMatchProductId] = useState('');
  const [unresolvedMatchBatchId, setUnresolvedMatchBatchId] = useState('');
  const importFileRef = useRef<HTMLInputElement>(null);
  const draftKey = `pharmacy:stocktake-draft:${stocktake.id}`;
  const countsRef = useRef<Record<string, string>>({});
  const itemNotesRef = useRef<Record<string, string>>({});
  const itemsRef = useRef<StocktakeItemRow[]>([]);
  const dirtyRef = useRef<Set<string>>(new Set());
  const editVersionRef = useRef<Record<string, number>>({});
  const draftRef = useRef<SavedDraft>({ items: {} });
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const saveInFlightRef = useRef(false);

  const loadItems = async () => {
    setLoading(true);
    const [{ data: itemData }, { data: prodData }] = await Promise.all([
      localDb.from('stocktake_items').select('*, product:products(*)').eq('stocktake_id', stocktake.id).order('created_at', { ascending: true }),
      localDb.from('products').select('*').eq('status', 'active').order('name'),
    ]);

    const prodMap: Record<string, ProductWithStock> = {};
    const stockMap: Record<string, number> = {};
    const batchCountMap: Record<string, number> = {};

    if (prodData) {
      for (const p of prodData as Product[]) {
        prodMap[p.id] = { ...p, system_stock: 0, batch_count: 0 };
      }
      const { data: batchData } = await localDb
        .from('batches')
        .select('product_id, manufacture_date, quantity_base')
        .in('product_id', (prodData as Product[]).map((p: Product) => p.id))
        .eq('status', 'active')
        .gt('quantity_base', 0);
      if (batchData) {
        for (const b of batchData) {
          const product = prodMap[b.product_id];
          const expiry = daysUntil(b.expiry_date);
          if (product && tracksExpiry(product) && expiry !== null && expiry < 0) continue;
          stockMap[b.product_id] = (stockMap[b.product_id] || 0) + Number(b.quantity_base);
          batchCountMap[b.product_id] = (batchCountMap[b.product_id] || 0) + 1;
        }
        for (const p of prodData as Product[]) {
          prodMap[p.id].system_stock = stockMap[p.id] || 0;
          prodMap[p.id].batch_count = batchCountMap[p.id] || 0;
        }
      }
    }

    setProducts(prodMap);
    const serverItems = (itemData || []) as StocktakeItemRow[];
    const savedDraft = readLocalJson<SavedDraft>(draftKey) || { items: {} };
    const retainedDraft: SavedDraft = { items: {} };
    const restoredCounts: Record<string, string> = {};
    const restoredNotes: Record<string, string> = {};
    const pendingIds = new Set<string>();
    const conflicts = new Set<string>();
    for (const item of serverItems) {
      const local = savedDraft.items?.[item.id];
      if (local) {
        const recovered = reconcileStocktakeDraft(item, local);
        restoredCounts[item.id] = recovered.counted_qty === null ? '' : String(recovered.counted_qty);
        if (recovered.notes) restoredNotes[item.id] = recovered.notes;
        if (recovered.state === 'pending') pendingIds.add(item.id);
        if (recovered.state === 'conflict') conflicts.add(item.id);
        if (recovered.draft) retainedDraft.items[item.id] = recovered.draft;
      } else {
        if (item.counted_qty !== null && item.counted_qty !== undefined) restoredCounts[item.id] = String(item.counted_qty);
        if (item.notes) restoredNotes[item.id] = item.notes;
      }
    }
    itemsRef.current = serverItems;
    countsRef.current = restoredCounts;
    itemNotesRef.current = restoredNotes;
    dirtyRef.current = pendingIds;
    draftRef.current = retainedDraft;
    setItems(serverItems);
    setCounts(restoredCounts);
    setItemNotes(restoredNotes);
    setDirty(new Set(pendingIds));
    setDraftConflicts(conflicts);
    if (pendingIds.size) {
      setSaveState('pending');
      setSaveMessage('Recovered unsaved counts from this device; saving to the pharmacy server.');
    } else {
      setSaveState('saved');
      setSaveMessage('');
    }
    writeLocalJson(draftKey, retainedDraft);

    if (batchModalProduct) {
      const { data: bd } = await localDb
        .from('batches')
        .select('*')
        .eq('product_id', batchModalProduct)
        .eq('status', 'active')
        .gt('quantity_base', 0)
        .order('expiry_date', { ascending: true });
      setBatchDetails((prev) => ({ ...prev, [batchModalProduct]: (bd || []) as Batch[] }));
    }

    setLoading(false);
  };

  useEffect(() => { void loadItems(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!canViewVariances && filterMode === 'variances') setFilterMode('all');
  }, [canViewVariances, filterMode]);

  const persistCounts = useCallback((itemIds: string[]) => {
    const save = async (): Promise<string | null> => {
      const payload = [];
      const versions: Record<string, number> = {};
      for (const itemId of itemIds) {
        const item = itemsRef.current.find((row) => row.id === itemId);
        if (!item) continue;
        const rawCount = countsRef.current[itemId] !== undefined
          ? countsRef.current[itemId]
          : item.counted_qty === null || item.counted_qty === undefined ? '' : String(item.counted_qty);
        const countedQty = rawCount === '' ? null : Number(rawCount);
        if (countedQty !== null && (!Number.isFinite(countedQty) || countedQty < 0)) return 'Counted quantity must be a non-negative number.';
        payload.push({
          id: itemId,
          expected_revision: Number(item.revision || 0),
          counted_qty: countedQty,
          notes: itemNotesRef.current[itemId] || null,
        });
        versions[itemId] = editVersionRef.current[itemId] || 0;
      }
      if (!payload.length) return null;
      const { data, error } = await localDb.rpc('save_stocktake_draft', { p_stocktake_id: stocktake.id, p_items: payload });
      if (error) return error.message;
      const returned = new Map<string, { counted_qty: number | null; notes: string | null; revision: number }>(
        ((data?.items || []) as { id: string; counted_qty: number | null; notes: string | null; revision: number }[]).map((row) => [row.id, row]),
      );
      const updatedItems = itemsRef.current.map((item) => {
        const saved = returned.get(item.id);
        if (!saved) return item;
        const unchanged = (editVersionRef.current[item.id] || 0) === versions[item.id];
        return { ...item, revision: saved.revision, ...(unchanged ? { counted_qty: saved.counted_qty, notes: saved.notes } : {}) };
      });
      itemsRef.current = updatedItems;
      setItems(updatedItems);
      const nextDirty = new Set(dirtyRef.current);
      const nextDraft: SavedDraft = { items: { ...draftRef.current.items } };
      for (const [itemId, saved] of returned) {
        if ((editVersionRef.current[itemId] || 0) === versions[itemId]) {
          nextDirty.delete(itemId);
          delete nextDraft.items[itemId];
        } else {
          const currentItem = updatedItems.find((item) => item.id === itemId);
          const rawCount = countsRef.current[itemId] ?? '';
          nextDraft.items[itemId] = {
            expected_revision: saved.revision,
            counted_qty: rawCount === '' ? null : Number(rawCount),
            notes: itemNotesRef.current[itemId] || null,
          };
          if (currentItem) nextDirty.add(itemId);
        }
      }
      dirtyRef.current = nextDirty;
      draftRef.current = nextDraft;
      setDirty(new Set(nextDirty));
      const draftStored = writeLocalJson(draftKey, nextDraft);
      setSaveState(nextDirty.size ? 'pending' : 'saved');
      setSaveMessage(draftStored ? '' : 'Saved on the server, but this browser could not clear its extra recovery copy.');
      return null;
    };
    const task = saveQueueRef.current.then(save, save);
    saveQueueRef.current = task.then(() => undefined, () => undefined);
    return task;
  }, [draftKey, stocktake.id]);

  const saveDirtyCounts = useCallback(async () => {
    if (saveInFlightRef.current) return;
    const toSave = Array.from(dirtyRef.current);
    if (!toSave.length) return;
    saveInFlightRef.current = true;
    setSaveState('saving');
    setSaveMessage('Saving counts to the pharmacy server…');
    try {
      const error = await persistCounts(toSave);
      if (error) {
        setSaveState('error');
        setSaveMessage(error);
      } else if (dirtyRef.current.size === 0) {
        setSaveState('saved');
        setSaveMessage('');
      }
    } catch (error: unknown) {
      setSaveState('error');
      setSaveMessage(error instanceof Error ? error.message : String(error));
    } finally {
      saveInFlightRef.current = false;
    }
  }, [persistCounts]);

  // Auto-save dirty counts (debounced)
  useEffect(() => {
    if (dirty.size === 0 || status === 'completed' || status === 'cancelled') return;
    setSaveState('pending');
    const timer = setTimeout(() => {
      void saveDirtyCounts();
    }, SAVE_DEBOUNCE);
    return () => clearTimeout(timer);
  }, [dirty, saveDirtyCounts, status]);

  useEffect(() => {
    if (status === 'completed' || status === 'cancelled') return;
    const timer = window.setInterval(() => { void saveDirtyCounts(); }, SAVE_INTERVAL);
    return () => window.clearInterval(timer);
  }, [saveDirtyCounts, status]);

  const markDirty = (itemId: string, countValue: string, noteValue: string) => {
    const nextDirty = new Set(dirtyRef.current);
    nextDirty.add(itemId);
    dirtyRef.current = nextDirty;
    editVersionRef.current[itemId] = (editVersionRef.current[itemId] || 0) + 1;
    const item = itemsRef.current.find((row) => row.id === itemId);
    const nextDraft: SavedDraft = { items: { ...draftRef.current.items } };
    nextDraft.items[itemId] = {
      expected_revision: Number(item?.revision || 0),
      counted_qty: countValue === '' ? null : Number(countValue),
      notes: noteValue || null,
    };
    draftRef.current = nextDraft;
    const stored = writeLocalJson(draftKey, nextDraft);
    setDirty(new Set(nextDirty));
    setSaveState('pending');
    setSaveMessage(stored ? 'Unsaved counts are also stored on this device for recovery.' : 'Local recovery is unavailable; keep this device connected until the server confirms the save.');
  };

  const setCount = (itemId: string, val: string) => {
    const nextCounts = { ...countsRef.current, [itemId]: val };
    countsRef.current = nextCounts;
    setCounts(nextCounts);
    markDirty(itemId, val, itemNotesRef.current[itemId] || '');
  };

  const setNote = (itemId: string, val: string) => {
    const nextNotes = { ...itemNotesRef.current, [itemId]: val };
    itemNotesRef.current = nextNotes;
    setItemNotes(nextNotes);
    markDirty(itemId, countsRef.current[itemId] || '', val);
  };

  // Quick action: mark as counted with same as system (match)
  const markMatched = (itemId: string, systemQty: number) => {
    setCount(itemId, String(systemQty));
  };

  // Quick action: mark as zero (not found on shelf)
  const markZero = (itemId: string) => {
    setCount(itemId, '0');
  };

  const showBatches = async (productId: string) => {
    if (batchDetails[productId]) {
      setBatchModalProduct(productId);
      return;
    }
    const product = products[productId];
    const { data } = await localDb
      .from('batches')
      .select('*')
      .eq('product_id', productId)
      .eq('status', 'active')
      .gt('quantity_base', 0)
      .order(product && tracksExpiry(product) ? 'expiry_date' : 'received_at', { ascending: true });
    const batches = ((data || []) as Batch[]).filter((batch) => {
      const expiry = daysUntil(batch.expiry_date);
      return !product || !tracksExpiry(product) || expiry === null || expiry >= 0;
    });
    setBatchDetails((prev) => ({ ...prev, [productId]: batches }));
    setBatchModalProduct(productId);
  };

  const filteredItems = useMemo(() => {
    let list = items;
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((it) => {
        const p = products[it.product_id];
        if (!p) return false;
        return p.name.toLowerCase().includes(q) ||
          (p.generic_name || '').toLowerCase().includes(q) ||
          (p.product_code || '').toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q) ||
          (p.location || '').toLowerCase().includes(q);
      });
    }
    if (filterMode === 'variances' && !canViewVariances) {
      list = [];
    } else if (filterMode === 'uncounted') {
      list = list.filter((it) => counts[it.id] === undefined && it.counted_qty === null);
    } else if (filterMode === 'variances') {
      list = list.filter((it) => {
        const raw = counts[it.id] !== undefined ? counts[it.id] : (it.counted_qty !== null ? String(it.counted_qty) : '');
        if (raw === '') return false;
        return Number(raw) !== it.system_qty;
      });
    } else if (filterMode === 'matched') {
      list = list.filter((it) => {
        const raw = counts[it.id] !== undefined ? counts[it.id] : (it.counted_qty !== null ? String(it.counted_qty) : '');
        if (raw === '') return false;
        return Number(raw) === it.system_qty;
      });
    }
    return list;
  }, [items, products, search, filterMode, counts, canViewVariances]);

  const stats = useMemo(() => {
    let counted = 0;
    const total = items.length;
    let varianceCount = 0;
    let shortageCount = 0;
    let surplusCount = 0;
    let shortageQty = 0;
    let surplusQty = 0;
    let shortageBuyValue = 0;
    let shortageSellValue = 0;
    let surplusBuyValue = 0;
    let surplusSellValue = 0;
    for (const it of items) {
      const p = products[it.product_id] || it.product;
      const raw = counts[it.id] !== undefined ? counts[it.id] : (it.counted_qty !== null ? String(it.counted_qty) : '');
      if (raw !== '' && !isNaN(Number(raw))) {
        counted++;
        const v = Number(raw) - it.system_qty;
        const values = stocktakePriceValues(v, p?.purchase_price, p?.sell_price, p?.sell_to_base);
        if (v < 0) {
          shortageCount++;
          shortageQty += Math.abs(v);
          shortageBuyValue += Math.abs(values.buyVarianceValue || 0);
          shortageSellValue += Math.abs(values.sellVarianceValue || 0);
        } else if (v > 0) {
          surplusCount++;
          surplusQty += v;
          surplusBuyValue += Math.abs(values.buyVarianceValue || 0);
          surplusSellValue += Math.abs(values.sellVarianceValue || 0);
        }
        if (v !== 0) varianceCount++;
      }
    }
    return { counted, total, varianceCount, shortageCount, surplusCount, shortageQty, surplusQty, shortageBuyValue, shortageSellValue, surplusBuyValue, surplusSellValue };
  }, [items, counts, products]);

  const progressPct = stats.total > 0 ? Math.round((stats.counted / stats.total) * 100) : 0;

  const [summary, setSummary] = useState(stocktake.adjustment_summary || null);
  const saveDirty = async () => {
    for (let attempt = 0; dirtyRef.current.size > 0 && attempt < 3; attempt++) {
      const error = await persistCounts(Array.from(dirtyRef.current));
      if (error) throw new Error(error);
    }
    if (dirtyRef.current.size > 0) throw new Error('Some counts changed while saving. Wait for the save to finish, then complete the stocktake.');
  };
  const downloadStocktakeWorkbook = async () => {
    if (!canImportWorkbook) return;
    setImportBusy(true);
    try {
      await saveDirty();
      const productIds = itemsRef.current.map((item) => item.product_id);
      const [batchResult, categoryResult, supplierResult] = await Promise.all([
        productIds.length ? localDb.from('batches').select('*').in('product_id', productIds).eq('status', 'active') : Promise.resolve({ data: [], error: null }),
        localDb.from('categories').select('id, name'),
        localDb.from('suppliers').select('id, name'),
      ]);
      if (batchResult.error) throw new Error(batchResult.error.message);
      if (categoryResult.error) throw new Error(categoryResult.error.message);
      if (supplierResult.error) throw new Error(supplierResult.error.message);
      const workbookRows = itemsRef.current.map((item) => {
        const product = products[item.product_id] || item.product;
        if (!product) throw new Error('A product in this stocktake is no longer available. Reload the stocktake before downloading a workbook.');
        return { product, item };
      });
      const templateResponse = await fetch(`${import.meta.env.BASE_URL}new-and-existing-blank.xlsx`);
      if (!templateResponse.ok) throw new Error('The stocktake Excel template could not be loaded. Try again or contact support.');
      const templateWorkbook = XLSX.read(await templateResponse.arrayBuffer(), { type: 'array', cellStyles: true });
      const { workbook, lists, rules, dropdownPlacement } = buildStocktakeWorkbook(
        XLSX, templateWorkbook, stocktake, workbookRows, (batchResult.data || []) as Batch[],
        (categoryResult.data || []) as Category[], (supplierResult.data || []) as Supplier[], createUuid(),
      );
      downloadWorkbookWithDropdowns(XLSX, workbook, `pharmacy-stocktake-${stocktake.reference || stocktake.id}.xlsx`, lists, rules, dropdownPlacement);
      toast('Stocktake workbook downloaded using the supplied Stocktake, Lists, and Help template.', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setImportBusy(false);
    }
  };
  const readStocktakeWorkbook = async (file: File) => {
    setImportBusy(true);
    setImportFileName(file.name);
    try {
      const contents = await file.arrayBuffer();
      const workbook = await readStocktakeDocument(file, contents);
      const productIds = itemsRef.current.map((item) => item.product_id);
      const [supplierResult, catalogResult, categoryResult, batchResult] = await Promise.all([
        localDb.from('suppliers').select('id, name'),
        localDb.from('products').select('*'),
        localDb.from('categories').select('*').order('name'),
        productIds.length
          ? localDb.from('batches').select('*').in('product_id', productIds).eq('status', 'active')
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (supplierResult.error) throw new Error(supplierResult.error.message);
      if (catalogResult.error) throw new Error(catalogResult.error.message);
      if (categoryResult.error) throw new Error(categoryResult.error.message);
      if (batchResult.error) throw new Error(batchResult.error.message);
      const catalog = (catalogResult.data || []) as Product[];
      setImportCatalog(catalog);
      setImportSuppliers((supplierResult.data || []) as Supplier[]);
      setImportCategories((categoryResult.data || []) as Category[]);
      const currentBatches = (batchResult.data || []) as Batch[];
      setBatchDetails((previous) => ({
        ...previous,
        ...Object.fromEntries(productIds.map((productId) => [
          productId,
          currentBatches.filter((batch) => batch.product_id === productId),
        ])),
      }));
      const productsById = new Map(catalog.map((product) => [product.id, product]));
      const stocktakeProducts = itemsRef.current.map((item) => {
        const product = productsById.get(item.product_id) || item.product;
        if (!product) throw new Error('A product in this stocktake is no longer available. Reload the stocktake and upload again.');
        return { product, item };
      });
      const preview = parseStocktakeWorkbook(
        XLSX, workbook, stocktake.id, catalog, (supplierResult.data || []) as Supplier[],
        {
          importId: stocktakeWorkbookImportId(stocktake.id, contents),
          stocktakeProducts,
          stocktakeBatches: currentBatches,
        },
      );
      preview.mode = 'new_products_only';
      preview.existingProducts = [];
      preview.unresolvedExistingRows = [];
      preview.existingProductCount = 0;
      preview.errors = preview.errors.filter((error) =>
        /New Products/i.test(error)
        && !/Existing|Current Stock|could not be matched|open stocktake/i.test(error));
      setSkipOptionalFields(false);
      setImportVerified(false);
      setImportVerifiedRows(new Set());
      setImportCompletedSections(new Set());
      setImportActiveSection('identity');
      setImportReviewIndex(0);
      setImportExistingExpandedKey('');
      setImportNewExpanded(false);
      setUnresolvedMatchSearch('');
      setUnresolvedMatchProductId('');
      setUnresolvedMatchBatchId('');
      setImportReviewTab('new');
      setImportPreview(preview);
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setImportBusy(false);
    }
  };
  const newImportRowCount = importPreview?.newProducts.length || 0;
  const savedNewCount = [...importVerifiedRows].filter((key) => key.startsWith('new:')).length;
  const remainingImportCount = Math.max(
    0,
    Math.max(0, newImportRowCount - savedNewCount),
  );
  const allImportRowsVerified = !!importPreview
    && importVerifiedRows.size >= newImportRowCount
    && importPreview.newProducts.every((product) => {
      const lots = Array.isArray(product.lots) ? product.lots as Record<string, unknown>[] : [];
      return String(product.name || '').trim() !== ''
        && String(product.base_unit || '').trim() !== ''
        && String(product.sell_unit || '').trim() !== ''
        && String(product.purchase_unit || '').trim() !== ''
        && Number(product.sell_to_base) > 0
        && Number(product.purchase_to_base) > 0
        && String(product.reorder_unit || '').trim() !== ''
        && Number(product.reorder_to_base) > 0
        && lots.every((lot) =>
          lot.initial_quantity != null
          && String(lot.batch_no || '').trim() !== ''
          && String(lot.expiry_date || '').trim() !== ''
        );
    })
    && newImportRowCount > 0;
  const updateExistingImportCount = (entryIndex: number, batchIndex: number, value: string) => {
    const counted = value.trim() === '' ? 0 : Number(value);
    if (!Number.isFinite(counted) || counted < 0) return;
    setImportPreview((preview) => {
      if (!preview) return preview;
      return {
        ...preview,
        existingProducts: preview.existingProducts.map((entry, entryPosition) => entryPosition !== entryIndex
          ? entry
          : {
              ...entry,
              batches: entry.batches.map((batch, batchPosition) => batchPosition !== batchIndex
                ? batch
                : { ...batch, counted_quantity: counted }),
            }),
      };
    });
  };
  const updateNewImportProduct = (index: number, field: string, value: unknown) => {
    setImportPreview((preview) => {
      if (!preview) return preview;
      const next = {
        ...preview,
        newProducts: preview.newProducts.map((product, productIndex) =>
          productIndex === index ? { ...product, [field]: value } : product),
      };
      const sourceRow = index + 2;
      next.errors = next.errors.filter((error) => {
        if (!error.toLowerCase().includes(`row ${sourceRow}`)) return true;
        const lower = error.toLowerCase();
        if (field === 'sell_price') {
          const raw = value == null ? '' : String(value).trim();
          const validOptional = raw === '' || /^n\s*\/?\s*a$/i.test(raw) || (Number.isFinite(Number(raw)) && Number(raw) >= 0 && Number(raw) <= 1_000_000_000);
          return validOptional ? !/selling price/.test(lower) : true;
        }
        if (field === 'name') return !/product name|name is required/.test(lower);
        if (field === 'base_unit') return !/smallest stock unit|base unit/.test(lower);
        if (field === 'sell_unit') return !/selling unit/.test(lower);
        if (field === 'purchase_unit') return !/purchase unit/.test(lower);
        if (field === 'reorder_unit') return !/reorder/.test(lower);
        if (field === 'sell_to_base') return !/stock units in 1 selling|selling unit/.test(lower);
        if (field === 'purchase_to_base') return !/stock units in 1 purchase|purchase unit/.test(lower);
        if (field === 'reorder_to_base') return !/reorder/.test(lower);
        return true;
      });
      return next;
    });
  };
  const updateNewImportLot = (productIndex: number, lotIndex: number, field: string, value: unknown) => {
    setImportPreview((preview) => {
      if (!preview) return preview;
      const next = {
        ...preview,
        newProducts: preview.newProducts.map((product, index) => {
          if (index !== productIndex) return product;
          const lots = Array.isArray(product.lots) ? product.lots as Record<string, unknown>[] : [];
          return {
            ...product,
            lots: lots.map((lot, lotPosition) =>
              lotPosition === lotIndex ? { ...lot, [field]: value } : lot),
          };
        }),
      };
      const sourceRow = productIndex + 2;
      next.errors = next.errors.filter((error) => {
        const isRowError = error.includes(`row ${sourceRow}`) || error.includes(`row ${sourceRow + 1}`);
        if (!isRowError) return true;
        if (field === 'batch_no') return !/batch|lot/i.test(error);
        if (field === 'expiry_date') return !/expiry|expiration/i.test(error);
        if (field === 'sell_price') return !/selling price/i.test(error);
        if (field === 'sell_to_base') return !/selling unit|stock units in 1 selling/i.test(error);
        if (field === 'purchase_to_base') return !/purchase unit|stock units in 1 purchase/i.test(error);
        if (field === 'reorder_to_base') return !/reorder/i.test(error);
        return true;
      });
      return next;
    });
  };
  const saveAndNextImportRow = (key: string) => {
    setImportVerifiedRows((previous) => {
      const next = new Set(previous);
      next.add(key);
      return next;
    });
  };
  const removeNewImportProduct = async (position: number) => {
    if (!importPreview) return;
    const product = importPreview.newProducts[position];
    if (!product) return;
    if (!(await confirmDialog({
      title: 'Delete this new product entry?',
      message: `${String(product.name || 'This product')} will be removed from this stocktake workbook review. It will not delete any product already in the system.`,
      confirmLabel: 'Delete entry',
    }))) return;
    const sourceRow = Number(product.__source_row || 0);
    setImportPreview((preview) => {
      if (!preview) return preview;
      return {
        ...preview,
        newProducts: preview.newProducts.filter((_, index) => index !== position),
        newProductCount: Math.max(0, preview.newProductCount - 1),
        errors: sourceRow
          ? preview.errors.filter((error) => !new RegExp(`New Products row ${sourceRow}(?:\\D|$)`, 'i').test(error))
          : preview.errors,
      };
    });
    setImportVerifiedRows((previous) => {
      const next = new Set<string>();
      previous.forEach((key) => {
        if (key.startsWith('new:')) {
          const match = /^new:(\d+)/.exec(key);
          if (!match) return;
          const index = Number(match[1]);
          if (index === position) return;
          next.add(key.replace(`new:${index}`, `new:${index > position ? index - 1 : index}`));
        } else {
          next.add(key);
        }
      });
      return next;
    });
    setImportCompletedSections((previous) => {
      const next = new Set<string>();
      previous.forEach((key) => {
        if (key.startsWith('new:')) {
          const match = /^new:(\d+):(identity|units|batch)$/.exec(key);
          if (!match) return;
          const index = Number(match[1]);
          if (index === position) return;
          next.add(`new:${index > position ? index - 1 : index}:${match[2]}`);
        } else {
          next.add(key);
        }
      });
      return next;
    });
    setImportReviewIndex((current) => Math.max(0, Math.min(current, importPreview.newProducts.length - 2)));
    setImportNewExpanded(false);
  };
  const removeUnresolvedExistingImportRow = async (position: number) => {
    if (!importPreview) return;
    const row = importPreview.unresolvedExistingRows[position];
    if (!row) return;
    if (!(await confirmDialog({
      title: 'Delete this unresolved entry?',
      message: `${row.name || 'This uploaded row'} will be removed and will not change stock. No existing product or batch will be deleted.`,
      confirmLabel: 'Delete entry',
    }))) return;
    setImportPreview((preview) => preview ? {
      ...preview,
      unresolvedExistingRows: preview.unresolvedExistingRows.filter((_, index) => index !== position),
    } : preview);
    setImportReviewIndex((current) => Math.max(0, current));
    setImportExistingExpandedKey('');
  };
  const removeExistingImportBatch = async (entryIndex: number, batchIndex: number) => {
    if (!importPreview) return;
    if (!(await confirmDialog({
      title: 'Delete this Existing entry?',
      message: 'This batch count will be removed from the stocktake review. It will not change system stock until Apply.',
      confirmLabel: 'Delete entry',
    }))) return;
    setImportPreview((preview) => {
      if (!preview) return preview;
      const existingProducts = preview.existingProducts.map((entry, index) => index === entryIndex
        ? { ...entry, batches: entry.batches.filter((_, index) => index !== batchIndex) }
        : entry).filter((entry) => entry.batches.length > 0);
      return {
        ...preview,
        existingProducts,
        existingProductCount: existingProducts.length,
      };
    });
    setImportVerifiedRows((previous) => {
      const next = new Set(previous);
      const entry = importPreview.existingProducts[entryIndex];
      const batch = entry?.batches[batchIndex];
      if (entry && batch) next.delete(`existing:${entry.product_id}:${batch.batch_id || entryIndex}`);
      next.forEach((key) => {
        if (key.startsWith(`existing:${entry?.product_id}:`)) next.delete(key);
      });
      if (entry) {
        const remainingBatches = entry.batches.filter((_, index) => index !== batchIndex);
        remainingBatches.forEach((remaining, remainingIndex) => {
          next.add(`existing:${entry.product_id}:${remaining.batch_id || remainingIndex}`);
        });
      }
      return next;
    });
    setImportExistingExpandedKey('');
    setImportReviewIndex(0);
  };
  const addUnresolvedRowToNewProducts = (position: number) => {
    if (!importPreview) return;
    if (!importPreview.unresolvedExistingRows[position]) return;
    setAddProductRowIndex(position);
  };
  const openOptionalField = (field: string) => {
    if (!importPreview) return;
    const position = importPreview.newProducts.findIndex((product) => {
      if (['batch_no', 'manufacture_date', 'expiry_date'].includes(field)) {
        const lots = Array.isArray(product.lots) ? product.lots as Record<string, unknown>[] : [];
        return lots.some((lot) => lot[field] == null || String(lot[field]).trim() === '');
      }
      return product[field] == null || String(product[field]).trim() === '';
    });
    const resolvedPosition = position >= 0 ? position : 0;
    const batchFields = new Set(['batch_no', 'manufacture_date', 'expiry_date']);
    setImportReviewTab('new');
    setImportReviewIndex(resolvedPosition);
    setImportActiveSection(batchFields.has(field) ? 'batch' : ['strength', 'generic_name', 'active_ingredient', 'barcode', 'nda_number', 'location', 'status', 'strength'].includes(field) ? 'identity' : 'units');
    setImportTargetField(field);
    setImportNewExpanded(true);
    window.setTimeout(() => {
      const target = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-import-field="${field}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target?.focus();
    }, 80);
  };
  const openImportError = (error: string) => {
    const rowMatch = /(?:New Products|Stocktake) row (\d+)/i.exec(error);
    const position = rowMatch ? Math.max(0, Number(rowMatch[1]) - 2) : 0;
    let field = '';
    let section: 'identity' | 'units' | 'batch' | 'count' = 'identity';
    const lower = error.toLowerCase();
    if (/selling price/.test(lower)) { field = 'sell_price'; section = 'units'; }
    else if (/purchase pack price|wholesale price|last cost|minimum stock|maximum stock/.test(lower)) { field = lower.includes('minimum stock') ? 'min_stock' : lower.includes('maximum stock') ? 'max_stock' : lower.includes('wholesale') ? 'wholesale_price' : lower.includes('purchase pack') ? 'pack_price' : 'purchase_price'; section = 'units'; }
    else if (/batch|lot/.test(lower)) { field = 'batch_no'; section = 'batch'; }
    else if (/expiry|expiration/.test(lower)) { field = 'expiry_date'; section = 'batch'; }
    else if (/manufactur|mfg/.test(lower)) { field = 'manufacture_date'; section = 'batch'; }
    else if (/selling unit|sell to base|stock units in 1 selling/.test(lower)) { field = lower.includes('stock units') ? 'sell_to_base' : 'sell_unit'; section = 'units'; }
    else if (/purchase unit|purchase to base|stock units in 1 purchase/.test(lower)) { field = lower.includes('stock units') ? 'purchase_to_base' : 'purchase_unit'; section = 'units'; }
    else if (/reorder/.test(lower)) { field = lower.includes('stock units') ? 'reorder_to_base' : 'reorder_unit'; section = 'units'; }
    else if (/barcode/.test(lower)) { field = 'barcode'; section = 'identity'; }
    else if (/product code|sku/.test(lower)) { field = 'product_code'; section = 'identity'; }
    else if (/strength|generic name|active ingredient|nda|unbs/.test(lower)) { field = lower.includes('generic') ? 'generic_name' : lower.includes('ingredient') ? 'active_ingredient' : lower.includes('nda') || lower.includes('unbs') ? 'nda_number' : 'strength'; section = 'identity'; }
    else if (/name|product/.test(lower)) { field = 'name'; section = 'identity'; }
    if (/existing row|could not be matched|not part of this open stocktake/.test(lower) && importPreview?.unresolvedExistingRows.length) {
      setImportReviewTab('existing');
      setImportReviewIndex(0);
      setImportActiveSection('count');
      setImportTargetField('');
      setImportExistingExpandedKey(importPreview.unresolvedExistingRows.length ? 'unresolved:0' : '');
    } else if (importPreview?.newProducts.length) {
      setImportReviewTab('new');
      setImportReviewIndex(Math.min(position, importPreview.newProducts.length - 1));
      setImportActiveSection(field ? section : 'identity');
      setImportTargetField(field);
      setImportNewExpanded(true);
    }
    window.setTimeout(() => {
      const target = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-import-field="${field}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target?.focus();
    }, 120);
  };
  const applyStocktakeWorkbook = async () => {
    if (!importPreview || importPreview.errors.length || !canImportWorkbook) return;
    if (importPreview.optionalFieldsMissing.length && !skipOptionalFields) return;
    setImportBusy(true);
    try {
      await saveDirty();
      const { data, error } = await localDb.rpc('import_stocktake_workbook', {
        p_stocktake_id: stocktake.id,
        p_import_id: importPreview.importId,
        p_import_mode: 'new_products_only',
        p_existing_products: [],
        p_new_products: importPreview.newProducts,
      });
      if (error) throw new Error(error.message);
      setAdjustmentsPosted(true);
      const skipped = importPreview.optionalFieldsMissing.length > 0 && skipOptionalFields
        ? ' Blank optional fields were skipped; values provided in the workbook were kept.'
        : '';
      if (importPreview.mode === 'new_products_only') {
        toast(`Added ${data?.new_products?.length || 0} new product(s) with opening stock. Existing stock was not changed; this stocktake remains open.${skipped}`, 'success');
      } else {
        setStatus('completed');
        setSummary(data?.summary || null);
        dirtyRef.current = new Set();
        setDirty(new Set());
        draftRef.current = { items: {} };
        writeLocalJson(draftKey, { items: {} });
      }
      setImportPreview(null);
      setImportVerified(false);
      setImportVerifiedRows(new Set());
      setImportCompletedSections(new Set());
      setImportActiveSection('identity');
      setImportReviewIndex(0);
      setImportExistingExpandedKey('');
      setImportNewExpanded(false);
      await loadItems();
      if (importPreview.mode !== 'new_products_only') {
        toast(`Stocktake applied: ${data?.updated_products || 0} existing product(s) counted, ${data?.new_products?.length || 0} new product(s) added.${skipped}`, 'success');
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setImportBusy(false);
    }
  };
  const correctFromPOS = async (item: StocktakeItemRow) => {
    const countOnlyCompleted = status === 'completed' && !adjustmentsPosted;
    if (!onAdjustInPOS || !canAdjustFromStocktake || !stockAdjustmentsEnabled || (status !== 'in_progress' && !countOnlyCompleted)) return;
    if (!(await confirmDialog({
      title: 'Correct this quantity in POS?',
      message: 'Stocktake counts never change inventory by themselves. Adjust the batch quantity in POS, then return here; the stocktake baseline will refresh.',
      confirmLabel: 'Open POS adjustment',
    }))) return;
    setSavingForPOS(true);
    try {
      if (status === 'in_progress') {
        await saveDirty();
        const { error } = await localDb.from('stocktakes').update({ notes: notes || null }).eq('id', stocktake.id);
        if (error) throw new Error(error.message);
      }
      const savedItem = itemsRef.current.find((row) => row.id === item.id) || item;
      onAdjustInPOS({
        productId: item.product_id,
        stocktakeId: stocktake.id,
        stocktakeItemId: item.id,
        stocktakeItemRevision: Number(savedItem.revision || 0),
        reference: stocktake.reference || stocktake.id,
      });
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setSavingForPOS(false);
    }
  };
  const saveAndContinue = async () => {
    setSavingProgress(true);
    setSaveState('saving');
    setSaveMessage('Saving counts and notes to the pharmacy server…');
    try {
      await saveDirty();
      const { error } = await localDb.from('stocktakes').update({ notes: notes || null }).eq('id', stocktake.id);
      if (error) throw new Error(error.message);
      setSaveState('saved');
      setSaveMessage('All counts and notes are saved. Continue counting when ready.');
      toast('Progress saved. You can continue counting.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setSaveState('error');
      setSaveMessage(message);
      toast(message, 'error');
    } finally {
      setSavingProgress(false);
    }
  };
  const completeStocktake = async () => {
    const message = (
      <div className="grid grid-cols-1 gap-2">
        <p>{stats.counted} of {stats.total} products counted{stats.counted < stats.total ? ' - uncounted products are left unchanged' : ''}.</p>
        <p><strong>{stats.shortageCount}</strong> shortage(s) and <strong>{stats.surplusCount}</strong> surplus(es) will be recorded only. Inventory changes only when you use Correct in POS on a variance row.</p>
        <p className="text-slate-500">The stocktake is then locked. You can still correct a recorded variance in POS if your account permits it.</p>
      </div>
    );
    if (!(await confirmDialog({ title: 'Complete stocktake?', message, confirmLabel: 'Complete count only' }))) return;
    setCompleting(true);
    try { await saveDirty(); } catch (e) { setCompleting(false); toast(e instanceof Error ? e.message : String(e), 'error'); return; }
    const { data, error } = await localDb.rpc('complete_stocktake', { p_stocktake_id: stocktake.id });
    setCompleting(false);
    if (error) { toast(error.message, 'error'); return; }
    setSummary(data);
    setStatus('completed');
    dirtyRef.current = new Set();
    setDirty(new Set());
    draftRef.current = { items: {} };
    writeLocalJson(draftKey, { items: {} });
    toast('Stocktake completed. Inventory was not changed.', 'success');
  };

  const cancelStocktake = async () => {
    if (!(await confirmDialog({ title: 'Cancel this stocktake?', message: 'No stock will be changed. Counts are kept for reference.', confirmLabel: 'Cancel stocktake', danger: true }))) return;
    const { error } = await localDb
      .from('stocktakes')
      .update({ status: 'cancelled' })
      .eq('id', stocktake.id);
    if (error) { toast(error.message, 'error'); return; }
    setStatus('cancelled');
    toast('Stocktake cancelled. No inventory was changed.', 'success');
  };

  const saveNotes = async () => {
    setSavingNotes(true);
    const { error } = await localDb.from('stocktakes').update({ notes: notes || null }).eq('id', stocktake.id);
    setSavingNotes(false);
    if (error) { toast(error.message, 'error'); return; }
    toast('Stocktake notes saved.', 'success');
  };

  const isLocked = status === 'completed' || status === 'cancelled';
  const canLaunchPOS = !!onAdjustInPOS && (status === 'in_progress' || (status === 'completed' && !adjustmentsPosted));
  const canCorrectInPOS = canLaunchPOS && stockAdjustmentsEnabled && canAdjustFromStocktake;
  const showQuickActions = !isLocked;
  const showPOSCorrectionColumn = canViewVariances && filterMode === 'variances';

  const exportCols: ExportColumn[] = [
    { key: 'product_name', label: 'Product Name', format: (_, r) => r.product_name || '' },
    { key: 'generic_name', label: 'Generic Name', format: (_, r) => r.generic_name || '' },
    { key: 'product_code', label: 'Product Code', format: (_, r) => r.product_code || '' },
    { key: 'location', label: 'Location', format: (_, r) => r.location || '' },
    { key: 'system_qty', label: 'System Qty', format: (v) => formatNumber(Number(v || 0)) },
    { key: 'counted_qty', label: 'Counted Qty', format: (v) => (v !== null && v !== undefined ? formatNumber(Number(v)) : 'Not counted') },
    { key: 'variance', label: 'Difference', format: (v) => (v !== null && v !== undefined ? formatNumber(Number(v)) : 'Not counted') },
    { key: 'unitBuyCost', label: 'Buy cost / base unit (UGX)', format: (v) => v === null || v === undefined ? '-' : formatUGX(Number(v)) },
    { key: 'unitSellPrice', label: 'Sell price / base unit (UGX)', format: (v) => v === null || v === undefined ? '-' : formatUGX(Number(v)) },
    { key: 'buyVarianceValue', label: 'Difference at buying cost (UGX)', format: (v) => v === null || v === undefined ? '-' : formatUGX(Number(v)) },
    { key: 'sellVarianceValue', label: 'Difference at selling price (UGX)', format: (v) => v === null || v === undefined ? '-' : formatUGX(Number(v)) },
    { key: 'notes', label: 'Notes' },
  ];

  const exportRows = items.map((it) => {
    const p = products[it.product_id] || it.product;
    const counted = counts[it.id] !== undefined ? Number(counts[it.id]) : it.counted_qty;
    const variance = counted !== null && counted !== undefined ? Number(counted) - it.system_qty : null;
    const values = stocktakePriceValues(variance, p?.purchase_price, p?.sell_price, p?.sell_to_base);
    return {
      product_name: p?.name || '',
      generic_name: p?.generic_name || '',
      product_code: p?.product_code || '',
      location: p?.location || '',
      system_qty: it.system_qty,
      counted_qty: counted,
      variance,
      unitBuyCost: values.unitBuyCost,
      unitSellPrice: values.unitSellPrice,
      buyVarianceValue: values.buyVarianceValue,
      sellVarianceValue: values.sellVarianceValue,
      notes: itemNotes[it.id] || it.notes || '',
    };
  });

  const batchModalProductData = batchModalProduct ? products[batchModalProduct] : null;
  const batchModalBatches = batchModalProduct ? batchDetails[batchModalProduct] || [] : [];

  return (
    <div>
      {/* Top bar */}
      <div className="flex flex-col gap-3 mb-4">
        <div className="flex items-start gap-3 min-w-0">
          <Button variant="ghost" size="sm" onClick={onBack} className="shrink-0"><ArrowLeft size={16} /> Back</Button>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold text-gray-900 tracking-tight break-words">{stocktake.reference}</h1>
            <p className="text-sm text-gray-500">Created {formatDateTime(stocktake.created_at)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isLocked && canImportWorkbook && (
            <>
              <Button variant="outline" onClick={() => void downloadStocktakeWorkbook()} disabled={importBusy || loading}>
                <FileSpreadsheet size={16} /> {importBusy ? 'Preparing…' : 'Download Excel sheet'}
              </Button>
              <Button variant="outline" onClick={() => importFileRef.current?.click()} disabled={importBusy || loading}>
                <Upload size={16} /> Upload completed sheet or document
              </Button>
              <input
                ref={importFileRef}
                type="file"
                accept=".xlsx,.xls,.xlsm,.xlsb,.csv,.txt,.docx,.pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void readStocktakeWorkbook(file);
                }}
              />
            </>
          )}
          {canExport && <ExportMenu baseName={`stocktake-${stocktake.reference}`} columns={exportCols} rows={exportRows} options={{ title: `Stocktake ${stocktake.reference}`, sheetName: 'Stocktake', summary: [
            { label: 'Products', value: String(stats.total) },
            { label: 'Counted', value: `${stats.counted}/${stats.total}` },
            { label: 'Variances', value: String(stats.varianceCount) },
            { label: 'Shortages', value: String(stats.shortageCount) },
            { label: 'Shortage buying cost', value: formatUGX(stats.shortageBuyValue) },
            { label: 'Shortage selling value', value: formatUGX(stats.shortageSellValue) },
            { label: 'Surplus buying cost', value: formatUGX(stats.surplusBuyValue) },
            { label: 'Surplus selling value', value: formatUGX(stats.surplusSellValue) },
          ]}} />}
          {!isLocked && (
            <Button variant="secondary" onClick={saveAndContinue} disabled={savingProgress || completing}>
              <Save size={16} /> {savingProgress ? 'Saving…' : 'Save & Continue'}
            </Button>
          )}
          {!isLocked && canManage && (
            <>
              <Button variant="secondary" onClick={cancelStocktake}><X size={16} /> Cancel</Button>
              <Button onClick={completeStocktake} disabled={completing}><CheckCircle2 size={16} /> {completing ? 'Completing…' : 'Complete'}</Button>
            </>
          )}
        </div>
      </div>

      {/* Progress bar */}
      {!isLocked && (
        !canEditSavedResults && items.some((item) => item.counted_qty !== null && item.counted_qty !== undefined) && (
          <Card className="mb-4 border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Saved counts are read-only for this administrator. You can still enter counts on uncounted lines; ask the main administrator to allow editing saved stocktake results.
          </Card>
        )
      )}

      {!isLocked && (
        <Card className="mb-4 p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium text-gray-700">Counting progress</span>
            <span className="text-sm text-gray-500">{stats.counted} of {stats.total} products ({progressPct}%)</span>
          </div>
          <div className="w-full bg-gray-100 rounded-full h-3 overflow-hidden">
            <div className="bg-gradient-to-r from-blue-500 to-blue-600 h-3 rounded-full transition-all duration-500" style={{ width: `${progressPct}%` }} />
          </div>
          <div className={`mt-2 text-xs ${saveState === 'error' ? 'text-red-700' : saveState === 'saved' ? 'text-emerald-700' : 'text-blue-700'}`}>
            {saveState === 'saving' ? 'Saving… ' : saveState === 'saved' ? 'Saved. ' : saveState === 'pending' ? 'Not yet saved. ' : 'Save failed. '}
            {saveMessage || (saveState === 'saved' ? 'All counts are saved to the pharmacy server.' : '')}
          </div>
        </Card>
      )}

      {draftConflicts.size > 0 && !isLocked && (
        <Card className="mb-4 border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{draftConflicts.size} recovered local count{draftConflicts.size === 1 ? '' : 's'} conflict with newer server data. Your local values are preserved but have not been saved.</span>
            <Button size="sm" variant="secondary" onClick={() => {
              const nextConflicts = new Set(draftConflicts);
              for (const itemId of nextConflicts) {
                const item = itemsRef.current.find((row) => row.id === itemId);
                if (item) markDirty(itemId, countsRef.current[itemId] || '', itemNotesRef.current[itemId] || '');
              }
              setDraftConflicts(new Set());
              setSaveMessage('Recovered local counts selected; saving them over the newer server values.');
            }}>Use my recovered counts</Button>
          </div>
        </Card>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
        <StatPill label="Counted" value={`${stats.counted} / ${stats.total}`} tone={stats.counted === stats.total ? 'emerald' : 'amber'} />
        <StatPill label="Variances Found" value={String(stats.varianceCount)} tone={stats.varianceCount > 0 ? 'amber' : 'emerald'} />
        <StatPill label="Shortages" value={`${stats.shortageCount} (${formatNumber(stats.shortageQty)})`} tone={stats.shortageCount > 0 ? 'red' : 'emerald'} />
        <StatPill label="Surpluses" value={`${stats.surplusCount} (${formatNumber(stats.surplusQty)})`} tone={stats.surplusCount > 0 ? 'amber' : 'emerald'} />
      </div>

      {stats.varianceCount > 0 && (
        <Card className="mb-4 p-3 bg-slate-50 border-slate-200">
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div><div className="text-xs text-slate-500">Shortage · buying cost</div><strong className="text-red-700">{formatUGX(stats.shortageBuyValue)}</strong></div>
            <div><div className="text-xs text-slate-500">Shortage · selling value</div><strong className="text-red-700">{formatUGX(stats.shortageSellValue)}</strong></div>
            <div><div className="text-xs text-slate-500">Surplus · buying cost</div><strong className="text-emerald-700">{formatUGX(stats.surplusBuyValue)}</strong></div>
            <div><div className="text-xs text-slate-500">Surplus · selling value</div><strong className="text-emerald-700">{formatUGX(stats.surplusSellValue)}</strong></div>
          </div>
          <p className="mt-2 text-xs text-slate-500">Buying cost uses the current purchase cost per base unit. Selling value converts the current selling price to a base-unit price; shortage and surplus are valued separately.</p>
        </Card>
      )}

      {isLocked && (
        <Card className="mb-4 p-4">
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <Lock size={16} className="text-gray-400" />
            This stocktake is {status}. Counts are locked but you can view and export the results.
          </div>
          {stats.varianceCount === 0 && <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">No differences found among {stats.counted} counted product line{stats.counted === 1 ? '' : 's'}. The recorded counts remain available below and in exports.</p>}
          {summary && (
            <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div><div className="text-xs text-slate-500">Shortage quantity · not posted</div><div className="font-semibold text-red-700">{formatNumber(summary.shortage_qty)} units</div></div>
              <div><div className="text-xs text-slate-500">Surplus quantity · not posted</div><div className="font-semibold text-brand-700">{formatNumber(summary.surplus_qty)} units</div></div>
              <div><div className="text-xs text-slate-500">Products counted</div><div className="font-semibold">{summary.counted}</div></div>
              {summary.unapplied?.length > 0 && <div className="md:col-span-4 text-amber-800 bg-amber-50 rounded-lg px-3 py-2">Not applied: {summary.unapplied.map((u) => `${u.product} (${formatNumber(u.quantity)}) - ${u.note}`).join('; ')}</div>}
            </div>
          )}
        </Card>
      )}

      {/* Search & filter */}
      {!isLocked ? (
        <CollapsibleSection id="stocktake-product-filters" title="Search & filter product lines" className="mb-4"><div className="p-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1 relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, generic, code, barcode, or location…"
                className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div className="flex gap-1 flex-wrap">
              {([
                { id: 'all', label: 'All' },
                { id: 'uncounted', label: 'Not counted' },
                ...(canViewVariances ? [{ id: 'variances' as const, label: 'Variances' }] : []),
                { id: 'matched', label: 'Matched' },
              ] as const).map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFilterMode(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                    filterMode === f.id ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div></CollapsibleSection>
      ) : (
        <CollapsibleSection id="stocktake-product-filters" title="Search & filter product lines" className="mb-4"><div className="p-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1 relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, code, or location…"
                className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div className="flex gap-1 flex-wrap">
              {([
                { id: 'all', label: 'All' },
                ...(canViewVariances ? [{ id: 'variances' as const, label: 'Variances' }] : []),
                { id: 'matched', label: 'Matched' },
              ] as const).map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFilterMode(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                    filterMode === f.id ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div></CollapsibleSection>
      )}

      {/* Items table */}
      {loading ? (
        <div className="text-center py-10 text-sm text-gray-400">Loading products…</div>
      ) : filteredItems.length === 0 ? (
        <EmptyState message={search || filterMode !== 'all' ? "No products match this filter." : "No items in this stocktake."} />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[1120px]">
              <thead className="bg-gray-50 text-xs uppercase text-gray-600">
                <tr>
                  <th className="text-left px-4 py-3">Product</th>
                  <th className="text-left px-4 py-3">Location</th>
                  <th className="text-right px-4 py-3" title="System quantity at the start of this stocktake">System</th>
                  <th className="text-right px-4 py-3" title="Physical shelf count">Count</th>
                  <th className="text-right px-4 py-3">Variance</th>
                  <th className="text-right px-4 py-3" title="Variance valued at purchase cost">Buy value</th>
                  <th className="text-right px-4 py-3" title="Variance valued at selling price">Sell value</th>
                  {showQuickActions && <th className="text-center px-4 py-3">Count tools</th>}
                  <th className="text-left px-4 py-3">Note</th>
                  {showPOSCorrectionColumn && <th className="text-right px-4 py-3">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredItems.map((it) => {
                  const p = products[it.product_id] || it.product;
                  const countedRaw = counts[it.id] !== undefined ? counts[it.id] : (it.counted_qty !== null ? String(it.counted_qty) : '');
                  const countedNum = countedRaw !== '' ? Number(countedRaw) : null;
                  const variance = countedNum !== null ? countedNum - it.system_qty : null;
                  const financial = stocktakePriceValues(variance, p?.purchase_price, p?.sell_price, p?.sell_to_base);
                  const hasVariance = variance !== null && variance !== 0;
                  const isMatched = variance !== null && variance === 0;
                  const isUncounted = countedRaw === '';
                  const resultReadOnly = isLocked || (!canEditSavedResults && it.counted_qty !== null && it.counted_qty !== undefined);
                  return (
                    <tr key={it.id} className={
                      isUncounted ? 'bg-white' :
                      hasVariance ? 'bg-red-50' :
                      isMatched ? 'bg-blue-50/50' : 'hover:bg-gray-50'
                    }>
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900">{p?.name || 'Unknown'}</div>
                        <div className="text-xs text-gray-400">
                          {p?.generic_name ? p.generic_name : ''} {p?.strength ? `· ${p.strength}` : ''}
                          {p?.batch_count ? (
                            <button onClick={() => showBatches(p.id)} className="ml-2 text-blue-600 hover:underline inline-flex items-center gap-0.5">
                              <Package size={11} /> {p.batch_count} batch{p.batch_count > 1 ? 'es' : ''}
                            </button>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{p?.location || '-'}</td>
                      <td className="px-4 py-3 text-right">
                        <span className="text-gray-700 font-medium">{formatNumber(it.system_qty)}</span>
                        <span className="text-gray-400 text-xs ml-1">{p?.base_unit}</span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {resultReadOnly ? (
                          <span className={countedNum === null ? 'text-gray-400' : 'text-gray-800 font-medium'}>
                            {countedNum !== null ? `${formatNumber(countedNum)} ${p?.base_unit}` : 'Not counted'}
                          </span>
                        ) : (
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={countedRaw}
                            onChange={(e) => {
                              const value = e.target.value.trim().startsWith('-') ? '' : e.target.value;
                              setCount(it.id, value);
                            }}
                            disabled={completing}
                            onFocus={(e) => e.target.select()}
                            className={`w-28 text-right px-2 py-1.5 border rounded-lg text-sm font-medium focus:outline-none focus:ring-2 ${
                              isUncounted
                                ? 'border-gray-200 focus:ring-blue-500 focus:border-blue-500'
                                : hasVariance
                                ? 'border-red-300 focus:ring-red-500 focus:border-red-500 bg-white'
                                : 'border-blue-300 focus:ring-blue-500 focus:border-blue-500 bg-white'
                            }`}
                            placeholder="Count"
                          />
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {variance === null ? (
                          <span className="text-gray-300">-</span>
                        ) : variance === 0 ? (
                          <span className="inline-flex items-center gap-1 text-blue-600 font-medium">
                            <Check size={14} /> Match
                          </span>
                        ) : variance > 0 ? (
                          <span className="text-blue-700 font-semibold">+{formatNumber(variance)}</span>
                        ) : (
                          <span className="text-red-600 font-semibold">{formatNumber(variance)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{financial.buyVarianceValue === null ? '-' : formatUGX(financial.buyVarianceValue)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{financial.sellVarianceValue === null ? '-' : formatUGX(financial.sellVarianceValue)}</td>
                      {showQuickActions && (
                        <td className="px-4 py-3 text-center">
                          {!resultReadOnly && <div className="inline-flex gap-1">
                            <button
                              onClick={() => markMatched(it.id, it.system_qty)}
                              disabled={completing || savingForPOS}
                              className="px-2 py-1 rounded text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 transition"
                              title="Count matches system - set counted = system"
                            >
                              Match
                            </button>
                            <button
                              onClick={() => markZero(it.id)}
                              disabled={completing || savingForPOS}
                              className="px-2 py-1 rounded text-xs bg-red-50 text-red-600 hover:bg-red-100 transition"
                              title="Not found on shelf - set counted = 0"
                            >
                              Empty
                            </button>
                          </div>}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        {isLocked ? (
                          <span className="text-gray-500 text-xs">{it.notes || '-'}</span>
                        ) : (
                          <input
                            type="text"
                            value={itemNotes[it.id] || ''}
                            maxLength={500}
                            onChange={(e) => setNote(it.id, e.target.value)}
                            disabled={completing}
                            className="w-full px-2 py-1 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
                            placeholder="Reason / note…"
                          />
                        )}
                      </td>
                      {showPOSCorrectionColumn && <td className="px-4 py-3 text-right">
                        {hasVariance && <Button
                          size="sm"
                          variant="outline"
                          disabled={!canCorrectInPOS || savingForPOS || completing}
                          loading={savingForPOS}
                          onClick={() => void correctFromPOS(it)}
                          title={!stockAdjustmentsEnabled ? 'Stock adjustments are disabled in Settings' : !canAdjustFromStocktake ? 'Permission required: Correct stocktake variances in POS' : !canLaunchPOS ? 'This variance has already been adjusted' : 'Correct this item in POS'}
                        >
                          <ShoppingCart size={13} /> Correct in POS
                        </Button>}
                      </td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Notes */}
      <Card className="mt-4 p-4">
        <label htmlFor="stocktake-notes" className="block text-xs font-medium text-gray-600 mb-1">Stocktake notes</label>
        <Textarea
          id="stocktake-notes"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          disabled={isLocked}
          placeholder="e.g. who counted, which shelves"
        />
        {!isLocked && (
          <div className="flex justify-end mt-2">
            <Button size="sm" variant="secondary" onClick={saveNotes} disabled={savingNotes}>
              {savingNotes ? 'Saving…' : 'Save Notes'}
            </Button>
          </div>
        )}
      </Card>

      {importPreview && (
        <Modal
          open
          onClose={() => {
            setImportPreview(null);
            setImportVerified(false);
            setImportVerifiedRows(new Set());
            setImportCompletedSections(new Set());
            setImportActiveSection('identity');
            setImportReviewIndex(0);
            setImportExistingExpandedKey('');
            setImportNewExpanded(false);
          }}
          title="Review stocktake workbook"
          subtitle={importFileName}
          size="xl"
          footer={(
            <>
              <Button variant="secondary" onClick={() => {
                setImportPreview(null);
                setImportVerified(false);
                setImportVerifiedRows(new Set());
                setImportCompletedSections(new Set());
                setImportActiveSection('identity');
                setImportReviewIndex(0);
              }}>Cancel</Button>
              <Button
                onClick={() => void applyStocktakeWorkbook()}
                disabled={importBusy || !importVerified || !allImportRowsVerified || importPreview.errors.length > 0
                  || (importPreview.optionalFieldsMissing.length > 0 && !skipOptionalFields)}
              >
                {importBusy ? 'Applying…' : importPreview.mode === 'new_products_only'
                  ? `Add new products${importPreview.optionalFieldsMissing.length && !skipOptionalFields ? ' (confirm blank-field skip)' : ''}`
                  : `Apply counts and add products${importPreview.optionalFieldsMissing.length && !skipOptionalFields ? ' (confirm blank-field skip)' : ''}`}
              </Button>
            </>
          )}
        >
          <div className="space-y-4">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-semibold">
                Applying this workbook adds only new products with their opening counted quantities. Existing stock and counts are not changed.
              </p>
              <p className="mt-1">Only rows on the New Products sheet are reviewed and added.</p>
            </div>
            <div className="grid grid-cols-1 gap-3">
              <StatPill label="New products to add" value={String(importPreview.newProductCount)} tone={importPreview.newProductCount ? 'emerald' : 'gray'} />
            </div>
            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
              <div>
                <div className="text-xs font-medium uppercase tracking-wide text-slate-500">New products left to review</div>
                <div className="mt-0.5 text-sm text-slate-600">Open one product, complete the required fields, then confirm</div>
              </div>
              <div className="text-3xl font-semibold tabular-nums text-slate-800" aria-live="polite">
                {remainingImportCount}
              </div>
            </div>
            <div className="flex gap-2 border-b border-slate-200" role="tablist" aria-label="Stocktake review groups">
              <button
                type="button"
                role="tab"
                aria-selected={importReviewTab === 'new'}
                className={`border-b-2 px-4 py-2 text-sm font-medium ${importReviewTab === 'new' ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
                onClick={() => { setImportReviewTab('new'); setImportReviewIndex(0); setImportNewExpanded(false); setImportActiveSection('identity'); }}
              >
                New products ({Math.max(0, newImportRowCount - savedNewCount)} left)
              </button>
            </div>
            {importReviewTab === 'existing' && (importPreview.unresolvedExistingRows?.length || 0) > 0 && (() => {
              const unresolved = importPreview.unresolvedExistingRows;
              const position = Math.min(importReviewIndex, unresolved.length - 1);
              const row = unresolved[position];
              const search = unresolvedMatchSearch.trim().toLowerCase();
              const matches = importCatalog.filter((product) => !search || [product.name, product.generic_name, product.brand_name, product.strength, product.product_code, product.barcode]
                .some((value) => String(value || '').toLowerCase().includes(search))).slice(0, 50);
              const selectedProduct = importCatalog.find((product) => product.id === unresolvedMatchProductId);
              const openItem = selectedProduct ? itemsRef.current.find((item) => item.product_id === selectedProduct.id) : undefined;
              const batches = selectedProduct ? batchDetails[selectedProduct.id] || [] : [];
              const selectedBatch = batches.find((batch) => batch.id === unresolvedMatchBatchId);
              const counted = row.counted_quantity;
              const productError = unresolvedMatchProductId && !openItem ? 'This product is not part of the open stocktake. Choose an existing stocktake product.' : '';
              const batchError = openItem && batches.length > 1 && !selectedBatch ? 'Choose the batch / lot number for this counted quantity.' : '';
              return (
                <>
                  <div className="grid grid-cols-1 gap-2">
                    {unresolved.map((unresolvedRow, unresolvedPosition) => {
                      const rowKey = `unresolved:${unresolvedPosition}`;
                      const expanded = importExistingExpandedKey === rowKey;
                      return (
                        <div key={`${rowKey}-${unresolvedRow.source_row}`} style={{ gridRow: unresolvedPosition * 2 + 1 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setImportReviewIndex(unresolvedPosition);
                            setImportExistingExpandedKey(expanded ? '' : rowKey);
                            setImportActiveSection('count');
                          }}
                          className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition ${
                            expanded
                              ? 'border-amber-400 bg-amber-50 shadow-[0_0_0_2px_rgba(251,191,36,0.18)]'
                              : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/40'
                          }`}
                          aria-expanded={expanded}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-slate-900">{unresolvedRow.name || 'Unnamed product'}</div>
                            <div className="mt-0.5 truncate text-xs text-slate-500">
                              {[unresolvedRow.strength, unresolvedRow.code || unresolvedRow.barcode, unresolvedRow.batch_no].filter(Boolean).join(' · ') || `Workbook row ${unresolvedRow.source_row}`}
                            </div>
                          </div>
                          <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-800">Needs matching</span>
                          <ChevronDown size={16} className={`shrink-0 text-slate-400 transition ${expanded ? 'rotate-180' : ''}`} />
                        </button>
                        </div>
                      );
                    })}
                  {importExistingExpandedKey.startsWith('unresolved:') && (
                    <div style={{ gridRow: position * 2 + 2 }}>
                    <section className="mt-3 rounded-xl border border-amber-300 bg-amber-50/40 p-4" role="alert">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">Resolve Existing product row {row.source_row}</h3>
                      <p className="mt-1 text-xs text-slate-600">Search the system and confirm the exact product and batch for this uploaded row.</p>
                    </div>
                    <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-800" aria-live="polite">
                      {position + 1} of {unresolved.length} unresolved
                    </span>
                  </div>
                  <div className="rounded-lg border border-amber-200 bg-white p-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div><div className="text-xs text-slate-500">Uploaded product</div><strong>{row.name || 'Unnamed product'}</strong>{row.strength && <div className="text-xs text-slate-500">{row.strength}</div>}</div>
                      <div><div className="text-xs text-slate-500">Code / barcode</div><strong>{row.code || row.barcode || 'Not provided'}</strong></div>
                      <div><div className="text-xs text-slate-500">Batch / counted quantity</div><strong>{row.batch_no || 'No batch shown'} · {counted == null ? 'Not provided' : counted}</strong></div>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="text-xs font-medium text-slate-700">Search system products
                      <input autoFocus value={unresolvedMatchSearch} onChange={(event) => setUnresolvedMatchSearch(event.target.value)} placeholder="Name, strength, code or barcode" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
                    </label>
                    <label className="text-xs font-medium text-slate-700">Match to system product
                      <select value={unresolvedMatchProductId} onChange={(event) => { setUnresolvedMatchProductId(event.target.value); setUnresolvedMatchBatchId(''); }} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm">
                        <option value="">Choose a product…</option>
                        {matches.map((product) => <option key={product.id} value={product.id}>{product.name}{product.strength ? ` · ${product.strength}` : ''}{product.product_code ? ` · ${product.product_code}` : ''}</option>)}
                      </select>
                    </label>
                  </div>
                  {selectedProduct && openItem && <label className="mt-3 block text-xs font-medium text-slate-700">Batch / lot
                    <select value={unresolvedMatchBatchId} onChange={(event) => setUnresolvedMatchBatchId(event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm" disabled={batches.length === 0}>
                      <option value="">Choose a batch…</option>
                      {batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.batch_no || 'Untracked batch'}{batch.expiry_date ? ` · expires ${formatDate(batch.expiry_date)}` : ''}</option>)}
                    </select>
                  </label>}
                  {(productError || batchError) && <p className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{productError || batchError}</p>}
                  <div className="mt-4 flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => void removeUnresolvedExistingImportRow(position)}>Delete entry</Button>
                    {canImportWorkbook && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => addUnresolvedRowToNewProducts(position)}
                      >
                        Add to Products
                      </Button>
                    )}
                    <Button size="sm" disabled={!selectedProduct || !openItem || (batches.length > 1 && !selectedBatch) || counted == null || counted < 0} onClick={() => {
                      if (!selectedProduct || !openItem) return;
                      const batch = batches.length === 1 ? batches[0] : selectedBatch;
                      if (batches.length > 1 && !batch) return;
                      setImportPreview((preview) => {
                        if (!preview) return preview;
                        const expected = Number(batch?.quantity_base || 0);
                        const existing = preview.existingProducts.find((entry) => entry.product_id === selectedProduct.id);
                        const batchEntry = { batch_id: batch?.id || null, expected_quantity: expected, counted_quantity: counted || 0 };
                        return {
                          ...preview,
                          mode: 'existing_products',
                          unresolvedExistingRows: preview.unresolvedExistingRows.filter((_, index) => index !== position),
                          existingProducts: existing
                            ? preview.existingProducts.map((entry) => entry.product_id === selectedProduct.id ? { ...entry, batches: [...entry.batches, batchEntry] } : entry)
                            : [...preview.existingProducts, { product_id: selectedProduct.id, stocktake_item_id: openItem.id, expected_revision: Number(openItem.revision || 0), batches: [batchEntry] }],
                          existingProductCount: existing ? preview.existingProductCount : preview.existingProductCount + 1,
                        };
                      });
                      setUnresolvedMatchSearch('');
                      setUnresolvedMatchProductId('');
                      setUnresolvedMatchBatchId('');
                      setImportReviewIndex(Math.max(0, position));
                      setImportVerifiedRows((previous) => new Set(previous).add(`existing:${selectedProduct.id}:${batch?.id || 'untracked'}`));
                    }}>{position < unresolved.length - 1 ? 'Resolve, confirm & go to next' : 'Resolve, confirm & finish'}</Button>
                  </div>
                    </section>
                    </div>
                  )}
                  </div>
                </>
              );
            })()}
            {importReviewTab === 'existing' && (importPreview.unresolvedExistingRows?.length || 0) === 0 && importPreview.existingProducts.length > 0 && (() => {
              const rows = importPreview.existingProducts.flatMap((entry, entryIndex) =>
                entry.batches.map((batch, batchIndex) => ({ entry, batch, entryIndex, batchIndex })));
              const position = Math.min(importReviewIndex, rows.length - 1);
              const current = rows[position];
              const product = current ? products[current.entry.product_id] : undefined;
              const key = current ? `existing:${current.entry.product_id}:${current.batch.batch_id || position}` : '';
              const verified = importVerifiedRows.has(key);
              const batchDetailsForProduct = current ? batchDetails[current.entry.product_id] || [] : [];
              const matchedBatch = current?.batch.batch_id
                ? batchDetailsForProduct.find((detail) => detail.id === current?.batch.batch_id)
                : undefined;
              const batchName = current?.batch.batch_no || matchedBatch?.batch_no || (current?.batch.batch_id ? `Batch ${current.batch.batch_id.slice(0, 8)}` : 'Untracked stock');
              const expiry = current?.batch.expiry_date || matchedBatch?.expiry_date;
              const difference = current ? current.batch.counted_quantity - current.batch.expected_quantity : 0;
              return (
                <>
                  <div className="grid grid-cols-1 gap-2">
                    {rows.map((listRow, listPosition) => {
                      const listProduct = products[listRow.entry.product_id];
                      const listKey = `existing:${listRow.entryIndex}:${listRow.batchIndex}`;
                      const expanded = importExistingExpandedKey === listKey;
                      const listVerified = importVerifiedRows.has(`existing:${listRow.entry.product_id}:${listRow.batch.batch_id || listPosition}`);
                      const listBatchDetails = batchDetails[listRow.entry.product_id] || [];
                      const listMatchedBatch = listRow.batch.batch_id
                        ? listBatchDetails.find((detail) => detail.id === listRow.batch.batch_id)
                        : undefined;
                      const listBatchName = listRow.batch.batch_no || listMatchedBatch?.batch_no || 'Untracked stock';
                      return (
                        <div key={listKey} style={{ gridRow: listPosition * 2 + 1 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setImportReviewIndex(listPosition);
                            setImportExistingExpandedKey(expanded ? '' : listKey);
                            setImportActiveSection('count');
                          }}
                          className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition ${
                            expanded
                              ? 'border-indigo-400 bg-indigo-50 shadow-[0_0_0_2px_rgba(99,102,241,0.10)]'
                              : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/40'
                          }`}
                          aria-expanded={expanded}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-slate-900">{listProduct?.name || `Product ${listRow.entry.product_id.slice(0, 8)}`}</div>
                            <div className="mt-0.5 truncate text-xs text-slate-500">
                              {[listBatchName, `${formatNumber(listRow.batch.counted_quantity)} counted`].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                          {listVerified
                            ? <span className="whitespace-nowrap rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800">Confirmed</span>
                            : <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-800">Needs confirmation</span>}
                          <ChevronDown size={16} className={`shrink-0 text-slate-400 transition ${expanded ? 'rotate-180' : ''}`} />
                        </button>
                        </div>
                      );
                    })}
                  {importExistingExpandedKey === (current ? `existing:${current.entryIndex}:${current.batchIndex}` : '') && (
                    <div style={{ gridRow: position * 2 + 2 }}>
                <section aria-labelledby="stocktake-existing-review-title" className="mt-3 rounded-xl border border-slate-200 p-4">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div>
                      <h3 id="stocktake-existing-review-title" className="text-sm font-semibold text-gray-900">Verify existing product and batch count</h3>
                      <p className="mt-1 text-xs text-slate-500">Product {position + 1} of {rows.length}</p>
                    </div>
                    {verified ? <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800">Saved / confirmed</span> : <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-800">Needs confirmation</span>}
                  </div>
                  {current && <>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <div className="font-semibold text-slate-900">{product?.name || `Product ${current.entry.product_id.slice(0, 8)}`}</div>
                      <div className="mt-1 text-xs text-slate-500">{[product?.strength, product?.dosage_form, product?.product_code].filter(Boolean).join(' · ') || current.entry.product_id}</div>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="rounded-lg border border-slate-200 p-3"><div className="text-xs text-slate-500">Batch / expiry</div><strong className="text-sm">{batchName}</strong>{expiry && <div className="text-xs text-slate-500">Expires {formatDate(expiry)}</div>}</div>
                      <div className="rounded-lg border border-slate-200 p-3"><div className="text-xs text-slate-500">System stock</div><strong>{formatNumber(current.batch.expected_quantity)} {product?.base_unit || ''}</strong></div>
                      <label className="rounded-lg border border-brand-200 bg-brand-50/30 p-3">
                        <span className="block text-xs font-medium text-slate-700">Counted quantity</span>
                        <input
                          type="number"
                          min="0"
                          value={String(current.batch.counted_quantity)}
                          onChange={(event) => updateExistingImportCount(current.entryIndex, current.batchIndex, event.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-right font-semibold"
                        />
                      </label>
                    </div>
                    <div className={`mt-3 text-sm ${difference < 0 ? 'text-red-700' : difference > 0 ? 'text-amber-700' : 'text-slate-600'}`}>
                      Difference: {difference > 0 ? '+' : ''}{formatNumber(difference)} {product?.base_unit || ''}
                    </div>
                    <div className="mt-4 flex items-center justify-between gap-2">
                      <div className="flex gap-2">
                        <Button size="sm" variant="secondary" disabled={position === 0} onClick={() => setImportReviewIndex(position - 1)}>Previous</Button>
                        <Button size="sm" variant="outline" onClick={() => void removeExistingImportBatch(current.entryIndex, current.batchIndex)}>Delete entry</Button>
                      </div>
                      <Button size="sm" onClick={() => {
                        saveAndNextImportRow(key);
                        if (position < rows.length - 1) {
                          const next = rows[position + 1];
                          setImportReviewIndex(position + 1);
                          setImportExistingExpandedKey(`existing:${next.entryIndex}:${next.batchIndex}`);
                        } else if (newImportRowCount > 0) {
                          setImportReviewTab('new');
                          setImportReviewIndex(0);
                          setImportExistingExpandedKey('');
                          setImportNewExpanded(false);
                        }
                      }}>{verified ? 'Saved — continue' : 'Confirm and save'}{position < rows.length - 1 || newImportRowCount > 0 ? ' & next' : ''}</Button>
                    </div>
                  </>}
                </section>
                  </div>
                  )}
                  </div>
                </>
              );
            })()}
            {importReviewTab === 'existing' && (importPreview.unresolvedExistingRows?.length || 0) === 0 && importPreview.existingProducts.length === 0 && (
              <div className="rounded-lg border border-slate-200 p-4 text-sm text-slate-600">
                No uploaded rows safely matched the open stocktake. Existing products remain unchanged.
              </div>
            )}
            {importReviewTab === 'new' && importPreview.newProducts.length > 0 && (() => {
              const position = Math.min(importReviewIndex, importPreview.newProducts.length - 1);
              const product = importPreview.newProducts[position];
              const lots = Array.isArray(product.lots) ? product.lots as Record<string, unknown>[] : [];
              const key = `new:${position}`;
              const verified = importVerifiedRows.has(key);
              const targetOtherCount = importTargetField
                ? importPreview.newProducts.filter((candidate, candidateIndex) => {
                    if (candidateIndex === position) return false;
                    if (['batch_no', 'manufacture_date', 'expiry_date'].includes(importTargetField)) {
                      const lots = Array.isArray(candidate.lots) ? candidate.lots as Record<string, unknown>[] : [];
                      return lots.some((lot) => lot[importTargetField] == null || String(lot[importTargetField]).trim() === '');
                    }
                    return candidate[importTargetField] == null || String(candidate[importTargetField]).trim() === '';
                  }).length
                : 0;
              const complete = String(product.name || '').trim() !== ''
                && String(product.base_unit || '').trim() !== ''
                && String(product.sell_unit || '').trim() !== ''
                && String(product.purchase_unit || '').trim() !== ''
                && Number(product.sell_to_base) > 0
                && Number(product.purchase_to_base) > 0
                && String(product.reorder_unit || '').trim() !== ''
                && Number(product.reorder_to_base) > 0
                && lots.every((lot) =>
                  lot.initial_quantity != null
                  && String(lot.batch_no || '').trim() !== ''
                  && String(lot.expiry_date || '').trim() !== ''
                );
              const identityComplete = String(product.name || '').trim() !== ''
                && String(product.base_unit || '').trim() !== '';
              const unitsComplete = String(product.sell_unit || '').trim() !== ''
                && Number(product.sell_to_base) > 0
                && String(product.purchase_unit || '').trim() !== ''
                && Number(product.purchase_to_base) > 0
                && String(product.reorder_unit || '').trim() !== ''
                && Number(product.reorder_to_base) > 0;
              const batchComplete = lots.every((lot) =>
                lot.initial_quantity != null
                && String(lot.batch_no || '').trim() !== ''
                && String(lot.expiry_date || '').trim() !== ''
              );
              return (
                <>
                  <div className="space-y-2">
                    {importPreview.newProducts.map((listProduct, listPosition) => {
                      const listLots = Array.isArray(listProduct.lots) ? listProduct.lots as Record<string, unknown>[] : [];
                      const listComplete = String(listProduct.name || '').trim() !== ''
                        && String(listProduct.base_unit || '').trim() !== ''
                        && String(listProduct.sell_unit || '').trim() !== ''
                        && String(listProduct.purchase_unit || '').trim() !== ''
                        && Number(listProduct.sell_to_base) > 0
                        && Number(listProduct.purchase_to_base) > 0
                        && String(listProduct.reorder_unit || '').trim() !== ''
                        && Number(listProduct.reorder_to_base) > 0
                        && listLots.every((lot) => lot.initial_quantity != null && String(lot.batch_no || '').trim() !== '' && String(lot.expiry_date || '').trim() !== '');
                      const expanded = importNewExpanded && position === listPosition;
                      const confirmed = importVerifiedRows.has(`new:${listPosition}`);
                      return (
                        <div key={`new-row-${listPosition}`} style={{ gridRow: listPosition * 2 + 1 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setImportReviewIndex(listPosition);
                            setImportNewExpanded(expanded ? false : true);
                            setImportActiveSection('identity');
                            setImportTargetField('');
                          }}
                          className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition ${
                            expanded
                              ? 'border-indigo-400 bg-indigo-50 shadow-[0_0_0_2px_rgba(99,102,241,0.10)]'
                              : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/40'
                          }`}
                          aria-expanded={expanded}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-slate-900">{String(listProduct.name || 'Unnamed product')}</div>
                            <div className="mt-0.5 truncate text-xs text-slate-500">
                              {[listProduct.strength, listProduct.product_code || listProduct.barcode].filter(Boolean).map(String).join(' · ') || `New product ${listPosition + 1}`}
                            </div>
                          </div>
                          {confirmed
                            ? <span className="whitespace-nowrap rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800">Confirmed</span>
                            : <span className={`whitespace-nowrap rounded-full px-2 py-1 text-xs font-semibold ${listComplete ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'}`}>{listComplete ? 'Complete' : 'Needs completion'}</span>}
                          <ChevronDown size={16} className={`shrink-0 text-slate-400 transition ${expanded ? 'rotate-180' : ''}`} />
                        </button>
                        </div>
                      );
                    })}
                  {importNewExpanded && (
                <div style={{ gridRow: position * 2 + 2 }}>
                <section aria-labelledby="stocktake-new-review-title" className="mt-3 rounded-xl border border-slate-200 p-4">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div>
                      <h3 id="stocktake-new-review-title" className="text-sm font-semibold text-gray-900">Review new product</h3>
                      <p className="mt-1 text-xs text-slate-500">Step {position + 1} of {importPreview.newProducts.length}</p>
                    </div>
                    {verified ? <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800">Saved / confirmed</span> : <span className={`rounded-full px-2 py-1 text-xs font-semibold ${complete ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'}`}>{complete ? 'Complete — confirm' : 'Needs completion'}</span>}
                  </div>
                  <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[0.7rem] font-medium uppercase tracking-wide text-slate-500">Current product</div>
                    <div className="mt-1 text-base font-medium text-slate-900">{String(product.name || 'Unnamed product')}</div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      {[product.strength, product.product_code || product.barcode].filter(Boolean).map(String).join(' · ') || 'Product details'}
                    </div>
                  </div>
                  {importTargetField && targetOtherCount > 0 && (
                    <div className="mb-3 flex items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2">
                      <span className="text-sm text-indigo-900">Other unresolved products with this field</span>
                      <span className="rounded-full bg-indigo-600 px-2.5 py-1 text-sm font-bold text-white" aria-live="polite">
                        {targetOtherCount} remaining
                      </span>
                    </div>
                  )}
                  <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {([
                      ['identity', 'Product identity', identityComplete || importCompletedSections.has(`new:${position}:identity`)],
                      ['units', 'Quantity units', unitsComplete || importCompletedSections.has(`new:${position}:units`)],
                      ['batch', 'Batch details', batchComplete || importCompletedSections.has(`new:${position}:batch`)],
                    ] as const).map(([section, label, done]) => (
                      <button
                        type="button"
                        key={section}
                        onClick={() => setImportActiveSection(section)}
                        className={`flex min-h-14 items-center justify-between rounded-xl border-2 px-3 py-2 text-left transition ${
                          importActiveSection === section
                            ? 'border-indigo-600 bg-indigo-50 shadow-[0_0_0_3px_rgba(99,102,241,0.10)]'
                            : done
                              ? 'border-slate-300 bg-white'
                              : 'border-slate-200 bg-white hover:border-indigo-300'
                        }`}
                      >
                        <span className="text-sm font-medium text-slate-800">{label}</span>
                        {done
                          ? <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-600 text-white"><Check size={14} /></span>
                          : <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />}
                      </button>
                    ))}
                  </div>
                  <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                    (importActiveSection === 'identity' && identityComplete)
                    || (importActiveSection === 'units' && unitsComplete)
                    || (importActiveSection === 'batch' && batchComplete)
                      ? 'border-slate-200 bg-slate-50'
                      : 'border-indigo-200 bg-indigo-50'
                  }`} role="status" aria-live="polite">
                    <div className="text-sm text-slate-700">
                      {importActiveSection === 'identity' && (
                        identityComplete ? 'Identity complete. Save and continue to Quantity units.' : 'Complete the red-asterisk fields in Product identity.'
                      )}
                      {importActiveSection === 'units' && (
                        unitsComplete ? 'Quantity units complete. Save and continue to Batch details.' : 'Complete the red-asterisk fields in Quantity units.'
                      )}
                      {importActiveSection === 'batch' && (
                        batchComplete ? 'Batch details complete. Save and confirm this product.' : 'Enter opening quantity, batch number, and expiry date.'
                      )}
                    </div>
                    {importActiveSection === 'identity' && (
                      <Button size="sm" disabled={!identityComplete} onClick={() => {
                        setImportCompletedSections((previous) => new Set(previous).add(`new:${position}:identity`));
                        setImportTargetField('');
                        setImportActiveSection('units');
                      }}>Save &amp; open units</Button>
                    )}
                    {importActiveSection === 'units' && (
                      <Button size="sm" disabled={!unitsComplete} onClick={() => {
                        setImportCompletedSections((previous) => new Set(previous).add(`new:${position}:units`));
                        setImportTargetField('');
                        setImportActiveSection('batch');
                      }}>Save &amp; open batches</Button>
                    )}
                    {importActiveSection === 'batch' && (
                      <Button size="sm" disabled={!batchComplete} onClick={() => {
                        setImportCompletedSections((previous) => new Set(previous).add(`new:${position}:batch`));
                        setImportTargetField('');
                        setImportActiveSection('identity');
                      }}>Save &amp; confirm product</Button>
                    )}
                  </div>
                  {importActiveSection === 'identity' && <div className="rounded-lg border border-indigo-300 bg-white p-3 ring-2 ring-indigo-100">
                    <h4 className="mb-3 text-xs font-medium uppercase tracking-wide text-slate-600">Product identity</h4>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="text-xs font-medium text-slate-700" title={fieldHint(true)}>Product name <span className="ml-0.5 text-red-600">*</span>
                        <input data-import-field="name" title={fieldHint(true)} value={String(product.name || '')} onChange={(event) => updateNewImportProduct(position, 'name', event.target.value)} className={`mt-1 w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 ${blankFieldClass(String(product.name || '').trim() === '', importTargetField === 'name')}`} />
                      </label>
                      <label className="text-xs font-medium text-slate-700" title={fieldHint(false)}>
                        Product code / barcode <span className="ml-1 text-[0.65rem] font-normal text-slate-400">Optional</span>
                        <input data-import-field="barcode" title={fieldHint(false)} value={String(product.product_code || product.barcode || '')} onChange={(event) => updateNewImportProduct(position, 'barcode', event.target.value)} className={`mt-1 w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 ${blankFieldClass(String(product.product_code || product.barcode || '').trim() === '', importTargetField === 'barcode')}`} />
                      </label>
                      <label className="text-xs font-medium text-slate-700" title={fieldHint(false)}>Strength <span className="ml-1 text-[0.65rem] font-normal text-slate-400">Optional</span>
                        <input data-import-field="strength" title={fieldHint(false)} value={String(product.strength || '')} onChange={(event) => updateNewImportProduct(position, 'strength', event.target.value)} className={`mt-1 w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(String(product.strength || '').trim() === '', importTargetField === 'strength')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                      </label>
                      <label className="text-xs font-medium text-slate-700" title={fieldHint(false)}>Generic name <span className="ml-1 text-[0.65rem] font-normal text-slate-400">Optional</span>
                        <input data-import-field="generic_name" title={fieldHint(false)} value={String(product.generic_name || '')} onChange={(event) => updateNewImportProduct(position, 'generic_name', event.target.value)} className={`mt-1 w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(String(product.generic_name || '').trim() === '', importTargetField === 'generic_name')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                      </label>
                      <label className="text-xs font-medium text-slate-700" title={fieldHint(false)}>Active ingredient <span className="ml-1 text-[0.65rem] font-normal text-slate-400">Optional</span>
                        <input data-import-field="active_ingredient" title={fieldHint(false)} value={String(product.active_ingredient || '')} onChange={(event) => updateNewImportProduct(position, 'active_ingredient', event.target.value)} className={`mt-1 w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(String(product.active_ingredient || '').trim() === '', importTargetField === 'active_ingredient')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                      </label>
                      <label className="text-xs font-medium text-slate-700" title={fieldHint(false)}>NDA / UNBS number <span className="ml-1 text-[0.65rem] font-normal text-slate-400">Optional</span>
                        <input data-import-field="nda_number" title={fieldHint(false)} value={String(product.nda_number || '')} onChange={(event) => updateNewImportProduct(position, 'nda_number', event.target.value)} className={`mt-1 w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(String(product.nda_number || '').trim() === '', importTargetField === 'nda_number')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                      </label>
                      <StocktakeUnitField
                        key={`base-${position}`}
                        label="Smallest stock unit"
                        value={String(product.base_unit || '')}
                        onChange={(value) => updateNewImportProduct(position, 'base_unit', value)}
                        field="base_unit"
                        targetField={importTargetField}
                      />
                    </div>
                  </div>}
                  {importActiveSection === 'units' && <div className="mt-3 rounded-lg border border-indigo-300 bg-white p-3 ring-2 ring-indigo-100">
                    <h4 className="mb-3 text-xs font-medium uppercase tracking-wide text-slate-600">Quantity units</h4>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <StocktakeUnitField
                        key={`sell-${position}`}
                        label="Selling unit"
                        value={String(product.sell_unit || '')}
                        onChange={(value) => updateNewImportProduct(position, 'sell_unit', value)}
                        field="sell_unit"
                        targetField={importTargetField}
                      />
                      <label className="text-xs font-medium text-slate-700" title={fieldHint(true)}>Stock units in 1 selling unit <span className="ml-0.5 text-red-600">*</span>
                        <input data-import-field="sell_to_base" type="number" min="1" value={String(product.sell_to_base || '')} onChange={(event) => updateNewImportProduct(position, 'sell_to_base', Number(event.target.value))} className={`mt-1 w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(product.sell_to_base == null || Number(product.sell_to_base) <= 0, importTargetField === 'sell_to_base')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                      </label>
                      <StocktakeUnitField
                        key={`purchase-${position}`}
                        label="Purchase unit"
                        value={String(product.purchase_unit || '')}
                        onChange={(value) => updateNewImportProduct(position, 'purchase_unit', value)}
                        field="purchase_unit"
                        targetField={importTargetField}
                      />
                      <label className="text-xs font-medium text-slate-700" title={fieldHint(true)}>Stock units in 1 purchase unit <span className="ml-0.5 text-red-600">*</span>
                        <input data-import-field="purchase_to_base" type="number" min="1" value={String(product.purchase_to_base || '')} onChange={(event) => updateNewImportProduct(position, 'purchase_to_base', Number(event.target.value))} className={`mt-1 w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(product.purchase_to_base == null || Number(product.purchase_to_base) <= 0, importTargetField === 'purchase_to_base')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                      </label>
                      <StocktakeUnitField
                        key={`reorder-${position}`}
                        label="Reorder pack unit"
                        value={String(product.reorder_unit || product.purchase_unit || '')}
                        onChange={(value) => {
                          updateNewImportProduct(position, 'reorder_unit', value);
                          const conversion = value.toLowerCase() === String(product.base_unit || '').toLowerCase() ? 1
                            : value.toLowerCase() === String(product.sell_unit || '').toLowerCase() ? Number(product.sell_to_base || 1)
                              : value.toLowerCase() === String(product.purchase_unit || '').toLowerCase() ? Number(product.purchase_to_base || 1)
                                : Number(product.reorder_to_base || 1);
                          updateNewImportProduct(position, 'reorder_to_base', conversion);
                        }}
                        field="reorder_unit"
                        targetField={importTargetField}
                      />
                      <label className="text-xs font-medium text-slate-700" title={fieldHint(true)}>Stock units in 1 reorder pack <span className="ml-0.5 text-red-600">*</span>
                        <input data-import-field="reorder_to_base" type="number" min="1" value={String(product.reorder_to_base || '')} onChange={(event) => updateNewImportProduct(position, 'reorder_to_base', Number(event.target.value))} className={`mt-1 w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(product.reorder_to_base == null || Number(product.reorder_to_base) <= 0, importTargetField === 'reorder_to_base')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                      </label>
                      <label className="text-xs font-medium text-slate-700" title={fieldHint(false)}>Selling price per selling unit <span className="ml-1 text-[0.65rem] font-normal text-slate-400">Optional</span>
                        <input data-import-field="sell_price" type="number" min="0" step="0.01" value={String(product.sell_price ?? '')} onChange={(event) => updateNewImportProduct(position, 'sell_price', event.target.value === '' ? null : Number(event.target.value))} className={`mt-1 w-full rounded-md border px-3 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(product.sell_price == null || String(product.sell_price).trim() === '', importTargetField === 'sell_price')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                      </label>
                    </div>
                  </div>}
                  {importActiveSection === 'batch' && lots.length > 0 && <div className="mt-3 rounded-lg border border-indigo-300 bg-white p-3 ring-2 ring-indigo-100">
                    <h4 className="mb-3 text-xs font-medium uppercase tracking-wide text-slate-600">Batch details and opening quantity</h4>
                    <div className="space-y-2">
                    {lots.map((lot, lotIndex) => (
                      <div key={lotIndex} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-4">
                        <label className="text-xs font-medium text-slate-700" title={fieldHint(true)}>Batch / lot <span className="ml-0.5 text-red-600">*</span>
                          <input data-import-field="batch_no" title={fieldHint(true)} value={String(lot.batch_no || '')} onChange={(event) => updateNewImportLot(position, lotIndex, 'batch_no', event.target.value)} className={`mt-1 w-full rounded-md border px-2 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(String(lot.batch_no || '').trim() === '', importTargetField === 'batch_no')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                        </label>
                        <label className="text-xs font-medium text-slate-700" title={fieldHint(true)}>Opening quantity <span className="ml-0.5 text-red-600">*</span>
                          <input data-import-field="initial_quantity" type="number" min="0" value={String(lot.initial_quantity ?? '')} onChange={(event) => updateNewImportLot(position, lotIndex, 'initial_quantity', Number(event.target.value))} className={`mt-1 w-full rounded-md border px-2 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(lot.initial_quantity == null || lot.initial_quantity === '', importTargetField === 'initial_quantity')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                        </label>
                        <label className="text-xs font-medium text-slate-700" title={fieldHint(product.track_manufacture_date === true)}>Manufacture date {product.track_manufacture_date === true ? <span className="ml-0.5 text-red-600">*</span> : <span className="ml-1 text-[0.65rem] font-normal text-slate-400">Optional</span>}
                          <input data-import-field="manufacture_date" title={fieldHint(product.track_manufacture_date === true)} type="date" value={String(lot.manufacture_date || '')} onChange={(event) => updateNewImportLot(position, lotIndex, 'manufacture_date', event.target.value)} className={`mt-1 w-full rounded-md border px-2 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(String(lot.manufacture_date || '').trim() === '', importTargetField === 'manufacture_date')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                        </label>
                        <label className="text-xs font-medium text-slate-700" title={fieldHint(true)}>Expiry date <span className="ml-0.5 text-red-600">*</span>
                          <input data-import-field="expiry_date" title={fieldHint(true)} type="date" value={String(lot.expiry_date || '')} onChange={(event) => updateNewImportLot(position, lotIndex, 'expiry_date', event.target.value)} className={`mt-1 w-full rounded-md border px-2 py-2 text-sm text-slate-900 shadow-sm outline-none ${blankFieldClass(String(lot.expiry_date || '').trim() === '', importTargetField === 'expiry_date')} focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100`} />
                        </label>
                      </div>
                    ))}
                    </div>
                  </div>}
                  <div className="mt-4 flex items-center justify-between gap-2">
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => void removeNewImportProduct(position)}>Delete entry</Button>
                    </div>
                    <Button size="sm" disabled={!complete || !identityComplete || !unitsComplete || !batchComplete} onClick={() => {
                      saveAndNextImportRow(key);
                      setImportCompletedSections((previous) => new Set(previous).add(`new:${position}:identity`).add(`new:${position}:units`).add(`new:${position}:batch`));
                      if (position < importPreview.newProducts.length - 1) {
                        setImportReviewIndex(position + 1);
                        setImportNewExpanded(true);
                      } else {
                        setImportNewExpanded(false);
                      }
                      setImportActiveSection('identity');
                    }}>{verified ? 'Saved — continue' : 'Confirm and save'}{position < importPreview.newProducts.length - 1 ? ' & next' : ' product'}</Button>
                  </div>
                </section>
                </div>
                  )}
                  </div>
                </>
              );
            })()}
            {importReviewTab === 'new' && importPreview.newProducts.length === 0 && (
              <div className="rounded-lg border border-slate-200 p-4 text-sm text-slate-600">
                No unmatched new products were found. All uploaded rows matched the open stocktake or no valid new-product rows were present.
              </div>
            )}
            {importPreview.optionalFieldsMissing.length > 0 && (
              <section className="rounded-lg border border-amber-200 bg-amber-50 p-4" aria-labelledby="stocktake-optional-fields-title">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 id="stocktake-optional-fields-title" className="text-sm font-semibold text-amber-950">
                      Optional blank fields
                    </h3>
                    <p className="mt-1 text-sm text-amber-900">
                      Blank optional values can be skipped and will use the system default or remain blank. Mandatory fields marked with * cannot be skipped and block saving until completed.
                    </p>
                  </div>
                  {skipOptionalFields ? (
                    <Button size="sm" variant="outline" onClick={() => setSkipOptionalFields(false)} disabled={importBusy}>
                      Review the workbook
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setSkipOptionalFields(true)} disabled={importBusy}>
                      Skip blank optional fields
                    </Button>
                  )}
                </div>
                {skipOptionalFields ? (
                  <p className="mt-3 rounded-md bg-white/70 px-3 py-2 text-sm text-amber-900" role="status">
                    Optional blanks will be skipped or use the system's normal defaults. All mandatory fields must still be completed; required blanks block saving.
                  </p>
                ) : (
                  <div className="mt-3 rounded-md border border-amber-100 bg-white p-3">
                    <ul className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                      {importPreview.optionalFieldsMissing.map(({ field, label }) => {
                        const remaining = importPreview.newProducts.filter((product) => {
                          if (['batch_no', 'manufacture_date', 'expiry_date'].includes(field)) {
                            const lots = Array.isArray(product.lots) ? product.lots as Record<string, unknown>[] : [];
                            return lots.some((lot) => lot[field] == null || String(lot[field]).trim() === '');
                          }
                          return product[field] == null || String(product[field]).trim() === '';
                        }).length;
                        if (remaining === 0) return null;
                        return (
                          <li key={field}>
                            <button
                              type="button"
                              onClick={() => openOptionalField(field)}
                              className="flex w-full items-center justify-between rounded-lg border border-slate-300 bg-white px-3 py-2 text-left text-slate-800 transition hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-900 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                            >
                              <span>{label}</span>
                              <span className="ml-2 whitespace-nowrap rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                                {remaining} remaining
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </section>
            )}
            {importPreview.errors.filter((error) =>
              !/could not be matched|open stocktake is missing|product\/batch from the open stocktake is missing|missing a downloaded product\/batch/i.test(error)).length > 0 ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3" role="alert">
                <h3 className="text-sm font-semibold text-red-800">Fix these workbook rows before applying</h3>
                <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto text-sm">
                  {importPreview.errors
                    .filter((error) => !/could not be matched|open stocktake is missing|product\/batch from the open stocktake is missing|missing a downloaded product\/batch/i.test(error))
                    .map((error, index) => (
                      <li key={`${index}-${error}`}>
                        <button
                          type="button"
                          onClick={() => openImportError(error)}
                          className="flex w-full items-center justify-between rounded-lg border border-red-200 bg-white px-3 py-2 text-left text-red-700 transition hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-900 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                        >
                          <span>{error}</span>
                          <span className="ml-3 whitespace-nowrap text-xs font-medium text-indigo-700">Go to field →</span>
                        </button>
                      </li>
                    ))}
                </ul>
              </div>
            ) : (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                Every product and batch is matched and listed above. The import is applied as one server transaction; if stock changed since download, the entire import is rejected and no rows are changed.
              </div>
            )}
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-800">
              <input
                type="checkbox"
                checked={importVerified}
                onChange={(event) => setImportVerified(event.target.checked)}
                disabled={importBusy}
                className="mt-0.5 h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500"
              />
              <span>Every New Product has been completed and saved in the review. Add only these reviewed new products as one transaction.</span>
            </label>
          </div>
        </Modal>
      )}

      {addProductRowIndex !== null && importPreview?.unresolvedExistingRows[addProductRowIndex] && (
        <ProductModal
          initialName={importPreview.unresolvedExistingRows[addProductRowIndex].name || ''}
          initialProduct={{
            base_unit: importPreview.unresolvedExistingRows[addProductRowIndex].base_unit || '',
            sell_unit: importPreview.unresolvedExistingRows[addProductRowIndex].sell_unit || '',
            sell_to_base: 1,
            purchase_unit: importPreview.unresolvedExistingRows[addProductRowIndex].purchase_unit || '',
            purchase_to_base: 10,
            reorder_unit: importPreview.unresolvedExistingRows[addProductRowIndex].purchase_unit || '',
            reorder_to_base: 10,
            strength: importPreview.unresolvedExistingRows[addProductRowIndex].strength || '',
            barcode: importPreview.unresolvedExistingRows[addProductRowIndex].barcode || '',
            product_code: importPreview.unresolvedExistingRows[addProductRowIndex].code || '',
            dosage_form: importPreview.unresolvedExistingRows[addProductRowIndex].dosage_form || '',
            item_type: 'medicine',
            status: 'active',
            track_batch: true,
            track_expiry: true,
          }}
          products={importCatalog}
          categories={importCategories}
          suppliers={importSuppliers}
          canViewCosts={hasPermission('can_view_costs')}
          canViewProfits={hasPermission('can_view_profits')}
          canConfigureEfris={isOwner}
          onCategoryAdded={(category) => setImportCategories((current) => [...current.filter((item) => item.id !== category.id), category].sort((left, right) => left.name.localeCompare(right.name)))}
          onClose={() => setAddProductRowIndex(null)}
          onSaved={(savedProduct) => {
            if (!savedProduct) {
              toast('The product was saved, but it could not be returned to the stocktake review.', 'error');
              setAddProductRowIndex(null);
              return;
            }
            const position = addProductRowIndex;
            const row = importPreview.unresolvedExistingRows[position];
            if (!row) {
              setAddProductRowIndex(null);
              return;
            }
            setImportCatalog((current) => [...current.filter((item) => item.id !== savedProduct.id), savedProduct].sort((left, right) => left.name.localeCompare(right.name)));
            setImportPreview((preview) => {
              if (!preview) return preview;
              const initialQuantity = row.counted_quantity == null ? 0 : Number(row.counted_quantity);
              return {
                ...preview,
                mode: preview.existingProducts.length > 0 ? 'existing_products' : 'new_products_only',
                unresolvedExistingRows: preview.unresolvedExistingRows.filter((_, index) => index !== position),
                newProducts: [...preview.newProducts, {
                  ...savedProduct,
                  initial_quantity: initialQuantity,
                  lots: [{
                    initial_quantity: initialQuantity,
                    batch_no: row.batch_no,
                    manufacture_date: row.manufacture_date,
                    expiry_date: row.expiry_date,
                  }],
                }],
                newProductCount: preview.newProductCount + 1,
              };
            });
            setAddProductRowIndex(null);
            setImportReviewTab('new');
            setImportReviewIndex(importPreview.newProducts.length);
            setImportNewExpanded(true);
            setImportActiveSection('identity');
            toast(`${savedProduct.name} was added to Products and linked to this stocktake row.`, 'success');
          }}
        />
      )}

      {/* Batch detail modal */}
      {batchModalProduct && batchModalProductData && (
        <Modal open onClose={() => setBatchModalProduct(null)} title={`Batches - ${batchModalProductData.name}`} size="md">
          <div className="space-y-3">
            <p className="text-sm text-gray-500">
              System stock: <strong>{formatNumber(batchModalProductData.system_stock)} {batchModalProductData.base_unit}</strong> across {batchModalBatches.length} active batch{batchModalBatches.length !== 1 ? 'es' : ''}.
            </p>
            {batchModalBatches.length === 0 ? (
              <EmptyState message="No active batches with stock." />
            ) : (
              <div className="overflow-x-auto border border-gray-200 rounded-lg">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-xs uppercase text-gray-600">
                    <tr>
                      {tracksBatch(batchModalProductData) && <th className="text-left px-3 py-2">Batch No.</th>}
                      {tracksManufactureDate(batchModalProductData) && <th className="text-left px-3 py-2">Manufactured</th>}
                      <th className="text-right px-3 py-2">Qty (base)</th>
                      {tracksExpiry(batchModalProductData) && <><th className="text-left px-3 py-2">Expiry</th><th className="text-right px-3 py-2">Days Left</th></>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {batchModalBatches.map((b) => {
                      const days = tracksExpiry(batchModalProductData) ? daysUntil(b.expiry_date) : null;
                      return (
                        <tr key={b.id}>
                          {tracksBatch(batchModalProductData) && <td className="px-3 py-2 font-medium text-gray-800">{b.batch_no}</td>}
                          {tracksManufactureDate(batchModalProductData) && <td className="px-3 py-2 text-gray-600">{b.manufacture_date || '-'}</td>}
                          <td className="px-3 py-2 text-right">{formatNumber(b.quantity_base)}</td>
                          {tracksExpiry(batchModalProductData) && <><td className="px-3 py-2 text-gray-600">{b.expiry_date || '-'}</td><td className={`px-3 py-2 text-right font-medium ${days !== null && days < 0 ? 'text-red-600' : days !== null && days < 60 ? 'text-amber-600' : 'text-gray-600'}`}>
                            {days !== null ? `${days}d` : '-'}
                          </td></>}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
