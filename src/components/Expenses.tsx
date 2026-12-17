/* eslint-disable react-refresh/only-export-components */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { localDb, formatUGX, formatDate, formatMoney, todayKey, PAYMENT_LABELS } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { Expense } from '@/lib/types';
import { ArchiveRecordAction } from '@/components/ArchiveRecords';
import { activeRecords } from '@/lib/recordArchive';
import { Button, Card, Input, Select, Modal, PageHeader, EmptyState, ExportMenu, Loading, DateRangeBar, inRange, StatPill, Badge, toast, promptDialog, CollapsibleSection } from '@/components/ui';
import { ExportColumn } from '@/lib/exports';
import { Plus, Pencil } from 'lucide-react';
import { takeAuditTarget } from '@/lib/auditTarget';

export const EXPENSE_CATEGORIES = ['Rent', 'Electricity (UMEME / Yaka)', 'Water (NWSC)', 'Internet & Airtime', 'Salaries & Wages', 'NSSF Contributions', 'PAYE / URA Taxes', 'Local Service Tax / Trading Licence', 'NDA / PSU Licences & Fees', 'Transport & Delivery', 'Generator Fuel', 'Security', 'Cleaning & Sanitation', 'Repairs & Maintenance', 'Stationery & Printing', 'Bank Charges', 'Mobile Money Charges', 'Staff Welfare & Meals', 'Marketing & Signage', 'Medical Waste Disposal', 'Other'];

