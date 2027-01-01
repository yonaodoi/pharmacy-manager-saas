import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createPlatformControl, createTenantScope, withTenantTransaction } from '../backend/platform-control.mjs';
import { ensurePlatformAdminPasswordResetSchema } from '../backend/platform-admin-password-reset-migration.mjs';
import { ensurePharmacyIdSchema } from '../backend/pharmacy-id-migration.mjs';
import { ensureSubscriptionPlanSchema } from '../backend/subscription-plan-migration.mjs';
import { createSubscriptionReminderService, readAutoSuspendSetting, SUBSCRIPTION_AUTO_SUSPEND_SETTING_KEY } from '../backend/subscription-reminders.mjs';
import { cleanTenantSettingsPatch } from '../backend/tenant-admin-settings.mjs';
import { formatPharmacyId, isValidPharmacyId, normalizePharmacyPrefix, pharmacyNumberFromId, pharmacyPrefixFromName, PHARMACY_ID_NUMBER_LOCK } from '../backend/pharmacy-ids.mjs';
import { createOwnerInviteMailer } from '../backend/owner-invitation-email.mjs';
import { createReleasePublisher, deployedVersion } from '../backend/release-publisher.mjs';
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
assert.equal(shouldBlockLegacyRequest('/api/health', true), false, 'health stays reachable in SaaS mode and reports tenant storage readiness');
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

const missingMailer = createOwnerInviteMailer({});
assert.equal(missingMailer.send, null, 'owner email delivery fails closed without email provider configuration');
assert.match(missingMailer.error, /BREVO_API_KEY/);
assert.match(missingMailer.error, /BREVO_FROM/);
assert.match(missingMailer.error, /RESEND_API_KEY/);

const brevoRequests = [];
const brevoMailer = createOwnerInviteMailer({
  PUBLIC_APP_URL: 'https://pharmacy-manager.example',
  BREVO_API_KEY: 'test-brevo-key',
  BREVO_FROM: 'Pharmacy Manager <no-reply@example.com>',
  RESEND_API_KEY: 'unused-resend-key',
  RESEND_FROM: 'Unused <unused@example.com>',
}, async (url, options) => {
  brevoRequests.push({ url, options, body: JSON.parse(options.body) });
  return { ok: true, status: 201, text: async () => JSON.stringify({ messageId: '<test@brevo>' }) };
});
assert.equal(brevoMailer.provider, 'brevo', 'Brevo is the preferred email provider when configured');
await brevoMailer.send({
  email: 'owner@example.com',
  displayName: 'Pharmacy Owner',
  pharmacyId: 'PH123',
  pharmacyName: 'North Pharmacy',
  inviteToken: 'one_time_test_token',
  expiresInDays: 7,
});
assert.equal(brevoRequests[0].url, 'https://api.brevo.com/v3/smtp/email');
assert.equal(brevoRequests[0].options.method, 'POST');
assert.equal(brevoRequests[0].options.headers['api-key'], 'test-brevo-key');
assert.equal(brevoRequests[0].options.headers.Authorization, undefined, 'Brevo requests do not send the Resend key');
assert.equal(brevoRequests[0].options.headers['User-Agent'], 'pharmacy-manager');
assert.deepEqual(brevoRequests[0].body.sender, { name: 'Pharmacy Manager', email: 'no-reply@example.com' });
assert.deepEqual(brevoRequests[0].body.to, [{ email: 'owner@example.com' }]);
assert.deepEqual(brevoRequests[0].body.replyTo, { email: 'nayotecsolutions@gmail.com' }, 'replies go to the monitored Gmail address');
assert.match(brevoRequests[0].body.textContent, /Pharmacy ID: PH123/);
assert.match(brevoRequests[0].body.textContent, /https:\/\/pharmacy-manager\.example\/tenant-activate\?invite=one_time_test_token/);
assert.doesNotMatch(brevoRequests[0].body.textContent, /Redeem invite/, 'Brevo invitation text does not ask for manual token redemption');
assert.equal(brevoRequests[0].body.textContent.split('\n').includes('one_time_test_token'), false, 'Brevo invitation text never prints the raw token on its own');
assert.match(brevoRequests[0].body.htmlContent, /href="https:\/\/pharmacy-manager\.example\/tenant-activate\?invite=one_time_test_token"/);
assert.doesNotMatch(brevoRequests[0].body.htmlContent, /Redeem invite|<code[^>]*>one_time_test_token<\/code>/, 'Brevo invitation HTML carries only the activation link, never the raw token');
assert.match(brevoRequests[0].body.textContent, /Nayotec Solutions[\s\S]*Smart Inventory\. Better Healthcare\./, 'Brevo emails carry the Nayotec signature');
assert.match(brevoRequests[0].body.textContent, /nayotecsolutions@gmail\.com/);
assert.match(brevoRequests[0].body.textContent, /Call \/ WhatsApp: \+256 778 453 970 \| \+256 757 138 745/);
assert.match(brevoRequests[0].body.htmlContent, /Smart Inventory\. Better Healthcare\./);
await brevoMailer.sendPasswordReset({
  email: 'admin@example.com',
  resetToken: 'one_time_reset_token',
  expiresInMinutes: 30,
});
assert.deepEqual(brevoRequests[1].body.to, [{ email: 'admin@example.com' }]);
assert.match(brevoRequests[1].body.subject, /reset your Pharmacy Manager platform password/i);
assert.match(brevoRequests[1].body.textContent, /https:\/\/pharmacy-manager\.example\/platform\/reset\/one_time_reset_token/);
assert.match(brevoRequests[1].body.htmlContent, /href="https:\/\/pharmacy-manager\.example\/platform\/reset\/one_time_reset_token"/);
assert.match(brevoRequests[1].body.textContent, /expires in 30 minutes/);
await brevoMailer.sendTenantPasswordReset({
  email: 'owner@example.com',
  resetToken: 'one_time_owner_reset_token',
  expiresInMinutes: 30,
  ownerName: 'Nancy <Owner>',
  pharmacyName: 'North <Pharmacy>',
});
const brevoOwnerReset = brevoRequests[2];
assert.deepEqual(brevoOwnerReset.body.to, [{ email: 'owner@example.com' }]);
assert.match(brevoOwnerReset.body.subject, /reset your Pharmacy Manager owner password/i);
assert.match(brevoOwnerReset.body.textContent, /Hello Nancy <Owner>,/);
assert.match(brevoOwnerReset.body.textContent, /https:\/\/pharmacy-manager\.example\/tenant\/reset\/one_time_owner_reset_token/);
assert.match(brevoOwnerReset.body.textContent, /expires in 30 minutes/);
assert.match(brevoOwnerReset.body.htmlContent, /href="https:\/\/pharmacy-manager\.example\/tenant\/reset\/one_time_owner_reset_token"/);
assert.match(brevoOwnerReset.body.htmlContent, /North &lt;Pharmacy&gt;/, 'owner-supplied names are HTML-escaped');
assert.match(brevoOwnerReset.body.textContent, /Nayotec Solutions[\s\S]*Smart Inventory\. Better Healthcare\./, 'owner reset emails carry the Nayotec signature');
assert.match(brevoOwnerReset.body.textContent, /nayotecsolutions@gmail\.com/);

const partialBrevoMailer = createOwnerInviteMailer({
  PUBLIC_APP_URL: 'https://pharmacy-manager.example',
  BREVO_FROM: 'Pharmacy Manager <no-reply@example.com>',
});
assert.equal(partialBrevoMailer.send, null, 'partial Brevo configuration fails closed');
assert.equal(partialBrevoMailer.sendUrsLink, null, 'URS email delivery fails closed without full email settings');
assert.equal(partialBrevoMailer.sendOrderNotification, null, 'order notifications fail closed without full email settings');
assert.equal(partialBrevoMailer.sendSubscriptionReminder, null, 'subscription reminders fail closed without full email settings');
assert.equal(partialBrevoMailer.sendSubscriptionExpiryNotice, null, 'expiry notices fail closed without full email settings');
assert.equal(partialBrevoMailer.sendTenantPasswordReset, null, 'owner password reset emails fail closed without full email settings');
assert.match(partialBrevoMailer.error, /BREVO_API_KEY/);

const invalidBrevoSenderMailer = createOwnerInviteMailer({
  PUBLIC_APP_URL: 'https://pharmacy-manager.example',
  BREVO_API_KEY: 'test-brevo-key',
  BREVO_FROM: 'not-an-email-address',
});
assert.equal(invalidBrevoSenderMailer.send, null, 'invalid Brevo sender addresses fail closed');
assert.match(invalidBrevoSenderMailer.error, /BREVO_FROM/);

const rejectedBrevoError = await (async () => {
  const mailer = createOwnerInviteMailer({
    PUBLIC_APP_URL: 'https://pharmacy-manager.example',
    BREVO_API_KEY: 'bad-brevo-key',
    BREVO_FROM: 'Pharmacy Manager <no-reply@example.com>',
  }, async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ message: 'Key not found' }) }));
  try {
    await mailer.sendPasswordReset({ email: 'admin@example.com', resetToken: 'one_time_reset_token', expiresInMinutes: 30 });
  } catch (error) {
    return error;
  }
  return null;
})();
assert.ok(rejectedBrevoError, 'Brevo rejections surface as errors');
assert.match(rejectedBrevoError.message, /Brevo email API request failed with HTTP 401/);
assert.equal(rejectedBrevoError.providerMessage, 'Key not found');
assert.equal(rejectedBrevoError.code, 'EBREVO');

