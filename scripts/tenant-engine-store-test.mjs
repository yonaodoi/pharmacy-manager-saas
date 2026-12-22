import assert from 'node:assert/strict';
import { createTenantRecordStore } from '../backend/tenant-engine-store.mjs';

const calls = [];
function makePool(handler) {
  return {
    async connect() {
      return {
        async query(sql, params = []) {
          calls.push({ sql, params });
          return handler(sql, params);
        },
        release() { calls.push({ sql: 'RELEASE', params: [] }); },
      };
    },
  };
}

const stored = [
  { record_type: 'settings', record_id: '1', data: { id: 1, pharmacy_name: 'Northside' } },
  { record_type: 'products', record_id: 'p-1', data: { id: 'p-1', name: 'Paracetamol' } },
];
const pool = makePool((sql) => {
  if (sql.startsWith('SELECT record_type, record_id, data')) return { rows: stored, rowCount: stored.length };
  if (sql.startsWith('SELECT 1')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
  return { rows: [], rowCount: 1 };
});
const store = createTenantRecordStore(pool);
const context = { tenantId: 'tenant-1', userId: 'owner-1' };

const rows = await store.loadAll(context);
assert.deepEqual(rows, stored, 'tenant records load as stored rows');
assert.deepEqual(calls[0], { sql: 'BEGIN', params: [] });
assert.deepEqual(calls[1], { sql: "SELECT set_config('app.tenant_id', $1, true)", params: ['tenant-1'] });
assert.equal(await store.hasRecords(context), true, 'hasRecords reports whether any records exist');

calls.length = 0;
const applied = await store.applyChanges(context, {
  puts: [
    { table: 'products', id: 'p-2', data: { id: 'p-2', name: 'Ibuprofen' } },
    { table: 'local_users', id: 'owner-1', data: { id: 'owner-1', username: 'owner' } },
  ],
  dels: ['products:p-1'],
});
assert.deepEqual(applied, { puts: 2, dels: 1 });
const put = calls.find(({ sql }) => sql.includes('INSERT INTO tenant_business_records'));
assert.ok(put, 'puts are upserted into tenant_business_records');
assert.match(put.sql, /ON CONFLICT \(tenant_id, record_type, record_id\)/);
assert.deepEqual(put.params.slice(0, 2), ['products', 'p-2']);
const localUserPut = calls.filter(({ sql }) => sql.includes('INSERT INTO tenant_business_records'))[1];
assert.deepEqual(localUserPut.params.slice(0, 2), ['local_users', 'owner-1'], 'trusted server access includes staff tables');
const del = calls.find(({ sql }) => sql.startsWith('DELETE FROM tenant_business_records'));
assert.deepEqual(del.params, ['products', 'p-1'], 'deletes are keyed by record type and ID');

await assert.rejects(
  store.applyChanges(context, { puts: [{ table: 'unknown_table', id: '1', data: { id: '1' } }] }),
  /Unsupported pharmacy record type/,
);
await assert.rejects(
  store.applyChanges(context, { puts: [{ table: 'settings', id: '1', data: { id: '2' } }] }),
  /must match its stored data/,
);
await assert.rejects(
  store.applyChanges(context, { puts: [{ table: 'settings', id: 'x'.repeat(256), data: { id: 'x'.repeat(256) } }] }),
  /1 to 255 valid characters/,
);
await assert.rejects(
  store.applyChanges(context, { puts: [{ table: 'settings', id: '1', data: [] }] }),
  /must be an object/,
);

const emptyPool = makePool((sql) => (sql.startsWith('SELECT 1') ? { rows: [], rowCount: 0 } : { rows: [], rowCount: 0 }));
assert.equal(await createTenantRecordStore(emptyPool).hasRecords(context), false, 'empty tenants report no records');
assert.equal(createTenantRecordStore(null), null, 'the store is unavailable without a database pool');
console.log('PASS tenant engine store: trusted tenant record access hydrates, upserts, deletes, and validates inside RLS transactions.');
