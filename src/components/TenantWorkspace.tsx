import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertCircle, Boxes, CheckCircle2, FolderTree, Loader2, Package, Plus, Receipt, RefreshCw,
  ShoppingCart, Stethoscope, Truck, Users, Wallet,
} from 'lucide-react';
import { tenantRequest, type TenantPublicIdentity } from '@/lib/tenant-api';

type Category = { id: string; name: string; medicine_class?: string | null };

const SUMMARY_LIMIT = 5000;
const SUMMARY: { table: string; label: string; icon: typeof Package }[] = [
  { table: 'products', label: 'Products', icon: Package },
  { table: 'categories', label: 'Categories', icon: FolderTree },
  { table: 'customers', label: 'Customers', icon: Users },
  { table: 'suppliers', label: 'Suppliers', icon: Truck },
  { table: 'batches', label: 'Stock batches', icon: Boxes },
  { table: 'sales', label: 'Sales', icon: Receipt },
  { table: 'purchases', label: 'Purchases', icon: ShoppingCart },
  { table: 'expenses', label: 'Expenses', icon: Wallet },
];

const MEDICINE_CLASS_LABELS: Record<string, string> = { otc: 'OTC', pom: 'Prescription', mixed: 'Mixed' };
const fieldClass = 'w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:ring-4 focus:ring-brand-100/80';

function countLabel(count: number) {
  return count >= SUMMARY_LIMIT ? `${SUMMARY_LIMIT.toLocaleString('en-UG')}+` : count.toLocaleString('en-UG');
}

export function TenantWorkspace({ identity, token }: { identity: TenantPublicIdentity; token: string }) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [categories, setCategories] = useState<Category[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true); else setRefreshing(true);
    setError('');
    try {
      const [summary, categoryResult] = await Promise.all([
        Promise.all(SUMMARY.map(async ({ table }) => {
          const result = await tenantRequest<{ data: unknown[] }>('/api/tenant-business/query', token, {
            table, action: 'select', select: 'id', limit: SUMMARY_LIMIT,
          });
          return [table, Array.isArray(result.data) ? result.data.length : 0] as const;
        })),
        tenantRequest<{ data: Category[] }>('/api/tenant-business/query', token, {
          table: 'categories', action: 'select', select: 'id, name, medicine_class',
          orders: [{ field: 'name', ascending: true }], limit: SUMMARY_LIMIT,
        }),
      ]);
      setCounts(Object.fromEntries(summary));
      setCategories(Array.isArray(categoryResult.data) ? categoryResult.data : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [token]);

  useEffect(() => { void load(true); }, [load]);

  const addCategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setSaving(true); setError(''); setNotice('');
    try {
      await tenantRequest('/api/tenant-business/query', token, {
        table: 'categories', action: 'insert',
        payload: { name: String(data.get('name') || ''), medicine_class: String(data.get('medicineClass') || 'otc') },
        returning: true, select: 'id, name, medicine_class', single: 'single',
      });
      form.reset();
      setNotice('Category saved.');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="tenant-workspace-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-brand-100"><Stethoscope size={20} /></span>
          <div>
            <h2 id="tenant-workspace-heading" className="text-lg font-semibold tracking-tight text-slate-950">Business workspace</h2>
            <p className="text-xs text-slate-500">{identity.tenant.name} · {identity.tenant.pharmacyId}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading || refreshing}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:border-brand-200 hover:bg-brand-50 disabled:opacity-60"
        >
          {refreshing ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
          <AlertCircle size={17} className="mt-0.5 shrink-0" /><span>{error}</span>
        </div>
      )}
      {notice && (
        <div role="status" className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-medium text-emerald-700">
          <CheckCircle2 size={16} />{notice}
        </div>
      )}

      {loading ? (
        <div className="mt-6 flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" />Opening your pharmacy records…</div>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {SUMMARY.map(({ table, label, icon: Icon }) => (
              <div key={table} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><Icon size={14} />{label}</div>
                <div className="mt-1.5 text-2xl font-bold tabular-nums text-slate-950">{countLabel(counts[table] ?? 0)}</div>
              </div>
            ))}
          </div>

          <div className="mt-5 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
            <div className="rounded-2xl border border-slate-200 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><FolderTree size={16} className="text-brand-700" />Categories</h3>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">{categories.length}</span>
              </div>
              {categories.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No categories yet. Add the first one on the right.</p>
              ) : (
                <ul className="mt-3 max-h-64 space-y-1.5 overflow-y-auto pr-1">
                  {categories.map((category) => (
                    <li key={category.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2 text-sm">
                      <span className="truncate font-medium text-slate-800">{category.name}</span>
                      <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-500 ring-1 ring-slate-200">{MEDICINE_CLASS_LABELS[category.medicine_class || 'otc'] || category.medicine_class}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <form onSubmit={addCategory} className="rounded-2xl border border-slate-200 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Plus size={16} className="text-brand-700" />Add a category</h3>
              <div className="mt-3 space-y-3">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-category-name">Category name</label>
                  <input id="tenant-category-name" className={fieldClass} name="name" required maxLength={120} placeholder="e.g. Antibiotics" />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-category-class">Medicine class</label>
                  <select id="tenant-category-class" className={fieldClass} name="medicineClass" defaultValue="otc">
                    <option value="otc">OTC</option>
                    <option value="pom">Prescription (POM)</option>
                    <option value="mixed">Mixed</option>
                  </select>
                </div>
                <button className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-brand-900/15 transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60" disabled={saving}>
                  {saving ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}{saving ? 'Saving…' : 'Save category'}
                </button>
              </div>
            </form>
          </div>

          <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-900">
            Connected to your pharmacy records in read-only form for now. Categories are the first workflow you can change here; more workflows become available as they are migrated.
          </p>
        </>
      )}
    </section>
  );
}
