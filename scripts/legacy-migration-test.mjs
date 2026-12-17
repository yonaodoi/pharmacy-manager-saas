import assert from 'node:assert/strict';
import { parseLegacyBackup, parseMigrationArguments } from './legacy-migration-core.mjs';

const records = parseLegacyBackup({
  version: 1,
  records: [
    { key: 'settings:1', table: 'settings', id: 1, data: { id: 1, pharmacy_name: 'Northside' } },
    { key: 'products:p-1', table: 'products', id: 'p-1', data: { id: 'p-1', name: 'Paracetamol' } },
  ],
});
assert.deepEqual(records, [
  { recordType: 'settings', recordId: '1', data: { id: 1, pharmacy_name: 'Northside' } },
  { recordType: 'products', recordId: 'p-1', data: { id: 'p-1', name: 'Paracetamol' } },
]);

assert.throws(
  () => parseLegacyBackup({ records: [{ key: 'sales:x', table: 'sales', data: { id: 'y' } }] }),
  /mismatched key/,
);
assert.throws(
  () => parseLegacyBackup({ records: [{ key: 'unknown:x', table: 'unknown', data: { id: 'x' } }] }),
  /unsupported table/,
);
assert.deepEqual(
  parseMigrationArguments(['--tenant-slug=northside', '--file=data/pharmacy-manager.json', '--dry-run']),
  { tenantSlug: 'northside', file: 'data/pharmacy-manager.json', apply: false },
);
assert.throws(
  () => parseMigrationArguments(['--tenant-slug=northside', '--file=x.json']),
  /Choose exactly one mode/,
);
console.log('PASS legacy migration: backup record validation and explicit dry-run/apply modes.');
