import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createTenantAuth } from '../backend/tenant-auth.mjs';
import { ensureTenantOwnerPasswordResetSchema } from '../backend/tenant-owner-password-reset-migration.mjs';

const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const usernameKey = (value) => String(value || '').trim().toLowerCase();
const flushImmediate = () => new Promise((resolve) => setImmediate(resolve));
const inviteToken = 'invite-token-'.padEnd(43, 'x');
const owner = {
  membership_id: 'membership-1',
  username: null,
  email: 'owner@example.com',
  display_name: 'Pharmacy Owner',
  role: 'owner',
  tenant_id: 'tenant-1',
  pharmacy_id: 'EPL-0001',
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
const resetRows = new Map();
const calls = [];
const issuedResetTokens = new Set();
let deliveredResetEmail;
let rejectNextResetEmail = false;

const resetMailer = {
  async sendTenantPasswordReset(message) {
    if (rejectNextResetEmail) {
      rejectNextResetEmail = false;
      throw new Error('simulated email outage');
    }
    issuedResetTokens.add(message.resetToken);
    deliveredResetEmail = message;
  },
};
const resetRequest = () => ({
  method: 'POST',
  route: '/api/tenant-auth/password-reset/request',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: owner.username },
});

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
    if (sql.startsWith('DELETE FROM tenant_owner_sessions WHERE token_hash = $1')) {
      sessions.delete(params[0]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('DELETE FROM tenant_owner_password_resets WHERE token_hash = $1')) {
      resetRows.delete(params[0]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM platform_activity s')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('INSERT INTO platform_activity')) return { rows: [], rowCount: 1 };
    throw new Error(`Unexpected direct query: ${sql}`);
  },
  async connect() {
    return {
      async query(sql, params = []) {
        calls.push({ sql, params });
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
        if (sql.includes('m.invite_token_hash = $1') && sql.includes('FOR UPDATE OF m, t')) {
          const eligible = params[0] === inviteHash && membershipStatus === 'invited' && tenantStatus === 'active' && inviteValid;
          return { rows: eligible ? [{ ...owner }] : [], rowCount: eligible ? 1 : 0 };
        }
        if (sql.includes('JOIN tenant_owner_credentials c') && sql.includes('FOR UPDATE OF m, t')) {
          const matching = params[0] === owner.pharmacy_id && params[1] === usernameKey(owner.username)
            && membershipStatus === 'active' && tenantStatus === 'active' && credentials;
          return {
            rows: matching ? [{
              membership_id: owner.membership_id,
              username: owner.username,
              email: owner.email,
              display_name: owner.display_name,
              pharmacy_name: owner.name,
            }] : [],
            rowCount: matching ? 1 : 0,
          };
        }
        if (sql.includes('WHERE m.id = $1') && sql.includes('FOR UPDATE OF m, t')) {
          const matching = params[0] === owner.membership_id;
          return {
            rows: matching ? [{
              id: owner.membership_id,
              username: owner.username,
              role: owner.role,
              status: membershipStatus,
              pharmacy_id: owner.pharmacy_id,
              tenant_status: tenantStatus,
            }] : [],
            rowCount: matching ? 1 : 0,
          };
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
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('UPDATE tenant_memberships')) {
          membershipStatus = 'active';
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
          const matching = params[0] === owner.pharmacy_id && params[1] === usernameKey(owner.username) && credentials;
          return { rows: matching ? [{ ...owner, tenant_status: tenantStatus, membership_status: membershipStatus, password_salt: credentials.salt, password_hash: credentials.passwordHash }] : [], rowCount: matching ? 1 : 0 };
        }
        if (sql.startsWith('SELECT id, pharmacy_id, slug, name, status FROM pharmacy_tenants')) {
          const matching = params[0] === owner.pharmacy_id;
          return { rows: matching ? [{ id: owner.tenant_id, pharmacy_id: owner.pharmacy_id, slug: owner.slug, name: owner.name, status: tenantStatus }] : [], rowCount: matching ? 1 : 0 };
        }
        if (sql.includes("set_config('app.tenant_id'")) return { rows: [{ set_config: params[0] }], rowCount: 1 };
        if (sql.includes('FROM tenant_business_records u')) return { rows: [], rowCount: 0 };
        if (sql.startsWith('INSERT INTO tenant_auth_attempts')) {
          attempts.push(params[0]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('DELETE FROM tenant_auth_attempts WHERE subject_hash')) {
          attempts.length = 0;
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('FROM tenant_owner_password_resets r') && !sql.includes('FOR UPDATE')) {
          const entry = resetRows.get(params[0]);
          const active = entry && entry.expiresAt > Date.now();
          return {
            rows: active ? [{
              membership_id: entry.membershipId,
              username: owner.username,
              pharmacy_id: owner.pharmacy_id,
            }] : [],
            rowCount: active ? 1 : 0,
          };
        }
        if (sql.includes('SELECT membership_id FROM tenant_owner_password_resets') && sql.includes('FOR UPDATE')) {
          const entry = resetRows.get(params[0]);
          const active = entry && entry.membershipId === params[1] && entry.expiresAt > Date.now();
          return { rows: active ? [{ membership_id: entry.membershipId }] : [], rowCount: active ? 1 : 0 };
        }
        if (sql.startsWith('DELETE FROM tenant_owner_password_resets WHERE expires_at <= now() OR membership_id = $1')) {
          for (const [tokenHash, entry] of resetRows) {
            if (entry.membershipId === params[0] || entry.expiresAt <= Date.now()) resetRows.delete(tokenHash);
          }
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('DELETE FROM tenant_owner_password_resets WHERE token_hash = $1')) {
          resetRows.delete(params[0]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('INSERT INTO tenant_owner_password_resets')) {
          resetRows.set(params[0], { membershipId: params[1], expiresAt: Date.now() + Number(params[2]) });
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('DELETE FROM tenant_owner_password_resets WHERE membership_id = $1')) {
          for (const [tokenHash, entry] of resetRows) {
            if (entry.membershipId === params[0]) resetRows.delete(tokenHash);
          }
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('DELETE FROM tenant_owner_sessions WHERE membership_id = $1')) {
          for (const [tokenHash, session] of sessions) {
            if (session.membershipId === params[0]) sessions.delete(tokenHash);
          }
          return { rows: [], rowCount: 1 };
        }
        throw new Error(`Unexpected transaction query: ${sql}`);
      },
      release() {},
    };
  },
};

const auth = createTenantAuth({ pool, ownerInviteMailer: resetMailer });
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
const expiredPreview = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/invite-preview',
  headers: {},
  body: { inviteToken },
});
assert.equal(expiredPreview.body.inviteStatus, 'expired');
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
assert.equal(redeemed.body.owner.username, 'OwnerOne', 'the owner chooses a username and its capitalization is preserved during activation');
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
const redeemedPreview = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/invite-preview',
  headers: {},
  body: { inviteToken },
});
assert.equal(redeemedPreview.status, 200);
assert.equal(redeemedPreview.body.inviteStatus, 'already_activated', 'reopening an activation link recognises the already-activated account instead of showing a dead form');
assert.deepEqual(redeemedPreview.body.suggestions, []);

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
  body: { pharmacyId: owner.pharmacy_id, username: owner.username.toLowerCase(), password: 'a-secure-owner-password' },
});
assert.equal(signedIn.status, 200, 'the owner can sign in case-insensitively to the named tenant workspace');
assert.equal(signedIn.body.tenant.pharmacyId, owner.pharmacy_id);
assert.equal(signedIn.body.owner.username, 'OwnerOne', 'sign-in returns the username with the capitalization the owner typed');

