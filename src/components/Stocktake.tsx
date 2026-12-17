import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { localDb, formatUGX, formatNumber, formatDate, formatDateTime, daysUntil } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { Product, Batch, Stocktake as StocktakeType, StocktakeItemRow, StocktakeStatus, StocktakePOSAdjustment, tracksExpiry, tracksBatch, tracksManufactureDate } from '@/lib/types';
import { ArchiveRecordAction } from '@/components/ArchiveRecords';
import { activeRecords } from '@/lib/recordArchive';
import { Button, Card, Textarea, Modal, Badge, PageHeader, EmptyState, ExportMenu, StatPill, toast, confirmDialog, CollapsibleSection } from '@/components/ui';
import { ExportColumn } from '@/lib/exports';
import { stocktakePriceValues } from '@/lib/stocktakeReport';
import { takeAuditTarget } from '@/lib/auditTarget';
import { readLocalJson, writeLocalJson } from '@/lib/offlineStorage';
import { reconcileStocktakeDraft, StocktakeDraftItem } from '@/lib/stocktakeDraft';
import { Plus, ClipboardList, ArrowLeft, Search, Check, X, Edit2, Lock, CheckCircle2, Package, Save, ShoppingCart } from 'lucide-react';

type ProductWithStock = Product & { system_stock: number; batch_count: number };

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
  const { hasPermission, profile, adminCan, settings } = useAuth();
  const canManage = hasPermission('can_manage_products');
  const canExport = hasPermission('can_export_reports');
  const canViewVariances = profile?.role === 'admin'
    ? adminCan('admin_view_stocktake_variances')
    : hasPermission('can_view_stocktake_variances');
  const canAdjustFromStocktake = profile?.role === 'admin'
    ? adminCan('admin_stocktake') && adminCan('admin_adjust_stock_from_stocktake')
    : canManage && hasPermission('can_adjust_stock_from_stocktake');
  const stockAdjustmentsEnabled = settings.stock_adjustments_enabled !== false;
  const canEditSavedResults = profile?.role !== 'admin' || adminCan('admin_edit_stocktake');
  const [items, setItems] = useState<StocktakeItemRow[]>([]);
  const [products, setProducts] = useState<Record<string, ProductWithStock>>({});
  const [batchDetails, setBatchDetails] = useState<Record<string, Batch[]>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StocktakeStatus>(stocktake.status);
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
  const correctFromPOS = async (item: StocktakeItemRow) => {
    const countOnlyCompleted = status === 'completed' && stocktake.adjustments_posted !== true;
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
      <div className="space-y-2">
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
  const canLaunchPOS = !!onAdjustInPOS && (status === 'in_progress' || (status === 'completed' && stocktake.adjustments_posted !== true));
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
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
        <Button variant="ghost" size="sm" onClick={onBack} className="shrink-0"><ArrowLeft size={16} /> Back</Button>
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">{stocktake.reference}</h1>
          <p className="text-sm text-gray-500">Created {formatDateTime(stocktake.created_at)}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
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
