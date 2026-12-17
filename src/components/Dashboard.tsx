 
import { openReport } from '@/lib/reportLink';
import { NetProfitCard, useCanSeeNetProfit } from '@/components/NetProfit';
import { useEffect, useState } from 'react';
import { apiRequest, localDb, formatUGX, formatNumber, daysUntil, dayStartIso, dayEndIso, todayKey, localDateKey, formatDate, formatDateTime } from '@/lib/local-db';
import { Card, CardHeader, Loading, Badge, Button, CollapsibleSection } from '@/components/ui';
import { Page } from '@/components/AppShell';
import { TrendingUp, AlertTriangle, Clock, Banknote, Smartphone, Users, Truck, Boxes, ShoppingCart, ArrowRight, Landmark, CreditCard, Monitor, Receipt } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { getTillId } from '@/lib/till';
import { addBusinessDays, businessDateKey, businessDayEndIso, businessDayStartIso, filterBusinessDateRows, formatBusinessDay } from '@/lib/businessTime';
import { useBusinessDay } from '@/lib/useBusinessDay';

type Alert = { id: string; name: string; detail: string; tone: 'red' | 'amber' };

export function Dashboard({ setPage }: { setPage: (p: Page) => void }) {
  const { hasPermission, profile, settings } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const canViewCosts = hasPermission('can_view_costs');
  const canViewProfits = hasPermission('can_view_profits');
  const canNet = useCanSeeNetProfit();
  const canSales = hasPermission('can_view_sales');
  const { businessDay, error: businessDayError } = useBusinessDay();
  const alertDays = Number(settings.expiry_alert_days || 90);
  const [loading, setLoading] = useState(true);
  const [kpi, setKpi] = useState({ salesCount: 0, sales: 0, profit: 0, cash: 0, momo: 0, other: 0, credit: 0, payables: 0, stockValue: 0, low: 0, expiring: 0, expired: 0 });
  const [tillCount, setTillCount] = useState(0);
  const [chart, setChart] = useState<{ key: string; label: string; total: number }[]>([]);
  const [top, setTop] = useState<{ name: string; qty: number; total: number }[]>([]);
  const [recent, setRecent] = useState<any[]>([]);
  const [expiryAlerts, setExpiryAlerts] = useState<Alert[]>([]);
  const [lowAlerts, setLowAlerts] = useState<Alert[]>([]);
  const [glovoSales, setGlovoSales] = useState({ count: 0, total: 0 });
  const [glovoSalesError, setGlovoSalesError] = useState(false);
  // Reload when a low stock notice arrives, so the Reorder list card is up to date.
  const [stockTick, setStockTick] = useState(0);
  useEffect(() => { const h = () => setStockTick((x) => x + 1); window.addEventListener('pharmacy-stock-event', h); return () => window.removeEventListener('pharmacy-stock-event', h); }, []);

  useEffect(() => {
    let alive = true;
    if (!businessDay) return () => { alive = false; };
    (async () => {
      const t = businessDay.businessDate;
      const timeZone = businessDay.businessTimeZone;
      const localToday = todayKey();
      const localWeekStart = todayKey(-6);
      const queryStart = [dayStartIso(localWeekStart), businessDayStartIso(addBusinessDays(t, -6), timeZone)].sort()[0];
      const [sales7, pays, custBal, supBal, batches, products] = await Promise.all([
        localDb.from('sales').select('id, reference, total, created_at, business_date, status, served_by, till_id, customer:customers(name), sale_items(product_id, product_name, quantity_sell, quantity_base, unit, line_total, cost_price)').eq('status', 'completed').gte('created_at', queryStart).order('created_at', { ascending: false }),
        localDb.from('sale_payments').select('method, amount, sale:sales(status)').gte('created_at', businessDayStartIso(t, timeZone)).lte('created_at', businessDayEndIso(t, timeZone)),
        localDb.rpc('customer_balances'),
        isAdmin ? localDb.rpc('supplier_balances') : Promise.resolve({ data: {} }),
        localDb.from('batches').select('*, product:products(name, base_unit, track_expiry)').gt('quantity_base', 0),
        localDb.from('products').select('id, name, min_stock, base_unit, reorder_qty, track_expiry').eq('status', 'active'),
      ]);
      if (!alive) return;
      const allSales = (sales7.data || []) as any[];
      const week = allSales.filter((s) => { const key = localDateKey(s.created_at); return key >= localWeekStart && key <= localToday; });
      const todays = filterBusinessDateRows(allSales, t, timeZone);
      let profit = 0;
      todays.forEach((s) => (s.sale_items || []).forEach((it: any) => { profit += Number(it.line_total) - Number(it.cost_price || 0) * Number(it.quantity_base); }));
      const p = ((pays.data || []) as any[]).filter((x) => x.sale?.status !== 'voided');
      const sum = (f: (x: any) => boolean) => p.filter(f).reduce((s, x) => s + Number(x.amount), 0);
      const batchRows = (batches.data || []) as any[];
      let stockValue = 0; const qty: Record<string, number> = {}; const expiring: Alert[] = []; const expired: Alert[] = [];
      for (const b of batchRows) {
        if (!['active', 'quarantined'].includes(b.status)) continue;
        const expiryTracked = b.product?.track_expiry !== false;
        const d = daysUntil(b.expiry_date);
        if (b.status === 'active' && (!expiryTracked || d === null || d >= 0)) { qty[b.product_id] = (qty[b.product_id] || 0) + Number(b.quantity_base); stockValue += Number(b.quantity_base) * Number(b.purchase_cost || 0); }
        if (expiryTracked && d !== null && d < 0) expired.push({ id: b.id, name: b.product?.name || 'Unknown', detail: `Batch ${b.batch_no} · ${formatNumber(b.quantity_base)} ${b.product?.base_unit || ''} · expired ${formatDate(b.expiry_date)}`, tone: 'red' });
        else if (expiryTracked && d !== null && d <= alertDays && b.status === 'active') expiring.push({ id: b.id, name: b.product?.name || 'Unknown', detail: `Batch ${b.batch_no} · ${formatNumber(b.quantity_base)} ${b.product?.base_unit || ''} · ${d} day${d === 1 ? '' : 's'} left`, tone: d <= 30 ? 'red' : 'amber' });
      }
      const low = ((products.data || []) as any[]).filter((pr) => (qty[pr.id] || 0) <= Number(pr.min_stock || 0) && Number(pr.min_stock || 0) > 0)
        .sort((a, b) => (qty[a.id] || 0) / (a.min_stock || 1) - (qty[b.id] || 0) / (b.min_stock || 1))
        .map((pr) => ({ id: pr.id, name: pr.name, detail: `${formatNumber(qty[pr.id] || 0)} ${pr.base_unit} left · minimum ${formatNumber(pr.min_stock)}`, tone: (qty[pr.id] || 0) === 0 ? 'red' : 'amber' } as Alert));
      const days = Array.from({ length: 7 }, (_, i) => { const key = todayKey(i - 6); return { key, label: new Date(`${key}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short' }), total: 0 }; });
      week.forEach((s) => { const d = days.find((x) => x.key === localDateKey(s.created_at)); if (d) d.total += Number(s.total); });
      const tmap: Record<string, { name: string; qty: number; total: number }> = {};
      week.forEach((s) => (s.sale_items || []).forEach((it: any) => { const n = it.product_name || 'Unknown'; tmap[n] = tmap[n] || { name: n, qty: 0, total: 0 }; tmap[n].qty += Number(it.quantity_base); tmap[n].total += Number(it.line_total); }));
      const cb = Object.values((custBal.data || {}) as Record<string, number>).reduce((a, b) => a + Number(b), 0);
      const sb = Object.values((supBal.data || {}) as Record<string, number>).reduce((a, b) => a + Number(b), 0);
      setKpi({ salesCount: todays.length, sales: todays.reduce((s, x) => s + Number(x.total), 0), profit, cash: sum((x) => x.method === 'cash'), momo: sum((x) => x.method === 'mobile_money'), other: sum((x) => x.method === 'bank' || x.method === 'card'), credit: cb, payables: sb, stockValue, low: low.length, expiring: expiring.length, expired: expired.length });
      setChart(days);
      setTop(Object.values(tmap).sort((a, b) => b.total - a.total).slice(0, 6));
      setRecent(week.slice(0, 8));
      setExpiryAlerts([...expired, ...expiring.sort((a, b) => a.detail.localeCompare(b.detail))].slice(0, 8));
      setLowAlerts(low.slice(0, 8));
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [isAdmin, alertDays, stockTick, businessDay]);
  useEffect(() => {
    if (!canSales || settings.hide_glovo_sales_card) return;
    let alive = true;
    const refresh = async () => {
      const today = todayKey();
      const from = `${today.slice(0, 7)}-01`;
      try {
        const rows = await apiRequest(`/api/reports/glovo-sales?from=${from}&to=${today}`);
        if (alive) { setGlovoSales({ count: rows.length, total: rows.reduce((sum: number, row: any) => sum + Number(row.total || 0), 0) }); setGlovoSalesError(false); }
      } catch {
        if (alive) setGlovoSalesError(true);
      }
    };
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 30000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [canSales, settings.hide_glovo_sales_card]);
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      const { data } = await localDb.rpc('till_count');
      if (alive && typeof data === 'number') setTillCount(data);
    };
    void localDb.rpc('register_till', { p_till_id: getTillId() }).then(({ data }) => {
      if (alive && typeof data?.count === 'number') setTillCount(data.count);
    });
    const timer = window.setInterval(() => { void refresh(); }, 30000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  if (!businessDay && businessDayError) return <Card className="p-5 text-sm text-red-800">Today's figures could not be loaded because the pharmacy business date is unavailable: {businessDayError}</Card>;
  if (loading || !businessDay) return <Loading label="Loading today's figures…" />;
  const max = Math.max(...chart.map((c) => c.total), 1);
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const Tile = ({ label, value, icon: Icon, tone = 'brand', onClick, sub }: { label: string; value: string; icon: typeof TrendingUp; tone?: 'brand' | 'amber' | 'red' | 'sky'; onClick?: () => void; sub?: string }) => {
    const tones = { brand: 'bg-brand-50 text-brand-700', amber: 'bg-amber-50 text-amber-700', red: 'bg-red-50 text-red-700', sky: 'bg-sky-50 text-sky-700' };
    return (
      <button type="button" onClick={onClick} className="text-left bg-white rounded-xl border border-slate-200/80 shadow-card p-4 hover:border-brand-300 transition min-w-0">
        <div className="flex items-center justify-between gap-2"><span className="text-xs font-medium text-slate-500">{label}</span><span className={`w-7 h-7 rounded-lg flex items-center justify-center ${tones[tone]}`}><Icon size={15} /></span></div>
        <div className="mt-2 text-xl font-semibold text-slate-900 tabular break-words">{value}</div>
        {sub && <div className="text-xs text-slate-500 mt-0.5">{sub}</div>}
      </button>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-[1.55rem] font-bold text-slate-900 tracking-tight">{greet}, {profile?.full_name?.split(' ')[0]}</h1><p className="text-sm text-slate-500">{formatBusinessDay(businessDay.businessDate, businessDay.businessTimeZone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p></div>
        <Button onClick={() => setPage('pos')}><ShoppingCart size={16} /> New sale</Button>
      </div>
      {businessDayError && <Card className="p-3 text-sm text-amber-900 bg-amber-50">The pharmacy server could not confirm the latest business date: {businessDayError}</Card>}

      {canSales && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
          <Tile label="Today's sales" value={formatUGX(kpi.sales)} sub={`${kpi.salesCount} sale${kpi.salesCount === 1 ? '' : 's'}`} icon={ShoppingCart} onClick={() => openReport({ report: 'sales_summary', from: businessDay.businessDate, to: businessDay.businessDate })} />
          <Tile label="Receipts today" value={formatNumber(kpi.salesCount)} icon={Receipt} onClick={() => openReport({ report: 'sales_list', from: businessDay.businessDate, to: businessDay.businessDate })} />
          {!settings.hide_glovo_sales_card && <Tile label="Glovo sales this month" value={glovoSalesError ? 'Unavailable' : formatUGX(glovoSales.total)} sub={glovoSalesError ? 'Open Reports to retry' : `${glovoSales.count} linked sale${glovoSales.count === 1 ? '' : 's'}`} icon={Truck} tone="amber" onClick={() => openReport({ report: 'glovo_sales', from: `${todayKey().slice(0, 7)}-01`, to: todayKey() })} />}
          <Tile label="Tills connected" value={formatNumber(tillCount)} icon={Monitor} sub="Active in the last 2 minutes" />
          {canViewProfits && <Tile label="Today's gross profit" value={formatUGX(kpi.profit)} sub={kpi.sales ? `${Math.round((kpi.profit / kpi.sales) * 100)}% margin` : undefined} icon={TrendingUp} onClick={() => openReport({ report: 'profit', from: businessDay.businessDate, to: businessDay.businessDate })} />}
          <Tile label="Cash received today" value={formatUGX(kpi.cash)} icon={Banknote} onClick={() => openReport({ report: 'cashup' })} />
          <Tile label="Mobile Money today" value={formatUGX(kpi.momo)} sub={kpi.other ? `Bank/card: ${formatUGX(kpi.other)}` : undefined} icon={Smartphone} tone="sky" onClick={() => openReport({ report: 'cashup' })} />
          <Tile label="Customers owe you" value={formatUGX(kpi.credit)} icon={Users} tone="amber" onClick={() => openReport({ report: 'debtors' })} />
          {isAdmin && <Tile label="You owe suppliers" value={formatUGX(kpi.payables)} icon={Truck} tone="amber" onClick={() => openReport({ report: 'creditors' })} />}
          {canViewCosts && <Tile label="Stock value (at cost)" value={formatUGX(kpi.stockValue)} icon={Boxes} onClick={() => openReport({ report: 'inventory' })} />}
          <Tile label="Low / out of stock" value={formatNumber(kpi.low)} icon={AlertTriangle} tone={kpi.low ? 'amber' : 'brand'} onClick={() => openReport({ report: 'reorder' })} />
          <Tile label={`Expiring in ${alertDays} days`} value={formatNumber(kpi.expiring)} icon={Clock} tone={kpi.expiring ? 'amber' : 'brand'} onClick={() => openReport({ report: 'expiry' })} />
          <Tile label="Expired batches on hand" value={formatNumber(kpi.expired)} icon={AlertTriangle} tone={kpi.expired ? 'red' : 'brand'} onClick={() => openReport({ report: 'expiry' })} />
        </div>
      )}

      {canSales && <MoneyReceived businessDate={businessDay.businessDate} businessTimeZone={businessDay.businessTimeZone} />}
      {canNet && <NetProfitCard onOpenReport={() => openReport({ report: 'net_profit' })} />}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <AlertList title="Expiry watch" subtitle={`Expired or within ${alertDays} days`} items={expiryAlerts} empty="No batches are near expiry." onMore={() => openReport({ report: 'expiry' })} />
        <AlertList title="Reorder list" subtitle="At or below the minimum stock level" items={lowAlerts} empty="Nothing needs reordering." onMore={() => openReport({ report: 'reorder' })} />
      </div>

      {canSales && (
        <CollapsibleSection id="dashboard-sales-activity" title="Sales activity" subtitle="Sales trend and best sellers for the last seven days.">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 p-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Sales - last 7 days" subtitle={`Total ${formatUGX(chart.reduce((s, c) => s + c.total, 0))}`} />
            <div className="px-4 pb-4">
              <div className="flex items-end gap-2 h-48">
                {chart.map((c) => (
                  <div key={c.key} className="flex-1 h-full flex flex-col items-center justify-end gap-1.5 min-w-0">
                    <span className="text-[0.65rem] text-slate-500 tabular">{c.total ? Math.round(c.total / 1000).toLocaleString('en-UG') + 'k' : ''}</span>
                    <div className={`w-full max-w-[44px] rounded-t-md ${c.key === todayKey() ? 'bg-brand-600' : 'bg-brand-300'}`} style={{ height: `${(c.total / max) * 78}%`, minHeight: c.total ? 4 : 1 }} title={`${c.label}: ${formatUGX(c.total)}`} />
                    <span className={`text-xs ${c.key === todayKey() ? 'font-semibold text-slate-800' : 'text-slate-500'}`}>{c.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </Card>
          <Card>
            <CardHeader title="Best sellers this week" subtitle="By value" />
            <div className="px-4 pb-4 space-y-2.5">
              {top.length === 0 ? <p className="text-sm text-slate-500 py-6 text-center">No sales this week yet.</p> : top.map((p, i) => (
                <div key={p.name} className="flex items-center gap-3"><span className="w-6 h-6 rounded-full bg-brand-50 text-brand-700 text-xs font-semibold flex items-center justify-center">{i + 1}</span><div className="min-w-0 flex-1"><div className="text-sm font-medium text-slate-800 truncate">{p.name}</div><div className="text-xs text-slate-500">{formatUGX(p.total)}</div></div></div>
              ))}
            </div>
          </Card>
        </div>
        </CollapsibleSection>
      )}

      {canSales && (
        <CollapsibleSection id="dashboard-recent-sales" title="Recent sales" action={<Button size="sm" variant="ghost" onClick={() => setPage('pos')}>Open POS <ArrowRight size={14} /></Button>}>
        <Card className="border-0 shadow-none rounded-none">
          {recent.length === 0 ? <p className="text-sm text-slate-500 pb-6 text-center">No sales recorded yet.</p> : (
            <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Receipt</th><th>Time</th><th>Customer</th><th>Items</th><th className="num">Total</th></tr></thead><tbody>
              {recent.map((s) => <tr key={s.id}><td className="font-medium">{s.reference}</td><td className="text-slate-500 whitespace-nowrap">{formatDateTime(s.created_at)}</td><td>{s.customer?.name || 'Walk-in'}</td><td className="text-slate-600">{(s.sale_items || []).map((i: any) => i.product_name).filter(Boolean).slice(0, 3).join(', ')}</td><td className="num font-medium">{formatUGX(s.total)}</td></tr>)}
            </tbody></table></div>
          )}
        </Card>
        </CollapsibleSection>
      )}
    </div>
  );
}

function AlertList({ title, subtitle, items, empty, onMore }: { title: string; subtitle: string; items: Alert[]; empty: string; onMore: () => void }) {
  return (
    <Card>
      <CardHeader title={title} subtitle={subtitle} action={<Button size="sm" variant="ghost" onClick={onMore}>View all <ArrowRight size={14} /></Button>} />
      <div className="px-4 pb-3">
        {items.length === 0 ? <p className="text-sm text-slate-500 py-4">{empty}</p> : (
          <ul className="divide-y divide-slate-100">
            {items.map((a) => <li key={a.id} className="py-2 flex items-start justify-between gap-3"><div className="min-w-0"><div className="text-sm font-medium text-slate-800">{a.name}</div><div className="text-xs text-slate-500">{a.detail}</div></div><Badge color={a.tone}>{a.tone === 'red' ? 'Urgent' : 'Soon'}</Badge></li>)}
          </ul>
        )}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ money received by method */
const METHODS = [
  { id: 'cash', label: 'Cash', color: '#059669', icon: Banknote },
  { id: 'mobile_money', label: 'Mobile Money', color: '#d97706', icon: Smartphone },
  { id: 'bank', label: 'Bank', color: '#2563eb', icon: Landmark },
  { id: 'card', label: 'Card', color: '#7c3aed', icon: CreditCard },
] as const;
type Period = 'today' | '7d' | 'month';

/** Money actually received (sales paid now + customer debt collected), by payment method. */
function MoneyReceived({ businessDate, businessTimeZone }: { businessDate: string; businessTimeZone: string }) {
  const [period, setPeriod] = useState<Period>('today');
  const [data, setData] = useState<{ totals: Record<string, number>; sales: Record<string, number>; debt: Record<string, number>; days: { key: string; label: string; by: Record<string, number> }[] } | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const t = period === 'today' ? businessDate : todayKey();
      const from = period === 'today' ? businessDate : period === '7d' ? todayKey(-6) : todayKey(-(new Date().getDate() - 1));
      const start = period === 'today' ? businessDayStartIso(from, businessTimeZone) : dayStartIso(from);
      const end = period === 'today' ? businessDayEndIso(t, businessTimeZone) : dayEndIso(t);
      const [sp, cp] = await Promise.all([
        localDb.from('sale_payments').select('method, amount, kind, created_at, sale:sales(status)').gte('created_at', start).lte('created_at', end),
        localDb.from('customer_payments').select('method, amount, created_at').gte('created_at', start).lte('created_at', end),
      ]);
      if (!alive) return;
      const zero = () => Object.fromEntries(METHODS.map((m) => [m.id, 0])) as Record<string, number>;
      const totals = zero(); const sales = zero(); const debt = zero();
      const keys: string[] = []; for (let k = from; k <= t; k = nextDay(k)) keys.push(k);
      const days = keys.map((key) => ({ key, label: new Date(`${key}T00:00:00`).toLocaleDateString('en-GB', period === 'month' ? { day: 'numeric' } : { weekday: 'short' }), by: zero() }));
      const add = (method: string, amount: number, at: string, bucket: Record<string, number>) => {
        if (!(method in totals)) return;
        totals[method] += amount; bucket[method] += amount;
        const key = period === 'today' ? businessDateKey(at, businessTimeZone) : localDateKey(at);
        const d = days.find((x) => x.key === key); if (d) d.by[method] += amount;
      };
      for (const x of (sp.data || []) as any[]) if (x.kind !== 'debt_payment' && x.sale?.status !== 'voided') add(x.method, Number(x.amount), x.created_at, sales);
      // Debt collected: from customer payments when visible (includes old opening balances), otherwise from sale payment lines.
      if (cp.error) { for (const x of (sp.data || []) as any[]) if (x.kind === 'debt_payment' && x.sale?.status !== 'voided') add(x.method, Number(x.amount), x.created_at, debt); }
      else for (const x of (cp.data || []) as any[]) add(x.method, Number(x.amount), x.created_at, debt);
      setData({ totals, sales, debt, days });
    })().catch(() => setData(null));
    return () => { alive = false; };
  }, [period, businessDate, businessTimeZone]);
  const total = data ? Object.values(data.totals).reduce((a, b) => a + b, 0) : 0;
  const top = data ? Math.max(1, ...data.days.map((d) => Object.values(d.by).reduce((a, b) => a + b, 0))) : 1;
  const label = period === 'today' ? 'today' : period === '7d' ? 'in the last 7 days' : 'this month';
  return (
    <Card>
      <CardHeader title="Money received by payment method" subtitle={`${formatUGX(total)} received ${label}`} action={
        <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">{([['today', 'Today'], ['7d', '7 days'], ['month', 'This month']] as [Period, string][]).map(([id, l]) => <button key={id} type="button" onClick={() => setPeriod(id)} className={`px-2.5 py-1 text-xs rounded-md ${period === id ? 'bg-white shadow-sm font-semibold text-slate-900' : 'text-slate-600'}`}>{l}</button>)}</div>
      } />
      {!data ? <div className="px-4 pb-4"><Loading /></div> : (
        <div className="px-4 pb-4 grid grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-5">
          <div>
            <div className="flex h-3 rounded-full overflow-hidden bg-slate-100 mb-4" role="img" aria-label="Share of money received by method">
              {METHODS.map((m) => data.totals[m.id] > 0 && <div key={m.id} style={{ width: `${(data.totals[m.id] / (total || 1)) * 100}%`, background: m.color }} title={`${m.label}: ${formatUGX(data.totals[m.id])}`} />)}
            </div>
            <ul className="space-y-3">
              {METHODS.map((m) => { const v = data.totals[m.id]; const Icon = m.icon; const pct = total ? Math.round((v / total) * 100) : 0; return (
                <li key={m.id} className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: `${m.color}1a`, color: m.color }}><Icon size={16} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2 text-sm"><span className="font-medium text-slate-800">{m.label}</span><span className="tabular font-semibold text-slate-900">{formatUGX(v)}</span></div>
                    <div className="flex justify-between gap-2 text-xs text-slate-500"><span>{data.debt[m.id] > 0 ? `Sales ${formatUGX(data.sales[m.id])} · debts ${formatUGX(data.debt[m.id])}` : 'From sales'}</span><span className="tabular">{pct}%</span></div>
                  </div>
                </li>
              ); })}
            </ul>
          </div>
          {period === 'today' ? (
            <div className="grid grid-cols-2 gap-3 content-start">
              {METHODS.map((m) => <div key={m.id} className="rounded-xl border border-slate-200 p-3"><div className="text-xs text-slate-500">{m.label}</div><div className="text-lg font-semibold tabular" style={{ color: m.color }}>{formatUGX(data.totals[m.id])}</div></div>)}
            </div>
          ) : (
            <div>
              <div className="flex items-end gap-1 h-44">
                {data.days.map((d) => { const dayTotal = Object.values(d.by).reduce((a, b) => a + b, 0); return (
                  <div key={d.key} className="flex-1 h-full flex flex-col justify-end items-center gap-1 min-w-0" title={`${formatDate(d.key)}: ${formatUGX(dayTotal)}\n${METHODS.map((m) => `${m.label}: ${formatUGX(d.by[m.id])}`).join('\n')}`}>
                    <div className="w-full max-w-[40px] flex flex-col-reverse rounded-t-md overflow-hidden" style={{ height: `${(dayTotal / top) * 85}%`, minHeight: dayTotal ? 3 : 1 }}>
                      {METHODS.map((m) => d.by[m.id] > 0 && <div key={m.id} style={{ height: `${(d.by[m.id] / (dayTotal || 1)) * 100}%`, background: m.color }} />)}
                    </div>
                    <span className={`text-[0.65rem] ${d.key === todayKey() ? 'font-semibold text-slate-800' : 'text-slate-500'}`}>{d.label}</span>
                  </div>
                ); })}
              </div>
              <div className="flex flex-wrap gap-3 mt-2 text-xs text-slate-600">{METHODS.map((m) => <span key={m.id} className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: m.color }} />{m.label}</span>)}</div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
function nextDay(key: string) { const d = new Date(`${key}T12:00:00`); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
