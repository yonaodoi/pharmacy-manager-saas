 
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { takeAuditTarget } from '@/lib/auditTarget';
import { localDb, formatUGX, formatMoney, formatNumber } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { Supplier } from '@/lib/types';
import { ArchiveRecordAction } from '@/components/ArchiveRecords';
import { activeRecords } from '@/lib/recordArchive';
import { Button, Card, Input, PhoneInput, Textarea, Modal, PageHeader, EmptyState, ExportMenu, SearchInput, Loading, StatPill, Badge, toast, CollapsibleSection } from '@/components/ui';
import { formatPhone, phoneSearchText } from '@/lib/phone';
import { ExportColumn, exportExcel } from '@/lib/exports';
import type { BulkSupplierRow } from '@/lib/bulkImport';
import { BULK_SUPPLIER_COLUMNS } from '@/lib/bulkImportColumns';
import { PaymentModal, StatementModal } from '@/components/PartyShared';
import { Plus, Edit2, Upload, FileSpreadsheet, Banknote, FileText } from 'lucide-react';

export function Suppliers() {
  const { hasPermission, profile, adminCan } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const canPay = isAdmin && adminCan('admin_purchases');
  const canEdit = hasPermission('can_edit_suppliers');
  const canExport = hasPermission('can_export_reports');
  const [rows, setRows] = useState<Supplier[] | null>(null);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [creditStats, setCreditStats] = useState<Record<string, { initialTotal: number; paid: number }>>({});
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState<{ supplier?: Supplier } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [paying, setPaying] = useState<Supplier | null>(null);
  const [statement, setStatement] = useState<Supplier | null>(null);

  const load = useCallback(async () => {
    const [{ data }, bal, purchases, payments] = await Promise.all([
      localDb.from('suppliers').select('*').order('name'),
      localDb.rpc('supplier_balances'),
      isAdmin ? localDb.from('purchases').select('supplier_id, total, status') : Promise.resolve({ data: null, error: null }),
      isAdmin ? localDb.from('supplier_payments').select('supplier_id, amount') : Promise.resolve({ data: null, error: null }),
    ]);
    const suppliers = activeRecords((data || []) as Supplier[]);
    setRows(suppliers); setBalances((bal.data || {}) as Record<string, number>);
    if (isAdmin && !purchases.error && !payments.error) {
      const stats: Record<string, { initialTotal: number; paid: number }> = Object.fromEntries(suppliers.map((supplier) => [supplier.id, { initialTotal: Number(supplier.opening_balance || 0), paid: 0 }]));
      for (const purchase of (purchases.data || []) as any[]) {
        if (purchase.status === 'cancelled') continue;
        const stat = stats[purchase.supplier_id] || (stats[purchase.supplier_id] = { initialTotal: 0, paid: 0 });
        stat.initialTotal += Number(purchase.total || 0);
      }
      for (const payment of (payments.data || []) as any[]) {
        if (payment.supplier_id && stats[payment.supplier_id]) stats[payment.supplier_id].paid += Number(payment.amount || 0);
      }
      setCreditStats(stats);
    } else setCreditStats({});
  }, [isAdmin]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!rows) return;
    const target = takeAuditTarget('suppliers');
    if (!target) return;
    void (async () => {
      let supplierId = target.entity_id || '';
      if ((target.entity === 'supplier_payment' || target.entity === 'supplier_payments') && supplierId) {
        const { data, error } = await localDb.from('supplier_payments').select('supplier_id').eq('id', supplierId).maybeSingle();
        if (error) { toast(error.message, 'error'); return; }
        supplierId = data?.supplier_id || '';
      }
      const supplier = rows.find((s) => s.id === supplierId);
      if (!supplier) { toast('The supplier from this audit entry is no longer available.', 'error'); return; }
      setSearch(supplier.name);
      if (canEdit) setModal({ supplier });
      else if (isAdmin) setStatement(supplier);
    })();
  }, [rows, canEdit, isAdmin]);
  const list = useMemo(() => (rows || []).filter((s) => { const q = search.trim().toLowerCase(); return !q || `${s.name} ${s.contact_person || ''} ${s.phone || ''} ${phoneSearchText(s.phone)}`.toLowerCase().includes(q); }).map((s) => ({ ...s, owed: balances[s.id] || 0, initialTotal: creditStats[s.id]?.initialTotal || 0, paid: creditStats[s.id]?.paid || 0 })), [rows, search, balances, creditStats]);
  const totalOwed = Object.values(balances).reduce((a, b) => a + b, 0);
  const cols: ExportColumn[] = [{ key: 'name', label: 'Supplier' }, { key: 'contact_person', label: 'Contact' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'credit_days', label: 'Credit days', type: 'number' }, ...(isAdmin ? [{ key: 'initialTotal', label: 'Initial total', type: 'money', total: true } as ExportColumn, { key: 'paid', label: 'Paid', type: 'money', total: true } as ExportColumn, { key: 'owed', label: 'Outstanding', type: 'money', total: true } as ExportColumn, { key: 'coverage', label: 'Covered', align: 'right', value: (row) => row.initialTotal > 0 ? Math.min(100, Math.max(0, row.paid / row.initialTotal * 100)) : 0, format: (_value, row) => `${row.initialTotal > 0 ? Math.min(100, Math.max(0, row.paid / row.initialTotal * 100)).toFixed(1) : '0.0'}%` } as ExportColumn] : [])];

  if (rows === null) return <Loading />;
  return (
    <div>
      <PageHeader title="Suppliers" subtitle="Who you buy from, what you owe" action={<>
        {canExport && <ExportMenu baseName="suppliers" columns={cols} rows={list} options={{ title: 'Suppliers', summary: isAdmin ? [{ label: 'Initial total', value: formatUGX(list.reduce((sum, supplier) => sum + supplier.initialTotal, 0)) }, { label: 'Paid', value: formatUGX(list.reduce((sum, supplier) => sum + supplier.paid, 0)) }, { label: 'Outstanding', value: formatUGX(list.reduce((sum, supplier) => sum + supplier.owed, 0)) }, { label: 'Covered', value: `${list.reduce((sum, supplier) => sum + supplier.initialTotal, 0) ? Math.min(100, list.reduce((sum, supplier) => sum + supplier.paid, 0) / list.reduce((sum, supplier) => sum + supplier.initialTotal, 0) * 100).toFixed(1) : '0.0'}%` }] : [] }} />}
        {canEdit && <Button variant="outline" onClick={() => setBulkOpen(true)}><Upload size={15} /> Import</Button>}
        {canEdit && <Button onClick={() => setModal({})}><Plus size={16} /> Add supplier</Button>}
      </>} />
      {isAdmin && <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4"><StatPill label="Suppliers" value={formatNumber(rows.length)} /><StatPill label="You owe" value={formatUGX(totalOwed)} tone={totalOwed ? 'amber' : 'gray'} /></div>}
      <CollapsibleSection id="suppliers-filters" title="Search suppliers" className="mb-4"><div className="p-3"><SearchInput value={search} onChange={setSearch} placeholder="Search supplier, contact or phone" /></div></CollapsibleSection>
      <Card className="overflow-hidden">
        {list.length === 0 ? <EmptyState message={rows.length ? 'No suppliers match.' : 'No suppliers yet. Add one before receiving stock.'} /> : (
          <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Supplier</th><th>Contact</th><th>Phone</th><th className="num">Credit days</th>{isAdmin && <th className="num">You owe</th>}<th></th></tr></thead>
            <tbody>{list.map((s) => (
              <tr key={s.id}>
                <td><div className="font-medium">{s.name}</div>{s.address && <div className="text-xs text-slate-500">{s.address}</div>}</td><td>{s.contact_person || '-'}</td><td>{s.phone || '-'}</td><td className="num">{s.credit_days}</td>
                {isAdmin && <td className={`num ${s.owed > 0 ? 'font-semibold text-amber-700' : 'text-slate-500'}`}>{s.owed > 0 ? formatMoney(s.owed) : <Badge color="green">Settled</Badge>}</td>}
                <td className="text-right whitespace-nowrap">
                  {canPay && s.owed > 0 && <Button size="sm" variant="outline" onClick={() => setPaying(s)}><Banknote size={14} /> Pay</Button>}
                  {isAdmin && <Button size="sm" variant="ghost" onClick={() => setStatement(s)} title="Statement"><FileText size={14} /></Button>}
                  {canEdit && <Button size="sm" variant="ghost" onClick={() => setModal({ supplier: s })} title="Edit"><Edit2 size={14} /></Button>}
                  <ArchiveRecordAction table="suppliers" recordId={s.id} module="suppliers" recordName={s.name} onArchived={() => void load()} />
                </td>
              </tr>
            ))}</tbody></table></div>
        )}
      </Card>
      {modal && <SupplierModal supplier={modal.supplier} showBalance={isAdmin} onClose={() => setModal(null)} onSaved={() => { setModal(null); void load(); }} />}
      {bulkOpen && <BulkImportModal existing={rows} onClose={() => setBulkOpen(false)} onSaved={() => { setBulkOpen(false); void load(); }} />}
      {paying && <PaymentModal kind="supplier" party={paying} owed={balances[paying.id] || 0} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); void load(); }} />}
      {statement && <StatementModal kind="supplier" party={statement} onClose={() => setStatement(null)} />}
    </div>
  );
}

