import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { localDb, formatUGX, formatMoney, formatDate, todayKey } from '@/lib/local-db';
import { Account, JournalEntry } from '@/lib/types';
import { Card, CardHeader, PageHeader, Select, Badge, EmptyState, Tabs, Loading, DateRangeBar, ExportMenu, StatPill, Input, Button, toast, financialYear, financialYearOf, CollapsibleSection } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { ExportColumn } from '@/lib/exports';
import { buildFinancialStatements } from '@/lib/financialStatements';
import { ArchiveRecordAction } from '@/components/ArchiveRecords';
import { activeRecords } from '@/lib/recordArchive';

type Bal = Account & { debit: number; credit: number; balance: number };
const natural = (type: Account['type'], debit: number, credit: number) => (type === 'asset' || type === 'expense' ? debit - credit : credit - debit);

export function Accounting() {
  const { settings, adminCan } = useAuth();
  const showNet = adminCan('admin_net_profit');
  const fyStart = Math.min(12, Math.max(1, Number(settings.financial_year_start_month) || 7));
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [tab, setTab] = useState<'profitloss' | 'cashflow' | 'equity' | 'position'>('profitloss');
  const [bookTab, setBookTab] = useState<'' | 'trial' | 'ledger' | 'journal' | 'opening' | 'finance' | 'manual'>('');
  const [range, setRange] = useState(() => { const d = new Date(); return { from: todayKey(-(d.getDate() - 1)), to: todayKey() }; });
  const [account, setAccount] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    (async () => {
      const [a, j] = await Promise.all([localDb.from('accounts').select('*').order('code'), localDb.from('journal_entries').select('*').order('entry_date', { ascending: true }).order('created_at', { ascending: true })]);
      setAccounts((a.data || []) as Account[]); setEntries((j.data || []) as JournalEntry[]);
    })();
  }, [reload]);

  const period = useMemo(() => entries.filter((e) => e.entry_date >= range.from && e.entry_date <= range.to), [entries, range]);
  const upToEnd = useMemo(() => entries.filter((e) => e.entry_date <= range.to), [entries, range]);
  const balances = useMemo((): Bal[] => (accounts || []).map((acc) => {
    const mine = upToEnd.filter((e) => e.account_id === acc.id);
    const debit = mine.reduce((s, e) => s + Number(e.debit), 0); const credit = mine.reduce((s, e) => s + Number(e.credit), 0);
    return { ...acc, debit, credit, balance: Number(acc.opening_balance || 0) + natural(acc.type, debit, credit) };
  }), [accounts, upToEnd]);
  const statements = useMemo(() => buildFinancialStatements(accounts || [], entries, range.from, range.to), [accounts, entries, range]);
  const bs = balances;
  if (!accounts) return <Loading />;

  const revenue = statements.profitAndLoss.revenue;
  const cogs = statements.profitAndLoss.costOfGoodsSold;
  const net = statements.profitAndLoss.netProfit;
  const balanceCheck = statements.financialPosition.balanceCheck;
  const trial = bs.map((b) => { const raw = b.debit - b.credit + (b.type === 'asset' || b.type === 'expense' ? Number(b.opening_balance || 0) : -Number(b.opening_balance || 0)); return { ...b, dr: raw > 0 ? raw : 0, cr: raw < 0 ? -raw : 0 }; });
  const tDr = trial.reduce((s, t) => s + t.dr, 0); const tCr = trial.reduce((s, t) => s + t.cr, 0);
  const accName = new Map(accounts.map((a) => [a.id, `${a.code} ${a.name}`]));
  const fyNow = financialYearOf(todayKey(), fyStart);
  const firstYear = entries.length ? financialYearOf(entries[0].entry_date, fyStart).startYear : fyNow.startYear;
  const years = Array.from({ length: Math.max(1, fyNow.startYear - Math.min(firstYear, fyNow.startYear) + 1) }, (_, i) => financialYear(fyNow.startYear - i, fyStart));
  const chosenFy = years.find((y) => y.from === range.from && (y.to === range.to || (y.startYear === fyNow.startYear && range.to === todayKey())));
  const periodLabel = `${chosenFy ? `${chosenFy.label}: ` : ''}${formatDate(range.from)} - ${formatDate(range.to)}`;

  const ledgerRows = (() => { if (!account) return []; const acc = accounts.find((a) => a.id === account)!; let run = Number(acc.opening_balance || 0); return entries.filter((e) => e.account_id === account && e.entry_date <= range.to).map((e) => { run += natural(acc.type, Number(e.debit), Number(e.credit)); return { ...e, running: run }; }).filter((e) => e.entry_date >= range.from); })();
  const plRows = statements.profitAndLoss.lines;
  const bsRows = statements.financialPosition.lines;
  const equityRows = statements.equity.lines;
  const cashFlowRows = statements.cashFlow.lines;
  const statementCols: ExportColumn[] = [{ key: 'section', label: 'Section' }, { key: 'name', label: 'Line item' }, { key: 'amount', label: 'Amount (UGX)', type: 'money' }];

  return (
    <div className="w-full min-w-0">
      <PageHeader title="Accounting" subtitle="Four linked financial statements, plus separate accounting records" />
      <CollapsibleSection id="accounting-period-filters" title="Reporting period" subtitle="Select a custom date range or financial year." className="mb-4"><div className="p-3"><DateRangeBar value={range} onChange={setRange} fyStartMonth={fyStart}>
        <Select label="Financial year" value={chosenFy?.label || ''} onChange={(e) => { const y = years.find((x) => x.label === e.target.value); if (y) setRange({ from: y.from, to: y.startYear === fyNow.startYear ? todayKey() : y.to }); }} className="w-44">
          <option value="">Custom period</option>{years.map((y) => <option key={y.label} value={y.label}>{y.label}{y.startYear === fyNow.startYear ? ' (current)' : ''}</option>)}
        </Select>
      </DateRangeBar>
      <p className="text-xs text-slate-500 mt-2">Financial year runs {formatDate(fyNow.from).replace(/^\d+\s*/, '')} - {formatDate(fyNow.to).replace(/^\d+\s*/, '')}. Change it in Admin Controls → Business. The balance sheet shows balances at the end of the chosen period.</p></div></CollapsibleSection>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Linked financial statements</p>
      <Tabs tabs={[{ id: 'profitloss', label: 'Profit and Loss' }, { id: 'cashflow', label: 'Cash Flows' }, { id: 'equity', label: 'Statement of Equity' }, { id: 'position', label: 'Financial Position' }]} value={tab} onChange={(value) => { setTab(value); setBookTab(''); }} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Select label="Other accounting records" value={bookTab} onChange={(event) => setBookTab(event.target.value as typeof bookTab)} className="w-full max-w-sm">
          <option value="">None — show linked statements</option>
          <option value="trial">Trial balance</option>
          <option value="ledger">Account ledger</option>
          <option value="journal">Journal</option>
          <option value="opening">Opening balances</option>
          <option value="finance">Capital &amp; loans</option>
          {adminCan('admin_accounting') && <option value="manual">Manual journal entry</option>}
        </Select>
        {bookTab && <Button variant="ghost" onClick={() => setBookTab('')}>Back to linked statements</Button>}
      </div>

      {!bookTab && (tab === 'profitloss' || tab === 'position') && (
        <>
          {tab === 'profitloss' && <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4"><StatPill label="Revenue (net of VAT)" value={formatUGX(revenue)} /><StatPill label="Cost of goods sold" value={formatUGX(cogs)} /><StatPill label="Gross profit" value={formatUGX(statements.profitAndLoss.grossProfit)} tone="green" />{showNet && <StatPill label="Net profit" value={formatUGX(net)} tone={net >= 0 ? 'green' : 'red'} />}</div>}
          <div className="flex w-full min-w-0 flex-col gap-4">
            {tab === 'profitloss' && (!showNet ? <Card className="w-full min-w-0 p-5 text-sm text-slate-600">Profit &amp; Loss is hidden for your account (restriction "See net profit").</Card> : <Card className="w-full min-w-0"><CardHeader title="Profit & Loss" subtitle={periodLabel} action={<ExportMenu baseName="profit-and-loss" columns={statementCols} rows={plRows} options={{ title: 'Profit & Loss Statement', subtitle: periodLabel }} />} />
              <StatementLinesTable rows={plRows} />
              <p className="px-4 pb-4 text-xs text-slate-500">Profit before tax feeds Cash Flows; profit for the period feeds Statement of Equity and closing equity in Financial Position.</p>
            </Card>)}
            {tab === 'position' && <Card className="w-full min-w-0"><CardHeader title="Statement of Financial Position" subtitle={`As at ${formatDate(range.to)}`} action={<ExportMenu baseName="financial-position" columns={statementCols} rows={bsRows} options={{ title: 'Statement of Financial Position', subtitle: `As at ${formatDate(range.to)}` }} />} />
              <StatementLinesTable rows={bsRows} />
              <p className="px-4 pb-4 text-xs text-slate-500">Equity is carried forward from the Statement of Equity for the same reporting period.</p>
              {Math.abs(balanceCheck) >= 1 && <p className="px-4 pb-4 text-xs text-amber-700">The statement does not balance. Review imported records and opening balances for missing or unposted journal entries.</p>}
            </Card>}
          </div>
        </>
      )}

      {bookTab === 'trial' && (
        <Card><CardHeader title="Trial balance" subtitle={`As at ${formatDate(range.to)}`} action={<ExportMenu baseName="trial-balance" columns={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Account' }, { key: 'dr', label: 'Debit', type: 'money', total: true }, { key: 'cr', label: 'Credit', type: 'money', total: true }]} rows={trial} options={{ title: 'Trial Balance', subtitle: `As at ${formatDate(range.to)}` }} />} />
          <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Code</th><th>Account</th><th>Type</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
            <tbody>{trial.map((a) => <tr key={a.id}><td className="text-slate-500">{a.code}</td><td className="font-medium">{a.name}</td><td className="capitalize text-slate-600">{a.type}</td><td className="num">{a.dr ? formatMoney(a.dr) : ''}</td><td className="num">{a.cr ? formatMoney(a.cr) : ''}</td></tr>)}</tbody>
            <tfoot><tr><td colSpan={3}>Total {Math.abs(tDr - tCr) < 1 ? <Badge color="green">Balanced</Badge> : <Badge color="red">Out by {formatMoney(tDr - tCr)}</Badge>}</td><td className="num">{formatMoney(tDr)}</td><td className="num">{formatMoney(tCr)}</td></tr></tfoot></table></div>
        </Card>
      )}

      {!bookTab && tab === 'cashflow' && (
        <Card><CardHeader title="Cash flow statement · indirect method" subtitle={periodLabel} action={<ExportMenu baseName="cash-flow-statement" columns={statementCols} rows={cashFlowRows} options={{ title: 'Cash Flow Statement · Indirect Method', subtitle: periodLabel }} />} />
          <StatementLinesTable rows={cashFlowRows} />
          <p className="px-4 pb-4 text-xs text-slate-500">Starts with profit before tax, adjusts for identified non-cash expenses and working-capital changes, then reconciles other operating movements to posted cash activity. Investing and financing movements are classified from linked account types. Cash balances use Cash on Hand, Bank and Mobile Money accounts.</p>
        </Card>
      )}

      {!bookTab && tab === 'equity' && (
        !showNet ? <Card className="p-5 text-sm text-slate-600">The Statement of Equity is hidden for your account (restriction "See net profit").</Card> :
          <Card><CardHeader title="Statement of Changes in Equity" subtitle={periodLabel} action={<ExportMenu baseName="statement-of-equity" columns={statementCols} rows={equityRows} options={{ title: 'Statement of Changes in Equity', subtitle: periodLabel }} />} />
            <StatementLinesTable rows={equityRows} />
            <p className="px-4 pb-4 text-xs text-slate-500">Contributions and drawings are identified from equity journal descriptions; unclassified equity entries appear under other movements.</p>
          </Card>
      )}

      {bookTab === 'ledger' && (
        <Card>
          <div className="p-4 flex flex-wrap items-end gap-3"><Select label="Account" value={account} onChange={(e) => setAccount(e.target.value)} className="w-80"><option value="">Choose an account…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}</Select>
            {account && <ExportMenu baseName="ledger" columns={[{ key: 'entry_date', label: 'Date', type: 'date' }, { key: 'reference', label: 'Reference' }, { key: 'description', label: 'Description' }, { key: 'debit', label: 'Debit', type: 'money', total: true }, { key: 'credit', label: 'Credit', type: 'money', total: true }, { key: 'running', label: 'Balance', type: 'money' }]} rows={ledgerRows} options={{ title: `Ledger - ${accName.get(account)}`, subtitle: periodLabel }} />}</div>
          {!account ? <EmptyState message="Choose an account to see its movements." /> : ledgerRows.length === 0 ? <EmptyState message="No movements in this period." /> : (
            <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Date</th><th>Reference</th><th>Description</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
              <tbody>{ledgerRows.map((e) => <tr key={e.id}><td className="whitespace-nowrap">{formatDate(e.entry_date)}</td><td className="font-medium">{e.reference}</td><td className="text-slate-600">{e.description}</td><td className="num">{e.debit ? formatMoney(e.debit) : ''}</td><td className="num">{e.credit ? formatMoney(e.credit) : ''}</td><td className="num font-medium">{formatMoney(e.running)}</td></tr>)}</tbody></table></div>
          )}
        </Card>
      )}

      {bookTab === 'opening' && <OpeningBalances accounts={accounts} onSaved={() => setReload((x) => x + 1)} />}
      {bookTab === 'finance' && <CapitalFinanceModule from={range.from} to={range.to} onChanged={() => setReload((x) => x + 1)} />}
      {bookTab === 'manual' && <ManualJournalModule accounts={accounts} onChanged={() => setReload((x) => x + 1)} />}

      {bookTab === 'journal' && (
        <Card>
          {period.length === 0 ? <EmptyState message="No journal entries in this period." /> : (
            <div className="overflow-x-auto max-h-[70vh]"><table className="pm-table"><thead><tr><th>Date</th><th>Reference</th><th>Account</th><th>Description</th><th>Source</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
              <tbody>{[...period].reverse().slice(0, 1500).map((e) => <tr key={e.id}><td className="whitespace-nowrap">{formatDate(e.entry_date)}</td><td className="font-medium">{e.reference}</td><td>{accName.get(e.account_id)}</td><td className="text-slate-600">{e.description}</td><td><Badge>{e.source}</Badge></td><td className="num">{e.debit ? formatMoney(e.debit) : ''}</td><td className="num">{e.credit ? formatMoney(e.credit) : ''}</td></tr>)}</tbody>
              <tfoot><tr><td colSpan={5}>Period total</td><td className="num">{formatMoney(period.reduce((s, e) => s + Number(e.debit), 0))}</td><td className="num">{formatMoney(period.reduce((s, e) => s + Number(e.credit), 0))}</td></tr></tfoot></table></div>
          )}
        </Card>
      )}
    </div>
  );
}

type FinanceParty = { id: string; kind: 'partner' | 'loan'; name: string; lender_name?: string | null; due_date?: string | null; archived_at?: string | null };
type FinanceMovement = { id: string; party_id: string; type: string; amount: number; payment_method: string; reference: string; description?: string | null; entry_date: string };
const FINANCE_MOVEMENT_LABEL: Record<string, string> = {
  partner_contribution: 'Capital contributed',
  partner_recovery: 'Capital returned',
  loan_received: 'Loan received',
  loan_principal_repayment: 'Principal repaid',
  loan_interest_payment: 'Interest paid',
};

type JournalDraftLine = { account_id: string; debit: string; credit: string };
const emptyJournalLine = (): JournalDraftLine => ({ account_id: '', debit: '', credit: '' });
function ManualJournalModule({ accounts, onChanged }: { accounts: Account[]; onChanged: () => void }) {
  const [date, setDate] = useState(todayKey());
  const [reference, setReference] = useState('');
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<JournalDraftLine[]>([emptyJournalLine(), emptyJournalLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const debitTotal = lines.reduce((total, line) => total + (Number(line.debit) || 0), 0);
  const creditTotal = lines.reduce((total, line) => total + (Number(line.credit) || 0), 0);
  const linesValid = lines.length >= 2 && lines.every((line) => {
    const debit = Number(line.debit) || 0;
    const credit = Number(line.credit) || 0;
    return !!line.account_id && debit >= 0 && credit >= 0 && (debit > 0) !== (credit > 0);
  });
  const balanced = linesValid && Math.abs(debitTotal - creditTotal) < 0.005 && debitTotal > 0;
  const updateLine = (index: number, field: keyof JournalDraftLine, value: string) => {
    setLines((current) => current.map((line, lineIndex) => {
      if (lineIndex !== index) return line;
      if (field === 'debit') return { ...line, debit: value, credit: value ? '' : line.credit };
      if (field === 'credit') return { ...line, credit: value, debit: value ? '' : line.debit };
      return { ...line, account_id: value };
    }));
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    const result = await localDb.rpc('record_manual_journal', {
      p_date: date,
      p_reference: reference.trim(),
      p_description: description.trim(),
      p_lines: lines.map((line) => ({ account_id: line.account_id, debit: Number(line.debit) || 0, credit: Number(line.credit) || 0 })),
    });
    setBusy(false);
    if (result.error) { setError(result.error.message); return; }
    toast(`Journal entry ${result.data?.reference || ''} posted.`, 'success');
    setDate(todayKey());
    setReference('');
    setDescription('');
    setLines([emptyJournalLine(), emptyJournalLine()]);
    onChanged();
  };
  return <Card className="w-full min-w-0">
    <CardHeader title="Manual journal entry" subtitle="Post a balanced adjustment to the ledger and linked statements" />
    <form className="space-y-4 p-4" onSubmit={(event) => void save(event)}>
      <p className="text-sm text-slate-600">Use this for accounting items not recorded by Sales, Purchases, Expenses or Capital &amp; loans—such as depreciation, asset purchases, accruals or opening corrections. A posted journal is permanent; correct mistakes with a reversing entry.</p>
      <div className="grid gap-3 md:grid-cols-3">
        <Input label="Date" required type="date" max={todayKey()} value={date} onChange={(event) => setDate(event.target.value)} />
        <Input label="Reference (optional)" value={reference} onChange={(event) => setReference(event.target.value)} />
        <Input label="Description" required value={description} onChange={(event) => setDescription(event.target.value)} />
      </div>
      <div className="space-y-2">
        {lines.map((line, index) => <div key={index} className="grid items-end gap-3 rounded-lg border border-slate-200 p-3 md:grid-cols-[minmax(12rem,2fr)_1fr_1fr_auto]">
          <Select label={`Account · line ${index + 1}`} required value={line.account_id} onChange={(event) => updateLine(index, 'account_id', event.target.value)}>
            <option value="">Choose account…</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name} ({account.type})</option>)}
          </Select>
          <Input label="Debit (UGX)" type="number" min="0" step="0.01" value={line.debit} onChange={(event) => updateLine(index, 'debit', event.target.value)} />
          <Input label="Credit (UGX)" type="number" min="0" step="0.01" value={line.credit} onChange={(event) => updateLine(index, 'credit', event.target.value)} />
          <Button type="button" variant="ghost" disabled={lines.length <= 2} onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}>Remove</Button>
        </div>)}
        <Button type="button" variant="outline" disabled={lines.length >= 30} onClick={() => setLines((current) => [...current, emptyJournalLine()])}>Add line</Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 px-4 py-3 text-sm">
        <span>Debits <strong>{formatUGX(debitTotal)}</strong> · Credits <strong>{formatUGX(creditTotal)}</strong></span>
        <Badge color={balanced ? 'green' : 'red'}>{balanced ? 'Balanced' : 'Debits and credits must match'}</Badge>
      </div>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex justify-end"><Button loading={busy} type="submit" disabled={busy || !balanced || !description.trim()}>Post journal entry</Button></div>
    </form>
  </Card>;
}

