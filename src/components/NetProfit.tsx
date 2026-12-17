/*
 * Net profit: what is really left after cost of goods, stock losses and running expenses.
 * Used on the Dashboard (card with a period switch) and in Reports → Net profit.
 */
import { useEffect, useState } from 'react';
import { localDb, formatUGX, formatMoney, formatDate, todayKey } from '@/lib/local-db';
import type { Mode } from '@/lib/mode';
import { Card, CardHeader, Loading } from '@/components/ui';
import { useAuth } from '@/lib/auth';

export type PL = { revenue: number; sales: number; discounts: number; other_income: number; cogs: number; gross: number; losses: number; expenses: number; net: number; gross_margin: number | null; net_margin: number | null };
export type NetProfitData = { from: string; to: string; totals: PL; by_day: (PL & { date: string })[]; by_month: (PL & { month: string })[]; expense_categories: { category: string; amount: number }[]; accounts: { code: string; name: string; type: string; amount: number }[] };

export async function fetchNetProfit(from: string, to: string, mode?: Mode): Promise<NetProfitData> {
  const { data, error } = await localDb.rpc('net_profit', { p_from: from, p_to: to }, mode);
  if (error) throw new Error(error.message);
  return data as NetProfitData;
}
/** May this person see net profit (it shows costs and expenses)? */
export function useCanSeeNetProfit() {
  const { hasPermission, profile, adminCan } = useAuth();
  if (!hasPermission('can_view_profits')) return false;
  return profile?.role === 'admin' ? adminCan('admin_net_profit') : hasPermission('can_view_expenses') && hasPermission('can_view_net_profit');
}
const pct = (v: number | null) => (v === null ? '-' : `${v}%`);
const monthName = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });

/* Profit bridge: Revenue → minus cost of goods → Gross profit → minus losses → minus expenses → Net profit. */
export function ProfitBridge({ t }: { t: PL }) {
  const max = Math.max(1, t.revenue, t.gross, Math.abs(t.net));
  const neg = Math.min(0, t.net, t.gross);
  const span = max - neg;
  const pos = (v: number) => ((v - neg) / span) * 100;
  const steps: { label: string; from: number; to: number; amount: number; kind: 'total' | 'minus' | 'result' }[] = [
    { label: 'Sales', from: 0, to: t.revenue, amount: t.revenue, kind: 'total' },
    { label: 'Cost of goods', from: t.revenue, to: t.gross, amount: -t.cogs, kind: 'minus' },
    { label: 'Gross profit', from: 0, to: t.gross, amount: t.gross, kind: 'result' },
    { label: 'Stock losses', from: t.gross, to: t.gross - t.losses, amount: -t.losses, kind: 'minus' },
    { label: 'Expenses', from: t.gross - t.losses, to: t.net, amount: -t.expenses, kind: 'minus' },
    { label: t.net >= 0 ? 'Net profit' : 'Net loss', from: 0, to: t.net, amount: t.net, kind: 'result' },
  ];
  return (
    <div className="space-y-2.5" role="img" aria-label={`Sales ${formatUGX(t.revenue)}, gross profit ${formatUGX(t.gross)}, net profit ${formatUGX(t.net)}`} data-testid="profit-bridge">
      {steps.map((s) => {
        const a = Math.min(s.from, s.to); const b = Math.max(s.from, s.to);
        const isNet = s.label === 'Net profit' || s.label === 'Net loss';
        const color = s.kind === 'minus' ? (s.label.startsWith('Cost') ? 'bg-rose-400' : s.label.startsWith('Stock') ? 'bg-amber-400' : 'bg-slate-400') : s.kind === 'total' ? 'bg-brand-300' : isNet ? (t.net >= 0 ? 'bg-brand-600' : 'bg-red-600') : 'bg-brand-500';
        return (
          <div key={s.label} className="grid grid-cols-[7.5rem_minmax(0,1fr)_7.5rem] items-center gap-3 text-sm">
            <div className={`truncate ${s.kind === 'minus' ? 'text-slate-600 pl-3' : 'font-semibold text-slate-800'}`}>{s.kind === 'minus' ? '- ' : ''}{s.label}</div>
            <div className="relative h-6 rounded bg-slate-100">
              {neg < 0 && <div className="absolute top-0 bottom-0 w-px bg-slate-400" style={{ left: `${pos(0)}%` }} />}
              {Math.abs(s.amount) > 0 && <div className={`absolute top-0.5 bottom-0.5 rounded ${color}`} style={{ left: `${pos(a)}%`, width: `${Math.max(0.4, pos(b) - pos(a))}%` }} />}
            </div>
            <div className={`text-right tabular ${isNet ? `font-bold ${t.net >= 0 ? 'text-brand-700' : 'text-red-700'}` : s.kind === 'minus' ? 'text-slate-600' : 'font-semibold text-slate-800'}`}>{(s.kind === 'minus' || isNet) && s.amount < 0 ? '-' : ''}{formatMoney(Math.abs(s.amount))}</div>
          </div>
        );
      })}
    </div>
  );
}

