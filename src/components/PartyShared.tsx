 
import { useEffect, useState } from 'react';
import { localDb, formatUGX, formatMoney, formatDate, PAYMENT_LABELS } from '@/lib/local-db';
import { Button, Input, Select, Modal, Loading, ExportMenu, toast } from '@/components/ui';
import { ExportColumn } from '@/lib/exports';
import { isUnreachableError, noteUnreachable, queueOfflinePayment, getSnapshot } from '@/lib/offline';
import { useAuth } from '@/lib/auth';
import { summarizeStatement } from '@/lib/statementSummary';

export function PaymentModal({ kind, party, owed, onClose, onSaved, offline = false }: { kind: 'customer' | 'supplier'; party: { id: string; name: string }; owed: number; onClose: () => void; onSaved: () => void; offline?: boolean }) {
  const { profile } = useAuth();
  const [amount, setAmount] = useState(String(Math.round(owed)));
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = Number(amount);
    if (!(n > 0)) { toast('Enter the amount.', 'error'); return; }
    // Main computer off: a customer payment is saved on this device and sent when it is back.
    const saveOffline = () => {
      let q: ReturnType<typeof queueOfflinePayment>;
      try {
        q = queueOfflinePayment({ p_customer_id: party.id, p_amount: n, p_method: method, p_reference: reference, p_notes: notes }, { customerName: party.name, userId: profile?.id || '' });
      } catch (error) {
        toast(error instanceof Error ? error.message : 'This device could not save the offline payment. It was not recorded.', 'error');
        return;
      }
      toast(`Payment of ${formatUGX(n)} saved offline (${q.offline_ref}). It sends by itself.`, 'info');
      onSaved();
    };
    if (kind === 'customer' && offline) { saveOffline(); return; }
    setBusy(true);
    const r = kind === 'customer'
      ? await localDb.rpc('receive_customer_payment', { p_customer_id: party.id, p_amount: n, p_method: method, p_reference: reference, p_notes: notes })
      : await localDb.rpc('pay_supplier', { p_supplier_id: party.id, p_amount: n, p_method: method, p_reference: reference, p_notes: notes });
    setBusy(false);
    if (r.error && kind === 'customer' && isUnreachableError(r.error.message) && getSnapshot()) { noteUnreachable(); saveOffline(); return; }
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast(`${kind === 'customer' ? 'Payment received' : 'Payment recorded'}: ${formatUGX(n)} (${r.data.reference}). Remaining balance ${formatUGX(r.data.remaining)}.`, 'success');
    onSaved();
  };
  return (
    <Modal open onClose={onClose} title={kind === 'customer' ? `Receive payment from ${party.name}` : `Pay ${party.name}`} subtitle={offline ? `Owes about ${formatUGX(owed)} (as last seen). The main computer is off: the payment is saved here and sent when it is back.` : `${kind === 'customer' ? 'Owes' : 'You owe'} ${formatUGX(owed)}. Payments clear the oldest balance first.`} size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Record payment</Button></>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Input label="Amount (UGX)" type="number" min="1" max={offline ? undefined : owed} value={amount} onChange={(e) => setAmount(e.target.value.trim().startsWith('-') ? '' : e.target.value)} autoFocus inputClassName="text-lg font-semibold text-right" />
        <Select label="Method" value={method} onChange={(e) => setMethod(e.target.value)}>{['cash', 'mobile_money', 'bank', 'card'].map((m) => <option key={m} value={m}>{PAYMENT_LABELS[m]}</option>)}</Select>
        <Input label="Reference (Mobile Money ID, cheque, etc.)" value={reference} onChange={(e) => setReference(e.target.value)} />
        <Input label="Note" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

type Entry = { date: string; ref: string; description: string; debit: number; credit: number; balance?: number };
export function StatementModal({ kind, party, onClose }: { kind: 'customer' | 'supplier'; party: any; onClose: () => void }) {
  const { hasPermission } = useAuth();
  const canViewCosts = kind === 'supplier' && (hasPermission('can_view_costs') || hasPermission('can_edit_purchases'));
  const [entries, setEntries] = useState<Entry[] | null>(null);
  useEffect(() => {
    (async () => {
      const list: Entry[] = [];
      const opening = Number(party.opening_balance || 0);
      if (opening) list.push({ date: party.created_at, ref: 'OPENING', description: 'Opening balance', debit: opening, credit: 0 });
      if (kind === 'customer') {
        const [s, p] = await Promise.all([
          localDb.from('sales').select(`id, reference, created_at, total, paid, status, sale_payments(amount, kind), sale_items(product_name, quantity_sell, quantity_base, unit, line_total${canViewCosts ? ', cost_price' : ''})`).eq('customer_id', party.id),
          localDb.from('customer_payments').select('*').eq('customer_id', party.id),
        ]);
        for (const x of (s.data || []) as any[]) {
          if (x.status === 'voided') continue;
          const paidAtSale = (x.sale_payments || []).filter((y: any) => y.kind !== 'debt_payment').reduce((t: number, y: any) => t + Number(y.amount), 0);
          const products = (x.sale_items || []).map((item: any) => {
            const cost = canViewCosts && item.cost_price != null ? Number(item.cost_price || 0) * Number(item.quantity_base || 0) : null;
            return `${Number(item.quantity_sell || 0)} × ${item.product_name || 'Product'}${item.unit ? ` (${item.unit})` : ''}${cost === null ? '' : ` · Cost ${formatMoney(cost)}`}`;
          }).join(', ');
          list.push({ date: x.created_at, ref: x.reference, description: products ? `Sale · ${products}` : 'Sale', debit: Number(x.total), credit: 0 });
          if (paidAtSale > 0) list.push({ date: x.created_at, ref: x.reference, description: 'Paid at sale', debit: 0, credit: paidAtSale });
        }
        for (const x of (p.data || []) as any[]) list.push({ date: x.created_at, ref: x.reference, description: `Payment - ${PAYMENT_LABELS[x.method] || x.method}${x.reference_no ? ` (${x.reference_no})` : ''}`, debit: 0, credit: Number(x.amount) });
      } else {
        const [pu, sp] = await Promise.all([
          localDb.from('purchases').select(`id, reference, invoice_no, created_at, total, status, purchase_items(quantity_purchase, unit, product:products(name)${canViewCosts ? ', unit_cost, line_total' : ''})`).eq('supplier_id', party.id),
          localDb.from('supplier_payments').select('*').eq('supplier_id', party.id),
        ]);
        for (const x of (pu.data || []) as any[]) if (x.status !== 'cancelled') {
          const products = (x.purchase_items || []).map((item: any) => `${Number(item.quantity_purchase || 0)} × ${item.product?.name || 'Product'}${item.unit ? ` (${item.unit})` : ''}${canViewCosts && item.line_total != null ? ` · Cost ${formatMoney(Number(item.line_total))}` : ''}`).join(', ');
          list.push({ date: x.created_at, ref: x.reference, description: `Purchase${x.invoice_no ? ` - invoice ${x.invoice_no}` : ''}${products ? ` · ${products}` : ''}`, debit: Number(x.total), credit: 0 });
        }
        for (const x of (sp.data || []) as any[]) list.push({ date: x.created_at, ref: x.reference, description: `${x.kind === 'on_purchase' ? 'Paid on delivery' : 'Payment'} - ${PAYMENT_LABELS[x.method] || x.method}${x.reference_no ? ` (${x.reference_no})` : ''}`, debit: 0, credit: Number(x.amount) });
      }
      list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      let bal = 0; for (const e of list) { bal += e.debit - e.credit; e.balance = bal; }
      setEntries(list);
    })();
  }, [kind, party, canViewCosts]);
  const cols: ExportColumn[] = [{ key: 'date', label: 'Date', type: 'date' }, { key: 'ref', label: 'Reference' }, { key: 'description', label: 'Details' }, { key: 'debit', label: kind === 'customer' ? 'Charged' : 'Invoiced', type: 'money', total: true }, { key: 'credit', label: 'Paid', type: 'money', total: true }, { key: 'balance', label: 'Balance', type: 'money' }];
  const summary = summarizeStatement(entries || []);
  const closing = summary.closingBalance;
  const summaryRows = [
    { label: 'Initial total', value: formatUGX(summary.initialTotal) },
    { label: 'Paid', value: formatUGX(summary.paid) },
    { label: 'Outstanding', value: formatUGX(summary.outstanding) },
    { label: 'Covered', value: `${summary.coveragePercent.toFixed(1)}%` },
    ...(summary.advance > 0 ? [{ label: 'Advance', value: formatUGX(summary.advance) }] : []),
  ];
  return (
    <Modal open onClose={onClose} title={`Statement - ${party.name}`} subtitle={`${kind === 'customer' ? 'Balance owed to you' : 'Balance you owe'}: ${formatUGX(closing)}`} size="lg" footer={<>{entries !== null && <ExportMenu baseName={`statement-${party.name.replace(/\W+/g, '-').toLowerCase()}`} columns={cols} rows={entries} options={{ title: `Statement of Account - ${party.name}`, subtitle: [party.phone, party.address].filter(Boolean).join(' · '), summary: summaryRows }} />}<Button onClick={onClose}>Close</Button></>}>
      {entries !== null && <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4" aria-label="Statement summary">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><div className="text-xs text-slate-500">Initial total</div><div className="font-semibold tabular">{formatMoney(summary.initialTotal)}</div></div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><div className="text-xs text-slate-500">Paid</div><div className="font-semibold text-green-700 tabular">{formatMoney(summary.paid)}</div></div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><div className="text-xs text-slate-500">Outstanding</div><div className="font-semibold text-amber-700 tabular">{formatMoney(summary.outstanding)}</div></div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><div className="text-xs text-slate-500">Covered</div><div className="font-semibold tabular">{summary.coveragePercent.toFixed(1)}%</div></div>
        {summary.advance > 0 && <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><div className="text-xs text-slate-500">Advance</div><div className="font-semibold tabular">{formatMoney(summary.advance)}</div></div>}
      </div>}
      {entries === null ? <Loading /> : entries.length === 0 ? <p className="text-sm text-slate-500 py-6 text-center">No transactions yet.</p> : (
        <div className="overflow-x-auto max-h-[60vh]"><table className="pm-table"><thead><tr><th>Date</th><th>Reference</th><th>Details</th><th className="num">{kind === 'customer' ? 'Charged' : 'Invoiced'}</th><th className="num">Paid</th><th className="num">Balance</th></tr></thead>
          <tbody>{entries.map((e, i) => <tr key={i}><td className="whitespace-nowrap">{formatDate(e.date)}</td><td className="font-medium">{e.ref}</td><td>{e.description}</td><td className="num">{e.debit ? formatMoney(e.debit) : ''}</td><td className="num">{e.credit ? formatMoney(e.credit) : ''}</td><td className="num font-medium">{formatMoney(e.balance || 0)}</td></tr>)}</tbody></table></div>
      )}
    </Modal>
  );
}