export function SupplierModal({ supplier, initialSupplier, showBalance, compact = false, onClose, onSaved }: { supplier?: Supplier; initialSupplier?: Partial<Supplier>; showBalance: boolean; compact?: boolean; onClose: () => void; onSaved: (supplier?: Supplier) => void }) {
  const [f, setF] = useState<Partial<Supplier>>(supplier || initialSupplier || { name: '', credit_days: 30, opening_balance: 0 });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!f.name?.trim()) { toast('Enter the supplier name.', 'error'); return; }
    if (f.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) { toast('Enter a valid supplier email address.', 'error'); return; }
    setBusy(true);
    const payload: Record<string, unknown> = { name: f.name.trim(), contact_person: f.contact_person?.trim() || null, phone: formatPhone(f.phone) || null, email: f.email?.trim() || null, address: f.address?.trim() || null, credit_days: Number(f.credit_days) || 0, notes: f.notes?.trim() || null };
    if (showBalance) payload.opening_balance = Number(f.opening_balance) || 0;
    const r = supplier ? await localDb.from('suppliers').update(payload).eq('id', supplier.id).select('*') : await localDb.from('suppliers').insert(payload).select('*');
    setBusy(false);
    if (r.error) { toast(r.error.message, 'error'); return; }
    const saved = (Array.isArray(r.data) ? r.data[0] : r.data) as Supplier | undefined;
    toast('Supplier saved.', 'success'); onSaved(saved);
  };
  return (
    <Modal open onClose={onClose} title={supplier ? 'Edit supplier' : 'Add supplier'} size={compact ? 'sm' : undefined} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save</Button></>}>
      <div className="space-y-3">
        <Input label="Name" required autoFocus value={f.name || ''} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Abacus Pharma (A) Ltd" />
        <div className="grid grid-cols-2 gap-3"><Input label="Contact person" value={f.contact_person || ''} onChange={(e) => setF({ ...f, contact_person: e.target.value })} /><PhoneInput label="Phone" value={f.phone || ''} onChange={(v) => setF({ ...f, phone: v })} /></div>
        <div className="grid grid-cols-2 gap-3"><Input label="Email" value={f.email || ''} onChange={(e) => setF({ ...f, email: e.target.value })} /><Input label="Address" value={f.address || ''} onChange={(e) => setF({ ...f, address: e.target.value })} /></div>
        {!compact && <><div className="grid grid-cols-2 gap-3"><Input label="Credit days" type="number" min="0" value={f.credit_days ?? 30} onChange={(e) => setF({ ...f, credit_days: Number(e.target.value) })} />{showBalance && <Input label="Opening balance you owe" type="number" min="0" value={f.opening_balance ?? 0} onChange={(e) => setF({ ...f, opening_balance: Number(e.target.value) })} />}</div>
          <Textarea label="Notes" rows={2} value={f.notes || ''} onChange={(e) => setF({ ...f, notes: e.target.value })} /></>}
      </div>
    </Modal>
  );
}