/* Net profit per day or month: green above the line, red below. */
export function NetTrend({ points }: { points: { label: string; net: number; gross: number }[] }) {
  if (!points.length) return <p className="text-sm text-slate-500 py-6 text-center">No sales or expenses in this period.</p>;
  const max = Math.max(1, ...points.map((p) => Math.abs(p.net)), ...points.map((p) => Math.abs(p.gross)));
  const hasNeg = points.some((p) => p.net < 0);
  const H = 150; const zero = hasNeg ? H / 2 : H;
  const scale = (hasNeg ? H / 2 : H) / max;
  const step = points.length > 45 ? Math.ceil(points.length / 12) : points.length > 16 ? Math.ceil(points.length / 8) : 1;
  return (
    <div data-testid="net-trend">
      <div className="relative flex items-stretch gap-[3px]" style={{ height: H }}>
        <div className="absolute left-0 right-0 border-t border-slate-300" style={{ top: zero }} />
        {points.map((p) => {
          const gh = Math.abs(p.gross) * scale; const nh = Math.abs(p.net) * scale;
          return (
            <div key={p.label} className="relative flex-1 min-w-[3px] group" title={`${p.label}: net ${formatUGX(p.net)} (gross ${formatUGX(p.gross)})`}>
              <div className="absolute left-0 right-0 rounded-sm bg-brand-100" style={p.gross >= 0 ? { top: zero - gh, height: gh } : { top: zero, height: gh }} />
              <div className={`absolute left-[18%] right-[18%] rounded-sm ${p.net >= 0 ? 'bg-brand-600' : 'bg-red-500'}`} style={p.net >= 0 ? { top: zero - nh, height: nh } : { top: zero, height: nh }} />
            </div>
          );
        })}
      </div>
      <div className="flex gap-[3px] mt-1.5">{points.map((p, i) => <div key={p.label} className="flex-1 min-w-[3px] text-[0.62rem] text-slate-500 text-center overflow-visible whitespace-nowrap">{i % step === 0 ? p.label : ''}</div>)}</div>
      <div className="flex flex-wrap gap-4 mt-3 text-xs text-slate-600"><span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-brand-100" /> Gross profit</span><span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-brand-600" /> Net profit</span>{hasNeg && <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-red-500" /> Loss</span>}</div>
    </div>
  );
}

export function trendPoints(d: NetProfitData) {
  const days = d.by_day; const fromD = new Date(`${d.from}T12:00:00`); const toD = new Date(`${d.to}T12:00:00`);
  const nDays = Math.round((toD.getTime() - fromD.getTime()) / 86400000) + 1;
  if (nDays <= 62) {
    const map = new Map(days.map((x) => [x.date, x]));
    return Array.from({ length: nDays }, (_, i) => { const x = new Date(fromD); x.setDate(x.getDate() + i); const k = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; const r = map.get(k); return { label: x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }), net: r?.net || 0, gross: r?.gross || 0 }; });
  }
  return d.by_month.map((m) => ({ label: monthName(m.month), net: m.net, gross: m.gross }));
}

