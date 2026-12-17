import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPlatformControl, createTenantScope, withTenantTransaction } from '../backend/platform-control.mjs';
import { createTenantBusinessStore } from '../backend/tenant-business-store.mjs';
import { shouldBlockLegacyRequest } from '../backend/deployment-mode.mjs';

const memberships = [
  { user_id: 'user-a', tenant_id: 'tenant-a', role: 'owner', status: 'active', tenant_status: 'active' },
  { user_id: 'user-b', tenant_id: 'tenant-b', role: 'owner', status: 'active', tenant_status: 'active' },
];
const resolveTenant = createTenantScope({
  findMembership: async (userId, requestedTenantId) => memberships.find((membership) =>
    membership.user_id === userId && (!requestedTenantId || membership.tenant_id === requestedTenantId)) || null,
});

const contextA = await resolveTenant({ principal: { id: 'user-a' }, requestedTenantId: 'tenant-a' });
assert.equal(contextA.tenantId, 'tenant-a', 'tenant context is derived from the authenticated membership');
await assert.rejects(
  resolveTenant({ principal: { id: 'user-a' }, requestedTenantId: 'tenant-b' }),
  /No active tenant membership/,
  'a client-supplied foreign tenant ID cannot authorize cross-tenant access',
);
await assert.rejects(resolveTenant({ principal: null }), /Authenticated tenant membership/);
await assert.rejects(
  createTenantScope({ findMembership: async () => ({ ...memberships[0], user_id: 'user-b' }) })({
    principal: { id: 'user-a' },
  }),
  /No active tenant membership/,
  'a membership lookup for another principal is rejected',
);
await assert.rejects(
  createTenantScope({ findMembership: async () => ({ ...memberships[0], tenant_status: 'suspended' }) })({
    principal: { id: 'user-a' },
  }),
  /No active tenant membership/,
  'suspended tenants fail closed even for an active membership',
);

const queryCalls = [];
const pool = {
  connect: async () => ({
    query: async (sql, params = []) => { queryCalls.push({ sql, params }); return { rows: [] }; },
    release: () => queryCalls.push({ sql: 'RELEASE', params: [] }),
  }),
};
const scopedResult = await withTenantTransaction(pool, contextA, async (client) => {
  await client.query('SELECT tenant_id FROM tenant_business_records');
  return 'ok';
});
assert.equal(scopedResult, 'ok');
assert.equal(queryCalls[0].sql, 'BEGIN');
assert.match(queryCalls[1].sql, /set_config\('app\.tenant_id', \$1, true\)/);
assert.deepEqual(queryCalls[1].params, ['tenant-a'], 'the transaction gets only the resolved server-side tenant');
assert.equal(queryCalls.at(-2).sql, 'COMMIT');
assert.equal(queryCalls.at(-1).sql, 'RELEASE');

const rollbackCalls = [];
await assert.rejects(withTenantTransaction({
  connect: async () => ({
    query: async (sql) => { rollbackCalls.push(sql); },
    release: () => rollbackCalls.push('RELEASE'),
  }),
}, contextA, async () => { throw new Error('forced transaction failure'); }), /forced transaction failure/);
assert.ok(rollbackCalls.includes('ROLLBACK'), 'a failed scoped transaction is rolled back');
await assert.rejects(withTenantTransaction(pool, null, async () => undefined), /Tenant context is required/);

const businessRows = new Map();
const businessQueries = [];
let currentTenant = null;
const businessStore = createTenantBusinessStore({
  connect: async () => ({
    query: async (sql, params = []) => {
      businessQueries.push({ sql, params });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.includes("set_config('app.tenant_id'")) {
        currentTenant = params[0];
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith('INSERT INTO tenant_business_records')) {
        const [recordType, recordId, serialized] = params;
        const data = JSON.parse(serialized);
        businessRows.set(`${currentTenant}:${recordType}:${recordId}`, data);
        return { rows: [{ data }], rowCount: 1 };
      }
      if (sql.startsWith('SELECT record_id, data')) {
        const rows = [...businessRows.entries()]
          .filter(([key]) => key.startsWith(`${currentTenant}:${params[0]}:`))
          .map(([key, data]) => ({ record_id: key.split(':').at(-1), data }));
        return { rows, rowCount: rows.length };
      }
      if (sql.startsWith('SELECT data')) {
        const data = businessRows.get(`${currentTenant}:${params[0]}:${params[1]}`);
        return { rows: data ? [{ data }] : [], rowCount: data ? 1 : 0 };
      }
      if (sql.startsWith('DELETE FROM tenant_business_records')) {
        const deleted = businessRows.delete(`${currentTenant}:${params[0]}:${params[1]}`);
        return { rows: deleted ? [{ record_id: params[1] }] : [], rowCount: deleted ? 1 : 0 };
      }
      throw new Error(`Unexpected tenant-store query: ${sql}`);
    },
    release: () => { currentTenant = null; },
  }),
});
const pharmacySettings = { id: 1, pharmacy_name: 'Tenant A' };
const savedSettings = await businessStore.transaction(contextA, async (records) => {
  await records.put('settings', 1, pharmacySettings);
  return records.get('settings', 1);
});
assert.deepEqual(savedSettings, pharmacySettings, 'tenant records round-trip without changing legacy record IDs');
assert.equal(await businessStore.transaction({ tenantId: 'tenant-b', userId: 'user-b' }, (records) => records.get('settings', 1)), null,
  'record reads are scoped to the tenant context installed for the transaction');
