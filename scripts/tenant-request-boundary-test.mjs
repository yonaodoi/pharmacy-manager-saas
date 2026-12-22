import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { resolveTenantRequestIdentity, tenantRequestError } from '../backend/tenant-request-boundary.mjs';

const token = 'a'.repeat(64);
const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
const identityRow = {
  membership_id: 'membership-1',
  expires_at: new Date(Date.now() + 60_000).toISOString(),
  username: 'OwnerOne',
  email: 'owner@example.com',
  display_name: 'Owner',
  role: 'owner',
  tenant_id: 'tenant-1',
  pharmacy_id: 'PH-0123456789ABCDEF',
  slug: 'northside',
  name: 'Northside Pharmacy',
  tenant_status: 'active',
  membership_status: 'active',
};
const pool = {
  async query(sql, params) {
    assert.match(sql, /tenant_owner_sessions/);
    assert.deepEqual(params, [tokenHash]);
    return { rows: [{ ...identityRow }] };
  },
};

const identity = await resolveTenantRequestIdentity(pool, { authorization: `Bearer ${token}` });
assert.equal(identity.tenantId, 'tenant-1');
assert.equal(identity.tenantSlug, 'northside');
assert.equal(identity.tenantPharmacyId, 'PH-0123456789ABCDEF');
assert.equal(identity.ownerUsername, 'OwnerOne');
await assert.rejects(
  resolveTenantRequestIdentity(pool, {}),
  (error) => error.status === 401 && error.code === 'tenant_signin_required',
);
await assert.rejects(
  resolveTenantRequestIdentity({ query: async () => ({ rows: [{ ...identityRow, tenant_status: 'suspended' }] }) }, { authorization: `Bearer ${token}` }),
  (error) => error.status === 401 && error.code === 'tenant_session_invalid',
);
const failed = tenantRequestError(Object.assign(new Error('Tenant owner sign-in is required.'), { status: 401, code: 'tenant_signin_required' }));
assert.deepEqual(failed, { status: 401, body: { error: 'Tenant owner sign-in is required.', code: 'tenant_signin_required' } });
await assert.rejects(
  resolveTenantRequestIdentity(null, { authorization: `Bearer ${token}` }),
  (error) => error.status === 503,
);
console.log('PASS tenant request boundary: valid owner sessions resolve server-side tenant identity and invalid/suspended sessions fail closed.');
