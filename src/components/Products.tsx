 
import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { localDb, formatUGX, formatNumber, daysUntil, formatDate } from '@/lib/local-db';
import { displayLabel } from '@/lib/displayPreferences';
import { useAuth } from '@/lib/auth';
import { Product, Category, Supplier, Batch, MedicineClass, MEDICINE_CLASSES, ITEM_TYPES, ItemType, itemTypeOf, tracksExpiry, tracksBatch, tracksManufactureDate } from '@/lib/types';
import { reorderUnitChoices } from '@/lib/reorder';
import { stockUnitsPerChosenUnit, unitConversionExample } from '@/lib/productUnitConversions';
import { Button, Card, Input, Select, Modal, Badge, PageHeader, EmptyState, ExportMenu, SearchInput, Loading, Checkbox, StatPill, toast, promptDialog, confirmDialog, CollapsibleSection } from '@/components/ui';
import { ArchiveRecordAction } from '@/components/ArchiveRecords';
import { activeRecords } from '@/lib/recordArchive';
import type { ExportColumn } from '@/lib/exports';
import { isWholesaleMode } from '@/lib/mode';
import { takeAuditTarget } from '@/lib/auditTarget';
import type { BulkProductRow } from '@/lib/bulkImport';
import { BULK_PRODUCT_COLUMNS } from '@/lib/bulkImportColumns';
import { buildProductImportWorkbook } from '@/lib/productImportTemplate';
import { buildProductImportPayload, validateProductImportRow } from '@/lib/productBulkImport';
import { assignedPriceMultiplier, calculateSellingPriceFromCost, groupPriceMultiplierAssignments } from '@/lib/productPricing';
import { downloadWorkbookWithDropdowns } from '@/lib/workbookDropdowns';
import { productDisplayName, productNameWithBrand } from '@/lib/productDisplay';
import { DOSAGE_FORMS, PRODUCT_UNIT_OPTIONS } from '@/lib/productOptions';
import { Plus, Edit2, Layers, Upload, FileSpreadsheet, Archive, RotateCcw, Tags, Check, Calculator } from 'lucide-react';

const DEFAULT_CATEGORIES: [string, MedicineClass][] = [['Analgesics & Antipyretics', 'otc'], ['Antibiotics', 'pom'], ['Antimalarials', 'mixed'], ['Antihistamines & Allergy', 'otc'], ['Cough, Cold & Respiratory', 'otc'], ['Gastrointestinal', 'mixed'], ['Vitamins & Supplements', 'otc'], ['Dermatologicals', 'mixed'], ['Eye & Ear Preparations', 'mixed'], ['First Aid & Dressings', 'otc'], ['Chronic Disease (HIV, Diabetes, Hypertension)', 'pom'], ['Family Planning & Reproductive Health', 'mixed'], ['Medical Supplies & Devices', 'otc'], ['Gloves & PPE', 'otc'], ['Sanitizers & Disinfectants', 'otc'], ['Dressings & Bandages', 'otc'], ['Syringes & Consumables', 'otc'], ['Diagnostics & Test Kits', 'otc'], ['Mobility Aids (Wheelchairs, Crutches)', 'otc'], ['Medical Equipment', 'otc'], ['Cosmetics & Personal Care', 'otc'], ['Other', 'mixed']];
const classShort = (c?: MedicineClass | null) => (c && c !== 'mixed' ? MEDICINE_CLASSES.find((x) => x.id === c)?.short : null);
const catLabel = (c: Category) => `${c.name}${classShort(c.medicine_class) ? ` (${classShort(c.medicine_class)})` : ''}`;

type Filter = 'all' | 'low' | 'out' | 'expiring' | 'expired' | 'inactive';
type Row = Product & { stock: number; nextExpiry: string | null; value: number };

