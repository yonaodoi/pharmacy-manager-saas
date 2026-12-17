import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest, formatDateTime, formatUGX } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { Button, Modal, toast, confirmDialog } from '@/components/ui';
import { ArchiveRecordAction } from '@/components/ArchiveRecords';
import { Bell, FileCheck2, Truck } from 'lucide-react';
import type { Page } from '@/components/AppShell';

type EfrisCandidate = { id: string; reference?: string; total: number; created_at: string; efris_status?: string; efris_error?: string };
type GlovoOrder = { id: string; order_id: string; store_id: string; status: string; payload: { order_code?: string; estimated_total_price?: number; currency?: string; order_time?: string; products?: { name?: string; quantity?: number; price?: number }[]; customer?: { name?: string } } };

export function IntegrationQuickActions({ setPage }: { setPage: (page: Page) => void }) {
  const { profile, isOwner, adminCan, hasPermission, canViewEfris, canViewGlovo } = useAuth();
  const maySubmitEfris = canViewEfris && (isOwner || (profile?.role === 'admin' ? adminCan('admin_settings') : hasPermission('can_submit_efris')));
  const [efrisStatus, setEfrisStatus] = useState<{ configured?: boolean; reason?: string } | null>(null);
  const [candidates, setCandidates] = useState<EfrisCandidate[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [efrisOpen, setEfrisOpen] = useState(false);
  const [orders, setOrders] = useState<GlovoOrder[]>([]);
  const [glovoOpen, setGlovoOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const tasks: Promise<void>[] = [];
    if (canViewEfris) tasks.push(apiRequest('/api/efris/status').then(setEfrisStatus).catch(() => undefined));
    if (canViewGlovo) tasks.push(apiRequest('/api/glovo/orders?limit=50').then(setOrders).catch(() => undefined));
    await Promise.all(tasks);
  }, [canViewEfris, canViewGlovo]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 12000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const loadCandidates = async () => {
    try { setCandidates(await apiRequest('/api/efris/candidates?limit=50')); }
    catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
  };
  const openEfris = () => { setSelected([]); setEfrisOpen(true); void loadCandidates(); };
  const submitSelected = async () => {
    if (!maySubmitEfris) return;
    if (!selected.length) return;
    if (!(await confirmDialog({ title: `Send ${selected.length} selected invoice${selected.length === 1 ? '' : 's'} to EFRIS?`, message: 'Only these manually selected invoices will be sent. If a response is uncertain, check the EFRIS portal before any retry.', confirmLabel: 'Send selected now' }))) return;
    setBusy(true);
    try {
      const result = await apiRequest('/api/efris/bulk', { saleIds: selected, action: 'manual' }, 'POST');
      const accepted = (result.results || []).filter((item: any) => item.status === 'accepted').length;
      const count = (result.results || []).length;
      toast(`EFRIS accepted ${accepted} of ${count} selected invoice${count === 1 ? '' : 's'}${accepted < count ? '; review the remaining results' : ''}.`, accepted === count ? 'success' : 'error');
      setSelected([]);
      setEfrisOpen(false);
      void refresh();
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
    finally { setBusy(false); }
  };

  const pendingOrders = useMemo(() => orders.filter((order) => !['cancelled', 'picked_up'].includes(order.status)), [orders]);
  const reviewOrder = (order: GlovoOrder) => {
    try { sessionStorage.setItem('pm-glovo-selected-order', JSON.stringify(order)); } catch { /* POS will still receive the event when already open */ }
    setPage('pos');
    window.setTimeout(() => window.dispatchEvent(new CustomEvent('pharmacy-glovo-order-selected', { detail: order })), 80);
    setGlovoOpen(false);
  };

  if (!canViewEfris && !canViewGlovo) return null;
  return (
    <>
      <div className="no-print mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm" data-testid="integration-quick-actions">
        <span className="mr-auto inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><Bell size={14} /> Integrations</span>
        {canViewEfris && <Button size="sm" variant="outline" onClick={openEfris} data-testid="quick-efris">
          <FileCheck2 size={14} /> EFRIS{efrisStatus?.configured === false ? ' · setup needed' : ''}
        </Button>}
        {canViewGlovo && <Button size="sm" variant="outline" onClick={() => { setGlovoOpen(true); void refresh(); }} data-testid="quick-glovo">
          <Truck size={14} /> Glovo orders{pendingOrders.length ? ` · ${pendingOrders.length}` : ''}
        </Button>}
      </div>
      {efrisOpen && <Modal open onClose={() => setEfrisOpen(false)} title="Submit selected invoices to EFRIS" subtitle="Manual submission only. Choose invoices explicitly." size="lg" footer={<><Button variant="secondary" onClick={() => setEfrisOpen(false)}>Close</Button><Button loading={busy} disabled={!maySubmitEfris || !selected.length || efrisStatus?.configured !== true} onClick={() => void submitSelected()}><FileCheck2 size={15} /> Send selected now</Button></>}>
        <div className="space-y-3">
          {efrisStatus?.configured !== true && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{efrisStatus?.reason || 'EFRIS certificate setup is not complete. The main administrator can configure it in Admin Controls → Main Administrator Only → EFRIS.'}</p>}
          <p className="text-sm text-slate-600">Completed invoices only; accepted, submitting, or uncertain invoices are excluded.</p>
          <div className="max-h-[55vh] overflow-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
            {candidates.length === 0 ? <p className="p-4 text-sm text-slate-500">No eligible invoices found.</p> : candidates.map((sale) => (
              <label key={sale.id} className="flex items-start gap-3 p-3 hover:bg-slate-50 cursor-pointer">
                <input type="checkbox" className="mt-1 accent-brand-600" checked={selected.includes(sale.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, sale.id] : current.filter((id) => id !== sale.id))} />
                <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-slate-800">{sale.reference || sale.id}</span><span className="block text-xs text-slate-500">{formatDateTime(sale.created_at)} · {sale.efris_status || 'not submitted'}{sale.efris_error ? ` · ${sale.efris_error}` : ''}</span></span>
                <span className="text-sm font-semibold tabular text-slate-800">{formatUGX(sale.total)}</span>
              </label>
            ))}
          </div>
        </div>
      </Modal>}
      {glovoOpen && <Modal open onClose={() => setGlovoOpen(false)} title="Glovo order notifications" subtitle="Review the order and match each item to Pharmacy Manager stock before selling." size="lg">
        <div className="space-y-3 max-h-[65vh] overflow-y-auto">
          {!orders.length ? <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">No Glovo orders received. The public HTTPS webhook and Glovo onboarding must both be active before orders arrive.</div> : orders.map((order) => (
            <div key={order.id} className="rounded-lg border border-slate-200 p-3" data-testid="glovo-order">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><div className="font-semibold text-slate-800">Order {order.payload.order_code || order.order_id}</div><div className="text-xs text-slate-500">{order.payload.order_time || ''} · {order.status.replace(/_/g, ' ')}</div></div>
                <div className="flex flex-wrap gap-2">
                  {!['cancelled', 'picked_up'].includes(order.status) && <Button size="sm" onClick={() => reviewOrder(order)}>Review in POS</Button>}
                  <ArchiveRecordAction table="glovo_orders" recordId={order.id} module="glovo" recordName={`Glovo order ${order.payload.order_code || order.order_id}`} onArchived={() => setOrders((current) => current.filter((item) => item.id !== order.id))} />
                </div>
              </div>
              <div className="mt-2 text-sm text-slate-700">{(order.payload.products || []).map((product, index) => <div key={`${product.name}-${index}`}>{product.quantity} × {product.name}</div>)}</div>
              {order.payload.estimated_total_price !== undefined && <div className="mt-2 text-xs text-slate-500">Glovo estimated total: {order.payload.currency || ''} {(Number(order.payload.estimated_total_price) / 100).toFixed(2)} · confirm local pricing at POS.</div>}
              {order.status === 'cancelled' && <p className="mt-2 text-xs font-medium text-red-700">Glovo reported this order cancelled. Do not prepare it.</p>}
            </div>
          ))}
        </div>
      </Modal>}
    </>
  );
}