export function Expenses() {
  const { hasPermission, profile, adminCan, settings } = useAuth();
  const isAdmin = profile?.role === 'admin' && adminCan('admin_void');
  const canRecord = hasPermission('can_record_expenses');
  const canExport = hasPermission('can_export_reports');
  const canEditExpense = useCanEditExpense();
  const [editing, setEditing] = useState<Expense | null>(null);
  const [rows, setRows] = useState<Expense[] | null>(null);
  const [range, setRange] = useState(() => { const d = new Date(); return { from: todayKey(-(d.getDate() - 1)), to: todayKey() }; });
  const [all, setAll] = useState(false);
  const [cat, setCat] = useState('');
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => { const { data } = await localDb.from('expenses').select('*').order('expense_date', { ascending: false }).order('created_at', { ascending: false }); setRows(activeRecords((data || []) as Expense[])); }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!rows) return;
    const target = takeAuditTarget('expenses');
    if (!target) return;
    const expense = rows.find((e) => e.id === target.entity_id);
    if (!expense) return;
    setAll(true);
    setCat('');
    if (canEditExpense(expense)) setEditing(expense);
  }, [rows, canEditExpense]);
  const filtered = useMemo(() => (rows || []).filter((e) => inRange(e.expense_date, range, all) && (!cat || e.category === cat)), [rows, range, all, cat]);
  const posted = filtered.filter((e) => e.status !== 'voided');
  const total = posted.reduce((s, e) => s + Number(e.amount), 0);
  const byCat = useMemo(() => { const m: Record<string, number> = {}; posted.forEach((e) => { m[e.category] = (m[e.category] || 0) + Number(e.amount); }); return Object.entries(m).sort((a, b) => b[1] - a[1]); }, [posted]);
  const voidIt = async (e: Expense) => {
    const reason = await promptDialog({ title: `Void expense of ${formatUGX(e.amount)}?`, message: `${e.category} on ${formatDate(e.expense_date)}. The accounts are reversed; the entry stays visible as VOIDED.`, input: { label: 'Reason', required: true }, confirmLabel: 'Void', danger: true });
    if (!reason) return;
    const r = await localDb.rpc('void_expense', { p_expense_id: e.id, p_reason: reason });
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast('Expense voided.', 'success'); void load();
  };
  const cols: ExportColumn[] = [{ key: 'expense_date', label: 'Date', type: 'date' }, { key: 'category', label: 'Category' }, { key: 'description', label: 'Description' }, { key: 'payment_method', label: 'Paid by', value: (r) => PAYMENT_LABELS[r.payment_method] || r.payment_method }, { key: 'reference', label: 'Receipt / ref' }, { key: 'amount', label: 'Amount', type: 'money', total: true }];
  if (rows === null) return <Loading />;
  return (
    <div>
      <PageHeader title="Expenses" subtitle="Rent, bills, salaries" action={<>
        {canExport && <ExportMenu baseName="expenses" columns={cols} rows={posted} options={{ title: 'Expenses', subtitle: all ? 'All dates' : `${formatDate(range.from)} - ${formatDate(range.to)}`, summary: [{ label: 'Total', value: formatUGX(total) }, { label: 'Entries', value: String(posted.length) }], sections: [{ title: 'By category', columns: [{ key: '0', label: 'Category' }, { key: '1', label: 'Total', type: 'money', total: true }], rows: byCat }] }} />}
        {canRecord && <Button onClick={() => setOpen(true)}><Plus size={16} /> Record expense</Button>}
      </>} />
      <CollapsibleSection id="expenses-filters" title="Date & category filters" className="mb-4"><div className="p-3"><DateRangeBar value={range} onChange={setRange} allowAll all={all} onAll={setAll}><Select label="Category" value={cat} onChange={(e) => setCat(e.target.value)} className="w-60"><option value="">All categories</option>{[...new Set([...EXPENSE_CATEGORIES, ...(settings.expense_categories || []), ...(rows || []).map((r) => r.category)])].map((c) => <option key={c}>{c}</option>)}</Select></DateRangeBar></div></CollapsibleSection>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-4 items-start">
        <Card className="overflow-hidden">
          {filtered.length === 0 ? <EmptyState message="No expenses in this period." /> : (
            <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Paid by</th><th className="num">Amount</th><th></th></tr></thead>
              <tbody>{filtered.map((e) => (
                <tr key={e.id} className={e.status === 'voided' ? 'opacity-50' : ''}>
                  <td className="whitespace-nowrap">{formatDate(e.expense_date)}</td><td className="font-medium">{e.category}</td><td className="text-slate-600">{e.description || '-'}{e.reference && <div className="text-xs text-slate-500">Ref {e.reference}</div>}{e.status === 'voided' && <div className="text-xs text-red-600">Voided: {e.void_reason}</div>}</td>
                  <td>{PAYMENT_LABELS[e.payment_method] || e.payment_method}</td><td className={`num font-medium ${e.status === 'voided' ? 'line-through' : ''}`}>{formatMoney(e.amount)}</td>
                  <td className="text-right whitespace-nowrap">{e.status === 'voided' ? <Badge color="red">Voided</Badge> : <>{canEditExpense(e) && <Button size="sm" variant="ghost" onClick={() => setEditing(e)}><Pencil size={13} /> Edit</Button>}{isAdmin && <Button size="sm" variant="ghost" className="!text-red-600" onClick={() => void voidIt(e)}>Void</Button>}<ArchiveRecordAction table="expenses" recordId={e.id} module="expenses" recordName={`${e.category} expense`} onArchived={() => void load()} /></>}</td>
                </tr>
              ))}</tbody>
              <tfoot><tr><td colSpan={4}>Total (excluding voided)</td><td className="num">{formatMoney(total)}</td><td /></tr></tfoot></table></div>
          )}
        </Card>
        <div className="space-y-3">
          <StatPill label="Total for period" value={formatUGX(total)} tone="amber" hint={`${posted.length} entries`} />
          <CollapsibleSection id="expenses-category-summary" title="By category" className="p-0"><div className="p-4">{byCat.length === 0 ? <p className="text-sm text-slate-500">-</p> : <ul className="space-y-2">{byCat.map(([c, v]) => <li key={c}><div className="flex justify-between text-sm"><span className="text-slate-700">{c}</span><span className="tabular font-medium">{formatMoney(v)}</span></div><div className="h-1.5 bg-slate-100 rounded-full mt-1"><div className="h-1.5 bg-amber-400 rounded-full" style={{ width: `${(v / (byCat[0][1] || 1)) * 100}%` }} /></div></li>)}</ul>}</div></CollapsibleSection>
        </div>
      </div>
      {open && <ExpenseModal onClose={() => setOpen(false)} onSaved={() => { setOpen(false); void load(); }} />}
      {editing && <ExpenseModal expense={editing} categories={[...new Set((rows || []).map((r) => r.category))]} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </div>
  );
}

/** Who may correct a posted expense: administrators allowed to void, or staff who can
 *  record expenses and edit records (their own entries, or any if they can view expenses). */
export function useCanEditExpense() {
  const { profile, adminCan, hasPermission } = useAuth();
  return (e: Pick<Expense, 'recorded_by' | 'status'>) => {
    if (e.status === 'voided' || !profile) return false;
    if (profile.role === 'admin') return adminCan('admin_void');
    return hasPermission('can_record_expenses') && hasPermission('can_edit_records') && (e.recorded_by === profile.id || hasPermission('can_view_expenses'));
  };
}

