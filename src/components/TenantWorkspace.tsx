import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, Boxes, CheckCircle2, FolderTree, Loader2, Package, Plus, RefreshCw,
  Search, Stethoscope, TriangleAlert,
} from 'lucide-react';
import { tenantRequest, type TenantPublicIdentity } from '@/lib/tenant-api';

type Category = { id: string; name: string; medicine_class?: string | null };
type Product = { id: string; name: string; category_id?: string | null; base_unit?: string | null; sell_price?: number | null; min_stock?: number | null; status?: string | null };
type Batch = { id: string; product_id: string; quantity_base?: number | null; expiry_date?: string | null; status?: string | null; purchase_cost?: number | null };

const SUMMARY_LIMIT = 5000;
const MEDICINE_CLASS_LABELS: Record<string, string> = { otc: 'OTC', pom: 'Prescription', mixed: 'Mixed' };
const fieldClass = 'w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:ring-4 focus:ring-brand-100/80';

const queryRecords = <T,>(token: string, table: string, select: string, extra: Record<string, unknown> = {}) => tenantRequest<{ data: T[] }>(
  '/api/tenant-business/query',
  token,
  { table, action: 'select', select, limit: SUMMARY_LIMIT, ...extra },
).then((result) => (Array.isArray(result.data) ? result.data : []));

const formatNumber = (value: number) => value.toLocaleString('en-UG', { maximumFractionDigits: 2 });
const formatDate = (value?: string | null) => (value ? new Date(value).toLocaleDateString() : '—');

