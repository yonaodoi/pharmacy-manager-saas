import { takeAuditTarget } from '@/lib/auditTarget';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { localDb, formatUGX, formatMoney, formatNumber, formatDate, formatDateTime } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { Customer } from '@/lib/types';
import { ArchiveRecordAction } from '@/components/ArchiveRecords';
import { activeRecords } from '@/lib/recordArchive';
import { formatPhone, phoneSearchText } from '@/lib/phone';
import { Button, Card, Input, PhoneInput, Textarea, Modal, Badge, PageHeader, EmptyState, ExportMenu, SearchInput, Loading, StatPill, Select, toast, CollapsibleSection } from '@/components/ui';
import { ExportColumn } from '@/lib/exports';
import { PaymentModal, StatementModal } from '@/components/PartyShared';
import { Plus, Minus, Edit2, Banknote, FileText, WifiOff, ShoppingCart, UserRound } from 'lucide-react';
import { getSnapshot, isServerOnline, isUnreachableError, noteUnreachable, OFFLINE_EVENT } from '@/lib/offline';

export function Customers({ onCreditSale }: { onCreditSale: (customerId: string) => void }) {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission('can_edit_customers');
  const canSell = hasPermission('can_sell');
  const canViewSales = hasPermission('can_view_sales');
  const canExport = hasPermission('can_export_reports');
  const [rows, setRows] = useState<Customer[] | null>(null);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [creditStats, setCreditStats] = useState<Record<string, { initialTotal: number; paid: number }>>({});
  const [creditProducts, setCreditProducts] = useState<Record<string, Array<{ name: string; quantity: number; unit: string }>>>({});
  const [search, setSearch] = useState('');
  const [owingOnly, setOwingOnly] = useState(false);
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'owing' | 'settled' | 'over_limit'>('all');
  const [sortBy, setSortBy] = useState<'name' | 'balance' | 'recent'>('name');
  const [modal, setModal] = useState<{ customer?: Customer } | null>(null);
  const [paying, setPaying] = useState<Customer | null>(null);
  const [statement, setStatement] = useState<Customer | null>(null);
  const [viewing, setViewing] = useState<Customer | null>(null);

  const [offline, setOffline] = useState(false);
  // Main computer off: show the customers and balances this device saved last (read-only),
  // and let payments be taken; they are sent when the main computer is back.
  const fromSnapshot = useCallback(() => {
    const snap = getSnapshot();
    if (!snap) return false;
    setRows(activeRecords([...(snap.customers || [])]).sort((a, b) => a.name.localeCompare(b.name)));
    setBalances(Object.fromEntries((snap.customers || []).map((c) => [c.id, Number(c.outstanding || 0)])));
    setCreditStats({});
    setCreditProducts({});
    setOffline(true); return true;
  }, []);
  const load = useCallback(async () => {
    if (!isServerOnline() && fromSnapshot()) return;
    const [{ data, error }, bal, sales, payments] = await Promise.all([
      localDb.from('customers').select('*').order('name'),
      localDb.rpc('customer_balances'),
      canViewSales ? localDb.from('sales').select('customer_id, total, balance, status, sale_payments(amount, kind), sale_items(product_name, quantity_sell, unit)') : Promise.resolve({ data: null, error: null }),
      canViewSales ? localDb.from('customer_payments').select('customer_id, amount') : Promise.resolve({ data: null, error: null }),
    ]);
    if (error && isUnreachableError(error.message)) { noteUnreachable(); if (fromSnapshot()) return; }
    setOffline(false);
    const customers = activeRecords((data || []) as Customer[]);
    setRows(customers); setBalances((bal.data || {}) as Record<string, number>);
    if (canViewSales && !sales.error && !payments.error) {
      const stats: Record<string, { initialTotal: number; paid: number }> = Object.fromEntries(customers.map((customer) => [customer.id, { initialTotal: Number(customer.opening_balance || 0), paid: 0 }]));
      const products: Record<string, Array<{ name: string; quantity: number; unit: string }>> = Object.fromEntries(customers.map((customer) => [customer.id, []]));
      for (const sale of (sales.data || []) as any[]) {
        if (!sale.customer_id || sale.status === 'voided') continue;
        const stat = stats[sale.customer_id] || (stats[sale.customer_id] = { initialTotal: 0, paid: 0 });
        stat.initialTotal += Number(sale.total || 0);
        stat.paid += (sale.sale_payments || []).filter((payment: any) => payment.kind !== 'debt_payment').reduce((sum: number, payment: any) => sum + Number(payment.amount || 0), 0);
        if (Number(sale.balance) > 0.5) {
          for (const item of sale.sale_items || []) {
            products[sale.customer_id] ||= [];
            products[sale.customer_id].push({
              name: item.product_name || 'Product',
              quantity: Number(item.quantity_sell || 0),
              unit: item.unit || '',
            });
          }
        }
      }
      for (const payment of (payments.data || []) as any[]) {
        if (payment.customer_id && stats[payment.customer_id]) stats[payment.customer_id].paid += Number(payment.amount || 0);
      }
      setCreditStats(stats);
      setCreditProducts(products);
    } else { setCreditStats({}); setCreditProducts({}); }
  }, [fromSnapshot, canViewSales]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!rows) return;
    const target = takeAuditTarget('customers');
    if (!target) return;
    void (async () => {
      let customerId = target.entity_id || '';
      if (target.entity === 'customer_payments' && customerId) {
        const { data, error } = await localDb.from('customer_payments').select('customer_id').eq('id', customerId).maybeSingle();
        if (error) { toast(error.message, 'error'); return; }
        customerId = data?.customer_id || '';
      }
      const customer = rows.find((c) => c.id === customerId);
      if (!customer) { toast('The customer from this audit entry is no longer available.', 'error'); return; }
      setSearch(customer.name);
      if (canEdit && !offline) setModal({ customer });
      else if (!offline) setStatement(customer);
    })();
  }, [rows, canEdit, offline]);
  useEffect(() => { const h = () => void load(); window.addEventListener(OFFLINE_EVENT, h); return () => window.removeEventListener(OFFLINE_EVENT, h); }, [load]);

  const list = useMemo(() => (rows || []).filter((c) => {
    const q = search.trim().toLowerCase();
    const owed = balances[c.id] || 0;
    const overLimit = Number(c.credit_limit) > 0 && owed > Number(c.credit_limit);
    const matchesBalance = balanceFilter === 'all' || (balanceFilter === 'owing' && owed > 0) || (balanceFilter === 'settled' && owed <= 0) || (balanceFilter === 'over_limit' && overLimit);
    return (!q || `${c.name} ${c.phone || ''} ${phoneSearchText(c.phone)} ${c.email || ''} ${c.address || ''} ${c.contact_person || ''} ${c.tin || ''} ${c.licence_no || ''}`.toLowerCase().includes(q))
      && (!owingOnly || owed > 0) && matchesBalance;
  }).map((c) => ({ ...c, owed: balances[c.id] || 0, initialTotal: creditStats[c.id]?.initialTotal || 0, paid: creditStats[c.id]?.paid || 0, products: creditProducts[c.id] || [] }))
    .sort((a, b) => sortBy === 'balance' ? b.owed - a.owed || a.name.localeCompare(b.name) : sortBy === 'recent' ? String(b.created_at || '').localeCompare(String(a.created_at || '')) : a.name.localeCompare(b.name)),
  [rows, search, owingOnly, balanceFilter, sortBy, balances, creditStats, creditProducts]);
  const totalOwed = Object.values(balances).reduce((a, b) => a + b, 0);
  const cols: ExportColumn[] = [{ key: 'name', label: 'Customer' }, { key: 'phone', label: 'Phone' }, { key: 'address', label: 'Address' }, ...(canViewSales ? [{ key: 'initialTotal', label: 'Initial total', type: 'money', total: true } as ExportColumn, { key: 'paid', label: 'Paid', type: 'money', total: true } as ExportColumn] : []), { key: 'credit_limit', label: 'Credit limit', type: 'money' }, { key: 'credit_days', label: 'Credit days', type: 'number' }, { key: 'owed', label: 'Outstanding', type: 'money', total: true }, ...(canViewSales ? [{ key: 'coverage', label: 'Covered', align: 'right', value: (row) => row.initialTotal > 0 ? Math.min(100, Math.max(0, row.paid / row.initialTotal * 100)) : 0, format: (_value, row) => `${row.initialTotal > 0 ? Math.min(100, Math.max(0, row.paid / row.initialTotal * 100)).toFixed(1) : '0.0'}%` } as ExportColumn] : [])];

  if (rows === null) return <Loading />;
  return (
    <div>
      <PageHeader title="Customers directory" subtitle="Select a customer to see their profile, account details and recent activity" action={<>
        {canExport && <ExportMenu baseName="customers" columns={cols} rows={list} options={{ title: 'Customer Balances', summary: [{ label: 'Customers', value: String(list.length) }, ...(canViewSales ? [{ label: 'Initial total', value: formatUGX(list.reduce((sum, c) => sum + c.initialTotal, 0)) }, { label: 'Paid', value: formatUGX(list.reduce((sum, c) => sum + c.paid, 0)) }] : []), { label: 'Outstanding', value: formatUGX(list.reduce((sum, c) => sum + c.owed, 0)) }, ...(canViewSales ? [{ label: 'Covered', value: `${list.reduce((sum, c) => sum + c.initialTotal, 0) ? Math.min(100, list.reduce((sum, c) => sum + c.paid, 0) / list.reduce((sum, c) => sum + c.initialTotal, 0) * 100).toFixed(1) : '0.0'}%` }] : [])] }} />}
        {canEdit && !offline && <Button onClick={() => setModal({})}><Plus size={16} /> Add customer</Button>}
      </>} />
      {offline && <Card className="p-3 mb-4 text-sm text-amber-900 bg-amber-50 border-amber-200 flex items-center gap-2"><WifiOff size={15} /> Offline: balances as last seen. Payments you take are sent later.</Card>}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4"><StatPill label="Customers" value={formatNumber(rows.length)} /><StatPill label="Owing" value={formatNumber(Object.values(balances).filter((b) => b > 0).length)} tone="amber" /><StatPill label="Total owed to you" value={formatUGX(totalOwed)} tone={totalOwed ? 'amber' : 'gray'} /></div>
      <CollapsibleSection id="customers-filters" title="Search & directory filters" className="mb-4"><div className="p-3 flex flex-wrap gap-3 items-end">
        <SearchInput value={search} onChange={setSearch} placeholder="Search name, phone, email, address or TIN" className="flex-1 min-w-[14rem]" />
        <Select label="Balance filter" value={balanceFilter} onChange={(e) => setBalanceFilter(e.target.value as typeof balanceFilter)} className="min-w-40">
          <option value="all">All customers</option><option value="owing">Owing a balance</option><option value="settled">Settled</option><option value="over_limit">Over credit limit</option>
        </Select>
        <Select label="Sort by" value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className="min-w-40">
          <option value="name">Name (A–Z)</option><option value="balance">Highest balance</option><option value="recent">Recently added</option>
        </Select>
        <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50"><button type="button" onClick={() => setOwingOnly(false)} className={`px-3 py-1.5 text-sm rounded-md ${!owingOnly ? 'bg-white shadow-sm font-semibold' : 'text-slate-600'}`}>Directory</button><button type="button" onClick={() => setOwingOnly(true)} className={`px-3 py-1.5 text-sm rounded-md ${owingOnly ? 'bg-white shadow-sm font-semibold' : 'text-slate-600'}`}>Credit customers ({Object.values(balances).filter((b) => b > 0).length})</button></div>
      </div></CollapsibleSection>
      <Card className="overflow-hidden">
        {list.length === 0 ? <EmptyState message={rows.length ? 'No customers match.' : 'No customers yet.'} /> : (
          <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Customer</th><th>Phone</th><th>Products on credit</th><th className="num">Credit limit</th><th className="num">Outstanding</th><th>Status</th><th></th></tr></thead>
            <tbody>{list.map((c) => {
              const over = Number(c.credit_limit) > 0 && c.owed > Number(c.credit_limit);
              return (
                <tr key={c.id}>
                  <td><button type="button" className="text-left font-medium text-brand-700 hover:underline" onClick={() => setViewing(c)} aria-label={`View details for ${c.name}`}><span className="inline-flex items-center gap-1.5"><UserRound size={14} />{c.name}</span></button>{c.address && <div className="text-xs text-slate-500">{c.address}</div>}</td><td>{c.phone || '-'}</td>
                  <td className="min-w-[15rem]">
                    {c.products.length ? <div className="space-y-1.5">{c.products.map((item, index) => <div key={`${item.name}-${index}`} className="text-xs">
                      <div className="font-medium text-slate-800">{item.name}</div>
                      <div className="text-slate-500">{formatNumber(item.quantity)}{item.unit ? ` ${item.unit}` : ''}</div>
                    </div>)}</div> : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="num text-slate-600">{Number(c.credit_limit) > 0 ? formatMoney(c.credit_limit) : '-'}</td>
                  <td className={`num ${c.owed > 0 ? 'font-semibold text-amber-700' : 'text-slate-500'}`}>{formatMoney(c.owed)}</td>
                  <td>{c.owed <= 0 ? <Badge color="green">Settled</Badge> : over ? <Badge color="red">Over limit</Badge> : <Badge color="amber">Owing</Badge>}</td>
                  <td className="text-right whitespace-nowrap">
                    {canSell && <Button size="sm" variant="outline" onClick={() => onCreditSale(c.id)} title={`Add products for ${c.name}`}><ShoppingCart size={14} /> Add credit sale</Button>}
                    {canEdit && c.owed > 0 && <Button size="sm" variant="outline" onClick={() => setPaying(c)}><Banknote size={14} /> Receive</Button>}
                    {!offline && <Button size="sm" variant="ghost" onClick={() => setStatement(c)} title="Statement"><FileText size={14} /></Button>}
                    {canEdit && !offline && <Button size="sm" variant="ghost" onClick={() => setModal({ customer: c })} title="Edit"><Edit2 size={14} /></Button>}
                    {!offline && <ArchiveRecordAction table="customers" recordId={c.id} module="customers" recordName={c.name} onArchived={() => void load()} />}
                  </td>
                </tr>
              );
            })}</tbody></table></div>
        )}
      </Card>
      {modal && <CustomerModal customer={modal.customer} onClose={() => setModal(null)} onSaved={() => { setModal(null); void load(); }} />}
      {paying && <PaymentModal kind="customer" offline={offline} party={paying} owed={balances[paying.id] || 0} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); void load(); }} />}
      {statement && <StatementModal kind="customer" party={statement} onClose={() => setStatement(null)} />}
      {viewing && <CustomerDetailModal customer={viewing} owed={balances[viewing.id] || 0} canViewSales={canViewSales} canEdit={canEdit && !offline} canSell={canSell} offline={offline}
        onClose={() => setViewing(null)} onEdit={() => { setModal({ customer: viewing }); setViewing(null); }} onReceive={() => { setPaying(viewing); setViewing(null); }}
        onStatement={() => { setStatement(viewing); setViewing(null); }} onCreditSale={() => onCreditSale(viewing.id)} />}
    </div>
  );
}