assert.equal(businessQueries.some(({ sql }) => sql.includes('tenant_id = $')), false,
  'record access does not accept a client-supplied tenant ID in its query');
await assert.rejects(
  businessStore.transaction(contextA, (records) => records.put('unknown_table', '1', { id: '1' })),
  /Unsupported pharmacy record type/,
);
await assert.rejects(
  businessStore.transaction(contextA, (records) => records.put('settings', 1, { id: 2 })),
  /must match its stored data/,
);

const unconfigured = await createPlatformControl({ pool: null, bootstrapSecret: '' })
  .handle({ method: 'GET', route: '/api/platform/tenants', headers: {}, body: {} });
assert.equal(unconfigured.status, 503, 'unconfigured platform storage fails closed');
assert.equal(shouldBlockLegacyRequest('/api/query', false), false, 'local/demo mode remains unchanged by the SaaS safety gate');
assert.equal(shouldBlockLegacyRequest('/api/query', true), true, 'SaaS mode blocks the legacy global business API');
assert.equal(shouldBlockLegacyRequest('/glovo/orders/dispatched', true), true, 'SaaS mode blocks legacy webhook writes');
assert.equal(shouldBlockLegacyRequest('/api/platform/overview', true), false, 'platform administration remains reachable in SaaS mode');
assert.equal(shouldBlockLegacyRequest('/api/tenant-auth/session', true), false, 'tenant authentication remains reachable in SaaS mode');
assert.equal(shouldBlockLegacyRequest('/api/health', true), false, 'health uses a separate not-ready response in SaaS mode');
const unauthenticated = await createPlatformControl({
  pool: { query: async () => ({ rows: [] }) },
  bootstrapSecret: 'x'.repeat(32),
}).handle({ method: 'GET', route: '/api/platform/tenants', headers: {}, body: {} });
assert.equal(unauthenticated.status, 401, 'platform tenant management requires separate platform authentication');
const loginQueries = [];
const rateLimited = await createPlatformControl({
  pool: {
    query: async (sql) => {
      loginQueries.push(sql);
      return sql.includes('SELECT count(*)') ? { rows: [{ attempts: 10 }] } : { rows: [] };
    },
  },
  bootstrapSecret: 'x'.repeat(32),
}).handle({ method: 'POST', route: '/api/platform/login', headers: {}, body: { email: 'admin@example.com', password: 'bad-password' } });
assert.equal(rateLimited.status, 429, 'platform password guessing is rate limited');
assert.equal(loginQueries.some((sql) => sql.includes('FROM platform_admins')), false, 'rate-limited attempts do not run password verification');

const migration = await readFile(new URL('../migrations/001_platform_control.sql', import.meta.url), 'utf8');
assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
assert.match(migration, /FORCE ROW LEVEL SECURITY/);
assert.match(migration, /current_setting\('app\.tenant_id', true\)/);
assert.match(migration, /platform_auth_attempts/);
const businessMigration = await readFile(new URL('../migrations/002_tenant_business_records.sql', import.meta.url), 'utf8');
assert.match(businessMigration, /record_id TYPE text USING record_id::text/);
assert.match(businessMigration, /PRIMARY KEY \(tenant_id, record_type, record_id\)/);
assert.match(businessMigration, /jsonb_typeof\(data\) = 'object'/);
assert.match(businessMigration, /FORCE ROW LEVEL SECURITY/);
assert.match(businessMigration, /current_setting\('app\.tenant_id', true\)/);
const categoryMigration = await readFile(new URL('../migrations/004_tenant_category_uniqueness.sql', import.meta.url), 'utf8');
assert.match(categoryMigration, /tenant_id,[\s\S]*lower\(regexp_replace/);
assert.match(categoryMigration, /WHERE record_type = 'categories'/);
console.log('PASS platform control: tenant membership isolation, scoped tenant-record storage contracts, independent platform auth, and RLS migrations.');
