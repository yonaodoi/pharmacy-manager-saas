/*
 * Backups people can open and reuse. Exports use the live pharmacy backup endpoint,
 * omit sign-in credentials and demo records, and retain the record links needed to restore.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { fetchBackup, postBackup, todayKey } from '@/lib/local-db';
import { parseBackupCsvTable, serializeBackupCsvTable, type BackupCsvTableMetadata } from '@/lib/backupCsv';

const CSV_FORMAT = 'Pharmacy Manager CSV Backup';
const SKIP = new Set(['local_users', 'till_devices']);
const JSON_MIME = 'application/json';
const ZIP_MIME = 'application/zip';
type SaveResult = 'saved' | 'downloaded' | 'cancelled';
type FileWritable = { write(data: Blob): Promise<void>; close(): Promise<void> };
type SaveHandle = { createWritable(): Promise<FileWritable> };
type SavePickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<SaveHandle>;
};
type BackupRecord = { key: string; table: string; data: Record<string, unknown> };
type BackupSnapshot = { product: string; version: number; exported_at: string; record_count: number; records: BackupRecord[] };

async function saveBackupFile(blob: Blob, file: string, description: string, mime: string, extension: string): Promise<SaveResult> {
  const pickerWindow = window as SavePickerWindow;
  if (window.isSecureContext && typeof pickerWindow.showSaveFilePicker === 'function') {
    let handle: SaveHandle;
    try {
      handle = await pickerWindow.showSaveFilePicker({
        suggestedName: file,
        types: [{ description, accept: { [mime]: [extension] } }],
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      throw error;
    }
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return 'saved';
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  return 'downloaded';
}

async function liveBackup(): Promise<BackupSnapshot> {
  const backup = await fetchBackup();
  const records = backup.records.filter((record) => !SKIP.has(record.table));
  return { ...backup, record_count: records.length, records };
}

function exportOutcome(records: number, file: string, save: SaveResult) {
  return { records, file, save };
}

export async function downloadCsvBackup() {
  const backup = await liveBackup();
  const byTable = new Map<string, Record<string, unknown>[]>();
  for (const record of backup.records) {
    if (!byTable.has(record.table)) byTable.set(record.table, []);
    byTable.get(record.table)!.push(record.data);
  }
  const entries: Record<string, Uint8Array> = Object.create(null);
  const tables: BackupCsvTableMetadata[] = [];
  for (const [table, records] of byTable) {
    const serialized = serializeBackupCsvTable(table, records);
    entries[serialized.metadata.file] = strToU8(serialized.csv);
    tables.push(serialized.metadata);
  }
  const total = tables.reduce((sum, table) => sum + table.rows, 0);
  if (!total) throw new Error('The pharmacy backup contains no records to export.');
  entries['backup-manifest.json'] = strToU8(JSON.stringify({
    product: CSV_FORMAT,
    version: 1,
    exported_at: backup.exported_at,
    records: total,
    tables,
  }));
  const file = `Pharmacy backup ${todayKey()}.zip`;
  const archive = zipSync(entries, { level: 9 });
  const save = await saveBackupFile(new Blob([archive], { type: ZIP_MIME }), file, 'CSV backup bundle', ZIP_MIME, '.zip');
  return exportOutcome(total, file, save);
}

export async function downloadJsonBackup() {
  const backup = await liveBackup();
  if (!backup.records.length) throw new Error('The pharmacy backup contains no records to export.');
  const file = `Pharmacy backup ${todayKey()}.json`;
  const save = await saveBackupFile(
    new Blob([JSON.stringify(backup)], { type: JSON_MIME }),
    file,
    'JSON backup',
    JSON_MIME,
    '.json',
  );
  return exportOutcome(backup.records.length, file, save);
}

function validRecord(record: unknown, seen: Set<string>, requireKey: boolean): BackupRecord {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('The backup contains an invalid record.');
  const candidate = record as { key?: unknown; table?: unknown; data?: unknown };
  if (typeof candidate.table !== 'string' || !/^[a-z][a-z0-9_]*$/.test(candidate.table)
    || !candidate.data || typeof candidate.data !== 'object' || Array.isArray(candidate.data)) {
    throw new Error('The backup contains a record with an invalid table or data object.');
  }
  const data = candidate.data as Record<string, unknown>;
  const id = data.id;
  if ((typeof id !== 'string' && typeof id !== 'number') || (typeof id === 'string' && !id.trim())
    || (typeof id === 'number' && !Number.isFinite(id))) throw new Error(`A record in ${candidate.table} has no valid ID.`);
  const key = `${candidate.table}:${id}`;
  if ((requireKey && candidate.key !== key) || (candidate.key !== undefined && candidate.key !== key)) {
    throw new Error(`A record key does not match its ${candidate.table} record ID.`);
  }
  if (seen.has(key)) throw new Error(`The backup contains duplicate record ${key}.`);
  seen.add(key);
  return { key, table: candidate.table, data };
}

function validRecordBackup(input: unknown, allowLegacy: boolean): { backup: BackupSnapshot; records: number } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('This is not a supported Pharmacy Manager backup file.');
  const candidate = input as { product?: unknown; version?: unknown; exported_at?: unknown; record_count?: unknown; records?: unknown };
  const exact = candidate.product === 'Pharmacy Manager Offline Backup' && candidate.version === 1;
  const legacy = allowLegacy && !candidate.product && Array.isArray(candidate.records);
  if ((!exact && !legacy) || !Array.isArray(candidate.records) || !candidate.records.length) {
    throw new Error('This is not a complete Pharmacy Manager backup file.');
  }
  if (candidate.record_count !== undefined && candidate.record_count !== candidate.records.length) {
    throw new Error('The backup record count does not match its contents.');
  }
  const seen = new Set<string>();
  const records = candidate.records.map((record) => validRecord(record, seen, exact))
    .filter((record) => !SKIP.has(record.table));
  if (!records.length) throw new Error('This backup file has no restorable pharmacy records.');
  const backup: BackupSnapshot = {
    product: 'Pharmacy Manager Offline Backup',
    version: 1,
    exported_at: typeof candidate.exported_at === 'string' ? candidate.exported_at : new Date().toISOString(),
    record_count: records.length,
    records,
  };
  return { backup, records: records.length };
}

function readJsonBackup(text: string): { backup: unknown; records: number; kind: 'json' } {
  let parsed: unknown;
  try { parsed = JSON.parse(text) as unknown; } catch { throw new Error('This .json file is damaged or is not a backup from this system.'); }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    && (parsed as { product?: unknown }).product === 'Pharmacy Manager Cloud Export') {
    const cloud = parsed as { version?: unknown; tables?: unknown };
    if (cloud.version !== 1 || !cloud.tables || typeof cloud.tables !== 'object' || Array.isArray(cloud.tables)) {
      throw new Error('This cloud-export backup is incomplete or invalid.');
    }
    const seen = new Set<string>();
    let records = 0;
    for (const [table, values] of Object.entries(cloud.tables)) {
      if (!/^[a-z][a-z0-9_]*$/.test(table) || !Array.isArray(values)) throw new Error(`The cloud-export table ${table} is invalid.`);
      for (const data of values) {
        validRecord({ table, data }, seen, false);
        records += 1;
      }
    }
    if (!records) throw new Error('This backup file has no records in it.');
    return { backup: parsed, records, kind: 'json' };
  }
  const validated = validRecordBackup(parsed, true);
  return { backup: validated.backup, records: validated.records, kind: 'json' };
}

async function readCsvZip(file: File): Promise<{ backup: BackupSnapshot; records: number; kind: 'csv' }> {
  let contents: Record<string, Uint8Array>;
  try { contents = unzipSync(new Uint8Array(await file.arrayBuffer())); }
  catch { throw new Error('This ZIP could not be read as a complete CSV backup.'); }
  const names = Object.keys(contents);
  if (!names.includes('backup-manifest.json')) throw new Error('This ZIP is not a Pharmacy Manager CSV backup (the manifest is missing).');
  let manifest: { product?: unknown; version?: unknown; exported_at?: unknown; records?: unknown; tables?: unknown };
  try { manifest = JSON.parse(strFromU8(contents['backup-manifest.json'])) as typeof manifest; }
  catch { throw new Error('The CSV backup manifest is damaged.'); }
  if (manifest.product !== CSV_FORMAT || manifest.version !== 1 || !Array.isArray(manifest.tables)
    || !Number.isInteger(manifest.records) || (manifest.records as number) < 1) {
    throw new Error('The CSV backup manifest is incomplete or invalid.');
  }
  const tables = manifest.tables as BackupCsvTableMetadata[];
  const expectedNames = new Set(['backup-manifest.json']);
  const seenTables = new Set<string>();
  const seenRecords = new Set<string>();
  const records: BackupRecord[] = [];
  for (const table of tables) {
    if (!table || typeof table.table !== 'string' || seenTables.has(table.table)) throw new Error('The CSV backup contains duplicate or invalid table definitions.');
    seenTables.add(table.table);
    if (typeof table.file !== 'string' || expectedNames.has(table.file)) throw new Error('The CSV backup contains a duplicate or invalid file name.');
    expectedNames.add(table.file);
    const bytes = contents[table.file];
    if (!bytes) throw new Error(`The CSV backup is missing ${table.file}.`);
    const decoded = parseBackupCsvTable(strFromU8(bytes), table);
    for (const data of decoded) {
      const record = validRecord({ table: table.table, data }, seenRecords, false);
      if (SKIP.has(record.table)) throw new Error(`The CSV backup must not include private table ${record.table}.`);
      records.push(record);
    }
    delete contents[table.file];
  }
  if (names.length !== expectedNames.size || names.some((name) => !expectedNames.has(name))) {
    throw new Error('The CSV backup contains missing or unexpected files.');
  }
  if (!records.length || records.length !== manifest.records) throw new Error('The CSV backup record count does not match its manifest.');
  const backup: BackupSnapshot = {
    product: 'Pharmacy Manager Offline Backup',
    version: 1,
    exported_at: typeof manifest.exported_at === 'string' ? manifest.exported_at : '',
    record_count: records.length,
    records,
  };
  return { backup, records: records.length, kind: 'csv' };
}

/** Reads and validates a complete CSV ZIP or JSON backup before restore is offered. */
export async function readBackupFile(file: File): Promise<{ backup: unknown; records: number; kind: 'csv' | 'json' }> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.json')) return readJsonBackup(await file.text());
  if (name.endsWith('.zip')) return readCsvZip(file);
  throw new Error('Choose a complete CSV backup ending in .zip or a JSON backup ending in .json.');
}

export async function restoreBackup(backup: unknown) { return postBackup(backup); }