type CustomerSale = {
  id: string;
  reference: string;
  created_at: string;
  total: number;
  balance: number;
  status: string;
  sale_items?: Array<{ product_name?: string; quantity_sell?: number; unit?: string }>;
  sale_payments?: Array<{ amount: number; kind?: string }>;
};
type CustomerPayment = { id: string; reference?: string; created_at: string; amount: number; method: string; reference_no?: string | null; notes?: string | null };

function CustomerDetailModal({ customer, owed, canViewSales, canEdit, canSell, offline, onClose, onEdit, onReceive, onStatement, onCreditSale }: {
  customer: Customer; owed: number; canViewSales: boolean; canEdit: boolean; canSell: boolean; offline: boolean;
  onClose: () => void; onEdit: () => void; onReceive: () => void; onStatement: () => void; onCreditSale: () => void;
}) {
  const [sales, setSales] = useState<CustomerSale[] | null>(null);
  const [payments, setPayments] = useState<CustomerPayment[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (!canViewSales || offline) { setSales([]); setPayments([]); return () => { active = false; }; }
    void Promise.all([
      localDb.from('sales').select('id, reference, created_at, total, balance, status, sale_items(product_name, quantity_sell, unit), sale_payments(amount, kind)').eq('customer_id', customer.id).order('created_at', { ascending: false }).limit(10),
      localDb.from('customer_payments').select('id, reference, created_at, amount, method, reference_no, notes').eq('customer_id', customer.id).order('created_at', { ascending: false }).limit(10),
    ]).then(([saleResult, paymentResult]) => {
      if (!active) return;
      if (saleResult.error || paymentResult.error) {
        const error = saleResult.error || paymentResult.error;
        setLoadError(error?.message || 'Could not load customer activity.');
      }
      setSales((saleResult.data || []) as CustomerSale[]);
      setPayments((paymentResult.data || []) as CustomerPayment[]);
    }).catch((error: unknown) => {
      if (!active) return;
      setLoadError(error instanceof Error ? error.message : 'Could not load customer activity.');
      setSales([]);
      setPayments([]);
    });
    return () => { active = false; };
  }, [customer.id, canViewSales, offline]);
  const salesOnly = (sales || []).filter((sale) => sale.status !== 'voided');
  const totalPurchases = salesOnly.reduce((sum, sale) => sum + Number(sale.total || 0), 0);
  const paidAtSale = salesOnly.reduce((sum, sale) => sum + (sale.sale_payments || []).filter((payment) => payment.kind !== 'debt_payment').reduce((total, payment) => total + Number(payment.amount || 0), 0), 0);
  const totalPayments = (payments || []).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const overLimit = Number(customer.credit_limit) > 0 && owed > Number(customer.credit_limit);
  const field = (label: string, value?: string | number | null) => value ? <div key={label}><div className="text-xs text-slate-500">{label}</div><div className="break-words font-medium text-slate-800">{value}</div></div> : null;
  return (
    <Modal open onClose={onClose} title={customer.name} subtitle="Customer directory profile" size="lg" footer={<>
      {canSell && <Button variant="outline" onClick={onCreditSale}><ShoppingCart size={14} /> Add credit sale</Button>}
      {owed > 0 && <Button variant="outline" onClick={onReceive}><Banknote size={14} /> Receive</Button>}
      {canViewSales && !offline && <Button variant="outline" onClick={onStatement}><FileText size={14} /> Full statement</Button>}
      {canEdit && <Button variant="outline" onClick={onEdit}><Edit2 size={14} /> Edit customer</Button>}
      <Button onClick={onClose}>Close</Button>
    </>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {field('Phone', customer.phone || 'Not provided')}
          {field('Email', customer.email || 'Not provided')}
          {field('Address', customer.address || 'Not provided')}
          {field('Contact person', customer.contact_person)}
          {field('TIN', customer.tin)}
          {field('Licence / NDA number', customer.licence_no)}
          {field('Credit days', `${Number(customer.credit_days || 0)} days`)}
          {field('Credit limit', Number(customer.credit_limit) > 0 ? formatUGX(customer.credit_limit) : 'No limit')}
          {field('Customer since', customer.created_at ? formatDate(customer.created_at) : 'Not recorded')}
        </div>
        {(customer.efris_buyer_type || customer.efris_buyer_citizenship || customer.efris_buyer_sector) && <div className="rounded-lg border border-slate-200 p-3">
          <h3 className="mb-2 text-sm font-semibold">URA buyer details</h3>
          <div className="grid gap-3 sm:grid-cols-3">{field('Buyer type code', customer.efris_buyer_type)}{field('Citizenship code', customer.efris_buyer_citizenship)}{field('Sector code', customer.efris_buyer_sector)}</div>
        </div>}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label="Customer account summary">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><div className="text-xs text-slate-500">Opening balance</div><div className="font-semibold">{formatUGX(customer.opening_balance || 0)}</div></div>
          {canViewSales && <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><div className="text-xs text-slate-500">Sales shown</div><div className="font-semibold">{formatUGX(totalPurchases)}</div></div>}
          {canViewSales && <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><div className="text-xs text-slate-500">Payments shown</div><div className="font-semibold text-green-700">{formatUGX(paidAtSale + totalPayments)}</div></div>}
          <div className={`rounded-lg border p-3 ${overLimit ? 'border-red-200 bg-red-50' : owed > 0 ? 'border-amber-200 bg-amber-50' : 'border-green-200 bg-green-50'}`}><div className="text-xs text-slate-600">Current outstanding</div><div className="font-semibold">{formatUGX(owed)} · {overLimit ? 'Over limit' : owed > 0 ? 'Owing' : 'Settled'}</div></div>
        </div>
        {customer.notes && <div className="rounded-lg border border-slate-200 p-3"><h3 className="text-sm font-semibold">Notes</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{customer.notes}</p></div>}
        {offline ? <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Offline: this profile and balance are from the last saved customer list. Transaction history is unavailable until the main computer reconnects.</p> : canViewSales && <>
          {loadError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{loadError}</p>}
          <div>
            <h3 className="mb-2 text-sm font-semibold">Recent sales</h3>
            {sales === null ? <Loading /> : salesOnly.length === 0 ? <p className="text-sm text-slate-500">No sales recorded.</p> : <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Date</th><th>Receipt</th><th>Items</th><th className="num">Total</th><th className="num">Due</th></tr></thead><tbody>
              {salesOnly.map((sale) => <tr key={sale.id}>
                <td className="whitespace-nowrap">{formatDateTime(sale.created_at)}</td><td className="font-medium">{sale.reference}</td>
                <td>{(sale.sale_items || []).map((item) => `${formatNumber(Number(item.quantity_sell || 0))}${item.unit ? ` ${item.unit}` : ''} × ${item.product_name || 'Product'}`).join(', ') || 'Sale'}</td>
                <td className="num">{formatMoney(sale.total)}</td><td className="num">{Number(sale.balance) > 0 ? formatMoney(sale.balance) : '—'}</td>
              </tr>)}
            </tbody></table></div>}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">Recent payments</h3>
            {payments === null ? <Loading /> : payments.length === 0 && paidAtSale <= 0 ? <p className="text-sm text-slate-500">No customer payments recorded.</p> : <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Date</th><th>Reference</th><th>Method / note</th><th className="num">Amount</th></tr></thead><tbody>
              {payments.map((payment) => <tr key={payment.id}><td className="whitespace-nowrap">{formatDateTime(payment.created_at)}</td><td>{payment.reference || payment.reference_no || '—'}</td><td>{payment.method}{payment.notes ? ` · ${payment.notes}` : ''}</td><td className="num">{formatMoney(payment.amount)}</td></tr>)}
              {paidAtSale > 0 && <tr><td colSpan={3}>Paid at point of sale (recent receipts)</td><td className="num">{formatMoney(paidAtSale)}</td></tr>}
            </tbody></table></div>}
          </div>
        </>}
      </div>
    </Modal>
  );
}