function CapitalFinanceModule({ from, to, onChanged }: { from: string; to: string; onChanged: () => void }) {
  const [parties, setParties] = useState<FinanceParty[]>([]);
  const [movements, setMovements] = useState<FinanceMovement[]>([]);
  const [kind, setKind] = useState<'partner' | 'loan'>('partner');
  const [partyId, setPartyId] = useState('__new__');
  const [partyName, setPartyName] = useState('');
  const [lenderName, setLenderName] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [type, setType] = useState('partner_contribution');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayKey());
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    const [partyResult, movementResult] = await Promise.all([
      localDb.from('financing_parties').select('*').order('name'),
      localDb.from('financing_movements').select('*').order('entry_date', { ascending: false }).order('created_at', { ascending: false }),
    ]);
    if (partyResult.error) { toast(partyResult.error.message, 'error'); return; }
    if (movementResult.error) { toast(movementResult.error.message, 'error'); return; }
    setParties((partyResult.data || []) as FinanceParty[]);
    setMovements((movementResult.data || []) as FinanceMovement[]);
  };
  useEffect(() => { void load(); }, []);

  const types = kind === 'partner'
    ? [{ id: 'partner_contribution', label: 'Record investment' }, { id: 'partner_recovery', label: 'Record capital returned' }]
    : [{ id: 'loan_received', label: 'Record loan received' }, { id: 'loan_principal_repayment', label: 'Repay loan principal' }, { id: 'loan_interest_payment', label: 'Pay loan interest' }];
  const matchingParties = activeRecords(parties).filter((party) => party.kind === kind);
  const partyById = new Map(parties.map((party) => [party.id, party]));
  const addMovement = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    const result = await localDb.rpc('record_financing_movement', {
      p_party_id: partyId === '__new__' ? null : partyId,
      p_party_kind: kind,
      p_party_name: partyName.trim(),
      p_lender_name: lenderName.trim(),
      p_due_date: dueDate,
      p_type: type,
      p_amount: Number(amount),
      p_date: date,
      p_payment_method: paymentMethod,
      p_reference: reference.trim(),
      p_description: description.trim(),
    });
    setBusy(false);
    if (result.error) { setError(result.error.message); return; }
    const savedParty = result.data?.party as FinanceParty | undefined;
    if (savedParty) setPartyId(savedParty.id);
    setAmount('');
    setReference('');
    setDescription('');
    toast('Capital or loan movement recorded and posted to the accounts.', 'success');
    await load();
    onChanged();
  };

  const partySummary = matchingParties.map((party) => {
    const own = movements.filter((movement) => movement.party_id === party.id);
    const before = own.filter((movement) => movement.entry_date < from);
    const during = own.filter((movement) => movement.entry_date >= from && movement.entry_date <= to);
    const value = (list: FinanceMovement[], movementType: string) => list.filter((movement) => movement.type === movementType).reduce((total, movement) => total + Number(movement.amount), 0);
    if (party.kind === 'partner') {
      const opening = value(before, 'partner_contribution') - value(before, 'partner_recovery');
      const contributed = value(during, 'partner_contribution');
      const returned = value(during, 'partner_recovery');
      return { party, opening, added: contributed, recovered: returned, closing: opening + contributed - returned };
    }
    const opening = value(before, 'loan_received') - value(before, 'loan_principal_repayment');
    const received = value(during, 'loan_received');
    const repaid = value(during, 'loan_principal_repayment');
    return { party, opening, added: received, recovered: repaid, interest: value(during, 'loan_interest_payment'), closing: opening + received - repaid };
  });
  const periodMovements = movements.filter((movement) => movement.entry_date >= from && movement.entry_date <= to);
  const sortedMovements = [...periodMovements].sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.reference.localeCompare(a.reference));

  return <div className="space-y-4">
    <Card>
      <CardHeader title="Capital & loans" subtitle={`${formatDate(from)} - ${formatDate(to)} · entries post to the general ledger`} />
      <div className="px-4 pb-4">
        <p className="mb-4 text-sm text-slate-600">Record partner investments and capital returned, or loans received, principal repaid and interest paid. Partner returns cannot exceed that partner’s unrecovered capital. Profit shares are not calculated automatically.</p>
        <form className="grid grid-cols-1 gap-3 md:grid-cols-3" onSubmit={(event) => void addMovement(event)}>
          <Select label="Funding type" value={kind} onChange={(event) => { const next = event.target.value as 'partner' | 'loan'; setKind(next); setPartyId('__new__'); setType(next === 'partner' ? 'partner_contribution' : 'loan_received'); }}>
            <option value="partner">Partner investment</option><option value="loan">Business loan</option>
          </Select>
          <Select label={kind === 'partner' ? 'Partner' : 'Loan'} value={partyId} onChange={(event) => setPartyId(event.target.value)}>
            <option value="__new__">Add a new {kind === 'partner' ? 'partner' : 'loan'}</option>
            {matchingParties.map((party) => <option key={party.id} value={party.id}>{party.name}{party.kind === 'loan' && party.lender_name ? ` · ${party.lender_name}` : ''}</option>)}
          </Select>
          <Select label="Movement" value={type} onChange={(event) => setType(event.target.value)}>
            {types.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </Select>
          {partyId === '__new__' && <>
            <Input label={kind === 'partner' ? 'Partner name' : 'Loan name / reference'} required value={partyName} onChange={(event) => setPartyName(event.target.value)} />
            {kind === 'loan' && <>
              <Input label="Lender" required value={lenderName} onChange={(event) => setLenderName(event.target.value)} />
              <Input label="Loan due date" required type="date" min={date} value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
            </>}
          </>}
          <Input label="Amount (UGX)" required type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} />
          <Input label="Transaction date" required type="date" max={todayKey()} value={date} onChange={(event) => setDate(event.target.value)} />
          <Select label="Paid into / from" value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
            <option value="cash">Cash on hand</option><option value="bank">Bank</option><option value="mobile_money">Mobile Money</option>
          </Select>
          <Input label="Reference (optional)" value={reference} onChange={(event) => setReference(event.target.value)} />
          <Input label="Note (optional)" value={description} onChange={(event) => setDescription(event.target.value)} />
          {error && <p className="text-sm text-red-700 md:col-span-3" role="alert">{error}</p>}
          <div className="flex justify-end md:col-span-3"><Button loading={busy} type="submit">{type === 'partner_contribution' || type === 'loan_received' ? 'Record funds received' : 'Record payment'}</Button></div>
        </form>
      </div>
    </Card>
    <Card>
      <CardHeader title="Partner capital and loan balances" subtitle="Balances are calculated at the selected period end" />
      {partySummary.length === 0 ? <EmptyState message="No partners or loans recorded yet." /> : (
        <div className="overflow-x-auto"><table className="pm-table w-full"><thead><tr><th>Partner / loan</th><th>Opening balance</th><th>Added / received</th><th>Returned / repaid</th><th>Interest paid</th><th>Balance at period end</th><th></th></tr></thead>
          <tbody>{partySummary.map((summary) => <tr key={summary.party.id}><td className="font-medium">{summary.party.name}{summary.party.archived_at && <span className="ml-1 text-xs text-slate-500">(archived)</span>}{summary.party.kind === 'loan' && <span className="block text-xs text-slate-500">{summary.party.lender_name} · due {summary.party.due_date ? formatDate(summary.party.due_date) : 'not set'}</span>}</td><td className="num">{formatMoney(summary.opening)}</td><td className="num">{formatMoney(summary.added)}</td><td className="num">{formatMoney(summary.recovered)}</td><td className="num">{formatMoney(summary.party.kind === 'loan' ? summary.interest || 0 : 0)}</td><td className="num font-semibold">{formatMoney(summary.closing)}</td><td className="text-right">{!summary.party.archived_at && <ArchiveRecordAction table="financing_parties" recordId={summary.party.id} module="finance" recordName={summary.party.name} onArchived={() => void load()} />}</td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
    <Card>
      <CardHeader title="Capital and loan activity" subtitle="Movements in this reporting period" />
      {sortedMovements.length === 0 ? <EmptyState message="No capital or loan movements in this period." /> : (
        <div className="overflow-x-auto"><table className="pm-table w-full"><thead><tr><th>Date</th><th>Partner / loan</th><th>Movement</th><th>Reference</th><th>Note</th><th className="num">Amount</th></tr></thead>
          <tbody>{sortedMovements.map((movement) => <tr key={movement.id}><td className="whitespace-nowrap">{formatDate(movement.entry_date)}</td><td>{partyById.get(movement.party_id)?.name || 'Unknown'}</td><td>{FINANCE_MOVEMENT_LABEL[movement.type] || movement.type}</td><td>{movement.reference}</td><td>{movement.description || '—'}</td><td className="num">{formatMoney(movement.amount)}</td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
  </div>;
}

function StatementLinesTable({ rows }: { rows: { section: string; name: string; amount: number }[] }) {
  const isTotal = (name: string) => /^(total |net cash |net increase|cash at end|closing equity|profit for the period|gross profit|operating profit|profit before tax|cash generated from operations|cash flow reconciliation)/i.test(name)
    || /^Balance check$/i.test(name);
  const sectionSpan = (index: number) => {
    let span = 1;
    while (index + span < rows.length && rows[index + span].section === rows[index].section) span++;
    return span;
  };
  return (
    <div className="w-full min-w-0 overflow-x-auto">
      <table className="pm-table w-full">
        <thead><tr><th>Section</th><th>Line item</th><th className="num">Amount (UGX)</th></tr></thead>
        <tbody>{rows.map((line, index) => (
          <tr key={`${line.section}-${line.name}-${index}`} className={isTotal(line.name) ? 'font-semibold bg-slate-50' : ''}>
            {(index === 0 || rows[index - 1].section !== line.section) && <td rowSpan={sectionSpan(index)} className="align-top text-slate-500">{line.section}</td>}
            <td>{line.name}</td>
            <td className={`num ${line.amount < 0 ? 'text-red-700' : 'text-slate-800'}`}>{formatMoney(line.amount)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

const OPENING_CODES = ['1000', '1010', '1020'];
function OpeningBalances({ accounts, onSaved }: { accounts: Account[]; onSaved: () => void }) {
  const editable = accounts.filter((a) => OPENING_CODES.includes(a.code));
  const equity = accounts.find((a) => a.code === '3000');
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(editable.map((a) => [a.id, String(Number(a.opening_balance || 0))])));
  const [busy, setBusy] = useState(false);
  const total = editable.reduce((s, a) => s + (Number(values[a.id]) || 0), 0);
  const save = async () => {
    setBusy(true);
    for (const a of editable) { const r = await localDb.from('accounts').update({ opening_balance: Number(values[a.id]) || 0 }).eq('id', a.id); if (r.error) { setBusy(false); toast(r.error.message, 'error'); return; } }
    if (equity) { const r = await localDb.from('accounts').update({ opening_balance: total }).eq('id', equity.id); if (r.error) { setBusy(false); toast(r.error.message, 'error'); return; } }
    setBusy(false); toast('Opening balances saved.', 'success'); onSaved();
  };
  return (
    <Card className="max-w-2xl"><CardHeader title="Opening balances" subtitle="Balances at the start" />
      <div className="px-4 pb-4 space-y-3">
        {editable.map((a) => <Input key={a.id} label={`${a.name} (${a.code})`} type="number" value={values[a.id] ?? ''} onChange={(e) => setValues({ ...values, [a.id]: e.target.value })} hint={a.code === '1000' ? 'Cash in the till / safe' : a.code === '1020' ? 'Mobile Money (MTN / Airtel) float' : 'Total in bank accounts'} />)}
        <div className="flex justify-between text-sm border-t border-slate-100 pt-3"><span>Owner equity (set automatically to balance)</span><strong className="tabular">{formatUGX(total)}</strong></div>
        <p className="text-xs text-slate-500">Enter opening stock in Products → Batches, and old debts on each customer and supplier.</p>
        <div className="flex justify-end"><Button loading={busy} onClick={() => void save()}>Save opening balances</Button></div>
      </div>
    </Card>
  );
}