const sessionsBeforeLegacy = new Set(sessions.keys());
const shortPharmacyId = owner.pharmacy_id;
owner.pharmacy_id = 'PH-0123ABCDEF456789';
const legacySignedIn = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id.toLowerCase(), username: owner.username, password: 'a-secure-owner-password' },
});
assert.equal(legacySignedIn.status, 200, 'legacy PH-... pharmacy IDs remain accepted during rollout');
owner.pharmacy_id = shortPharmacyId;
for (const key of sessions.keys()) {
  if (!sessionsBeforeLegacy.has(key)) sessions.delete(key);
}

const wrongPassword = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: owner.username, password: 'a-different-owner-password' },
});
assert.equal(wrongPassword.status, 401, 'wrong passwords are rejected');
assert.equal(attempts.length, 1, 'failed sign-ins are rate-limit tracked');

tenantStatus = 'suspended';
const suspendedTenantSignIn = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: owner.username, password: 'a-secure-owner-password' },
});
assert.equal(suspendedTenantSignIn.status, 403, 'a suspended pharmacy is told apart from a wrong password');
assert.match(suspendedTenantSignIn.body.error, /pharmacy account has been suspended/i);
assert.equal(attempts.length, 1, 'a valid password on a suspended account is not counted as a failed attempt');
tenantStatus = 'active';
membershipStatus = 'suspended';
const suspendedOwnerSignIn = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: owner.username, password: 'a-secure-owner-password' },
});
assert.equal(suspendedOwnerSignIn.status, 403, 'a suspended owner account gets its own message');
assert.match(suspendedOwnerSignIn.body.error, /owner account has been suspended or inactivated/i);
membershipStatus = 'active';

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
const invalidPharmacyId = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: 'AB-0001', username: owner.username, password: 'a-secure-owner-password' },
});
assert.equal(invalidPharmacyId.status, 400, 'short pharmacy IDs need three letters and at least four digits');

