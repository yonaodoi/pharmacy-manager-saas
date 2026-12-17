import { isBusinessRecordType } from '../backend/business-record-types.mjs';

export function parseLegacyBackup(parsed) {
  if (!parsed || typeof parsed !== 'object') throw new Error('The legacy backup must be a JSON object.');
  if (!Array.isArray(parsed.records)) throw new Error('The legacy backup has no records array.');

  const records = [];
  const seen = new Set();
  for (const [index, record] of parsed.records.entries()) {
    if (!record || typeof record !== 'object') throw new Error(`Legacy record ${index + 1} is invalid.`);
    if (!isBusinessRecordType(record.table)) throw new Error(`Legacy record ${index + 1} has unsupported table ${String(record.table)}.`);
    if (!record.data || typeof record.data !== 'object' || Array.isArray(record.data)) {
      throw new Error(`Legacy record ${index + 1} has no object payload.`);
    }
    if (typeof record.key !== 'string' || record.key !== `${record.table}:${String(record.data.id ?? record.id ?? '')}`) {
      throw new Error(`Legacy record ${index + 1} has a mismatched key and record ID.`);
    }
    const recordId = String(record.data.id ?? record.id ?? '');
    if (!recordId || recordId.length > 255 || recordId.includes('\0')) {
      throw new Error(`Legacy record ${index + 1} has an invalid record ID.`);
    }
    const uniqueKey = `${record.table}\0${recordId}`;
    if (seen.has(uniqueKey)) throw new Error(`Legacy backup contains duplicate ${record.table} record ${recordId}.`);
    seen.add(uniqueKey);
    records.push({ recordType: record.table, recordId, data: record.data });
  }
  return records;
}

export function parseMigrationArguments(argv) {
  const args = Object.create(null);
  for (const value of argv) {
    if (!value.startsWith('--')) continue;
    const separator = value.indexOf('=');
    const key = separator < 0 ? value.slice(2) : value.slice(2, separator);
    args[key] = separator < 0 ? '1' : value.slice(separator + 1);
  }
  if (!args['tenant-slug']) throw new Error('Provide --tenant-slug=<slug>.');
  if (!args.file) throw new Error('Provide --file=<path-to-legacy-json>.');
  const modeCount = Number(args['dry-run'] === '1') + Number(args.apply === '1');
  if (modeCount !== 1) throw new Error('Choose exactly one mode: --dry-run or --apply.');
  return { tenantSlug: args['tenant-slug'], file: args.file, apply: args.apply === '1' };
}
