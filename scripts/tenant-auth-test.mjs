import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createTenantAuth } from '../backend/tenant-auth.mjs';

const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const inviteToken = 'invite-token-'.padEnd(43, 'x');
const owner = {
  membership_id: 'membership-1',
  username: null,
  email: 'owner@example.com',
  display_name: 'Pharmacy Owner',
  role: 'owner',
  tenant_id: 'tenant-1',
  pharmacy_id: 'PH-0123ABCDEF456789',
  slug: 'northside',
  name: 'Northside Pharmacy',
};
let inviteHash = hash(inviteToken);
let membershipStatus = 'invited';
let tenantStatus = 'active';
let inviteValid = true;
let rejectUsername = true;
let credentials = null;
const sessions = new Map();
const attempts = [];
const calls = [];

const pool = {
  async query(sql, params = []) {
    calls.push({ sql, params });
    if (sql.includes('SELECT m.id, m.status')) {
      const matches = params[0] === inviteHash;
      return {
        rows: matches ? [{ id: owner.membership_id, status: membershipStatus, invite_valid: inviteValid, tenant_status: tenantStatus }] : [],
        rowCount: matches ? 1 : 0,
      };
    }
    if (sql.includes('m.display_name, m.email') && sql.includes('FROM tenant_memberships m')) {
      const matches = params[0] === inviteHash;
      return {
        rows: matches ? [{ display_name: owner.display_name, email: owner.email, status: membershipStatus, invite_valid: inviteValid, pharmacy_name: owner.name, tenant_status: tenantStatus }] : [],
        rowCount: matches ? 1 : 0,
      };
    }
    if (sql.includes('FROM tenant_owner_sessions s')) {
      const session = sessions.get(params[0]);
      const active = session && session.expiresAt > Date.now()
        && membershipStatus === 'active' && tenantStatus === 'active';
      return { rows: active ? [{ ...owner }] : [], rowCount: active ? 1 : 0 };
    }
    if (sql.startsWith('DELETE FROM tenant_owner_sessions')) {
      sessions.delete(params[0]);
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected direct query: ${sql}`);
  },
  async connect() {
    return {
      async query(sql, params = []) {
        calls.push({ sql, params });
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
        if (sql.includes('FOR UPDATE OF m, t')) {
          const eligible = params[0] === inviteHash && membershipStatus === 'invited' && tenantStatus === 'active' && inviteValid;
          return { rows: eligible ? [{ ...owner }] : [], rowCount: eligible ? 1 : 0 };
        }
        if (sql.startsWith('INSERT INTO tenant_owner_credentials')) {
          credentials = { salt: params[1], passwordHash: params[2] };
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('UPDATE tenant_memberships\n         SET username')) {
          if (rejectUsername) {
            const error = new Error('duplicate username');
            error.code = '23505';
            error.constraint = 'tenant_memberships_tenant_username_uq';
            throw error;
          }
          owner.username = params[1];
          membershipStatus = 'active';
          inviteHash = null;
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('UPDATE tenant_memberships')) {
          membershipStatus = 'active';
          inviteHash = null;
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('INSERT INTO tenant_owner_sessions')) {
          sessions.set(params[0], { membershipId: params[1], expiresAt: Date.now() + Number(params[2]) });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
        if (sql.startsWith('DELETE FROM tenant_auth_attempts WHERE attempted_at')) return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT count(*)::int AS attempts FROM tenant_auth_attempts')) {
          return { rows: [{ attempts: attempts.length }], rowCount: 1 };
        }
        if (sql.includes('FROM tenant_memberships m') && sql.includes('LEFT JOIN tenant_owner_credentials')) {
          const matching = params[0] === owner.pharmacy_id && params[1] === owner.username
            && membershipStatus === 'active' && tenantStatus === 'active' && credentials;
          return { rows: matching ? [{ ...owner, password_salt: credentials.salt, password_hash: credentials.passwordHash }] : [], rowCount: matching ? 1 : 0 };
        }
        if (sql.startsWith('INSERT INTO tenant_auth_attempts')) {
          attempts.push(params[0]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('DELETE FROM tenant_auth_attempts WHERE subject_hash')) {
          attempts.length = 0;
          return { rows: [], rowCount: 0 };
        }
        throw new Error(`Unexpected transaction query: ${sql}`);
      },
      release() {},
    };
  },
};

const auth = createTenantAuth({ pool });
const preview = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/invite-preview',
  headers: {},
  body: { inviteToken },
});
assert.equal(preview.status, 200);
assert.ok(preview.body.suggestions.includes('owner'), 'username suggestions come from the invited owner email/name');
assert.equal(preview.body.suggestions[0], 'pharmacyowner', 'the name typed when inviting is the first username suggestion');
assert.equal(preview.body.pharmacyName, owner.name);
assert.equal(preview.body.tenantStatus, 'active');
const unknownPreview = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/invite-preview',
  headers: {},
  body: { inviteToken: 'x'.repeat(43) },
});
assert.deepEqual(unknownPreview.body.suggestions, [], 'unknown invitations suggest nothing');
tenantStatus = 'provisioning';
const inactiveTenant = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/redeem',
  headers: {},
  body: { inviteToken, username: 'OwnerOne', password: 'a-secure-owner-password' },
});
assert.equal(inactiveTenant.status, 409, 'owners cannot redeem before their pharmacy is active');
assert.match(inactiveTenant.body.error, /not active/i);
tenantStatus = 'active';
inviteValid = false;
const expiredInvite = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/redeem',
  headers: {},
  body: { inviteToken, username: 'OwnerOne', password: 'a-secure-owner-password' },
});
assert.equal(expiredInvite.status, 400, 'expired invitations are refused');
assert.match(expiredInvite.body.error, /expired/i);
inviteValid = true;
const duplicateUsername = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/redeem',
  headers: {},
  body: { inviteToken: `  ${inviteToken}\n`, username: 'OwnerOne', password: 'a-secure-owner-password' },
});
assert.equal(duplicateUsername.status, 409, 'duplicate usernames within a pharmacy are rejected, and pasted tokens are trimmed');
rejectUsername = false;
const redeemed = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/redeem',
  headers: {},
  body: { inviteToken, username: 'OwnerOne', password: 'a-secure-owner-password' },
});
assert.equal(redeemed.status, 201, 'an active tenant owner can redeem a valid invitation');
assert.equal(redeemed.body.owner.email, owner.email);
assert.equal(redeemed.body.owner.username, 'ownerone', 'the owner chooses a normalized username during activation');
assert.equal(membershipStatus, 'active');
assert.equal([...sessions.values()][0].membershipId, owner.membership_id);
assert.ok(calls.some(({ sql }) => sql === 'COMMIT'));

const repeated = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/redeem',
  headers: {},
  body: { inviteToken, username: 'ownerone', password: 'another-secure-password' },
});
assert.equal(repeated.status, 400, 'an invitation cannot be redeemed twice');

const session = await auth.handle({
  method: 'GET',
  route: '/api/tenant-auth/session',
  headers: { authorization: `Bearer ${redeemed.body.token}` },
  body: {},
});
assert.equal(session.status, 200);
assert.equal(session.body.tenant.slug, owner.slug);
assert.equal(session.body.tenant.pharmacyId, owner.pharmacy_id);
assert.equal(session.body.owner.username, owner.username);

const signedIn = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: owner.username, password: 'a-secure-owner-password' },
});
assert.equal(signedIn.status, 200, 'the owner can sign in to the named tenant workspace');
assert.equal(signedIn.body.tenant.pharmacyId, owner.pharmacy_id);
assert.equal(signedIn.body.owner.username, owner.username);

const wrongPassword = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: owner.username, password: 'a-different-owner-password' },
});
assert.equal(wrongPassword.status, 401, 'wrong passwords are rejected');
assert.equal(attempts.length, 1, 'failed sign-ins are rate-limit tracked');

tenantStatus = 'suspended';
const suspendedSession = await auth.handle({
  method: 'GET',
  route: '/api/tenant-auth/session',
  headers: { authorization: `Bearer ${signedIn.body.token}` },
  body: {},
});
assert.equal(suspendedSession.status, 401, 'a suspended tenant cannot use an otherwise valid session');
tenantStatus = 'active';

attempts.push(...Array(9).fill('prior-attempt'));
const limited = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: owner.username, password: 'a-secure-owner-password' },
});
assert.equal(limited.status, 429, 'excessive password attempts are blocked');
const invalidUsername = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: 'x', password: 'a-secure-owner-password' },
});
assert.equal(invalidUsername.status, 400, 'usernames outside the supported format are rejected');

const migration = await readFile(new URL('../migrations/003_tenant_owner_auth.sql', import.meta.url), 'utf8');
assert.match(migration, /tenant_owner_credentials/);
assert.match(migration, /tenant_owner_sessions/);
assert.match(migration, /tenant_auth_attempts/);
const identifiers = await readFile(new URL('../migrations/005_tenant_login_identifiers.sql', import.meta.url), 'utf8');
assert.match(identifiers, /pharmacy_tenants_pharmacy_id_uq/);
assert.match(identifiers, /tenant_memberships_tenant_username_uq/);
assert.match(identifiers, /SET pharmacy_id =/);
assert.match(identifiers, /SET username =/);
assert.ok(calls.every(({ params }) => !params.some((value) => value === inviteToken)),
  'raw invitation tokens are never persisted in SQL parameters');

const unconfigured = await createTenantAuth({ pool: null }).handle({
  method: 'POST', route: '/api/tenant-auth/signin', headers: {}, body: {},
});
assert.equal(unconfigured.status, 503, 'tenant authentication fails closed without PostgreSQL');
console.log('PASS tenant owner auth: single-use invites, active-tenant sessions, password verification, and rate limiting.');