const resendRequests = [];
const configuredMailer = createOwnerInviteMailer({
  PUBLIC_APP_URL: 'https://pharmacy-manager.example',
  RESEND_API_KEY: 'test-resend-key',
  RESEND_FROM: 'Pharmacy Manager <no-reply@example.com>',
}, async (url, options) => {
  resendRequests.push({ url, options, body: JSON.parse(options.body) });
  return { ok: true, status: 200 };
});
await configuredMailer.send({
  email: 'owner@example.com',
  displayName: 'Pharmacy Owner',
  pharmacyId: 'PH123',
  pharmacyName: 'North Pharmacy',
  inviteToken: 'one_time_test_token',
  expiresInDays: 7,
});
assert.equal(resendRequests[0].url, 'https://api.resend.com/emails');
assert.equal(resendRequests[0].options.method, 'POST');
assert.equal(resendRequests[0].options.headers.Authorization, 'Bearer test-resend-key');
assert.equal(resendRequests[0].options.headers['User-Agent'], 'pharmacy-manager');
assert.equal(resendRequests[0].body.from, 'Pharmacy Manager <no-reply@example.com>');
assert.equal(resendRequests[0].body.to, 'owner@example.com');
assert.equal(resendRequests[0].body.reply_to, 'nayotecsolutions@gmail.com', 'Resend emails also reply to the monitored Gmail address');
assert.match(resendRequests[0].body.text, /Pharmacy ID: PH123/);
assert.match(resendRequests[0].body.text, /https:\/\/pharmacy-manager\.example\/tenant-activate\?invite=one_time_test_token/);
assert.doesNotMatch(resendRequests[0].body.text, /Redeem invite/, 'Resend invitation text does not ask for manual token redemption');
assert.equal(resendRequests[0].body.text.split('\n').includes('one_time_test_token'), false, 'Resend invitation text never prints the raw token on its own');
assert.match(resendRequests[0].body.html, /href="https:\/\/pharmacy-manager\.example\/tenant-activate\?invite=one_time_test_token"/);
assert.doesNotMatch(resendRequests[0].body.html, /Redeem invite|<code[^>]*>one_time_test_token<\/code>/, 'Resend invitation HTML carries only the activation link, never the raw token');
assert.match(resendRequests[0].body.text, /Nayotec Solutions[\s\S]*Smart Inventory\. Better Healthcare\./, 'Resend emails carry the Nayotec signature');
assert.match(resendRequests[0].body.text, /nayotecsolutions@gmail\.com/);
assert.match(resendRequests[0].body.html, /Call \/ WhatsApp: \+256 778 453 970 \| \+256 757 138 745/);
await configuredMailer.sendPasswordReset({
  email: 'admin@example.com',
  resetToken: 'one_time_reset_token',
  expiresInMinutes: 30,
});
assert.equal(resendRequests[1].body.to, 'admin@example.com');
assert.match(resendRequests[1].body.subject, /reset your Pharmacy Manager platform password/i);
assert.match(resendRequests[1].body.text, /https:\/\/pharmacy-manager\.example\/platform\/reset\/one_time_reset_token/);
assert.match(resendRequests[1].body.html, /href="https:\/\/pharmacy-manager\.example\/platform\/reset\/one_time_reset_token"/);
assert.match(resendRequests[1].body.html, /platform administrator password/);
assert.match(resendRequests[1].body.text, /expires in 30 minutes/);
await configuredMailer.sendTenantPasswordReset({
  email: 'owner@example.com',
  resetToken: 'one_time_owner_reset_token',
  expiresInMinutes: 30,
  ownerName: 'Nancy',
  pharmacyName: 'North Pharmacy',
});
const resendOwnerReset = resendRequests[2];
assert.equal(resendOwnerReset.body.to, 'owner@example.com');
assert.match(resendOwnerReset.body.subject, /reset your Pharmacy Manager owner password/i);
assert.match(resendOwnerReset.body.text, /Hello Nancy,/);
assert.match(resendOwnerReset.body.text, /https:\/\/pharmacy-manager\.example\/tenant\/reset\/one_time_owner_reset_token/);
assert.match(resendOwnerReset.body.html, /href="https:\/\/pharmacy-manager\.example\/tenant\/reset\/one_time_owner_reset_token"/);
assert.match(resendOwnerReset.body.html, /North Pharmacy/);
assert.match(resendOwnerReset.body.text, /expires in 30 minutes/);
assert.match(resendOwnerReset.body.text, /Nayotec Solutions[\s\S]*Smart Inventory\. Better Healthcare\./);
await configuredMailer.sendUrsLink({
  email: 'client@example.com',
  clientName: 'Grace',
  formPath: '/urs/one_time_urs_token',
  expiresInDays: 14,
});
const ursMail = resendRequests.at(-1);
assert.equal(ursMail.body.to, 'client@example.com');
assert.match(ursMail.body.text, /Hello Grace,/);
assert.match(ursMail.body.text, /https:\/\/pharmacy-manager\.example\/urs\/one_time_urs_token/);
assert.match(ursMail.body.html, /href="https:\/\/pharmacy-manager\.example\/urs\/one_time_urs_token"/);
assert.match(ursMail.body.text, /expires in 14 days/);
await configuredMailer.sendOrderNotification({
  email: 'admin@example.com',
  order: { clientName: 'Grace', organization: 'North Pharmacy', email: 'grace@example.com', phone: '+256700000000', service: 'Installation', quantity: 2, priority: 'high', neededBy: '2027-01-15', notes: 'Call first.' },
});
const notificationMail = resendRequests.at(-1);
assert.equal(notificationMail.body.to, 'admin@example.com');
assert.match(notificationMail.body.subject, /New request from Grace: Installation/);
assert.equal(notificationMail.body.reply_to, 'grace@example.com');
assert.match(notificationMail.body.text, /Client: Grace/);
assert.match(notificationMail.body.text, /Priority: High \(reply within 7 days\)/);
assert.match(notificationMail.body.text, /https:\/\/pharmacy-manager\.example\/platform/);
assert.match(notificationMail.body.html, /Needed by/);
await configuredMailer.sendClientEmailNotice({
  email: 'admin@example.com',
  clientEmail: 'grace@example.com',
  clientName: 'Grace',
  expiresAt: '2027-01-15T10:00:00.000Z',
});
const clientNoticeMail = resendRequests.at(-1);
assert.equal(clientNoticeMail.body.to, 'admin@example.com');
assert.match(clientNoticeMail.body.subject, /URS form link sent to grace@example\.com/);
assert.match(clientNoticeMail.body.text, /Client email: grace@example\.com/);
assert.match(clientNoticeMail.body.html, /Open the platform dashboard/);
await configuredMailer.sendSubscriptionReminder({
  email: 'owner@example.com',
  ownerName: 'Nancy',
  pharmacyName: 'North Pharmacy',
  pharmacyId: 'NPO-0002',
  expiresAt: '2027-01-15T23:59:59.000Z',
  daysLeft: 7,
});
const reminderMail = resendRequests.at(-1);
assert.equal(reminderMail.body.to, 'owner@example.com');
assert.match(reminderMail.body.subject, /subscription expires in 7 days/i);
assert.match(reminderMail.body.text, /North Pharmacy \(NPO-0002\) expires on 2027-01-15/);
assert.match(reminderMail.body.text, /https:\/\/pharmacy-manager\.example\/tenant/);
assert.match(reminderMail.body.html, /Sign in to Pharmacy Manager/);
await configuredMailer.sendSubscriptionExpiryNotice({
  email: 'admin@example.com',
  pharmacyName: 'North Pharmacy',
  pharmacyId: 'NPO-0002',
  ownerEmail: 'owner@example.com',
  expiresAt: '2027-01-15T23:59:59.000Z',
  autoSuspend: true,
});
const expiryMail = resendRequests.at(-1);
assert.equal(expiryMail.body.to, 'admin@example.com');
assert.match(expiryMail.body.subject, /Subscription expires today: North Pharmacy/);
assert.match(expiryMail.body.text, /Suspend the pharmacy automatically/);
assert.match(expiryMail.body.text, /https:\/\/pharmacy-manager\.example\/platform#pharmacies/);
assert.match(expiryMail.body.html, /Open the pharmacies dashboard/);

const rejectedMailer = createOwnerInviteMailer({
  PUBLIC_APP_URL: 'https://pharmacy-manager.example',
  RESEND_API_KEY: 'test-resend-key',
  RESEND_FROM: 'Pharmacy Manager <no-reply@example.com>',
}, async () => ({ ok: false, status: 403 }));
await assert.rejects(
  rejectedMailer.sendPasswordReset({
    email: 'admin@example.com',
    resetToken: 'one_time_reset_token',
    expiresInMinutes: 30,
  }),
  /Resend email API request failed with HTTP 403/,
);

const inviteTenantId = '11111111-1111-4111-8111-111111111111';
const inviteQueryLog = [];
let invitationPoolConnections = 0;
const invitationPool = {
  query: async (sql) => {
    if (sql.includes('FROM platform_admin_sessions')) return { rows: [{ id: 'admin-1', email: 'admin@example.com' }] };
    throw new Error(`Unexpected invitation pool query: ${sql}`);
  },
  connect: async () => {
    invitationPoolConnections += 1;
    return {
      query: async (sql, params = []) => {
        inviteQueryLog.push(sql);
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
        if (sql.startsWith('SELECT id, pharmacy_id, name FROM pharmacy_tenants')) {
          return { rows: [{ id: inviteTenantId, pharmacy_id: 'EPL-0001', name: 'North Pharmacy' }], rowCount: 1 };
        }
        if (sql.includes('FROM tenant_memberships') && sql.includes('FOR UPDATE')) return { rows: [], rowCount: 0 };
        if (sql.startsWith('INSERT INTO tenant_memberships')) {
          return { rows: [{ id: 'membership-1', tenant_id: params[0], email: params[1], display_name: params[2], role: 'owner', status: 'invited' }], rowCount: 1 };
        }
        if (sql.startsWith('DELETE FROM tenant_owner_sessions')
          || sql.startsWith('DELETE FROM tenant_owner_credentials')
          || sql.startsWith('INSERT INTO platform_activity')) return { rows: [], rowCount: 1 };
        throw new Error(`Unexpected invitation transaction query: ${sql}`);
      },
      release: () => undefined,
    };
  },
};
const inviteRequest = {
  method: 'POST',
  route: `/api/platform/tenants/${inviteTenantId}/owner`,
  headers: { authorization: 'Bearer test-token' },
  body: { email: 'Owner@Example.com', displayName: 'Pharmacy Owner' },
};
const unconfiguredInvite = await createPlatformControl({
  pool: invitationPool,
  bootstrapSecret: '',
  ownerInviteMailer: missingMailer,
}).handle(inviteRequest);
assert.equal(unconfiguredInvite.status, 503);
assert.equal(invitationPoolConnections, 0, 'unconfigured email does not create an invitation');

const deliveredInvite = await createPlatformControl({
  pool: invitationPool,
  bootstrapSecret: '',
  ownerInviteMailer: configuredMailer,
}).handle(inviteRequest);
assert.equal(deliveredInvite.status, 201);
assert.equal(deliveredInvite.body.delivery, 'email');
assert.equal(deliveredInvite.body.owner.email, 'owner@example.com');
assert.equal(Object.hasOwn(deliveredInvite.body, 'inviteToken'), false, 'the raw invite token is never returned to the dashboard');
assert.ok(inviteQueryLog.includes('COMMIT'), 'email delivery is committed with the invitation');
const inviteEmailPayload = resendRequests[resendRequests.length - 1].body;
assert.equal(inviteEmailPayload.to, 'owner@example.com', 'the invitation email goes to the normalized owner address');
const deliveredUrl = inviteEmailPayload.text.split('\n').find((line) => line.startsWith('https://'));
assert.ok(deliveredUrl, 'the email contains the activation link');
const deliveredInviteToken = new URL(deliveredUrl).searchParams.get('invite');
assert.match(deliveredInviteToken, /^[A-Za-z0-9_-]{40,64}$/,
  'the email link contains the raw single-use token');
assert.deepEqual(inviteEmailPayload.text.split('\n').filter((line) => line.includes(deliveredInviteToken)), [deliveredUrl], 'the email text carries the raw token only inside the activation link');
assert.doesNotMatch(inviteEmailPayload.text, /Redeem invite/, 'the email text does not print a second manual-redemption instruction');
assert.equal(inviteEmailPayload.html.includes(`>${deliveredInviteToken}</code>`), false, 'the email HTML does not print the raw token separately for manual redemption');
assert.doesNotMatch(inviteEmailPayload.html, /Redeem invite/, 'the email HTML does not print a second manual-redemption instruction');

inviteQueryLog.length = 0;
const failedDelivery = await createPlatformControl({
  pool: invitationPool,
  bootstrapSecret: '',
  ownerInviteMailer: { send: async () => { throw Object.assign(new Error('Resend unavailable'), { code: 'ERESEND' }); } },
}).handle(inviteRequest);
assert.equal(failedDelivery.status, 502);
assert.match(failedDelivery.body.error, /No invitation was saved/);
assert.ok(inviteQueryLog.includes('ROLLBACK'), 'failed email delivery rolls back the invitation');

assert.equal(pharmacyPrefixFromName('Eclat Pharmacy Ltd'), 'EPL', 'pharmacy prefixes come from the first letters of the name');
assert.equal(pharmacyPrefixFromName('Northside Pharmacy'), 'NPO', 'short names are completed from the name letters');
assert.equal(pharmacyPrefixFromName('Pharmacy'), 'PHA', 'single-word names use their first three letters');
assert.equal(pharmacyPrefixFromName('Éclat Santé Pharmacie'), 'ESP', 'accented letters are normalized');
assert.equal(pharmacyPrefixFromName('  '), 'PHM', 'names without letters get a safe default prefix');
assert.equal(formatPharmacyId('epl', 1), 'EPL-0001');
assert.equal(formatPharmacyId('EPL', 12345), 'EPL-12345', 'numbers above 9999 keep ascending with more digits');
assert.equal(normalizePharmacyPrefix(' epl '), 'EPL');
assert.equal(normalizePharmacyPrefix('EP'), '', 'prefixes must be exactly three letters');
assert.equal(normalizePharmacyPrefix('E1P'), '', 'prefixes cannot contain digits');
assert.equal(isValidPharmacyId('epl-0001'), true, 'short pharmacy IDs are accepted case-insensitively');
assert.equal(isValidPharmacyId('PH-0123456789ABCDEF'), true, 'legacy PH-... IDs remain valid during rollout');
assert.equal(isValidPharmacyId('EPL-001'), false, 'short pharmacy IDs need at least four digits');
assert.equal(isValidPharmacyId('TOOLONG-0001'), false, 'short pharmacy IDs use exactly three letters');
assert.equal(pharmacyNumberFromId('EPL-0001'), 1);
assert.equal(pharmacyNumberFromId('epl-0012'), 12, 'pharmacy ID numbers are read case-insensitively');
assert.equal(pharmacyNumberFromId('PH-0123456789ABCDEF'), 0, 'legacy IDs have no sequence number');
assert.equal(pharmacyNumberFromId(''), 0);

const createdTenantQueries = [];
let highestTenantNumber = 5;
const tenantCreatePool = {
  query: async (sql) => {
    if (sql.includes('FROM platform_admin_sessions')) return { rows: [{ id: 'admin-1', email: 'admin@example.com' }] };
    throw new Error(`Unexpected tenant create pool query: ${sql}`);
  },
  connect: async () => ({
    query: async (sql, params = []) => {
      createdTenantQueries.push({ sql, params });
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
      if (sql.includes('AS max_number')) {
        return { rows: [{ max_number: String(highestTenantNumber) }], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO pharmacy_tenants')) {
        const number = Number(params[0].split('-').pop());
        if (number > highestTenantNumber) highestTenantNumber = number;
        return {
          rows: [{
            id: `33333333-3333-4333-8333-33333333333${params[0].at(-1)}`,
            pharmacy_id: params[0],
            slug: params[2],
            name: params[1],
            status: 'provisioning',
            plan_code: params[3],
            subscription_status: params[4],
          }],
          rowCount: 1,
        };
      }
      if (sql.startsWith('INSERT INTO platform_activity')) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected tenant create transaction query: ${sql}`);
    },
    release: () => undefined,
  }),
};
const platformWithTenants = createPlatformControl({
  pool: tenantCreatePool,
  bootstrapSecret: '',
  ownerInviteMailer: null,
});
const tenantCreateHeaders = { authorization: 'Bearer test-token' };
const createdTenant = await platformWithTenants.handle({
  method: 'POST',
  route: '/api/platform/tenants',
  headers: tenantCreateHeaders,
  body: { name: 'Eclat Pharmacy Ltd', slug: 'eclat', prefix: 'epl' },
});
assert.equal(createdTenant.status, 201);
assert.equal(createdTenant.body.tenant.pharmacy_id, 'EPL-0006', 'registration uses the admin-edited prefix and the next number above the highest existing short ID');
assert.equal(createdTenant.body.tenant.plan_code, 'trial', 'new pharmacies start on the Trial package');
assert.equal(createdTenant.body.tenant.subscription_status, 'trial');
const lockIndex = createdTenantQueries.findIndex(({ sql, params }) => sql.includes('pg_advisory_xact_lock') && params[0] === PHARMACY_ID_NUMBER_LOCK);
const maxIndex = createdTenantQueries.findIndex(({ sql }) => sql.includes('AS max_number'));
const insertIndex = createdTenantQueries.findIndex(({ sql }) => sql.startsWith('INSERT INTO pharmacy_tenants'));
assert.ok(lockIndex >= 0 && lockIndex < maxIndex && maxIndex < insertIndex,
  'registration locks number assignment before reading the highest number and inserting');
const createdTenantAudit = createdTenantQueries.find(({ sql }) => sql.startsWith('INSERT INTO platform_activity'));
assert.equal(createdTenantAudit.params[2], 'tenant_created');
assert.equal(JSON.parse(createdTenantAudit.params[3]).pharmacyId, 'EPL-0006');
const derivedTenant = await platformWithTenants.handle({
  method: 'POST',
  route: '/api/platform/tenants',
  headers: tenantCreateHeaders,
  body: { name: 'Eclat Pharmacy Ltd', slug: 'eclat-two' },
});
assert.equal(derivedTenant.status, 201);
assert.equal(derivedTenant.body.tenant.pharmacy_id, 'EPL-0007', 'the server derives the prefix when it is omitted and continues the global number');
const overriddenTenant = await platformWithTenants.handle({
  method: 'POST',
  route: '/api/platform/tenants',
  headers: tenantCreateHeaders,
  body: { name: 'Eclat Pharmacy Ltd', slug: 'eclat-three', prefix: 'XYZ' },
});
assert.equal(overriddenTenant.status, 201);
assert.equal(overriddenTenant.body.tenant.pharmacy_id, 'XYZ-0008', 'different pharmacies share the global ascending number sequence');
const tenantCreateQueriesBeforeInvalidPrefix = createdTenantQueries.length;
const invalidPrefix = await platformWithTenants.handle({
  method: 'POST',
  route: '/api/platform/tenants',
  headers: tenantCreateHeaders,
  body: { name: 'Eclat Pharmacy Ltd', slug: 'eclat-four', prefix: 'EP' },
});
assert.equal(invalidPrefix.status, 400);
assert.match(invalidPrefix.body.error, /3-letter pharmacy ID prefix/);
assert.equal(createdTenantQueries.length, tenantCreateQueriesBeforeInvalidPrefix,
  'an invalid prefix is rejected before starting a registration transaction');

const planUpdateQueries = [];
const storedPlanPeriod = 'monthly';
const planUpdatePool = {
  query: async (sql) => {
    if (sql.includes('FROM platform_admin_sessions')) return { rows: [{ id: 'admin-1', email: 'admin@example.com' }] };
    throw new Error(`Unexpected plan update pool query: ${sql}`);
  },
  connect: async () => ({
    query: async (sql, params = []) => {
      planUpdateQueries.push({ sql, params });
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.startsWith("SELECT details->>'subscriptionPeriod'")) {
        return { rows: [{ subscription_period: storedPlanPeriod }], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE pharmacy_tenants')) {
        return {
          rows: [{
            id: params[0],
            slug: 'eclat',
            name: 'Eclat Pharmacy Ltd',
            status: 'active',
            plan_code: params[1],
            subscription_status: params[2],
            subscription_expires_at: params[4],
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-02T00:00:00.000Z',
          }],
          rowCount: 1,
        };
      }
      if (sql.startsWith('INSERT INTO platform_activity')) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected plan update transaction query: ${sql}`);
    },
    release: () => undefined,
  }),
};
const platformWithPlans = createPlatformControl({ pool: planUpdatePool, bootstrapSecret: '', ownerInviteMailer: null });
const planTenantId = '44444444-4444-4444-8444-444444444444';
const savedPlan = await platformWithPlans.handle({
  method: 'PATCH',
  route: `/api/platform/tenants/${planTenantId}`,
  headers: tenantCreateHeaders,
  body: {
    planCode: 'complete',
    subscriptionStatus: 'active',
    subscriptionPeriod: 'quarterly',
    subscriptionExpiresAt: '2027-04-01T20:59:59.000Z',
  },
});
assert.equal(savedPlan.status, 200);
assert.equal(savedPlan.body.tenant.plan_code, 'complete', 'the Complete package is saved as the all-feature package');
assert.equal(savedPlan.body.tenant.subscription_period, 'quarterly', 'a saved renewal period is returned with the tenant');
const planAudit = planUpdateQueries.find(({ sql }) => sql.startsWith('INSERT INTO platform_activity'));
assert.equal(planAudit.params[2], 'tenant_plan_updated');
assert.equal(JSON.parse(planAudit.params[3]).planCode, 'complete');
assert.equal(JSON.parse(planAudit.params[3]).subscriptionPeriod, 'quarterly');
assert.equal(planUpdateQueries.some(({ sql }) => sql.startsWith("SELECT details->>'subscriptionPeriod'")), false,
  'an explicit renewal period does not need to read the previous one');
const preservedPlan = await platformWithPlans.handle({
  method: 'PATCH',
  route: `/api/platform/tenants/${planTenantId}`,
  headers: tenantCreateHeaders,
  body: { planCode: 'standard', subscriptionStatus: 'active', subscriptionExpiresAt: '2027-05-01T20:59:59.000Z' },
});
assert.equal(preservedPlan.status, 200);
assert.equal(preservedPlan.body.tenant.plan_code, 'complete', 'legacy package codes are normalized to Complete');
assert.equal(preservedPlan.body.tenant.subscription_period, 'monthly', 'omitting the renewal period keeps the previous one');
const preservedAudit = planUpdateQueries.filter(({ sql }) => sql.startsWith('INSERT INTO platform_activity')).at(-1);
assert.equal(JSON.parse(preservedAudit.params[3]).planCode, 'complete');
assert.equal(JSON.parse(preservedAudit.params[3]).subscriptionPeriod, 'monthly');
const planQueriesBeforeInvalid = planUpdateQueries.length;
const invalidPeriod = await platformWithPlans.handle({
  method: 'PATCH',
  route: `/api/platform/tenants/${planTenantId}`,
  headers: tenantCreateHeaders,
  body: { planCode: 'complete', subscriptionStatus: 'active', subscriptionPeriod: 'every_decade' },
});
assert.equal(invalidPeriod.status, 400);
assert.match(invalidPeriod.body.error, /valid renewal period/);
assert.equal(planUpdateQueries.length, planQueriesBeforeInvalid, 'an invalid renewal period is rejected before starting a transaction');
const clearedPlan = await platformWithPlans.handle({
  method: 'PATCH',
  route: `/api/platform/tenants/${planTenantId}`,
  headers: tenantCreateHeaders,
  body: { planCode: 'complete', subscriptionStatus: 'active', subscriptionPeriod: null },
});
assert.equal(clearedPlan.status, 200);
assert.equal(clearedPlan.body.tenant.subscription_period, null, 'clearing the renewal period stores no period');

const settingQueries = [];
const settingPool = {
  query: async (sql) => {
    if (sql.includes('FROM platform_admin_sessions')) return { rows: [{ id: 'admin-1', email: 'admin@example.com' }] };
    throw new Error(`Unexpected subscription setting pool query: ${sql}`);
  },
  connect: async () => ({
    query: async (sql, params = []) => {
      settingQueries.push({ sql, params });
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.startsWith('INSERT INTO platform_activity')) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected subscription setting transaction query: ${sql}`);
    },
    release: () => undefined,
  }),
};
const platformWithSettings = createPlatformControl({ pool: settingPool, bootstrapSecret: '', ownerInviteMailer: null });
const savedSetting = await platformWithSettings.handle({
  method: 'PATCH',
  route: '/api/platform/subscription-settings',
  headers: tenantCreateHeaders,
  body: { autoSuspend: true },
});
assert.equal(savedSetting.status, 200);
assert.equal(savedSetting.body.subscriptionReminders.autoSuspend, true);
const settingInsert = settingQueries.find(({ sql }) => sql.startsWith('INSERT INTO platform_activity'));
assert.equal(JSON.parse(settingInsert.params[1]).key, SUBSCRIPTION_AUTO_SUSPEND_SETTING_KEY);
assert.equal(JSON.parse(settingInsert.params[1]).value, 'true', 'the auto-suspend choice is stored as a platform setting event');

const resetAdminId = '22222222-2222-4222-8222-222222222222';
const resetRows = new Map();
const resetQueries = [];
let resetAdminExists = false;
let resetAttempts = 0;
let deliveredResetEmail;
let deliveredUrsEmail;
let deliveredOrderNotification;
let deliveredClientEmailNotice;
let savedPassword;
let resetSessionsDeleted = false;
const resetMailer = {
  sendPasswordReset: async (message) => { deliveredResetEmail = message; },
  sendUrsLink: async (message) => { deliveredUrsEmail = message; },
  sendOrderNotification: async (message) => { deliveredOrderNotification = message; },
  sendClientEmailNotice: async (message) => { deliveredClientEmailNotice = message; },
};
const resetPool = {
  query: async (sql, params = []) => {
    resetQueries.push({ sql, params });
    if (sql.startsWith('DELETE FROM platform_auth_attempts')) return { rows: [], rowCount: 0 };
    if (sql.includes('SELECT count(*)')) return { rows: [{ attempts: resetAttempts }] };
    if (sql.startsWith('SELECT id, email FROM platform_admins')) {
      return { rows: resetAdminExists ? [{ id: resetAdminId, email: 'admin@example.com' }] : [], rowCount: Number(resetAdminExists) };
    }
    if (sql.startsWith('INSERT INTO platform_auth_attempts')) {
      resetAttempts++;
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected password-reset pool query: ${sql}`);
  },
  connect: async () => ({
    query: async (sql, params = []) => {
      resetQueries.push({ sql, params });
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.startsWith('DELETE FROM platform_admin_password_resets WHERE expires_at')) {
        for (const [hash, entry] of resetRows) {
          if (entry.adminId === params[0]) resetRows.delete(hash);
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO platform_admin_password_resets')) {
        resetRows.set(params[0], { adminId: params[1] });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT admin_id FROM platform_admin_password_resets')) {
        const entry = resetRows.get(params[0]);
        return { rows: entry ? [{ admin_id: entry.adminId }] : [], rowCount: Number(Boolean(entry)) };
      }
      if (sql.startsWith('UPDATE platform_admins')) {
        savedPassword = params;
        return { rows: [{ id: params[0] }], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM platform_admin_password_resets WHERE admin_id')) {
        for (const [hash, entry] of resetRows) {
          if (entry.adminId === params[0]) resetRows.delete(hash);
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM platform_admin_sessions')) {
        resetSessionsDeleted = true;
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected password-reset transaction query: ${sql}`);
    },
    release: () => undefined,
  }),
};
const resetRequest = {
  method: 'POST',
  route: '/api/platform/password-reset/request',
  headers: {},
  body: { email: 'ADMIN@example.com' },
};
const unknownAccountReset = await createPlatformControl({
  pool: resetPool,
  bootstrapSecret: '',
  ownerInviteMailer: resetMailer,
}).handle(resetRequest);
assert.equal(unknownAccountReset.status, 200);
resetAdminExists = true;
const knownAccountReset = await createPlatformControl({
  pool: resetPool,
  bootstrapSecret: '',
  ownerInviteMailer: resetMailer,
}).handle(resetRequest);
assert.deepEqual(knownAccountReset, unknownAccountReset, 'password-reset responses do not reveal whether the email is registered');
assert.equal(deliveredResetEmail, undefined, 'password-reset responses do not wait for email delivery');
await new Promise((resolve) => setImmediate(resolve));
assert.equal(deliveredResetEmail.email, 'admin@example.com');
const resetUrl = new URL(deliveredResetEmail.resetToken
  ? `https://pharmacy-manager.example/platform/reset/${deliveredResetEmail.resetToken}`
  : 'https://pharmacy-manager.example/platform');
assert.match(resetUrl.pathname, /^\/platform\/reset\/[A-Za-z0-9_-]{43}$/, 'reset email receives a high-entropy single-use token in the path');
assert.equal(Object.hasOwn(knownAccountReset.body, 'token'), false, 'the raw reset token is never returned by the API');
const storedResetHash = [...resetRows.keys()][0];
assert.notEqual(storedResetHash, resetUrl.pathname.split('/').pop(), 'only the token hash is stored');

const resetConfirmation = await createPlatformControl({
  pool: resetPool,
  bootstrapSecret: '',
  ownerInviteMailer: resetMailer,
}).handle({
  method: 'POST',
  route: '/api/platform/password-reset/confirm',
  headers: {},
  body: { token: resetUrl.pathname.split('/').pop(), password: 'a-new-secret-password' },
});
assert.equal(resetConfirmation.status, 200);
assert.equal(savedPassword[0], resetAdminId);
assert.notEqual(savedPassword[2], 'a-new-secret-password', 'the password is stored as a scrypt hash, not plaintext');
assert.equal(savedPassword[1].length, 32, 'the password receives a fresh 16-byte salt');
assert.equal(savedPassword[2].length, 128, 'the password is stored as a 64-byte scrypt hash');
assert.equal(resetSessionsDeleted, true, 'password reset revokes existing admin sessions');
assert.equal(resetRows.size, 0, 'successful password reset consumes reset tokens');
const reusedReset = await createPlatformControl({
  pool: resetPool,
  bootstrapSecret: '',
  ownerInviteMailer: resetMailer,
}).handle({
  method: 'POST',
  route: '/api/platform/password-reset/confirm',
  headers: {},
  body: { token: resetUrl.pathname.split('/').pop(), password: 'another-new-password' },
});
assert.equal(reusedReset.status, 400, 'a reset token cannot be reused');

resetAttempts = 5;
deliveredResetEmail = undefined;
const sixthResetRequest = await createPlatformControl({
  pool: resetPool,
  bootstrapSecret: '',
  ownerInviteMailer: resetMailer,
}).handle(resetRequest);
assert.deepEqual(sixthResetRequest, unknownAccountReset, 'the sixth reset request is allowed');
await new Promise((resolve) => setImmediate(resolve));
assert.equal(deliveredResetEmail.email, 'admin@example.com');
assert.equal(resetAttempts, 6);

deliveredResetEmail = undefined;
const seventhResetRequest = await createPlatformControl({
  pool: resetPool,
  bootstrapSecret: '',
  ownerInviteMailer: resetMailer,
}).handle(resetRequest);
assert.deepEqual(seventhResetRequest, unknownAccountReset, 'rate-limited reset requests keep the generic response');
await new Promise((resolve) => setImmediate(resolve));
assert.equal(deliveredResetEmail, undefined, 'the seventh reset request is rate-limited');
assert.equal(resetAttempts, 6, 'a rate-limited request does not consume another attempt');

assert.equal(deployedVersion('2026.12.16-R98.11.8', {}), '2026.12.16-R98.11.8', 'local installs keep their plain release version');
assert.equal(deployedVersion('2026.12.16-R98.11.8', { RENDER_GIT_COMMIT: 'abcdef1234567890' }), '2026.12.16-R98.11.8+abcdef1',
  'hosted deployments expose a new version per commit so open clients reload after a deploy');
const unconnectedPublisher = createReleasePublisher({
  env: { RENDER_GIT_COMMIT: 'abcdef1234567890', RENDER_GIT_BRANCH: 'main' },
  version: '2026.12.16-R98.11.8',
  fetchImpl: async () => { throw new Error('must not be called'); },
});
assert.equal(unconnectedPublisher.status().deployHookConfigured, false);
assert.equal(unconnectedPublisher.status().branch, 'main');
assert.equal(Object.hasOwn(unconnectedPublisher.status(), 'deployHookUrl'), false, 'the deploy hook URL is never exposed in release status');
const unconnectedPublish = await unconnectedPublisher.publish();
assert.equal(unconnectedPublish.ok, false);
assert.equal(unconnectedPublish.status, 503);
assert.match(unconnectedPublish.error, /Update publishing panel/);
const unsafePublisher = createReleasePublisher({
  env: { RENDER_DEPLOY_HOOK_URL: 'https://evil.example/deploy/hook' },
  version: '2026.12.16-R98.11.8',
});
assert.equal(unsafePublisher.status().deployHookConfigured, false);
assert.match(unsafePublisher.status().deployHookError, /api\.render\.com/);
assert.equal((await unsafePublisher.publish()).ok, false, 'only Render deploy hook URLs are accepted');
const hookRequests = [];
const connectedPublisher = createReleasePublisher({
  env: {
    RENDER_DEPLOY_HOOK_URL: 'https://api.render.com/deploy/srv-test?key=secret',
    RENDER_GIT_COMMIT: 'abcdef1234567890',
    RENDER_GIT_BRANCH: 'main',
    RENDER_SERVICE_NAME: 'pharmacy-manager',
  },
  version: '2026.12.16-R98.11.8',
  fetchImpl: async (url, options) => {
    hookRequests.push({ url, options });
    return { ok: true, status: 200, text: async () => JSON.stringify({ deploy: { id: 'dep-123' } }) };
  },
});
assert.equal(connectedPublisher.status().deployHookConfigured, true);
assert.equal(JSON.stringify(connectedPublisher.status()).includes('secret'), false, 'the deploy hook key is not returned to the browser');
const connectedPublish = await connectedPublisher.publish();
assert.equal(connectedPublish.ok, true);
assert.equal(connectedPublish.deployId, 'dep-123');
assert.equal(hookRequests[0].url, 'https://api.render.com/deploy/srv-test?key=secret');
assert.equal(hookRequests[0].options.method, 'POST');
assert.equal(hookRequests[0].options.redirect, 'error');
const rejectedPublisher = createReleasePublisher({
  env: { RENDER_DEPLOY_HOOK_URL: 'https://api.render.com/deploy/srv-test?key=secret' },
  version: '2026.12.16-R98.11.8',
  fetchImpl: async () => ({ ok: false, status: 401, text: async () => 'unauthorized' }),
});
const rejectedPublish = await rejectedPublisher.publish();
assert.equal(rejectedPublish.ok, false);
assert.equal(rejectedPublish.status, 502);
assert.match(rejectedPublish.error, /HTTP 401/);

const releaseAuditActions = [];
let releaseLastRow = null;
const releasePool = {
  query: async (sql) => {
    if (sql.includes('FROM platform_admin_sessions')) return { rows: [{ id: 'admin-1', email: 'admin@example.com' }] };
    if (sql.includes('FROM platform_activity')) return { rows: releaseLastRow ? [releaseLastRow] : [] };
    throw new Error(`Unexpected release pool query: ${sql}`);
  },
  connect: async () => ({
    query: async (sql, params = []) => {
      if (sql.startsWith('INSERT INTO platform_activity')) releaseAuditActions.push(params[2]);
      return { rows: [], rowCount: 1 };
    },
    release: () => undefined,
  }),
};
const platformWithRelease = createPlatformControl({
  pool: releasePool,
  bootstrapSecret: '',
  ownerInviteMailer: resetMailer,
  releasePublisher: connectedPublisher,
});
const releaseStatusResponse = await platformWithRelease.handle({
  method: 'GET',
  route: '/api/platform/release',
  headers: { authorization: 'Bearer release-token' },
  body: {},
});
assert.equal(releaseStatusResponse.status, 200);
assert.equal(releaseStatusResponse.body.release.deployHookConfigured, true);
assert.equal(releaseStatusResponse.body.release.commit, 'abcdef1234567890');
assert.equal(JSON.stringify(releaseStatusResponse.body).includes('secret'), false, 'release status never leaks the hook key');
const releasePublishResponse = await platformWithRelease.handle({
  method: 'POST',
  route: '/api/platform/release/publish',
  headers: { authorization: 'Bearer release-token' },
  body: {},
});
assert.equal(releasePublishResponse.status, 202);
assert.equal(releasePublishResponse.body.release.lastPublish.adminEmail, 'admin@example.com');
assert.deepEqual(releaseAuditActions, ['release_publish_requested']);
releaseLastRow = { action: 'release_publish_failed', created_at: '2026-12-20T10:00:00.000Z', details: {}, admin_email: 'admin@example.com' };
const failedStatusResponse = await platformWithRelease.handle({
  method: 'GET',
  route: '/api/platform/release',
  headers: { authorization: 'Bearer release-token' },
  body: {},
});
assert.equal(failedStatusResponse.body.release.lastPublish.action, 'release_publish_failed');
const platformWithoutRelease = createPlatformControl({
  pool: releasePool,
  bootstrapSecret: '',
  ownerInviteMailer: resetMailer,
});
const unconfiguredReleaseResponse = await platformWithoutRelease.handle({
  method: 'POST',
  route: '/api/platform/release/publish',
  headers: { authorization: 'Bearer release-token' },
  body: {},
});
assert.equal(unconfiguredReleaseResponse.status, 503);

const storedHookAudits = [];
const storedPoolSql = [];
let storedHookSettingEvent = null;
const storedHookPool = {
  query: async (sql, params = []) => {
    storedPoolSql.push(sql);
    if (sql.includes('FROM platform_admin_sessions')) return { rows: [{ id: 'admin-1', email: 'admin@example.com' }] };
    if (sql.includes('SELECT action, details') && sql.includes('FROM platform_activity')) {
      return { rows: storedHookSettingEvent ? [storedHookSettingEvent] : [] };
    }
    if (sql.includes('SELECT id, action, tenant_id, created_at') && sql.includes('FROM platform_activity')) return { rows: [] };
    if (sql.includes('FROM platform_activity')) return { rows: [] };
    if (sql.includes('FROM pharmacy_tenants')) return { rows: [{ total: 1, active: 1, suspended: 0 }] };
    if (sql.includes('FROM tenant_memberships')) return { rows: [{ invited: 0, active: 1 }] };
    throw new Error(`Unexpected stored-hook pool query: ${sql}`);
  },
  connect: async () => ({
    query: async (sql, params = []) => {
      if (sql.includes('INSERT INTO platform_activity')) {
        if (sql.includes('tenant_id')) {
          storedHookAudits.push(params[2]);
        } else {
          storedHookSettingEvent = { action: params[1], details: JSON.parse(params[2]) };
        }
      }
      return { rows: [], rowCount: 1 };
    },
    release: () => undefined,
  }),
};
const storedHookRequests = [];
const platformWithStoredHook = createPlatformControl({
  pool: storedHookPool,
  bootstrapSecret: '',
  ownerInviteMailer: resetMailer,
  releasePublisher: createReleasePublisher({
    env: { RENDER_GIT_COMMIT: 'abcdef1234567890' },
    version: '2026.12.16-R98.11.8',
    fetchImpl: async (url, options) => {
      storedHookRequests.push({ url, options });
      return { ok: true, status: 200, text: async () => JSON.stringify({ deploy: { id: 'dep-stored' } }) };
    },
  }),
});
const storedHookHeaders = { authorization: 'Bearer release-token' };
const initialStoredHookStatus = await platformWithStoredHook.handle({
  method: 'GET',
  route: '/api/platform/release',
  headers: storedHookHeaders,
  body: {},
});
assert.equal(initialStoredHookStatus.status, 200);
assert.equal(initialStoredHookStatus.body.release.deployHookConfigured, false);
assert.equal(initialStoredHookStatus.body.release.deployHookSource, null);
const blockedStoredHookPublish = await platformWithStoredHook.handle({
  method: 'POST',
  route: '/api/platform/release/publish',
  headers: storedHookHeaders,
  body: {},
});
assert.equal(blockedStoredHookPublish.status, 503, 'publishing stays unavailable until a deploy hook is connected');
assert.equal(storedHookRequests.length, 0);
const invalidStoredHook = await platformWithStoredHook.handle({
  method: 'POST',
  route: '/api/platform/release/deploy-hook',
  headers: storedHookHeaders,
  body: { url: 'https://evil.example/deploy/srv-abc?key=stored-secret' },
});
assert.equal(invalidStoredHook.status, 400);
assert.match(invalidStoredHook.body.error, /api\.render\.com/);
assert.equal(storedHookSettingEvent, null, 'invalid deploy hooks are not saved');
const savedStoredHook = await platformWithStoredHook.handle({
  method: 'POST',
  route: '/api/platform/release/deploy-hook',
  headers: storedHookHeaders,
  body: { url: 'https://api.render.com/deploy/srv-abc?key=stored-secret' },
});
assert.equal(savedStoredHook.status, 200);
assert.deepEqual(storedHookSettingEvent, {
  action: 'platform_setting_saved',
  details: { key: 'render_deploy_hook_url', value: 'https://api.render.com/deploy/srv-abc?key=stored-secret' },
}, 'deploy hook settings are saved as activity events without a new table');
assert.equal(savedStoredHook.body.release.deployHookConfigured, true);
assert.equal(savedStoredHook.body.release.deployHookSource, 'platform');
assert.equal(JSON.stringify(savedStoredHook.body).includes('stored-secret'), false, 'a saved deploy hook URL is never returned to the browser');
assert.deepEqual(storedHookAudits, ['release_deploy_hook_connected']);
const storedHookPublish = await platformWithStoredHook.handle({
  method: 'POST',
  route: '/api/platform/release/publish',
  headers: storedHookHeaders,
  body: {},
});
assert.equal(storedHookPublish.status, 202);
assert.equal(storedHookRequests[0].url, 'https://api.render.com/deploy/srv-abc?key=stored-secret');
assert.equal(storedHookPublish.body.release.lastPublish.deployId, 'dep-stored');
assert.equal(JSON.stringify(storedHookPublish.body).includes('stored-secret'), false);
const removedStoredHook = await platformWithStoredHook.handle({
  method: 'DELETE',
  route: '/api/platform/release/deploy-hook',
  headers: storedHookHeaders,
  body: {},
});
assert.equal(removedStoredHook.status, 200);
assert.equal(removedStoredHook.body.release.deployHookConfigured, false);
assert.equal(storedHookSettingEvent.action, 'platform_setting_removed');
assert.deepEqual(storedHookSettingEvent.details, { key: 'render_deploy_hook_url' });
assert.deepEqual(storedHookAudits, ['release_deploy_hook_connected', 'release_publish_requested', 'release_deploy_hook_removed']);
const overviewWithHookSettings = await platformWithStoredHook.handle({
  method: 'GET',
  route: '/api/platform/overview',
  headers: storedHookHeaders,
  body: {},
});
assert.equal(overviewWithHookSettings.status, 200);
assert.equal(JSON.stringify(overviewWithHookSettings.body).includes('stored-secret'), false, 'setting events never reach the dashboard');
const overviewActivityQuery = storedPoolSql.find((sql) => sql.includes('WHERE action NOT IN'));
assert.ok(overviewActivityQuery, 'the dashboard activity query hides setting storage events');
assert.equal(overviewActivityQuery.includes('details'), false, 'the dashboard activity feed never returns activity details');

const clientOrderEvents = [];
const clientOrderPool = {
  query: async (sql, params = []) => {
    if (sql.includes('FROM platform_admin_sessions')) return { rows: [{ id: 'admin-1', email: 'admin@example.com' }] };
    if (sql.includes('FROM platform_admins')) return { rows: [{ email: 'admin@example.com' }] };
    if (sql.includes('DISTINCT ON (details')) {
      const latest = new Map();
      for (const event of clientOrderEvents) if (event.details?.id) latest.set(event.details.id, event);
      return { rows: [...latest.values()].map((event) => ({ details: event.details })) };
    }
    if (sql.includes("details->>'tokenHash'")) {
      const [issued, used, tokenHash] = params;
      const matches = clientOrderEvents.filter((event) => [issued, used].includes(event.action) && event.details.tokenHash === tokenHash);
      return { rows: matches.length ? [matches[matches.length - 1]] : [] };
    }
    throw new Error(`Unexpected client-order pool query: ${sql}`);
  },
  connect: async () => ({
    query: async (sql, params = []) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] };
      if (sql.includes('INSERT INTO platform_activity')) {
        clientOrderEvents.push({ action: params[1], details: JSON.parse(params[2]) });
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected client-order transaction query: ${sql}`);
    },
    release: () => undefined,
  }),
};
const platformWithOrders = createPlatformControl({ pool: clientOrderPool, bootstrapSecret: '', ownerInviteMailer: resetMailer });
const assistantCalls = [];
const platformWithOrdersAndAi = createPlatformControl({
  pool: clientOrderPool,
  bootstrapSecret: '',
  ownerInviteMailer: resetMailer,
  ursAssistant: {
    available: true,
    error: null,
    suggest: async ({ mode, fields }) => {
      assistantCalls.push({ mode, fields });
      return 'Polished requirements text.';
    },
  },
});
const orderHeaders = { authorization: 'Bearer release-token' };
const emptyOrders = await platformWithOrders.handle({ method: 'GET', route: '/api/platform/client-orders', headers: orderHeaders, body: {} });
assert.deepEqual(emptyOrders.body.orders, []);
const invalidOrder = await platformWithOrders.handle({
  method: 'POST', route: '/api/platform/client-orders', headers: orderHeaders,
  body: { clientName: 'A' },
});
assert.equal(invalidOrder.status, 400, 'an incomplete URS order is rejected');
const createdOrder = await platformWithOrders.handle({
  method: 'POST', route: '/api/platform/client-orders', headers: orderHeaders,
  body: {
    clientName: 'Dr. Sarah Namuli', organization: 'Northside Clinic', email: 'sarah@example.com',
    phone: '+256 700 000000', service: 'Pharmacy Manager setup', quantity: 2,
    priority: 'high', neededBy: '2027-01-15', notes: 'Needs staff training.',
  },
});
assert.equal(createdOrder.status, 201);
assert.equal(createdOrder.body.order.status, 'new');
assert.equal(createdOrder.body.order.quantity, 2);
assert.equal(clientOrderEvents.length, 1, 'an order is stored as one activity event');
const listedOrders = await platformWithOrders.handle({ method: 'GET', route: '/api/platform/client-orders', headers: orderHeaders, body: {} });
assert.equal(listedOrders.body.orders.length, 1);
assert.equal(listedOrders.body.orders[0].clientName, 'Dr. Sarah Namuli');
const updatedOrder = await platformWithOrders.handle({
  method: 'PATCH', route: `/api/platform/client-orders/${createdOrder.body.order.id}`, headers: orderHeaders,
  body: { status: 'in_progress' },
});
assert.equal(updatedOrder.status, 200);
assert.equal(updatedOrder.body.order.status, 'in_progress');
assert.equal(updatedOrder.body.order.clientName, 'Dr. Sarah Namuli', 'a status change keeps the rest of the order');
const invalidOrderStatus = await platformWithOrders.handle({
  method: 'PATCH', route: `/api/platform/client-orders/${createdOrder.body.order.id}`, headers: orderHeaders,
  body: { status: 'deleted' },
});
assert.equal(invalidOrderStatus.status, 400, 'unknown order statuses are rejected');
const missingOrder = await platformWithOrders.handle({
  method: 'PATCH', route: '/api/platform/client-orders/00000000-0000-0000-0000-000000000000', headers: orderHeaders,
  body: { status: 'completed' },
});
assert.equal(missingOrder.status, 404);
assert.equal(clientOrderEvents.length, 2, 'invalid updates do not add events');
const reprioritizedOrder = await platformWithOrders.handle({
  method: 'PATCH', route: `/api/platform/client-orders/${createdOrder.body.order.id}`, headers: orderHeaders,
  body: { priority: 'urgent' },
});
assert.equal(reprioritizedOrder.status, 200);
assert.equal(reprioritizedOrder.body.order.priority, 'urgent', 'admins can fix a client order priority');
assert.equal(reprioritizedOrder.body.order.status, 'in_progress', 'a priority fix keeps the rest of the order');

const issuedLink = await platformWithOrders.handle({ method: 'POST', route: '/api/platform/urs-links', headers: orderHeaders, body: {} });
assert.equal(issuedLink.status, 201);
assert.match(issuedLink.body.token, /^[A-Za-z0-9_-]{24}$/);
assert.equal(issuedLink.body.path, `/urs/${issuedLink.body.token}`);
const issuedEvent = clientOrderEvents.find((event) => event.action === 'urs_link_issued');
assert.ok(issuedEvent, 'the link is stored as an activity event');
assert.notEqual(issuedEvent.details.tokenHash, issuedLink.body.token, 'only the link token hash is stored');
assert.equal(JSON.stringify(issuedLink.body).includes(issuedEvent.details.tokenHash), false, 'the stored hash is not returned');
const emailedLink = await platformWithOrders.handle({
  method: 'POST', route: '/api/platform/urs-links', headers: orderHeaders,
  body: { email: 'client@example.com', clientName: 'Grace Namuli' },
});
assert.equal(emailedLink.status, 201);
assert.equal(emailedLink.body.emailedTo, 'client@example.com');
assert.equal(deliveredUrsEmail.email, 'client@example.com');
assert.equal(deliveredUrsEmail.formPath, emailedLink.body.path);
assert.equal(deliveredUrsEmail.expiresInDays, 14);
assert.equal(deliveredClientEmailNotice.email, 'admin@example.com', 'the platform admin is notified when a client email is sent');
assert.equal(deliveredClientEmailNotice.clientEmail, 'client@example.com');
const invalidEmailLink = await platformWithOrders.handle({
  method: 'POST', route: '/api/platform/urs-links', headers: orderHeaders,
  body: { email: 'not-an-email' },
});
assert.equal(invalidEmailLink.status, 400, 'invalid client emails are rejected');
const fixedLink = await platformWithOrders.handle({
  method: 'POST', route: '/api/platform/urs-links', headers: orderHeaders,
  body: { priority: 'urgent' },
});
assert.equal(fixedLink.status, 201);
assert.equal(fixedLink.body.fixedPriority, 'urgent');
const invalidPriorityLink = await platformWithOrders.handle({
  method: 'POST', route: '/api/platform/urs-links', headers: orderHeaders,
  body: { priority: 'deleted' },
});
assert.equal(invalidPriorityLink.status, 400, 'invalid fixed priorities are rejected');
const fixedLinkInfo = await platformWithOrders.handleUrs({ method: 'GET', route: `/api/urs/${fixedLink.body.token}`, body: {} });
assert.equal(fixedLinkInfo.body.fixedPriority, 'urgent', 'the client form sees the fixed priority');
assert.match(fixedLinkInfo.body.fixedNeededBy, /^\d{4}-\d{2}-\d{2}$/, 'a fixed priority comes with a fixed needed-by date');
const fixedSubmission = await platformWithOrders.handleUrs({
  method: 'POST', route: `/api/urs/${fixedLink.body.token}`,
  body: { clientName: 'Fixed Priority Client', service: 'Support', priority: 'normal', neededBy: '2027-03-01' },
});
assert.equal(fixedSubmission.status, 201);
const fixedOrder = (await platformWithOrders.handle({ method: 'GET', route: '/api/platform/client-orders', headers: orderHeaders, body: {} }))
  .body.orders.find((order) => order.clientName === 'Fixed Priority Client');
assert.equal(fixedOrder.priority, 'urgent', 'the priority fixed by the admin wins over the client choice');
assert.equal(fixedOrder.neededBy, fixedLinkInfo.body.fixedNeededBy, 'the date fixed by the admin wins over the client choice');
const assistLink = await platformWithOrdersAndAi.handle({ method: 'POST', route: '/api/platform/urs-links', headers: orderHeaders, body: { priority: 'high' } });
const assistInfo = await platformWithOrdersAndAi.handleUrs({ method: 'GET', route: `/api/urs/${assistLink.body.token}`, body: {} });
assert.equal(assistInfo.body.aiAssist, true, 'the form learns when AI help is available');
const assisted = await platformWithOrdersAndAi.handleUrs({
  method: 'POST', route: `/api/urs/${assistLink.body.token}/assist`,
  body: { mode: 'rephrase', fields: { service: 'Support', notes: 'need help asap', priority: 'normal', neededBy: '2027-01-01' } },
});
assert.equal(assisted.status, 200);
assert.equal(assisted.body.suggestion, 'Polished requirements text.');
assert.equal(assistantCalls[0].mode, 'rephrase');
assert.equal(assistantCalls[0].fields.priority, 'high', 'the assistant receives the fixed priority');
assert.equal(assistantCalls[0].fields.neededBy, assistInfo.body.fixedNeededBy, 'the assistant receives the fixed date');
const invalidAssistMode = await platformWithOrdersAndAi.handleUrs({ method: 'POST', route: `/api/urs/${assistLink.body.token}/assist`, body: { mode: 'other' } });
assert.equal(invalidAssistMode.status, 400);
const platformWithoutAi = createPlatformControl({
  pool: clientOrderPool, bootstrapSecret: '', ownerInviteMailer: resetMailer,
  ursAssistant: { available: false, error: 'AI assistance is not configured.', suggest: null },
});
const noAiLink = await platformWithoutAi.handle({ method: 'POST', route: '/api/platform/urs-links', headers: orderHeaders, body: {} });
const noAiAssist = await platformWithoutAi.handleUrs({ method: 'POST', route: `/api/urs/${noAiLink.body.token}/assist`, body: { mode: 'suggest', fields: {} } });
assert.equal(noAiAssist.status, 503, 'AI assistance fails closed when it is not configured');
const publicLink = await platformWithOrders.handleUrs({ method: 'GET', route: `/api/urs/${issuedLink.body.token}`, body: {} });
assert.equal(publicLink.status, 200);
assert.equal(publicLink.body.expiresAt, issuedLink.body.expiresAt);
const invalidLink = await platformWithOrders.handleUrs({ method: 'GET', route: `/api/urs/${'a'.repeat(43)}`, body: {} });
assert.equal(invalidLink.status, 404);
const eventsBeforeSubmit = clientOrderEvents.length;
const submittedUrs = await platformWithOrders.handleUrs({
  method: 'POST', route: `/api/urs/${issuedLink.body.token}`,
  body: { clientName: 'John Okello', organization: 'City Pharmacy', email: 'john@example.com', service: 'POS training', quantity: 1, priority: 'high', neededBy: '2027-02-01', notes: 'Please call first.' },
});
assert.equal(submittedUrs.status, 201);
assert.equal(clientOrderEvents.length, eventsBeforeSubmit + 2, 'a submission stores the order and closes the link');
assert.equal(deliveredOrderNotification.email, 'admin@example.com', 'the platform email is notified about new orders');
assert.equal(deliveredOrderNotification.order.clientName, 'John Okello');
const ordersAfterSubmit = await platformWithOrders.handle({ method: 'GET', route: '/api/platform/client-orders', headers: orderHeaders, body: {} });
assert.equal(ordersAfterSubmit.body.orders.some((order) => order.clientName === 'John Okello' && order.source === 'client'), true);
const reusedLink = await platformWithOrders.handleUrs({ method: 'GET', route: `/api/urs/${issuedLink.body.token}`, body: {} });
assert.equal(reusedLink.status, 410, 'a submitted link cannot be used again');
const usedLinkAssist = await platformWithOrdersAndAi.handleUrs({ method: 'POST', route: `/api/urs/${issuedLink.body.token}/assist`, body: { mode: 'rephrase', fields: {} } });
assert.equal(usedLinkAssist.status, 410, 'submitted links cannot call the assistant');
const secondLink = await platformWithOrders.handle({ method: 'POST', route: '/api/platform/urs-links', headers: orderHeaders, body: {} });
const invalidUrsOrder = await platformWithOrders.handleUrs({ method: 'POST', route: `/api/urs/${secondLink.body.token}`, body: { clientName: 'A' } });
assert.equal(invalidUrsOrder.status, 400, 'invalid client submissions are rejected');
const noDateLink = await platformWithOrders.handle({ method: 'POST', route: '/api/platform/urs-links', headers: orderHeaders, body: {} });
const noDateOrder = await platformWithOrders.handleUrs({ method: 'POST', route: `/api/urs/${noDateLink.body.token}`, body: { clientName: 'No Date', service: 'Support' } });
assert.equal(noDateOrder.status, 400, 'the needed-by date is required');
assert.match(noDateOrder.body.error, /date/i);
const honeypotLink = await platformWithOrders.handle({ method: 'POST', route: '/api/platform/urs-links', headers: orderHeaders, body: {} });
const eventsBeforeHoneypot = clientOrderEvents.length;
const honeypotResult = await platformWithOrders.handleUrs({ method: 'POST', route: `/api/urs/${honeypotLink.body.token}`, body: { clientName: 'Bot', service: 'Spam', website: 'https://spam.example' } });
assert.equal(honeypotResult.status, 201);
assert.equal(clientOrderEvents.length, eventsBeforeHoneypot, 'honeypot submissions save nothing');
const publicFormInfo = await platformWithOrders.handleUrs({ method: 'GET', route: '/api/urs/public', body: {} });
assert.equal(publicFormInfo.status, 200, 'the public requirement form is available without a one-time token');
assert.equal(publicFormInfo.body.aiAssist, false);
const eventsBeforePublic = clientOrderEvents.length;
const publicHoneypot = await platformWithOrders.handleUrs({ method: 'POST', route: '/api/urs/public', body: { clientName: 'Bot', service: 'Spam', website: 'https://spam.example' } });
assert.equal(publicHoneypot.status, 201);
assert.equal(clientOrderEvents.length, eventsBeforePublic, 'the public form keeps the honeypot');
const publicOrder = await platformWithOrders.handleUrs({
  method: 'POST', route: '/api/urs/public',
  body: { clientName: 'Public Client', organization: 'Public Clinic', email: 'public@example.com', phone: '+256 700 111222', service: 'Software enquiry', quantity: 1, priority: 'normal', neededBy: '2027-02-01', notes: 'From the website.' },
});
assert.equal(publicOrder.status, 201, 'a website visitor can submit requirements');
const publicEvent = clientOrderEvents.at(-1);
assert.equal(publicEvent.action, 'client_order_recorded');
assert.equal(publicEvent.details.source, 'website');
assert.equal(publicEvent.details.clientName, 'Public Client');
const expiredToken = 'b'.repeat(43);
clientOrderEvents.push({ action: 'urs_link_issued', details: { tokenHash: crypto.createHash('sha256').update(expiredToken).digest('hex'), expiresAt: '2020-01-01T00:00:00.000Z' } });
const expiredLink = await platformWithOrders.handleUrs({ method: 'GET', route: `/api/urs/${expiredToken}`, body: {} });
assert.equal(expiredLink.status, 410, 'expired links are refused');

const migration = await readFile(new URL('../migrations/001_platform_control.sql', import.meta.url), 'utf8');
assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
assert.match(migration, /FORCE ROW LEVEL SECURITY/);
assert.match(migration, /current_setting\('app\.tenant_id', true\)/);
assert.match(migration, /platform_auth_attempts/);
const passwordResetMigration = await readFile(new URL('../migrations/006_platform_admin_password_resets.sql', import.meta.url), 'utf8');
assert.match(passwordResetMigration, /token_hash text PRIMARY KEY/);
assert.match(passwordResetMigration, /REFERENCES platform_admins\(id\) ON DELETE CASCADE/);
const readyPasswordResetSchema = {
  table_exists: true,
  admin_index_exists: true,
  expiry_index_exists: true,
};
let migrationCheckCount = 0;
assert.equal(await ensurePlatformAdminPasswordResetSchema({
  query: async () => {
    migrationCheckCount++;
    return { rows: [readyPasswordResetSchema] };
  },
}), false, 'an existing password reset schema is not migrated again');
assert.equal(migrationCheckCount, 1, 'a ready schema only needs one check');
const migrationQueries = [];
let migratedPasswordResetSchema = false;
assert.equal(await ensurePlatformAdminPasswordResetSchema({
  query: async (sql) => {
    migrationQueries.push(sql);
    if (sql.startsWith('SELECT')) {
      return {
        rows: [migratedPasswordResetSchema ? readyPasswordResetSchema : {
          table_exists: false,
          admin_index_exists: false,
          expiry_index_exists: false,
        }],
      };
    }
    migratedPasswordResetSchema = sql.includes('CREATE TABLE IF NOT EXISTS platform_admin_password_resets')
      && sql.includes('platform_admin_password_resets_admin_idx')
      && sql.includes('platform_admin_password_resets_expiry_idx');
    return { rows: [] };
  },
}), true, 'the missing reset schema is created and verified');
assert.equal(migrationQueries.length, 3, 'migration checks both before and after the schema change');
await assert.rejects(ensurePlatformAdminPasswordResetSchema({
  query: async () => ({
    rows: [{
      table_exists: false,
      admin_index_exists: false,
      expiry_index_exists: false,
    }],
  }),
}), /still missing after migration/, 'a migration that does not create its schema is reported as a failure');
const businessMigration = await readFile(new URL('../migrations/002_tenant_business_records.sql', import.meta.url), 'utf8');
assert.match(businessMigration, /record_id TYPE text USING record_id::text/);
assert.match(businessMigration, /PRIMARY KEY \(tenant_id, record_type, record_id\)/);
assert.match(businessMigration, /jsonb_typeof\(data\) = 'object'/);
assert.match(businessMigration, /FORCE ROW LEVEL SECURITY/);
assert.match(businessMigration, /current_setting\('app\.tenant_id', true\)/);
const categoryMigration = await readFile(new URL('../migrations/004_tenant_category_uniqueness.sql', import.meta.url), 'utf8');
assert.match(categoryMigration, /tenant_id,[\s\S]*lower\(regexp_replace/);
assert.match(categoryMigration, /WHERE record_type = 'categories'/);
function createPharmacyIdMigrationPool(tenants, { failUpdate = false, skipUpdate = false } = {}) {
  let connectCalls = 0;
  let releaseCalls = 0;
  const queries = [];
  const isShortId = (pharmacyId) => /^[A-Z]{3}-[0-9]{4,}$/.test(pharmacyId || '');
  const pool = {
    query: async (sql) => {
      queries.push({ scope: 'pool', sql, params: [] });
      if (sql.includes('pending_count')) {
        return { rows: [{ pending_count: tenants.filter((tenant) => !isShortId(tenant.pharmacy_id)).length }] };
      }
      throw new Error(`Unexpected migration pool query: ${sql}`);
    },
    connect: async () => {
      connectCalls += 1;
      return {
        query: async (sql, params = []) => {
          queries.push({ scope: 'client', sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
          if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
          if (sql.startsWith('SELECT id, name, pharmacy_id')) {
            return {
              rows: [...tenants]
                .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
                .map((tenant) => ({ id: tenant.id, name: tenant.name, pharmacy_id: tenant.pharmacy_id })),
              rowCount: tenants.length,
            };
          }
          if (sql.startsWith('UPDATE pharmacy_tenants SET pharmacy_id')) {
            if (failUpdate) throw new Error('update failed');
            if (!skipUpdate) {
              const tenant = tenants.find((item) => item.id === params[1]);
              if (tenant) tenant.pharmacy_id = params[0];
            }
            return { rows: [], rowCount: skipUpdate ? 0 : 1 };
          }
          throw new Error(`Unexpected migration client query: ${sql}`);
        },
        release: () => { releaseCalls += 1; },
      };
    },
  };
  return {
    pool,
    queries,
    get connectCalls() { return connectCalls; },
    get releaseCalls() { return releaseCalls; },
  };
}

const readyPharmacyIdPool = createPharmacyIdMigrationPool([
  { id: 'a', name: 'Eclat Pharmacy Ltd', pharmacy_id: 'EPL-0001', created_at: '2026-01-01' },
  { id: 'b', name: 'Northside Pharmacy', pharmacy_id: 'NPO-0002', created_at: '2026-01-02' },
]);
assert.equal(await ensurePharmacyIdSchema(readyPharmacyIdPool.pool), false, 'tenants that already have short pharmacy IDs are not migrated again');
assert.equal(readyPharmacyIdPool.connectCalls, 0, 'a ready pharmacy ID migration only checks for legacy rows');

const legacyPharmacyIdPool = createPharmacyIdMigrationPool([
  { id: 'a', name: 'Zebra Late Pharmacy', pharmacy_id: 'PH-AAAAAAAAAAAAAAAA', created_at: '2026-03-01' },
  { id: 'b', name: 'Eclat Pharmacy Ltd', pharmacy_id: 'PH-BBBBBBBBBBBBBBBB', created_at: '2026-01-01' },
  { id: 'c', name: 'Northside Pharmacy', pharmacy_id: 'PH-CCCCCCCCCCCCCCCC', created_at: '2026-02-01' },
  { id: 'd', name: 'Existing Short Pharmacy', pharmacy_id: 'EXS-0005', created_at: '2025-12-01' },
]);
assert.equal(await ensurePharmacyIdSchema(legacyPharmacyIdPool.pool), true, 'legacy PH-... tenants are migrated to short IDs');
const legacyUpdates = legacyPharmacyIdPool.queries.filter(({ sql }) => sql.startsWith('UPDATE pharmacy_tenants SET pharmacy_id'));
assert.deepEqual(
  legacyUpdates.map(({ params }) => params),
  [['EPL-0006', 'b'], ['NPO-0007', 'c'], ['ZLP-0008', 'a']],
  'legacy tenants are numbered in creation order above existing short IDs',
);
const migrationSql = legacyPharmacyIdPool.queries.map(({ sql }) => sql);
const migrationLockIndex = migrationSql.findIndex((sql) => sql.includes('pg_advisory_xact_lock'));
const migrationSelectIndex = migrationSql.findIndex((sql) => sql.startsWith('SELECT id, name, pharmacy_id'));
const migrationFirstUpdateIndex = migrationSql.findIndex((sql) => sql.startsWith('UPDATE pharmacy_tenants SET pharmacy_id'));
assert.ok(migrationSql.indexOf('BEGIN') < migrationLockIndex
  && migrationLockIndex < migrationSelectIndex
  && migrationSelectIndex < migrationFirstUpdateIndex
  && migrationFirstUpdateIndex < migrationSql.indexOf('COMMIT'),
'the migration locks number assignment before reading and updating tenants in one transaction');
assert.equal(legacyPharmacyIdPool.queries[migrationLockIndex].params[0], PHARMACY_ID_NUMBER_LOCK,
  'migration and registration share the same numbering lock');
assert.equal(legacyPharmacyIdPool.releaseCalls, 1);
assert.equal(await ensurePharmacyIdSchema(legacyPharmacyIdPool.pool), false, 'migrated tenants are not reassigned on the next startup');
assert.equal(legacyPharmacyIdPool.connectCalls, 1);

const failingPharmacyIdPool = createPharmacyIdMigrationPool([
  { id: 'a', name: 'Eclat Pharmacy Ltd', pharmacy_id: 'PH-AAAAAAAAAAAAAAAA', created_at: '2026-01-01' },
], { failUpdate: true });
await assert.rejects(ensurePharmacyIdSchema(failingPharmacyIdPool.pool), /update failed/);
assert.ok(failingPharmacyIdPool.queries.some(({ sql }) => sql === 'ROLLBACK'), 'a failed short pharmacy ID migration rolls back');
assert.equal(failingPharmacyIdPool.releaseCalls, 1);

const incompletePharmacyIdPool = createPharmacyIdMigrationPool([
  { id: 'a', name: 'Eclat Pharmacy Ltd', pharmacy_id: 'PH-AAAAAAAAAAAAAAAA', created_at: '2026-01-01' },
], { skipUpdate: true });
await assert.rejects(ensurePharmacyIdSchema(incompletePharmacyIdPool.pool), /still do not have a short pharmacy ID/,
  'a migration that leaves legacy IDs in place is reported as a failure');
assert.equal(incompletePharmacyIdPool.releaseCalls, 1);

const subscriptionPlanQueries = [];
let subscriptionPlanRows = 2;
const subscriptionPlanPool = {
  query: async (sql, params = []) => {
    subscriptionPlanQueries.push({ sql, params });
    return { rows: [], rowCount: subscriptionPlanRows };
  },
};
assert.equal(await ensureSubscriptionPlanSchema(subscriptionPlanPool), true,
  'legacy package codes are consolidated into the Complete package at startup');
assert.deepEqual(subscriptionPlanQueries[0].params, ['complete', 'trial']);
assert.match(subscriptionPlanQueries[0].sql, /^UPDATE pharmacy_tenants/);
assert.doesNotMatch(subscriptionPlanQueries[0].sql, /\b(ALTER|CREATE|DROP)\b/i,
  'package consolidation needs only ordinary row updates');
subscriptionPlanRows = 0;
assert.equal(await ensureSubscriptionPlanSchema(subscriptionPlanPool), false,
  'tenants already on Trial or Complete are not updated again');

const DAY = 24 * 60 * 60 * 1000;
const reminderNow = new Date('2026-12-23T09:00:00.000Z');
const fromNow = (ms) => new Date(reminderNow.getTime() + ms).toISOString();
const reminderTenants = [
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Eclat Pharmacy Ltd', pharmacy_id: 'EPL-0001', status: 'active', plan_code: 'complete', subscription_status: 'active', subscription_expires_at: fromNow(6 * DAY), owner_email: 'owner@example.com', owner_display_name: 'Nancy Owner' },
  { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Expiry Pharmacy', pharmacy_id: 'EXP-0002', status: 'active', plan_code: 'complete', subscription_status: 'active', subscription_expires_at: fromNow(12 * 60 * 60 * 1000), owner_email: 'expiry@example.com', owner_display_name: 'Expiry Owner' },
  { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Expired Pharmacy', pharmacy_id: 'EXP-0003', status: 'active', plan_code: 'complete', subscription_status: 'active', subscription_expires_at: fromNow(-60 * 60 * 1000), owner_email: 'expired@example.com', owner_display_name: 'Expired Owner' },
];
const reminderEvents = [];
const reminderMails = [];
let autoSuspendSetting = null;
const reminderQueries = [];
const reminderPool = {
  query: async (sql, params = []) => {
    reminderQueries.push({ sql, params });
    if (sql.startsWith('SELECT action, details')) {
      return {
        rows: autoSuspendSetting === null
          ? []
          : [{ action: 'platform_setting_saved', details: { key: params[0], value: autoSuspendSetting ? 'true' : 'false' } }],
        rowCount: autoSuspendSetting === null ? 0 : 1,
      };
    }
    if (sql.startsWith('SELECT t.id, t.pharmacy_id')) return { rows: reminderTenants, rowCount: reminderTenants.length };
    if (sql.startsWith('SELECT tenant_id, action, details')) {
      return {
        rows: reminderEvents
          .filter((event) => params[0].includes(event.tenant_id) && params[1].includes(event.action))
          .map(({ tenant_id, action, details }) => ({ tenant_id, action, details })),
        rowCount: reminderEvents.length,
      };
    }
    if (sql.startsWith('SELECT email FROM platform_admins')) return { rows: [{ email: 'admin@example.com' }], rowCount: 1 };
    if (sql.startsWith('INSERT INTO platform_activity')) {
      reminderEvents.push({ tenant_id: params[0], action: params[1], details: JSON.parse(params[2]) });
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected reminder pool query: ${sql}`);
  },
  connect: async () => ({
    query: async (sql, params = []) => {
      reminderQueries.push({ sql, params });
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }], rowCount: 1 };
      if (sql.includes('pg_advisory_unlock')) return { rows: [{}], rowCount: 1 };
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.startsWith('UPDATE pharmacy_tenants')) {
        const tenant = reminderTenants.find((item) => item.id === params[0] && item.status === 'active');
        if (!tenant) return { rows: [], rowCount: 0 };
        tenant.status = 'suspended';
        tenant.subscription_status = 'expired';
        return { rows: [{ id: tenant.id }], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM tenant_owner_sessions')) return { rows: [], rowCount: 1 };
      if (sql.startsWith('INSERT INTO platform_activity')) {
        reminderEvents.push({ tenant_id: params[0], action: params[1], details: JSON.parse(params[2]) });
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected reminder transaction query: ${sql}`);
    },
    release: () => undefined,
  }),
};
const reminderMailer = {
  sendSubscriptionReminder: async (message) => { reminderMails.push({ kind: 'owner', ...message }); },
  sendSubscriptionExpiryNotice: async (message) => { reminderMails.push({ kind: 'admin', ...message }); },
};
const reminderLogger = { warn: () => undefined, error: () => undefined };
const reminderService = createSubscriptionReminderService({
  pool: reminderPool,
  mailer: reminderMailer,
  logger: reminderLogger,
  now: () => reminderNow,
});
const firstReminderRun = await reminderService.run();
assert.equal(firstReminderRun.remindersSent, 2, 'owners are reminded inside the 7-day and 1-day windows');
assert.equal(firstReminderRun.expiryNoticesSent, 2, 'admins are notified for tenants on expiry day and already expired');
assert.equal(firstReminderRun.autoSuspended, 0, 'nothing is suspended while the automatic setting is off');
const ownerReminder = reminderMails.find((mail) => mail.kind === 'owner' && mail.email === 'owner@example.com');
assert.ok(ownerReminder, 'the owner reminder goes to the tenant owner');
assert.equal(ownerReminder.pharmacyId, 'EPL-0001');
assert.equal(ownerReminder.daysLeft, 6);
const expiryNotice = reminderMails.find((mail) => mail.kind === 'admin' && mail.pharmacyName === 'Expiry Pharmacy');
assert.equal(expiryNotice.email, 'admin@example.com', 'the expiry notice goes to active platform admins');
assert.equal(expiryNotice.autoSuspend, false);
assert.equal(reminderTenants[2].status, 'active', 'an expired tenant is kept active for manual review by default');

const mailCountAfterFirstRun = reminderMails.length;
const secondReminderRun = await reminderService.run();
assert.deepEqual(
  { remindersSent: secondReminderRun.remindersSent, expiryNoticesSent: secondReminderRun.expiryNoticesSent, autoSuspended: secondReminderRun.autoSuspended },
  { remindersSent: 0, expiryNoticesSent: 0, autoSuspended: 0 },
  'a second run does not repeat reminders or expiry notices for the same expiry date',
);
assert.equal(reminderMails.length, mailCountAfterFirstRun);

autoSuspendSetting = true;
assert.equal(await readAutoSuspendSetting(reminderPool), true, 'the automatic suspension setting is read from the latest platform setting event');
const autoSuspendRun = await reminderService.run();
assert.equal(autoSuspendRun.autoSuspended, 1, 'an expired tenant is suspended when automatic suspension is enabled');
assert.equal(reminderTenants[2].status, 'suspended');
assert.equal(reminderTenants[2].subscription_status, 'expired');
assert.ok(reminderEvents.some((event) => event.tenant_id === reminderTenants[2].id && event.action === 'tenant_auto_suspended'),
  'automatic suspension is recorded in platform activity');
assert.ok(reminderQueries.some(({ sql }) => sql.startsWith('DELETE FROM tenant_owner_sessions')),
  'automatic suspension signs out owner sessions');
const afterAutoSuspend = await reminderService.run();
assert.equal(afterAutoSuspend.autoSuspended, 0, 'an already suspended tenant is not suspended again');

reminderTenants[0].subscription_expires_at = fromNow(30 * DAY);
const renewedRun = await reminderService.run();
assert.equal(renewedRun.remindersSent, 0, 'a renewed subscription far from expiry gets no reminder');
reminderTenants[0].subscription_expires_at = fromNow(2 * DAY);
const renewedSoonRun = await reminderService.run();
assert.equal(renewedSoonRun.remindersSent, 1, 'a new expiry date starts a new reminder sequence');
assert.equal(reminderMails.filter((mail) => mail.kind === 'owner' && mail.email === 'owner@example.com').length, 2);

autoSuspendSetting = false;
assert.equal(await readAutoSuspendSetting(reminderPool), false);
autoSuspendSetting = null;
assert.equal(await readAutoSuspendSetting(reminderPool, true), true, 'the fallback applies when no setting has been saved');

assert.deepEqual(
  cleanTenantSettingsPatch({
    edition: 'both',
    wholesale_enabled: true,
    hide_owner_account: false,
    hide_efris: true,
    session_timeout_minutes: 99999,
    efris_branch_id: '  BR-1  ',
    not_a_setting: 'ignored',
  }),
  { edition: 'both', wholesale_enabled: true, hide_owner_account: false, hide_efris: true, session_timeout_minutes: 1440, efris_branch_id: 'BR-1' },
  'tenant settings accept only known keys and normalize values',
);
assert.deepEqual(cleanTenantSettingsPatch({ edition: 'invalid', session_timeout_minutes: 'abc' }), {},
  'invalid edition and timeout values are dropped');
assert.deepEqual(cleanTenantSettingsPatch({ edition: null, efris_branch_id: '' }), { edition: null, efris_branch_id: null },
  'clearing a setting stores null');

const activityQueries = [];
const activityPool = {
  query: async (sql, params = []) => {
    activityQueries.push({ sql, params });
    if (sql.includes('FROM platform_admin_sessions')) return { rows: [{ id: 'admin-1', email: 'admin@example.com' }] };
    if (sql.startsWith('SELECT id, action, tenant_id, created_at')) {
      return { rows: [{ id: 5, action: 'tenant_created', tenant_id: null, created_at: '2026-12-23T09:00:00.000Z' }], rowCount: 1 };
    }
    if (sql.startsWith('DELETE FROM platform_activity')) return { rows: [{ id: 5 }], rowCount: 1 };
    throw new Error(`Unexpected activity pool query: ${sql}`);
  },
};
const platformWithActivity = createPlatformControl({ pool: activityPool, bootstrapSecret: '', ownerInviteMailer: null });
const listedActivity = await platformWithActivity.handle({ method: 'GET', route: '/api/platform/activity', headers: tenantCreateHeaders });
assert.equal(listedActivity.status, 200);
assert.equal(listedActivity.body.activity[0].id, 5);
const listedQuery = activityQueries.find(({ sql }) => sql.startsWith('SELECT id, action, tenant_id, created_at'));
assert.deepEqual(listedQuery.params[0], ['platform_setting_saved', 'platform_setting_removed', 'client_order_recorded', 'client_order_updated', 'tenant_staff_session', 'tenant_staff_session_revoked'],
  'the activity list hides functional setting, order and staff-session events');
const deletedActivity = await platformWithActivity.handle({ method: 'DELETE', route: '/api/platform/activity', headers: tenantCreateHeaders, body: { ids: [5, 'bad'] } });
assert.equal(deletedActivity.status, 200);
assert.equal(deletedActivity.body.deleted, 1);
const deleteQuery = activityQueries.find(({ sql }) => sql.startsWith('DELETE FROM platform_activity'));
assert.deepEqual(deleteQuery.params[0], [5], 'only valid activity IDs are deleted');
for (const protectedAction of ['platform_setting_saved', 'client_order_recorded', 'subscription_reminder_sent', 'subscription_expiry_notified']) {
  assert.ok(deleteQuery.params[1].includes(protectedAction), `${protectedAction} records are protected from deletion`);
}
const deletedAll = await platformWithActivity.handle({ method: 'DELETE', route: '/api/platform/activity', headers: tenantCreateHeaders, body: { all: true } });
assert.equal(deletedAll.status, 200);
assert.deepEqual(activityQueries.filter(({ sql }) => sql.startsWith('DELETE FROM platform_activity')).at(-1).params[0], [],
  'delete all uses an empty ID list with the all flag');
const missingActivitySelection = await platformWithActivity.handle({ method: 'DELETE', route: '/api/platform/activity', headers: tenantCreateHeaders, body: {} });
assert.equal(missingActivitySelection.status, 400);
console.log('PASS platform control: tenant membership isolation, scoped tenant-record storage contracts, independent platform auth, short pharmacy IDs, and RLS migrations.');
