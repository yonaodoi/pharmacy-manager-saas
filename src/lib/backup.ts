/*
 * Backups people can open and reuse.
 *
 * The main backup is an Excel workbook (.xlsx): one sheet per kind of record (Products,
 * Batches, Sales, Customers …) with a heading row, so it opens in Excel, Google Sheets or
 * LibreOffice and the data can be reused elsewhere. The same file restores everything in
 * Admin Controls → Backups → Restore. A hidden "_pm" sheet records which sheet holds which
 * record type, so restoring does not depend on the friendly sheet names.
 *
 * Restore also accepts the older .json backups and the automatic daily backup files.
 */
import * as XLSX from 'xlsx';
import { fetchBackup, postBackup, todayKey } from '@/lib/local-db';
import { vendorLine } from '@/lib/vendor';
import { getAppName } from '@/lib/appName';

const SHEETS: Record<string, string> = {
  settings: 'Pharmacy settings', categories: 'Categories', products: 'Products', batches: 'Batches (stock)', stock_ledger: 'Stock movements',
  suppliers: 'Suppliers', customers: 'Customers', sales: 'Sales', sale_items: 'Sale items', sale_payments: 'Sale payments',
  purchases: 'Purchases', purchase_items: 'Purchase items', expenses: 'Expenses', customer_payments: 'Customer payments', supplier_payments: 'Supplier payments',
  accounts: 'Accounts', journal_entries: 'Journal', financing_parties: 'Capital & loans', financing_movements: 'Capital & loan activity', stocktakes: 'Stocktakes', stocktake_items: 'Stocktake counts', day_closures: 'Day closings',
  audit_log: 'Audit log', profiles: 'Staff (reference)',
};
const FORMAT = 'Pharmacy Manager Excel Backup';
const SKIP = new Set(['local_users']); // password data never goes into a spreadsheet

const download = (data: ArrayBuffer, name: string) => {
  const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
};

export async function downloadExcelBackup(pharmacyName: string): Promise<{ records: number; file: string }> {
  const backup = await fetchBackup();
  const byTable = new Map<string, Record<string, unknown>[]>();
  for (const r of backup.records) { if (SKIP.has(r.table)) continue; if (!byTable.has(r.table)) byTable.set(r.table, []); byTable.get(r.table)!.push(r.data); }
  const order = [...Object.keys(SHEETS), ...[...byTable.keys()].filter((t) => !SHEETS[t])];
  const wb = XLSX.utils.book_new();
  const index: { sheet: string; table: string; json_columns: string; rows: number }[] = [];
  const counts: [string, number][] = [];
  const sheets: [string, XLSX.WorkSheet][] = [];
  for (const table of order) {
    const list = byTable.get(table);
    if (!list?.length) continue;
    const cols = ['id', ...[...new Set(list.flatMap((r) => Object.keys(r)))].filter((c) => c !== 'id')];
    const jsonCols = new Set<string>();
    const rows = list.map((r) => Object.fromEntries(cols.map((c) => {
      const v = r[c];
      if (v !== null && typeof v === 'object') { jsonCols.add(c); return [c, JSON.stringify(v)]; }
      return [c, v ?? null];
    })));
    const ws = XLSX.utils.json_to_sheet(rows, { header: cols });
    ws['!cols'] = cols.map((c) => ({ wch: Math.min(40, Math.max(10, c.length + 2, ...rows.slice(0, 50).map((r) => String(r[c] ?? '').length))) }));
    ws['!freeze'] = { xSplit: 0, ySplit: 1 } as never;
    const name = (SHEETS[table] || table).slice(0, 31);
    sheets.push([name, ws]);
    index.push({ sheet: name, table, json_columns: [...jsonCols].join(','), rows: list.length });
    counts.push([name, list.length]);
  }
  const total = counts.reduce((s, [, n]) => s + n, 0);
  const readme = XLSX.utils.aoa_to_sheet([
    [`${getAppName()} backup`], [],
    ['Pharmacy', pharmacyName], ['Saved on', new Date().toLocaleString('en-GB')], ['Records', total], [],
    ['How to use this file'],
    ['• Open any sheet to see or reuse your records (Products, Customers, Sales …).'],
    [`• To put the data back: ${getAppName()} → Admin Controls → Backups → Restore from a backup file, then choose this file.`],
    ['• Restoring replaces the pharmacy records with the ones in this file. Staff logins are kept.'],
    ['• Keep a copy off this computer (USB stick, Google Drive, email to yourself).'],
    ['• If you edit the file, do not rename the sheets or change the first row (column names).'], [],
    ['Sheet', 'Records'], ...counts, [],
    [vendorLine()],
  ]);
  readme['!cols'] = [{ wch: 34 }, { wch: 40 }];
  XLSX.utils.book_append_sheet(wb, readme, 'Read me');
  for (const [name, ws] of sheets) XLSX.utils.book_append_sheet(wb, ws, name);
  const meta = XLSX.utils.json_to_sheet([{ sheet: '__format__', table: FORMAT, json_columns: '1', rows: total }, ...index]);
  XLSX.utils.book_append_sheet(wb, meta, '_pm');
  wb.Workbook = { Sheets: wb.SheetNames.map((n) => ({ name: n, Hidden: n === '_pm' ? 1 : 0 })) } as XLSX.WBProps;
  const file = `Pharmacy backup ${todayKey()}.xlsx`;
  download(XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true }), file);
  return { records: total, file };
}

