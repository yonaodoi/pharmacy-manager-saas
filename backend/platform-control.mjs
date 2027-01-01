import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseDeployHook } from './release-publisher.mjs';
import { createUrsAssistant } from './urs-assistant.mjs';
import { formatPharmacyId, normalizePharmacyPrefix, pharmacyPrefixFromName, PHARMACY_ID_NUMBER_LOCK } from './pharmacy-ids.mjs';
import { normalizeSubscriptionPlan } from './subscription-plans.mjs';
import { readAutoSuspendSetting, SUBSCRIPTION_AUTO_SUSPEND_SETTING_KEY } from './subscription-reminders.mjs';
import { readTenantAdminSettings, updateTenantAdminSettings, updateTenantProfileAccess } from './tenant-admin-settings.mjs';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const HIDDEN_ACTIVITY_ACTIONS = ['platform_setting_saved', 'platform_setting_removed', 'client_order_recorded', 'client_order_updated', 'tenant_staff_session', 'tenant_staff_session_revoked'];
// Records that back live settings, orders or reminder de-duplication cannot be deleted from the activity view.
const PROTECTED_ACTIVITY_ACTIONS = [...HIDDEN_ACTIVITY_ACTIONS, 'subscription_reminder_sent', 'subscription_expiry_notified'];
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const safeEqual = (left, right) => {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const passwordHash = (password, salt = crypto.randomBytes(16).toString('hex')) => ({
  salt,
  hash: crypto.scryptSync(password, salt, 64).toString('hex'),
});
const passwordMatches = (password, salt, expected) => {
  if (!salt || !expected || typeof password !== 'string') return false;
  return safeEqual(passwordHash(password, salt).hash, expected);
};
const normalizeEmail = (email) => String(email || '').trim().toLowerCase();
const validEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
const validSlug = (slug) => /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])$/.test(slug);

const SUBSCRIPTION_PERIODS = ['weekly', 'monthly', 'bimonthly', 'quarterly', 'biannually', 'annually', 'biennially'];
const CLIENT_ORDER_STATUSES = ['new', 'in_progress', 'completed', 'cancelled'];
const CLIENT_ORDER_PRIORITIES = ['normal', 'high', 'urgent'];
const CLIENT_ORDER_EVENTS = ['client_order_recorded', 'client_order_updated'];
const PRIORITY_DAYS = { normal: 14, high: 7, urgent: 2 };
const URS_LINK_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const URS_LINK_EVENTS = ['urs_link_issued', 'urs_link_used'];
// Accept older 43-char links and shorter new links.
const URS_TOKEN = /^[A-Za-z0-9_-]{22,64}$/;
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
  && !Number.isNaN(new Date(`${value}T00:00:00`).getTime());
function suggestedNeededBy(priority, from = new Date()) {
  const date = new Date(from);
  date.setDate(date.getDate() + (PRIORITY_DAYS[priority] || PRIORITY_DAYS.normal));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
const orderText = (value, max) => String(value ?? '').trim().slice(0, max);
const validPhone = (value) => /^[+0-9()\s.-]{7,30}$/.test(value);

function validateClientOrder(input, existing = null) {
  const merged = { ...(existing || {}), ...(input && typeof input === 'object' && !Array.isArray(input) ? input : {}) };
  const clientName = orderText(merged.clientName, 120);
  if (clientName.length < 2) return { error: 'Enter the client contact name.' };
  const organization = orderText(merged.organization, 160);
  const email = normalizeEmail(merged.email);
  if (email && !validEmail(email)) return { error: 'Enter a valid client email address.' };
  const phone = orderText(merged.phone, 30);
  if (phone && !validPhone(phone)) return { error: 'Enter a valid client phone number.' };
  const service = orderText(merged.service, 200);
  if (service.length < 2) return { error: 'Describe the product or service the client is ordering.' };
  const quantity = Number(merged.quantity ?? 1);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) {
    return { error: 'Quantity must be a whole number from 1 to 100,000.' };
  }
  const priority = CLIENT_ORDER_PRIORITIES.includes(merged.priority) ? merged.priority : 'normal';
  if (merged.priority && !CLIENT_ORDER_PRIORITIES.includes(merged.priority)) return { error: 'Choose a valid order priority.' };
  const status = CLIENT_ORDER_STATUSES.includes(merged.status) ? merged.status : 'new';
  if (merged.status && !CLIENT_ORDER_STATUSES.includes(merged.status)) return { error: 'Choose a valid order status.' };
  const neededBy = merged.neededBy ? String(merged.neededBy).slice(0, 10) : '';
  if (!neededBy && !existing) return { error: 'Choose the date you need it by.' };
  if (neededBy && (!/^\d{4}-\d{2}-\d{2}$/.test(neededBy)
    || Number.isNaN(new Date(`${neededBy}T00:00:00`).getTime()))) {
    return { error: 'Enter a valid needed-by date.' };
  }
  const notes = orderText(merged.notes, 2000);
  return { order: { clientName, organization, email, phone, service, quantity, priority, status, neededBy, notes } };
}

function apiError(status, message, code) {
  return { status, body: { error: message, ...(code ? { code } : {}) } };
}

const ALERT_THRESHOLD_PERCENT = 50;
const ALERT_COOLDOWN_MS = 30 * 60 * 1000;
const lastSystemAlertAt = new Map(); // key -> timestamp

function roundPct(value) {
  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.round(value * 10) / 10);
}

function diskMetrics() {
  const paths = [process.env.PHARMACY_DATA_DIR, process.cwd()].filter(Boolean);
  for (const target of paths) {
    try {
      if (typeof fs.statfsSync !== 'function') break;
      const stat = fs.statfsSync(target);
      const total = Number(stat.blocks) * Number(stat.bsize);
      const free = Number(stat.bavail) * Number(stat.bsize);
      if (!Number.isFinite(total) || total <= 0) continue;
      const used = Math.max(0, total - free);
      return { path: target, totalBytes: total, freeBytes: free, usedBytes: used, usedPercent: roundPct((used / total) * 100) };
    } catch { /* try next */ }
  }
  return { path: paths[0] || null, totalBytes: null, freeBytes: null, usedBytes: null, usedPercent: null, note: 'Disk usage unavailable on this host.' };
}