function CustomerModal({ customer, onClose, onSaved }: { customer?: Customer; onClose: () => void; onSaved: () => void }) {
  const { profile, adminCan } = useAuth();
  const canConfigureEfris = profile?.role === 'admin' && adminCan('admin_settings');
  const [f, setF] = useState<Partial<Customer>>(customer || { name: '', credit_limit: 0, credit_days: 30, opening_balance: 0 });
  const [showBiz, setShowBiz] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!f.name?.trim()) { toast('Enter the customer name.', 'error'); return; }
    setBusy(true);
    const payload: Record<string, unknown> = { name: f.name.trim(), phone: formatPhone(f.phone) || null, email: f.email?.trim() || null, address: f.address?.trim() || null, credit_limit: Number(f.credit_limit) || 0, credit_days: Number(f.credit_days) || 0, opening_balance: Number(f.opening_balance) || 0, notes: f.notes?.trim() || null, contact_person: f.contact_person?.trim() || null, tin: f.tin?.trim() || null, licence_no: f.licence_no?.trim() || null };
    if (canConfigureEfris) Object.assign(payload, {
      efris_buyer_type: f.efris_buyer_type?.trim() || null,
      efris_buyer_citizenship: f.efris_buyer_citizenship?.trim() || null,
      efris_buyer_sector: f.efris_buyer_sector?.trim() || null,
    });
    const r = customer ? await localDb.from('customers').update(payload).eq('id', customer.id) : await localDb.from('customers').insert(payload);
    setBusy(false);
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast('Customer saved.', 'success'); onSaved();
  };
  return (
    <Modal open onClose={onClose} title={customer ? 'Edit customer' : 'Add customer'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save</Button></>}>
      <div className="space-y-3">
        <Input label="Name" required autoFocus value={f.name || ''} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <div className="grid grid-cols-2 gap-3"><PhoneInput label="Phone" value={f.phone || ''} onChange={(v) => setF({ ...f, phone: v })} hint="Several numbers: separate with /" /><Input label="Email" value={f.email || ''} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <Input label="Address" value={f.address || ''} onChange={(e) => setF({ ...f, address: e.target.value })} />
        <div className="rounded-lg border border-slate-200 p-3">
          <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline" aria-expanded={showBiz} onClick={() => setShowBiz((open) => !open)}>
            {showBiz ? <><Minus size={14} /> Hide optional business and URA details</> : <><Plus size={14} /> Optional business and URA details</>}
          </button>
          {showBiz && <div className="mt-3 space-y-3" data-testid="business-fields">
            <div className="grid grid-cols-3 gap-3">
              <Input label="Contact person" value={f.contact_person || ''} onChange={(e) => setF({ ...f, contact_person: e.target.value })} />
              <Input label="TIN" value={f.tin || ''} onChange={(e) => setF({ ...f, tin: e.target.value })} />
              <Input label="Licence / NDA no." value={f.licence_no || ''} onChange={(e) => setF({ ...f, licence_no: e.target.value })} />
            </div>
            {canConfigureEfris && <div className="grid grid-cols-1 md:grid-cols-3 gap-3 rounded-lg border border-amber-200 bg-amber-50/50 p-3">
              <Input label="URA buyer type code" value={f.efris_buyer_type || ''} onChange={(e) => setF({ ...f, efris_buyer_type: e.target.value })} />
              <Input label="URA buyer citizenship code" value={f.efris_buyer_citizenship || ''} onChange={(e) => setF({ ...f, efris_buyer_citizenship: e.target.value })} />
              <Input label="URA buyer sector code" value={f.efris_buyer_sector || ''} onChange={(e) => setF({ ...f, efris_buyer_sector: e.target.value })} />
            </div>}
          </div>}
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Input label="Credit limit (UGX)" type="number" min="0" value={f.credit_limit ?? 0} onChange={(e) => setF({ ...f, credit_limit: Math.max(0, Number(e.target.value) || 0) })} hint="0 = no limit" />
          <Input label="Credit days" type="number" min="0" value={f.credit_days ?? 30} onChange={(e) => setF({ ...f, credit_days: Math.max(0, Number(e.target.value) || 0) })} />
          <Input label="Opening balance" type="number" min="0" value={f.opening_balance ?? 0} onChange={(e) => setF({ ...f, opening_balance: Number(e.target.value) })} hint="Owed before using this system" />
        </div>
        <Textarea label="Notes" rows={2} value={f.notes || ''} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      </div>
    </Modal>
  );
}