// Owner-requested password reset: generic response, hash-only token, one-time use, session revocation.
assert.equal(sessions.size, 2, 'the owner has two active sessions before resetting the password');
attempts.length = 0;
const knownResetRequest = {
  ...resetRequest(),
  body: { pharmacyId: ` ${owner.pharmacy_id.toLowerCase()} `, username: ` ${owner.username.toUpperCase()} ` },
};
const knownReset = await auth.handle(knownResetRequest);
assert.equal(knownReset.status, 200);
assert.deepEqual(knownReset.body, {
  ok: true,
  message: 'If those details match an active owner account, a password reset link will be sent to the email on file.',
});
assert.equal(deliveredResetEmail, undefined, 'password-reset responses do not wait for email delivery');
assert.equal(resetRows.size, 1, 'the reset request stores a hashed token');
await flushImmediate();
assert.ok(deliveredResetEmail, 'the reset link is emailed after the response');
assert.equal(deliveredResetEmail.email, owner.email);
assert.equal(deliveredResetEmail.ownerName, owner.display_name);
assert.equal(deliveredResetEmail.pharmacyName, owner.name);
assert.equal(deliveredResetEmail.expiresInMinutes, 30);
const firstResetToken = deliveredResetEmail.resetToken;
assert.match(firstResetToken, /^[A-Za-z0-9_-]{43}$/, 'the reset email carries a high-entropy token');
assert.deepEqual([...resetRows.keys()], [hash(firstResetToken)], 'only the token hash is stored');
assert.equal(resetRows.get(hash(firstResetToken)).membershipId, owner.membership_id);
assert.ok(resetRows.get(hash(firstResetToken)).expiresAt > Date.now() + 29 * 60_000, 'reset tokens expire after 30 minutes');
assert.equal(Object.hasOwn(knownReset.body, 'token'), false, 'the raw reset token is never returned by the API');

deliveredResetEmail = undefined;
const unknownReset = await auth.handle({
  ...resetRequest(),
  body: { pharmacyId: owner.pharmacy_id, username: 'someoneelse' },
});
assert.deepEqual(unknownReset, knownReset, 'unknown accounts receive the same generic response');
await flushImmediate();
assert.equal(deliveredResetEmail, undefined, 'unknown accounts receive no reset email');
assert.deepEqual([...resetRows.keys()], [hash(firstResetToken)], 'unknown requests do not replace a real reset token');
assert.equal(attempts.length, 2, 'reset requests are rate-limit tracked');

