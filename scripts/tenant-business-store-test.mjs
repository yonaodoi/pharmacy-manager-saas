import assert from 'node:assert/strict';
import { createTenantBusinessStore } from '../backend/tenant-business-store.mjs';

const calls = [];
const pool = {
  async connect() {
    return {
      async query(sql, params = []) {
        calls.push({ sql, params });
        if (sql.startsWith('SELECT record_id, data')) {
          return { rows: [{ record_id: 'p-1', data: { id: 'p-1', name: 'Paracetamol' } }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() { calls.push({ sql: 'RELEASE', params: [] }); },
    };
  },
};
const store = createTenantBusinessStore(pool);
const context = { tenantId: 'tenant-1', userId: 'owner-1' };

const rows = await store.transaction(context, (records) => records.select('products', {
  filters: [{ op: 'eq', field: 'status', value: 'active' }, { op: 'neq', field: 'name', value: 'Closed' }],
  orders: [{ field: 'name', ascending: true }],
  limit: 9000,
}));
assert.deepEqual(rows, [{ id: 'p-1', name: 'Paracetamol' }]);
assert.deepEqual(calls[0], { sql: 'BEGIN', params: [] });
assert.deepEqual(calls[1], { sql: "SELECT set_config('app.tenant_id', $1, true)", params: ['tenant-1'] });
const select = calls.find(({ sql }) => sql.startsWith('SELECT record_id, data'));
assert.match(select.sql, /record_type = \$1/);
assert.match(select.sql, /data #> \$2::text\[\]/);
assert.match(select.sql, /COALESCE\(\(data #> \$4::text\[\]\), 'null'::jsonb\) <> \$5::jsonb/);
assert.match(select.sql, /LIMIT \$7/);
assert.deepEqual(select.params.at(-1), 5000, 'query limits are capped');
assert.deepEqual(select.params[1], ['status'], 'field names are passed as values, not SQL fragments');
assert.deepEqual(select.params[2], '"active"');

await assert.rejects(
  store.transaction(context, (records) => records.select('products', { filters: [{ op: 'eq', field: 'id) OR true --', value: 1 }] })),
  /Unsupported pharmacy query field/,
);
await assert.rejects(
  store.transaction(context, (records) => records.select('local_users')),
  /not available through the tenant business API/,
);
await assert.rejects(
  store.transaction(context, (records) => records.put('settings', 1, { id: 2 })),
  /must match its stored data/,
);
assert.equal(calls.at(-1).sql, 'RELEASE');
console.log('PASS tenant business store: parameterized JSONB filters, bounded queries, tenant context, and private-record denial.');