export function Products() {
  const { hasPermission, isOwner, adminCan, profile, settings } = useAuth();
  const wholesale = isWholesaleMode();
  const canManage = hasPermission('can_manage_products');
  const canDiscontinue = hasPermission('can_discontinue_products');
  const canChangePrices = hasPermission('can_change_prices');
  const canViewCosts = hasPermission('can_view_costs');
  const canViewProfits = hasPermission('can_view_profits');
  const canExport = hasPermission('can_export_reports');
  const canConfigureEfris = isOwner;
  const canConfigureSaleUnits = profile?.role === 'admin' && adminCan('admin_settings');
  const canManageSuppliers = hasPermission('can_edit_suppliers');
  const alertDays = Number(settings.expiry_alert_days || 90);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [category, setCategory] = useState('');
  const [medClass, setMedClass] = useState<'' | 'otc' | 'pom'>('');
  const [itemType, setItemType] = useState<'' | ItemType>('');
  const [catsOpen, setCatsOpen] = useState(false);
  const [modal, setModal] = useState<{ product?: Product } | null>(null);
  const [batchProduct, setBatchProduct] = useState<Product | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkPriceOpen, setBulkPriceOpen] = useState(false);
  const [bulkPriceFactor, setBulkPriceFactor] = useState('');
  const [bulkPriceGroup, setBulkPriceGroup] = useState('unassigned');
  const [selectedPriceProductIds, setSelectedPriceProductIds] = useState<Set<string>>(() => new Set());
  const [bulkPriceSaving, setBulkPriceSaving] = useState(false);
  const [rowMultipliers, setRowMultipliers] = useState<Record<string, string>>({});
  const [lastPriceChange, setLastPriceChange] = useState<Array<{ id: string; sell_price: number; sell_price_multiplier: number | null }>>([]);

  const load = useCallback(async () => {
    const [p, c, s, b] = await Promise.all([
      localDb.from('products').select('*, category:categories(name)').order('name'),
      localDb.from('categories').select('*').order('name'),
      localDb.from('suppliers').select('id, name').order('name'),
      localDb.from('batches').select('*').neq('status', 'disposed'),
    ]);
    let cats = activeRecords((c.data || []) as Category[]);
    if (!cats.length && canManage) {
      const seeded = await localDb.from('categories').insert(DEFAULT_CATEGORIES.map(([name, medicine_class]) => ({ name, medicine_class }))).select('*');
      if (!seeded.error) cats = (seeded.data || []) as Category[];
    }
    setProducts(activeRecords((p.data || []) as Product[])); setCategories([...new Map(cats.map((x) => [x.name.trim().replace(/\s+/g, ' ').toLowerCase(), x] as const)).values()].sort((a, b) => a.name.localeCompare(b.name))); setSuppliers(activeRecords((s.data || []) as Supplier[])); setBatches((b.data || []) as Batch[]);
    setLoading(false);
  }, [canManage]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (loading) return;
    const target = takeAuditTarget('products');
    if (!target) return;
    if (target.entity === 'category' || target.entity === 'categories') { setCategory(target.entity_id || ''); return; }
    const batch = batches.find((b) => b.id === target.entity_id);
    const product = products.find((p) => p.id === target.entity_id) || (batch && products.find((p) => p.id === batch.product_id));
    if (!product) { toast('The product from this audit entry is no longer available.', 'error'); return; }
    if (target.entity === 'batch' || target.entity === 'batches' || !canManage) setBatchProduct(product);
    else setModal({ product });
  }, [loading, products, batches, canManage]);

  const rows: Row[] = useMemo(() => products.map((p) => {
    const mine = batches.filter((b) => b.product_id === p.id && b.status === 'active' && Number(b.quantity_base) > 0);
    const good = mine.filter((b) => {
      if (!tracksExpiry(p)) return true;
      const days = daysUntil(b.expiry_date);
      return days === null || days >= 0;
    });
    const next = tracksExpiry(p) ? good.map((b) => b.expiry_date).filter(Boolean).sort()[0] || null : null;
    return { ...p, stock: good.reduce((s, b) => s + Number(b.quantity_base), 0), nextExpiry: next, value: good.reduce((s, b) => s + Number(b.quantity_base) * Number(b.purchase_cost || 0), 0) };
  }), [products, batches]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((p) => {
      if (q && ![p.name, p.generic_name, p.brand_name, p.barcode, p.product_code, p.nda_number].some((v) => v?.toLowerCase().includes(q))) return false;
      if (category && p.category_id !== category) return false;
      if (itemType && itemTypeOf(p) !== itemType) return false;
      if (medClass === 'otc' && p.prescription) return false;
      if (medClass === 'pom' && !p.prescription) return false;
      if (filter === 'inactive') return p.status !== 'active';
      if (p.status !== 'active' && filter !== 'all') return false;
      if (filter === 'low') return p.stock > 0 && p.stock <= Number(p.min_stock || 0);
      if (filter === 'out') return p.stock <= 0;
      if (filter === 'expiring') { const d = daysUntil(p.nextExpiry); return d !== null && d <= alertDays; }
      return true;
    });
  }, [rows, search, filter, category, medClass, itemType, alertDays]);

  const counts = useMemo(() => {
    const active = rows.filter((r) => r.status === 'active');
    return { active: active.length, low: active.filter((p) => p.stock > 0 && p.stock <= Number(p.min_stock || 0)).length, out: active.filter((p) => p.stock <= 0).length, value: active.reduce((s, p) => s + p.value, 0) };
  }, [rows]);

  const priceMultiplierGroups = useMemo(() => groupPriceMultiplierAssignments(products, wholesale), [products, wholesale]);
  const unassignedPriceCount = products.filter((product) => assignedPriceMultiplier(product, wholesale) === null).length;
  const pricingFiltered = filtered.filter((product) => {
    if (bulkPriceGroup === 'all') return true;
    if (bulkPriceGroup === 'unassigned') return assignedPriceMultiplier(product, wholesale) === null;
    return assignedPriceMultiplier(product, wholesale) === Number(bulkPriceGroup.slice('multiplier:'.length));
  });
  const visiblePriceProductIds = pricingFiltered
    .filter((product) => Number(product.purchase_price) > 0 && Number(product.sell_to_base) > 0)
    .map((product) => product.id);
  const selectedPriceProducts = products.filter((product) => selectedPriceProductIds.has(product.id));
  const bulkPriceValue = Number(bulkPriceFactor);

  const priceUpdatePayload = (sell_price: number, multiplier: number | null) => (wholesale
    ? { sell_price, ws_sell_price_multiplier: multiplier }
    : { sell_price, sell_price_multiplier: multiplier });

  const applyPriceUpdates = async (updates: Array<{ product: Product; sell_price: number; sell_price_multiplier: number }>, successLabel: string) => {
    if (!updates.length) return;
    setLastPriceChange(updates.map((u) => ({ id: u.product.id, sell_price: Number(u.product.sell_price || 0), sell_price_multiplier: assignedPriceMultiplier(u.product, wholesale) })));
    setBulkPriceSaving(true);
    const failed: Array<{ product: Product; message: string }> = [];
    const updated: string[] = [];
    for (const item of updates) {
      const { error } = await localDb.from('products').update(priceUpdatePayload(item.sell_price, item.sell_price_multiplier)).eq('id', item.product.id);
      if (error) failed.push({ product: item.product, message: error.message });
      else updated.push(item.product.id);
    }
    setBulkPriceSaving(false);
    if (updated.length) void load();
    if (failed.length) {
      const first = failed[0];
      toast(`${updated.length} product(s) priced; ${failed.length} failed. ${first.product.name}: ${first.message}`, 'error');
    } else {
      toast(successLabel, 'success');
    }
  };

  const applyBulkPrice = async (target: 'selected' | 'all') => {
    if (!Number.isFinite(bulkPriceValue) || bulkPriceValue <= 0) { toast('Enter a multiplier greater than zero.', 'error'); return; }
    const list = target === 'all' ? products.filter((p) => visiblePriceProductIds.includes(p.id)) : selectedPriceProducts;
    if (!list.length) { toast(target === 'all' ? 'No products available for pricing.' : 'Select at least one product to price.', 'error'); return; }
    const updates: Array<{ product: Product; sell_price: number; sell_price_multiplier: number }> = [];
    for (const product of list) {
      const sell_price = calculateSellingPriceFromCost(product.purchase_price, product.sell_to_base, bulkPriceValue);
      if (sell_price === null) { toast(`${product.name} needs a buying cost and a valid selling-unit conversion before it can be priced.`, 'error'); return; }
      updates.push({ product, sell_price, sell_price_multiplier: bulkPriceValue });
    }
    await applyPriceUpdates(updates, `${updates.length} product(s) priced using ${bulkPriceFactor}x.`);
  };

  const applyRowMultiplier = async (product: Product) => {
    const raw = rowMultipliers[product.id] ?? (assignedPriceMultiplier(product, wholesale) != null ? String(assignedPriceMultiplier(product, wholesale)) : bulkPriceFactor);
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) { toast('Enter a multiplier greater than zero.', 'error'); return; }
    const sell_price = calculateSellingPriceFromCost(product.purchase_price, product.sell_to_base, value);
    if (sell_price === null) { toast(`${product.name} needs a buying cost and a valid selling-unit conversion before it can be priced.`, 'error'); return; }
    await applyPriceUpdates([{ product, sell_price, sell_price_multiplier: value }], `${product.name} priced using ${value}x.`);
  };

  const undoLastPriceChange = async () => {
    if (!lastPriceChange.length) { toast('No recent price change to undo.', 'info'); return; }
    setBulkPriceSaving(true);
    const failed: string[] = [];
    for (const item of lastPriceChange) {
      const { error } = await localDb.from('products').update(priceUpdatePayload(item.sell_price, item.sell_price_multiplier)).eq('id', item.id);
      if (error) failed.push(error.message);
    }
    setBulkPriceSaving(false);
    if (failed.length) toast(`Undo failed for some products: ${failed[0]}`, 'error');
    else { toast('Last selling price change undone.', 'success'); setLastPriceChange([]); void load(); }
  };

  const setStatus = async (p: Product, status: Product['status']) => {
    if (status === 'discontinued' && !canDiscontinue) { toast('Only an administrator can discontinue a product. Ask an administrator to allow it in your restrictions.', 'error'); return; }
    if (status !== 'active' && !(await confirmDialog({ title: `Discontinue ${p.name}?`, message: 'It leaves the POS. Stock and history are kept; you can bring it back.', confirmLabel: 'Discontinue' }))) return;
    const { error } = await localDb.from('products').update({ status }).eq('id', p.id);
    if (error) { toast(error.message, 'error'); return; }
    toast(status === 'active' ? `${p.name} reactivated.` : `${p.name} discontinued.`, 'success'); void load();
  };

  const exportCols: ExportColumn[] = [
    { key: 'name', label: 'Product', value: (r) => productDisplayName(r) }, { key: 'generic_name', label: 'Generic' }, { key: 'strength', label: 'Strength' }, { key: 'dosage_form', label: 'Form' },
    { key: 'category', label: 'Category', value: (r) => r.category?.name || '' }, { key: 'prescription', label: 'Type', value: (r) => (itemTypeOf(r) !== 'medicine' ? ITEM_TYPES.find((t) => t.id === itemTypeOf(r))?.short : r.prescription ? 'Rx' : 'OTC') }, { key: 'barcode', label: 'Barcode' }, { key: 'nda_number', label: 'NDA Reg. No.' },
    { key: 'stock', label: 'Stock', type: 'number', total: true }, { key: 'base_unit', label: 'Unit' }, { key: 'min_stock', label: 'Min', type: 'number' }, { key: 'max_stock', label: 'Max', type: 'number' },
    { key: 'sell_price', label: 'Sell price', type: 'money' }, ...(canViewCosts ? [{ key: 'purchase_price', label: 'Cost / base unit', type: 'money' } as ExportColumn, { key: 'value', label: 'Stock value', type: 'money', total: true } as ExportColumn] : []),
    { key: 'nextExpiry', label: 'Next expiry', type: 'date' }, { key: 'location', label: 'Shelf' }, { key: 'status', label: 'Status' },
  ];

  if (loading) return <Loading label="Loading products…" />;
  const filters: { id: Filter; label: string; n?: number }[] = [{ id: 'all', label: 'All' }, { id: 'low', label: 'Running low', n: counts.low }, { id: 'out', label: 'Out of stock', n: counts.out }, { id: 'expiring', label: `Expiring ≤ ${alertDays}d` }, { id: 'expired', label: 'Expired batches' }, { id: 'inactive', label: 'Inactive / discontinued' }];
  const displayedProducts = bulkPriceOpen ? pricingFiltered : filtered;

  return (
    <div>
      <PageHeader title="Products & Stock" subtitle={`${counts.active} active products`} action={<>
        {canExport && <ExportMenu baseName="products-stock" columns={exportCols} rows={filtered} options={{ title: 'Products & Stock List', subtitle: `${filtered.length} products`, landscape: true, sheetName: 'Products' }} />}
        {canManage && canChangePrices && <Button variant="outline" onClick={() => {
          const opening = !bulkPriceOpen;
          setBulkPriceOpen(opening);
          if (!opening) setSelectedPriceProductIds(new Set());
        }}><Calculator size={15} /> {bulkPriceOpen ? 'Close bulk pricing' : 'Price selected products'}</Button>}
        {canManage && <Button variant="outline" onClick={() => setBulkOpen(true)}><Upload size={15} /> Import products</Button>}
        {canManage && <Button onClick={() => setModal({})}><Plus size={15} /> Add product</Button>}
      </>} />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <StatPill label="Active products" value={formatNumber(counts.active)} />
        <StatPill label="Running low" value={formatNumber(counts.low)} tone={counts.low ? 'amber' : 'gray'} />
        <StatPill label="Out of stock" value={formatNumber(counts.out)} tone={counts.out ? 'red' : 'gray'} />
        {canViewCosts ? <StatPill label="Stock value at cost" value={formatUGX(counts.value)} tone="green" /> : <StatPill label="Categories" value={formatNumber(categories.length)} />}
      </div>

      {bulkPriceOpen && canManage && canChangePrices && <Card className="mb-4 border-brand-200 bg-brand-50/40 p-4">
        <div className="space-y-3">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2" role="group" aria-label="Filter by pricing assignment">
              <button type="button" aria-pressed={bulkPriceGroup === 'unassigned'} onClick={() => setBulkPriceGroup('unassigned')} className={`min-h-11 rounded-lg border px-3 text-sm font-medium ${bulkPriceGroup === 'unassigned' ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>Unassigned / manual <span className="ml-1 tabular-nums">({unassignedPriceCount})</span></button>
              {priceMultiplierGroups.map(({ multiplier, count }) => {
                const value = String(multiplier);
                return <button key={value} type="button" aria-pressed={bulkPriceGroup === `multiplier:${value}`} onClick={() => setBulkPriceGroup(`multiplier:${value}`)} className={`min-h-11 rounded-lg border px-3 text-sm font-medium ${bulkPriceGroup === `multiplier:${value}` ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{formatNumber(multiplier)}× group <span className="ml-1 tabular-nums">({count})</span></button>;
              })}
              <button type="button" aria-pressed={bulkPriceGroup === 'all'} onClick={() => setBulkPriceGroup('all')} className={`min-h-11 rounded-lg border px-3 text-sm font-medium ${bulkPriceGroup === 'all' ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>All products <span className="ml-1 tabular-nums">({products.length})</span></button>
            </div>
            <p className="text-xs text-slate-600" aria-live="polite">{unassignedPriceCount} product(s) remain unassigned and keep their manual selling price until selected. A product can receive only one bulk multiplier.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Input label="Buying-price multiplier" type="number" min="0.01" step="any" value={bulkPriceFactor} onChange={(event) => setBulkPriceFactor(event.target.value)} placeholder="e.g. 1.5" className="w-full sm:w-56" hint="Cost per stock unit × selling conversion × multiplier." />
            <span className="pb-3 text-sm text-slate-700" aria-live="polite">{selectedPriceProducts.length} selected</span>
            <Button size="sm" variant="outline" className="min-h-11" disabled={visiblePriceProductIds.length === 0} onClick={() => setSelectedPriceProductIds((current) => new Set([...current, ...visiblePriceProductIds]))}>Select visible ({visiblePriceProductIds.length})</Button>
            <Button size="sm" variant="ghost" className="min-h-11" disabled={selectedPriceProductIds.size === 0} onClick={() => setSelectedPriceProductIds(new Set())}>Clear selection</Button>
            <Button size="sm" className="min-h-11" loading={bulkPriceSaving} disabled={bulkPriceSaving || selectedPriceProducts.length === 0 || !Number.isFinite(bulkPriceValue) || bulkPriceValue <= 0} onClick={() => void applyBulkPrice('selected')}>Apply to selected</Button>
            <Button size="sm" variant="outline" className="min-h-11" loading={bulkPriceSaving} disabled={bulkPriceSaving || visiblePriceProductIds.length === 0 || !Number.isFinite(bulkPriceValue) || bulkPriceValue <= 0} onClick={() => void applyBulkPrice('all')}>Apply to all visible</Button>
            <Button size="sm" variant="ghost" className="min-h-11" disabled={bulkPriceSaving || lastPriceChange.length === 0} onClick={() => void undoLastPriceChange()}>Undo last price change</Button>
          </div>
          <p className="text-xs text-slate-600">These are the <strong>{wholesale ? 'Wholesale' : 'Retail'}</strong> selling prices. Select products and apply a multiplier, or set a different multiplier per product in the table. &quot;Undo last price change&quot; restores the previous {wholesale ? 'Wholesale' : 'Retail'} selling prices from the last apply action.</p>
        </div>
      </Card>}

      <CollapsibleSection id="products-filters" title="Search & filters" className="mb-4">
        <div className="p-3">
        <div className="flex flex-wrap gap-2 items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, generic, brand, barcode, code, NDA no." className="flex-1 min-w-[16rem]" />
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-56" aria-label="Category"><option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{catLabel(c)}</option>)}</Select>
          <Select value={medClass} onChange={(e) => setMedClass(e.target.value as '' | 'otc' | 'pom')} className="w-48" aria-label="Medicine type"><option value="">OTC and prescription</option><option value="otc">OTC only</option><option value="pom">Prescription-only (Rx)</option></Select>
          <Select value={itemType} onChange={(e) => setItemType(e.target.value as '' | ItemType)} className="w-48" aria-label="Item type"><option value="">All item types</option>{ITEM_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</Select>
          {canManage && <Button variant="outline" onClick={() => setCatsOpen(true)}><Tags size={15} /> Categories</Button>}
        </div>
        <div className="flex flex-wrap gap-1 mt-2">{filters.map((f) => <Button key={f.id} size="sm" variant={filter === f.id ? 'primary' : 'outline'} onClick={() => setFilter(f.id)}>{f.label}{f.n ? ` (${f.n})` : ''}</Button>)}</div>
        </div>
      </CollapsibleSection>

      {filter === 'expired' ? <ExpiredBatches canViewCosts={canViewCosts} canManage={canManage} onChanged={load} /> : displayedProducts.length === 0 ? (
        <Card><EmptyState message={products.length ? bulkPriceOpen && bulkPriceGroup === 'unassigned' ? 'No unassigned products match these filters.' : 'No products match these filters.' : 'No products yet. Add or import product records here, or add stock through Purchases or Stocktake.'} /></Card>
      ) : (
        <Card className="overflow-hidden"><div className="overflow-x-auto max-h-[70vh]">
          <table className="pm-table">
            <thead><tr>{bulkPriceOpen && canManage && canChangePrices && <><th aria-label="Select for bulk pricing"></th><th>Pricing group</th></>}<th>Product</th><th>Category</th><th className="num">In stock</th><th className="num">Sell price</th>{canViewCosts && <th className="num">Cost/unit</th>}<th>Next expiry</th><th>Status</th><th></th></tr></thead>
            <tbody>{displayedProducts.map((p) => {
              const low = p.stock <= Number(p.min_stock || 0); const d = daysUntil(p.nextExpiry);
              return (
                <tr key={p.id}>
                  {bulkPriceOpen && canManage && canChangePrices && <><td className="text-center"><input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300 accent-brand-600"
                    aria-label={`Select ${productDisplayName(p)} for bulk pricing`}
                    checked={selectedPriceProductIds.has(p.id)}
                    disabled={!(Number(p.purchase_price) > 0 && Number(p.sell_to_base) > 0)}
                    title={Number(p.purchase_price) > 0 && Number(p.sell_to_base) > 0 ? 'Select for bulk pricing' : 'A buying cost and selling-unit conversion are required.'}
                    onChange={(event) => setSelectedPriceProductIds((current) => {
                      const next = new Set(current);
                      if (event.target.checked) next.add(p.id); else next.delete(p.id);
                      return next;
                    })}
                  /></td><td><div className="flex items-center gap-1.5 min-w-[180px]">
                    <input type="number" min="0.01" step="any" className="w-20 rounded border border-slate-300 px-2 py-1 text-xs" value={rowMultipliers[p.id] ?? (assignedPriceMultiplier(p, wholesale) != null ? String(assignedPriceMultiplier(p, wholesale)) : '')} placeholder="x" aria-label={`Multiplier for ${productDisplayName(p)}`} onChange={(e) => setRowMultipliers((m) => ({ ...m, [p.id]: e.target.value }))} />
                    <Button size="sm" variant="outline" className="!px-2 !py-1 text-xs" disabled={bulkPriceSaving || !(Number(p.purchase_price) > 0 && Number(p.sell_to_base) > 0)} onClick={() => void applyRowMultiplier(p)}>Apply</Button>
                    {assignedPriceMultiplier(p, wholesale) === null ? <span className="text-[11px] text-slate-500">Manual</span> : <span className="text-[11px] text-blue-700">{formatNumber(assignedPriceMultiplier(p, wholesale)!)}x</span>}
                  </div></td></>}
                  <td><div className="font-medium text-slate-900">{productDisplayName(p)}</div>
                    <div className="text-xs text-slate-500 flex flex-wrap gap-x-2">{p.generic_name && <span>{p.generic_name}</span>}{p.barcode && <span>#{p.barcode}</span>}{p.location && <span>Shelf {p.location}</span>}{itemTypeOf(p) !== 'medicine' ? <span className="text-sky-700 font-medium">{ITEM_TYPES.find((t) => t.id === itemTypeOf(p))?.short}</span> : p.prescription ? <span className="text-violet-700 font-medium">{displayLabel('Prescription', 'Rx')}</span> : <span className="text-brand-700 font-medium">{displayLabel('Over the counter', 'OTC')}</span>}{p.controlled && <span className="text-red-700 font-medium">Controlled</span>}</div></td>
                  <td className="text-slate-600 text-xs">{(p as any).category?.name || '-'}</td>
                  <td className="num"><span className={p.stock <= 0 ? 'text-red-600 font-semibold' : low ? 'text-amber-700 font-semibold' : ''}>{formatNumber(p.stock)}</span> <span className="text-xs text-slate-500">{p.base_unit}</span>{Number(p.sell_to_base) > 1 && p.stock > 0 && <div className="text-[0.7rem] text-slate-500">≈ {formatNumber(Math.floor(p.stock / Number(p.sell_to_base)))} {p.sell_unit}</div>}{Number(p.purchase_to_base) > Math.max(1, Number(p.sell_to_base) || 1) && p.stock >= Number(p.purchase_to_base) && <div className="text-[0.7rem] text-slate-500">≈ {formatNumber(Math.floor(p.stock / Number(p.purchase_to_base)))} {p.purchase_unit}</div>}</td>
                  <td className="num">{formatUGX(p.sell_price)}<div className="text-[0.7rem] text-slate-500">per {p.sell_unit}</div></td>
                  {canViewCosts && <td className="num text-slate-600">{p.purchase_price ? formatUGX(p.purchase_price) : '-'}</td>}
                  <td className={d !== null && d <= 30 ? 'text-red-600 font-medium' : d !== null && d <= alertDays ? 'text-amber-700' : 'text-slate-600'}>{p.nextExpiry ? formatDate(p.nextExpiry) : tracksExpiry(p) ? '-' : <span className="text-xs text-slate-400">No expiry</span>}</td>
                  <td>{p.status !== 'active' ? <Badge color="gray">{p.status === 'blocked' ? 'inactive' : p.status}</Badge> : p.stock <= 0 ? <Badge color="red">Out</Badge> : low ? <Badge color="amber">Low</Badge> : <Badge color="green">OK</Badge>}</td>
                  <td className="whitespace-nowrap text-right">
                    <Button size="sm" variant="ghost" onClick={() => setBatchProduct(p)} title={tracksExpiry(p) ? 'Batches & expiry' : tracksBatch(p) || tracksManufactureDate(p) ? 'Stock lots' : 'Stock'}><Layers size={14} /> {tracksExpiry(p) || tracksBatch(p) || tracksManufactureDate(p) ? 'Batches' : 'Stock'}</Button>
                    {canManage && <Button size="sm" variant="ghost" onClick={() => setModal({ product: p })} title="Edit product" aria-label={`Edit ${productDisplayName(p)}`}><Edit2 size={14} /></Button>}
                    {canManage && (p.status === 'active'
                      ? canDiscontinue && <Button size="sm" variant="ghost" onClick={() => void setStatus(p, 'discontinued')} title="Discontinue product" aria-label={`Discontinue ${productDisplayName(p)}`}><Archive size={14} /></Button>
                      : <Button size="sm" variant="ghost" onClick={() => void setStatus(p, 'active')} title="Reactivate product" aria-label={`Reactivate ${productDisplayName(p)}`}><RotateCcw size={14} /></Button>)}
                    <ArchiveRecordAction table="products" recordId={p.id} module="products" recordName={p.name} onArchived={() => void load()} />
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </div></Card>
      )}

      {modal && <ProductModal product={modal.product} products={products} categories={categories} suppliers={suppliers} canViewCosts={canViewCosts} canViewProfits={canViewProfits} canConfigureEfris={canConfigureEfris} onCategoryAdded={(c) => setCategories((x) => [...x, c].sort((a, b) => a.name.localeCompare(b.name)))} onClose={() => setModal(null)} onSaved={() => { setModal(null); void load(); }} />}
      {catsOpen && <CategoriesModal categories={categories} products={products} onClose={() => setCatsOpen(false)} onChanged={() => void load()} />}
      {bulkOpen && <BulkImportModal categories={categories} suppliers={suppliers} existing={products} canViewProfits={canViewProfits} canConfigureEfris={canConfigureEfris} canConfigureSaleUnits={canConfigureSaleUnits} canManageSuppliers={canManageSuppliers} onClose={() => setBulkOpen(false)} onSaved={() => { setBulkOpen(false); void load(); }} />}
      {batchProduct && <BatchManager product={batchProduct} canManage={canManage} canViewCosts={canViewCosts} onClose={() => setBatchProduct(null)} onSaved={load} />}
    </div>
  );
}

export function ProductModal({ product, initialName = '', initialProduct, products, categories, suppliers, canViewCosts, canViewProfits, canConfigureEfris, onCategoryAdded, onClose, onSaved }: { product?: Product; initialName?: string; initialProduct?: Partial<Product>; products: Product[]; categories: Category[]; suppliers: Supplier[]; canViewCosts: boolean; canViewProfits: boolean; canConfigureEfris: boolean; onCategoryAdded: (c: Category) => void; onClose: () => void; onSaved: (savedProduct?: Product) => void }) {
  const [f, setF] = useState<Partial<Product>>(product || { name: initialName, item_type: 'medicine', track_batch: true, track_expiry: true, track_manufacture_date: true, dosage_form: 'tablet', base_unit: 'tablet', sell_unit: 'strip', purchase_unit: 'box', sell_to_base: 10, purchase_to_base: 100, status: 'active', prescription: false, controlled: false, is_otc: true, min_stock: 0, reorder_qty: 0, sell_price: 0, ...initialProduct });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<Product>) => setF((x) => ({ ...x, ...patch }));
  const num = (v: string) => (v === '' ? 0 : Math.max(0, Number(v) || 0));
  const { hasPermission: may, adminCan, profile } = useAuth();
  const canConfigureSaleUnits = profile?.role === 'admin' && adminCan('admin_settings');
  const priceLocked = !!product && !may('can_change_prices');
  const canDiscontinue = may('can_discontinue_products');
  const duplicate = useMemo(() => { const n = (f.name || '').trim().toLowerCase(); const s = (f.strength || '').trim().toLowerCase(); return n ? products.find((p) => p.id !== product?.id && p.name.trim().toLowerCase() === n && (p.strength || '').trim().toLowerCase() === s) : undefined; }, [f.name, f.strength, products, product?.id]);
  const barcodeClash = useMemo(() => (f.barcode ? products.find((p) => p.id !== product?.id && p.barcode && p.barcode === (f.barcode || '').trim()) : undefined), [f.barcode, products, product?.id]);

  const [newCat, setNewCat] = useState(false);
  const chooseCategory = (id: string | null, list = categories) => {
    const c = list.find((x) => x.id === id);
    // An OTC or prescription-only category sets the medicine type; "mixed" leaves it as chosen.
    if (c?.medicine_class === 'otc') set({ category_id: id, prescription: false });
    else if (c?.medicine_class === 'pom') set({ category_id: id, prescription: true });
    else set({ category_id: id });
  };
  const selectedCat = categories.find((c) => c.id === f.category_id);
  const reorderChoices = reorderUnitChoices(f.base_unit || 'unit', f.sell_unit || '', Number(f.sell_to_base) || 0, f.purchase_unit || '', Number(f.purchase_to_base) || 0);
  const selectedReorderChoice = reorderChoices.find((choice) => choice.unit === f.reorder_unit && Math.abs(choice.factor - Number(f.reorder_to_base)) < 0.0001)
    || reorderChoices.find((choice) => choice.unit === f.reorder_unit)
    || reorderChoices.find((choice) => choice.source === 'purchase')
    || reorderChoices[0];
  const sellIsStockUnit = String(f.base_unit || '').trim().toLowerCase() === String(f.sell_unit || '').trim().toLowerCase();
  const purchaseIsStockUnit = String(f.base_unit || '').trim().toLowerCase() === String(f.purchase_unit || '').trim().toLowerCase();
  const sellUnitMismatch = sellIsStockUnit && Number(f.sell_to_base) !== 1;
  const purchaseUnitMismatch = purchaseIsStockUnit && Number(f.purchase_to_base) !== 1;
  const updateSellFactor = (value: string) => {
    const factor = stockUnitsPerChosenUnit(f.base_unit, f.sell_unit, value) ?? num(value);
    set({ sell_to_base: factor, ...(selectedReorderChoice?.source === 'sell' ? { reorder_to_base: factor } : {}) });
  };
  const updatePurchaseFactor = (value: string) => {
    const factor = stockUnitsPerChosenUnit(f.base_unit, f.purchase_unit, value) ?? num(value);
    set({ purchase_to_base: factor, ...(selectedReorderChoice?.source === 'purchase' ? { reorder_to_base: factor } : {}) });
  };
  const changeStockUnit = (baseUnit: string) => set({
    base_unit: baseUnit,
    sell_to_base: stockUnitsPerChosenUnit(baseUnit, f.sell_unit, f.sell_to_base) ?? f.sell_to_base,
    purchase_to_base: stockUnitsPerChosenUnit(baseUnit, f.purchase_unit, f.purchase_to_base) ?? f.purchase_to_base,
    ...(selectedReorderChoice?.source === 'base' ? { reorder_unit: baseUnit } : {}),
  });
  const changeSellUnit = (sellUnit: string) => set({
    sell_unit: sellUnit,
    sell_to_base: stockUnitsPerChosenUnit(f.base_unit, sellUnit, f.sell_to_base) ?? f.sell_to_base,
    ...(selectedReorderChoice?.source === 'sell' ? { reorder_unit: sellUnit } : {}),
  });
  const changePurchaseUnit = (purchaseUnit: string) => set({
    purchase_unit: purchaseUnit,
    purchase_to_base: stockUnitsPerChosenUnit(f.base_unit, purchaseUnit, f.purchase_to_base) ?? f.purchase_to_base,
    ...(selectedReorderChoice?.source === 'purchase' ? { reorder_unit: purchaseUnit } : {}),
  });
  const type = itemTypeOf(f);
  const med = type === 'medicine';
  /* Choosing a kind of item sets sensible units and whether expiry is tracked (all can be changed). */
  const chooseType = (t: ItemType) => {
    const info = ITEM_TYPES.find((x) => x.id === t)!;
    if (product) { set({ item_type: t, ...(t !== 'medicine' ? { prescription: false, controlled: false } : {}) }); return; }
    if (t === 'medicine') set({ item_type: t, track_batch: true, track_expiry: true, track_manufacture_date: true, dosage_form: 'tablet', base_unit: 'tablet', sell_unit: 'strip', purchase_unit: 'box', sell_to_base: 10, purchase_to_base: 100 });
    else set({ item_type: t, track_batch: info.expiry, track_expiry: info.expiry, track_manufacture_date: info.expiry, prescription: false, controlled: false, dosage_form: t === 'device' ? 'device' : t === 'supply' ? 'consumable' : null, base_unit: 'piece', sell_unit: 'piece', purchase_unit: t === 'device' ? 'piece' : 'box', sell_to_base: 1, purchase_to_base: t === 'device' ? 1 : 10 });
  };
  const save = async () => {
    setError('');
    if (!f.name?.trim()) { setError('Enter the product name.'); return; }
    if (!f.base_unit?.trim() || !f.sell_unit?.trim() || !f.purchase_unit?.trim()) { setError('Choose the smallest stock, selling, and supplier purchase units.'); return; }
    if (sellUnitMismatch || purchaseUnitMismatch) { setError('A selling or purchase unit that is the same as the smallest stock unit must have a conversion count of 1. Correct the highlighted conversion before saving; existing on-hand stock quantities will not change.'); return; }
    if (!(Number(f.sell_to_base) > 0) || !(Number(f.purchase_to_base) > 0)) { setError('Unit conversions must be greater than zero.'); return; }
    if (f.restrict_small_unit_sales && f.restrict_to_small_unit_sales) { setError('Choose only one sale-unit restriction for this product.'); return; }
    if (f.restrict_small_unit_sales && Number(f.sell_to_base) <= 1 && Number(f.purchase_to_base) <= 1) { setError('Configure a selling or purchase unit larger than the stock unit before restricting sales.'); return; }
    if (Number(f.max_stock) > 0 && Number(f.max_stock) < Number(f.min_stock || 0)) { setError('Maximum stock must be at least as high as minimum stock.'); return; }
    if (barcodeClash) { setError(`Barcode ${f.barcode} is already used by ${barcodeClash.name}.`); return; }
    if (duplicate && !(await confirmDialog({ title: 'Possible duplicate', message: `${duplicate.name} ${duplicate.strength || ''} already exists. Save anyway?`, confirmLabel: 'Save anyway' }))) return;
    setBusy(true);
    const payload: Record<string, unknown> = {
      name: f.name.trim(), generic_name: f.generic_name?.trim() || null, brand_name: f.brand_name?.trim() || null, active_ingredient: f.active_ingredient?.trim() || null, strength: f.strength?.trim() || null,
      dosage_form: f.dosage_form || null, category_id: f.category_id || null, supplier_id: f.supplier_id || null, barcode: f.barcode?.trim() || null, product_code: f.product_code?.trim() || null, nda_number: f.nda_number?.trim() || null,
      prescription: med && !!f.prescription, controlled: med && !!f.controlled, is_otc: !(med && f.prescription), item_type: type, ...(!product || canConfigureSaleUnits ? { track_batch: tracksBatch(f), track_expiry: tracksExpiry(f), track_manufacture_date: tracksManufactureDate(f) } : {}), base_unit: f.base_unit, purchase_unit: f.purchase_unit, sell_unit: f.sell_unit,
      purchase_to_base: stockUnitsPerChosenUnit(f.base_unit, f.purchase_unit, f.purchase_to_base) ?? Number(f.purchase_to_base), sell_to_base: stockUnitsPerChosenUnit(f.base_unit, f.sell_unit, f.sell_to_base) ?? Number(f.sell_to_base), sell_price: Number(f.sell_price) || 0, wholesale_price: Number(f.wholesale_price) || 0, pack_price: Number(f.pack_price) || 0,
      restrict_small_unit_sales: !!f.restrict_small_unit_sales, restrict_to_small_unit_sales: !!f.restrict_to_small_unit_sales,
      min_stock: Number(f.min_stock) || 0, reorder_qty: Number(f.reorder_qty) || 0, reorder_unit: selectedReorderChoice?.unit || f.purchase_unit || null, reorder_to_base: selectedReorderChoice?.factor || Number(f.purchase_to_base) || 1, max_stock: Number(f.max_stock) || 0, location: f.location?.trim() || null, status: f.status === 'blocked' ? 'inactive' : f.status || 'active',
    };
    if (canConfigureEfris) Object.assign(payload, {
      efris_item_code: f.efris_item_code?.trim() || null,
      efris_goods_category_id: f.efris_goods_category_id?.trim() || null,
      efris_goods_category_name: f.efris_goods_category_name?.trim() || null,
      efris_tax_category_code: f.efris_tax_category_code?.trim() || null,
      efris_unit_of_measure: f.efris_unit_of_measure?.trim() || null,
      efris_tax_rate: f.efris_tax_rate == null ? null : Number(f.efris_tax_rate),
      efris_tax_rate_name: f.efris_tax_rate_name?.trim() || null,
      efris_deemed_flag: f.efris_deemed_flag?.trim() || null,
      efris_excise_flag: f.efris_excise_flag?.trim() || null,
      efris_vat_applicable_flag: f.efris_vat_applicable_flag?.trim() || null,
    });
    if (canViewProfits && f.purchase_price !== undefined) payload.purchase_price = Number(f.purchase_price) || 0;
    // Pack sizes changed but prices left as they were: the system adjusts the prices per pack so
    // the price per base unit stays the same (also the Wholesale prices).
    if (product && packChanged && !pricesTyped) {
      const r = await localDb.rpc('update_pack_units', { p_product_id: product.id, p_purchase_unit: f.purchase_unit, p_purchase_to_base: Number(f.purchase_to_base), p_sell_unit: f.sell_unit, p_sell_to_base: Number(f.sell_to_base) });
      if (r.error) { setBusy(false); setError(r.error.message); return; }
      for (const k of ['purchase_unit', 'purchase_to_base', 'sell_unit', 'sell_to_base', 'sell_price', 'wholesale_price', 'pack_price']) delete payload[k];
    }
    const res = product
      ? await localDb.from('products').update(payload).eq('id', product.id)
      : await localDb.from('products').insert(payload).select('*').single();
    setBusy(false);
    if (res.error) { setError(res.error.message); return; }
    toast(product ? 'Product updated.' : 'Product added.', 'success'); onSaved(product || res.data as Product);
  };
  const perBase = Number(f.sell_price || 0) / (Number(f.sell_to_base) || 1);
  const packChanged = !!product && (Number(f.sell_to_base) !== Number(product.sell_to_base) || Number(f.purchase_to_base) !== Number(product.purchase_to_base) || f.sell_unit !== product.sell_unit || f.purchase_unit !== product.purchase_unit);
  const pricesTyped = !!product && (Number(f.sell_price || 0) !== Number(product.sell_price || 0) || Number(f.pack_price || 0) !== Number(product.pack_price || 0) || Number(f.wholesale_price || 0) !== Number(product.wholesale_price || 0));
  const ks = product ? (Number(f.sell_to_base) || 1) / (Number(product.sell_to_base) || 1) : 1;
  const kp = product ? (Number(f.purchase_to_base) || 1) / (Number(product.purchase_to_base) || 1) : 1;
  return (
    <Modal open onClose={onClose} title={product ? `Edit ${productDisplayName(product)}` : 'Add product'} size="lg" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save product</Button></>}>
      <div className="space-y-5">
        {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>}
        <section>
          <div className="text-[0.8rem] font-medium text-slate-700 mb-1">Kind of item</div>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kind of item">
            {ITEM_TYPES.map((t) => <button key={t.id} type="button" role="radio" aria-checked={type === t.id} onClick={() => chooseType(t.id)} title={t.hint} className={`px-3 py-1.5 rounded-lg border text-sm font-medium ${type === t.id ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}>{t.label}</button>)}
          </div>
          <p className="mt-1 text-xs text-slate-500">{ITEM_TYPES.find((t) => t.id === type)?.hint}</p>
        </section>
        <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Input label="Product name and brand" required className="md:col-span-2" value={productNameWithBrand(f)} onChange={(e) => set({ name: e.target.value, brand_name: null })} placeholder={med ? 'e.g. Coartem (Novartis)' : type === 'device' ? 'e.g. Wheelchair, foldable (Brand)' : type === 'supply' ? 'e.g. Examination gloves (Brand)' : 'e.g. Hand sanitizer 500ml (Brand)'} autoFocus hint={duplicate ? <span className="text-amber-700">Similar product exists: {productDisplayName(duplicate)}</span> : 'Enter the brand in parentheses after the product name if applicable.'} />
          <Input label={med ? 'Strength' : 'Size / model'} value={f.strength || ''} onChange={(e) => set({ strength: e.target.value })} placeholder={med ? 'e.g. 20/120mg' : 'e.g. Large, 500ml, 18 inch'} />
          {med && <Input label="Generic name" value={f.generic_name || ''} onChange={(e) => set({ generic_name: e.target.value })} placeholder="e.g. Artemether/Lumefantrine" />}
          {med && <Select label="Dosage form" value={f.dosage_form || ''} onChange={(e) => set({ dosage_form: e.target.value })}><option value="">-</option>{DOSAGE_FORMS.map((d) => <option key={d} value={d}>{d}</option>)}</Select>}
          <div><Select label="Category" value={f.category_id || ''} onChange={(e) => chooseCategory(e.target.value || null)}><option value=""> - Choose - </option>{categories.map((c) => <option key={c.id} value={c.id}>{catLabel(c)}</option>)}</Select><button type="button" onClick={() => setNewCat(true)} className="text-xs text-brand-700 hover:underline mt-1">+ New category</button></div>
          <Input label="Barcode" value={f.barcode || ''} onChange={(e) => set({ barcode: e.target.value })} placeholder="Scan into this box" hint={barcodeClash ? <span className="text-red-600">Already used by {barcodeClash.name}</span> : undefined} />
          <Input label="Product code" value={f.product_code || ''} onChange={(e) => set({ product_code: e.target.value })} />
          <Input label={med ? 'NDA registration no.' : 'NDA / UNBS no.'} value={f.nda_number || ''} onChange={(e) => set({ nda_number: e.target.value })} placeholder="e.g. NDA/MAL/HDP/1234" />
          <Select label="Usual supplier" value={f.supplier_id || ''} onChange={(e) => set({ supplier_id: e.target.value || null })}><option value="">-</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
          <Input label="Shelf / location" value={f.location || ''} onChange={(e) => set({ location: e.target.value })} placeholder="e.g. A3" />
          <Select label="Status" value={f.status === 'blocked' ? 'inactive' : f.status || 'active'} onChange={(e) => set({ status: e.target.value as Product['status'] })}><option value="active">Active</option><option value="inactive">Inactive</option>{(canDiscontinue || f.status === 'discontinued') && <option value="discontinued">Discontinued</option>}</Select>
        </section>

        <section className="rounded-xl border border-slate-200 p-4">
          <h4 className="text-sm font-semibold text-slate-800 mb-1">Units</h4>
          <p className="text-xs text-slate-500 mb-3">Inventory is counted in the smallest stock unit. For each selling or purchase unit, enter how many of those smaller stock units are in one chosen unit. If both units have the same name, the count is always 1.</p>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Select label="Smallest stock unit" value={f.base_unit || ''} onChange={(e) => changeStockUnit(e.target.value)}><option value="">Choose…</option>{PRODUCT_UNIT_OPTIONS.map((u) => <option key={u}>{u}</option>)}</Select>
            <Select label="Unit sold to customer" value={f.sell_unit || ''} onChange={(e) => changeSellUnit(e.target.value)}><option value="">Choose…</option>{PRODUCT_UNIT_OPTIONS.map((u) => <option key={u}>{u}</option>)}</Select>
            <Input label="Stock units in 1 selling unit" type="number" min="1" step="any" value={f.sell_to_base || ''} disabled={sellIsStockUnit} hint={sellIsStockUnit ? 'Same as the smallest stock unit, so this count must be 1.' : `Count smaller stock units in one ${f.sell_unit || 'selling unit'}.`} onChange={(e) => updateSellFactor(e.target.value)} />
            <Select label="Unit bought from supplier" value={f.purchase_unit || ''} onChange={(e) => changePurchaseUnit(e.target.value)}><option value="">Choose…</option>{PRODUCT_UNIT_OPTIONS.map((u) => <option key={u}>{u}</option>)}</Select>
            <Input label="Stock units in 1 purchase unit" type="number" min="1" step="any" value={f.purchase_to_base || ''} disabled={purchaseIsStockUnit} hint={purchaseIsStockUnit ? 'Same as the smallest stock unit, so this count must be 1.' : `Count smaller stock units in one ${f.purchase_unit || 'purchase unit'}.`} onChange={(e) => updatePurchaseFactor(e.target.value)} />
          </div>
          <div className="mt-2 grid grid-cols-1 gap-1 text-xs text-slate-600 sm:grid-cols-2">
            <p>{sellUnitMismatch ? <span className="font-medium text-amber-800">Saved value is {formatNumber(Number(f.sell_to_base))}, which conflicts with the selected stock unit. <button type="button" className="underline" onClick={() => updateSellFactor('1')}>Correct selling conversion to 1</button>.</span> : unitConversionExample(f.base_unit, f.sell_unit, f.sell_to_base) ? `Example: ${unitConversionExample(f.base_unit, f.sell_unit, f.sell_to_base)}` : 'Enter a positive stock-unit count for one selling unit.'}</p>
            <p>{purchaseUnitMismatch ? <span className="font-medium text-amber-800">Saved value is {formatNumber(Number(f.purchase_to_base))}, which conflicts with the selected stock unit. <button type="button" className="underline" onClick={() => updatePurchaseFactor('1')}>Correct purchase conversion to 1</button>.</span> : unitConversionExample(f.base_unit, f.purchase_unit, f.purchase_to_base) ? `Example: ${unitConversionExample(f.base_unit, f.purchase_unit, f.purchase_to_base)}` : 'Enter a positive stock-unit count for one purchase unit.'}</p>
          </div>
          {(sellUnitMismatch || purchaseUnitMismatch) && <p className="mt-2 text-xs text-amber-900" role="alert">This existing product has inconsistent unit settings. Correct the conversion explicitly before saving. The correction updates pack conversion/pricing only; on-hand stock remains counted in {f.base_unit} and is not changed.</p>}
          {packChanged && !pricesTyped && Number(f.sell_to_base) > 0 && Number(f.purchase_to_base) > 0 && <p className="mt-2 text-xs rounded-lg bg-sky-50 border border-sky-200 text-sky-900 px-3 py-2" data-testid="pack-adjust-note">New pack size: price becomes <strong>{formatUGX(Math.round(Number(product!.sell_price || 0) * ks))}</strong> per {f.sell_unit}{Number(product!.pack_price) ? <> and the price per whole {f.purchase_unit} <strong>{formatUGX(Math.round(Number(product!.pack_price) * kp))}</strong></> : null}. Price per {f.base_unit} stays the same.</p>}
        </section>

        {canConfigureEfris && <section className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
          <h4 className="text-sm font-semibold text-slate-800 mb-1">URA EFRIS product mapping</h4>
          <p className="text-xs text-slate-600 mb-3">Enter exact URA EFRIS dictionary values for this item. Do not infer codes from the pharmacy category; incomplete or inconsistent mappings are blocked before sending.</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Input label="EFRIS item code" value={f.efris_item_code || ''} onChange={(e) => set({ efris_item_code: e.target.value })} />
            <Input label="EFRIS goods category ID" value={f.efris_goods_category_id || ''} onChange={(e) => set({ efris_goods_category_id: e.target.value })} />
            <Input label="EFRIS goods category name" value={f.efris_goods_category_name || ''} onChange={(e) => set({ efris_goods_category_name: e.target.value })} />
            <Input label="EFRIS tax category code" value={f.efris_tax_category_code || ''} onChange={(e) => set({ efris_tax_category_code: e.target.value })} />
            <Input label="EFRIS unit of measure" value={f.efris_unit_of_measure || ''} onChange={(e) => set({ efris_unit_of_measure: e.target.value })} placeholder="Use the URA unit code, not an assumed label" />
            <Input label="EFRIS tax rate (decimal, e.g. 0.18)" type="number" min="0" max="1" step="0.0001" value={f.efris_tax_rate || ''} onChange={(e) => set({ efris_tax_rate: e.target.value === '' ? null : num(e.target.value) })} />
            <Input label="Tax rate name (if URA requires it)" value={f.efris_tax_rate_name || ''} onChange={(e) => set({ efris_tax_rate_name: e.target.value })} />
            <Input label="URA deemed flag" value={f.efris_deemed_flag || ''} onChange={(e) => set({ efris_deemed_flag: e.target.value })} />
            <Input label="URA excise flag" value={f.efris_excise_flag || ''} onChange={(e) => set({ efris_excise_flag: e.target.value })} />
            <Input label="URA VAT applicable flag" value={f.efris_vat_applicable_flag || ''} onChange={(e) => set({ efris_vat_applicable_flag: e.target.value })} />
          </div>
          <p className="mt-2 text-xs text-amber-900">Items marked as excisable are blocked from submission until URA excise calculations are implemented.</p>
        </section>}

        <section className="rounded-xl border border-slate-200 p-4">
          <h4 className="text-sm font-semibold text-slate-800 mb-1">{isWholesaleMode() ? 'Wholesale prices & reorder levels' : 'Prices & reorder levels'}</h4>
          <p className="text-xs text-slate-500 mb-3" data-testid="price-side-note">{isWholesaleMode() ? 'Wholesale prices only. Stock is shared.' : 'Retail prices only. Stock is shared.'} Reorder pack settings below apply to the reorder list only; they do not change the normal purchase pack.</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Input label={`Selling price per ${f.sell_unit} (UGX)`} type="number" min="0" step="any" value={f.sell_price || ''} disabled={priceLocked} onChange={(e) => set({ sell_price: num(e.target.value) })} hint={Number(f.sell_to_base) > 1 ? `= ${formatUGX(perBase)} per ${f.base_unit}` : undefined} />
            {/* The Wholesale selling price is set from the Wholesale side (one inventory, separate prices). */}
            {f.purchase_unit && Number(f.purchase_to_base) > (Number(f.sell_to_base) || 1) && <Input label={`Price per whole ${f.purchase_unit} (UGX)`} type="number" min="0" step="any" value={f.pack_price || ''} disabled={priceLocked} placeholder={formatUGX(Math.round(perBase * (Number(f.purchase_to_base) || 1)))} onChange={(e) => set({ pack_price: num(e.target.value) })} hint={`Bulk price for ${f.purchase_to_base} ${f.base_unit}s. Empty = worked out from the selling price.`} />}
            <Input label={`Minimum stock (${f.base_unit}s)`} type="number" min="0" step="any" value={f.min_stock || ''} onChange={(e) => set({ min_stock: num(e.target.value) })} hint="Alert when stock falls to this level" />
            <Input label={`Maximum stock (${f.base_unit}s)`} type="number" min="0" step="any" value={f.max_stock || ''} onChange={(e) => set({ max_stock: num(e.target.value) })} hint="Reorder quantity is calculated as maximum minus stock on hand" />
            <Select label="Reorder pack unit" value={selectedReorderChoice?.source || 'purchase'} onChange={(e) => {
              const choice = reorderChoices.find((item) => item.source === e.target.value);
              if (choice) set({ reorder_unit: choice.unit, reorder_to_base: choice.factor });
            }}>
              {reorderChoices.map((choice) => <option key={choice.source} value={choice.source}>{choice.source === 'base' ? 'Stock unit' : choice.source === 'sell' ? 'Selling unit' : 'Purchase unit'}: {choice.unit} ({choice.factor} {f.base_unit})</option>)}
            </Select>
            <div className="self-center text-sm text-slate-600" aria-live="polite">
              <span className="font-medium">Pack size:</span> {selectedReorderChoice ? `${selectedReorderChoice.factor} ${f.base_unit}${selectedReorderChoice.factor === 1 ? '' : 's'} per ${selectedReorderChoice.unit}` : 'Select a pack unit'}
              <p className="mt-1 text-xs text-slate-500">Automatically follows the selected unit conversion; normal purchase pack is unchanged.</p>
            </div>
            {canViewCosts && (canViewProfits
              ? <Input label={`Last cost per ${f.base_unit} (UGX)`} type="number" min="0" step="any" value={f.purchase_price || ''} onChange={(e) => set({ purchase_price: num(e.target.value) })} hint="Updated automatically when stock is received" />
              : <div className="self-center text-sm"><span className="text-slate-500">Last cost per {f.base_unit}: </span><strong>{formatUGX(f.purchase_price || 0)}</strong></div>)}
            {canViewProfits && Number(f.purchase_price) > 0 && perBase > 0 && <div className="text-sm self-center"><span className="text-slate-500">Margin: </span><strong className={perBase < Number(f.purchase_price) ? 'text-red-600' : 'text-brand-700'}>{Math.round(((perBase - Number(f.purchase_price)) / perBase) * 100)}%</strong></div>}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 p-4 space-y-3">
          <div><h4 className="text-sm font-semibold text-slate-800">Stock tracking details</h4><p className="text-xs text-slate-500">Choose which details staff must enter when receiving this product. Stock Entry will collect the selected batch and date details.</p></div>
          <div className="flex flex-wrap gap-6">
            <Checkbox label="Track batch / lot number" description="Require a supplier batch or lot number." checked={tracksBatch(f)} disabled={!canConfigureSaleUnits} onChange={(v) => set({ track_batch: v })} />
            <Checkbox label="Track expiry date" description="Require expiry dates and prevent sale of expired stock." checked={tracksExpiry(f)} disabled={!canConfigureSaleUnits} onChange={(v) => set({ track_expiry: v })} />
            <Checkbox label="Track manufacturing date" description="Require the manufacturer's production date." checked={tracksManufactureDate(f)} disabled={!canConfigureSaleUnits} onChange={(v) => set({ track_manufacture_date: v })} />
          </div>
        </section>
        <section className="flex flex-wrap gap-6">
          <Checkbox label="Restrict sales to larger units" description="Retail cannot sell the stock unit; Wholesale can sell only the largest configured unit." checked={!!f.restrict_small_unit_sales} disabled={!canConfigureSaleUnits} onChange={(v) => set({ restrict_small_unit_sales: v, ...(v ? { restrict_to_small_unit_sales: false } : {}) })} />
          <Checkbox label="Restrict sales to smaller units" description="Retail can sell only the stock unit; Wholesale can sell only the smallest configured unit." checked={!!f.restrict_to_small_unit_sales} disabled={!canConfigureSaleUnits} onChange={(v) => set({ restrict_to_small_unit_sales: v, ...(v ? { restrict_small_unit_sales: false } : {}) })} />
          {med && <><div>
            <div className="text-[0.8rem] font-medium text-slate-700 mb-1">Medicine type</div>
            <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden" role="radiogroup">
              <button type="button" role="radio" aria-checked={!f.prescription} onClick={() => set({ prescription: false })} className={`px-3 py-1.5 text-sm font-medium ${!f.prescription ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}>OTC - over the counter</button>
              <button type="button" role="radio" aria-checked={!!f.prescription} onClick={() => set({ prescription: true })} className={`px-3 py-1.5 text-sm font-medium border-l border-slate-300 ${f.prescription ? 'bg-violet-600 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}>Prescription-only (POM / Rx)</button>
            </div>
            <p className="mt-1 text-xs text-slate-500">{f.prescription ? 'A prescription reference is required at the POS.' : 'Can be sold without a prescription.'}{selectedCat?.medicine_class && selectedCat.medicine_class !== 'mixed' ? ` Category “${selectedCat.name}” is ${classShort(selectedCat.medicine_class)}.` : ''}</p>
          </div>
          <Checkbox label="Controlled / scheduled drug" description="Flagged on screens and receipts" checked={!!f.controlled} onChange={(v) => set({ controlled: v })} /></>}
        </section>
      </div>
      {newCat && <CategoryEditModal onClose={() => setNewCat(false)} onSaved={(c) => { setNewCat(false); onCategoryAdded(c); chooseCategory(c.id, [...categories, c]); }} />}
    </Modal>
  );
}