deliveredResetEmail = undefined;
const invalidReset = await auth.handle({
  ...resetRequest(),
  body: { pharmacyId: 'not-a-pharmacy-id', username: owner.username },
});
assert.deepEqual(invalidReset, knownReset, 'invalid identifiers receive the same generic response');
await flushImmediate();
assert.equal(deliveredResetEmail, undefined);
assert.equal(attempts.length, 2, 'invalid identifier formats do not consume rate-limit attempts');

tenantStatus = 'suspended';
deliveredResetEmail = undefined;
const suspendedReset = await auth.handle(resetRequest());
assert.deepEqual(suspendedReset, knownReset, 'suspended tenants receive the same generic response');
await flushImmediate();
assert.equal(deliveredResetEmail, undefined);
assert.deepEqual([...resetRows.keys()], [hash(firstResetToken)], 'suspended tenants do not issue reset tokens');
tenantStatus = 'active';

attempts.length = 0;
deliveredResetEmail = undefined;
const replacementReset = await auth.handle(resetRequest());
assert.deepEqual(replacementReset, knownReset);
await flushImmediate();
assert.ok(deliveredResetEmail, 'a newer reset request emails a fresh link');
const resetToken = deliveredResetEmail.resetToken;
assert.notEqual(resetToken, firstResetToken);
assert.deepEqual([...resetRows.keys()], [hash(resetToken)], 'a newer reset request replaces the prior link');

const confirmReset = (token, password) => auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/password-reset/confirm',
  headers: {},
  body: { token, password },
});
const malformedConfirm = await confirmReset('not-a-valid-token', 'a-brand-new-owner-password');
assert.equal(malformedConfirm.status, 400, 'malformed reset tokens are rejected');
const shortPasswordReset = await confirmReset(resetToken, 'too-short');
assert.equal(shortPasswordReset.status, 400, 'reset passwords shorter than 12 characters are rejected');
assert.deepEqual([...resetRows.keys()], [hash(resetToken)], 'validation failures do not consume the reset token');
assert.equal(sessions.size, 2, 'validation failures keep existing owner sessions');
const staleReset = await confirmReset(firstResetToken, 'a-brand-new-owner-password');
assert.equal(staleReset.status, 400, 'an older reset link stops working after a newer request');

const previousCredentials = credentials;
const callsBeforeConfirmedReset = calls.length;
const confirmedReset = await confirmReset(resetToken, 'a-brand-new-owner-password');
const confirmationCalls = calls.slice(callsBeforeConfirmedReset);
const ownerLockIndex = confirmationCalls.findIndex(({ sql }) => sql.includes('WHERE m.id = $1') && sql.includes('FOR UPDATE OF m, t'));
const advisoryLockIndices = confirmationCalls
  .map(({ sql }, index) => (sql.includes('pg_advisory_xact_lock') ? index : -1))
  .filter((index) => index >= 0);
assert.equal(advisoryLockIndices.length, 2, 'reset confirmation serializes on the sign-in and reset advisory keys');
assert.ok(ownerLockIndex > advisoryLockIndices[1], 'advisory locks are taken before owner row locks');
assert.deepEqual(
  confirmationCalls.slice(advisoryLockIndices[0], advisoryLockIndices[0] + 2).map(({ params }) => params[0]),
  [
    hash(`${owner.pharmacy_id}\0${usernameKey(owner.username)}`),
    hash(`tenant-password-reset:${owner.pharmacy_id}\0${usernameKey(owner.username)}`),
  ],
  'reset confirmation takes advisory locks in the fixed sign-in then reset order',
);
assert.equal(confirmedReset.status, 200);
assert.equal(resetRows.size, 0, 'a successful reset consumes all reset tokens for the owner');
assert.equal(sessions.size, 0, 'a successful reset revokes every owner session');
assert.equal(credentials.salt.length, 32, 'reset stores a fresh 16-byte salt');
assert.equal(credentials.passwordHash.length, 128, 'reset stores a 64-byte scrypt hash');
assert.notEqual(credentials.passwordHash, previousCredentials.passwordHash);
assert.equal(credentials.passwordHash.includes('a-brand-new-owner-password'), false, 'the new password is never stored in plaintext');
assert.equal(attempts.length, 0, 'a successful reset clears sign-in and reset rate-limit records');