export function ExpenseModal({ onClose, onSaved, expense, categories = [] }: { onClose: () => void; onSaved: () => void; expense?: Expense; categories?: string[] }) {
  const [f, setF] = useState(expense ? { category: expense.category, description: expense.description || '', amount: String(expense.amount), payment_method: expense.payment_method, expense_date: expense.expense_date, reference: expense.reference || '' } : { category: 'Rent', description: '', amount: '', payment_method: 'cash', expense_date: todayKey(), reference: '' });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!(Number(f.amount) > 0)) { toast('Enter an amount greater than zero.', 'error'); return; }
    setBusy(true);
    const args = { p_category: f.category, p_description: f.description, p_amount: Number(f.amount), p_payment_method: f.payment_method, p_reference: f.reference, p_expense_date: f.expense_date };
    const { error } = expense ? await localDb.rpc('update_expense', { ...args, p_expense_id: expense.id }) : await localDb.rpc('record_expense', args);
    setBusy(false);
    if (error) { toast(error.message, 'error'); return; }
    toast(expense ? 'Expense updated. The accounts were corrected.' : 'Expense recorded.', 'success'); onSaved();
  };
  const { refreshSettings } = useAuth();
  const [added, setAdded] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [newCat, setNewCat] = useState('');
  const addCategory = async () => {
    const name = newCat.trim();
    if (name.length < 2) { toast('Type the new category name.', 'error'); return; }
    const { data, error } = await localDb.rpc('add_expense_category', { p_name: name });
    if (error) { toast(error.message, 'error'); return; }
    setAdded((a) => [...a, data.name]); setF((x) => ({ ...x, category: data.name })); setNewCat(''); setAdding(false);
    void refreshSettings(); toast(`Category "${data.name}" added.`, 'success');
  };
  // Date locks (Admin Controls → Business): earliest date this person may use.
  const { settings, profile, adminCan, hasPermission } = useAuth();
  const cats = [...new Set([...EXPENSE_CATEGORIES, ...(settings.expense_categories || []), ...categories, ...added, f.category])];
  const mayBackdate = profile?.role === 'admin' ? adminCan('admin_backdate') : hasPermission('can_backdate');
  const lockDay = settings.lock_before ? new Date(`${settings.lock_before}T12:00:00`) : null; if (lockDay) lockDay.setDate(lockDay.getDate() + 1);
  const minByDays = settings.block_past_dates !== false && !mayBackdate ? todayKey(-Math.max(0, Number(settings.allow_backdate_days) || 0)) : '';
  const minByLock = lockDay ? `${lockDay.getFullYear()}-${String(lockDay.getMonth() + 1).padStart(2, '0')}-${String(lockDay.getDate()).padStart(2, '0')}` : '';
  const minDate = [minByDays, minByLock].filter(Boolean).sort().pop() || undefined;
  return (
    <Modal open onClose={onClose} title={expense ? 'Edit expense' : 'Record expense'} subtitle={expense ? 'Accounts are corrected and the change is logged.' : undefined} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>{expense ? 'Save changes' : 'Save expense'}</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <div className="flex items-end gap-2">
            <Select label="Category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} className="flex-1">{cats.map((c) => <option key={c}>{c}</option>)}</Select>
{hasPermission('can_add_expense_categories') && <Button variant="outline" onClick={() => setAdding((v) => !v)} aria-label="Add a new expense category" title="Add a new expense category" data-testid="add-expense-category"><Plus size={16} /></Button>}
          </div>
          {adding && <div className="mt-2 flex items-end gap-2 rounded-lg bg-slate-50 border border-slate-200 p-2">
            <Input label="New category" value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addCategory(); } }} placeholder="e.g. Pest control" className="flex-1" autoFocus />
            <Button onClick={() => void addCategory()}>Add</Button>
          </div>}
        </div>
        <Input label="Amount (UGX)" type="number" min="1" required autoFocus value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.trim().startsWith('-') ? '' : e.target.value })} inputClassName="text-right font-semibold" />
        <Input label="Date" type="date" min={minDate} max={settings.block_future_dates === false ? undefined : todayKey()} value={f.expense_date} onChange={(e) => setF({ ...f, expense_date: e.target.value })} hint={minDate && minDate === todayKey() ? 'Earlier dates are locked for your account' : minDate ? `Dates before ${minDate} are locked` : undefined} />
        <Select label="Paid by" value={f.payment_method} onChange={(e) => setF({ ...f, payment_method: e.target.value })}>{['cash', 'mobile_money', 'bank', 'card'].map((m) => <option key={m} value={m}>{PAYMENT_LABELS[m]}</option>)}</Select>
        <Input label="Receipt / reference no." value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
        <Input label="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className="col-span-2" placeholder="e.g. October shop rent" />
      </div>
    </Modal>
  );
}