/** Reads a backup file (.xlsx from this system, or any .json backup) into the form the server restores. */
export async function readBackupFile(file: File): Promise<{ backup: unknown; records: number; kind: 'excel' | 'json' }> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.json')) {
    let parsed: any;
    try { parsed = JSON.parse(await file.text()); } catch { throw new Error('This .json file is damaged or is not a backup from this system.'); }
    const n = Array.isArray(parsed?.records) ? parsed.records.length : Object.values(parsed?.tables || {}).reduce((s: number, v) => s + (Array.isArray(v) ? v.length : 0), 0);
    return { backup: parsed, records: n, kind: 'json' };
  }
  if (!/\.(xlsx|xls)$/.test(name)) throw new Error('Choose a backup file ending in .xlsx (Excel) or .json.');
  let wb: XLSX.WorkBook;
  try { wb = XLSX.read(await file.arrayBuffer(), { type: 'array' }); } catch { throw new Error('This Excel file could not be read.'); }
  const metaSheet = wb.Sheets._pm;
  if (!metaSheet) throw new Error('This Excel file is not a backup from this system (the hidden "_pm" sheet is missing). Use a backup downloaded from Admin Controls → Backups.');
  const meta = XLSX.utils.sheet_to_json<{ sheet: string; table: string; json_columns?: string }>(metaSheet, { defval: '' });
  if (!meta.some((m) => m.sheet === '__format__' && m.table === FORMAT)) throw new Error('This Excel file is not a backup from this system.');
  const records: { key: string; table: string; data: Record<string, unknown> }[] = [];
  for (const m of meta) {
    if (m.sheet === '__format__' || SKIP.has(m.table)) continue;
    const ws = wb.Sheets[m.sheet];
    if (!ws) throw new Error(`The sheet "${m.sheet}" is missing from this backup.`);
    const jsonCols = new Set(String(m.json_columns || '').split(',').filter(Boolean));
    for (const row of XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: null, raw: true })) {
      if (row.id === null || row.id === undefined || row.id === '') continue;
      const data: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) {
        if (jsonCols.has(k) && typeof v === 'string' && v) { try { data[k] = JSON.parse(v); } catch { data[k] = v; } }
        else data[k] = v;
      }
      records.push({ key: `${m.table}:${data.id}`, table: m.table, data });
    }
  }
  if (!records.length) throw new Error('This backup file has no records in it.');
  return { backup: { product: 'Pharmacy Manager Offline Backup', version: 1, exported_at: new Date().toISOString(), records }, records: records.length, kind: 'excel' };
}

export async function restoreBackup(backup: unknown) { return postBackup(backup); }