function BatchManager({ product, canManage, canViewCosts, onClose, onSaved }: { product: Product; canManage: boolean; canViewCosts: boolean; onClose: () => void; onSaved: () => void }) {
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [show, setShow] = useState(false);
  const [form, setForm] = useState({ batch_no: '', manufacture_date: '', expiry_date: '', quantity: '', unit: 'purchase' as 'purchase' | 'sell' | 'base', cost: '' });
  const [busy, setBusy] = useState(false);
  const batchTracked = tracksBatch(product);
  const expiryTracked = tracksExpiry(product);
  const manufactureTracked = tracksManufactureDate(product);
  const hasTrackingDetails = batchTracked || expiryTracked || manufactureTracked;
  const load = useCallback(async () => { const { data } = await localDb.from('batches').select('*').eq('product_id', product.id).order(expiryTracked ? 'expiry_date' : 'received_at', { ascending: true }); setBatches((data || []) as Batch[]); }, [product.id, expiryTracked]);
  useEffect(() => { void load(); }, [load]);
  const factor = form.unit === 'purchase' ? Number(product.purchase_to_base) || 1 : form.unit === 'sell' ? Number(product.sell_to_base) || 1 : 1;
  const add = async () => {
    setBusy(true);
    const r = await localDb.rpc('add_batch', { p_product_id: product.id, p_batch_no: form.batch_no, p_manufacture_date: form.manufacture_date, p_expiry_date: form.expiry_date, p_quantity_base: Number(form.quantity) * factor, p_purchase_cost: Number(form.cost || 0) / factor });
    setBusy(false);
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast('Batch added to stock.', 'success'); setShow(false); setForm({ ...form, batch_no: '', quantity: '', cost: '' }); void load(); onSaved();
  };
  const changeStatus = async (b: Batch, status: string) => {
    const destructive = status === 'disposed';
    const lotLabel = batchTracked ? `batch ${b.batch_no}` : 'stock lot';
    const reason = await promptDialog({ title: destructive ? `Dispose of ${lotLabel}?` : `Mark ${lotLabel} as ${status}?`, message: destructive ? `All ${formatNumber(b.quantity_base)} ${product.base_unit}s are written off as a stock loss. This cannot be undone.` : status === 'active' ? 'The batch becomes available for sale again.' : 'The batch will not be sold until it is released.', input: { label: 'Reason', required: destructive, placeholder: destructive ? 'e.g. expired - destroyed with NDA witness' : 'optional' }, confirmLabel: destructive ? 'Dispose' : 'Confirm', danger: destructive });
    if (reason === null) return;
    const r = await localDb.rpc('set_batch_status', { p_batch_id: b.id, p_status: status, p_reason: reason });
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast('Batch updated.', 'success'); void load(); onSaved();
  };
  return (
    <Modal open onClose={onClose} title={`${hasTrackingDetails ? 'Batches' : 'Stock'} - ${product.name}`} subtitle={`Quantities in ${product.base_unit}s.${expiryTracked ? ' Sold first-expiry-first-out.' : ''}`} size="xl">
      <div className="space-y-4">
        {canManage && (show ? (
          <Card className="p-4 bg-slate-50/60">
            <p className="text-xs text-slate-500 mb-3">Use this for opening stock or donations. Normal deliveries should be entered in <strong>Purchases</strong> so the supplier balance is updated.</p>
            <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
              {batchTracked && <Input label="Batch / lot no." required value={form.batch_no} onChange={(e) => setForm({ ...form, batch_no: e.target.value })} />}
              {manufactureTracked && <Input label="Manufacturing date" type="date" required value={form.manufacture_date} onChange={(e) => setForm({ ...form, manufacture_date: e.target.value })} />}
              {expiryTracked && <Input label="Expiry date" type="date" required value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} />}
              <Input label="Quantity" type="number" min="0" required value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value.trim().startsWith('-') ? '' : e.target.value })} hint={Number(form.quantity) > 0 ? `= ${formatNumber(Number(form.quantity) * factor)} ${product.base_unit}s` : undefined} />
              <Select label="Counted in" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value as 'purchase' })}><option value="purchase">{product.purchase_unit}</option><option value="sell">{product.sell_unit}</option><option value="base">{product.base_unit}</option></Select>
              {canViewCosts && <Input label={`Cost per ${form.unit === 'purchase' ? product.purchase_unit : form.unit === 'sell' ? product.sell_unit : product.base_unit}`} type="number" min="0" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value.trim().startsWith('-') ? '' : e.target.value })} />}
            </div>
            <div className="flex justify-end gap-2 mt-3"><Button variant="secondary" onClick={() => setShow(false)}>Cancel</Button><Button loading={busy} onClick={() => void add()}>Add batch</Button></div>
          </Card>
        ) : <Button size="sm" onClick={() => setShow(true)}><Plus size={14} /> {hasTrackingDetails ? 'Add opening-stock batch' : 'Add opening stock'}</Button>)}
        {batches === null ? <Loading /> : batches.length === 0 ? <EmptyState message="No batches yet. Receive stock in Purchases to create batches." /> : (
          <div className="overflow-x-auto"><table className="pm-table">
            <thead><tr>{batchTracked && <th>Batch</th>}{manufactureTracked && <th>Manufactured</th>}{expiryTracked && <><th>Expiry</th><th className="num">Days left</th></>}<th className="num">Quantity</th>{canViewCosts && <th className="num">Cost/unit</th>}<th>Status</th>{canManage && <th>Change status</th>}</tr></thead>
            <tbody>{batches.map((b) => {
              const d = expiryTracked ? daysUntil(b.expiry_date) : null; const expired = d !== null && d < 0;
              return (
                <tr key={b.id} className={b.status === 'disposed' ? 'opacity-50' : ''}>
                  {batchTracked && <td className="font-medium">{b.batch_no}</td>}{manufactureTracked && <td>{formatDate(b.manufacture_date)}</td>}
                  {expiryTracked && <><td>{formatDate(b.expiry_date)}</td><td className={`num ${expired ? 'text-red-600 font-semibold' : d !== null && d < 90 ? 'text-amber-700' : ''}`}>{d === null ? '-' : expired ? 'Expired' : d}</td></>}
                  <td className="num">{formatNumber(b.quantity_base)}</td>
                  {canViewCosts && <td className="num">{formatUGX(b.purchase_cost)}</td>}
                  <td><Badge color={b.status === 'active' ? (expired ? 'red' : 'green') : b.status === 'disposed' ? 'gray' : 'amber'}>{expired && b.status === 'active' ? 'expired' : b.status}</Badge></td>
                  {canManage && <td>{b.status !== 'disposed' && <select className="text-xs border border-slate-300 rounded-md px-1.5 py-1" value="" onChange={(e) => e.target.value && void changeStatus(b, e.target.value)} aria-label="Change status">
                    <option value="">Change…</option>{b.status !== 'active' && !expired && <option value="active">Release for sale</option>}{b.status !== 'quarantined' && <option value="quarantined">Quarantine</option>}{b.status !== 'recalled' && <option value="recalled">Recalled</option>}{b.status !== 'expired' && <option value="expired">Mark expired</option>}<option value="disposed">Dispose / write off</option>
                  </select>}</td>}
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </div>
    </Modal>
  );
}

function ExpiredBatches({ canViewCosts, canManage, onChanged }: { canViewCosts: boolean; canManage: boolean; onChanged: () => void }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const load = useCallback(async () => {
    const { data } = await localDb.from('batches').select('*, product:products(name, base_unit, track_expiry), supplier:suppliers(name)').neq('status', 'disposed').gt('quantity_base', 0).order('expiry_date', { ascending: true });
    setRows((data || []).filter((b: any) => { const d = daysUntil(b.expiry_date); return b.product?.track_expiry !== false && d !== null && d < 0; }));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const dispose = async (b: any) => {
    const reason = await promptDialog({ title: `Dispose of ${b.product?.name} batch ${b.batch_no}?`, message: `${formatNumber(b.quantity_base)} ${b.product?.base_unit}s will be written off.`, input: { label: 'Reason / disposal reference', required: true }, confirmLabel: 'Dispose', danger: true });
    if (!reason) return;
    const r = await localDb.rpc('set_batch_status', { p_batch_id: b.id, p_status: 'disposed', p_reason: reason });
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast('Batch written off.', 'success'); void load(); onChanged();
  };
  const cols: ExportColumn[] = [{ key: 'product', label: 'Product', value: (r) => r.product?.name }, { key: 'batch_no', label: 'Batch' }, { key: 'expiry_date', label: 'Expired on', type: 'date' }, { key: 'quantity_base', label: 'Quantity', type: 'number' }, { key: 'unit', label: 'Unit', value: (r) => r.product?.base_unit }, ...(canViewCosts ? [{ key: 'value', label: 'Value at cost', type: 'money', total: true, value: (r: any) => Number(r.quantity_base) * Number(r.purchase_cost || 0) } as ExportColumn] : []), { key: 'supplier', label: 'Supplier', value: (r) => r.supplier?.name }];
  if (rows === null) return <Loading />;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-slate-100"><div><h3 className="font-semibold">Expired stock on hand</h3><p className="text-xs text-slate-500">Expired batches can't be sold. Dispose of them to clear stock.</p></div><ExportMenu baseName="expired-stock" columns={cols} rows={rows} options={{ title: 'Expired Stock for Disposal', subtitle: `${rows.length} batch(es)` }} /></div>
      {rows.length === 0 ? <EmptyState message="No expired stock. Well done." /> : (
        <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Product</th><th>Batch</th><th>Expired</th><th className="num">Quantity</th>{canViewCosts && <th className="num">Value</th>}<th>Supplier</th>{canManage && <th></th>}</tr></thead>
          <tbody>{rows.map((b) => <tr key={b.id}><td className="font-medium">{b.product?.name}</td><td>{b.batch_no}</td><td className="text-red-600">{formatDate(b.expiry_date)}</td><td className="num">{formatNumber(b.quantity_base)} {b.product?.base_unit}</td>{canViewCosts && <td className="num">{formatUGX(Number(b.quantity_base) * Number(b.purchase_cost || 0))}</td>}<td>{b.supplier?.name || '-'}</td>{canManage && <td className="text-right"><Button size="sm" variant="outline" onClick={() => void dispose(b)}>Dispose</Button></td>}</tr>)}</tbody>
        </table></div>
      )}
    </Card>
  );
}

function BulkImportModal({ categories, suppliers, existing, canViewProfits, canConfigureEfris, canConfigureSaleUnits, canManageSuppliers, onClose, onSaved }: { categories: Category[]; suppliers: Supplier[]; existing: Product[]; canViewProfits: boolean; canConfigureEfris: boolean; canConfigureSaleUnits: boolean; canManageSuppliers: boolean; onClose: () => void; onSaved: () => void }) {
  const [parsed, setParsed] = useState<BulkProductRow[]>([]);
  const [error, setError] = useState('');
  const [correctionIndex, setCorrectionIndex] = useState<number | null>(null);
  const [correctionError, setCorrectionError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const permissions = { canViewProfits, canConfigureEfris, canConfigureSaleUnits, canManageSuppliers };
  const keyOf = (name?: string | null, strength?: string | null) => `${(name || '').trim().toLowerCase()}|${(strength || '').trim().toLowerCase()}`;
  const existingKeys = useMemo(() => new Set(existing.map((p) => keyOf(p.name, p.strength))), [existing]);
  const existingCodes = useMemo(() => new Set(existing.flatMap((p) => [p.product_code, p.barcode]).filter(Boolean).map((v) => String(v).toLowerCase())), [existing]);
  const isDup = (r: BulkProductRow) => existingKeys.has(keyOf(r.name, r.strength)) || (!!r.product_code && existingCodes.has(r.product_code.toLowerCase())) || (!!r.barcode && existingCodes.has(String(r.barcode).toLowerCase()));
  const fresh = parsed.filter((r) => !isDup(r));
  const duplicateFileRows = useMemo(() => {
    const seenProducts = new Set<string>();
    const seenIdentifiers = new Set<string>();
    const duplicates = new Set<number>();
    parsed.forEach((row, index) => {
      if (existingKeys.has(keyOf(row.name, row.strength))
        || (!!row.product_code && existingCodes.has(row.product_code.toLowerCase()))
        || (!!row.barcode && existingCodes.has(String(row.barcode).toLowerCase()))) return;
      const productKey = keyOf(row.name, row.strength);
      const identifiers = [row.product_code, row.barcode].filter(Boolean).map((value) => String(value).trim().toLocaleLowerCase());
      if ((row.name?.trim() && seenProducts.has(productKey)) || identifiers.some((value) => seenIdentifiers.has(value))) {
        duplicates.add(index);
        return;
      }
      if (row.name?.trim()) seenProducts.add(productKey);
      identifiers.forEach((value) => seenIdentifiers.add(value));
    });
    return duplicates;
  }, [parsed, existingKeys, existingCodes]);
  const matchedProductFields = useMemo(() => BULK_PRODUCT_COLUMNS
    .filter(({ key }) => parsed.some((row) => {
      const value = row[key as keyof BulkProductRow];
      return value !== undefined && value !== null && String(value).trim() !== '';
    }))
    .map(({ label }) => label
      .replace(/\s*\[.*?\]/g, '')
      .replace(/\s*\((required|optional|UGX)\)/gi, '')
      .trim()), [parsed]);
  const rowIssue = (row: BulkProductRow, index: number) => duplicateFileRows.has(index)
    ? 'This row duplicates another new product in the uploaded file.'
    : validateProductImportRow(row, categories, suppliers, permissions);
  const needsInlineCorrection = (row: BulkProductRow) => !row.name?.trim() || !row.base_unit?.trim() || !row.sell_unit?.trim() || !row.purchase_unit?.trim()
    || (!!row.sell_unit && !!row.base_unit && row.sell_unit.toLowerCase() !== row.base_unit.toLowerCase() && !(Number(row.sell_to_base) > 0))
    || (!!row.purchase_unit && !!row.base_unit && row.purchase_unit.toLowerCase() !== row.base_unit.toLowerCase() && !(Number(row.purchase_to_base) > 0));
  const handleFile = async (file: File) => {
    setError(''); setParsed([]); setCorrectionIndex(null); setCorrectionError('');
    try {
      const { parseFile } = await import('@/lib/bulkImport');
      const rows = await parseFile(file);
      if (!rows.length) setError('No product records found. Use a document with a product-name column and text that can be selected.');
      setParsed(rows);
      const firstIncomplete = rows.findIndex((row) => !isDup(row) && needsInlineCorrection(row));
      setCorrectionIndex(firstIncomplete >= 0 ? firstIncomplete : null);
    }
    catch (e: any) { setError(e?.message || 'Could not read this file.'); }
  };
  const updateCorrection = (field: keyof BulkProductRow, value: string) => {
    if (correctionIndex === null) return;
    const numericFields: Array<keyof BulkProductRow> = ['purchase_to_base', 'sell_to_base', 'purchase_price', 'sell_price', 'wholesale_price', 'min_stock', 'max_stock'];
    setParsed((rows) => rows.map((row, index) => index === correctionIndex ? { ...row, [field]: numericFields.includes(field) ? (value.trim() ? Number(value) : undefined) : value } : row));
    setCorrectionError('');
  };
  const saveCorrection = () => {
    if (correctionIndex === null) return;
    const row = parsed[correctionIndex];
    const issue = rowIssue(row, correctionIndex);
    if (issue) { setCorrectionError(issue); return; }
    const next = parsed.findIndex((item, index) => index > correctionIndex && !isDup(item) && !duplicateFileRows.has(index) && needsInlineCorrection(item));
    setCorrectionIndex(next >= 0 ? next : null);
    setCorrectionError('');
  };
  const skipCorrection = () => {
    if (correctionIndex === null) return;
    const remaining = parsed.filter((_, index) => index !== correctionIndex);
    setParsed(remaining);
    const next = remaining.findIndex((row) => !isDup(row) && needsInlineCorrection(row));
    setCorrectionIndex(next >= 0 ? next : null);
    setCorrectionError('');
  };
  const template = async () => {
    try {
      const XLSX = await import('xlsx');
      const { workbook, lists, rules } = buildProductImportWorkbook(XLSX, categories, suppliers);
      downloadWorkbookWithDropdowns(XLSX, workbook, 'product-import-template.xlsx', lists, rules);
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : 'Could not create the product import template.', 'error');
    }
  };
  const doImport = async () => {
    const invalidRows = parsed
      .map((row, index) => ({ row, issue: rowIssue(row, index) }))
      .filter(({ row, issue }) => !isDup(row) && !!issue);
    if (invalidRows.length) { setError(invalidRows.slice(0, 5).map(({ row, issue }) => `${row.name || 'Unnamed row'}: ${issue}`).join(' ')); return; }
    setBusy(true);
    const catMap = new Map(categories.map((c) => [c.name.trim().toLocaleLowerCase(), c.id]));
    const supMap = new Map(suppliers.map((s) => [s.name.trim().toLocaleLowerCase(), s.id]));
    const newSuppliers = [...new Set(fresh.map((row) => row.supplier?.trim()).filter((name): name is string => !!name && !supMap.has(name.toLocaleLowerCase())))];
    if (newSuppliers.length) {
      const result = await localDb.from('suppliers').insert(newSuppliers.map((name) => ({
        name, contact_person: null, phone: null, email: null, address: null, credit_days: 30, opening_balance: 0, notes: null,
      }))).select('*');
      if (result.error) { setBusy(false); setError(`Could not add suppliers: ${result.error.message}`); return; }
      for (const supplier of result.data || []) supMap.set(supplier.name.trim().toLocaleLowerCase(), supplier.id);
      const missingSupplier = newSuppliers.find((name) => !supMap.has(name.toLocaleLowerCase()));
      if (missingSupplier) { setBusy(false); setError(`The supplier "${missingSupplier}" could not be matched after creation. No products were imported.`); return; }
    }
    const newCats = [...new Set(fresh.map((r) => r.category?.trim()).filter((c): c is string => !!c && !catMap.has(c.toLocaleLowerCase())))];
    if (newCats.length) {
      const result = await localDb.from('categories').insert(newCats.map((name) => ({ name, medicine_class: 'mixed' }))).select('*');
      if (result.error) { setBusy(false); setError(`Could not create categories: ${result.error.message}`); return; }
      for (const category of result.data || []) catMap.set(category.name.trim().toLocaleLowerCase(), category.id);
      const missingCategory = newCats.find((name) => !catMap.has(name.toLocaleLowerCase()));
      if (missingCategory) { setBusy(false); setError(`The category "${missingCategory}" could not be matched after creation. No products were imported.`); return; }
    }
    let done = 0; const errors: string[] = [];
    for (let i = 0; i < fresh.length; i += 100) {
      const chunk = fresh.slice(i, i + 100)
        .map((row) => buildProductImportPayload(
          row,
          row.category ? catMap.get(row.category.trim().toLocaleLowerCase()) || null : null,
          row.supplier ? supMap.get(row.supplier.trim().toLocaleLowerCase()) || null : null,
          categories,
          permissions,
        ));
      const res = await localDb.from('products').insert(chunk);
      if (res.error) errors.push(`Rows ${i + 1} - ${i + chunk.length}: ${res.error.message}`); else done += chunk.length;
    }
    setBusy(false);
    if (errors.length) { setError(errors.join(' ')); return; }
    toast(`${done} products imported${parsed.length - fresh.length ? `, ${parsed.length - fresh.length} duplicates skipped` : ''}.`, 'success'); onSaved();
  };
  return (
    <Modal open onClose={onClose} title="Import products" subtitle="CSV, Excel, Word or PDF" size="xl" footer={parsed.length ? <><Button variant="secondary" onClick={() => { setParsed([]); setCorrectionIndex(null); }}>Choose another file</Button><Button variant="secondary" onClick={onClose}>Close</Button><Button loading={busy} disabled={!fresh.length || parsed.some((row, index) => !isDup(row) && !!rowIssue(row, index))} onClick={() => void doImport()}>Import {fresh.length} product(s)</Button></> : <Button variant="secondary" onClick={onClose}>Close</Button>}>
      {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">{error}</div>}
      {!parsed.length ? (
        <div>
          <button type="button" onClick={() => fileRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) void handleFile(f); }} className="w-full border-2 border-dashed border-slate-300 hover:border-brand-400 rounded-xl p-10 text-center">
            <Upload size={32} className="mx-auto text-slate-400 mb-2" /><div className="text-sm font-medium text-slate-700">Drop a file here or click to choose</div><div className="text-xs text-slate-500 mt-1">.xlsx, .xls, .csv, .docx, .pdf</div>
          </button>
          <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,.docx,.pdf,.txt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void handleFile(f); }} />
          <button type="button" onClick={() => void template()} className="mt-3 inline-flex items-center gap-1.5 text-sm text-brand-700 hover:underline"><FileSpreadsheet size={15} /> Download the Excel template</button>
          <p className="mt-2 text-xs text-slate-500">This adds product catalogue records only. It does not add on-hand stock or record a purchase.</p>
        </div>
      ) : (
        <div>
          <p className="text-sm text-slate-600 mb-2"><strong>{fresh.length}</strong> new · {parsed.length - fresh.length} already in your catalogue (will be skipped)</p>
          <p className="text-xs text-slate-500 mb-2">Matched product fields: {matchedProductFields.join(', ') || 'none'}</p>
          <p className="text-xs text-slate-500 mb-2">Receipt PDFs contribute product descriptions only. Receipt quantities, batches, expiry dates, and totals are not posted as stock or purchases; complete missing product units and conversions before importing.</p>
          {canManageSuppliers && parsed.some((row) => row.supplier && !suppliers.some((supplier) => supplier.name.trim().toLocaleLowerCase() === row.supplier?.trim().toLocaleLowerCase())) && <p className="text-xs text-amber-700 mb-2">New supplier names in this file will be added as supplier records with contact details left blank.</p>}
          <div className="max-h-[50vh] overflow-auto border border-slate-200 rounded-lg"><table className="pm-table"><thead><tr><th>Name</th><th>Strength / size</th><th>Category</th><th className="num">Sell price</th><th>{displayLabel('Prescription', 'Rx')}</th><th>Validation</th></tr></thead>
            <tbody>{parsed.slice(0, 300).map((r, i) => {
              const issue = isDup(r) ? '' : rowIssue(r, i);
              return <tr key={i} className={isDup(r) ? 'opacity-50' : issue ? 'bg-red-50/60' : ''}>
                <td className="font-medium">{r.name || `Row ${i + 1}`}</td><td>{r.strength || '-'}</td><td>{r.category || '-'}</td><td className="num">{r.sell_price ? formatUGX(r.sell_price) : '-'}</td><td>{r.prescription ? 'Yes' : ''}</td>
                <td>{isDup(r) ? <span className="text-xs text-slate-500">Already in catalogue — skipped</span> : issue ? <span className="text-xs text-red-700">{issue}</span> : <Badge color="green">Ready</Badge>}</td>
              </tr>;
            })}</tbody></table></div>
          {parsed.length > 300 && <p className="text-xs text-slate-500 mt-1">Showing first 300 rows.</p>}
        </div>
      )}
      {correctionIndex !== null && parsed[correctionIndex] && <Modal open onClose={onClose} title={`Complete product row ${correctionIndex + 1}`} subtitle={rowIssue(parsed[correctionIndex], correctionIndex) || 'Review product details.'} size="lg" footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button variant="secondary" onClick={skipCorrection}>Skip row</Button><Button onClick={saveCorrection}>Save row</Button></>}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Product name" required autoFocus value={parsed[correctionIndex].name || ''} onChange={(event) => updateCorrection('name', event.target.value)} />
          <Input label="Strength / size" value={parsed[correctionIndex].strength || ''} onChange={(event) => updateCorrection('strength', event.target.value)} />
          <Input label="Base unit" required value={parsed[correctionIndex].base_unit || ''} onChange={(event) => updateCorrection('base_unit', event.target.value)} />
          <Input label="Selling unit" required value={parsed[correctionIndex].sell_unit || ''} onChange={(event) => updateCorrection('sell_unit', event.target.value)} />
          <Input label="Purchase unit" required value={parsed[correctionIndex].purchase_unit || ''} onChange={(event) => updateCorrection('purchase_unit', event.target.value)} />
          <Input label="Base units per purchase unit" required type="number" min="0.0001" step="any" value={parsed[correctionIndex].purchase_to_base || ''} onChange={(event) => updateCorrection('purchase_to_base', event.target.value)} />
          <Input label="Base units per selling unit" required type="number" min="0.0001" step="any" value={parsed[correctionIndex].sell_to_base || ''} onChange={(event) => updateCorrection('sell_to_base', event.target.value)} />
          {canViewProfits && <Input label="Last cost per base unit (optional)" type="number" min="0" step="any" value={parsed[correctionIndex].purchase_price || ''} onChange={(event) => updateCorrection('purchase_price', event.target.value)} />}
          <Input label="Selling price per selling unit (optional)" type="number" min="0" step="any" value={parsed[correctionIndex].sell_price || ''} onChange={(event) => updateCorrection('sell_price', event.target.value)} />
          <Input label="Minimum stock (optional)" type="number" min="0" value={parsed[correctionIndex].min_stock || ''} onChange={(event) => updateCorrection('min_stock', event.target.value)} />
          <Input label="Maximum stock (optional)" type="number" min="0" value={parsed[correctionIndex].max_stock || ''} onChange={(event) => updateCorrection('max_stock', event.target.value)} />
          {correctionError && <p className="text-sm text-red-700 sm:col-span-2" role="alert">{correctionError}</p>}
        </div>
      </Modal>}
    </Modal>
  );
}

function CategoryEditModal({ category, onClose, onSaved }: { category?: Category; onClose: () => void; onSaved: (c: Category) => void }) {
  const [name, setName] = useState(category?.name || '');
  const [cls, setCls] = useState<MedicineClass>(category?.medicine_class || 'mixed');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim()) { toast('Enter the category name.', 'error'); return; }
    setBusy(true);
    const payload = { name: name.trim(), medicine_class: cls };
    const r = category ? await localDb.from('categories').update(payload).eq('id', category.id).select('*').single() : await localDb.from('categories').insert(payload).select('*').single();
    setBusy(false);
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast(category ? 'Category updated.' : 'Category added.', 'success'); onSaved(r.data as Category);
  };
  return (
    <Modal open onClose={onClose} title={category ? `Edit ${category.name}` : 'New category'} size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save category</Button></>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Input label="Category name" value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="e.g. Antifungals" />
        <div className="space-y-2">
          <div className="text-[0.8rem] font-medium text-slate-700">Medicine type</div>
          {MEDICINE_CLASSES.map((m) => (
            <label key={m.id} className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer ${cls === m.id ? 'border-brand-500 bg-brand-50' : 'border-slate-200'}`}>
              <input type="radio" name="medicine_class" className="mt-1 accent-brand-600" checked={cls === m.id} onChange={() => setCls(m.id)} />
              <span><span className="block text-sm font-medium text-slate-800">{m.label}</span><span className="block text-xs text-slate-500">{m.description}{m.id !== 'mixed' ? ' - new products in this category get this type automatically.' : ''}</span></span>
            </label>
          ))}
        </div>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

function CategoriesModal({ categories, products, onClose, onChanged }: { categories: Category[]; products: Product[]; onClose: () => void; onChanged: () => void }) {
  const [edit, setEdit] = useState<{ category?: Category } | null>(null);
  const count = (id: string) => products.filter((p) => p.category_id === id).length;
  const setClass = async (c: Category, medicine_class: MedicineClass) => {
    const r = await localDb.from('categories').update({ medicine_class }).eq('id', c.id);
    if (r.error) { toast(r.error.message, 'error'); return; }
    onChanged();
  };
  const applyToProducts = async (c: Category) => {
    if (!c.medicine_class || c.medicine_class === 'mixed') return;
    const list = products.filter((p) => p.category_id === c.id && !!p.prescription !== (c.medicine_class === 'pom'));
    if (!list.length) { toast(`All products in ${c.name} are already ${classShort(c.medicine_class)}.`, 'info'); return; }
    if (!(await confirmDialog({ title: `Make ${list.length} product(s) ${classShort(c.medicine_class)}?`, message: <>Every product in <strong>{c.name}</strong> becomes {c.medicine_class === 'pom' ? 'prescription-only' : 'over the counter'}.</>, confirmLabel: 'Apply' }))) return;
    for (const p of list) { const r = await localDb.from('products').update({ prescription: c.medicine_class === 'pom', is_otc: c.medicine_class === 'otc' }).eq('id', p.id); if (r.error) { toast(r.error.message, 'error'); return; } }
    toast(`${list.length} product(s) updated.`, 'success'); onChanged();
  };
  return (
    <Modal open onClose={onClose} title="Categories" subtitle="OTC, prescription or mixed" size="lg" footer={<><Button variant="outline" className="mr-auto" onClick={() => setEdit({})}><Plus size={15} /> New category</Button><Button onClick={onClose}>Done</Button></>}>
      <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Category</th><th className="num">Products</th><th>Medicine type</th><th></th></tr></thead>
        <tbody>{categories.map((c) => (
          <tr key={c.id}>
            <td className="font-medium">{c.name}</td>
            <td className="num">{count(c.id)}</td>
            <td><div className="inline-flex rounded-md border border-slate-300 overflow-hidden text-xs">{MEDICINE_CLASSES.map((m, i) => <button key={m.id} type="button" onClick={() => void setClass(c, m.id)} className={`px-2.5 py-1 font-medium ${i ? 'border-l border-slate-300' : ''} ${(c.medicine_class || 'mixed') === m.id ? (m.id === 'pom' ? 'bg-violet-600 text-white' : m.id === 'otc' ? 'bg-brand-600 text-white' : 'bg-slate-600 text-white') : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{m.short}</button>)}</div></td>
            <td className="whitespace-nowrap text-right">
              {c.medicine_class && c.medicine_class !== 'mixed' && count(c.id) > 0 && <Button size="sm" variant="ghost" onClick={() => void applyToProducts(c)} title="Set all products in this category to this type"><Check size={14} /> Apply to products</Button>}
              <Button size="sm" variant="ghost" onClick={() => setEdit({ category: c })} title="Rename"><Edit2 size={14} /></Button>
              <ArchiveRecordAction table="categories" recordId={c.id} module="products" recordName={c.name} onArchived={onChanged} />
            </td>
          </tr>
        ))}</tbody></table></div>
      {edit && <CategoryEditModal category={edit.category} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />}
    </Modal>
  );
}