const reusedReset = await confirmReset(resetToken, 'another-brand-new-password');
assert.equal(reusedReset.status, 400, 'a reset token cannot be reused');
const revokedSession = await auth.handle({
  method: 'GET',
  route: '/api/tenant-auth/session',
  headers: { authorization: `Bearer ${signedIn.body.token}` },
  body: {},
});
assert.equal(revokedSession.status, 401, 'sessions revoked by the reset can no longer authenticate');

const oldPasswordSignIn = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: owner.username, password: 'a-secure-owner-password' },
});
assert.equal(oldPasswordSignIn.status, 401, 'the previous password stops working after reset');
const newPasswordSignIn = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: owner.username, password: 'a-brand-new-owner-password' },
});
assert.equal(newPasswordSignIn.status, 200, 'the owner can sign in with the new password');
assert.equal(sessions.size, 1, 'signing in after a reset creates a fresh session');

deliveredResetEmail = undefined;
attempts.length = 0;
const expiredRequest = await auth.handle(resetRequest());
assert.deepEqual(expiredRequest, knownReset);
await flushImmediate();
assert.ok(deliveredResetEmail);
const expiringToken = deliveredResetEmail.resetToken;
resetRows.get(hash(expiringToken)).expiresAt = Date.now() - 1;
const expiredReset = await confirmReset(expiringToken, 'an-expired-reset-password');
assert.equal(expiredReset.status, 400, 'expired reset tokens are rejected');
assert.equal(sessions.size, 1, 'an expired reset does not revoke the current session');
const stillNewPasswordSignIn = await auth.handle({
  method: 'POST',
  route: '/api/tenant-auth/signin',
  headers: {},
  body: { pharmacyId: owner.pharmacy_id, username: owner.username, password: 'a-brand-new-owner-password' },
});
assert.equal(stillNewPasswordSignIn.status, 200, 'an expired reset does not change the password');

const originalConsoleError = console.error;
const loggedErrors = [];
console.error = (...args) => { loggedErrors.push(args.join(' ')); };
try {
  attempts.length = 0;
  resetRows.clear();
  deliveredResetEmail = undefined;
  rejectNextResetEmail = true;
  const failedDelivery = await auth.handle(resetRequest());
  assert.deepEqual(failedDelivery, knownReset, 'email delivery failures keep the generic response');
  await flushImmediate();
  await flushImmediate();
  assert.equal(deliveredResetEmail, undefined);
  assert.equal(resetRows.size, 0, 'a failed reset email removes its unusable token');
  assert.ok(loggedErrors.some((line) => line.includes('Tenant owner password reset email delivery failed')));
} finally {
  console.error = originalConsoleError;
}

attempts.length = 0;
attempts.push(...Array(5).fill('prior-reset-attempt'));
deliveredResetEmail = undefined;
const sixthReset = await auth.handle(resetRequest());
assert.deepEqual(sixthReset, knownReset, 'the sixth reset request in an hour is allowed');
await flushImmediate();
assert.ok(deliveredResetEmail);
assert.equal(attempts.length, 6);
assert.equal(resetRows.size, 1);
deliveredResetEmail = undefined;
const seventhReset = await auth.handle(resetRequest());
assert.deepEqual(seventhReset, knownReset, 'rate-limited reset requests keep the generic response');
await flushImmediate();
assert.equal(deliveredResetEmail, undefined, 'the seventh reset request in an hour is rate-limited');
assert.equal(attempts.length, 6, 'a rate-limited reset request does not consume another attempt');
assert.equal(resetRows.size, 1, 'a rate-limited reset request does not replace the existing token');

