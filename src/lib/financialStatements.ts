import type { Account, JournalEntry } from './types';

export type StatementLine = { section: string; name: string; amount: number };

export type FinancialStatements = {
  profitAndLoss: {
    lines: StatementLine[];
    revenue: number;
    otherOperatingIncome: number;
    otherNonOperatingIncome: number;
    openingInventory: number;
    purchases: number;
    landedCosts: number;
    closingInventory: number;
    costOfGoodsSold: number;
    grossProfit: number;
    operatingProfit: number;
    profitBeforeTax: number;
    financeCosts: number;
    incomeTax: number;
    netProfit: number;
  };
  cashFlow: { lines: StatementLine[]; openingCash: number; operatingCash: number; investingCash: number; financingCash: number; netChange: number; closingCash: number; balanceCheck: number };
  equity: { lines: StatementLine[]; openingEquity: number; contributions: number; profit: number; drawings: number; otherMovements: number; closingEquity: number };
  financialPosition: { lines: StatementLine[]; assets: number; liabilities: number; equity: number; balanceCheck: number };
};

const CASH_CODES = new Set(['1000', '1010', '1020']);
const WORKING_CAPITAL_CODES = new Set(['1100', '1200', '2000', '2100', '2200']);
const TAX_EXPENSE = /income tax|tax expense|corporation tax/i;
const TAX_ACCOUNT = /income tax|tax payable|vat payable/i;
const FINANCE_COST = /finance cost|interest|bank charge|loan charge/i;
const LANDED_COST = /freight|carriage|insurance|shipping|transport|landed cost/i;
const NON_CASH_EXPENSE = /depreciat|amortis|amortiz|impairment/i;
const WORKING_CAPITAL_NAME = /inventory|stock|receivable|debtor|payable|creditor|prepaid|advance|accrued|tax|vat/i;
const CONTRIBUTION = /contribut|capital|owner.{0,12}(invest|fund|capital)|opening balance/i;
const DRAWING = /draw|dividend|recover|return|owner.{0,12}(withdraw|draw)/i;
const NON_CURRENT_ASSET = /fixed|non.?current|property|plant|equipment|vehicle|furniture|computer|building|intangible|leasehold|investment|accumulated depreciation/i;
const NON_CURRENT_LIABILITY = /long.?term|loan|borrowings|mortgage|lease liabilit/i;
const NON_OPERATING_INCOME = /non.?operating|interest income|investment income|gain on/i;

const naturalMovement = (account: Account, entry: JournalEntry) => (
  account.type === 'asset' || account.type === 'expense'
    ? Number(entry.debit || 0) - Number(entry.credit || 0)
    : Number(entry.credit || 0) - Number(entry.debit || 0)
);

function balanceAt(account: Account, entries: JournalEntry[], date: string, inclusive: boolean) {
  return Number(account.opening_balance || 0) + entries.reduce((total, entry) => {
    const inRange = inclusive ? entry.entry_date <= date : entry.entry_date < date;
    return inRange && entry.account_id === account.id ? total + naturalMovement(account, entry) : total;
  }, 0);
}

function nonCurrentLiability(account: Account, atDate: string) {
  if (!account.due_date) return NON_CURRENT_LIABILITY.test(account.name);
  const cutoff = new Date(`${atDate}T00:00:00Z`);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() + 1);
  return account.due_date > cutoff.toISOString().slice(0, 10);
}