async function dbMetrics(pool) {
  try {
    const [size, conns, max, version] = await Promise.all([
      pool.query(`SELECT pg_database_size(current_database())::bigint AS bytes, current_database() AS name`),
      pool.query(`SELECT count(*)::int AS count FROM pg_stat_activity`),
      pool.query(`SELECT setting::int AS max FROM pg_settings WHERE name = 'max_connections'`),
      pool.query(`SHOW server_version`),
    ]);
    const usedBytes = Number(size.rows[0]?.bytes || 0);
    const connections = Number(conns.rows[0]?.count || 0);
    const maxConnections = Number(max.rows[0]?.max || 0);
    return {
      name: size.rows[0]?.name || null,
      version: version.rows?.[0]?.server_version || null,
      sizeBytes: usedBytes,
      connections,
      maxConnections,
      connectionsPercent: maxConnections > 0 ? roundPct((connections / maxConnections) * 100) : null,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function serviceMetrics() {
  const mem = process.memoryUsage();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const systemUsed = Math.max(0, totalMem - freeMem);
  // Render web service limit is 512MB on Starter; allow env override for accuracy.
  const limitMb = Number(process.env.WEB_MEMORY_LIMIT_MB || 512);
  const limitBytes = Number.isFinite(limitMb) && limitMb > 0 ? limitMb * 1024 * 1024 : null;
  return {
    uptimeSeconds: Math.round(process.uptime()),
    nodeVersion: process.version,
    platform: process.platform,
    rssBytes: mem.rss,
    heapUsedBytes: mem.heapUsed,
    heapTotalBytes: mem.heapTotal,
    systemTotalBytes: totalMem,
    systemFreeBytes: freeMem,
    systemUsedPercent: totalMem > 0 ? roundPct((systemUsed / totalMem) * 100) : null,
    memoryLimitBytes: limitBytes,
    memoryUsedPercent: limitBytes ? roundPct((mem.rss / limitBytes) * 100) : null,
    loadAverage: os.loadavg?.() || [],
    cpuCount: os.cpus()?.length || null,
  };
}

function collectAlerts({ service, disk, db }) {
  const alerts = [];
  if (Number.isFinite(service.memoryUsedPercent) && service.memoryUsedPercent >= ALERT_THRESHOLD_PERCENT) {
    alerts.push({ kind: 'web_memory', message: `Web service memory is at ${service.memoryUsedPercent}% of the configured ${Math.round((service.memoryLimitBytes || 0) / 1024 / 1024)} MB limit.` });
  }
  if (Number.isFinite(disk.usedPercent) && disk.usedPercent >= ALERT_THRESHOLD_PERCENT) {
    alerts.push({ kind: 'disk', message: `Disk usage is at ${disk.usedPercent}% (${disk.path || 'data disk'}).` });
  }
  if (Number.isFinite(db.connectionsPercent) && db.connectionsPercent >= ALERT_THRESHOLD_PERCENT) {
    alerts.push({ kind: 'db_connections', message: `Database connections are at ${db.connectionsPercent}% (${db.connections}/${db.maxConnections}).` });
  }
  return alerts;
}

export function createTenantScope({ findMembership }) {
  return async function resolveTenantContext({ principal, requestedTenantId }) {
    if (!principal?.id || typeof findMembership !== 'function') throw new Error('Authenticated tenant membership is required.');
    const membership = await findMembership(principal.id, requestedTenantId || null);
    if (!membership || membership.user_id !== principal.id
      || (requestedTenantId && membership.tenant_id !== requestedTenantId)
      || membership.status !== 'active' || membership.tenant_status !== 'active') {
      throw new Error('No active tenant membership is available.');
    }
    return Object.freeze({ tenantId: membership.tenant_id, userId: principal.id, role: membership.role });
  };
}

export async function withTenantTransaction(pool, context, operation) {
  if (!context?.tenantId || !context?.userId || typeof operation !== 'function') {
    throw new Error('Tenant context is required.');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [context.tenantId]);
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function createPlatformControl({ pool, bootstrapSecret, ownerInviteMailer, releasePublisher = null, ursAssistant = null, backupDir = '', googleDriveBackup = null }) {
  const assistant = ursAssistant || createUrsAssistant();
  const assistantUsage = new Map();
  const ASSISTANT_LIMIT = 20;
  const ASSISTANT_WINDOW_MS = 60 * 60 * 1000;
  const PUBLIC_URS_LIMIT = 5;
  const publicUrsUsage = new Map();
  const readAdmin = async (headers) => {
    const token = String(headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return null;
    const result = await pool.query(
      `SELECT a.id, a.email
       FROM platform_admin_sessions s
       JOIN platform_admins a ON a.id = s.admin_id
       WHERE s.token_hash = $1 AND s.expires_at > now() AND a.active = true`,
      [hashToken(token)],
    );
    return result.rows[0] || null;
  };

  const audit = (client, adminId, action, tenantId = null, details = {}) => client.query(
    `INSERT INTO platform_activity (admin_id, tenant_id, action, details)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [adminId, tenantId, action, JSON.stringify(details)],
  );
  const transaction = async (operation) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally { client.release(); }
  };

  const issueSession = async (adminId) => {
    const token = crypto.randomBytes(32).toString('base64url');
    await pool.query(
      `INSERT INTO platform_admin_sessions (token_hash, admin_id, expires_at)
       VALUES ($1, $2, now() + ($3 * interval '1 millisecond'))`,
      [hashToken(token), adminId, SESSION_TTL_MS],
    );
    return token;
  };

  const DEPLOY_HOOK_SETTING_KEY = 'render_deploy_hook_url';
  const SETTING_EVENTS = {
    saved: 'platform_setting_saved',
    removed: 'platform_setting_removed',
  };
  // Platform-wide settings are stored as append-only events in platform_activity,
  // so connecting a deploy hook works without extra database tables or owner-run
  // migrations. Setting events are kept out of the dashboard activity feed and
  // their details (which may hold secret URLs) are never returned to browsers.
  const readStoredDeployHook = async () => {
    try {
      const result = await pool.query(
        `SELECT action, details
         FROM platform_activity
         WHERE action IN ($1, $2) AND details->>'key' = $3
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [SETTING_EVENTS.saved, SETTING_EVENTS.removed, DEPLOY_HOOK_SETTING_KEY],
      );
      const row = result.rows?.[0];
      if (!row || row.action !== SETTING_EVENTS.saved) return '';
      return String(row.details?.value || '').trim();
    } catch {
      // Release details remain available even if settings cannot be read.
      return '';
    }
  };
  const recordDeployHookSetting = async (adminId, action, value = null) => transaction(async (client) => {
    const details = value === null
      ? { key: DEPLOY_HOOK_SETTING_KEY }
      : { key: DEPLOY_HOOK_SETTING_KEY, value };
    await client.query(
      `INSERT INTO platform_activity (admin_id, action, details)
       VALUES ($1, $2, $3::jsonb)`,
      [adminId, action, JSON.stringify(details)],
    );
    await audit(
      client,
      adminId,
      value === null ? 'release_deploy_hook_removed' : 'release_deploy_hook_connected',
      null,
      { source: 'platform' },
    );
  });

  // Nayotec client orders (the URS intake form) are also append-only events in
  // platform_activity: each event holds the latest full snapshot of one order, so the
  // newest event per order ID is the current state. No extra table or migration is needed.
  const readClientOrders = async () => {
    const result = await pool.query(
      `SELECT DISTINCT ON (details->>'id') details
       FROM platform_activity
       WHERE action = ANY($1::text[])
       ORDER BY details->>'id', created_at DESC, id DESC`,
      [CLIENT_ORDER_EVENTS],
    );
    return result.rows
      .map((row) => row.details)
      .filter((order) => order && order.id)
      .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
  };

  // One-time URS form links are activity events too: only the SHA-256 hash of the
  // link token is stored, and a used or expired link stops accepting submissions.
  const readUrsLink = async (tokenHash) => {
    const result = await pool.query(
      `SELECT action, details
       FROM platform_activity
       WHERE action IN ($1, $2) AND details->>'tokenHash' = $3
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [URS_LINK_EVENTS[0], URS_LINK_EVENTS[1], tokenHash],
    );
    return result.rows?.[0] || null;
  };

  const ursLinkState = async (token) => {
    if (!URS_TOKEN.test(String(token || ''))) return { status: 404, error: 'This form link is not valid.' };
    const row = await readUrsLink(hashToken(token));
    if (!row) return { status: 404, error: 'This form link is not valid.' };
    if (row.action === URS_LINK_EVENTS[1]) return { status: 410, error: 'This form was already submitted.' };
    if (!row.details?.expiresAt || new Date(row.details.expiresAt).getTime() <= Date.now()) {
      return { status: 410, error: 'This form link has expired. Ask Nayotec Solutions for a new link.' };
    }
    return { status: 200, row };
  };

  const emailPlatformAdmins = async (compose) => {
    try {
      const result = await pool.query('SELECT email FROM platform_admins WHERE active = true');
      const emails = result.rows.map((row) => row.email).filter(Boolean);
      await Promise.allSettled(emails.map((email) => compose(email)));
    } catch (error) {
      // A notification failure never blocks the action that triggered it.
      console.error('Platform email notification failed:', error.message);
    }
  };

  const handleUrs = async ({ method, route, body }) => {
    if (!pool) return apiError(503, 'Client order intake is not configured.');
    if (route === '/api/urs/public') {
      if (method === 'GET') return { status: 200, body: { ok: true, expiresAt: null, fixedPriority: null, fixedNeededBy: null, aiAssist: false } };
      if (method !== 'POST') return apiError(405, 'Use GET or POST with the requirement form.');
      try {
        const source = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
        if (String(source.website || '').trim()) return { status: 201, body: { ok: true } };
        const key = hashToken(`${String(source.email || '').trim().toLowerCase()}|${String(source.phone || '').trim()}`);
        const now = Date.now();
        const recent = (publicUrsUsage.get(key) || []).filter((time) => now - time < ASSISTANT_WINDOW_MS);
        if (recent.length >= PUBLIC_URS_LIMIT) return apiError(429, 'Too many requests. Try again later.');
        publicUrsUsage.set(key, [...recent, now]);
        const validated = validateClientOrder(source);
        if (validated.error) return apiError(400, validated.error);
        const timestamp = new Date().toISOString();
        const order = {
          ...validated.order,
          id: crypto.randomUUID(),
          status: 'new',
          source: 'website',
          createdAt: timestamp,
          updatedAt: timestamp,
          createdBy: null,
          updatedBy: null,
        };
        await transaction(async (client) => {
          await client.query(
            `INSERT INTO platform_activity (admin_id, action, details) VALUES ($1, $2, $3::jsonb)`,
            [null, CLIENT_ORDER_EVENTS[0], JSON.stringify(order)],
          );
        });
        if (ownerInviteMailer?.sendOrderNotification) {
          await emailPlatformAdmins((adminEmail) => ownerInviteMailer.sendOrderNotification({ email: adminEmail, order }));
        }
        return { status: 201, body: { ok: true } };
      } catch (error) {
        console.error('Public requirement submission failed:', error.message);
        return apiError(500, 'The request could not be submitted. Please try again.');
      }
    }
    const match = /^\/api\/urs\/([A-Za-z0-9_-]{22,64})(\/assist)?$/.exec(route);
    if (!match) return apiError(404, 'Client order route not found.');
    try {
      const state = await ursLinkState(match[1]);
      if (state.status !== 200) return apiError(state.status, state.error);
      const fixedPriority = CLIENT_ORDER_PRIORITIES.includes(state.row.details.fixedPriority) ? state.row.details.fixedPriority : null;
      const fixedNeededBy = fixedPriority
        ? (isDay(state.row.details.fixedNeededBy) ? state.row.details.fixedNeededBy : suggestedNeededBy(fixedPriority))
        : null;
      if (match[2]) {
        if (method !== 'POST') return apiError(405, 'Use POST for AI assistance.');
        if (!assistant.available) return apiError(503, assistant.error);
        const request = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
        const mode = request.mode === 'rephrase' ? 'rephrase' : request.mode === 'suggest' ? 'suggest' : '';
        if (!mode) return apiError(400, 'Choose whether to suggest or rephrase the requirements.');
        const key = hashToken(match[1]);
        const now = Date.now();
        const recent = (assistantUsage.get(key) || []).filter((time) => now - time < ASSISTANT_WINDOW_MS);
        if (recent.length >= ASSISTANT_LIMIT) return apiError(429, 'Too many AI requests for this link. Try again later.');
        assistantUsage.set(key, [...recent, now]);
        try {
          const fields = fixedPriority ? { ...request.fields, priority: fixedPriority, neededBy: fixedNeededBy } : request.fields;
          const suggestion = await assistant.suggest({ mode, fields });
          return { status: 200, body: { suggestion } };
        } catch (error) {
          console.error('URS AI assistance failed:', error.code || error.message);
          return apiError(502, 'The AI assistant is unavailable right now. You can still write your requirements yourself.');
        }
      }
      if (method === 'GET') {
        return {
          status: 200,
          body: { ok: true, expiresAt: state.row.details.expiresAt, fixedPriority, fixedNeededBy, aiAssist: assistant.available },
        };
      }
      if (method !== 'POST') return apiError(405, 'Use GET or POST with this form link.');
      const source = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
      // Hidden-field honeypot: bots get a normal-looking success without saving an order.
      if (String(source.website || '').trim()) return { status: 201, body: { ok: true } };
      // A priority fixed by the platform admin also fixes the needed-by date.
      const input = fixedPriority ? { ...source, priority: fixedPriority, neededBy: fixedNeededBy } : source;
      const validated = validateClientOrder(input);
      if (validated.error) return apiError(400, validated.error);
      const timestamp = new Date().toISOString();
      const order = {
        ...validated.order,
        id: crypto.randomUUID(),
        status: 'new',
        source: 'client',
        createdAt: timestamp,
        updatedAt: timestamp,
        createdBy: null,
        updatedBy: null,
      };
      await transaction(async (client) => {
        await client.query(
          `INSERT INTO platform_activity (admin_id, action, details) VALUES ($1, $2, $3::jsonb)`,
          [null, CLIENT_ORDER_EVENTS[0], JSON.stringify(order)],
        );
        await client.query(
          `INSERT INTO platform_activity (admin_id, action, details) VALUES ($1, $2, $3::jsonb)`,
          [null, URS_LINK_EVENTS[1], JSON.stringify({ tokenHash: hashToken(match[1]), orderId: order.id, submittedAt: timestamp })],
        );
      });
      if (ownerInviteMailer?.sendOrderNotification) {
        await emailPlatformAdmins((adminEmail) => ownerInviteMailer.sendOrderNotification({ email: adminEmail, order }));
      }
      return { status: 201, body: { ok: true } };
    } catch (error) {
      console.error('Client order submission failed:', error.message);
      return apiError(500, 'The order could not be submitted. Please try again.');
    }
  };

  const releaseStatus = async () => {
    const status = releasePublisher?.status?.() || {
      version: 'unknown',
      baseVersion: 'unknown',
      commit: null,
      branch: null,
      serviceName: null,
      hosted: false,
      deployHookConfigured: false,
      deployHookError: null,
      lastRequest: null,
    };
    const envConfigured = status.deployHookConfigured === true;
    const envError = status.deployHookError || null;
    let deployHookConfigured = envConfigured;
    let deployHookError = envConfigured ? null : envError;
    let deployHookSource = envConfigured || envError ? 'env' : null;
    if (!envConfigured && !envError) {
      const storedHook = await readStoredDeployHook();
      if (storedHook) {
        const parsed = parseDeployHook(storedHook);
        deployHookConfigured = Boolean(parsed.url);
        deployHookError = parsed.error;
        deployHookSource = 'platform';
      }
    }
    let lastPublish = null;
    try {
      const result = await pool.query(
        `SELECT p.action, p.created_at, p.details, a.email AS admin_email
         FROM platform_activity p
         LEFT JOIN platform_admins a ON a.id = p.admin_id
         WHERE p.action IN ('release_publish_requested', 'release_publish_failed')
         ORDER BY p.created_at DESC
         LIMIT 1`,
      );
      const row = result.rows?.[0];
      if (row) {
        lastPublish = {
          action: row.action,
          createdAt: row.created_at,
          adminEmail: row.admin_email || null,
          deployId: row.details?.deployId || null,
        };
      }
    } catch {
      // Release details remain available even if activity history cannot be read.
    }
    return { ...status, deployHookConfigured, deployHookError, deployHookSource, lastPublish };
  };

  async function handle({ method, route, headers, body }) {
    if (!pool) return apiError(503, 'The platform control plane is not configured. Set DATABASE_URL and run the documented PostgreSQL migration.');
    try {
      if (route === '/api/platform/setup-status' && method === 'GET') {
        const result = await pool.query('SELECT EXISTS (SELECT 1 FROM platform_admins) AS complete');
        return { status: 200, body: { setupComplete: result.rows[0].complete === true, bootstrapConfigured: bootstrapSecret.length >= 32 } };
      }
      if (route === '/api/platform/bootstrap' && method === 'POST') {
        const secret = String(body.bootstrapSecret || '');
        const email = normalizeEmail(body.email);
        const password = String(body.password || '');
        if (!bootstrapSecret || bootstrapSecret.length < 32) return apiError(503, 'Platform bootstrap is not configured with a sufficiently strong setup key.');
        if (!safeEqual(secret, bootstrapSecret)) return apiError(401, 'Invalid platform setup key.');
        if (!validEmail(email) || password.length < 12 || password.length > 1024) return apiError(400, 'Enter a valid email and a password of 12 to 1024 characters.');
        const client = await pool.connect();
        let admin;
        let existingAdminCount = 0;
        try {
          await client.query('BEGIN');
          await client.query('SELECT pg_advisory_xact_lock(73510421)');
          const existing = await client.query('SELECT count(*)::int AS total FROM platform_admins');
          existingAdminCount = existing.rows[0].total;
          const duplicate = await client.query('SELECT id FROM platform_admins WHERE email = $1', [email]);
          if (duplicate.rowCount) {
            await client.query('ROLLBACK');
            return apiError(409, 'A platform administrator with this email already exists.');
          }
          const credential = passwordHash(password);
          const inserted = await client.query(
            `INSERT INTO platform_admins (email, password_salt, password_hash)
             VALUES ($1, $2, $3) RETURNING id, email`,
            [email, credential.salt, credential.hash],
          );
          admin = inserted.rows[0];
          if (existingAdminCount > 0) {
            await client.query(
              `INSERT INTO platform_activity (admin_id, action, details)
               VALUES (NULL, 'platform_admin_created_with_setup_key', $1)`,
              [JSON.stringify({ email })],
            );
          }
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw error;
        } finally { client.release(); }
        return { status: 201, body: { admin, token: await issueSession(admin.id) } };
      }

      if (route === '/api/platform/login' && method === 'POST') {
        const email = normalizeEmail(body.email);
        const subjectHash = hashToken(email);
        await pool.query('DELETE FROM platform_auth_attempts WHERE attempted_at < now() - interval \'1 day\'');
        const attempts = await pool.query(
          `SELECT count(*)::int AS attempts FROM platform_auth_attempts
           WHERE subject_hash = $1 AND attempted_at > now() - interval '15 minutes'`,
          [subjectHash],
        );
        if (attempts.rows[0].attempts >= 10) return apiError(429, 'Too many sign-in attempts. Try again later.');
        const result = await pool.query(
          'SELECT id, email, password_salt, password_hash, active FROM platform_admins WHERE email = $1',
          [email],
        );
        const admin = result.rows[0];
        const password = String(body.password || '');
        if (!admin || admin.active !== true || password.length > 1024 || !passwordMatches(password, admin.password_salt, admin.password_hash)) {
          await pool.query('INSERT INTO platform_auth_attempts (subject_hash) VALUES ($1)', [subjectHash]);
          return apiError(401, 'Email or password is incorrect.');
        }
        await pool.query('DELETE FROM platform_auth_attempts WHERE subject_hash = $1', [subjectHash]);
        return { status: 200, body: { admin: { id: admin.id, email: admin.email }, token: await issueSession(admin.id) } };
      }

      if (route === '/api/platform/password-reset/request' && method === 'POST') {
        const email = normalizeEmail(body.email).slice(0, 254);
        const subjectHash = hashToken(`password-reset:${email}`);
        const genericResponse = {
          status: 200,
          body: { ok: true, message: 'If an active platform administrator account matches that email, a reset link will be sent.' },
        };
        await pool.query('DELETE FROM platform_auth_attempts WHERE attempted_at < now() - interval \'1 day\'');
        const attempts = await pool.query(
          `SELECT count(*)::int AS attempts FROM platform_auth_attempts
           WHERE subject_hash = $1 AND attempted_at > now() - interval '1 hour'`,
          [subjectHash],
        );
        if (attempts.rows[0].attempts >= 6) return genericResponse;
        await pool.query('INSERT INTO platform_auth_attempts (subject_hash) VALUES ($1)', [subjectHash]);
        if (!validEmail(email) || !ownerInviteMailer?.sendPasswordReset) return genericResponse;

        const adminResult = await pool.query(
          'SELECT id, email FROM platform_admins WHERE email = $1 AND active = true',
          [email],
        );
        const admin = adminResult.rows[0];
        if (!admin) return genericResponse;

        const resetToken = crypto.randomBytes(32).toString('base64url');
        const resetTokenHash = hashToken(resetToken);
        await transaction(async (client) => {
          await client.query('DELETE FROM platform_admin_password_resets WHERE expires_at <= now() OR admin_id = $1', [admin.id]);
          await client.query(
            `INSERT INTO platform_admin_password_resets (token_hash, admin_id, expires_at)
             VALUES ($1, $2, now() + ($3 * interval '1 millisecond'))`,
            [resetTokenHash, admin.id, PASSWORD_RESET_TTL_MS],
          );
        });
        setImmediate(() => {
          void (async () => {
            try {
              await ownerInviteMailer.sendPasswordReset({
                email: admin.email,
                resetToken,
                expiresInMinutes: PASSWORD_RESET_TTL_MS / 60_000,
              });
            } catch (error) {
              console.error('Platform admin password reset email delivery failed:', error?.code || 'unknown error', error?.status || '', error?.providerMessage || error?.resendMessage || '');
              try {
                await pool.query('DELETE FROM platform_admin_password_resets WHERE token_hash = $1', [resetTokenHash]);
              } catch (cleanupError) {
                console.error('Platform admin password reset cleanup failed:', cleanupError?.code || 'unknown error');
              }
            }
          })();
        });
        return genericResponse;
      }

      if (route === '/api/platform/password-reset/confirm' && method === 'POST') {
        const resetToken = String(body.token || '');
        const password = body.password;
        if (!/^[A-Za-z0-9_-]{43}$/.test(resetToken)) return apiError(400, 'This reset link is invalid or expired.');
        if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
          return apiError(400, 'Choose a password between 12 and 1024 characters.');
        }
        const resetTokenHash = hashToken(resetToken);
        const updated = await transaction(async (client) => {
          const reset = await client.query(
            `SELECT admin_id FROM platform_admin_password_resets
             WHERE token_hash = $1 AND expires_at > now()
             FOR UPDATE`,
            [resetTokenHash],
          );
          if (!reset.rowCount) return false;
          const credential = passwordHash(password);
          const adminResult = await client.query(
            `UPDATE platform_admins
             SET password_salt = $2, password_hash = $3
             WHERE id = $1 AND active = true
             RETURNING id`,
            [reset.rows[0].admin_id, credential.salt, credential.hash],
          );
          if (!adminResult.rowCount) {
            await client.query('DELETE FROM platform_admin_password_resets WHERE admin_id = $1', [reset.rows[0].admin_id]);
            return false;
          }
          await client.query('DELETE FROM platform_admin_password_resets WHERE admin_id = $1', [reset.rows[0].admin_id]);
          await client.query('DELETE FROM platform_admin_sessions WHERE admin_id = $1', [reset.rows[0].admin_id]);
          return true;
        });
        if (!updated) return apiError(400, 'This reset link is invalid or expired.');
        return { status: 200, body: { ok: true } };
      }

      const admin = await readAdmin(headers);
      if (route === '/api/platform/session' && method === 'GET') {
        return admin ? { status: 200, body: { admin } } : apiError(401, 'Platform sign-in is required.');
      }
      if (!admin) return apiError(401, 'Platform sign-in is required.');

      if (route === '/api/platform/logout' && method === 'POST') {
        const token = String(headers.authorization || '').replace(/^Bearer\s+/i, '');
        await pool.query('DELETE FROM platform_admin_sessions WHERE token_hash = $1', [hashToken(token)]);
        return { status: 200, body: { ok: true } };
      }

      if (route === '/api/platform/release/deploy-hook' && method === 'POST') {
        const parsed = parseDeployHook(body?.url);
        if (!parsed.url) return apiError(400, parsed.error || 'Enter a valid Render deploy hook URL.');
        try {
          await recordDeployHookSetting(admin.id, SETTING_EVENTS.saved, parsed.url);
        } catch (error) {
          console.error('Saving the Render deploy hook failed:', error?.code || error?.message || error);
          return apiError(503, 'Platform settings storage is unavailable right now. Try again in a moment, or set RENDER_DEPLOY_HOOK_URL in the Render service environment.');
        }
        const release = await releaseStatus();
        return {
          status: 200,
          body: {
            release,
            message: release.deployHookSource === 'env'
              ? 'Deploy hook saved. The deploy hook already configured in the server environment takes precedence.'
              : 'Render deploy hook connected. Publish latest release is now available.',
          },
        };
      }

      if (route === '/api/platform/release/deploy-hook' && method === 'DELETE') {
        try {
          await recordDeployHookSetting(admin.id, SETTING_EVENTS.removed);
        } catch (error) {
          console.error('Removing the Render deploy hook failed:', error?.code || error?.message || error);
          return apiError(503, 'Platform settings storage is unavailable right now. Try again in a moment.');
        }
        const release = await releaseStatus();
        return {
          status: 200,
          body: {
            release,
            message: release.deployHookConfigured
              ? 'Saved deploy hook removed. The deploy hook configured in the server environment remains active.'
              : 'Render deploy hook removed. Publishing is disconnected.',
          },
        };
      }

      if (route === '/api/platform/release' && method === 'GET') {
        return { status: 200, body: { release: await releaseStatus() } };
      }

      if (route === '/api/platform/release/publish' && method === 'POST') {
        if (!releasePublisher?.publish) return apiError(503, 'Release publishing is not configured on this server.');
        const statusBefore = await releaseStatus();
        if (!statusBefore.deployHookConfigured) {
          return apiError(503, statusBefore.deployHookError || 'Release publishing is not connected. Connect a Render deploy hook from the Update publishing panel, then try again.');
        }
        const storedHook = statusBefore.deployHookSource === 'platform' ? await readStoredDeployHook() : '';
        const result = await releasePublisher.publish(storedHook ? { deployHookUrl: storedHook } : {});
        const currentStatus = await releaseStatus();
        if (!result.ok) {
          await transaction((client) => audit(client, admin.id, 'release_publish_failed', null, {
            version: currentStatus.version,
            commit: currentStatus.commit,
            error: String(result.error || 'Release publish failed.').slice(0, 300),
          })).catch((error) => console.error('Release failure audit could not be saved:', error?.message || error));
          return apiError(result.status === 503 ? 503 : 502, result.error || 'Could not request a deployment.');
        }
        const publishedAt = new Date().toISOString();
        await transaction((client) => audit(client, admin.id, 'release_publish_requested', null, {
          version: currentStatus.version,
          commit: currentStatus.commit,
          deployId: result.deployId || null,
        })).catch((error) => console.error('Release publish audit could not be saved:', error?.message || error));
        return {
          status: 202,
          body: {
            release: {
              ...currentStatus,
              lastPublish: {
                action: 'release_publish_requested',
                createdAt: publishedAt,
                adminEmail: admin.email,
                deployId: result.deployId || null,
              },
            },
            message: 'Release deployment requested. Render is rebuilding the latest version from the connected branch; users receive it as the new deployment goes live.',
          },
        };
      }

      if (route === '/api/platform/admins' && method === 'GET') {
        const result = await pool.query(
          'SELECT id, email, active, created_at FROM platform_admins ORDER BY created_at ASC',
        );
        return { status: 200, body: { admins: result.rows } };
      }

      if (route === '/api/platform/admins' && method === 'POST') {
        const email = normalizeEmail(body.email);
        const password = String(body.password || '');
        if (!validEmail(email) || password.length < 12 || password.length > 1024) {
          return apiError(400, 'Enter a valid email and a password of 12 to 1024 characters.');
        }
        const existing = await pool.query('SELECT id FROM platform_admins WHERE email = $1', [email]);
        if (existing.rowCount) return apiError(409, 'A platform administrator with this email already exists.');
        const credential = passwordHash(password);
        const created = await transaction(async (client) => {
          const inserted = await client.query(
            `INSERT INTO platform_admins (email, password_salt, password_hash)
             VALUES ($1, $2, $3)
             RETURNING id, email, active, created_at`,
            [email, credential.salt, credential.hash],
          );
          await audit(client, admin.id, 'platform_admin_created', null, { email });
          return inserted.rows[0];
        });
        return { status: 201, body: { admin: created } };
      }

      if (route === '/api/platform/activity' && method === 'GET') {
        const records = await pool.query(
          `SELECT id, action, tenant_id, created_at, details
           FROM platform_activity
           WHERE action <> ALL($1::text[])
           ORDER BY created_at DESC, id DESC
           LIMIT 200`,
          [HIDDEN_ACTIVITY_ACTIONS],
        );
        return { status: 200, body: { activity: records.rows } };
      }

      if (route === '/api/platform/activity' && method === 'DELETE') {
        const ids = Array.isArray(body.ids)
          ? body.ids.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 500)
          : [];
        const all = body.all === true;
        if (!ids.length && !all) return apiError(400, 'Choose the activity records to delete.');
        const deleted = await pool.query(
          `DELETE FROM platform_activity
           WHERE ($1::bigint[] = '{}'::bigint[] OR id = ANY($1::bigint[]))
             AND action <> ALL($2::text[])
           RETURNING id`,
          [ids, PROTECTED_ACTIVITY_ACTIONS],
        );
        return { status: 200, body: { deleted: deleted.rowCount, kept: ids.length ? Math.max(0, ids.length - deleted.rowCount) : 0 } };
      }

      if (route === '/api/platform/overview' && method === 'GET') {
        const [tenants, activity, owners, autoSuspend] = await Promise.all([
          pool.query(`SELECT count(*)::int AS total,
                      count(*) FILTER (WHERE status = 'active')::int AS active,
                      count(*) FILTER (WHERE status = 'suspended')::int AS suspended
                      FROM pharmacy_tenants`),
          pool.query(`SELECT id, action, tenant_id, created_at
                      FROM platform_activity
                      WHERE action NOT IN ('platform_setting_saved', 'platform_setting_removed', 'client_order_recorded', 'client_order_updated')
                      ORDER BY created_at DESC LIMIT 20`),
          pool.query(`SELECT count(*) FILTER (WHERE status = 'invited')::int AS invited,
                      count(*) FILTER (WHERE status = 'active')::int AS active
                      FROM tenant_memberships WHERE role = 'owner'`),
          readAutoSuspendSetting(pool),
        ]);
        return { status: 200, body: { tenants: tenants.rows[0], owners: owners.rows[0], activity: activity.rows, usage: { tracked: false }, emailNotifications: Boolean(ownerInviteMailer?.sendOrderNotification), subscriptionReminders: { autoSuspend } } };
      }

      if (route === '/api/platform/subscription-settings' && method === 'PATCH') {
        const autoSuspend = body.autoSuspend === true;
        await transaction(async (client) => {
          await client.query(
            `INSERT INTO platform_activity (admin_id, action, details)
             VALUES ($1, 'platform_setting_saved', $2::jsonb)`,
            [admin.id, JSON.stringify({ key: SUBSCRIPTION_AUTO_SUSPEND_SETTING_KEY, value: autoSuspend ? 'true' : 'false' })],
          );
          await audit(client, admin.id, 'subscription_reminders_updated', null, { autoSuspend });
        });
        return { status: 200, body: { subscriptionReminders: { autoSuspend } } };
      }

      if (route === '/api/platform/tenants' && method === 'GET') {
        const tenants = await pool.query(
          `SELECT t.id, t.pharmacy_id, t.slug, t.name, t.status, t.plan_code, t.subscription_status,
                  t.subscription_expires_at, latest_plan.subscription_period, t.created_at, t.updated_at,
                  (SELECT m.email FROM tenant_memberships m WHERE m.tenant_id = t.id AND m.role = 'owner' LIMIT 1) AS owner_email,
                  (SELECT m.display_name FROM tenant_memberships m WHERE m.tenant_id = t.id AND m.role = 'owner' LIMIT 1) AS owner_display_name,
                  (SELECT m.status FROM tenant_memberships m WHERE m.tenant_id = t.id AND m.role = 'owner' LIMIT 1) AS owner_status,
                  (SELECT m.invite_expires_at FROM tenant_memberships m WHERE m.tenant_id = t.id AND m.role = 'owner' LIMIT 1) AS owner_invite_expires_at,
                  (SELECT m.username FROM tenant_memberships m WHERE m.tenant_id = t.id AND m.role = 'owner' LIMIT 1) AS owner_username
           FROM pharmacy_tenants t
           LEFT JOIN LATERAL (
             SELECT a.details->>'subscriptionPeriod' AS subscription_period
             FROM platform_activity a
             WHERE a.tenant_id = t.id AND a.action = 'tenant_plan_updated'
             ORDER BY a.created_at DESC, a.id DESC
             LIMIT 1
           ) latest_plan ON true
           ORDER BY t.created_at DESC`,
        );
        return { status: 200, body: { tenants: tenants.rows } };
      }

      if (route === '/api/platform/tenants' && method === 'POST') {
        const name = String(body.name || '').trim().slice(0, 120);
        const slug = String(body.slug || '').trim().toLowerCase();
        const suppliedPrefix = String(body.prefix || '').trim();
        const prefix = suppliedPrefix ? normalizePharmacyPrefix(suppliedPrefix) : pharmacyPrefixFromName(name);
        if (name.length < 2 || !validSlug(slug)) return apiError(400, 'Enter a tenant name and a valid URL-safe slug.');
        if (!prefix) return apiError(400, 'Enter a 3-letter pharmacy ID prefix.');
        const planCode = normalizeSubscriptionPlan(body.planCode || 'trial');
        const subscriptionStatus = ['active', 'expired'].includes(String(body.subscriptionStatus || '').trim().toLowerCase())
          ? String(body.subscriptionStatus).trim().toLowerCase()
          : 'active';
        const created = await transaction(async (client) => {
          // Serialize number assignment across concurrent registrations.
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [PHARMACY_ID_NUMBER_LOCK]);
          const highest = await client.query(
            `SELECT COALESCE(MAX(substring(pharmacy_id FROM '^[A-Z]{3}-([0-9]{4,})$')::bigint), 0) AS max_number
             FROM pharmacy_tenants
             WHERE pharmacy_id ~ '^[A-Z]{3}-[0-9]{4,}$'`,
          );
          const nextNumber = Number(highest.rows[0]?.max_number || 0) + 1;
          const pharmacyId = formatPharmacyId(prefix, nextNumber);
          const result = await client.query(
            `INSERT INTO pharmacy_tenants (pharmacy_id, name, slug, status, plan_code, subscription_status)
             VALUES ($1, $2, $3, 'provisioning', $4, $5)
             RETURNING id, pharmacy_id, slug, name, status, plan_code, subscription_status, subscription_expires_at, created_at, updated_at`,
            [pharmacyId, name, slug, planCode, subscriptionStatus],
          );
          await audit(client, admin.id, 'tenant_created', result.rows[0].id, { name, slug, pharmacyId });
          return result.rows[0];
        });
        return { status: 201, body: { tenant: created } };
      }

      const tenantRoute = /^\/api\/platform\/tenants\/([0-9a-f-]+)(?:\/(status|owner|tokens|settings))?$/.exec(route);
      if (tenantRoute) {
        const [, tenantId, action] = tenantRoute;
        if (method === 'PATCH' && action === 'status') {
          if (!['active', 'suspended'].includes(body.status)) return apiError(400, 'Status must be active or suspended.');
          const updated = await transaction(async (client) => {
            const result = await client.query(
              `UPDATE pharmacy_tenants SET status = $2, updated_at = now()
               WHERE id = $1 RETURNING id, pharmacy_id, slug, name, status, plan_code, subscription_status, subscription_expires_at, created_at, updated_at`,
              [tenantId, body.status],
            );
            if (!result.rowCount) return null;
            if (body.status === 'suspended') {
              await client.query(
                `DELETE FROM tenant_owner_sessions
                 WHERE membership_id IN (SELECT id FROM tenant_memberships WHERE tenant_id = $1)`,
                [tenantId],
              );
            }
            await audit(client, admin.id, `tenant_${body.status}`, tenantId);
            return result.rows[0];
          });
          if (!updated) return apiError(404, 'Tenant not found.');
          return { status: 200, body: { tenant: updated } };
        }
        if (method === 'DELETE' && !action) {
          const deleted = await transaction(async (client) => {
            const row = await client.query(`SELECT id, name, status FROM pharmacy_tenants WHERE id = $1 FOR UPDATE`, [tenantId]);
            if (!row.rowCount) return { notFound: true };
            const tenant = row.rows[0];
            if (tenant.status !== 'suspended') return { blocked: true };
            await client.query(`DELETE FROM tenant_owner_sessions WHERE membership_id IN (SELECT id FROM tenant_memberships WHERE tenant_id = $1)`, [tenantId]);
            await client.query(`DELETE FROM tenant_owner_password_resets WHERE membership_id IN (SELECT id FROM tenant_memberships WHERE tenant_id = $1)`, [tenantId]);
            await client.query(`DELETE FROM tenant_owner_credentials WHERE membership_id IN (SELECT id FROM tenant_memberships WHERE tenant_id = $1)`, [tenantId]);
            await client.query(`DELETE FROM tenant_memberships WHERE tenant_id = $1`, [tenantId]);
            await client.query(`DELETE FROM platform_subscription_tokens WHERE tenant_id = $1`, [tenantId]);
            await client.query(`DELETE FROM tenant_business_records WHERE tenant_id = $1`, [tenantId]);
            await client.query(`UPDATE platform_activity SET tenant_id = NULL, details = COALESCE(details, '{}'::jsonb) || $2::jsonb WHERE tenant_id = $1`, [tenantId, JSON.stringify({ deletedTenantName: tenant.name, deletedTenantId: tenantId })]);
            await client.query(`DELETE FROM pharmacy_tenants WHERE id = $1`, [tenantId]);
            await audit(client, admin.id, 'tenant_deleted', null, { tenantId, name: tenant.name });
            return { tenant };
          });
          if (deleted.notFound) return apiError(404, 'Tenant not found.');
          if (deleted.blocked) return apiError(409, 'Suspend the tenant before deleting it.');
          return { status: 200, body: { deleted: true, tenantId } };
        }
        if (method === 'PATCH' && !action) {
          const requestedPlanCode = String(body.planCode || '').trim().slice(0, 40);
          const subscriptionStatus = String(body.subscriptionStatus || '').trim().slice(0, 40);
          if (!requestedPlanCode || !subscriptionStatus) return apiError(400, 'Plan and subscription status are required.');
          const planCode = normalizeSubscriptionPlan(requestedPlanCode);
          const hasPeriodField = Object.prototype.hasOwnProperty.call(body, 'subscriptionPeriod');
          const requestedPeriod = hasPeriodField ? String(body.subscriptionPeriod || '').trim().toLowerCase() : '';
          if (requestedPeriod && !SUBSCRIPTION_PERIODS.includes(requestedPeriod)) {
            return apiError(400, 'Choose a valid renewal period.');
          }
          const hasExpiryField = Object.prototype.hasOwnProperty.call(body, 'subscriptionExpiresAt');
          let expiresAt = null;
          if (hasExpiryField && body.subscriptionExpiresAt) {
            const parsed = new Date(body.subscriptionExpiresAt);
            if (Number.isNaN(parsed.getTime())) return apiError(400, 'Enter a valid subscription expiry date.');
            expiresAt = parsed.toISOString();
          }
          const updated = await transaction(async (client) => {
            // The renewal period is kept in the latest plan update event, so no schema change is needed.
            let subscriptionPeriod = hasPeriodField ? requestedPeriod || null : undefined;
            if (subscriptionPeriod === undefined) {
              const previous = await client.query(
                `SELECT details->>'subscriptionPeriod' AS subscription_period
                 FROM platform_activity
                 WHERE tenant_id = $1 AND action = 'tenant_plan_updated'
                 ORDER BY created_at DESC, id DESC
                 LIMIT 1`,
                [tenantId],
              );
              subscriptionPeriod = previous.rows[0]?.subscription_period || null;
            }
            const result = await client.query(
              `UPDATE pharmacy_tenants
               SET plan_code = $2,
                   subscription_status = $3,
                   subscription_expires_at = CASE WHEN $4::boolean THEN $5::timestamptz ELSE subscription_expires_at END,
                   updated_at = now()
               WHERE id = $1
               RETURNING id, slug, name, status, plan_code, subscription_status, subscription_expires_at, created_at, updated_at`,
              [tenantId, planCode, subscriptionStatus, hasExpiryField, expiresAt],
            );
            if (!result.rowCount) return null;
            await audit(client, admin.id, 'tenant_plan_updated', tenantId, { planCode, subscriptionStatus, subscriptionExpiresAt: expiresAt, subscriptionPeriod });
            return { ...result.rows[0], subscription_period: subscriptionPeriod };
          });
          if (!updated) return apiError(404, 'Tenant not found.');
          return { status: 200, body: { tenant: updated } };
        }
        if (method === 'POST' && action === 'tokens') {
          const label = String(body.label || 'Subscription access').trim().slice(0, 120) || 'Subscription access';
          let expiresAt = null;
          if (body.expiresAt) {
            const parsed = new Date(body.expiresAt);
            if (Number.isNaN(parsed.getTime())) return apiError(400, 'Enter a valid token expiry date.');
            if (parsed.getTime() <= Date.now()) return apiError(400, 'Token expiry must be in the future.');
            expiresAt = parsed.toISOString();
          }
          const token = `pmt_${crypto.randomBytes(24).toString('base64url')}`;
          const tokenHash = hashToken(token);
          const tokenPrefix = `${token.slice(0, 8)}...${token.slice(-4)}`;
          const outcome = await transaction(async (client) => {
            const tenant = await client.query('SELECT id, name FROM pharmacy_tenants WHERE id = $1', [tenantId]);
            if (!tenant.rowCount) return null;
            const inserted = await client.query(
              `INSERT INTO platform_subscription_tokens (tenant_id, label, token_prefix, token_hash, expires_at, created_by)
               VALUES ($1, $2, $3, $4, $5, $6)
               RETURNING id, tenant_id, label, token_prefix, status, expires_at, created_at, revoked_at, last_used_at`,
              [tenantId, label, tokenPrefix, tokenHash, expiresAt, admin.id],
            );
            await audit(client, admin.id, 'subscription_token_issued', tenantId, { tokenId: inserted.rows[0].id, label, expiresAt });
            return { record: { ...inserted.rows[0], tenant_name: tenant.rows[0].name } };
          });
          if (!outcome) return apiError(404, 'Tenant not found.');
          return { status: 201, body: { token, record: outcome.record } };
        }
        if (method === 'POST' && action === 'owner') {
          const email = normalizeEmail(body.email);
          const displayName = String(body.displayName || '').trim().slice(0, 120);
          if (!validEmail(email) || displayName.length < 2) return apiError(400, 'Enter a valid owner email and name.');
          if (!ownerInviteMailer?.send) {
            return apiError(503, ownerInviteMailer?.error || 'Owner invitation email is not configured.');
          }
          const inviteToken = crypto.randomBytes(32).toString('base64url');
          const inviteHash = hashToken(inviteToken);
          const outcome = await transaction(async (client) => {
            const tenant = await client.query('SELECT id, pharmacy_id, name FROM pharmacy_tenants WHERE id = $1 FOR UPDATE', [tenantId]);
            if (!tenant.rowCount) return { error: 'Tenant not found.' };
            const existing = await client.query(
              `SELECT id, status FROM tenant_memberships
               WHERE tenant_id = $1 AND role = 'owner' FOR UPDATE`,
              [tenantId],
            );
            if (existing.rows[0]?.status === 'active') return { error: 'This tenant already has an active owner account.', conflict: true };
            const isReinvite = existing.rowCount > 0;
            let membership;
            if (existing.rowCount) {
              const result = await client.query(
                `UPDATE tenant_memberships SET email = $2, display_name = $3, status = 'invited',
                   invite_token_hash = $4, invite_expires_at = now() + interval '7 days'
                 WHERE id = $1 RETURNING id, tenant_id, username, email, display_name, role, status, created_at`,
                [existing.rows[0].id, email, displayName, inviteHash],
              );
              membership = result.rows[0];
            } else {
              const result = await client.query(
                `INSERT INTO tenant_memberships (tenant_id, email, display_name, role, status, invite_token_hash, invite_expires_at)
                 VALUES ($1, $2, $3, 'owner', 'invited', $4, now() + interval '7 days')
                 RETURNING id, tenant_id, username, email, display_name, role, status, created_at`,
                [tenantId, email, displayName, inviteHash],
              );
              membership = result.rows[0];
            }
            await client.query('DELETE FROM tenant_owner_sessions WHERE membership_id = $1', [membership.id]);
            await client.query('DELETE FROM tenant_owner_credentials WHERE membership_id = $1', [membership.id]);
            await audit(client, admin.id, isReinvite ? 'owner_reinvited' : 'owner_invited', tenantId, { email });
            try {
              await ownerInviteMailer.send({
                email,
                displayName,
                pharmacyId: tenant.rows[0].pharmacy_id,
                pharmacyName: tenant.rows[0].name,
                inviteToken,
                expiresInDays: 7,
              });
            } catch (error) {
              console.error('Owner invitation email delivery failed:', error?.code || 'unknown error', error?.status || '', error?.providerMessage || error?.resendMessage || '');
              const providerMessage = String(error?.providerMessage || error?.resendMessage || '').trim().slice(0, 300);
              const deliveryError = new Error(providerMessage
                ? `Owner invitation email could not be sent: ${providerMessage} No invitation was saved.`
                : 'Owner invitation email could not be sent. No invitation was saved; check email settings and try again.');
              deliveryError.code = 'owner_invite_email_delivery_failed';
              throw deliveryError;
            }
            return { membership, reinvited: isReinvite };
          });
          if (outcome.error) return apiError(outcome.conflict ? 409 : 404, outcome.error);
          return { status: 201, body: { owner: outcome.membership, expiresInDays: 7, delivery: 'email', reinvited: outcome.reinvited } };
        }
        if (action === 'settings' && method === 'GET') {
          const data = await readTenantAdminSettings(pool, tenantId);
          const owner = await pool.query(
            `SELECT email, display_name, username, status
             FROM tenant_memberships
             WHERE tenant_id = $1 AND role = 'owner'
             LIMIT 1`,
            [tenantId],
          );
          return { status: 200, body: { settings: data.settings, profiles: data.profiles, owner: owner.rows[0] || null } };
        }
        if (action === 'settings' && method === 'PATCH') {
          const saved = await updateTenantAdminSettings(pool, tenantId, body);
          if (!saved) return apiError(400, 'Choose at least one business setting to save.');
          await transaction(async (client) => audit(client, admin.id, 'tenant_business_settings_updated', tenantId, {
            keys: Object.keys(saved),
          }));
          return { status: 200, body: { settings: saved } };
        }
        if (action === 'owner' && method === 'PATCH') {
          const email = normalizeEmail(body.email);
          const displayName = String(body.displayName || '').trim().slice(0, 120);
          const username = String(body.username || '').trim();
          if (!validEmail(email) || displayName.length < 2) return apiError(400, 'Enter a valid owner email and name.');
          if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,29}$/.test(username)) {
            return apiError(400, 'Owner username must be 3-30 characters and use letters, numbers, dots, underscores or hyphens.');
          }
          const updated = await transaction(async (client) => {
            const result = await client.query(
              `UPDATE tenant_memberships
               SET email = $2, display_name = $3, username = $4
               WHERE tenant_id = $1 AND role = 'owner'
               RETURNING id, email, display_name, username, status`,
              [tenantId, email, displayName, username],
            );
            if (!result.rowCount) return null;
            await audit(client, admin.id, 'tenant_owner_account_updated', tenantId, { email, username });
            return result.rows[0];
          });
          if (!updated) return apiError(404, 'Owner account not found.');
          return { status: 200, body: { owner: updated } };
        }
      }

      const tenantProfileRoute = /^\/api\/platform\/tenants\/([0-9a-f-]+)\/profiles\/([^/]+)$/.exec(route);
      if (tenantProfileRoute && method === 'PATCH') {
        const [, tenantId, profileId] = tenantProfileRoute;
        const updated = await updateTenantProfileAccess(pool, tenantId, decodeURIComponent(profileId), body);
        if (!updated) return apiError(404, 'Staff account not found.');
        await transaction(async (client) => audit(client, admin.id, 'tenant_integration_access_updated', tenantId, {
          profileId: updated.id, efrisVisible: updated.efrisVisible, glovoVisible: updated.glovoVisible,
        }));
        return { status: 200, body: { profile: updated } };
      }

      if (route === '/api/platform/backups' && method === 'GET') {
        let latest = null;
        if (backupDir) {
          try { latest = JSON.parse(await fs.promises.readFile(path.join(backupDir, 'latest-manifest.json'), 'utf8')); } catch {}
        }
        return { status: 200, body: { ok: true, backupDir: backupDir || null, googleDrive: { enabled: Boolean(googleDriveBackup?.enabled), error: googleDriveBackup?.error || null, folderId: String(process.env.GOOGLE_DRIVE_BACKUP_FOLDER_ID || '').trim() || null }, latest } };
      }
      if (route === '/api/platform/backups/run' && method === 'POST') {
        if (!backupDir) return apiError(503, 'Backup directory is not configured.');
        const result = await runDataBackup(backupDir);
        return { status: 200, body: result };
      }

      const tenantDataRoute = /^\/api\/platform\/tenants\/([0-9a-f-]+)\/data(?:\/([a-z_]+))?$/.exec(route);
      if (tenantDataRoute && method === 'GET') {
        const [, tenantId, recordType] = tenantDataRoute;
        const exists = await pool.query('SELECT id, name, pharmacy_id FROM pharmacy_tenants WHERE id = $1', [tenantId]);
        if (!exists.rowCount) return apiError(404, 'Tenant not found.');
        if (recordType) {
          if (!/^[a-z_]+$/.test(recordType)) return apiError(400, 'Invalid record type.');
          const records = await transaction(async (client) => {
            await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
            const result = await client.query(
              `SELECT record_id, data, updated_at FROM tenant_business_records
               WHERE tenant_id = $1 AND record_type = $2
               ORDER BY updated_at DESC NULLS LAST, record_id DESC
               LIMIT 200`,
              [tenantId, recordType],
            );
            return result.rows;
          });
          return { status: 200, body: { tenant: exists.rows[0], recordType, records } };
        }
        const summary = await transaction(async (client) => {
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
          const result = await client.query(
            `SELECT record_type, COUNT(*)::int AS count, MAX(updated_at) AS latest_at
             FROM tenant_business_records
             WHERE tenant_id = $1
             GROUP BY record_type
             ORDER BY record_type`,
            [tenantId],
          );
          return result.rows;
        });
        return { status: 200, body: { tenant: exists.rows[0], summary } };
      }

      const tenantBackupsRoute = /^\/api\/platform\/tenants\/([0-9a-f-]+)\/backups$/.exec(route);
      if (tenantBackupsRoute && method === 'GET') {
        const [, tenantId] = tenantBackupsRoute;
        const exists = await pool.query('SELECT id, name, pharmacy_id, slug FROM pharmacy_tenants WHERE id = $1', [tenantId]);
        if (!exists.rowCount) return apiError(404, 'Tenant not found.');
        const tenant = exists.rows[0];
        const safeName = String(tenant.pharmacy_id || tenant.slug || tenant.id).replace(/[^a-zA-Z0-9._-]+/g, '_');
        const tenantDir = backupDir ? path.join(backupDir, safeName) : null;
        let snapshots = [];
        let hasLatest = false;
        if (tenantDir) {
          try {
            const names = await fs.promises.readdir(tenantDir);
            hasLatest = names.includes('latest.json');
            snapshots = names
              .filter((n) => /^\d{4}-\d{2}-\d{2}T.*\.json$/.test(n) || /^pre-restore-.*\.json$/.test(n))
              .sort()
              .reverse()
              .slice(0, 30);
          } catch {}
        }
        return { status: 200, body: { tenant, backupDir: tenantDir, hasLatest, snapshots } };
      }

      const tenantRestoreRoute = /^\/api\/platform\/tenants\/([0-9a-f-]+)\/restore$/.exec(route);
      if (tenantRestoreRoute && method === 'POST') {
        if (!backupDir) return apiError(503, 'Backup directory is not configured.');
        const [, tenantId] = tenantRestoreRoute;
        const exists = await pool.query('SELECT id, name, pharmacy_id, slug FROM pharmacy_tenants WHERE id = $1', [tenantId]);
        if (!exists.rowCount) return apiError(404, 'Tenant not found.');
        const tenant = exists.rows[0];
        const confirm = String(body?.confirmPharmacyId || '').trim().toUpperCase();
        const expected = String(tenant.pharmacy_id || '').trim().toUpperCase();
        if (!confirm || !expected || confirm !== expected) {
          return apiError(400, `Type the pharmacy ID (${tenant.pharmacy_id}) to confirm restore.`);
        }
        const requested = String(body?.snapshot || 'latest.json').trim();
        if (!/^(latest\.json|(\d{4}-\d{2}-\d{2}T.*|pre-restore-.*)\.json)$/.test(requested) || requested.includes('/') || requested.includes('\\')) {
          return apiError(400, 'Invalid backup snapshot name.');
        }
        const safeName = String(tenant.pharmacy_id || tenant.slug || tenant.id).replace(/[^a-zA-Z0-9._-]+/g, '_');
        const tenantDir = path.join(backupDir, safeName);
        const sourcePath = path.join(tenantDir, requested);
        let payload;
        try {
          payload = JSON.parse(await fs.promises.readFile(sourcePath, 'utf8'));
        } catch {
          return apiError(404, 'Backup snapshot was not found for this pharmacy.');
        }
        const records = Array.isArray(payload?.records) ? payload.records : null;
        if (!records) return apiError(400, 'Backup file is invalid (missing records).');
        const payloadTenantId = String(payload?.tenant?.id || '');
        const payloadPharmacyId = String(payload?.tenant?.pharmacy_id || '').trim().toUpperCase();
        if (payloadTenantId && payloadTenantId !== tenant.id) return apiError(400, 'Backup belongs to a different pharmacy.');
        if (payloadPharmacyId && payloadPharmacyId !== expected) return apiError(400, 'Backup belongs to a different pharmacy.');
        const cleaned = [];
        const seen = new Set();
        for (const rec of records) {
          const recordType = String(rec?.record_type || '');
          const recordId = String(rec?.record_id ?? '');
          if (!recordType || !recordId) continue;
          if (!/^[a-z_]+$/.test(recordType)) continue;
          const key = recordType + ':' + recordId;
          if (seen.has(key)) continue;
          seen.add(key);
          const data = rec?.data && typeof rec.data === 'object' && !Array.isArray(rec.data) ? rec.data : null;
          if (!data) continue;
          cleaned.push({ recordType, recordId, data: JSON.stringify(data) });
        }

        // Safety snapshot of current live data before overwrite.
        await fs.promises.mkdir(tenantDir, { recursive: true });
        const preRestore = await transaction(async (client) => {
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
          const current = await client.query(`SELECT record_type, record_id, data, updated_at FROM tenant_business_records WHERE tenant_id = $1 ORDER BY record_type, record_id`, [tenantId]);
          return { exportedAt: new Date().toISOString(), tenant, recordCount: current.rowCount, records: current.rows || [] };
        });
        const preName = `pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
        await fs.promises.writeFile(path.join(tenantDir, preName), JSON.stringify(preRestore));

        const restored = await transaction(async (client) => {
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
          await client.query(`DELETE FROM tenant_business_records WHERE tenant_id = $1`, [tenantId]);
          for (const rec of cleaned) {
            await client.query(
              `INSERT INTO tenant_business_records (tenant_id, record_type, record_id, data)
               VALUES ($1, $2, $3, $4::jsonb)
               ON CONFLICT (tenant_id, record_type, record_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
              [tenantId, rec.recordType, rec.recordId, rec.data],
            );
          }
          await audit(client, admin.id, 'tenant_data_restored', tenantId, {
            snapshot: requested,
            preRestoreSnapshot: preName,
            restoredRecords: cleaned.length,
            sourceExportedAt: payload?.exportedAt || null,
          });
          return { restoredRecords: cleaned.length };
        });

        return { status: 200, body: { ok: true, tenant: { id: tenant.id, pharmacy_id: tenant.pharmacy_id, name: tenant.name }, snapshot: requested, preRestoreSnapshot: preName, restoredRecords: restored.restoredRecords, sourceExportedAt: payload?.exportedAt || null } };
      }

      if (route === '/api/platform/client-orders' && method === 'GET') {
        return { status: 200, body: { orders: await readClientOrders() } };
      }

      if (route === '/api/platform/client-orders' && method === 'POST') {
        const validated = validateClientOrder(body);
        if (validated.error) return apiError(400, validated.error);
        const timestamp = new Date().toISOString();
        const order = {
          ...validated.order,
          id: crypto.randomUUID(),
          createdAt: timestamp,
          updatedAt: timestamp,
          createdBy: admin.email,
          updatedBy: admin.email,
        };
        await transaction(async (client) => {
          await client.query(
            `INSERT INTO platform_activity (admin_id, action, details) VALUES ($1, $2, $3::jsonb)`,
            [admin.id, CLIENT_ORDER_EVENTS[0], JSON.stringify(order)],
          );
        });
        return { status: 201, body: { order } };
      }

      const clientOrderRoute = /^\/api\/platform\/client-orders\/([0-9a-f-]{36})$/.exec(route);
      if (clientOrderRoute && method === 'PATCH') {
        const existing = (await readClientOrders()).find((order) => order.id === clientOrderRoute[1]);
        if (!existing) return apiError(404, 'Client order not found.');
        const validated = validateClientOrder(body, existing);
        if (validated.error) return apiError(400, validated.error);
        const order = {
          ...validated.order,
          id: existing.id,
          createdAt: existing.createdAt,
          createdBy: existing.createdBy || null,
          updatedAt: new Date().toISOString(),
          updatedBy: admin.email,
        };
        await transaction(async (client) => {
          await client.query(
            `INSERT INTO platform_activity (admin_id, action, details) VALUES ($1, $2, $3::jsonb)`,
            [admin.id, CLIENT_ORDER_EVENTS[1], JSON.stringify(order)],
          );
        });
        return { status: 200, body: { order } };
      }

      if (route === '/api/platform/urs-links' && method === 'POST') {
        const email = normalizeEmail(body.email);
        const wantsEmail = Boolean(String(body.email || '').trim());
        const clientName = orderText(body.clientName, 120);
        if (wantsEmail && !validEmail(email)) return apiError(400, 'Enter a valid client email address.');
        if (wantsEmail && !ownerInviteMailer?.sendUrsLink) {
          return apiError(503, ownerInviteMailer?.error || 'Email delivery is not configured.');
        }
        const requestedPriority = String(body.priority || '').trim();
        if (requestedPriority && !CLIENT_ORDER_PRIORITIES.includes(requestedPriority)) {
          return apiError(400, 'Choose a valid priority.');
        }
        const fixedPriority = requestedPriority || null;
        const fixedNeededBy = fixedPriority ? suggestedNeededBy(fixedPriority) : null;
        // 18 bytes -> 24 URL-safe chars (shorter link, still cryptographically strong).
        const token = crypto.randomBytes(18).toString('base64url');
        const expiresAt = new Date(Date.now() + URS_LINK_TTL_MS).toISOString();
        const path = `/urs/${token}`;
        await transaction(async (client) => {
          await client.query(
            `INSERT INTO platform_activity (admin_id, action, details) VALUES ($1, $2, $3::jsonb)`,
            [admin.id, URS_LINK_EVENTS[0], JSON.stringify({ tokenHash: hashToken(token), expiresAt, createdBy: admin.email, ...(fixedPriority ? { fixedPriority, fixedNeededBy } : {}) })],
          );
          if (!wantsEmail) return;
          try {
            await ownerInviteMailer.sendUrsLink({
              email,
              clientName,
              formPath: path,
              expiresInDays: URS_LINK_TTL_MS / (24 * 60 * 60 * 1000),
            });
          } catch (error) {
            console.error('URS form link email delivery failed:', error?.code || 'unknown error', error?.status || '', error?.providerMessage || error?.resendMessage || error?.message || '');
            const providerMessage = String(error?.providerMessage || error?.resendMessage || '').trim().slice(0, 300);
            const deliveryError = new Error(providerMessage
              ? `The URS form link could not be emailed: ${providerMessage} Check email settings and try again.`
              : 'The URS form link could not be emailed. Check email settings and try again.');
            deliveryError.code = 'urs_email_delivery_failed';
            throw deliveryError;
          }
        });
        if (wantsEmail && ownerInviteMailer?.sendClientEmailNotice) {
          await emailPlatformAdmins((adminEmail) => ownerInviteMailer.sendClientEmailNotice({ email: adminEmail, clientEmail: email, clientName, expiresAt }));
        }
        return { status: 201, body: { token, path, expiresAt, emailedTo: wantsEmail ? email : null, fixedPriority, fixedNeededBy } };
      }

      if ((route === '/api/platform/system-health' || route.startsWith('/api/platform/system-health?')) && method === 'GET') {
        const [service, disk, db] = await Promise.all([
          Promise.resolve(serviceMetrics()),
          Promise.resolve(diskMetrics()),
          dbMetrics(pool),
        ]);
        const alerts = collectAlerts({ service, disk, db });
        let notification = { requested: false, sent: false, reason: null };
        if (alerts.length === 0) {
          notification = { requested: false, sent: false, reason: 'no_alerts' };
        } else if (!ownerInviteMailer?.sendSystemAlert) {
          notification = { requested: true, sent: false, reason: ownerInviteMailer?.error || 'email_not_configured' };
        } else {
          const now = Date.now();
          const dueKinds = alerts.filter((a) => now - (lastSystemAlertAt.get(a.kind) || 0) >= ALERT_COOLDOWN_MS);
          if (dueKinds.length === 0) {
            notification = { requested: true, sent: false, reason: 'cooldown' };
          } else {
            const recipients = [];
            const adminEmail = normalizeEmail(admin?.email);
            if (validEmail(adminEmail)) recipients.push(adminEmail);
            const extra = String(process.env.PLATFORM_ALERT_EMAIL || '').split(',').map(normalizeEmail).filter(validEmail);
            for (const email of extra) if (!recipients.includes(email)) recipients.push(email);
            if (recipients.length === 0) {
              notification = { requested: true, sent: false, reason: 'no_recipients' };
            } else {
              try {
                const appUrl = String(process.env.PUBLIC_APP_URL || '').trim() || 'https://app.nayotecsolutions.com';
                await Promise.all(recipients.map((email) => ownerInviteMailer.sendSystemAlert({
                  email,
                  alerts: dueKinds,
                  service,
                  disk,
                  db,
                  thresholdPercent: ALERT_THRESHOLD_PERCENT,
                  appUrl,
                })));
                for (const a of dueKinds) lastSystemAlertAt.set(a.kind, now);
                notification = { requested: true, sent: true, reason: null, recipients, alertedKinds: dueKinds.map((a) => a.kind) };
              } catch (error) {
                notification = { requested: true, sent: false, reason: error instanceof Error ? error.message : String(error) };
              }
            }
          }
        }
        return { status: 200, body: { ok: true, checkedAt: new Date().toISOString(), thresholdPercent: ALERT_THRESHOLD_PERCENT, service, disk, db, alerts, notification } };
      }

      if (route === '/api/platform/tokens' && method === 'GET') {
        const result = await pool.query(
          `SELECT st.id, st.tenant_id, st.label, st.token_prefix, st.status, st.expires_at,
                  st.created_at, st.revoked_at, st.last_used_at,
                  t.name AS tenant_name, t.pharmacy_id AS tenant_pharmacy_id, t.slug AS tenant_slug
           FROM platform_subscription_tokens st
           JOIN pharmacy_tenants t ON t.id = st.tenant_id
           ORDER BY st.created_at DESC`,
        );
        return { status: 200, body: { tokens: result.rows } };
      }

      const tokenRevokeRoute = /^\/api\/platform\/tokens\/([0-9a-f-]+)\/revoke$/.exec(route);
      if (tokenRevokeRoute && method === 'POST') {
        const tokenId = tokenRevokeRoute[1];
        const outcome = await transaction(async (client) => {
          const result = await client.query(
            `UPDATE platform_subscription_tokens
             SET status = 'revoked', revoked_at = COALESCE(revoked_at, now())
             WHERE id = $1
             RETURNING id, tenant_id, label, token_prefix, status, expires_at, created_at, revoked_at, last_used_at`,
            [tokenId],
          );
          if (!result.rowCount) return null;
          await audit(client, admin.id, 'subscription_token_revoked', result.rows[0].tenant_id, { tokenId });
          return { record: result.rows[0] };
        });
        if (!outcome) return apiError(404, 'Token not found.');
        return { status: 200, body: outcome };
      }

      return apiError(404, 'Platform control route not found.');
    } catch (error) {
      if (error?.code === 'owner_invite_email_delivery_failed') return apiError(502, error.message);
      if (error?.code === 'urs_email_delivery_failed') return apiError(502, error.message);
      if (error?.code === '23505') return apiError(409, 'That email, tenant slug, or account already exists.');
      console.error('Platform control request failed:', error.message);
      return apiError(500, 'Platform control request failed.');
    }
  }

  const runSystemHealthAlert = async () => {
    const [service, disk, db] = await Promise.all([
      Promise.resolve(serviceMetrics()),
      Promise.resolve(diskMetrics()),
      dbMetrics(pool),
    ]);
    const alerts = collectAlerts({ service, disk, db });
    if (alerts.length === 0) return { ok: true, alerts, sent: false, reason: 'no_alerts' };
    if (!ownerInviteMailer?.sendSystemAlert) return { ok: true, alerts, sent: false, reason: ownerInviteMailer?.error || 'email_not_configured' };
    const now = Date.now();
    const dueKinds = alerts.filter((a) => now - (lastSystemAlertAt.get(a.kind) || 0) >= ALERT_COOLDOWN_MS);
    if (dueKinds.length === 0) return { ok: true, alerts, sent: false, reason: 'cooldown' };
    const recipients = [];
    const extra = String(process.env.PLATFORM_ALERT_EMAIL || '').split(',').map(normalizeEmail).filter(validEmail);
    for (const email of extra) if (!recipients.includes(email)) recipients.push(email);
    try {
      const admins = await pool.query(`SELECT email FROM platform_admins WHERE active = TRUE`);
      for (const row of admins.rows || []) {
        const email = normalizeEmail(row.email);
        if (validEmail(email) && !recipients.includes(email)) recipients.push(email);
      }
    } catch {}
    if (recipients.length === 0) return { ok: true, alerts, sent: false, reason: 'no_recipients' };
    const appUrl = String(process.env.PUBLIC_APP_URL || '').trim() || 'https://app.nayotecsolutions.com';
    await Promise.all(recipients.map((email) => ownerInviteMailer.sendSystemAlert({
      email, alerts: dueKinds, service, disk, db, thresholdPercent: ALERT_THRESHOLD_PERCENT, appUrl,
    })));
    for (const a of dueKinds) lastSystemAlertAt.set(a.kind, now);
    return { ok: true, alerts, sent: true, recipients, alertedKinds: dueKinds.map((a) => a.kind) };
  };

  const runDataBackup = async (backupDir) => {
    if (!pool) return { ok: false, reason: 'not_configured' };
    if (!backupDir) return { ok: false, reason: 'no_backup_dir' };
    await fs.promises.mkdir(backupDir, { recursive: true });
    const tenantsResult = await pool.query(`SELECT id, pharmacy_id, slug, name, status, plan_code, subscription_status, subscription_expires_at, created_at, updated_at FROM pharmacy_tenants ORDER BY created_at ASC`);
    const tenants = tenantsResult.rows || [];
    const exportedAt = new Date().toISOString();
    const stamp = exportedAt.replace(/[:.]/g, '-');
    const files = [];
    for (const tenant of tenants) {
      const records = await transaction(async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.id]);
        const result = await client.query(`SELECT record_type, record_id, data, updated_at FROM tenant_business_records WHERE tenant_id = $1 ORDER BY record_type, record_id`, [tenant.id]);
        return result.rows || [];
      });
      const safeName = String(tenant.pharmacy_id || tenant.slug || tenant.id).replace(/[^a-zA-Z0-9._-]+/g, '_');
      const tenantDir = path.join(backupDir, safeName);
      await fs.promises.mkdir(tenantDir, { recursive: true });
      const payload = { exportedAt, tenant, recordCount: records.length, records };
      const snapshotName = `${stamp}.json`;
      const json = JSON.stringify(payload);
      await fs.promises.writeFile(path.join(tenantDir, snapshotName), json);
      await fs.promises.writeFile(path.join(tenantDir, 'latest.json'), json);
      let drive = null;
      if (googleDriveBackup?.enabled) {
        try {
          drive = await googleDriveBackup.uploadTenantSnapshot({ pharmacyId: safeName, fileName: 'latest.json', json });
          console.log(`[backup] uploaded ${safeName}/latest.json to Google Drive`);
        } catch (error) {
          drive = { error: error instanceof Error ? error.message : String(error) };
          console.error(`[backup] Google Drive upload failed for ${safeName}:`, drive.error);
        }
      }
      // Keep retention tight because backups can run frequently.
      const snaps = (await fs.promises.readdir(tenantDir)).filter((n) => /^\d{4}-\d{2}-\d{2}T.*\.json$/.test(n)).sort();
      const keep = 120; // last 120 snapshots per pharmacy
      const old = snaps.slice(0, Math.max(0, snaps.length - keep));
      await Promise.all(old.map((n) => fs.promises.unlink(path.join(tenantDir, n)).catch(() => {})));
      files.push({ folder: safeName, snapshot: snapshotName, records: records.length, tenantId: tenant.id, pharmacyId: tenant.pharmacy_id, drive });
    }
    const manifest = { exportedAt, tenantCount: tenants.length, files };
    await fs.promises.writeFile(path.join(backupDir, `manifest-${stamp}.json`), JSON.stringify(manifest, null, 2));
    await fs.promises.writeFile(path.join(backupDir, 'latest-manifest.json'), JSON.stringify(manifest, null, 2));
    const manifests = (await fs.promises.readdir(backupDir)).filter((n) => /^manifest-.*\.json$/.test(n)).sort();
    const oldManifests = manifests.slice(0, Math.max(0, manifests.length - 1440));
    await Promise.all(oldManifests.map((n) => fs.promises.unlink(path.join(backupDir, n)).catch(() => {})));
    return { ok: true, exportedAt, tenantCount: tenants.length, filesCount: files.length, backupDir };
  };

  return { handle, handleUrs, runSystemHealthAlert, runDataBackup };
}