deliveredResetEmail = undefined;
attempts.length = 0;
const noMailerReset = await createTenantAuth({ pool, ownerInviteMailer: null }).handle(resetRequest());
assert.deepEqual(noMailerReset, knownReset, 'missing email delivery keeps the generic response');
await flushImmediate();
assert.equal(deliveredResetEmail, undefined);
assert.equal(resetRows.size, 1, 'a request without email delivery leaves existing reset tokens untouched');

const migration = await readFile(new URL('../migrations/003_tenant_owner_auth.sql', import.meta.url), 'utf8');
assert.match(migration, /tenant_owner_credentials/);
assert.match(migration, /tenant_owner_sessions/);
assert.match(migration, /tenant_auth_attempts/);
const identifiers = await readFile(new URL('../migrations/005_tenant_login_identifiers.sql', import.meta.url), 'utf8');
assert.match(identifiers, /pharmacy_tenants_pharmacy_id_uq/);
assert.match(identifiers, /tenant_memberships_tenant_username_uq/);
assert.match(identifiers, /SET pharmacy_id =/);
assert.match(identifiers, /SET username =/);
const resetMigrationSql = await readFile(new URL('../migrations/008_tenant_owner_password_resets.sql', import.meta.url), 'utf8');
assert.match(resetMigrationSql, /CREATE TABLE IF NOT EXISTS tenant_owner_password_resets/);
assert.match(resetMigrationSql, /token_hash text PRIMARY KEY/);
assert.match(resetMigrationSql, /REFERENCES tenant_memberships\(id\) ON DELETE CASCADE/);
assert.match(resetMigrationSql, /tenant_owner_password_resets_membership_idx/);
assert.match(resetMigrationSql, /tenant_owner_password_resets_expiry_idx/);

const readyResetSchema = { table_exists: true, membership_index_exists: true, expiry_index_exists: true };
let schemaCheckCount = 0;
assert.equal(await ensureTenantOwnerPasswordResetSchema({
  async query() {
    schemaCheckCount += 1;
    return { rows: [readyResetSchema] };
  },
}), false, 'an existing owner reset schema is not migrated again');
assert.equal(schemaCheckCount, 1, 'a ready reset schema only needs one check');
let migratedResetSchema = false;
const resetMigrationQueries = [];
assert.equal(await ensureTenantOwnerPasswordResetSchema({
  async query(sql) {
    resetMigrationQueries.push(sql);
    if (sql.startsWith('SELECT')) {
      return {
        rows: [migratedResetSchema ? readyResetSchema : {
          table_exists: false,
          membership_index_exists: false,
          expiry_index_exists: false,
        }],
      };
    }
    migratedResetSchema = sql.includes('CREATE TABLE IF NOT EXISTS tenant_owner_password_resets')
      && sql.includes('tenant_owner_password_resets_membership_idx')
      && sql.includes('tenant_owner_password_resets_expiry_idx');
    return { rows: [] };
  },
}), true, 'the missing owner reset schema is created and verified');
assert.equal(resetMigrationQueries.length, 3, 'owner reset migration checks before and after the schema change');
await assert.rejects(ensureTenantOwnerPasswordResetSchema({
  async query() {
    return { rows: [{ table_exists: false, membership_index_exists: false, expiry_index_exists: false }] };
  },
}), /still missing after migration/, 'a migration that does not create the owner reset schema is reported as a failure');

assert.ok(calls.every(({ params }) => !params.some((value) => value === inviteToken || issuedResetTokens.has(value))),
  'raw invitation and reset tokens are never persisted in SQL parameters');
assert.equal(resetRows.size, 1);
assert.ok(resetRows.has(hash([...issuedResetTokens].at(-1))));

const unconfigured = await createTenantAuth({ pool: null }).handle({
  method: 'POST', route: '/api/tenant-auth/signin', headers: {}, body: {},
});
assert.equal(unconfigured.status, 503, 'tenant authentication fails closed without PostgreSQL');
console.log('PASS tenant owner auth: single-use invites, active-tenant sessions, password verification, rate limiting, and owner password reset.');