function periodMovement(account: Account, entries: JournalEntry[], from: string, to: string) {
  return entries.reduce((total, entry) => entry.account_id === account.id && entry.entry_date >= from && entry.entry_date <= to
    ? total + naturalMovement(account, entry) : total, 0);
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const round = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;
const accountBalance = (account: Account, entries: JournalEntry[], date: string, inclusive: boolean) =>
  balanceAt(account, entries, date, inclusive);

function cashMovementGroups(accounts: Account[], entries: JournalEntry[], from: string, to: string) {
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const cashIds = new Set(accounts.filter((account) => CASH_CODES.has(account.code)).map((account) => account.id));
  const keyFor = (entry: JournalEntry) => entry.source_id
    ? `${entry.source || ''}|${entry.source_id}`
    : `${entry.reference || entry.description || entry.id}|${entry.source || ''}|${entry.entry_date}`;
  const groups = new Map<string, JournalEntry[]>();
  for (const entry of entries) {
    if (entry.entry_date < from || entry.entry_date > to || !cashIds.has(entry.account_id)) continue;
    const key = keyFor(entry);
    groups.set(key, [...(groups.get(key) || []), entry]);
  }
  const movements = new Map<string, { section: string; name: string; amount: number }>();
  for (const [key, cashEntries] of groups) {
    const amount = cashEntries.reduce((total, entry) => total + Number(entry.debit || 0) - Number(entry.credit || 0), 0);
    if (Math.abs(amount) < 0.005) continue;
    const journalGroup = entries.filter((entry) => keyFor(entry) === key);
    const counterparts = journalGroup.filter((entry) => !cashIds.has(entry.account_id))
      .map((entry) => accountById.get(entry.account_id)).filter((account): account is Account => !!account);
    const source = String(cashEntries[0]?.source || '').toLowerCase();
    const taxPayment = counterparts.some((account) => TAX_ACCOUNT.test(account.name));
    const interestPayment = /interest/.test(source) || counterparts.some((account) => /interest/i.test(account.name));
    const otherFinanceCostPayment = !interestPayment && counterparts.some((account) => FINANCE_COST.test(account.name));
    const section = counterparts.some((account) => account.type === 'asset' && !CASH_CODES.has(account.code)
      && !WORKING_CAPITAL_CODES.has(account.code) && NON_CURRENT_ASSET.test(account.name))
      ? 'Investing'
      : counterparts.some((account) => account.type === 'equity'
        || (account.type === 'liability' && NON_CURRENT_LIABILITY.test(account.name)))
        ? 'Financing' : 'Operating';
    const name = taxPayment ? 'Income tax paid'
      : interestPayment ? 'Interest paid'
        : otherFinanceCostPayment ? 'Other finance costs paid'
        : /sale|customer_payment/.test(source) ? 'Cash received from sales and customers'
          : /purchase|supplier_payment/.test(source) ? 'Cash paid for stock and to suppliers'
            : /expense/.test(source) ? 'Operating expenses paid'
              : `Other ${section.toLowerCase()} cash movements`;
    const movementKey = `${section}|${name}`;
    const existing = movements.get(movementKey);
    movements.set(movementKey, { section, name, amount: (existing?.amount || 0) + amount });
  }
  return { cashIds, movements: [...movements.values()] };
}

export function buildFinancialStatements(accounts: Account[], entries: JournalEntry[], from: string, to: string): FinancialStatements {
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const incomeAccounts = accounts.filter((account) => account.type === 'income');
  const expenseAccounts = accounts.filter((account) => account.type === 'expense');
  const inventoryAccounts = accounts.filter((account) => account.type === 'asset' && (account.code === '1100' || /inventory|stock/i.test(account.name)));
  const inventoryIds = new Set(inventoryAccounts.map((account) => account.id));

  const salesAccounts = incomeAccounts.filter((account) => (
    account.code === '4000' || (/sales|revenue/i.test(account.name) && !NON_OPERATING_INCOME.test(account.name))
  ));
  const otherIncomeAccounts = incomeAccounts.filter((account) => !salesAccounts.includes(account));
  const otherNonOperatingAccounts = otherIncomeAccounts.filter((account) => NON_OPERATING_INCOME.test(account.name));
  const otherOperatingAccounts = otherIncomeAccounts.filter((account) => !NON_OPERATING_INCOME.test(account.name));
  const revenue = round(sum(salesAccounts.map((account) => periodMovement(account, entries, from, to))));
  const otherOperatingIncome = round(sum(otherOperatingAccounts.map((account) => periodMovement(account, entries, from, to))));
  const otherNonOperatingIncome = round(sum(otherNonOperatingAccounts.map((account) => periodMovement(account, entries, from, to))));

  const openingInventory = round(sum(inventoryAccounts.map((account) => accountBalance(account, entries, from, false))));
  const closingInventory = round(sum(inventoryAccounts.map((account) => accountBalance(account, entries, to, true))));
  const purchases = round(entries.filter((entry) => inventoryIds.has(entry.account_id)
    && entry.entry_date >= from && entry.entry_date <= to && /^purchase/i.test(String(entry.source || '')))
    .reduce((total, entry) => total + naturalMovement(accountById.get(entry.account_id)!, entry), 0));
  const landedAccounts = expenseAccounts.filter((account) => LANDED_COST.test(account.name));
  const landedCosts = round(sum(landedAccounts.map((account) => periodMovement(account, entries, from, to))));
  const costOfGoodsSold = round(openingInventory + purchases + landedCosts - closingInventory);
  const stockAdjustmentAccounts = expenseAccounts.filter((account) => account.code === '5100' || /stock losses|inventory adjustment/i.test(account.name));
  const taxAccounts = expenseAccounts.filter((account) => TAX_EXPENSE.test(account.name));
  const financeAccounts = expenseAccounts.filter((account) => FINANCE_COST.test(account.name));
  const incomeTax = round(sum(taxAccounts.map((account) => periodMovement(account, entries, from, to))));
  const financeCosts = round(sum(financeAccounts.map((account) => periodMovement(account, entries, from, to))));
  const excludedExpenseIds = new Set([
    ...landedAccounts.map((account) => account.id),
    ...stockAdjustmentAccounts.map((account) => account.id),
    ...taxAccounts.map((account) => account.id),
    ...financeAccounts.map((account) => account.id),
    ...expenseAccounts.filter((account) => account.code === '5000').map((account) => account.id),
  ]);
  const operatingExpenseAccounts = expenseAccounts.filter((account) => !excludedExpenseIds.has(account.id));
  const operatingExpenses = round(sum(operatingExpenseAccounts.map((account) => periodMovement(account, entries, from, to))));
  const grossProfit = round(revenue - costOfGoodsSold);
  const operatingProfit = round(grossProfit + otherOperatingIncome - operatingExpenses);
  const profitBeforeTax = round(operatingProfit + otherNonOperatingIncome - financeCosts);
  const netProfit = round(profitBeforeTax - incomeTax);
  const profitLines: StatementLine[] = [
    ...salesAccounts.map((account) => ({ section: 'Revenue', name: account.name, amount: round(periodMovement(account, entries, from, to)) })),
    { section: 'Revenue', name: 'Total revenue', amount: revenue },
    ...otherOperatingAccounts.map((account) => ({ section: 'Other income', name: account.name, amount: round(periodMovement(account, entries, from, to)) })),
    { section: 'Other income', name: 'Other operating income', amount: otherOperatingIncome },
    ...otherNonOperatingAccounts.map((account) => ({ section: 'Other income', name: account.name, amount: round(periodMovement(account, entries, from, to)) })),
    { section: 'Other income', name: 'Other non-operating income', amount: otherNonOperatingIncome },
    { section: 'Cost of sales', name: 'Opening inventory', amount: -openingInventory },
    { section: 'Cost of sales', name: 'Purchases', amount: -purchases },
    { section: 'Cost of sales', name: 'Landed costs', amount: -landedCosts },
    { section: 'Cost of sales', name: 'Closing inventory', amount: closingInventory },
    { section: 'Cost of sales', name: 'Cost of goods sold', amount: -costOfGoodsSold },
    { section: 'Result', name: 'Gross profit', amount: grossProfit },
    ...operatingExpenseAccounts.map((account) => ({ section: 'Operating expenses', name: account.name, amount: -round(periodMovement(account, entries, from, to)) })),
    { section: 'Operating expenses', name: 'Total operating expenses', amount: -operatingExpenses },
    { section: 'Result', name: 'Operating profit', amount: operatingProfit },
    ...financeAccounts.map((account) => ({ section: 'Finance costs', name: account.name, amount: -round(periodMovement(account, entries, from, to)) })),
    { section: 'Finance costs', name: 'Total finance costs', amount: -financeCosts },
    { section: 'Result', name: 'Profit before tax', amount: profitBeforeTax },
    ...taxAccounts.map((account) => ({ section: 'Tax', name: account.name, amount: -round(periodMovement(account, entries, from, to)) })),
    { section: 'Tax', name: 'Income tax expense', amount: -incomeTax },
    { section: 'Result', name: 'Profit for the period', amount: netProfit },
  ];

  const equityAccounts = accounts.filter((account) => account.type === 'equity');
  const equityBalances = equityAccounts.map((account) => ({ account, amount: round(balanceAt(account, entries, to, true)) }));
  const accountEquity = round(sum(equityBalances.map((row) => row.amount)));
  const openingEquityAccounts = equityAccounts.reduce((total, account) => total + balanceAt(account, entries, from, false), 0);
  const openingRetained = sum(incomeAccounts.concat(expenseAccounts).map((account) => (
    (account.type === 'income' ? 1 : -1) * balanceAt(account, entries, from, false)
  )));
  const openingEquity = round(openingEquityAccounts + openingRetained);
  const equityEntries = entries.filter((entry) => {
    const account = accountById.get(entry.account_id);
    return account?.type === 'equity' && entry.entry_date >= from && entry.entry_date <= to;
  });
  const equityMovements = equityEntries.map((entry) => {
    const account = accountById.get(entry.account_id)!;
    const details = `${account.name} ${entry.source || ''} ${entry.reference || ''} ${entry.description || ''}`;
    return { amount: naturalMovement(account, entry), details };
  });
  const contributions = round(sum(equityMovements.filter((movement) => movement.amount > 0 && CONTRIBUTION.test(movement.details)).map((movement) => movement.amount)));
  const drawings = round(sum(equityMovements.filter((movement) => movement.amount < 0 && DRAWING.test(movement.details)).map((movement) => movement.amount)));
  const totalEquityMovements = round(sum(equityMovements.map((movement) => movement.amount)));
  const otherMovements = round(totalEquityMovements - contributions - drawings);
  const closingEquity = round(openingEquity + netProfit + totalEquityMovements);
  const retainedProfit = round(closingEquity - accountEquity);
  const equityLines: StatementLine[] = [
    { section: 'Opening balance', name: 'Opening equity', amount: openingEquity },
    { section: 'Movements', name: 'Capital contributions', amount: contributions },
    { section: 'Movements', name: 'Current-period profit', amount: netProfit },
    { section: 'Movements', name: 'Drawings and dividends', amount: drawings },
    { section: 'Movements', name: 'Other movements', amount: otherMovements },
    { section: 'Closing balance', name: 'Closing equity', amount: closingEquity },
  ];

  const assets = accounts.filter((account) => account.type === 'asset')
    .map((account) => ({ account, amount: round(balanceAt(account, entries, to, true)) }));
  const liabilities = accounts.filter((account) => account.type === 'liability')
    .map((account) => ({ account, amount: round(balanceAt(account, entries, to, true)) }));
  const totalAssets = round(sum(assets.map((row) => row.amount)));
  const totalLiabilities = round(sum(liabilities.map((row) => row.amount)));
  const totalEquity = closingEquity;
  const financialPositionCheck = round(totalAssets - totalLiabilities - totalEquity);
  const nonCurrentAssets = assets.filter(({ account }) => NON_CURRENT_ASSET.test(`${account.code} ${account.name}`));
  const currentAssets = assets.filter((row) => !nonCurrentAssets.includes(row));
  const nonCurrentLiabilities = liabilities.filter(({ account }) => nonCurrentLiability(account, to));
  const currentLiabilities = liabilities.filter((row) => !nonCurrentLiabilities.includes(row));
  const positionLines: StatementLine[] = [
    ...nonCurrentAssets.map(({ account, amount }) => ({ section: 'Non-current assets', name: account.name, amount })),
    { section: 'Non-current assets', name: 'Total non-current assets', amount: round(sum(nonCurrentAssets.map((row) => row.amount))) },
    ...currentAssets.map(({ account, amount }) => ({ section: 'Current assets', name: account.name, amount })),
    { section: 'Current assets', name: 'Total current assets', amount: round(sum(currentAssets.map((row) => row.amount))) },
    { section: 'Assets', name: 'Total assets', amount: totalAssets },
    ...equityBalances.map(({ account, amount }) => ({ section: 'Equity', name: account.name, amount })),
    { section: 'Equity', name: 'Retained earnings', amount: retainedProfit },
    { section: 'Equity', name: 'Total equity', amount: totalEquity },
    ...nonCurrentLiabilities.map(({ account, amount }) => ({ section: 'Non-current liabilities', name: account.name, amount })),
    { section: 'Non-current liabilities', name: 'Total non-current liabilities', amount: round(sum(nonCurrentLiabilities.map((row) => row.amount))) },
    ...currentLiabilities.map(({ account, amount }) => ({ section: 'Current liabilities', name: account.name, amount })),
    { section: 'Current liabilities', name: 'Total current liabilities', amount: round(sum(currentLiabilities.map((row) => row.amount))) },
    { section: 'Liabilities', name: 'Total liabilities', amount: totalLiabilities },
    { section: 'Equity and liabilities', name: 'Total equity and liabilities', amount: round(totalEquity + totalLiabilities) },
    { section: 'Balance check', name: 'Check · assets less total equity and liabilities', amount: financialPositionCheck },
  ];

  const cash = cashMovementGroups(accounts, entries, from, to);
  const openingCash = round(accounts.filter((account) => cash.cashIds.has(account.id))
    .reduce((total, account) => total + balanceAt(account, entries, from, false), 0));
  const closingCash = round(accounts.filter((account) => cash.cashIds.has(account.id))
    .reduce((total, account) => total + balanceAt(account, entries, to, true), 0));
  const operatingMovements = cash.movements.filter((movement) => movement.section === 'Operating');
  const investingMovements = cash.movements.filter((movement) => movement.section === 'Investing');
  const financingMovements = cash.movements.filter((movement) => movement.section === 'Financing');
  const operatingCash = round(sum(operatingMovements.map((movement) => movement.amount)));
  const investingCash = round(sum(investingMovements.map((movement) => movement.amount)));
  const financingCash = round(sum(financingMovements.map((movement) => movement.amount)));
  const nonCashAccounts = expenseAccounts.filter((account) => NON_CASH_EXPENSE.test(account.name));
  const nonCashAdjustments = nonCashAccounts.map((account) => ({
    section: 'Operating activities',
    name: `Add back ${account.name}`,
    amount: round(periodMovement(account, entries, from, to)),
  })).filter((line) => Math.abs(line.amount) >= 0.005);
  const nonCashExpenses = round(sum(nonCashAdjustments.map((line) => line.amount)));
  const workingCapital = accounts.filter((account) => (
    (account.type === 'asset' || account.type === 'liability')
    && !CASH_CODES.has(account.code)
    && !(account.type === 'liability' && NON_CURRENT_LIABILITY.test(account.name))
    && !FINANCE_COST.test(account.name)
    && (WORKING_CAPITAL_CODES.has(account.code) || WORKING_CAPITAL_NAME.test(account.name))
  )).map((account) => {
    const change = round(balanceAt(account, entries, to, true) - balanceAt(account, entries, from, false));
    const amount = round(account.type === 'asset' ? -change : change);
    const direction = change >= 0 ? 'Increase in' : 'Decrease in';
    return { section: 'Working capital movements', name: `${direction} ${account.name}`, amount };
  }).filter((line) => Math.abs(line.amount) >= 0.005);
  const workingCapitalAdjustment = round(sum(workingCapital.map((line) => line.amount)));
  const cashGenerated = round(profitBeforeTax + financeCosts + nonCashExpenses + workingCapitalAdjustment);
  const taxPaid = round(sum(operatingMovements.filter((movement) => movement.name === 'Income tax paid').map((movement) => movement.amount)));
  const interestPaid = round(sum(operatingMovements.filter((movement) => movement.name === 'Interest paid').map((movement) => movement.amount)));
  const otherFinanceCostsPaid = round(sum(operatingMovements.filter((movement) => movement.name === 'Other finance costs paid').map((movement) => movement.amount)));
  const otherOperatingAdjustments = round(operatingCash - cashGenerated - taxPaid - interestPaid - otherFinanceCostsPaid);
  const netChange = round(operatingCash + investingCash + financingCash);
  const cashBalanceCheck = round(openingCash + netChange - closingCash);
  const cashLines: StatementLine[] = [
    { section: 'Operating activities', name: 'Profit before tax', amount: profitBeforeTax },
    ...nonCashAdjustments,
    ...(financeCosts ? [{ section: 'Operating activities', name: 'Add back finance costs', amount: financeCosts }] : []),
    ...workingCapital,
    { section: 'Operating activities', name: 'Cash generated from operations', amount: cashGenerated },
    { section: 'Operating activities', name: 'Income tax paid', amount: taxPaid },
    { section: 'Operating activities', name: 'Interest paid', amount: interestPaid },
    { section: 'Operating activities', name: 'Other finance costs paid', amount: otherFinanceCostsPaid },
    { section: 'Operating activities', name: 'Other operating cash adjustments', amount: otherOperatingAdjustments },
    { section: 'Operating activities', name: 'Net cash from operating activities', amount: operatingCash },
    ...investingMovements,
    { section: 'Investing activities', name: 'Net cash from investing activities', amount: investingCash },
    ...financingMovements,
    { section: 'Financing activities', name: 'Net cash from financing activities', amount: financingCash },
    { section: 'Cash and cash equivalents', name: 'Net increase / (decrease) in cash', amount: netChange },
    { section: 'Cash and cash equivalents', name: 'Cash at beginning of period', amount: openingCash },
    { section: 'Cash and cash equivalents', name: 'Cash at end of period', amount: closingCash },
    { section: 'Balance check', name: 'Cash flow reconciliation', amount: cashBalanceCheck },
  ];

  return {
    profitAndLoss: {
      lines: profitLines, revenue, otherOperatingIncome, otherNonOperatingIncome, openingInventory, purchases,
      landedCosts, closingInventory, costOfGoodsSold, grossProfit, operatingProfit, profitBeforeTax, financeCosts,
      incomeTax, netProfit,
    },
    cashFlow: { lines: cashLines, openingCash, operatingCash, investingCash, financingCash, netChange, closingCash, balanceCheck: cashBalanceCheck },
    equity: { lines: equityLines, openingEquity, contributions, profit: netProfit, drawings, otherMovements, closingEquity },
    financialPosition: { lines: positionLines, assets: totalAssets, liabilities: totalLiabilities, equity: totalEquity, balanceCheck: financialPositionCheck },
  };
}