/* Dashboard card. */
const PERIODS = [{ id: 'today', label: 'Today' }, { id: 'week', label: '7 days' }, { id: 'month', label: 'This month' }, { id: 'last', label: 'Last month' }] as const;
type Period = (typeof PERIODS)[number]['id'];
function periodRange(p: Period) {
  const t = todayKey();
  if (p === 'today') return { from: t, to: t };
  if (p === 'week') return { from: todayKey(-6), to: t };
  if (p === 'month') return { from: `${t.slice(0, 8)}01`, to: t };
  const d = new Date(`${t.slice(0, 8)}01T12:00:00`); d.setDate(0);
  const last = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: `${last.slice(0, 8)}01`, to: last };
}
export function NetProfitCard({ onOpenReport }: { onOpenReport?: () => void }) {
  const [period, setPeriod] = useState<Period>(() => { try { return (localStorage.getItem('pm-net-period') as Period) || 'month'; } catch { return 'month'; } });
  const [data, setData] = useState<NetProfitData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true; setError('');
    const r = periodRange(period);
    fetchNetProfit(r.from, r.to).then((d) => { if (alive) setData(d); }).catch((e) => { if (alive) setError(e instanceof Error ? e.message : String(e)); });
    try { localStorage.setItem('pm-net-period', period); } catch { /* ignore */ }
    return () => { alive = false; };
  }, [period]);
  const t = data?.totals;
  return (
    <div data-testid="net-profit-card"><Card>
      <CardHeader title="Net profit" subtitle={data ? `${formatDate(data.from)}${data.from !== data.to ? ` - ${formatDate(data.to)}` : ''} · after cost of goods, stock losses and expenses` : 'After cost of goods, stock losses and expenses'} action={
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs" role="radiogroup" aria-label="Period">
          {PERIODS.map((p) => <button key={p.id} type="button" role="radio" aria-checked={period === p.id} onClick={() => setPeriod(p.id)} className={`px-2.5 py-1 rounded-md font-medium ${period === p.id ? 'bg-white shadow-sm text-slate-900' : 'text-slate-600 hover:text-slate-900'}`}>{p.label}</button>)}
        </div>} />
      <div className="px-5 pb-5">
        {error ? <p className="text-sm text-red-700">{error}</p> : !t ? <Loading /> : (
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_17rem] gap-6 items-center">
            <ProfitBridge t={t} />
            <div className="space-y-3">
              <div className={`rounded-xl p-4 ${t.net >= 0 ? 'bg-brand-50 ring-1 ring-brand-200' : 'bg-red-50 ring-1 ring-red-200'}`}>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t.net >= 0 ? 'Net profit' : 'Net loss'}</div>
                <div className={`text-2xl font-bold tabular mt-1 ${t.net >= 0 ? 'text-brand-800' : 'text-red-700'}`} data-testid="net-profit-value">{formatUGX(t.net)}</div>
                <div className="text-xs text-slate-600 mt-1">Net margin {pct(t.net_margin)} · Gross margin {pct(t.gross_margin)}</div>
              </div>
              {data!.expense_categories.length > 0 && <div className="text-xs text-slate-600"><div className="font-semibold text-slate-700 mb-1">Biggest expenses</div>{data!.expense_categories.slice(0, 3).map((c) => <div key={c.category} className="flex justify-between py-0.5"><span className="truncate">{c.category}</span><span className="tabular">{formatMoney(c.amount)}</span></div>)}</div>}
              {onOpenReport && <button type="button" onClick={onOpenReport} className="text-sm font-medium text-brand-700 hover:underline">Open the full net profit report →</button>}
            </div>
          </div>
        )}
      </div>
    </Card></div>
  );
}