function BulkImportModal({ existing, onClose, onSaved }: { existing: Supplier[]; onClose: () => void; onSaved: () => void }) {
  const [parsed, setParsed] = useState<BulkSupplierRow[]>([]);
  const [error, setError] = useState('');
  const [correctionIndex, setCorrectionIndex] = useState<number | null>(null);
  const [correctionError, setCorrectionError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const names = useMemo(() => new Set(existing.map((s) => s.name.trim().toLowerCase())), [existing]);
  const fresh = parsed.filter((r) => !names.has(String(r.name || '').trim().toLowerCase()));
  const rowIssue = (row: BulkSupplierRow) => !row.name?.trim() ? 'Supplier name is required.' : '';
  const handle = async (file: File) => { setError(''); setCorrectionError(''); try { const { parseSupplierFile } = await import('@/lib/bulkImport'); const r = await parseSupplierFile(file); if (!r.length) setError('No supplier records found. Use a document with a supplier-name column and text that can be selected.'); setParsed(r); const first = r.findIndex((row) => !!rowIssue(row)); setCorrectionIndex(first >= 0 ? first : null); } catch (e: any) { setError(e?.message || 'Could not read the file.'); } };
  const updateCorrection = (value: string) => { if (correctionIndex === null) return; setParsed((rows) => rows.map((row, index) => index === correctionIndex ? { ...row, name: value } : row)); setCorrectionError(''); };
  const saveCorrection = () => { if (correctionIndex === null) return; if (rowIssue(parsed[correctionIndex])) { setCorrectionError(rowIssue(parsed[correctionIndex])); return; } const next = parsed.findIndex((row, index) => index > correctionIndex && !!rowIssue(row)); setCorrectionIndex(next >= 0 ? next : null); setCorrectionError(''); };
  const skipCorrection = () => { if (correctionIndex === null) return; const remaining = parsed.filter((_, index) => index !== correctionIndex); setParsed(remaining); const next = remaining.findIndex((row) => !!rowIssue(row)); setCorrectionIndex(next >= 0 ? next : null); setCorrectionError(''); };
  const run = async () => {
    setBusy(true);
    const r = await localDb.from('suppliers').insert(fresh.map((s) => ({ name: s.name.trim(), contact_person: s.contact_person || null, phone: s.phone || null, email: s.email || null, address: s.address || null, credit_days: s.credit_days ?? 30, opening_balance: s.opening_balance ?? 0, notes: s.notes || null })));
    setBusy(false);
    if (r.error) { setError(r.error.message); return; }
    toast(`${fresh.length} suppliers imported.`, 'success'); onSaved();
  };
  return (
    <Modal open onClose={onClose} title="Import suppliers" subtitle="CSV, Excel, Word or PDF" size="lg" footer={parsed.length ? <><Button variant="secondary" onClick={() => { setParsed([]); setCorrectionIndex(null); }}>Choose another file</Button><Button variant="secondary" onClick={onClose}>Close</Button><Button loading={busy} disabled={!fresh.length || parsed.some((row) => !!rowIssue(row))} onClick={() => void run()}>Import {fresh.length}</Button></> : <Button variant="secondary" onClick={onClose}>Close</Button>}>
      {error && <div className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2 mb-3">{error}</div>}
      {!parsed.length ? (
        <div><button type="button" onClick={() => fileRef.current?.click()} className="w-full border-2 border-dashed border-slate-300 hover:border-brand-400 rounded-xl p-10 text-center"><Upload size={30} className="mx-auto text-slate-400 mb-2" /><div className="text-sm font-medium">Click to choose a file (.xlsx, .csv, .docx, .pdf)</div></button>
          <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,.docx,.pdf,.txt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void handle(f); }} />
          <button type="button" onClick={() => exportExcel('supplier-import-template', BULK_SUPPLIER_COLUMNS, [{ name: 'Example Pharma Distributors Ltd', contact_person: 'Sales Desk', phone: '+256 700 000 000', email: 'orders@example.ug', address: 'Kampala', credit_days: 30, opening_balance: 0, notes: '' }], 'Suppliers')} className="mt-3 inline-flex items-center gap-1.5 text-sm text-brand-700 hover:underline"><FileSpreadsheet size={15} /> Download the Excel template</button></div>
      ) : (
        <div className="max-h-[50vh] overflow-auto border border-slate-200 rounded-lg"><table className="pm-table"><thead><tr><th>Name</th><th>Contact</th><th>Phone</th><th></th></tr></thead><tbody>{parsed.map((r, i) => { const duplicate = names.has(String(r.name || '').trim().toLowerCase()); return <tr key={i} className={duplicate ? 'opacity-50' : ''}><td className="font-medium">{r.name || 'Needs name'}</td><td>{r.contact_person || '-'}</td><td>{r.phone || '-'}</td><td>{duplicate ? <Badge>Exists</Badge> : <Badge color="green">New</Badge>}</td></tr>; })}</tbody></table></div>
      )}
      {correctionIndex !== null && parsed[correctionIndex] && <Modal open onClose={onClose} title={`Complete supplier row ${correctionIndex + 1}`} subtitle="This record is missing a required supplier name." size="sm" footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button variant="secondary" onClick={skipCorrection}>Skip row</Button><Button onClick={saveCorrection}>Save row</Button></>}>
        <div className="space-y-3"><Input label="Supplier name" required autoFocus value={parsed[correctionIndex].name || ''} onChange={(event) => updateCorrection(event.target.value)} />{correctionError && <p className="text-sm text-red-700" role="alert">{correctionError}</p>}</div>
      </Modal>}
    </Modal>
  );
}