export function TenantWorkspace({ identity, token }: { identity: TenantPublicIdentity; token: string }) {
  const [tab, setTab] = useState<'inventory' | 'categories'>('inventory');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true); else setRefreshing(true);
    setError('');
    try {
      const [productRows, batchRows, categoryRows] = await Promise.all([
        queryRecords<Product>(token, 'products', 'id, name, category_id, base_unit, sell_price, min_stock, status'),
        queryRecords<Batch>(token, 'batches', 'id, product_id, quantity_base, expiry_date, status, purchase_cost'),
        queryRecords<Category>(token, 'categories', 'id, name, medicine_class', { orders: [{ field: 'name', ascending: true }] }),
      ]);
      setProducts(productRows);
      setBatches(batchRows);
      setCategories(categoryRows);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [token]);

  useEffect(() => { void load(true); }, [load]);

  const inventory = useMemo(() => {
    const stock = new Map<string, { quantity: number; value: number; batches: number; nextExpiry: string | null }>();
    for (const batch of batches) {
      if (batch.status && batch.status !== 'active') continue;
      const quantity = Number(batch.quantity_base) || 0;
      if (quantity <= 0) continue;
      const entry = stock.get(batch.product_id) || { quantity: 0, value: 0, batches: 0, nextExpiry: null };
      entry.quantity += quantity;
      entry.batches += 1;
      const cost = Number(batch.purchase_cost) || 0;
      entry.value += quantity * cost;
      if (batch.expiry_date && (!entry.nextExpiry || batch.expiry_date < entry.nextExpiry)) entry.nextExpiry = batch.expiry_date;
      stock.set(batch.product_id, entry);
    }
    const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
    return products.map((product) => {
      const entry = stock.get(product.id);
      return {
        ...product,
        stock: entry?.quantity || 0,
        batchCount: entry?.batches || 0,
        stockValue: entry?.value || 0,
        nextExpiry: entry?.nextExpiry || null,
        categoryName: product.category_id ? categoryNames.get(product.category_id) || 'Uncategorised' : 'Uncategorised',
      };
    });
  }, [products, batches, categories]);

  const stats = useMemo(() => {
    const active = inventory.filter((product) => product.status !== 'inactive');
    const low = active.filter((product) => product.stock > 0 && product.stock <= Number(product.min_stock || 0));
    const out = active.filter((product) => product.stock <= 0);
    return { total: active.length, inStock: active.length - out.length, low: low.length, out: out.length, value: active.reduce((sum, product) => sum + product.stockValue, 0) };
  }, [inventory]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return inventory;
    return inventory.filter((product) => `${product.name} ${product.categoryName} ${product.base_unit || ''}`.toLowerCase().includes(needle));
  }, [inventory, search]);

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

  const tabClass = (active: boolean) => `rounded-lg px-3.5 py-2 text-sm font-semibold transition ${active ? 'bg-white text-brand-800 shadow-sm ring-1 ring-slate-200/70' : 'text-slate-600 hover:text-slate-900'}`;
  const blocked = Boolean(error) && !products.length && !batches.length && !categories.length;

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
        <div className="flex items-center gap-2">
          <div className="flex gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
            <button type="button" className={tabClass(tab === 'inventory')} onClick={() => setTab('inventory')}><Package size={14} className="mr-1 inline" />Inventory</button>
            <button type="button" className={tabClass(tab === 'categories')} onClick={() => setTab('categories')}><FolderTree size={14} className="mr-1 inline" />Categories</button>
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
      ) : blocked ? (
        <div className="mt-6 rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">Your records could not be loaded. Fix the message above, then press Refresh.</div>
      ) : tab === 'inventory' ? (
        <>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: 'Products', value: stats.total, icon: Package, tone: 'text-brand-700 bg-brand-50' },
              { label: 'In stock', value: stats.inStock, icon: Boxes, tone: 'text-emerald-700 bg-emerald-50' },
              { label: 'Low stock', value: stats.low, icon: TriangleAlert, tone: 'text-amber-700 bg-amber-50' },
              { label: 'Out of stock', value: stats.out, icon: AlertCircle, tone: 'text-red-700 bg-red-50' },
            ].map(({ label, value, icon: Icon, tone }) => (
              <div key={label} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><span className={`rounded-md p-1 ${tone}`}><Icon size={13} /></span>{label}</div>
                <div className="mt-1.5 text-2xl font-bold tabular-nums text-slate-950">{formatNumber(value)}</div>
              </div>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search size={15} className="pointer-events-none absolute left-3 top-3 text-slate-400" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className={`${fieldClass} pl-9`}
                placeholder="Search products, categories or units"
                aria-label="Search inventory"
              />
            </div>
            <p className="text-xs text-slate-500">{filtered.length} of {inventory.length} products · stock value {formatNumber(stats.value)}</p>
          </div>

          <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3">Product</th><th className="px-4 py-3">Category</th><th className="px-4 py-3 text-right">Stock</th><th className="px-4 py-3">Unit</th><th className="px-4 py-3 text-right">Min</th><th className="px-4 py-3">Next expiry</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((product) => {
                  const low = product.stock > 0 && product.stock <= Number(product.min_stock || 0);
                  return (
                    <tr key={product.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-medium text-slate-900">{product.name}{product.status === 'inactive' && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">Inactive</span>}</td>
                      <td className="px-4 py-3 text-slate-600">{product.categoryName}</td>
                      <td className={`px-4 py-3 text-right font-semibold tabular-nums ${product.stock <= 0 ? 'text-red-600' : low ? 'text-amber-700' : 'text-slate-900'}`}>{formatNumber(product.stock)}</td>
                      <td className="px-4 py-3 text-slate-600">{product.base_unit || 'unit'}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-500">{formatNumber(Number(product.min_stock || 0))}</td>
                      <td className="px-4 py-3 text-slate-600">{formatDate(product.nextExpiry)}</td>
                    </tr>
                  );
                })}
                {!filtered.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">{inventory.length ? 'No products match your search.' : 'No products in your pharmacy yet.'}</td></tr>}
              </tbody>
            </table>
          </div>

          <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-900">
            This inventory view is connected to your pharmacy's own records. Stock-moving workflows (sales, purchases, adjustments) are still being migrated, so they remain read-only here; categories can be changed in the Categories tab.
          </p>
        </>
      ) : (
        <div className="mt-5 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><FolderTree size={16} className="text-brand-700" />Categories</h3>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">{categories.length}</span>
            </div>
            {categories.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No categories yet. Add the first one on the right.</p>
            ) : (
              <ul className="mt-3 max-h-80 space-y-1.5 overflow-y-auto pr-1">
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
      )}
    </section>
  );
}
