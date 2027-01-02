/*
 * Pharmacy Manager central server (local host computer).
 *
 * - Serves the built web app from ./dist
 * - Holds all pharmacy data in memory, persisted to data/pharmacy-manager.json
 *   plus an append-only change log (data/pharmacy-manager.log) so that each sale
 *   writes only its own changes instead of rewriting the whole database.
 * - Runs every query and business transaction on the server, applying staff
 *   permissions before any data leaves this computer.
 *
 * The on-disk JSON format ({ version, revision, records: [{ key, table, id, data }] })
 * is unchanged from earlier releases, so existing databases and backups load as-is.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createUpdater } from '../scripts/updater.mjs';
import { createTailscale, isTailscaleIP } from '../scripts/tailscale.mjs';
import { formatPhone } from '../scripts/phone.mjs';
import { createKeepAwake } from '../scripts/keep-awake.mjs';
import { choosePrimaryLan, isWindowsHotspotInterface, mergeWindowsNetworkInterfaces } from '../scripts/network-info.mjs';
import { createUpdateFinder } from '../scripts/update-finder.mjs';
import { clearEfrisCredentials, configureEfrisCredentials, efrisCredentialStatus, submitEfrisInvoice, testEfrisConnection } from '../scripts/efris.mjs';
import { clearGlovoPartner, configureGlovoPartner, glovoPartnerConfig, glovoPartnerStatus } from '../scripts/glovo-partner.mjs';
import { createSecurityMonitor } from './security-monitor.mjs';
import { createPlatformControl } from './platform-control.mjs';
import { createGoogleDriveBackup } from './google-drive-backup.mjs';
import { ensurePlatformAdminPasswordResetSchema } from './platform-admin-password-reset-migration.mjs';
import { ensurePlatformSubscriptionSchema } from './platform-subscription-migration.mjs';
import { ensureTenantOwnerPasswordResetSchema } from './tenant-owner-password-reset-migration.mjs';
import { ensurePharmacyIdSchema } from './pharmacy-id-migration.mjs';
import { ensureSubscriptionPlanSchema } from './subscription-plan-migration.mjs';
import { createSubscriptionReminderService } from './subscription-reminders.mjs';
import { createOwnerInviteMailer } from './owner-invitation-email.mjs';
import { createReleasePublisher, deployedVersion } from './release-publisher.mjs';
import { createTenantAuth } from './tenant-auth.mjs';
import { BUSINESS_RECORD_TYPES } from './business-record-types.mjs';
import { shouldBlockLegacyRequest } from './deployment-mode.mjs';
import { resolveTenantRequestIdentity, tenantRequestError } from './tenant-request-boundary.mjs';
import { createTenantBusinessStore } from './tenant-business-store.mjs';
import { createTenantBusinessApi } from './tenant-business-api.mjs';
import { createTenantRecordStore } from './tenant-engine-store.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  const envPath = path.join(ROOT, '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m && !Object.prototype.hasOwnProperty.call(process.env, m[1])) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
} catch (e) { console.warn('Could not load .env:', e.message); }

const DIST = path.join(ROOT, 'dist');
const DATA_DIR = path.resolve(process.env.PHARMACY_DATA_DIR || path.join(ROOT, 'data'));
const SESSION_FILE = path.join(DATA_DIR, 'sessions.json');
const CLIENT_DEVICES_FILE = path.join(DATA_DIR, 'client-devices.json');
const PORT = Number(process.env.PHARMACY_PORT || process.env.PORT || 4174);
const HOST = process.env.PHARMACY_HOST || '0.0.0.0';
const TIMEZONE = process.env.PHARMACY_TIMEZONE || 'Africa/Kampala';
const TENANT_SAAS_MODE = process.env.PHARMACY_SAAS_MODE === '1';
const BACKUP_KEEP = Math.max(3, Number(process.env.PHARMACY_BACKUP_KEEP || 30));
const SESSION_IDLE_DAYS = Math.max(1, Number(process.env.PHARMACY_SESSION_DAYS || 30));
const appVersion = fs.existsSync(path.join(ROOT, 'VERSION.txt'))
  ? fs.readFileSync(path.join(ROOT, 'VERSION.txt'), 'utf8').split(/\r?\n/)[0].trim()
  : 'unknown';
const deploymentVersion = deployedVersion(appVersion, process.env);
const securityMonitor = TENANT_SAAS_MODE
  ? {
      record() {}, setInstallationName() {}, setNotificationsEnabled() {}, scanIntegrity() { return []; },
      async flush() { return {}; }, async heartbeat() { return {}; }, status() { return { enabled: false }; },
      readQueue() { return []; }, ensureBaseline() { return null; },
    }
  : createSecurityMonitor({
      root: ROOT,
      dataDir: DATA_DIR,
      appVersion,
    });
function platformPgOptions(databaseUrl) {
  const externalTls = /(?:sslmode=require|render\.com)/i.test(databaseUrl);
  return {
    connectionString: databaseUrl,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(externalTls ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}
let platformPool = null;
if (process.env.DATABASE_URL) {
  try {
    const { Pool } = await import('pg');
    platformPool = new Pool(platformPgOptions(process.env.DATABASE_URL));
    platformPool.on('error', (error) => console.error('Platform PostgreSQL pool error:', error.message));
  } catch (error) {
    console.error('Platform PostgreSQL is configured but the pg driver could not be loaded:', error.message);
  }
}
if (platformPool) {
  try {
    const migrated = await ensurePlatformAdminPasswordResetSchema(platformPool);
    console.info(migrated
      ? 'Applied the platform admin password reset schema migration.'
      : 'Platform admin password reset schema is already present.');
  } catch (error) {
    console.error(
      'Platform admin password reset schema migration failed; password recovery is unavailable until it is applied:',
      error.code || error.message,
    );
  }
  try {
    const migrated = await ensurePlatformSubscriptionSchema(platformPool);
    console.info(migrated
      ? 'Applied the platform subscription token schema migration.'
      : 'Platform subscription token schema is already present.');
  } catch (error) {
    console.error(
      'Platform subscription token schema migration failed; subscription tokens are unavailable until it is applied:',
      error.code || error.message,
    );
  }
  try {
    const migrated = await ensureTenantOwnerPasswordResetSchema(platformPool);
    console.info(migrated
      ? 'Applied the tenant owner password reset schema migration.'
      : 'Tenant owner password reset schema is already present.');
  } catch (error) {
    console.error(
      'Tenant owner password reset schema migration failed; owner password recovery is unavailable until it is applied:',
      error.code || error.message,
    );
  }
  try {
    const migrated = await ensurePharmacyIdSchema(platformPool);
    console.info(migrated
      ? 'Applied the short pharmacy ID schema migration.'
      : 'Short pharmacy ID schema is already present.');
  } catch (error) {
    console.error(
      'Short pharmacy ID migration failed; existing tenant IDs were not updated:',
      error.code || error.message,
    );
  }
  try {
    const migrated = await ensureSubscriptionPlanSchema(platformPool);
    console.info(migrated
      ? 'Consolidated legacy tenant packages into the Complete package.'
      : 'Tenant packages already use Trial and Complete.');
  } catch (error) {
    console.error(
      'Subscription plan migration failed; legacy package labels may remain until it is applied:',
      error.code || error.message,
    );
  }
}
const releasePublisher = createReleasePublisher({
  env: process.env,
  version: appVersion,
});
const ownerInviteMailer = createOwnerInviteMailer(process.env);
const googleDriveBackup = createGoogleDriveBackup(process.env);
const platformControl = createPlatformControl({
  pool: platformPool,
  bootstrapSecret: process.env.PLATFORM_ADMIN_BOOTSTRAP_SECRET || '',
  ownerInviteMailer,
  releasePublisher,
  backupDir: path.join(DATA_DIR, 'platform-backups'),
  googleDriveBackup,
});
const tenantAuth = createTenantAuth({ pool: platformPool, ownerInviteMailer });
// Hosted subscription reminders run on the control-plane database: owners are
// emailed before expiry, admins on expiry day, and expired pharmacies can be
// suspended automatically when that setting is enabled.
if (platformPool) createSubscriptionReminderService({ pool: platformPool, mailer: ownerInviteMailer }).start();
// Automatic resource-usage alerts (email when web/db/disk usage goes above 50%).
if (platformPool && typeof platformControl.runSystemHealthAlert === 'function') {
  const runSystemHealthAlert = async () => {
    try {
      const result = await platformControl.runSystemHealthAlert();
      if (result?.sent) console.log(`[monitor] sent usage alert to ${(result.recipients || []).join(', ')}`);
    } catch (error) {
      console.error('[monitor] system health alert failed:', error?.message || error);
    }
  };
  setTimeout(() => { void runSystemHealthAlert(); }, 30_000).unref?.();
  setInterval(() => { void runSystemHealthAlert(); }, 15 * 60 * 1000).unref?.();
}
// Automatic tenant data export (JSON snapshots on server disk, pharmacy-wise folders).
if (platformPool && typeof platformControl.runDataBackup === 'function') {
  const runDataBackup = async () => {
    try {
      const result = await platformControl.runDataBackup(path.join(DATA_DIR, 'platform-backups'));
      if (result?.ok) console.log(`[backup] tenant data export saved (${result.tenantCount} tenants) at ${result.exportedAt}`);
      else console.warn('[backup] tenant data export skipped:', result?.reason || 'unknown');
    } catch (error) {
      console.error('[backup] tenant data export failed:', error?.message || error);
    }
  };
  setTimeout(() => { void runDataBackup(); }, 60_000).unref?.();
  setInterval(() => { void runDataBackup(); }, 15 * 60 * 1000).unref?.();
}
const tenantBusinessStore = platformPool ? createTenantBusinessStore(platformPool) : null;
const tenantBusinessApi = tenantBusinessStore ? createTenantBusinessApi(tenantBusinessStore) : null;
const tenantRecordStore = platformPool && TENANT_SAAS_MODE ? createTenantRecordStore(platformPool) : null;

const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const keyOf = (table, id) => `${table}:${id}`;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ref = (prefix) => `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
class UserError extends Error {}
const fail = (message) => { throw new UserError(message); };

const ALL_TABLES = new Set(BUSINESS_RECORD_TYPES);
const PAYMENT_METHODS = ['cash', 'mobile_money', 'bank', 'card'];

/* ------------------------------------------------------------------ storage */

if (!TENANT_SAAS_MODE) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const legacyRecoveryCredentialPath = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
    'Pharmacy Manager',
    'account-recovery-email.json',
  );
  for (const legacyFile of [legacyRecoveryCredentialPath, path.join(DATA_DIR, 'account-recovery-codes.json')]) {
    try { fs.rmSync(legacyFile, { force: true }); }
    catch (error) { console.warn(`Could not remove a retired account-recovery data file: ${error.message}`); }
  }
}
/*
 * Two separate data sets ("stores"): Retail (the original data folder) and Wholesale
 * (data/wholesale). Each has its own stock, prices, customers, sales, books, settings,
 * change log and backups. Staff accounts (profiles, local_users) and sign-ins are shared:
 * they always live in the Retail store. Each request picks its store from the
 * X-Pharmacy-Mode header; all data work after that is synchronous, so it cannot mix stores.
 */
/* Shared by Retail and Wholesale: staff accounts and the INVENTORY (one stock for both sides:
 * products, batches, categories, suppliers, stock movements, stocktakes). Prices are set per
 * side: Wholesale keeps its own selling prices on the product (ws_sell_price, ws_pack_price).
 * Sales, purchases, customers, expenses, books and settings stay separate per side. */
const SHARED_TABLES = new Set(['profiles', 'local_users', 'products', 'batches', 'categories', 'suppliers', 'stock_ledger', 'stocktakes', 'stocktake_items', 'till_devices', 'glovo_orders']);
const INVENTORY_TABLES = ['categories', 'suppliers', 'products', 'batches', 'stock_ledger', 'stocktakes', 'stocktake_items'];
/* Settings that belong to the whole system, not to one mode (kept in the Retail settings). */
const SYSTEM_SETTING_KEYS = ['preferred_lan_ip', 'update_url', 'wholesale_enabled', 'app_name', 'edition', 'backup_time', 'backup_time_2', 'backup_folder', 'session_timeout_minutes', 'hide_owner_account', 'hide_glovo_sales_card', 'hide_efris', 'report_watermark', 'feedback_sounds', 'pharmacy_id'];
function makeStore(name, dir) {
  return { name, dir, dbFile: path.join(dir, 'pharmacy-manager.json'), logFile: path.join(dir, 'pharmacy-manager.log'), backupDir: path.join(dir, 'backups'), tables: new Map(), revision: 0, logFd: null, logLines: 0, lastAutoBackup: null, ready: false };
}
const RETAIL = makeStore('retail', DATA_DIR);
const WHOLESALE = makeStore('wholesale', path.join(DATA_DIR, 'wholesale'));
const STORES = [RETAIL, WHOLESALE];
let S = RETAIL; // the store of the request being handled
const storeOf = (table) => (SHARED_TABLES.has(table) ? RETAIL : S);
const isWholesale = () => S === WHOLESALE;

function tableMap(table, store = storeOf(table)) { let m = store.tables.get(table); if (!m) { m = new Map(); store.tables.set(table, m); } return m; }
const tableOfKey = (key) => key.slice(0, key.indexOf(':'));
function setRecord(rec, store = storeOf(rec.table)) { tableMap(rec.table, store).set(rec.key, rec); }
function deleteKey(key, store = storeOf(tableOfKey(key))) { store.tables.get(tableOfKey(key))?.delete(key); }
function getRecord(key, store = storeOf(tableOfKey(key))) { return store.tables.get(tableOfKey(key))?.get(key) || null; }
function allRecords(store = S) { const out = []; for (const m of store.tables.values()) for (const r of m.values()) out.push(r); return out; }
/* Full hosted tenant snapshot: Retail tables under their own names, Wholesale-only tables
 * prefixed with `wholesale_` (the same layout used in tenant_business_records). */
function allTenantRecords() {
  const out = allRecords(RETAIL);
  for (const rec of allRecords(WHOLESALE)) out.push({ ...rec, key: `${WHOLESALE_RECORD_PREFIX}${rec.key}`, table: `${WHOLESALE_RECORD_PREFIX}${rec.table}` });
  return out;
}

function loadDatabase(store = S) {
  if (fs.existsSync(store.dbFile)) {
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(store.dbFile, 'utf8')); } catch (e) { console.error(`Database file ${store.dbFile} is not valid JSON. Refusing to start so it is not overwritten: ${e.message}`); process.exit(2); }
    if (!parsed || !Array.isArray(parsed.records)) { console.error('Database file has an unexpected format. Refusing to start.'); process.exit(2); }
    store.revision = Number(parsed.revision || 0);
    for (const r of parsed.records) {
      if (!(r && typeof r.key === 'string' && r.table && r.data)) continue;
      if (store !== RETAIL && SHARED_TABLES.has(r.table)) { if (INVENTORY_TABLES.includes(r.table)) (store.pendingInventory ||= []).push(r); continue; }
      setRecord(r, store);
    }
  }
  if (fs.existsSync(store.logFile)) {
    const lines = fs.readFileSync(store.logFile, 'utf8').split('\n');
    let replayed = 0;
    for (const line of lines) {
      if (!line.trim()) continue;
      let change;
      try { change = JSON.parse(line); } catch { console.warn('Ignoring an incomplete final change-log entry (likely a power cut during a save).'); break; }
      for (const k of change.dels || []) { if (store !== RETAIL && SHARED_TABLES.has(tableOfKey(k))) { if (store.pendingInventory) store.pendingInventory = store.pendingInventory.filter((x) => x.key !== k); continue; } deleteKey(k, store); }
      for (const r of change.puts || []) { if (store !== RETAIL && SHARED_TABLES.has(r.table)) { if (INVENTORY_TABLES.includes(r.table)) { store.pendingInventory = (store.pendingInventory || []).filter((x) => x.key !== r.key); store.pendingInventory.push(r); } continue; } setRecord(r, store); }
      store.revision = Math.max(store.revision, Number(change.rev || 0));
      replayed++;
    }
    if (replayed) console.log(`Recovered ${replayed} saved change(s) from the ${store.name} change log.`);
  }
}

function writeFullDatabase(store = S) {
  fs.mkdirSync(store.dir, { recursive: true });
  const tmp = `${store.dbFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, mode: store.name, revision: store.revision, saved_at: now(), records: allRecords(store) }), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, store.dbFile);
  } catch (error) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw new Error(`Could not save the pharmacy database at ${store.dbFile}: ${error.message}`);
  }
}

function compact(store = S) {
  writeFullDatabase(store);
  if (store.logFd !== null) { try { fs.closeSync(store.logFd); } catch { /* ignore */ } store.logFd = null; }
  fs.writeFileSync(store.logFile, '');
  store.logLines = 0;
}
const compactAll = () => { for (const s of STORES) if (s.ready && s.logLines > 0) { try { compact(s); } catch (e) { console.error(e.message); } } };

function appendChange(store, change) {
  fs.mkdirSync(store.dir, { recursive: true });
  if (store.logFd === null) store.logFd = fs.openSync(store.logFile, 'a');
  fs.writeSync(store.logFd, JSON.stringify(change) + '\n');
  try { fs.fsyncSync(store.logFd); } catch { /* some file systems do not support fsync */ }
  store.logLines++;
  if (store.logLines >= 400) { try { compact(store); } catch (e) { console.error(e.message); } }
}

/* Transactions: every change goes through tx(). On error all changes made in the
 * transaction are rolled back in memory and nothing is written to disk. */
let current = null;
/* Set only while a hosted tenant request is being handled (serialized by the tenant mutex). */
let tenantContext = null;
/* Hosted tenants keep Retail rows under their normal table name and Wholesale-only rows
 * under a `wholesale_` prefix in tenant_business_records, so both businesses persist. */
const WHOLESALE_RECORD_PREFIX = 'wholesale_';
const tkey = (store, key) => `${store.name}|${key}`;
function queueTenantChanges(transaction) {
  if (!tenantContext) return;
  for (const put of transaction.puts.values()) {
    const rec = put.rec;
    const stored = put.store === WHOLESALE
      ? { ...rec, table: `${WHOLESALE_RECORD_PREFIX}${rec.table}`, key: `${WHOLESALE_RECORD_PREFIX}${rec.key}` }
      : rec;
    tenantContext.changes.set(tkey(put.store, rec.key), { type: 'put', rec: stored });
  }
  for (const del of transaction.dels.values()) {
    const key = del.store === WHOLESALE ? `${WHOLESALE_RECORD_PREFIX}${del.key}` : del.key;
    tenantContext.changes.set(tkey(del.store, del.key), { type: 'del', key });
  }
}
function tx(fn) {
  if (current) return fn();
  current = { originals: new Map(), puts: new Map(), dels: new Map() };
  const t = current;
  try {
    const result = fn();
    current = null;
    if (tenantContext) {
      queueTenantChanges(t);
      return result;
    }
    for (const store of STORES) {
      const puts = [...t.puts.values()].filter((p) => p.store === store).map((p) => p.rec);
      const dels = [...t.dels.values()].filter((d) => d.store === store).map((d) => d.key);
      if (!puts.length && !dels.length) continue;
      store.revision++;
      appendChange(store, { rev: store.revision, at: now(), puts, dels });
      if (store === RETAIL && (puts.some((r) => r.table === 'batches' || r.table === 'products') || dels.some((k) => k.startsWith('batches:') || k.startsWith('products:')))) scheduleLowStockCheck();
    }
    return result;
  } catch (error) {
    current = null;
    for (const o of t.originals.values()) { if (o.rec) setRecord(o.rec, o.store); else deleteKey(o.key, o.store); }
    throw error;
  }
}
function track(key, store = storeOf(tableOfKey(key))) { if (!current) throw new Error('Internal error: data change outside a transaction.'); const k = tkey(store, key); if (!current.originals.has(k)) current.originals.set(k, { store, key, rec: getRecord(key, store) }); }
function putRecord(rec, store = storeOf(rec.table)) { track(rec.key, store); setRecord(rec, store); const k = tkey(store, rec.key); current.puts.set(k, { store, rec }); current.dels.delete(k); }

function makeRecord(table, data) {
  const rawId = data.id ?? (table === 'settings' ? 1 : uuid());
  const id = table === 'settings' && /^\d+$/.test(String(rawId)) ? Number(rawId) : rawId;
  const row = { ...data, id };
  if (!row.created_at && table !== 'settings') row.created_at = now();
  if (table === 'products' || table === 'settings') row.updated_at = now();
  return { key: keyOf(table, id), table, id, data: row };
}
/* Wholesale reads see the system-wide settings from Retail. */
function withSystemSettings(row) {
  if (S === RETAIL || !row) return row;
  const r = RETAIL.tables.get('settings')?.get(keyOf('settings', 1))?.data || {};
  const out = { ...row }; for (const k of SYSTEM_SETTING_KEYS) out[k] = r[k] ?? null; return out;
}
/* Wholesale sees the shared products with its own prices. Not set yet: the Retail
 * "wholesale price" if one was entered, else the Retail selling price. */
function withSidePrices(d) {
  if (S === RETAIL || !d) return d;
  const sell = d.ws_sell_price !== undefined && d.ws_sell_price !== null ? Number(d.ws_sell_price) : Number(d.wholesale_price) > 0 ? Number(d.wholesale_price) : Number(d.sell_price || 0);
  return { ...d, retail_sell_price: d.sell_price, retail_pack_price: d.pack_price ?? null, sell_price: sell, pack_price: d.ws_pack_price ?? null };
}
const overlay = (table, d) => (table === 'settings' ? withSystemSettings(d) : table === 'products' ? withSidePrices(d) : d);
function rows(table) { const m = storeOf(table).tables.get(table); const list = m ? [...m.values()].map((r) => r.data) : []; return S !== RETAIL && (table === 'settings' || table === 'products') ? list.map((d) => overlay(table, d)) : list; }
function byId(table, id) { const d = storeOf(table).tables.get(table)?.get(keyOf(table, id))?.data || null; return overlay(table, d); }
function put(table, values) {
  const list = (Array.isArray(values) ? values : [values]).map((v) => makeRecord(table, table === 'settings' ? { ...(v || {}), app_name: DEFAULT_APP_NAME } : v || {}));
  for (const rec of list) {
    if (tenantContext && table === 'settings') {
      // Hosted tenants keep the platform-issued pharmacy ID and fixed product name.
      rec.data.pharmacy_id = tenantContext.identity.tenantPharmacyId;
      rec.data.app_name = DEFAULT_APP_NAME;
    }
    if (table === 'settings' && S !== RETAIL) {
      // System-wide settings changed while in Wholesale are saved in Retail.
      const sys = Object.fromEntries(SYSTEM_SETTING_KEYS.filter((k) => k in rec.data).map((k) => [k, rec.data[k]]));
      const retail = RETAIL.tables.get('settings')?.get(rec.key)?.data;
      if (retail && Object.keys(sys).some((k) => retail[k] !== sys[k])) putRecord({ ...rec, data: { ...retail, ...sys, updated_at: now() } }, RETAIL);
      for (const k of SYSTEM_SETTING_KEYS) delete rec.data[k];
    }
    if (table === 'products' && S !== RETAIL) {
      // Prices changed from Wholesale are Wholesale prices; Retail prices stay as they are.
      const raw = RETAIL.tables.get('products')?.get(rec.key)?.data;
      const cur = raw ? withSidePrices(raw) : null;
      const d = rec.data;
      const num = (v) => (v === null || v === '' ? null : Number(v || 0));
      // A price left as it was (or not sent) keeps the saved Wholesale price, so editing other
      // details does not fix a price that still follows Retail.
      d.ws_sell_price = d.sell_price === undefined || (cur && num(d.sell_price) === num(cur.sell_price)) ? (raw ? raw.ws_sell_price ?? null : num(d.sell_price)) : num(d.sell_price);
      d.ws_pack_price = d.pack_price === undefined || (cur && num(d.pack_price) === num(cur.pack_price)) ? (raw ? raw.ws_pack_price ?? null : num(d.pack_price)) : num(d.pack_price);
      d.sell_price = raw ? raw.sell_price : d.ws_sell_price;
      d.pack_price = raw ? (raw.pack_price ?? null) : d.ws_pack_price;
      // Selling-price multipliers are per side too. Older clients sent the Retail field while
      // on Wholesale; treat that change as the Wholesale multiplier and never overwrite Retail.
      const retailMultiplier = raw ? raw.sell_price_multiplier ?? null : null;
      if (d.ws_sell_price_multiplier === undefined) d.ws_sell_price_multiplier = raw ? raw.ws_sell_price_multiplier ?? null : null;
      if (raw && JSON.stringify(d.sell_price_multiplier ?? null) !== JSON.stringify(retailMultiplier)) {
        d.ws_sell_price_multiplier = d.sell_price_multiplier ?? null;
      }
      d.sell_price_multiplier = retailMultiplier;
      delete d.retail_sell_price; delete d.retail_pack_price;
    }
    if (table === 'stock_ledger' && !rec.data.side) rec.data.side = S.name;
    if (table === 'categories') {
      // One category per name (any capitals or spaces).
      const norm = (x) => String(x || '').trim().replace(/\s+/g, ' ').toLowerCase();
      const same = [...(RETAIL.tables.get('categories')?.values() || [])].find((r) => r.key !== rec.key && norm(r.data.name) === norm(rec.data.name));
      if (same) { if (RETAIL.tables.get('categories')?.has(rec.key)) fail(`There is already a category called "${same.data.name}".`); rec.data = same.data; continue; }
    }
    putRecord(rec);
  }
  return list.map((r) => overlay(table, r.data));
}
function remove(keys, targetStore = null) {
  for (const key of keys) { const store = targetStore || storeOf(tableOfKey(key)); if (!getRecord(key, store)) continue; track(key, store); deleteKey(key, store); const k = tkey(store, key); current.puts.delete(k); current.dels.set(k, { store, key }); }
}

/* Opens the Wholesale data set the first time it is used (creates it if new). */
function openStore(store) {
  if (store.ready) return store;
  if (tenantContext) {
    const prev = S; S = store;
    try {
      if (store === WHOLESALE) {
        const cfg = byId('settings', 1);
        const needsSetup = !cfg || !cfg.migrations;
        tx(() => {
          ensureSeed();
          if (needsSetup) copyRetailSetup({ settings: true, accounts: true });
          migrate();
        });
      } else {
        tx(() => { ensureSeed(); migrate(); });
      }
      store.ready = true;
    } finally { S = prev; }
    return store;
  }
  const prev = S; S = store;
  const fresh = store !== RETAIL && !fs.existsSync(store.dbFile);
  try {
    loadDatabase(store);
    // A new Wholesale data set starts with every Retail setting and the chart of accounts, so
    // nothing set up for Retail is missing. The stock is shared; sales and money start empty.
    if (fresh) tx(() => copyRetailSetup({ settings: true, accounts: true }));
    if (store !== RETAIL) mergeWholesaleInventory(store);
    ensureSeed(); migrate(); mergeDuplicateCategories(); compact(store); store.ready = true;
    if (fresh) console.log('Wholesale data set created with the Retail settings.');
  } finally { S = prev; }
  return store;
}
/* R20: Retail and Wholesale use one inventory. Stock that an older version kept separately in
 * Wholesale is moved into the shared inventory once: a product with the same name and strength
 * is joined with the Retail one (stock added together, Wholesale price kept as the Wholesale
 * price); other products, batches and stock movements are added as they are. */
function mergeWholesaleInventory(store) {
  const pending = store.pendingInventory || [];
  store.pendingInventory = null;
  if (!pending.length) return;
  const norm = (x) => String(x || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const byTable = (t) => pending.filter((r) => r.table === t).map((r) => r.data);
  const shared = (t) => [...(RETAIL.tables.get(t)?.values() || [])].map((r) => r.data);
  const remap = { categories: new Map(), suppliers: new Map(), products: new Map(), batches: new Map(), stocktakes: new Map() };
  const prev = S; S = RETAIL;
  let moved = 0;
  try {
    tx(() => {
      for (const t of ['categories', 'suppliers']) {
        const have = shared(t);
        for (const d of byTable(t)) {
          const hit = have.find((x) => x.id === d.id) || have.find((x) => norm(x.name) === norm(d.name));
          if (hit) { remap[t].set(d.id, hit.id); continue; }
          put(t, d); have.push(d); moved++;
        }
      }
      const fk = (t, id) => (id == null ? id : remap[t].get(id) ?? id);
      const have = shared('products');
      for (const d of byTable('products')) {
        const hit = have.find((x) => x.id === d.id) || have.find((x) => norm(x.name) === norm(d.name) && norm(x.strength) === norm(d.strength) && norm(x.base_unit) === norm(d.base_unit));
        if (hit) {
          remap.products.set(d.id, hit.id);
          if (hit.ws_sell_price == null) put('products', { ...hit, ws_sell_price: Number(d.sell_price || 0), ws_pack_price: d.pack_price ?? null });
          continue;
        }
        put('products', { ...d, category_id: fk('categories', d.category_id), supplier_id: fk('suppliers', d.supplier_id), ws_sell_price: Number(d.sell_price || 0), ws_pack_price: d.pack_price ?? null });
        have.push(d); moved++;
      }
      const ids = (t) => new Set(shared(t).map((x) => x.id));
      const haveB = ids('batches');
      for (const d of byTable('batches')) {
        if (haveB.has(d.id)) continue;
        put('batches', { ...d, product_id: fk('products', d.product_id), supplier_id: fk('suppliers', d.supplier_id) }); moved++;
      }
      const haveL = ids('stock_ledger');
      for (const d of byTable('stock_ledger')) if (!haveL.has(d.id)) { put('stock_ledger', { ...d, product_id: fk('products', d.product_id), side: d.side || 'wholesale' }); moved++; }
      const haveT = ids('stocktakes');
      for (const d of byTable('stocktakes')) if (!haveT.has(d.id)) { put('stocktakes', d); moved++; }
      const haveTI = ids('stocktake_items');
      for (const d of byTable('stocktake_items')) if (!haveTI.has(d.id)) { put('stocktake_items', { ...d, product_id: fk('products', d.product_id) }); moved++; }
    });
    // Wholesale sales and purchases point at the joined products.
    if (remap.products.size || remap.suppliers.size) {
      S = store;
      tx(() => {
        for (const t of ['sale_items', 'purchase_items']) {
          const ch = rows(t).filter((x) => remap.products.has(x.product_id) && remap.products.get(x.product_id) !== x.product_id).map((x) => ({ ...x, product_id: remap.products.get(x.product_id) }));
          if (ch.length) put(t, ch);
        }
        for (const t of ['purchases', 'supplier_payments']) {
          const ch = rows(t).filter((x) => remap.suppliers.has(x.supplier_id) && remap.suppliers.get(x.supplier_id) !== x.supplier_id).map((x) => ({ ...x, supplier_id: remap.suppliers.get(x.supplier_id) }));
          if (ch.length) put(t, ch);
        }
      });
    }
  } finally { S = prev; }
  compact(RETAIL); compact(store);
  console.log(`Wholesale stock joined with the shared inventory (${moved} record(s) added).`);
}

/* Changes a product's pack units (e.g. box of 100 → box of 50, or strip → blister of 14) from
 * Receive stock or Products. Stock is counted in the base unit, so it does not change; prices
 * per pack are adjusted so the price per base unit stays the same (Retail and Wholesale). */
function updatePackUnits(auth, args) {
  if (!can(auth, 'can_manage_products') && !can(auth, 'can_edit_purchases')) fail('Your account is not permitted to change pack units. Ask an administrator.');
  const raw = RETAIL.tables.get('products')?.get(keyOf('products', args.p_product_id))?.data;
  if (!raw) fail('Product not found.');
  const unitName = (v, fallback) => { const x = String(v ?? '').trim().toLowerCase().slice(0, 30); return x || fallback; };
  const size = (v, fallback) => { if (v === undefined || v === null || v === '') return fallback; const n = Number(v); if (!(n > 0) || !Number.isFinite(n)) fail('Units per pack must be more than 0.'); return Math.round(n * 10000) / 10000; };
  const next = { ...raw };
  next.purchase_unit = unitName(args.p_purchase_unit, raw.purchase_unit);
  next.purchase_to_base = size(args.p_purchase_to_base, Number(raw.purchase_to_base) || 1);
  next.sell_unit = unitName(args.p_sell_unit, raw.sell_unit);
  next.sell_to_base = size(args.p_sell_to_base, Number(raw.sell_to_base) || 1);
  if (next.sell_to_base > next.purchase_to_base) fail(`A ${next.sell_unit} cannot hold more ${raw.base_unit}s than a ${next.purchase_unit}.`);
  const kp = next.purchase_to_base / (Number(raw.purchase_to_base) || 1);
  const ks = next.sell_to_base / (Number(raw.sell_to_base) || 1);
  const scale = (v, k) => (v === null || v === undefined || v === '' ? v : Math.round(Number(v) * k * 100) / 100);
  if (ks !== 1) { next.sell_price = scale(raw.sell_price, ks); next.wholesale_price = scale(raw.wholesale_price, ks); next.ws_sell_price = scale(raw.ws_sell_price, ks); }
  if (kp !== 1) { next.pack_price = scale(raw.pack_price, kp); next.ws_pack_price = scale(raw.ws_pack_price, kp); }
  const changed = ['purchase_unit', 'purchase_to_base', 'sell_unit', 'sell_to_base'].filter((k) => String(next[k]) !== String(raw[k]));
  if (!changed.length) return withSidePrices(raw);
  const prev = S; S = RETAIL;
  try { put('products', { ...next, updated_at: now() }); } finally { S = prev; }
  const changes = Object.fromEntries([...changed, ...(ks !== 1 ? ['sell_price'] : []), ...(kp !== 1 && raw.pack_price ? ['pack_price'] : [])].map((k) => [k, { from: raw[k] ?? null, to: next[k] ?? null }]));
  audit(auth, 'update', 'products', raw.id, { name: raw.name, fields: Object.keys(changes), changes, note: 'Pack units changed; prices per pack adjusted to keep the same price per unit' });
  return S === RETAIL ? next : withSidePrices(next);
}

/* One category per name: joins categories that differ only in capitals or spaces, moving
 * their products to the one that is used most. */
function mergeDuplicateCategories() {
  const norm = (x) => String(x || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const cats = shared_rows('categories');
  const groups = new Map();
  for (const c of cats) { const k = norm(c.name); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); }
  const products = shared_rows('products');
  const uses = (id) => products.filter((p) => p.category_id === id).length;
  let removed = 0;
  const prev = S; S = RETAIL;
  try {
    tx(() => {
      for (const list of groups.values()) {
        if (list.length < 2) continue;
        list.sort((a, b) => uses(b.id) - uses(a.id) || String(a.created_at || '').localeCompare(String(b.created_at || '')));
        const [keep, ...extra] = list;
        const gone = new Set(extra.map((c) => c.id));
        const moveP = products.filter((p) => gone.has(p.category_id)).map((p) => ({ ...p, category_id: keep.id }));
        if (moveP.length) put('products', moveP);
        remove(extra.map((c) => keyOf('categories', c.id)));
        removed += extra.length;
      }
    });
  } finally { S = prev; }
  if (removed) console.log(`Removed ${removed} duplicate product categor${removed === 1 ? 'y' : 'ies'}.`);
  return removed;
}
const shared_rows = (t) => [...(RETAIL.tables.get(t)?.values() || [])].map((r) => r.data);

/* Copies set-up (not stock or money) from Retail into the current store (Wholesale).
 * Records keep their ids, so copying again updates instead of duplicating. */
const RETAIL_ONLY_SETTING_KEYS = new Set(['migrations', 'id', 'updated_at']);
function copyRetailSetup(what, auth = null) {
  if (S === RETAIL) fail('Open Wholesale first.');
  const from = (table) => [...(RETAIL.tables.get(table)?.values() || [])].map((r) => r.data);
  const out = {};
  if (what.settings) {
    const r = from('settings')[0] || {}; const mine = byId('settings', 1) || {};
    const copy = Object.fromEntries(Object.entries(r).filter(([k]) => !RETAIL_ONLY_SETTING_KEYS.has(k) && !SYSTEM_SETTING_KEYS.includes(k)));
    put('settings', { ...mine, ...copy, id: 1, migrations: mine.migrations || r.migrations || {} });
    out.settings = Object.keys(copy).length;
    // Report letterheads and templates come with the settings.
    const tpl = from('report_templates');
    if (tpl.length) put('report_templates', tpl);
  }
  if (what.accounts) {
    const have = new Set(rows('accounts').map((a) => a.code));
    const add = from('accounts').filter((a) => !have.has(a.code)).map((a) => ({ ...a, opening_balance: 0 }));
    if (add.length) put('accounts', add);
    out.accounts = add.length;
  }
  // Products, categories and suppliers are shared by Retail and Wholesale (one inventory), so
  // there is nothing to copy for them.
  if (what.categories || what.suppliers || what.products) out.shared = true;
  if (auth) audit(auth, 'copy_from_retail', 'wholesale', null, out);
  return out;
}

/* ------------------------------------------------------------------ backups */

/* Automatic backups: one every day at the backup time (Settings, default 20:00 / 8 PM,
 * pharmacy time zone). If the computer was off at that time, a catch-up copy is saved as
 * soon as the server starts again. */
const BACKUP_FILE_RE = /^pharmacy-manager-\d{4}-\d{2}-\d{2}(-startup|-manual-\d{4}|-selected-\d{4})?\.json$/;
function normalizeBackupTime(value, fallback = '20:00') {
  const t = String(value || '').trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : fallback;
}
function backupTimes() {
  const s = retailSettings();
  const t1 = normalizeBackupTime(s.backup_time || settings().backup_time || '20:00', '20:00');
  const t2raw = String(s.backup_time_2 ?? settings().backup_time_2 ?? '').trim();
  const t2 = t2raw ? normalizeBackupTime(t2raw, '') : '';
  return Array.from(new Set([t1, t2].filter(Boolean)));
}
function backupTime() { return backupTimes()[0] || '20:00'; }
function clockNow() { return new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()); }
/* Backup location chosen in Settings → Backups (a folder on the server computer, e.g. a USB
 * drive, a second disk or a OneDrive/Google Drive folder). Retail and Wholesale each get their
 * own sub-folder. Empty = the default folder next to the database. */
const backupFolderSetting = () => String(retailSettings().backup_folder || '').trim();
function chosenBackupDir(store = S) { const f = backupFolderSetting(); return f ? path.join(f, store === RETAIL ? 'Retail' : 'Wholesale') : null; }
function backupDirs(store = S) { const c = chosenBackupDir(store); return c && path.resolve(c) !== path.resolve(store.backupDir) ? [c, store.backupDir] : [store.backupDir]; }
function autoBackups(store = S, dir = chosenBackupDir(store) || store.backupDir) { try { return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => BACKUP_FILE_RE.test(f)).sort() : []; } catch { return []; } }
/* Backup notices for the administrators' screens (started / finished / problem). */
const backupEvents = []; let backupEventSeq = 0;
function backupEvent(kind, store, message, extra = {}) { pushNotice('backups', kind, store.name, message, extra); }
function pushNotice(audience, kind, mode, message, extra = {}) {
  backupEvents.push({ id: ++backupEventSeq, at: now(), audience, kind, mode, message, ...extra });
  while (backupEvents.length > 100) backupEvents.shift();
}
/* Low stock notices: when a product falls to or below its minimum stock level (or runs out),
 * everyone who can see stock gets a pop-up. The reorder list (Reports) shows them all. */
let lowState = null; let lowTimer = null;
function lowStockNow() {
  const day = today();
  const qty = new Map();
  const products = new Map([...(RETAIL.tables.get('products')?.values() || [])].map((r) => [r.id, r.data]));
  for (const r of RETAIL.tables.get('batches')?.values() || []) { const b = r.data; if (b.status === 'active' && (!tracksExpiry(products.get(b.product_id)) || !(b.expiry_date && b.expiry_date < day))) qty.set(b.product_id, (qty.get(b.product_id) || 0) + Number(b.quantity_base || 0)); }
  const out = new Map();
  for (const r of RETAIL.tables.get('products')?.values() || []) {
    const p = r.data; const min = Number(p.min_stock || 0);
    if (p.status !== 'active' || !(min > 0)) continue;
    const have = qty.get(p.id) || 0;
    if (have <= min) out.set(p.id, { state: have <= 0 ? 'out' : 'low', have, min, name: p.name, unit: p.base_unit || 'unit' });
  }
  return out;
}
function checkLowStock(initial = false) {
  lowTimer = null;
  let cur; try { cur = lowStockNow(); } catch (e) { console.error('Low stock check failed:', e.message); return; }
  if (!initial && lowState) {
    const fresh = [...cur.entries()].filter(([id, v]) => { const was = lowState.get(id); return !was || (was.state === 'low' && v.state === 'out'); });
    const fmt = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
    if (fresh.length > 5) pushNotice('stock', 'low_stock', 'shared', `${fresh.length} products are low on stock. See the Reorder list.`, { count: fresh.length });
    else for (const [id, v] of fresh) pushNotice('stock', v.state === 'out' ? 'out_of_stock' : 'low_stock', 'shared', v.state === 'out' ? `Out of stock: ${v.name}.` : `Low stock: ${v.name} - ${fmt(v.have)} ${plural(v.unit, v.have)} left (min ${fmt(v.min)}).`, { product_id: id, have: v.have, min: v.min });
  }
  lowState = cur;
}
const plural = (u, n) => (Number(n) === 1 || /s$/i.test(u) ? u : `${u}s`);
function scheduleLowStockCheck() { if (lowTimer || !lowState) return; lowTimer = setTimeout(() => checkLowStock(), 300); lowTimer.unref?.(); }
function writeAutoBackup(name, why, store = S, notify = false) {
  const label = store === RETAIL ? 'Retail' : 'Wholesale';
  try {
    if (!fs.existsSync(store.dbFile) && !allRecords(store).length) return null;
    let dir = chosenBackupDir(store) || store.backupDir;
    let note = '';
    try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); }
    catch { note = ` The chosen backup folder (${dir}) could not be reached, so it was saved in the default folder.`; dir = store.backupDir; fs.mkdirSync(dir, { recursive: true }); }
    const target = path.join(dir, name);
    if (fs.existsSync(target)) return null;
    if (notify) backupEvent('started', store, `${label} automatic backup started (${backupTime()}).`);
    compact(store);
    fs.copyFileSync(store.dbFile, target);
    const all = autoBackups(store, dir);
    for (const f of all.slice(0, Math.max(0, all.length - BACKUP_KEEP))) fs.unlinkSync(path.join(dir, f));
    store.lastAutoBackup = { file: name, at: now(), why, folder: dir };
    const size = fs.statSync(target).size;
    backupEvent(note ? 'warning' : 'finished', store, `${label} backup finished: ${target} (${(size / 1024 / 1024).toFixed(1)} MB).${note}`, { file: name, folder: dir, size });
    console.log(`Automatic ${store.name} backup saved (${why}): ${target}`);
    return target;
  } catch (e) {
    console.error('Automatic backup failed:', e.message); store.lastAutoBackup = { error: e.message, at: now() };
    backupEvent('failed', store, `${label} backup failed: ${e.message}`);
    return null;
  }
}
/* Lists folders on the server computer so an administrator can pick a backup location. */
function browseFolders(p) {
  const home = os.homedir();
  const cloudPlaces = [
    ['OneDrive', process.env.OneDrive || path.join(home, 'OneDrive')],
    ['OneDrive (work or school)', process.env.OneDriveCommercial],
    ['OneDrive (personal)', process.env.OneDriveConsumer],
    ['Google Drive', path.join(home, 'Google Drive')],
    ['Dropbox', path.join(home, 'Dropbox')],
  ].filter(([, dir]) => dir);
  if (process.platform === 'win32') {
    try {
      for (const entry of fs.readdirSync(home, { withFileTypes: true })) {
        if (entry.isDirectory() && /^OneDrive(?:\s*-\s*.+)?$/i.test(entry.name)) cloudPlaces.push(['OneDrive', path.join(home, entry.name)]);
      }
    } catch { /* The other known folders remain available. */ }
  }
  const seenPlaces = new Set();
  const places = [['Home', home], ['Documents', path.join(home, 'Documents')], ['Desktop', path.join(home, 'Desktop')], ...cloudPlaces]
    .filter(([, d]) => {
      if (!d) return false;
      try {
        const key = path.resolve(d).toLowerCase();
        if (!fs.statSync(d).isDirectory() || seenPlaces.has(key)) return false;
        seenPlaces.add(key);
        return true;
      } catch { return false; }
    }).map(([name, dir]) => ({ name, path: dir }));
  const drives = process.platform === 'win32' ? 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => `${l}:\\`).filter((d) => { try { return fs.existsSync(d); } catch { return false; } }).map((d) => ({ name: d, path: d })) : [{ name: '/', path: '/' }, ...['/media', '/mnt'].filter((d) => fs.existsSync(d)).map((d) => ({ name: d, path: d }))];
  const dir = p ? path.resolve(String(p)) : null;
  let dirs = [];
  if (dir) {
    try { dirs = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$')).map((e) => ({ name: e.name, path: path.join(dir, e.name) })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 500); }
    catch { fail('That folder cannot be opened.'); }
  }
  const parent = dir && path.dirname(dir) !== dir ? path.dirname(dir) : null;
  return { path: dir, parent, dirs, places, drives, sep: path.sep };
}
function setBackupFolder(auth, folder) {
  assertAdminCan(auth, 'admin_backups');
  const f = String(folder || '').trim();
  const previous = backupFolderSetting();
  if (f) {
    if (!path.isAbsolute(f)) fail('Choose a full folder path, for example D:\\Pharmacy backups.');
    try {
      fs.mkdirSync(f, { recursive: true });
      const probe = path.join(f, `.pm-write-test-${process.pid}`);
      fs.writeFileSync(probe, 'ok'); fs.unlinkSync(probe);
    } catch (e) { fail(`Backups cannot be saved in that folder (${e.code || e.message}). Choose another one.`); }
  }
  const prev = S; S = RETAIL;
  try { tx(() => { put('settings', { ...byId('settings', 1), backup_folder: f ? path.resolve(f) : null }); audit(auth, 'backup_folder', 'system', null, { folder: f || 'default' }); }); }
  finally { S = prev; }
  const resolved = f ? path.resolve(f) : null;
  if (resolved && resolved !== previous) eachStore((store) => {
    const dir = chosenBackupDir(store) || store.backupDir;
    fs.mkdirSync(dir, { recursive: true });
    const [hour, minuteNow] = clockNow().split(':').map(Number);
    const currentMinute = hour * 60 + minuteNow;
    for (let offset = 0; offset < 1440; offset++) {
      const minute = (currentMinute + offset) % 1440;
      const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}`;
      const name = `pharmacy-manager-${today()}-selected-${time}.json`;
      if (!fs.existsSync(path.join(dir, name))) {
        writeAutoBackup(name, 'new backup folder selected', store, true);
        break;
      }
    }
  });
  return { folder: resolved, default: RETAIL.backupDir };
}
/* Runs fn with each open store as the current one (backups, timers). */
function eachStore(fn) { const prev = S; try { for (const s of STORES) if (s.ready) { S = s; fn(s); } } finally { S = prev; } }
function scheduledBackupTick() {
  const times = backupTimes();
  eachStore((s) => {
    for (const time of times) {
      if (clockNow() >= time) writeAutoBackup(`pharmacy-manager-${today()}-${time.replace(':', '')}.json`, `daily ${time}`, s, true);
    }
  });
}
function startupBackup() {
  const times = backupTimes();
  eachStore((s) => {
    const files = autoBackups(s); const dir = chosenBackupDir(s) || s.backupDir;
    let newest = 0; try { newest = files.length ? fs.statSync(path.join(dir, files[files.length - 1])).mtimeMs : 0; } catch { /* folder not reachable */ }
    let wrote = false;
    for (const time of times) {
      if (clockNow() >= time) { writeAutoBackup(`pharmacy-manager-${today()}-${time.replace(':', '')}.json`, `daily ${time}`, s); wrote = true; }
    }
    if (!wrote && Date.now() - newest > 24 * 60 * 60 * 1000) writeAutoBackup(`pharmacy-manager-${today()}-startup.json`, 'catch-up after start', s);
  });
}
function safetyCopy(label, store = S) {
  fs.mkdirSync(store.backupDir, { recursive: true });
  compact(store);
  const target = path.join(store.backupDir, `${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.copyFileSync(store.dbFile, target);
  return target;
}

/* Hosted tenant backups: each pharmacy gets its own folder on the persistent disk.
 * Snapshot files use the same record format as the local automatic backups, so they
 * can also be restored from a downloaded JSON backup. Credentials are never included. */
const TENANT_BACKUP_ROOT = path.join(DATA_DIR, 'tenant-backups');
const TENANT_BACKUP_SKIP_TABLES = new Set(['local_users', 'profiles', 'till_devices']);
function tenantBackupDir(tenantId) {
  const safe = String(tenantId || '').replace(/[^a-zA-Z0-9._-]+/g, '_');
  return safe ? path.join(TENANT_BACKUP_ROOT, safe) : null;
}
function tenantSnapshotPayload(records) {
  return {
    product: 'Pharmacy Manager Offline Backup',
    version: 1,
    exported_at: now(),
    records: records.filter((r) => !TENANT_BACKUP_SKIP_TABLES.has(r.table)),
  };
}
function tenantBackupFiles(identity = tenantContext?.identity) {
  const dir = identity ? tenantBackupDir(identity.tenantId) : null;
  if (!dir) return [];
  const files = [];
  let names = [];
  try { names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : []; } catch { names = []; }
  for (const name of names) {
    try {
      const st = fs.statSync(path.join(dir, name));
      files.push({ name, size: st.size, modified: st.mtime.toISOString(), kind: name.startsWith('pharmacy-manager-') ? 'daily' : 'safety' });
    } catch { /* skip unreadable file */ }
  }
  files.sort((a, b) => b.modified.localeCompare(a.modified));
  return files;
}
function pruneTenantBackups(dir) {
  try {
    const names = fs.readdirSync(dir).filter((f) => /^pharmacy-manager-.*\.json$/.test(f)).sort();
    for (const name of names.slice(0, Math.max(0, names.length - BACKUP_KEEP))) {
      try { fs.unlinkSync(path.join(dir, name)); } catch { /* ignore cleanup error */ }
    }
  } catch { /* folder may not exist yet */ }
}
function writeTenantBackupFile(identity, name, records) {
  const dir = tenantBackupDir(identity?.tenantId);
  if (!dir) return null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, path.basename(name));
    if (fs.existsSync(target)) return null;
    const payload = tenantSnapshotPayload(records);
    if (!payload.records.length) return null;
    fs.writeFileSync(target, JSON.stringify(payload), { mode: 0o600 });
    pruneTenantBackups(dir);
    return target;
  } catch (error) {
    console.error('Hosted tenant backup write failed:', error?.message || error);
    return null;
  }
}
function writeTenantBackup(name) {
  if (!tenantContext) return null;
  return writeTenantBackupFile(tenantContext.identity, name, allTenantRecords());
}
function tenantSafetyCopy(label) {
  if (!tenantContext) return null;
  const name = `${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  return writeTenantBackupFile(tenantContext.identity, name, allTenantRecords());
}
async function readTenantRecordsForBackup(tenantId) {
  const client = await platformPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await client.query(
      'SELECT record_type, record_id, data FROM tenant_business_records WHERE tenant_id = $1 ORDER BY record_type, record_id',
      [tenantId],
    );
    await client.query('COMMIT');
    return result.rows || [];
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* ignore rollback failure */ }
    throw error;
  } finally {
    client.release();
  }
}
let tenantBackupTickRunning = false;
async function tenantBackupTick() {
  if (!TENANT_SAAS_MODE || !platformPool || tenantBackupTickRunning) return;
  tenantBackupTickRunning = true;
  try {
    const tenants = await platformPool.query('SELECT id FROM pharmacy_tenants ORDER BY created_at ASC');
    const clock = clockNow();
    for (const tenant of tenants.rows || []) {
      try {
        const rows = await readTenantRecordsForBackup(tenant.id);
        const settingsRow = rows.find((r) => r.record_type === 'settings' && String(r.record_id) === '1');
        const cfg = settingsRow?.data && typeof settingsRow.data === 'object' ? settingsRow.data : {};
        const t1 = normalizeBackupTime(cfg.backup_time || '20:00', '20:00');
        const t2raw = String(cfg.backup_time_2 ?? '').trim();
        const t2 = t2raw ? normalizeBackupTime(t2raw, '') : '';
        const times = Array.from(new Set([t1, t2].filter(Boolean)));
        const due = times.filter((time) => clock >= time);
        if (!due.length) continue;
        const dir = tenantBackupDir(tenant.id);
        if (!dir) continue;
        const records = rows.map((r) => ({ key: `${r.record_type}:${r.record_id}`, table: r.record_type, data: r.data }));
        for (const time of due) {
          const name = `pharmacy-manager-${today()}-${time.replace(':', '')}.json`;
          if (!fs.existsSync(path.join(dir, name))) writeTenantBackupFile({ tenantId: tenant.id }, name, records);
        }
      } catch (error) {
        console.error(`Hosted tenant backup failed for ${tenant.id}:`, error?.message || error);
      }
    }
  } catch (error) {
    console.error('Hosted tenant backup schedule failed:', error?.message || error);
  } finally {
    tenantBackupTickRunning = false;
  }
}

/* ------------------------------------------------------------------ dates */

function businessDate(value) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value));
  const get = (type) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
const today = () => businessDate(now());
/*
 * Date locks (Settings → Business → Date locks):
 *  - block_future_dates (default on): nothing may be dated after today.
 *  - block_past_dates (default on) + allow_backdate_days (default 0): entries dated, changed or
 *    voided more than that many days back need the right to work on earlier dates
 *    (administrators unless restricted; staff only if allowed: "Record or change entries on earlier dates").
 *  - lock_before: books closed up to and including this date - nobody can add, change or void
 *    anything dated then. Only an administrator who may change settings can move the date.
 */
function addDays(date, n) { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const canBackdate = (auth) => (isAdmin(auth) ? adminCan(auth, 'admin_backdate') : can(auth, 'can_backdate'));
function assertEntryDate(auth, date, what) {
  if (!date) return;
  const cfg = settings(); const t = today();
  const lock = /^\d{4}-\d{2}-\d{2}$/.test(String(cfg.lock_before || '')) ? String(cfg.lock_before) : null;
  if (lock && date <= lock) fail(`Books are locked up to ${lock}. ${what[0].toUpperCase()}${what.slice(1)} on ${date} cannot be changed.`);
  if (cfg.block_future_dates !== false && date > t) fail(`${what[0].toUpperCase()}${what.slice(1)} cannot be dated in the future (${date}).`);
  if (cfg.block_past_dates !== false && date < t) {
    const earliest = addDays(t, -Math.max(0, Math.floor(Number(cfg.allow_backdate_days) || 0)));
    if (date < earliest && !canBackdate(auth)) fail(`You cannot add or change ${what} before ${earliest} (earlier dates are locked for you).`);
  }
}
function assertDayOpen(what) {
  const date = today();
  if (rows('day_closures').some((c) => c.business_date === date && ['closed', 'sent'].includes(c.status))) fail(`${date} is closed. Reopen it in Reports to record ${what}.`);
}

/* ------------------------------------------------------------------ seed & settings */

const DEFAULT_ACCOUNTS = [
  ['1000', 'Cash on Hand', 'asset'], ['1010', 'Bank', 'asset'], ['1020', 'Mobile Money', 'asset'], ['1100', 'Inventory', 'asset'], ['1200', 'Accounts Receivable', 'asset'],
  ['2000', 'Accounts Payable', 'liability'], ['2100', 'Tax Payable', 'liability'], ['2200', 'Customer Deposits & Advances', 'liability'], ['3000', 'Owner Equity', 'equity'],
  ['4000', 'Sales Revenue', 'income'], ['4100', 'Sales Discounts', 'income'],
  ['5000', 'Cost of Goods Sold', 'expense'], ['5100', 'Stock Losses & Adjustments', 'expense'], ['6000', 'Operating Expenses', 'expense'], ['6200', 'Finance Costs', 'expense'],
];
function ensureSeed() {
  tx(() => {
    if (!byId('settings', 1)) {
      put('settings', { id: 1, pharmacy_id: createPharmacyId(), pharmacy_name: 'My Pharmacy', address: null, phone: null, email: null, tin: null, currency: 'UGX', tax_rate: 0, tax_inclusive: false, receipt_footer: 'Thank you for shopping with us. Medicines sold are not returnable.', receipt_width: 80, receipt_font_size: 'medium', receipt_margin_mm: 3, low_stock_threshold: 10, expiry_alert_days: 90, session_timeout_minutes: 15, hide_audit_from_dispenser: true, hide_settings_from_dispenser: true, require_prescription_ref: true, prevent_below_cost_price: false, stock_adjustments_enabled: true, security_notifications_enabled: true, feedback_sounds: false });
    } else if (!tenantContext && !/^PH-[0-9A-F]{16}$/i.test(String(byId('settings', 1).pharmacy_id || ''))) {
      put('settings', { ...byId('settings', 1), pharmacy_id: createPharmacyId() });
    }
    const existing = new Set(rows('accounts').map((a) => a.code));
    const missing = DEFAULT_ACCOUNTS.filter(([code]) => !existing.has(code)).map(([code, name, type]) => ({ code, name, type, opening_balance: 0 }));
    if (missing.length) put('accounts', missing);
  });
}
function createPharmacyId() { return `PH-${crypto.randomBytes(8).toString('hex').toUpperCase()}`; }
const settings = () => byId('settings', 1) || {};
const retailSettings = () => RETAIL.tables.get('settings')?.get(keyOf('settings', 1))?.data || {};
const DEFAULT_APP_NAME = 'Pharmacy Manager';
/* The system's display name (Settings → Business → System name). */
const appName = () => DEFAULT_APP_NAME;

/* Bring databases created by earlier versions up to date (safe to run repeatedly). */
function migrate() {
  tx(() => {
    const usernames = new Set();
    for (const user of rows('local_users').sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))) {
      let username = String(user.username || '').trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username) || usernames.has(username)) {
        const base = String(user.email || '').split('@')[0].toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '').slice(0, 20) || 'user';
        const suffix = String(user.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 6).toLowerCase() || 'account';
        username = `${base}-${suffix}`.slice(0, 30);
        let counter = 2;
        while (usernames.has(username)) {
          const ending = `-${suffix}${counter++}`;
          username = `${base.slice(0, 30 - ending.length)}${ending}`;
        }
      }
      usernames.add(username);
      if (user.username !== username) put('local_users', { ...user, username });
      const profile = byId('profiles', user.id);
      if (profile && profile.username !== username) put('profiles', { ...profile, username });
    }
    const savedSettings = byId('settings', 1);
    if (savedSettings && savedSettings.app_name !== DEFAULT_APP_NAME) put('settings', { ...savedSettings, app_name: DEFAULT_APP_NAME });
    const products = new Map(rows('products').map((p) => [p.id, p]));
    const batches = new Map(rows('batches').map((b) => [b.id, b]));
    const fix = rows('sale_items').filter((i) => !i.product_name || (i.batch_id && !i.batch_no)).map((i) => ({ ...i, product_name: i.product_name || products.get(i.product_id)?.name || 'Unknown product', batch_no: i.batch_no || batches.get(i.batch_id)?.batch_no || null, expiry_date: i.expiry_date ?? batches.get(i.batch_id)?.expiry_date ?? null }));
    if (fix.length) { put('sale_items', fix); console.log(`Updated ${fix.length} older sale line(s) with product names.`); }
    // Medicine class (OTC / prescription-only) for the standard categories created by older versions.
    const CLASS = { 'analgesics & antipyretics': 'otc', antibiotics: 'pom', antimalarials: 'mixed', 'antihistamines & allergy': 'otc', 'cough, cold & respiratory': 'otc', gastrointestinal: 'mixed', 'vitamins & supplements': 'otc', dermatologicals: 'mixed', 'eye & ear preparations': 'mixed', 'first aid & dressings': 'otc', 'chronic disease (hiv, diabetes, hypertension)': 'pom', 'family planning & reproductive health': 'mixed', 'medical supplies & devices': 'otc', 'cosmetics & personal care': 'otc', other: 'mixed' };
    const cats = rows('categories').filter((c) => !c.medicine_class).map((c) => ({ ...c, medicine_class: CLASS[String(c.name || '').trim().toLowerCase()] || 'mixed' }));
    if (cats.length) put('categories', cats);
    // Tidy phone numbers saved by older versions ("0778453970" -> "+256 778 453 970").
    for (const t of PHONE_TABLES) {
      const changed = rows(t).filter((r) => typeof r.phone === 'string' && r.phone && formatPhone(r.phone) !== r.phone).map((r) => ({ ...r, phone: formatPhone(r.phone) }));
      if (changed.length) put(t, changed);
    }
    // R7: staff may no longer change prices or receive/edit purchases unless an administrator
    // allows it per person. Job-title presets in R6 often allowed price changes, so lock them
    // once for every existing staff account (administrators can re-allow in Restrictions).
    const cfg = byId('settings', 1);
    if (cfg && !cfg.migrations?.r7_staff_price_lock) {
      const staff = rows('profiles').filter((p) => p.role !== 'admin');
      if (staff.length) { put('profiles', staff.map((p) => ({ ...p, dispenser_permissions: { ...(p.dispenser_permissions || {}), can_change_prices: true, can_edit_purchases: true } }))); console.log(`Price changes and purchase editing are now blocked for ${staff.length} staff account(s); allow them per person in Settings → Staff & access.`); }
      put('settings', { ...cfg, migrations: { ...(cfg.migrations || {}), r7_staff_price_lock: now() } });
    }
    // R17: job-title presets in R13-R16 could allow Wholesale without anyone choosing it; block it
    // once for all staff (administrators re-allow it per person in Restrictions).
    const cfg17 = byId('settings', 1);
    if (cfg17 && S === RETAIL && !cfg17.migrations?.r17_wholesale_reask) {
      const staff = rows('profiles').filter((p) => p.role !== 'admin' && p.dispenser_permissions?.can_use_wholesale === false);
      if (staff.length) put('profiles', staff.map((p) => ({ ...p, dispenser_permissions: { ...p.dispenser_permissions, can_use_wholesale: true } })));
      put('settings', { ...byId('settings', 1), migrations: { ...(cfg17.migrations || {}), r17_wholesale_reask: now() } });
    }
    // R13: categories for medical supplies and devices (only where categories are already set up).
    const cfg13 = byId('settings', 1);
    if (cfg13 && !cfg13.migrations?.r13_supply_categories) {
      const cats13 = rows('categories');
      if (cats13.length) {
        const have = new Set(cats13.map((c) => String(c.name).trim().toLowerCase()));
        const add = ['Gloves & PPE', 'Sanitizers & Disinfectants', 'Dressings & Bandages', 'Syringes & Consumables', 'Diagnostics & Test Kits', 'Mobility Aids (Wheelchairs, Crutches)', 'Medical Equipment'].filter((n) => !have.has(n.toLowerCase())).map((name) => ({ name, medicine_class: 'otc' }));
        if (add.length) put('categories', add);
      }
      put('settings', { ...byId('settings', 1), migrations: { ...(cfg13.migrations || {}), r13_supply_categories: now() } });
    }
    // Main administrator: the account that set the system up. Older databases had no
    // marker, so the earliest administrator account becomes the main administrator.
    const profiles = rows('profiles');
    if (profiles.length && !profiles.some((p) => p.is_owner === true)) {
      const first = profiles.filter((p) => p.role === 'admin').sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))[0];
      if (first) { put('profiles', { ...first, is_owner: true, active: true, admin_permissions: {} }); console.log(`${first.email} is now marked as the main administrator.`); }
    }
  });
}

/* ------------------------------------------------------------------ auth */

const sessions = new Map(); // sha256(token) -> { userId, lastSeen }
const clientDevices = new Map();
const CLIENT_DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AUTH_TAB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AUTH_TAB_IDLE_MS = 5 * 60 * 1000;
const AUTH_TAB_CLOSE_GRACE_MS = 1500;
let sessionsDirty = false;
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
function loadClientDevices() {
  try {
    if (!fs.existsSync(CLIENT_DEVICES_FILE)) return;
    const saved = JSON.parse(fs.readFileSync(CLIENT_DEVICES_FILE, 'utf8'));
    for (const [id, device] of Object.entries(saved || {})) {
      if (CLIENT_DEVICE_ID.test(id) && device && typeof device === 'object') clientDevices.set(id, device);
    }
  } catch (error) {
    console.warn('Could not load client device access records:', error.message);
  }
}
function saveClientDevices() {
  if (TENANT_SAAS_MODE) return;
  const tmp = `${CLIENT_DEVICES_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(clientDevices)), { mode: 0o600 });
  fs.renameSync(tmp, CLIENT_DEVICES_FILE);
}
function touchClientDevice(id, req, userId = null) {
  if (tenantContext) return { blocked: false };
  const previous = clientDevices.get(id);
  if (previous?.blocked) return previous;
  const address = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 180);
  const seen = Date.now();
  if (!previous || seen - Number(previous.lastSeenAt || 0) >= 60000 || previous.address !== address || (userId && previous.userId !== userId)) {
    clientDevices.set(id, {
      id,
      firstSeen: previous?.firstSeen || now(),
      lastSeen: now(),
      lastSeenAt: seen,
      address,
      userAgent,
      userId: userId || previous?.userId || null,
      blocked: false,
      blockedAt: null,
      blockedBy: null,
    });
    try { saveClientDevices(); }
    catch (error) { console.warn('Could not save client device access records:', error.message); }
  }
  return clientDevices.get(id);
}
function publicClientDevices() {
  return [...clientDevices.values()]
    .map((device) => ({
      id: device.id,
      firstSeen: device.firstSeen,
      lastSeen: device.lastSeen,
      address: device.address || '',
      userAgent: device.userAgent || '',
      user: device.userId ? (profileFor(device.userId)?.full_name || byId('local_users', device.userId)?.email || null) : null,
      blocked: device.blocked === true,
      blockedAt: device.blockedAt || null,
      blockedBy: device.blockedBy ? (profileFor(device.blockedBy)?.full_name || null) : null,
    }))
    .sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)));
}
if (!TENANT_SAAS_MODE) loadClientDevices();
function loadSessions() {
  try {
    if (!fs.existsSync(SESSION_FILE)) return;
    const data = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
    const cutoff = Date.now() - SESSION_IDLE_DAYS * 86400000;
    for (const [h, s] of Object.entries(data || {})) {
      if (!s || !s.userId || Number(s.lastSeen) <= cutoff) continue;
      const tabs = s.tabs && typeof s.tabs === 'object' && !Array.isArray(s.tabs) ? s.tabs : {};
      const activeTabs = Object.fromEntries(Object.entries(tabs).filter(([id, seen]) => AUTH_TAB_ID.test(id) && Number(seen) > Date.now() - AUTH_TAB_IDLE_MS));
      if (s.tabTrackingStarted && Object.keys(activeTabs).length === 0 && (!Number.isFinite(Number(s.pendingCloseUntil)) || Number(s.pendingCloseUntil) <= Date.now())) continue;
      sessions.set(h, { ...s, tabs: activeTabs, tabTrackingStarted: s.tabTrackingStarted === true });
    }
  } catch { /* start with no sessions */ }
}
function saveSessions() {
  if (TENANT_SAAS_MODE) return;
  try { fs.writeFileSync(SESSION_FILE, JSON.stringify(Object.fromEntries(sessions)), { mode: 0o600 }); sessionsDirty = false; } catch (e) { console.warn('Could not save sign-in sessions:', e.message); }
}
function createToken(userId, deviceId, tabId) {
  const token = crypto.randomBytes(32).toString('hex');
  const seen = Date.now();
  const validTabId = AUTH_TAB_ID.test(String(tabId || ''));
  sessions.set(hashToken(token), { userId, deviceId, lastSeen: seen, tabs: validTabId ? { [tabId]: seen } : {}, tabTrackingStarted: validTabId });
  saveSessions();
  return token;
}
function dropSessionsFor(userId) { for (const [h, s] of sessions) if (s.userId === userId) sessions.delete(h); saveSessions(); }
function hashPassword(password, salt) { return crypto.pbkdf2Sync(String(password), String(salt), 120000, 32, 'sha256').toString('hex'); }
function profileFor(id) { const p = byId('profiles', id); return p && p.active ? p : null; }
function hasExistingUsers() { return rows('local_users').length > 0 || rows('profiles').length > 0; }
function passwordMatches(user, password) {
  const expected = Buffer.from(String(user.password_hash || ''), 'hex');
  const actual = Buffer.from(hashPassword(password, user.password_salt), 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}
function getAuth(req) {
  if (tenantContext) {
    const profile = profileFor(tenantContext.identity.membershipId);
    if (!profile) return null;
    return { id: profile.id, profile, token: tenantContext.token || '' };
  }
  const token = req.headers['x-pharmacy-session'];
  const claimedId = req.headers['x-pharmacy-user-id'];
  const deviceId = String(req.headers['x-pharmacy-device-id'] || '');
  const tabId = String(req.headers['x-pharmacy-tab-id'] || '');
  if (!token) return null;
  const tokenHash = hashToken(token);
  const s = sessions.get(tokenHash);
  if (!s || s.userId !== claimedId) return null;
  if (s.deviceId && s.deviceId !== deviceId) return null;
  if (!s.deviceId) { s.deviceId = deviceId; saveSessions(); }
  const currentTime = Date.now();
  if (currentTime - Number(s.lastSeen) > SESSION_IDLE_DAYS * 86400000 || !AUTH_TAB_ID.test(tabId)) { sessions.delete(tokenHash); saveSessions(); return null; }
  const tabs = s.tabs && typeof s.tabs === 'object' && !Array.isArray(s.tabs) ? s.tabs : {};
  for (const [id, seen] of Object.entries(tabs)) if (!AUTH_TAB_ID.test(id) || currentTime - Number(seen) > AUTH_TAB_IDLE_MS) delete tabs[id];
  if (s.tabTrackingStarted && Object.keys(tabs).length === 0 && (!Number.isFinite(Number(s.pendingCloseUntil)) || Number(s.pendingCloseUntil) <= currentTime)) {
    sessions.delete(tokenHash); saveSessions(); return null;
  }
  tabs[tabId] = currentTime;
  s.tabs = tabs;
  s.tabTrackingStarted = true;
  delete s.pendingCloseUntil;
  if (currentTime - Number(s.lastTabWriteAt || 0) > 30_000) {
    s.lastTabWriteAt = currentTime;
    s.lastSeen = currentTime;
    saveSessions();
  }
  const profile = profileFor(s.userId);
  if (!profile) return null;
  if (Date.now() - Number(s.lastSeen) > 10 * 60000) { s.lastSeen = Date.now(); sessionsDirty = true; }
  return { id: s.userId, profile, token: String(token) };
}
function closeAuthTab({ token, userId, deviceId, tabId }) {
  if (typeof token !== 'string' || token.length < 32 || !userId || !CLIENT_DEVICE_ID.test(String(deviceId || '')) || !AUTH_TAB_ID.test(String(tabId || ''))) return false;
  const tokenHash = hashToken(token);
  const session = sessions.get(tokenHash);
  if (!session || session.userId !== userId || (session.deviceId && session.deviceId !== deviceId)) return false;
  if (session.tabs && typeof session.tabs === 'object') delete session.tabs[tabId];
  const currentTime = Date.now();
  for (const [id, seen] of Object.entries(session.tabs || {})) if (!AUTH_TAB_ID.test(id) || currentTime - Number(seen) > AUTH_TAB_IDLE_MS) delete session.tabs[id];
  if (Object.keys(session.tabs || {}).length === 0) {
    session.pendingCloseUntil = currentTime + AUTH_TAB_CLOSE_GRACE_MS;
    const closeDeadline = session.pendingCloseUntil;
    const timer = setTimeout(() => {
      const latest = sessions.get(tokenHash);
      if (latest !== session || Number(latest.pendingCloseUntil) !== closeDeadline || Date.now() < closeDeadline) return;
      for (const [id, seen] of Object.entries(latest.tabs || {})) if (!AUTH_TAB_ID.test(id) || Date.now() - Number(seen) > AUTH_TAB_IDLE_MS) delete latest.tabs[id];
      if (Object.keys(latest.tabs || {}).length === 0) sessions.delete(tokenHash);
      saveSessions();
    }, AUTH_TAB_CLOSE_GRACE_MS + 10);
    timer.unref?.();
  }
  saveSessions();
  return true;
}
const failedLogins = new Map(); // username -> { count, until }
function checkLockout(username) {
  const f = failedLogins.get(username);
  if (f && f.until > Date.now()) fail(`Too many incorrect attempts. Try again in ${Math.ceil((f.until - Date.now()) / 60000)} minute(s).`);
}
function noteFailedLogin(username) {
  const f = failedLogins.get(username) || { count: 0, until: 0 };
  f.count++;
  const lockout = f.count >= 8;
  if (lockout) { f.until = Date.now() + 5 * 60000; f.count = 0; }
  failedLogins.set(username, f);
  securityMonitor.record({
    classification: lockout ? 'high' : 'medium',
    eventType: lockout ? 'authentication_lockout' : 'failed_authentication',
    description: lockout
      ? 'Repeated authentication failures triggered a temporary account lockout.'
      : 'An authentication attempt failed.',
    userId: null,
    source: 'authentication',
  });
}
/* ------------------------------------------------------------------ permissions
 * Staff restrictions are stored on the profile as dispenser_permissions, where
 * `true` means the feature is BLOCKED for that dispenser (this is what the
 * Settings screen shows: "Block: ..."). Anything not blocked is allowed.
 * Administrators are never restricted.
 */
const isAdmin = (auth) => auth?.profile?.role === 'admin';
const isOwner = (auth) => isAdmin(auth) && auth.profile.is_owner === true;
/*
 * Administrator restrictions. The main administrator (the account created at first-time
 * setup, profile.is_owner) can block parts of the system for other administrators.
 * Stored on the profile as admin_permissions, `true` = BLOCKED. The main administrator is
 * never restricted, and only the main administrator can create or change administrators.
 */
const ADMIN_PERMISSIONS = {
  admin_manage_staff: 'manage dispenser accounts',
  admin_settings: 'change business settings',
  admin_backups: 'download or restore backups',
  admin_network: 'manage the network and Tailscale VPN',
  admin_device_access: 'block or unblock browser devices',
  admin_stocktake: 'use the Stocktake module',
  admin_view_stocktake_variances: 'view stocktake variances',
  admin_adjust_stock_from_stocktake: 'correct stocktake variances from POS',
  admin_edit_stocktake: 'edit saved stocktake results',
  admin_updates: 'install updates or roll back',
  admin_purchases: 'record purchases or pay suppliers',
  admin_accounting: 'open accounting',
  admin_audit: 'open the audit trail',
  admin_void: 'void sales or expenses',
  admin_day_close: 'close or reopen the business day',
  admin_delete_records: 'delete records',
  admin_view_profits: 'see costs and profits',
  admin_backdate: 'record or change entries on earlier dates',
  admin_wholesale: 'use Wholesale',
  admin_retail: 'use Retail',
  admin_net_profit: 'see net profit',
  admin_letterhead: 'change the letterhead and report templates',
};
/* Restrictions are set separately for Retail and Wholesale (R22). Retail ones are stored in
 * dispenser_permissions / admin_permissions, Wholesale ones in wholesale_permissions /
 * admin_permissions_ws (until set, Wholesale uses the Retail ones). Which side a person works
 * in, staff management, backups and network are the same for both sides. */
const GLOBAL_STAFF_KEYS = new Set(['can_use_retail', 'can_use_wholesale', 'can_submit_efris', 'can_process_glovo_orders']);
const GLOBAL_ADMIN_KEYS = new Set(['admin_manage_staff', 'admin_backups', 'admin_network', 'admin_device_access', 'admin_retail', 'admin_wholesale']);
const staffPermsFor = (p, key) => (S === WHOLESALE && !GLOBAL_STAFF_KEYS.has(key) && p?.wholesale_permissions ? p.wholesale_permissions : p?.dispenser_permissions);
const adminPermsFor = (p, key) => (S === WHOLESALE && !GLOBAL_ADMIN_KEYS.has(key) && p?.admin_permissions_ws ? p.admin_permissions_ws : p?.admin_permissions);
function adminCan(auth, key) {
  if (!isAdmin(auth)) return false;
  if (isOwner(auth)) return true;
  return adminPermsFor(auth.profile, key)?.[key] !== true;
}
function assertAdminCan(auth, key) {
  assertAdmin(auth);
  if (!adminCan(auth, key)) fail(`You are not allowed to ${ADMIN_PERMISSIONS[key] || key}. Ask the main administrator.`);
}
function canUseStocktakeModule(auth) {
  return isAdmin(auth) ? adminCan(auth, 'admin_stocktake') : can(auth, 'can_create_stocktake') || can(auth, 'can_manage_products');
}
function assertStocktakeModule(auth) {
  if (isAdmin(auth)) assertAdminCan(auth, 'admin_stocktake');
  else if (!canUseStocktakeModule(auth)) fail('Your account is not permitted to access Stocktake. Ask an administrator.');
}
/* Nobody may be left with no side to work in (Retail blocked and Wholesale blocked or off). */
function assertHasSide(who) {
  const pr = who.profile; const ed = edition();
  const blockedR = pr.role === 'admin' ? pr.admin_permissions?.admin_retail === true : isBlocked(pr.dispenser_permissions, 'can_use_retail');
  const blockedW = pr.role === 'admin' ? pr.admin_permissions?.admin_wholesale === true : isBlocked(pr.dispenser_permissions, 'can_use_wholesale');
  const okR = ed === 'retail' || (ed !== 'wholesale' && !blockedR); const okW = ed === 'wholesale' || (ed !== 'retail' && !blockedW);
  if (!okR && !okW) fail(ed === 'retail' ? 'This system is Retail only, so "Use Retail" must stay allowed.' : ed === 'wholesale' ? 'This system is Wholesale only, so "Use Wholesale" must stay allowed.' : 'Leave Retail or Wholesale allowed, or the person cannot work at all.');
}
function assertOwner(auth, what) { if (!isOwner(auth)) fail(`Only the main administrator may ${what}.`); }
/* Main admin pages and controls are private to the main administrator. */
const OWNER_AREAS = { wholesale_page: 'Retail & Wholesale page', updates: 'Updates & install', test_data: 'Test data (load / remove)' };
const hasOwnerArea = (auth) => isOwner(auth);
function assertOwnerArea(auth, area) { if (!hasOwnerArea(auth)) fail(`Only the main administrator may use ${OWNER_AREAS[area] || 'Main Admin controls'}.`); }
function assertEfrisVisible(auth) {
  if (byId('settings', 1)?.hide_efris === true) fail('EFRIS is hidden for this pharmacy by the platform administrator.');
  const staffAllowed = !isAdmin(auth) && can(auth, 'can_submit_efris');
  if (!staffAllowed && (!isAdmin(auth) || (!isOwner(auth) && auth?.profile?.efris_visible !== true))) {
    fail('The main administrator has not granted you access to EFRIS.');
  }
}
function assertGlovoVisible(auth) {
  const staffAllowed = !isAdmin(auth) && can(auth, 'can_process_glovo_orders');
  if (!staffAllowed && (!isAdmin(auth) || (!isOwner(auth) && auth?.profile?.glovo_visible !== true))) {
    fail('The main administrator has not granted you access to Glovo setup.');
  }
}
function assertEfrisSubmit(auth, action = 'manual') {
  assertEfrisVisible(auth);
  if (isAdmin(auth)) return assertOwner(auth, 'submit EFRIS invoices');
  if (!can(auth, 'can_submit_efris')) fail('Your account is not permitted to submit invoices to EFRIS.');
  if (action === 'automatic') fail('Automatic EFRIS submission is restricted to administrators.');
}
/* Dispenser restrictions are stored as `true` = BLOCKED. A few sensitive abilities are
 * blocked unless an administrator explicitly allows them (stored as `false`). */
const DEFAULT_BLOCKED = ['can_change_prices', 'can_edit_purchases', 'can_edit_sales', 'can_void_sales', 'can_backdate', 'can_use_wholesale', 'can_view_profits', 'can_view_net_profit', 'can_submit_efris', 'can_process_glovo_orders', 'can_view_stocktake_variances', 'can_adjust_stock_from_stocktake', 'can_discontinue_products'];
function isBlocked(perms, key) { return DEFAULT_BLOCKED.includes(key) ? perms?.[key] !== false : perms?.[key] === true; }
function can(auth, perm) {
  if (!auth) return false;
  if (isAdmin(auth)) return perm === 'can_view_profits' || perm === 'can_view_costs' ? adminCan(auth, 'admin_view_profits') : true;
  if (perm === 'can_view_profits' || perm === 'can_view_net_profit') return false;
  if (perm === 'can_edit_purchases' && isBlocked(staffPermsFor(auth.profile, 'can_view_purchases'), 'can_view_purchases')) return false;
  return !isBlocked(staffPermsFor(auth.profile, perm), perm);
}
const RECORD_ARCHIVE_TABLES = {
  products: ['products', 'categories'],
  purchases: ['purchases'],
  sales: ['sales', 'proformas'],
  customers: ['customers'],
  suppliers: ['suppliers'],
  expenses: ['expenses'],
  stocktake: ['stocktakes'],
  finance: ['financing_parties'],
  glovo: ['glovo_orders'],
};
const RECORD_ARCHIVE_LABELS = {
  products: 'Products & stock',
  purchases: 'Purchases',
  sales: 'Point of Sale',
  customers: 'Customers',
  suppliers: 'Suppliers',
  expenses: 'Expenses',
  stocktake: 'Stocktake',
  finance: 'Capital & loans',
  glovo: 'Glovo orders',
};
function canArchiveModule(auth, module) {
  return isOwner(auth) || auth?.profile?.archive_permissions?.[module] === true;
}
function assertArchiveModule(auth, module, table) {
  if (!Object.prototype.hasOwnProperty.call(RECORD_ARCHIVE_TABLES, module) || !RECORD_ARCHIVE_TABLES[module].includes(table)) {
    fail('This record cannot be archived from that module.');
  }
  if (!canArchiveModule(auth, module)) {
    fail(`Your account is not permitted to archive records in ${RECORD_ARCHIVE_LABELS[module]}. Ask the main administrator.`);
  }
  if (module === 'stocktake') assertStocktakeModule(auth);
}
function archiveableLabel(row) {
  return String(row?.name || row?.reference || row?.product_name || row?.category || row?.id || 'Record');
}
function archiveBusinessRecord(auth, table, recordId, module) {
  assertArchiveModule(auth, module, table);
  const row = byId(table, recordId);
  if (!row) fail('Record not found.');
  if (!tableVisible(auth, table) || !rowVisible(auth, table, row)) fail('Your account is not permitted to access this record.');
  if (row.archived_at) fail('This record is already archived.');
  const archivedAt = now();
  put(table, { ...row, archived_at: archivedAt, archived_by: auth.id, archive_module: module });
  audit(auth, 'archive', module, String(row.id), { table, label: archiveableLabel(row), archived_at: archivedAt, effects: 'Posted stock, balances, reports and accounting remain unchanged.' });
  return true;
}
function restoreBusinessRecord(auth, table, recordId, module) {
  assertArchiveModule(auth, module, table);
  const row = byId(table, recordId);
  if (!row || !row.archived_at || row.archive_module !== module) fail('Archived record not found.');
  if (!tableVisible(auth, table) || !rowVisible(auth, table, row)) fail('Your account is not permitted to access this record.');
  const previousArchive = row.archived_at;
  put(table, { ...row, archived_at: null, archived_by: null, archive_module: null });
  audit(auth, 'restore', module, String(row.id), { table, label: archiveableLabel(row), archived_at: previousArchive, effects: 'Restore changed visibility only; posted transactions were not replayed.' });
  return true;
}
function listBusinessArchives(auth) {
  return Object.entries(RECORD_ARCHIVE_TABLES).filter(([module]) => canArchiveModule(auth, module) && (module !== 'stocktake' || canUseStocktakeModule(auth))).flatMap(([module, tables]) =>
    tables.flatMap((table) => rows(table).filter((row) => row.archived_at && row.archive_module === module && tableVisible(auth, table) && rowVisible(auth, table, row)).map((row) => ({
      id: String(row.id),
      table,
      module,
      module_label: RECORD_ARCHIVE_LABELS[module],
      label: archiveableLabel(row),
      archived_at: row.archived_at,
      archived_by_name: byId('profiles', row.archived_by)?.full_name || byId('profiles', row.archived_by)?.email || null,
    }))),
  ).sort((a, b) => String(b.archived_at).localeCompare(String(a.archived_at)));
}
/* Receiving and editing purchases: administrators with the purchases right, or dispensers
 * explicitly allowed "Receive & edit purchases". Paying suppliers stays with administrators. */
function assertCanPurchase(auth, what = 'record purchases') {
  if (isAdmin(auth)) return assertAdminCan(auth, 'admin_purchases');
  if (!can(auth, 'can_edit_purchases')) fail(`Your account is not permitted to ${what}. Ask an administrator to allow "Receive & edit purchases" for you.`);
}
function assertAdmin(auth) { if (!isAdmin(auth)) fail('Only administrators may perform this action.'); }
function requirePermission(auth, perm, label) { if (!can(auth, perm)) fail(`You are not allowed to ${label}. Ask an administrator.`); }

function tableVisible(auth, table) {
  if (table === 'local_users' || table === 'till_devices') return false;
  if (table === 'purchase_import_drafts') return can(auth, 'can_edit_purchases');
  if (['stocktakes', 'stocktake_items'].includes(table) && !canUseStocktakeModule(auth)) return false;
  if (table === 'glovo_orders') return isAdmin(auth) ? (isOwner(auth) || auth?.profile?.glovo_visible === true) : can(auth, 'can_process_glovo_orders');
  if (isAdmin(auth)) {
    if (table === 'audit_log' && !adminCan(auth, 'admin_audit')) return false;
    if (['accounts', 'journal_entries', 'financing_parties', 'financing_movements'].includes(table) && !adminCan(auth, 'admin_accounting')) return false;
    return ALL_TABLES.has(table);
  }
  if (['audit_log', 'day_closures', 'accounts', 'journal_entries', 'financing_parties', 'financing_movements'].includes(table)) return false;
  if (['sales', 'sale_items', 'sale_payments'].includes(table)) return can(auth, 'can_view_sales');
  if (['purchases', 'purchase_items', 'supplier_payments'].includes(table)) return can(auth, 'can_view_purchases');
  if (table === 'customers') return can(auth, 'can_view_customers') || can(auth, 'can_edit_customers');
  if (table === 'customer_payments') return can(auth, 'can_view_customers') && can(auth, 'can_view_sales');
  if (table === 'suppliers') return can(auth, 'can_view_suppliers') || can(auth, 'can_edit_suppliers') || can(auth, 'can_view_purchases');
  return ALL_TABLES.has(table);
}
function rowVisible(auth, table, row) {
  if (table === 'purchase_import_drafts') return can(auth, 'can_edit_purchases') && row.owner_id === auth.id;
  if (table === 'profiles' && row.is_owner === true && row.id !== auth.id && byId('settings', 1)?.hide_owner_account === true) return false;
  if (isAdmin(auth)) return true;
  if (table === 'profiles') return row.id === auth.id;
  if (table === 'expenses') return can(auth, 'can_view_expenses') || (can(auth, 'can_record_expenses') && row.recorded_by === auth.id);
  return true;
}
const COST_FIELDS = { products: ['purchase_price'], batches: ['purchase_cost'], purchase_items: ['unit_cost', 'line_total'] };
function sanitize(auth, table, row) {
  if (isAdmin(auth) && can(auth, 'can_view_profits')) return table === 'settings' ? { ...row, app_name: DEFAULT_APP_NAME } : row;
  const copy = { ...row };
  if (table === 'settings') copy.app_name = DEFAULT_APP_NAME;
  if (table === 'profiles') delete copy.password_hash;
  if (!can(auth, 'can_view_costs') && !(table === 'purchase_items' && can(auth, 'can_edit_purchases'))) for (const f of COST_FIELDS[table] || []) delete copy[f];
  if (!can(auth, 'can_view_profits') && table === 'sale_items') delete copy.cost_price;
  if (table === 'suppliers' && !can(auth, 'can_view_purchases')) delete copy.opening_balance;
  return copy;
}

/* Stock, prices and counts can never be negative. */
const NON_NEGATIVE = {
  batches: { quantity_base: 'Stock quantity', purchase_cost: 'Cost' },
  products: { sell_price: 'Selling price', wholesale_price: 'Wholesale price', pack_price: 'Pack price', ws_sell_price: 'Wholesale selling price', ws_pack_price: 'Wholesale pack price', purchase_price: 'Cost price', min_stock: 'Minimum stock', max_stock: 'Maximum stock', reorder_qty: 'Reorder quantity', sell_to_base: 'Units per pack', purchase_to_base: 'Units per purchase pack' },
  stocktake_items: { counted_qty: 'Counted quantity' },
  customers: { credit_limit: 'Credit limit', opening_balance: 'Opening balance' },
  suppliers: { opening_balance: 'Opening balance' },
};
function negativeField(table, row) {
  for (const [field, label] of Object.entries(NON_NEGATIVE[table] || {})) {
    const v = row[field];
    if (v === null || v === undefined || v === '') continue;
    if (!Number.isFinite(Number(v))) return `${label} must be a number.`;
    if (Number(v) < 0) return `${label} cannot be negative.`;
  }
  return null;
}

const PHONE_TABLES = new Set(['customers', 'suppliers', 'settings']);
const FINANCIAL_TABLES = ['sales', 'sale_items', 'sale_payments', 'purchases', 'purchase_items', 'expenses', 'journal_entries', 'stock_ledger', 'customer_payments', 'supplier_payments', 'accounts'];
const LETTERHEAD_KEYS = new Set(['logo_data_url', 'website', 'letterhead_align', 'letterhead_offset_x_mm', 'letterhead_offset_y_mm', 'report_template_id']);
const OWNER_ONLY_SETTINGS_KEYS = new Set(['security_notifications_enabled', 'update_url', 'invoice_terms_days']);
function authorizeWrite(auth, table, oldRow, newRow, action) {
  if (table === 'purchase_import_drafts') return 'Purchase import drafts can only be changed through the import progress controls.';
  if (newRow && ['archived_at', 'archived_by', 'archive_module'].some((key) => Object.prototype.hasOwnProperty.call(newRow, key) && (!oldRow || JSON.stringify(newRow[key] ?? null) !== JSON.stringify(oldRow[key] ?? null)))) return 'Archive status can only be changed through the archive and restore controls.';
  if (!ALL_TABLES.has(table) || ['local_users', 'profiles', 'day_closures', 'customer_payments', 'supplier_payments', 'till_devices', 'glovo_orders'].includes(table)) return 'This record type can only be changed through its own screen.';
  if (['financing_parties', 'financing_movements'].includes(table)) return 'Capital and loan records can only be changed through the Capital & loans screen.';
  if (['stocktakes', 'stocktake_items'].includes(table) && isAdmin(auth) && !adminCan(auth, 'admin_stocktake')) return 'Your account is not permitted to use the Stocktake module. Ask the main administrator.';
  if (table === 'stocktake_items') {
    const st = byId('stocktakes', (newRow || oldRow)?.stocktake_id);
    if (st && ['completed', 'cancelled'].includes(st.status)) return 'This stocktake is closed and its counts can no longer be changed.';
    if (action === 'update') return 'Stocktake counts can only be saved through the version-checked Stocktake save operation.';
    if (isAdmin(auth) && !adminCan(auth, 'admin_edit_stocktake')) {
      const savedCount = oldRow?.counted_qty;
      const nextCount = newRow?.counted_qty;
      const countChanged = oldRow
        ? JSON.stringify(savedCount ?? null) !== JSON.stringify(nextCount ?? null)
        : nextCount !== null && nextCount !== undefined;
      if ((savedCount !== null && savedCount !== undefined && (countChanged || action === 'delete')) || (!oldRow && countChanged)) {
        return 'Your account is not permitted to edit saved stocktake results. Ask the main administrator.';
      }
    }
  }
  if (table === 'stocktakes' && oldRow && ['completed', 'cancelled'].includes(oldRow.status) && action !== 'delete') return 'This stocktake is closed and can no longer be changed.';
  if (newRow && action !== 'delete') { const bad = negativeField(table, newRow); if (bad) return bad; }
  if (table === 'products' && newRow && Number(newRow.max_stock || 0) > 0 && Number(newRow.max_stock) < Number(newRow.min_stock || 0)) return 'Maximum stock must be at least minimum stock.';
  if (table === 'products' && oldRow && newRow && ['track_batch', 'track_expiry', 'track_manufacture_date'].some((key) => JSON.stringify(newRow[key] ?? null) !== JSON.stringify(oldRow[key] ?? null)) && (!isAdmin(auth) || !adminCan(auth, 'admin_settings'))) return 'Only an administrator with business-settings permission can change product tracking requirements.';
  if (isAdmin(auth)) {
    if (table === 'report_templates' && !adminCan(auth, 'admin_letterhead')) return 'Your administrator account is not permitted to change the letterhead or report templates.';
    if (table === 'settings') {
      const changed = Object.keys(newRow || {}).filter((k) => !['id', 'updated_at', 'created_at'].includes(k) && JSON.stringify(newRow[k] ?? null) !== JSON.stringify(oldRow?.[k] ?? null));
      if (changed.includes('feedback_sounds') && typeof newRow.feedback_sounds !== 'boolean') return 'The system-wide feedback sound setting must be on or off.';
      if (changed.some((k) => k.startsWith('efris_')) && !isOwner(auth)) return 'Only the main administrator may change EFRIS integration settings.';
      if (changed.some((k) => ['hide_owner_account', 'hide_glovo_sales_card'].includes(k)) && !isOwner(auth)) return 'Only the main administrator may change this system-wide setting.';
      if (changed.some((k) => OWNER_ONLY_SETTINGS_KEYS.has(k)) && !isOwner(auth)) return 'Only the main administrator may change this private system setting.';
      if (changed.some((k) => LETTERHEAD_KEYS.has(k)) && !adminCan(auth, 'admin_letterhead')) return 'Your administrator account is not permitted to change the letterhead or report templates.';
      if (changed.some((k) => !LETTERHEAD_KEYS.has(k)) && !adminCan(auth, 'admin_settings')) return 'Your administrator account is not permitted to change business settings.';
    }
    if (table === 'settings' && newRow && 'backup_folder' in newRow && (newRow.backup_folder ?? null) !== (oldRow?.backup_folder ?? null)) return 'Choose the backup folder in Settings → Backups.';
    if (tenantContext && table === 'settings' && newRow && ((newRow.edition ?? null) !== (oldRow?.edition ?? null) || (newRow.wholesale_enabled ?? null) !== (oldRow?.wholesale_enabled ?? null))) return 'Retail, Wholesale and Retail + Wholesale are controlled by the platform administrator in the control panel.';
    if (table === 'settings' && newRow && (('edition' in newRow && (newRow.edition ?? null) !== (oldRow?.edition ?? null)) || ('wholesale_enabled' in newRow && (newRow.wholesale_enabled ?? null) !== (oldRow?.wholesale_enabled ?? null))) && !isOwner(auth)) return 'Only the main administrator can choose Retail, Wholesale or both.';
    if (table === 'settings' && newRow && 'edition' in newRow && newRow.edition !== null && !EDITIONS.includes(newRow.edition)) return 'Choose Retail, Wholesale or both.';
    if (['accounts', 'journal_entries'].includes(table) && !adminCan(auth, 'admin_accounting')) return 'Your administrator account is not permitted to change accounting records.';
    if (action === 'delete' && !adminCan(auth, 'admin_delete_records')) return 'Your administrator account is not permitted to delete records.';
    return null;
  }
  if (table === 'settings' || table === 'report_templates') return 'Only administrators can change settings.';
  if (FINANCIAL_TABLES.includes(table)) return 'Posted sales, purchases, payments and accounts can only be changed by an administrator.';
  if (action === 'delete') {
    if (!['categories', 'stocktake_items'].includes(table) || !can(auth, 'can_delete_records')) return 'Only an administrator may delete this record.';
    return null;
  }
  if (oldRow && !can(auth, 'can_edit_records') && table !== 'stocktake_items' && table !== 'stocktakes') return 'Your account is not permitted to edit existing records.';
  if (table === 'products' && newRow && newRow.status === 'discontinued' && oldRow?.status !== 'discontinued' && !can(auth, 'can_discontinue_products')) return 'Only an administrator may discontinue a product. An administrator can allow this in your staff restrictions.';
  if (table === 'products' && oldRow && newRow && !can(auth, 'can_change_prices') && ['sell_price', 'wholesale_price', 'pack_price', 'ws_sell_price', 'ws_pack_price', 'sell_price_multiplier', 'ws_sell_price_multiplier'].some((f) => Number(newRow[f] || 0) !== Number(oldRow[f] || 0))) return 'Your account is not permitted to change selling prices. Ask an administrator.';
  if (['products', 'categories', 'batches'].includes(table)) return can(auth, 'can_manage_products') ? null : 'Your account is not permitted to manage products and stock.';
  if (table === 'customers') return can(auth, 'can_edit_customers') ? null : 'Your account is not permitted to add or edit customers.';
  if (table === 'suppliers') return can(auth, 'can_edit_suppliers') ? null : 'Your account is not permitted to add or edit suppliers.';
  if (table === 'stocktakes' || table === 'stocktake_items') return can(auth, 'can_create_stocktake') ? null : 'Your account is not permitted to run stocktakes.';
  if (table === 'audit_log') return oldRow ? 'Audit entries cannot be edited.' : null;
  return 'Your account is not permitted to change these records.';
}

/* ------------------------------------------------------------------ query engine */

const RELATIONS = {
  products: { category: { table: 'categories', fk: 'category_id' }, supplier: { table: 'suppliers', fk: 'supplier_id' } },
  batches: { product: { table: 'products', fk: 'product_id' }, supplier: { table: 'suppliers', fk: 'supplier_id' } },
  sales: { customer: { table: 'customers', fk: 'customer_id' }, sale_items: { table: 'sale_items', fk: 'sale_id', many: true }, sale_payments: { table: 'sale_payments', fk: 'sale_id', many: true }, served_by_profile: { table: 'profiles', fk: 'served_by' } },
  purchases: { supplier: { table: 'suppliers', fk: 'supplier_id' }, purchase_items: { table: 'purchase_items', fk: 'purchase_id', many: true } },
  purchase_items: { product: { table: 'products', fk: 'product_id' } },
  sale_items: { product: { table: 'products', fk: 'product_id' }, batch: { table: 'batches', fk: 'batch_id' }, sale: { table: 'sales', fk: 'sale_id' } },
  sale_payments: { sale: { table: 'sales', fk: 'sale_id' } },
  stocktakes: { stocktake_items: { table: 'stocktake_items', fk: 'stocktake_id', many: true } },
  stocktake_items: { product: { table: 'products', fk: 'product_id' } },
  journal_entries: { account: { table: 'accounts', fk: 'account_id' } },
  financing_movements: { party: { table: 'financing_parties', fk: 'party_id' } },
  audit_log: { actor: { table: 'profiles', fk: 'user_id' } },
  customer_payments: { customer: { table: 'customers', fk: 'customer_id' } },
  supplier_payments: { supplier: { table: 'suppliers', fk: 'supplier_id' } },
  stock_ledger: { product: { table: 'products', fk: 'product_id' }, batch: { table: 'batches', fk: 'batch_id' } },
};
function splitTopLevel(input) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of input || '*') { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function parseRelation(token) {
  const m = token.match(/^([\w]+)(?::([\w]+))?(?:![\w]+)?\((.*)\)$/s);
  return m ? { alias: m[1], table: m[2] || m[1], fields: m[3] || '*' } : null;
}
const fieldValue = (row, field) => field.split('.').reduce((v, part) => v?.[part], row);
function matches(row, filters) {
  return filters.every(({ op, field, value }) => {
    const a = fieldValue(row, field);
    switch (op) {
      case 'eq': return a === value;
      case 'neq': return a !== value;
      case 'gt': return a != null && a > value;
      case 'gte': return a != null && a >= value;
      case 'lt': return a != null && a < value;
      case 'lte': return a != null && a <= value;
      case 'in': return Array.isArray(value) && value.includes(a);
      case 'is': return value === null ? a == null : a === value;
      default: return true;
    }
  });
}
function queryContext(auth) {
  const cache = new Map();
  const groups = new Map();
  const visible = (table) => {
    if (!cache.has(table)) {
      const list = tableVisible(auth, table) ? rows(table).filter((r) => rowVisible(auth, table, r)).map((r) => sanitize(auth, table, r)) : [];
      cache.set(table, { list, byId: new Map(list.map((r) => [r.id, r])) });
    }
    return cache.get(table);
  };
  const group = (table, fk) => {
    const k = `${table}.${fk}`;
    if (!groups.has(k)) {
      const g = new Map();
      for (const r of visible(table).list) { const v = r[fk]; if (!g.has(v)) g.set(v, []); g.get(v).push(r); }
      groups.set(k, g);
    }
    return groups.get(k);
  };
  return { visible, group };
}
function project(row, table, select, ctx) {
  if (!row) return null;
  const tokens = splitTopLevel(select);
  const out = {};
  if (tokens.includes('*')) Object.assign(out, row);
  for (const token of tokens) {
    if (!token || token === '*') continue;
    const rel = parseRelation(token);
    if (rel) {
      const meta = RELATIONS[table]?.[rel.alias] || RELATIONS[table]?.[rel.table];
      if (!meta) { out[rel.alias] = null; continue; }
      if (meta.many) out[rel.alias] = (ctx.group(meta.table, meta.fk).get(row.id) || []).map((r) => project(r, meta.table, rel.fields, ctx));
      else out[rel.alias] = project(ctx.visible(meta.table).byId.get(row[meta.fk]) || null, meta.table, rel.fields, ctx);
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(row, token)) out[token] = row[token];
  }
  return out;
}
function sortRows(list, orders) {
  for (const order of [...orders].reverse()) {
    list.sort((a, b) => {
      const av = fieldValue(a, order.field); const bv = fieldValue(b, order.field);
      const cmp = av == null ? (bv == null ? 0 : -1) : bv == null ? 1 : av < bv ? -1 : av > bv ? 1 : 0;
      return order.ascending ? cmp : -cmp;
    });
  }
  return list;
}
const PROTECTED_ON_WRITE = { products: ['purchase_price'], batches: ['purchase_cost'], suppliers: ['opening_balance'] };
const EFRIS_PRODUCT_FIELDS = ['efris_item_code', 'efris_goods_category_id', 'efris_goods_category_name', 'efris_tax_category_code', 'efris_unit_of_measure', 'efris_tax_rate', 'efris_tax_rate_name', 'efris_deemed_flag', 'efris_excise_flag', 'efris_vat_applicable_flag'];
const EFRIS_CUSTOMER_FIELDS = ['efris_buyer_citizenship', 'efris_buyer_sector', 'efris_buyer_type'];
const EFRIS_SALE_FIELDS = ['efris_status', 'efris_error', 'efris_fdn', 'efris_qr_code', 'efris_updated_at', 'efris_auto_selected'];
function runQuery(auth, q) {
  const table = String(q.table || '');
  if (!ALL_TABLES.has(table)) fail(`Unknown record type: ${table}`);
  if (table === 'proformas') fail('Proforma records must be accessed through the POS proforma actions.');
  if (['stocktakes', 'stocktake_items'].includes(table)) assertStocktakeModule(auth);
  const filters = Array.isArray(q.filters) ? q.filters : [];
  const orders = Array.isArray(q.orders) ? q.orders : [];
  const select = typeof q.select === 'string' ? q.select : '*';
  const action = q.action || 'select';
  const finish = (list) => {
    if (q.single === 'single') { if (list.length !== 1) fail(`Expected one ${table} record, found ${list.length}.`); return list[0]; }
    if (q.single === 'maybeSingle') { if (list.length > 1) fail(`Expected at most one ${table} record.`); return list[0] ?? null; }
    return list;
  };
  if (action === 'select') {
    const ctx = queryContext(auth);
    let list = ctx.visible(table).list.filter((r) => matches(r, filters));
    list = sortRows([...list], orders);
    if (q.limit != null) list = list.slice(0, Number(q.limit));
    return finish(list.map((r) => project(r, table, select, ctx)));
  }
  const events = [];
  const result = tx(() => {
    const visibleRows = () => (tableVisible(auth, table) ? rows(table).filter((r) => rowVisible(auth, table, r)) : []);
    const protect = (incoming, old) => {
      if (can(auth, 'can_view_profits')) return incoming;
      const next = { ...incoming };
      for (const f of PROTECTED_ON_WRITE[table] || []) { if (old && old[f] !== undefined) next[f] = old[f]; else delete next[f]; }
      return next;
    };
    const written = [];
    const write = (oldRow, data, kind) => {
      if (table === 'settings') data = { ...data, pharmacy_id: oldRow?.pharmacy_id || createPharmacyId() };
      if (PHONE_TABLES.has(table) && typeof data.phone === 'string') data = { ...data, phone: formatPhone(data.phone) };
      if (table === 'products') {
        const restrictionFields = ['restrict_small_unit_sales', 'restrict_to_small_unit_sales'];
        if (restrictionFields.some((field) => (oldRow?.[field] === true) !== (data[field] === true)) && !adminCan(auth, 'admin_settings')) {
          fail('Only administrators permitted to change Settings may change product sales-unit restrictions.');
        }
        if (data.restrict_small_unit_sales === true && data.restrict_to_small_unit_sales === true) {
          fail('Choose only one sale-unit restriction for a product.');
        }
      }
      if (table === 'products' && EFRIS_PRODUCT_FIELDS.some((field) => oldRow ? JSON.stringify(data[field] ?? null) !== JSON.stringify(oldRow[field] ?? null) : data[field] != null) && !isOwner(auth)) {
        fail('Only the main administrator may edit EFRIS product mappings.');
      }
      if (table === 'customers' && EFRIS_CUSTOMER_FIELDS.some((field) => oldRow ? JSON.stringify(data[field] ?? null) !== JSON.stringify(oldRow[field] ?? null) : data[field] != null) && !isOwner(auth)) {
        fail('Only the main administrator may edit EFRIS buyer mappings.');
      }
      if (table === 'sales' && EFRIS_SALE_FIELDS.some((field) => oldRow ? JSON.stringify(data[field] ?? null) !== JSON.stringify(oldRow[field] ?? null) : data[field] != null)) {
        fail('EFRIS invoice state is managed by the EFRIS submission controls.');
      }
      const denied = authorizeWrite(auth, table, oldRow, data, kind);
      if (denied) fail(denied);
      const saved = put(table, data)[0];
      written.push(saved);
      if (table !== 'audit_log') {
        const fields = Object.keys(data).filter((k) => !['updated_at', 'created_at'].includes(k) && (!oldRow || JSON.stringify(oldRow[k]) !== JSON.stringify(data[k])));
        const changes = {};
        // Linked records are written by name (e.g. the category), so the audit trail reads plainly.
        const named = (f, v) => { const rel = Object.values(RELATIONS[table] || {}).find((x) => x.fk === f && !x.many); if (!rel || v == null) return v; const x = byId(rel.table, v); return x ? x.name || x.full_name || x.reference || v : v; };
        if (oldRow) for (const f of fields.slice(0, 12)) if (typeof data[f] !== 'object' || data[f] === null) changes[f] = { from: named(f, oldRow[f] ?? null), to: named(f, data[f] ?? null) };
        events.push({ action: oldRow ? 'update' : 'create', entity: table, entity_id: String(saved.id), details: oldRow ? { name: data.name || data.full_name || data.reference || oldRow.name || oldRow.reference || undefined, fields, changes } : { name: data.name || data.reference || undefined } });
      }
    };
    if (action === 'insert') {
      const payloads = Array.isArray(q.payload) ? q.payload : [q.payload];
      for (const p of payloads) {
        const data = { ...(p || {}) };
        if (table === 'audit_log') { data.user_id = auth.id; data.created_at = now(); }
        if (data.id != null && byId(table, data.id)) fail(`A record with this ID already exists in ${table}.`);
        write(null, protect(data, null), 'create');
      }
    } else if (action === 'update') {
      for (const old of visibleRows().filter((r) => matches(r, filters))) {
        const patch = { ...(q.payload || {}) }; delete patch.id; delete patch.created_at;
        write(old, protect({ ...old, ...patch, id: old.id }, old), 'update');
      }
    } else if (action === 'upsert') {
      const payloads = Array.isArray(q.payload) ? q.payload : [q.payload];
      const pool = visibleRows();
      for (const p of payloads) {
        const old = pool.find((r) => (p?.id != null && r.id === p.id) || (p?.id == null && filters.length && matches(r, filters))) || (p?.id != null ? byId(table, p.id) : null);
        if (old && !rowVisible(auth, table, old)) fail('You cannot change this record.');
        write(old, protect({ ...(old || {}), ...(p || {}), id: p?.id ?? old?.id ?? (table === 'settings' ? 1 : uuid()) }, old), old ? 'update' : 'create');
      }
    } else if (action === 'delete') {
      if (table !== 'report_templates') fail('Permanent business-record deletion is disabled. Archive the record and restore it from Archived records when needed.');
      const targets = visibleRows().filter((r) => matches(r, filters));
      for (const old of targets) { const denied = authorizeWrite(auth, table, old, null, 'delete'); if (denied) fail(denied); }
      remove(targets.map((r) => keyOf(table, r.id)));
      put('audit_log', targets.map((old) => ({ id: uuid(), user_id: auth.id, action: 'delete', entity: table, entity_id: String(old.id), details: { name: old.name }, created_at: now() })));
      return null;
    } else fail(`Unsupported operation: ${action}`);
    if (events.length) put('audit_log', events.map((e) => ({ id: uuid(), user_id: auth.id, ...e, created_at: now() })));
    return written;
  });
  if (action === 'delete' || !q.returning) return null;
  const ctx = queryContext(auth);
  return finish(result.map((r) => project(sanitize(auth, table, r), table, select, ctx)));
}

/* ------------------------------------------------------------------ accounting helpers */

function accountFor(method) { return method === 'cash' ? '1000' : method === 'mobile_money' ? '1020' : '1010'; }
function postJournal(reference, source, sourceId, description, entries, date = today()) {
  const accounts = rows('accounts');
  const stamp = now();
  const out = [];
  for (const e of entries) {
    const debit = r2(Math.max(0, Number(e.debit || 0)));
    const credit = r2(Math.max(0, Number(e.credit || 0)));
    if (!debit && !credit) continue;
    const account = e.account_id
      ? accounts.find((a) => a.id === e.account_id)
      : accounts.find((a) => a.code === e.code);
    if (!account) continue;
    out.push({ id: uuid(), reference, account_id: account.id, debit, credit, description: e.description || description, source, source_id: sourceId, entry_date: date, created_at: stamp });
  }
  if (out.length) put('journal_entries', out);
}
/* Reverses everything currently posted for a source (after earlier edits too, the
 * remaining net amount is what gets reversed), so the books net to zero for it. */
function reverseJournal(sourceId, legacyReference, legacySource, newSource, reference, description, date = today()) {
  const original = rows('journal_entries').filter((j) => (j.source_id ? j.source_id === sourceId : j.reference === legacyReference && j.source === legacySource));
  const accounts = new Map(rows('accounts').map((a) => [a.id, a.code]));
  const net = new Map();
  for (const j of original) { const code = accounts.get(j.account_id); net.set(code, r2((net.get(code) || 0) + Number(j.debit || 0) - Number(j.credit || 0))); }
  postJournal(reference, newSource, sourceId, description, [...net].filter(([, v]) => Math.abs(v) >= 0.01).map(([code, v]) => (v > 0 ? { code, credit: v } : { code, debit: -v })), date);
}
function audit(auth, action, entity, entityId, details = null) { put('audit_log', [{ id: uuid(), user_id: auth?.id || null, actor_name: auth?.profile?.full_name || null, actor_email: auth?.profile?.email || null, actor_role: auth?.profile?.role || null, action, entity, entity_id: entityId ? String(entityId) : null, details, created_at: now() }]); }

function addFinancingAccount(kind, name, dueDate) {
  const type = kind === 'partner' ? 'equity' : 'liability';
  const prefix = kind === 'partner' ? 3100 : 2300;
  const used = new Set(rows('accounts').map((account) => String(account.code)));
  let code = prefix;
  while (used.has(String(code))) code++;
  const account = {
    id: uuid(),
    code: String(code),
    name: kind === 'partner' ? `Partner capital - ${name}` : `Loan payable - ${name}`,
    type,
    opening_balance: 0,
    ...(dueDate ? { due_date: dueDate } : {}),
    created_at: now(),
  };
  put('accounts', account);
  return account;
}

function validateAccountingDate(auth, date, what) {
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(`${date}T00:00:00Z`))
    && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
  if (!validDate || date > today()) fail('Enter a valid date that is not in the future.');
  if (date < today() && !adminCan(auth, 'admin_backdate')) fail(`Your account is not permitted to backdate ${what}.`);
  if (dayClosed(date)) fail(`Business day ${date} is closed. Reopen it before entering ${what}.`);
}

function recordFinancingMovement(auth, args) {
  assertAdminCan(auth, 'admin_accounting');
  const type = String(args.p_type || '');
  const amount = r2(args.p_amount);
  const date = String(args.p_date || today());
  const paymentMethod = String(args.p_payment_method || 'cash');
  validateAccountingDate(auth, date, 'capital or loan movements');
  if (!(amount > 0) || !Number.isFinite(amount)) fail('Enter an amount greater than zero.');
  if (!PAYMENT_METHODS.includes(paymentMethod)) fail('Choose a valid cash or bank payment method.');

  const allowedTypes = {
    partner: new Set(['partner_contribution', 'partner_recovery']),
    loan: new Set(['loan_received', 'loan_principal_repayment', 'loan_interest_payment']),
  };
  let party = args.p_party_id ? byId('financing_parties', String(args.p_party_id)) : null;
  let account = party ? byId('accounts', party.account_id) : null;
  if (party && !account) fail('The capital or loan account is missing. Do not post this movement; ask the main administrator to review the chart of accounts.');

  if (!party) {
    const kind = String(args.p_party_kind || '');
    const name = String(args.p_party_name || '').trim().replace(/\s+/g, ' ').slice(0, 100);
    const lenderName = String(args.p_lender_name || '').trim().replace(/\s+/g, ' ').slice(0, 100);
    const dueDate = String(args.p_due_date || '');
    if (!['partner', 'loan'].includes(kind) || !allowedTypes[kind].has(type)) fail('Choose an existing partner or loan, or start a new partner contribution or loan receipt.');
    if (!name) fail(kind === 'partner' ? 'Enter the partner name.' : 'Enter a short name for this loan.');
    if (kind === 'loan' && !lenderName) fail('Enter the lender name.');
    if (kind === 'loan' && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !Number.isFinite(Date.parse(`${dueDate}T00:00:00Z`)) || new Date(`${dueDate}T00:00:00Z`).toISOString().slice(0, 10) !== dueDate || dueDate < date)) {
      fail('Enter a valid loan due date on or after the date received.');
    }
    const duplicate = rows('financing_parties').some((row) => row.kind === kind && String(row.name).toLowerCase() === name.toLowerCase());
    if (duplicate) fail('A partner or loan with that name already exists. Select it from the list.');
    account = addFinancingAccount(kind, name, kind === 'loan' ? dueDate : null);
    party = { id: uuid(), kind, name, lender_name: kind === 'loan' ? lenderName : null, account_id: account.id, due_date: kind === 'loan' ? dueDate : null, created_at: now() };
  }
  if (!party || !account || !allowedTypes[party.kind]?.has(type)) fail('This movement type does not match the selected partner or loan.');
  if (type === 'loan_received' && date > String(party.due_date || '')) fail('The loan cannot be received after its due date.');

  const currentBalance = r2(Number(account.opening_balance || 0) + rows('journal_entries')
    .filter((entry) => entry.account_id === account.id && entry.entry_date <= date)
    .reduce((total, entry) => total + Number(entry.credit || 0) - Number(entry.debit || 0), 0));
  if (type === 'partner_recovery' && amount > currentBalance + 0.005) fail(`The partner has only ${currentBalance.toLocaleString('en-UG')} UGX of unrecovered capital as at ${date}.`);
  if (type === 'loan_principal_repayment' && amount > currentBalance + 0.005) fail(`The loan has only ${currentBalance.toLocaleString('en-UG')} UGX of principal outstanding as at ${date}.`);

  const cashCode = accountFor(paymentMethod);
  const cashAccount = rows('accounts').find((row) => String(row.code) === cashCode);
  if (!cashAccount) fail('The selected cash or bank account is missing from the chart of accounts.');
  const financeCostAccount = type === 'loan_interest_payment' ? rows('accounts').find((row) => String(row.code) === '6200') : null;
  if (type === 'loan_interest_payment' && !financeCostAccount) fail('The finance-cost account is missing from the chart of accounts.');
  const id = uuid();
  const reference = String(args.p_reference || '').trim().slice(0, 60) || ref('FIN');
  if (rows('financing_movements').some((row) => row.reference === reference)) fail('That reference is already used. Enter a unique reference.');
  const details = String(args.p_description || '').trim().replace(/\s+/g, ' ').slice(0, 300);
  const partyLabel = party.kind === 'loan' ? `${party.name} (${party.lender_name})` : party.name;
  const descriptions = {
    partner_contribution: `Partner capital contribution - ${partyLabel}`,
    partner_recovery: `Partner capital recovery - ${partyLabel}`,
    loan_received: `Loan received - ${partyLabel}`,
    loan_principal_repayment: `Loan principal repayment - ${partyLabel}`,
    loan_interest_payment: `Loan interest paid - ${partyLabel}`,
  };
  const description = details ? `${descriptions[type]}: ${details}` : descriptions[type];
  const journal = type === 'partner_contribution' || type === 'loan_received'
    ? [{ code: cashCode, debit: amount }, { account_id: account.id, credit: amount }]
    : type === 'partner_recovery' || type === 'loan_principal_repayment'
      ? [{ account_id: account.id, debit: amount }, { code: cashCode, credit: amount }]
      : [{ account_id: financeCostAccount.id, debit: amount }, { code: cashCode, credit: amount }];
  const movement = { id, party_id: party.id, type, amount, payment_method: paymentMethod, reference, description: details || null, entry_date: date, created_by: auth.id, created_at: now() };
  tx(() => {
    if (!args.p_party_id) put('financing_parties', party);
    put('financing_movements', movement);
    postJournal(reference, type, id, description, journal, date);
    audit(auth, 'create', 'financing_movements', id, { name: partyLabel, type, amount, reference, date });
  });
  return { ...movement, party };
}

function recordManualJournal(auth, args) {
  assertAdminCan(auth, 'admin_accounting');
  const date = String(args.p_date || today());
  validateAccountingDate(auth, date, 'manual journal entries');
  const description = String(args.p_description || '').trim().replace(/\s+/g, ' ').slice(0, 300);
  if (!description) fail('Enter a description for this journal entry.');
  const lines = Array.isArray(args.p_lines) ? args.p_lines : [];
  if (lines.length < 2 || lines.length > 30) fail('A manual journal entry needs between 2 and 30 lines.');
  const accounts = new Map(rows('accounts').map((account) => [account.id, account]));
  const entries = lines.map((line) => {
    const account = accounts.get(String(line.account_id || ''));
    if (!account) fail('Choose an account for every journal line.');
    const debit = r2(line.debit);
    const credit = r2(line.credit);
    if (!Number.isFinite(debit) || !Number.isFinite(credit) || debit < 0 || credit < 0 || (debit > 0) === (credit > 0)) {
      fail('Each journal line must have either a positive debit or a positive credit, not both.');
    }
    return { account_id: account.id, debit, credit, description: String(line.description || '').trim().slice(0, 160) || description };
  });
  const debitTotal = r2(entries.reduce((total, entry) => total + entry.debit, 0));
  const creditTotal = r2(entries.reduce((total, entry) => total + entry.credit, 0));
  if (!(debitTotal > 0) || Math.abs(debitTotal - creditTotal) >= 0.005) fail('Total debits must equal total credits before the journal entry can be posted.');
  const reference = String(args.p_reference || '').trim().slice(0, 60) || ref('JRN');
  if (rows('journal_entries').some((entry) => entry.reference === reference)) fail('That journal reference is already used. Enter a unique reference.');
  const id = uuid();
  tx(() => {
    postJournal(reference, 'manual_journal', id, description, entries, date);
    audit(auth, 'create', 'journal_entries', id, { reference, description, lines: entries.length, debit: debitTotal, credit: creditTotal, date });
  });
  return { id, reference, description, entry_date: date, debit_total: debitTotal, credit_total: creditTotal };
}

function customerOutstanding(customerId) {
  const c = byId('customers', customerId);
  if (!c) return 0;
  const opening = Math.max(0, Number(c.opening_balance || 0) - Number(c.opening_balance_paid || 0));
  return r2(opening + rows('sales').filter((s) => s.customer_id === customerId && s.status === 'completed').reduce((t, s) => t + Number(s.balance || 0), 0));
}
function supplierOutstanding(supplierId) {
  const s = byId('suppliers', supplierId);
  if (!s) return 0;
  const opening = Math.max(0, Number(s.opening_balance || 0) - Number(s.opening_balance_paid || 0));
  return r2(opening + rows('purchases').filter((p) => p.supplier_id === supplierId && p.status !== 'cancelled').reduce((t, p) => t + Number(p.balance || 0), 0));
}

/* ------------------------------------------------------------------ business operations */

/* Customer details printed on a receipt (name, phone, email, address). For registered
 * customers they come from the customer record; walk-in customers can be typed at the POS. */
function cleanCustomerDetails(v) {
  if (!v || typeof v !== 'object') return null;
  const out = {};
  for (const k of ['name', 'phone', 'email', 'address']) {
    const t = String(v[k] ?? '').trim().replace(/\s+/g, ' ').slice(0, k === 'address' ? 200 : 80);
    if (t) out[k] = k === 'phone' ? formatPhone(t) : t;
  }
  return Object.keys(out).length ? out : null;
}
/* Receipt-only wording changes (product names as printed, directions for use, footer).
 * Amounts are never changed this way. */
function cleanReceiptLines(v) {
  if (!v || typeof v !== 'object') return null;
  const out = {};
  for (const [id, x] of Object.entries(v).slice(0, 300)) {
    if (!x || typeof x !== 'object') continue;
    const label = String(x.label ?? '').trim().slice(0, 120); const directions = String(x.directions ?? '').trim().slice(0, 200);
    if (label || directions) out[String(id).slice(0, 80)] = { ...(label ? { label } : {}), ...(directions ? { directions } : {}) };
  }
  return Object.keys(out).length ? out : null;
}
const dayClosed = (date) => rows('day_closures').some((c) => c.business_date === date && ['closed', 'sent'].includes(c.status));
/* Medicines track batches and expiry. Other items (devices, gloves, sanitizers...) can turn
 * this off: their stock then goes into one running batch with no dates. */
const tracksExpiry = (p) => p?.track_expiry !== false;
const tracksBatch = (p) => p?.track_batch ?? tracksExpiry(p);
const tracksManufactureDate = (p) => p?.track_manufacture_date ?? tracksExpiry(p);
const DEFAULT_BATCH = 'STOCK';
const fefo = (a, b) => String(a.expiry_date || '9999').localeCompare(String(b.expiry_date || '9999')) || String(a.received_at || a.created_at || '').localeCompare(String(b.received_at || b.created_at || ''));
const fifo = (a, b) => String(a.received_at || a.created_at || '').localeCompare(String(b.received_at || b.created_at || ''));

function validateSaleUnit(product, line) {
  if (!product.restrict_small_unit_sales && !product.restrict_to_small_unit_sales) return;
  if (product.restrict_small_unit_sales && product.restrict_to_small_unit_sales) {
    fail(`${product.name} has conflicting sale-unit restrictions. Correct the product settings before selling.`);
  }
  const sellFactor = Number(product.sell_to_base) || 1;
  const purchaseFactor = Number(product.purchase_to_base) || 1;
  const configured = [{ unit: String(product.sell_unit || 'unit'), factor: sellFactor }];
  if (!configured.some((option) => option.unit === String(product.base_unit || 'unit') && option.factor === 1)) {
    configured.push({ unit: String(product.base_unit || 'unit'), factor: 1 });
  }
  if (product.purchase_unit && purchaseFactor > sellFactor) configured.push({ unit: String(product.purchase_unit), factor: purchaseFactor });
  let permitted;
  if (product.restrict_small_unit_sales) {
    permitted = configured.filter((option) => option.factor > 1);
    if (S === WHOLESALE && permitted.length) {
      const largestFactor = Math.max(...permitted.map((option) => option.factor));
      permitted = permitted.filter((option) => option.factor === largestFactor);
    }
  } else if (S === WHOLESALE) {
    const smallestFactor = Math.min(...configured.map((option) => option.factor));
    permitted = configured.filter((option) => option.factor === smallestFactor);
  } else {
    permitted = configured.filter((option) => option.unit === String(product.base_unit || 'unit') && option.factor === 1);
  }
  const lineFactor = Number(line.quantity_base) / Number(line.quantity_sell);
  if (!permitted.some((option) => option.unit === String(line.unit || '') && Math.abs(option.factor - lineFactor) < 0.001)) {
    const label = product.restrict_small_unit_sales ? 'larger' : 'smaller';
    fail(`${product.name} is configured for ${label}-unit sales${S === WHOLESALE ? ' in Wholesale' : ' in Retail'}.`);
  }
}

/*
 * Records a POS sale. Each cart line names a batch; a product sold from two batches (one
 * ran out) arrives as two lines. With opts.offline the sale was made on a device while the
 * main computer was unreachable: it is recorded with its original time, batches are
 * re-chosen if the original ones were used up meanwhile, and anything that would normally
 * be refused is recorded with a warning instead (the customer has already paid and left).
 */
function completeSale(auth, args, opts = {}) {
  const offline = !!opts.offline;
  const edit = opts.edit || null; // correcting a posted sale (see updateSale)
  // A till sends its own id with each sale; if the answer was lost and the till retries
  // (or queues it offline), the same sale is never recorded twice.
  const clientId = !offline && !edit && /^[A-Za-z0-9_-]{8,80}$/.test(String(args.p_client_id || '')) ? String(args.p_client_id) : null;
  if (clientId) { const dup = rows('sales').find((s) => s.offline_id === clientId); if (dup) return { ...dup, items: rows('sale_items').filter((i) => i.sale_id === dup.id).map((i) => (can(auth, 'can_view_profits') ? i : (({ cost_price: _c, ...rest }) => rest)(i))), duplicate: true }; }
  const warnings = [];
  const check = (ok, message) => { if (ok) return; if (offline) warnings.push(message); else fail(message); };
  check(can(auth, 'can_sell'), 'Your account is not permitted to make sales at the POS. Ask an administrator to remove this restriction.');
  const canPrice = can(auth, 'can_change_prices');
  let stamp = now();
  if (offline && opts.createdAt && !Number.isNaN(Date.parse(opts.createdAt))) { const t = new Date(opts.createdAt).toISOString(); if (t < stamp) stamp = t; }
  if (edit) stamp = edit.sale.created_at;
  const day = edit ? (edit.sale.business_date || businessDate(stamp)) : businessDate(stamp);
  if (offline) { if (dayClosed(day)) warnings.push(`Recorded after the business day ${day} was closed.`); } else if (!edit) assertDayOpen('sales');
  const cfg = settings();
  const lines = Array.isArray(args.p_lines) ? args.p_lines : [];
  if (!lines.length) fail('A sale must contain at least one item.');
  const payments = (Array.isArray(args.p_payments) ? args.p_payments : []).map((p) => ({ method: String(p?.method || ''), amount: r2(p?.amount), reference: p?.reference ? String(p.reference).slice(0, 80) : null })).filter((p) => p.amount > 0);
  for (const p of payments) if (!PAYMENT_METHODS.includes(p.method)) fail(`Unknown payment method: ${p.method}`);
  const customerId = args.p_customer_id || null;
  const customer = customerId ? byId('customers', customerId) : null;
  if (customerId && !customer) fail('Customer not found.');
  const used = new Map(); // batch id -> base units taken from stock
  const planned = [];
  let subtotal = 0; let cogs = 0; let needsRx = false;
  const sellable = (b, product) => b && b.product_id === product.id && b.status === 'active' && (!tracksExpiry(product) || !(b.expiry_date && b.expiry_date < day));
  const left = (b) => Number(b.quantity_base || 0) - (used.get(b.id) || 0);
  for (const l of lines) {
    const product = byId('products', l.product_id);
    if (!product) fail('A product in the cart no longer exists. Remove it and try again.');
    check(product.status === 'active', `${product.name} is not active and cannot be sold.`);
    const qty = Number(l.quantity_base);
    const qtySell = Number(l.quantity_sell);
    if (!(qty > 0) || !(qtySell > 0) || !Number.isFinite(qty) || !Number.isFinite(qtySell)) fail(`Enter a quantity greater than zero for ${product.name}.`);
    validateSaleUnit(product, l);
    const unitPrice = Number(l.unit_price);
    if (!(unitPrice >= 0) || !Number.isFinite(unitPrice)) fail(`Enter a valid price for ${product.name}.`);
    const listPerBase = Number(product.sell_price || 0) / (Number(product.sell_to_base) || 1);
    const chargedPerBase = (qtySell * unitPrice) / qty;
    const priceOk = (per) => Math.abs(chargedPerBase - per) * qty <= Math.max(1, 0.01 * per * qty);
    // A set price for a whole pack (box, carton) is also a list price.
    const packPerBase = Number(product.pack_price) > 0 ? Number(product.pack_price) / (Number(product.purchase_to_base) || 1) : null;
    // When correcting a sale, keeping the price it was sold at is always allowed.
    check(canPrice || priceOk(listPerBase) || (packPerBase !== null && priceOk(packPerBase)) || (edit && (edit.prices.get(product.id) || []).some(priceOk)), `Your account is not permitted to change the selling price of ${product.name}.`);
    const discount = r2(l.discount || 0);
    if (discount < 0) fail('A discount cannot be negative.');
    check(canPrice || discount <= 0 || (edit && discount <= (edit.lineDiscounts.get(product.id) || 0) + 0.5), `Your account is not permitted to give discounts (${product.name}).`);
    const lineTotal = r2(qtySell * unitPrice - discount);
    if (lineTotal < 0) fail('A line total cannot be negative.');
    if (product.prescription) needsRx = true;
    // Batches: the chosen one, then (offline only) any other sellable batch, earliest expiry first.
    const chosen = byId('batches', l.batch_id);
    const allocs = [];
    if (!offline) {
      const wasInSale = !!(edit && chosen && edit.batchIds.has(chosen.id));
      if (!chosen || chosen.product_id !== product.id || (chosen.status !== 'active' && !wasInSale)) fail(`The selected batch for ${product.name} is not available for sale.`);
      if (tracksExpiry(product) && chosen.expiry_date && chosen.expiry_date < day && !wasInSale) fail(`Batch ${chosen.batch_no} of ${product.name} expired on ${chosen.expiry_date} and cannot be sold.`);
      if (!(Number(chosen.quantity_base) > 0)) fail(`${product.name} batch ${chosen.batch_no} is out of stock.`);
      if (qty > left(chosen) + 1e-9) fail(`Only ${r2(Math.max(0, left(chosen)))} ${product.base_unit || 'units'} of ${product.name} left in batch ${chosen.batch_no}. Use another batch for the rest.`);
      allocs.push({ batch: chosen, qty, take: qty });
    } else {
      let need = qty;
      const orderBatches = tracksExpiry(product) ? fefo : fifo;
      const candidates = [chosen, ...rows('batches').filter((b) => b.product_id === product.id && b.id !== chosen?.id).sort(orderBatches)].filter((b) => sellable(b, product));
      for (const b of candidates) {
        if (need <= 1e-9) break;
        const take = Math.min(need, Math.max(0, left(b)));
        if (take <= 1e-9) continue;
        allocs.push({ batch: b, qty: take, take });
        used.set(b.id, (used.get(b.id) || 0) + take);
        need -= take;
      }
      if (need > 1e-9) {
        const b = sellable(chosen, product) ? chosen : candidates[0] || chosen || rows('batches').filter((x) => x.product_id === product.id).sort(orderBatches)[0];
        if (!b) fail(`${product.name} has no stock batch, so this offline sale cannot be recorded. Add the batch in Products, then sync again.`);
        const same = allocs.find((a) => a.batch.id === b.id);
        if (same) same.qty += need; else allocs.push({ batch: b, qty: need, take: 0 });
        warnings.push(`${product.name}: ${r2(need)} ${product.base_unit || 'units'} oversold offline. Stock set to zero - check the shelf.`);
      }
      if (tracksExpiry(product)) for (const a of allocs) if (a.batch.expiry_date && a.batch.expiry_date < day) warnings.push(`${product.name} batch ${a.batch.batch_no} had expired (${a.batch.expiry_date}).`);
    }
    if (!offline) used.set(chosen.id, (used.get(chosen.id) || 0) + qty);
    // Split the line across batches in proportion to quantity; rounding goes to the last part.
    let restSell = qtySell; let restTotal = lineTotal; let restDiscount = discount;
    allocs.forEach((a, i) => {
      const last = i === allocs.length - 1;
      const share = a.qty / qty;
      const partSell = last ? restSell : Math.round(qtySell * share * 1000) / 1000;
      const partTotal = last ? restTotal : r2(lineTotal * share);
      const partDiscount = last ? restDiscount : r2(discount * share);
      restSell -= partSell; restTotal = r2(restTotal - partTotal); restDiscount = r2(restDiscount - partDiscount);
      const cost = Number(a.batch.purchase_cost || product.purchase_price || 0);
      cogs += a.take * cost;
      planned.push({ l, product, batch: a.batch, qty: r2(a.qty), qtySell: partSell, unitPrice, discount: partDiscount, lineTotal: partTotal, cost });
    });
    subtotal += lineTotal;
  }
  subtotal = r2(subtotal); cogs = r2(cogs);
  const rxRef = String(args.p_prescription_ref || '').trim();
  check(!(needsRx && cfg.require_prescription_ref !== false && !rxRef), 'This sale includes a prescription-only medicine. Enter the prescription number or prescriber name before completing the sale.');
  const discount = r2(Math.max(0, Number(args.p_discount || 0)));
  if (discount > subtotal) fail('Discount cannot exceed the sale subtotal.');
  check(canPrice || discount <= 0 || (edit && discount <= Number(edit.sale.discount || 0) + 0.5), 'Your account is not permitted to give discounts.');
  const afterDiscount = r2(subtotal - discount);
  const rate = Number(cfg.tax_rate || 0) / 100;
  if (cfg.prevent_below_cost_price === true) {
    for (const item of planned) {
      const saleDiscount = subtotal > 0 ? discount * (item.lineTotal / subtotal) : 0;
      const saleValue = item.lineTotal - saleDiscount;
      const valueBeforeTax = cfg.tax_inclusive ? saleValue / (1 + rate) : saleValue;
      if (valueBeforeTax <= item.qty * item.cost + 1e-6) {
        fail(`${item.product.name} cannot be sold at or below its buying cost. Increase the selling price or reduce the discount.`);
      }
    }
  }
  const tax = r2(cfg.tax_inclusive ? afterDiscount - afterDiscount / (1 + rate) : afterDiscount * rate);
  const total = r2(cfg.tax_inclusive ? afterDiscount : afterDiscount + tax);
  const debtPaid = edit ? edit.debtPaid : 0; // paid later by the customer against this sale
  const paid = r2(payments.reduce((s, p) => s + p.amount, 0) + debtPaid);
  if (paid > total + 0.5) fail(debtPaid > 0 ? `The customer has already paid ${debtPaid.toLocaleString('en-UG')} UGX towards this sale, so with these payments it would be overpaid (total ${total.toLocaleString('en-UG')} UGX). Reduce the payments.` : `Payments (${paid}) are more than the sale total (${total}). Record the cash given and let the system work out the change.`);
  const balance = r2(Math.max(0, total - paid));
  check(!(balance > 0.5 && !customer), 'An unpaid balance needs a named customer. Select a credit customer or collect the full amount.');
  if (balance > 0.5 && customer && Number(customer.credit_limit) > 0) {
    const owing = customerOutstanding(customer.id);
    check(owing + balance <= Number(customer.credit_limit) + 0.5, `${customer.name}'s credit limit is ${Number(customer.credit_limit).toLocaleString('en-UG')} UGX and they already owe ${owing.toLocaleString('en-UG')} UGX. Collect more payment or raise the limit in Customers.`);
  }
  const id = edit ? edit.sale.id : uuid();
  const tillId = !edit && /^[A-Za-z0-9_-]{8,80}$/.test(String(args.p_till_id || '')) ? String(args.p_till_id) : null;
  const offlineRef = String(opts.offlineRef || '').trim().toUpperCase();
  const reference = edit ? edit.sale.reference : offline && /^OFF-[A-Z0-9]{4,16}$/.test(offlineRef) && !rows('sales').some((s) => s.reference === offlineRef) ? offlineRef : ref('SL');
  const sale = {
    id, reference, customer_id: customerId, subtotal, discount, tax, total, paid, balance: balance <= 0.5 ? 0 : balance,
    payment_status: balance <= 0.5 ? 'paid' : paid > 0 ? 'partial' : 'credit', status: 'completed', served_by: auth.id, till_id: edit ? edit.sale.till_id || null : tillId,
    notes: args.p_notes ? String(args.p_notes).slice(0, 500) : null, prescription_ref: rxRef || null,
    cash_tendered: args.p_cash_tendered != null ? r2(args.p_cash_tendered) : null, change_given: args.p_change_given != null ? r2(args.p_change_given) : null,
    customer_details: cleanCustomerDetails(args.p_customer_details), receipt_footer: args.p_receipt_footer ? String(args.p_receipt_footer).slice(0, 300) : null,
    business_date: day, created_at: stamp,
    efris_status: edit ? edit.sale.efris_status || null : null,
    efris_error: edit ? edit.sale.efris_error || null : null,
    efris_fdn: edit ? edit.sale.efris_fdn || null : null,
    efris_qr_code: edit ? edit.sale.efris_qr_code || null : null,
    ...(offline ? { offline_id: opts.offlineId, synced_at: now(), sync_warnings: warnings.length ? warnings : null } : clientId ? { offline_id: clientId } : {}),
    ...(edit ? { served_by: edit.sale.served_by, offline_id: edit.sale.offline_id || null, synced_at: edit.sale.synced_at || null, sync_warnings: edit.sale.sync_warnings || null, receipt_footer: args.p_receipt_footer !== undefined ? sale0Footer(args) : edit.sale.receipt_footer || null, customer_details: args.p_customer_details !== undefined ? cleanCustomerDetails(args.p_customer_details) : edit.sale.customer_details || null, edited_at: now(), edited_by: auth.id, edit_count: edit.n, edit_reason: edit.reason } : {}),
  };
  const saleItems = planned.map((x) => ({ id: uuid(), sale_id: id, product_id: x.product.id, product_name: x.product.name, batch_id: x.batch.id, batch_no: tracksBatch(x.product) ? x.batch.batch_no : null, expiry_date: tracksExpiry(x.product) ? x.batch.expiry_date || null : null, quantity_sell: x.qtySell, quantity_base: x.qty, unit: x.l.unit || x.product.sell_unit || x.product.base_unit || 'unit', unit_price: x.unitPrice, cost_price: x.cost, discount: x.discount, line_total: x.lineTotal, directions: x.l.directions ? String(x.l.directions).slice(0, 200) : null, created_at: stamp }));
  put('sales', sale);
  put('sale_items', saleItems);
  if (payments.length) put('sale_payments', payments.map((p) => ({ id: uuid(), sale_id: id, method: p.method, amount: p.amount, reference: p.reference, kind: 'sale', created_at: stamp })));
  for (const [batchId, qty] of used) { const b = byId('batches', batchId); put('batches', { ...b, quantity_base: r2(Math.max(0, Number(b.quantity_base) - qty)) }); }
  put('stock_ledger', planned.map((x) => ({ id: uuid(), product_id: x.product.id, batch_id: x.batch.id, movement_type: 'sale', quantity_base: -x.qty, reason: edit ? `Sale ${reference} corrected` : offline ? 'POS sale (made offline, synced)' : 'POS sale', reference, user_id: auth.id, created_at: stamp })));
  const byMethod = {};
  for (const p of payments) byMethod[accountFor(p.method)] = (byMethod[accountFor(p.method)] || 0) + p.amount;
  const entries = Object.entries(byMethod).map(([code, amount]) => ({ code, debit: amount }));
  // Debts the customer already paid against this sale were credited to receivables by their
  // own payment entries, so the sale itself still debits receivables with them.
  if (r2(sale.balance + debtPaid) > 0) entries.push({ code: '1200', debit: r2(sale.balance + debtPaid) });
  const netRevenue = r2(total - tax);
  if (netRevenue > 0) entries.push({ code: '4000', credit: netRevenue });
  if (tax > 0) entries.push({ code: '2100', credit: tax });
  if (cogs > 0) { entries.push({ code: '5000', debit: cogs }); entries.push({ code: '1100', credit: cogs }); }
  // Any rounding difference between payments and the total goes to sales revenue so the journal always balances.
  const dr = entries.reduce((s, e) => s + (e.debit || 0), 0); const cr = entries.reduce((s, e) => s + (e.credit || 0), 0);
  if (Math.abs(dr - cr) >= 0.01) entries.push(dr > cr ? { code: '4000', credit: r2(dr - cr) } : { code: '4000', debit: r2(cr - dr) });
  postJournal(reference, 'sale', id, 'POS sale', entries, day);
  if (!edit) audit(auth, offline ? 'sync_offline_sale' : 'create', 'sale', id, { reference, total, ...(offline ? { offline_id: opts.offlineId, warnings } : {}) });
  return { ...sale, items: can(auth, 'can_view_profits') ? saleItems : saleItems.map(({ cost_price: _c, ...rest }) => rest) };
}

function saveProforma(auth, args) {
  requirePermission(auth, 'can_sell', 'manage POS proforma invoices');
  const existing = args.p_proforma_id ? byId('proformas', args.p_proforma_id) : null;
  if (args.p_proforma_id && !existing) fail('Proforma invoice not found.');
  if (existing && existing.status !== 'pending') fail(`Proforma ${existing.reference} is ${existing.status} and cannot be edited.`);
  const lines = Array.isArray(args.p_lines) ? args.p_lines : [];
  if (!lines.length) fail('A proforma invoice must contain at least one item.');
  const customerId = args.p_customer_id || null;
  if (customerId && !byId('customers', customerId)) fail('Customer not found.');
  const cfg = settings();
  const canPrice = can(auth, 'can_change_prices');
  const used = new Map();
  let subtotal = 0;
  let needsRx = false;
  const safeLines = [];
  for (const line of lines) {
    const product = byId('products', line.product_id);
    if (!product || product.status !== 'active') fail('A product in this proforma is no longer active.');
    const qty = Number(line.quantity_base);
    const qtySell = Number(line.quantity_sell);
    const unitPrice = Number(line.unit_price);
    if (!(qty > 0) || !(qtySell > 0) || !Number.isFinite(qty) || !Number.isFinite(qtySell)) fail(`Enter a valid quantity for ${product.name}.`);
    validateSaleUnit(product, line);
    if (!(unitPrice >= 0) || !Number.isFinite(unitPrice)) fail(`Enter a valid price for ${product.name}.`);
    const listPerBase = Number(product.sell_price || 0) / (Number(product.sell_to_base) || 1);
    const chargedPerBase = qtySell * unitPrice / qty;
    const priceOk = (price) => Math.abs(chargedPerBase - price) * qty <= Math.max(1, 0.01 * price * qty);
    const packPerBase = Number(product.pack_price) > 0 ? Number(product.pack_price) / (Number(product.purchase_to_base) || 1) : null;
    if (!canPrice && !priceOk(listPerBase) && !(packPerBase !== null && priceOk(packPerBase))) {
      fail(`Your account is not permitted to change the selling price of ${product.name}.`);
    }
    const lineDiscount = r2(line.discount || 0);
    if (lineDiscount < 0 || (!canPrice && lineDiscount > 0)) fail(`Your account is not permitted to discount ${product.name}.`);
    const batch = byId('batches', line.batch_id);
    if (!batch || batch.product_id !== product.id || batch.status !== 'active' || (tracksExpiry(product) && batch.expiry_date && batch.expiry_date < today())) {
      fail(`The selected batch for ${product.name} is no longer available.`);
    }
    const nextUsed = (used.get(batch.id) || 0) + qty;
    if (nextUsed > Number(batch.quantity_base || 0) + 1e-9) fail(`There is no longer enough stock of ${product.name} in the selected batch. Refresh stock and revise the proforma.`);
    used.set(batch.id, nextUsed);
    if (product.prescription) needsRx = true;
    const lineTotal = r2(qtySell * unitPrice - lineDiscount);
    if (lineTotal < 0) fail(`The line total for ${product.name} cannot be negative.`);
    subtotal += lineTotal;
    safeLines.push({
      product_id: product.id,
      product_name: product.name,
      batch_id: batch.id,
      batch_no: tracksBatch(product) ? batch.batch_no : null,
      expiry_date: tracksExpiry(product) ? batch.expiry_date || null : null,
      quantity_base: r2(qty),
      quantity_sell: qtySell,
      unit_price: unitPrice,
      unit: String(line.unit || product.sell_unit || product.base_unit || 'unit').slice(0, 40),
      discount: lineDiscount,
      line_total: lineTotal,
    });
  }
  subtotal = r2(subtotal);
  const discount = r2(Math.max(0, Number(args.p_discount || 0)));
  if (discount > subtotal) fail('Discount cannot exceed the proforma subtotal.');
  if (!canPrice && discount > 0) fail('Your account is not permitted to give discounts.');
  const rxRef = String(args.p_prescription_ref || '').trim();
  if (needsRx && cfg.require_prescription_ref !== false && !rxRef) fail('This proforma includes a prescription-only medicine. Enter the prescription number or prescriber name.');
  const afterDiscount = r2(subtotal - discount);
  const rate = Number(cfg.tax_rate || 0) / 100;
  const tax = r2(cfg.tax_inclusive ? afterDiscount - afterDiscount / (1 + rate) : afterDiscount * rate);
  const total = r2(cfg.tax_inclusive ? afterDiscount : afterDiscount + tax);
  if (cfg.prevent_below_cost_price === true) {
    for (const line of safeLines) {
      const batch = byId('batches', line.batch_id);
      const cost = Number(batch?.purchase_cost || byId('products', line.product_id)?.purchase_price || 0);
      const saleValue = line.line_total - (subtotal ? discount * line.line_total / subtotal : 0);
      const beforeTax = cfg.tax_inclusive ? saleValue / (1 + rate) : saleValue;
      if (beforeTax <= line.quantity_base * cost + 1e-6) fail(`${line.product_name} cannot be priced at or below its buying cost.`);
    }
  }
  const timestamp = now();
  const proforma = {
    ...(existing || {}),
    id: existing?.id || uuid(),
    reference: existing?.reference || ref('PF'),
    status: 'pending',
    customer_id: customerId,
    customer_details: cleanCustomerDetails(args.p_customer_details),
    subtotal,
    discount,
    tax,
    total,
    lines: safeLines,
    prescription_ref: rxRef || null,
    notes: args.p_notes ? String(args.p_notes).slice(0, 500) : null,
    created_by: existing?.created_by || auth.id,
    created_at: existing?.created_at || timestamp,
    business_date: existing?.business_date || businessDate(timestamp),
    ...(existing ? { updated_at: timestamp, edited_by: auth.id } : {}),
  };
  put('proformas', proforma);
  audit(auth, existing ? 'update' : 'create', 'proforma', proforma.id, { reference: proforma.reference, total, customer_id: customerId, line_count: safeLines.length });
  return proforma;
}

function listProformas(auth) {
  requirePermission(auth, 'can_sell', 'view POS proforma invoices');
  return rows('proformas').filter((item) => !item.archived_at && (item.status === 'pending' || item.created_by === auth.id))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

function confirmProforma(auth, args) {
  requirePermission(auth, 'can_sell', 'confirm POS proforma invoices');
  const proforma = byId('proformas', args.p_proforma_id);
  if (!proforma) fail('Proforma invoice not found.');
  if (proforma.status === 'converted' && proforma.sale_id) {
    const existing = byId('sales', proforma.sale_id);
    if (existing) return { ...existing, items: rows('sale_items').filter((item) => item.sale_id === existing.id), duplicate: true };
  }
  if (proforma.status !== 'pending') fail(`Proforma ${proforma.reference} is ${proforma.status} and cannot be converted.`);
  const sale = completeSale(auth, {
    p_customer_id: args.p_customer_id || proforma.customer_id,
    p_discount: proforma.discount,
    p_lines: proforma.lines.map(({ product_id, batch_id, quantity_base, quantity_sell, unit_price, unit, discount }) =>
      ({ product_id, batch_id, quantity_base, quantity_sell, unit_price, unit, discount })),
    p_payments: args.p_payments,
    p_prescription_ref: proforma.prescription_ref,
    p_notes: proforma.notes,
    p_cash_tendered: args.p_cash_tendered,
    p_change_given: args.p_change_given,
    p_customer_details: proforma.customer_details,
    p_till_id: args.p_till_id,
  });
  put('proformas', { ...proforma, status: 'converted', sale_id: sale.id, converted_at: now(), converted_by: auth.id });
  audit(auth, 'convert', 'proforma', proforma.id, { reference: proforma.reference, sale_reference: sale.reference, sale_id: sale.id });
  return sale;
}

function cancelProforma(auth, args) {
  requirePermission(auth, 'can_sell', 'cancel POS proforma invoices');
  const proforma = byId('proformas', args.p_proforma_id);
  if (!proforma) fail('Proforma invoice not found.');
  if (proforma.status !== 'pending') fail(`Proforma ${proforma.reference} is ${proforma.status} and cannot be cancelled.`);
  put('proformas', { ...proforma, status: 'cancelled', cancelled_at: now(), cancelled_by: auth.id });
  audit(auth, 'cancel', 'proforma', proforma.id, { reference: proforma.reference });
  return true;
}

/* A sale made on a device while the main computer could not be reached. Sending the same
 * offline sale twice records it once. */
function syncOfflineSale(auth, args) {
  const offlineId = String(args.p_offline_id || '').trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(offlineId)) fail('This offline sale has no valid identifier.');
  const existing = rows('sales').find((s) => s.offline_id === offlineId);
  if (existing) return { ...existing, items: rows('sale_items').filter((i) => i.sale_id === existing.id).map((i) => (can(auth, 'can_view_profits') ? i : (({ cost_price: _c, ...rest }) => rest)(i))), duplicate: true };
  return completeSale(auth, args, { offline: true, offlineId, createdAt: args.p_created_at, offlineRef: args.p_offline_ref });
}

function voidSale(auth, args) {
  if (isAdmin(auth)) assertAdminCan(auth, 'admin_void'); else requirePermission(auth, 'can_void_sales', 'void sales');
  assertDayOpen('voids');
  const sale = byId('sales', args.p_sale_id);
  if (!sale) fail('Sale not found.');
  if (sale.status !== 'completed') fail(`Sale ${sale.reference} is already ${sale.status}.`);
  assertEntryDate(auth, sale.business_date || businessDate(sale.created_at), 'sales');
  const reason = String(args.p_reason || '').trim();
  if (reason.length < 3) fail('Enter a reason for voiding this sale.');
  const payments = rows('sale_payments').filter((p) => p.sale_id === sale.id);
  if (payments.some((p) => p.kind === 'debt_payment')) fail('The customer has paid towards this sale, so it cannot be voided. Edit it instead.');
  const items = rows('sale_items').filter((i) => i.sale_id === sale.id);
  const stamp = now();
  for (const it of items) {
    const b = it.batch_id ? byId('batches', it.batch_id) : null;
    if (!b) fail(`The batch for ${it.product_name || 'an item'} no longer exists, so stock cannot be restored.`);
    put('batches', { ...b, quantity_base: r2(Number(b.quantity_base) + Number(it.quantity_base)) });
  }
  put('stock_ledger', items.map((it) => ({ id: uuid(), product_id: it.product_id, batch_id: it.batch_id, movement_type: 'void', quantity_base: Number(it.quantity_base), reason: `Sale ${sale.reference} voided: ${reason}`, reference: sale.reference, user_id: auth.id, created_at: stamp })));
  reverseJournal(sale.id, sale.reference, 'sale', 'sale_void', `${sale.reference}-VOID`, `Void of sale ${sale.reference}`);
  put('sales', { ...sale, status: 'voided', voided_by: auth.id, voided_at: stamp, void_reason: reason });
  audit(auth, 'void', 'sale', sale.id, { reference: sale.reference, total: sale.total, reason });
  return { reference: sale.reference, status: 'voided' };
}

/* Customer, notes and receipt wording of a posted sale. Amounts, items and payments never
 * change here. Staff may adjust the receipt of their own sale on the same day; changing
 * older sales or the linked customer needs "Edit existing records". */
const sale0Footer = (args) => (args.p_receipt_footer ? String(args.p_receipt_footer).slice(0, 300) : null);

/*
 * Correct a posted sale: quantities, prices, items, discount, payments, customer. The old
 * items go back to their batches, the old accounting entries are reversed (on the sale's
 * own date), and the corrected sale is recorded under the same receipt number and time.
 * Debt payments the customer made later stay as they are. Needs the administrator "void"
 * right, or for staff the restriction "Edit & correct posted sales" removed.
 */
function updateSale(auth, args) {
  const sale = byId('sales', args.p_sale_id);
  if (!sale) fail('Sale not found.');
  if (sale.status !== 'completed') fail(`Sale ${sale.reference} is ${sale.status} and cannot be changed.`);
  if (isAdmin(auth)) assertAdminCan(auth, 'admin_void'); else requirePermission(auth, 'can_edit_sales', 'edit posted sales');
  const reason = String(args.p_reason || '').trim();
  if (reason.length < 3) fail('Enter the reason for changing this sale.');
  const day = sale.business_date || businessDate(sale.created_at);
  if (dayClosed(day)) fail(`${day} is closed. Reopen it in Reports to change this sale.`);
  assertEntryDate(auth, day, 'sales');
  const oldItems = rows('sale_items').filter((i) => i.sale_id === sale.id);
  const pays = rows('sale_payments').filter((p) => p.sale_id === sale.id);
  const debtPaid = r2(pays.filter((p) => p.kind === 'debt_payment').reduce((t, p) => t + Number(p.amount || 0), 0));
  const customerId = args.p_customer_id === undefined ? sale.customer_id : args.p_customer_id || null;
  if (debtPaid > 0 && customerId !== sale.customer_id) fail('The customer has already paid towards this sale, so the customer cannot be changed.');
  const stamp = now();
  // 1. Put the old items back in stock.
  const back = new Map();
  for (const it of oldItems) back.set(it.batch_id, (back.get(it.batch_id) || 0) + Number(it.quantity_base || 0));
  for (const [batchId, q] of back) {
    const b = byId('batches', batchId);
    if (!b) fail('A batch on this sale no longer exists, so the sale cannot be changed. Void it instead.');
    put('batches', { ...b, quantity_base: r2(Number(b.quantity_base || 0) + q) });
  }
  put('stock_ledger', oldItems.map((it) => ({ id: uuid(), product_id: it.product_id, batch_id: it.batch_id, movement_type: 'sale_edit', quantity_base: Number(it.quantity_base), reason: `Sale ${sale.reference} corrected: items returned before re-entry (${reason})`, reference: sale.reference, user_id: auth.id, created_at: stamp })));
  // 2. Remove the old lines and payments taken with the sale, and reverse its accounting.
  remove([...oldItems.map((i) => keyOf('sale_items', i.id)), ...pays.filter((p) => p.kind !== 'debt_payment').map((p) => keyOf('sale_payments', p.id))]);
  const n = Number(sale.edit_count || 0) + 1;
  reverseJournal(sale.id, sale.reference, 'sale', 'sale_edit', `${sale.reference}-E${n}`, `Sale ${sale.reference} corrected (previous entries reversed)`, day);
  put('sales', { ...sale, balance: 0 }); // so the credit-limit check does not count the old balance
  // 3. Record the corrected sale.
  const prices = new Map(); const lineDiscounts = new Map();
  for (const it of oldItems) {
    const per = Number(it.quantity_base) > 0 ? (Number(it.quantity_sell) * Number(it.unit_price)) / Number(it.quantity_base) : 0;
    prices.set(it.product_id, [...(prices.get(it.product_id) || []), per]);
    lineDiscounts.set(it.product_id, (lineDiscounts.get(it.product_id) || 0) + Number(it.discount || 0));
  }
  const result = completeSale(auth, { ...args, p_customer_id: customerId }, { edit: { sale, debtPaid, batchIds: new Set(oldItems.map((i) => i.batch_id)), prices, lineDiscounts, reason, n } });
  const summary = (list) => list.map((i) => `${i.product_name} ${r2(i.quantity_sell)} ${i.unit} @ ${i.unit_price}`).join('; ');
  audit(auth, 'update', 'sale', sale.id, { reference: sale.reference, reason, total: { from: sale.total, to: result.total }, paid: { from: sale.paid, to: result.paid }, balance: { from: sale.balance, to: result.balance }, customer_id: { from: sale.customer_id, to: result.customer_id }, items: { from: summary(oldItems), to: summary(result.items) } });
  return result;
}

function updateSaleDetails(auth, args) {
  const sale = byId('sales', args.p_sale_id);
  if (!sale) fail('Sale not found.');
  const own = sale.served_by === auth.id && sale.business_date === today();
  if (!own) requirePermission(auth, 'can_edit_records', 'edit posted sales');
  const next = { ...sale };
  const changes = {};
  if (args.p_customer_id !== undefined) {
    const customerId = args.p_customer_id || null;
    if (customerId !== sale.customer_id) {
      requirePermission(auth, 'can_edit_records', 'change the customer on a posted sale');
      if (customerId && !byId('customers', customerId)) fail('Customer not found.');
      if (Number(sale.balance) > 0 && !customerId) fail('This sale has an unpaid balance, so it must stay linked to a customer.');
      if (Number(sale.balance) > 0 && rows('sale_payments').some((p) => p.sale_id === sale.id && p.kind === 'debt_payment')) fail('This credit sale already has debt payments from the customer, so the customer cannot be changed.');
      next.customer_id = customerId; changes.customer_id = { from: sale.customer_id, to: customerId };
    }
  }
  if (args.p_notes !== undefined) { next.notes = args.p_notes ? String(args.p_notes).slice(0, 500) : null; if (next.notes !== sale.notes) changes.notes = { from: sale.notes, to: next.notes }; }
  if (args.p_customer_details !== undefined) { next.customer_details = cleanCustomerDetails(args.p_customer_details); changes.customer_details = { from: sale.customer_details || null, to: next.customer_details }; }
  if (args.p_receipt_footer !== undefined) { next.receipt_footer = args.p_receipt_footer ? String(args.p_receipt_footer).slice(0, 300) : null; changes.receipt_footer = { to: next.receipt_footer }; }
  if (args.p_prescription_ref !== undefined) { next.prescription_ref = String(args.p_prescription_ref || '').trim().slice(0, 120) || sale.prescription_ref || null; }
  put('sales', next);
  if (args.p_item_details && typeof args.p_item_details === 'object') {
    const cleaned = cleanReceiptLines(args.p_item_details) || {};
    const items = rows('sale_items').filter((i) => i.sale_id === sale.id);
    const upd = items.filter((i) => Object.prototype.hasOwnProperty.call(args.p_item_details, i.id)).map((i) => ({ ...i, receipt_label: cleaned[i.id]?.label || null, directions: cleaned[i.id]?.directions || null }));
    if (upd.length) { put('sale_items', upd); changes.items = upd.length; }
  }
  audit(auth, 'update', 'sale', sale.id, { reference: sale.reference, changes });
  return true;
}

function completePurchase(auth, args) {
  assertCanPurchase(auth);
  assertDayOpen('purchases');
  const importDraftIds = [...new Set((Array.isArray(args.p_import_draft_ids) ? args.p_import_draft_ids : args.p_import_draft_id ? [args.p_import_draft_id] : []).map((id) => String(id || '')).filter(Boolean))];
  const importDrafts = importDraftIds.map((id) => byId('purchase_import_drafts', id));
  if (importDraftIds.length && importDrafts.some((draft) => !draft || draft.owner_id !== auth.id || draft.status === 'received')) {
    fail('A saved import draft is unavailable or has already been received.');
  }
  const rowReceipt = Array.isArray(args.p_import_row_indices);
  const rowIndices = rowReceipt ? args.p_import_row_indices : [];
  if (rowReceipt) {
    if (importDrafts.length !== 1 || rowIndices.length < 1 || rowIndices.some((index) => !Number.isInteger(index)) || new Set(rowIndices).size !== rowIndices.length) {
      fail('Select one saved import draft and valid, unique rows for the complete delivery.');
    }
    if (args.p_import_receive_all !== true) fail('Imported rows must be received together as one complete delivery.');
    const draft = importDrafts[0];
    const sourceRows = Array.isArray(draft.state?.rows) ? draft.state.rows : [];
    const receivedRows = draft.state?.received_rows && typeof draft.state.received_rows === 'object' ? draft.state.received_rows : {};
    if (Object.keys(receivedRows).length) {
      fail('This import already has received rows and cannot be split into another delivery.');
    }
    if (rowIndices.length !== sourceRows.length || sourceRows.some((_, index) => !rowIndices.includes(index))) {
      fail('Receive every row in the saved import together as one delivery.');
    }
    const linesForRows = Array.isArray(args.p_lines) ? args.p_lines : [];
    const indexedLines = linesForRows.filter((line) => Number.isInteger(line.import_row_index));
    if (indexedLines.length !== rowIndices.length || rowIndices.some((index) => !indexedLines.some((line) => line.import_row_index === index))) {
      fail('Each selected import row must map to exactly one purchase line.');
    }
  } else if (importDrafts.some((draft) => Object.keys(draft.state?.received_rows || {}).length > 0)) {
    fail('This import contains rows already received as a different delivery. It cannot be received again.');
  }
  if (importDraftIds.length && (args.p_import_supplier_confirmed !== true || String(args.p_import_supplier_id || '') !== String(args.p_supplier_id || ''))) {
    fail('Confirm the supplier selected for this purchase import before receiving stock.');
  }
  const lines = Array.isArray(args.p_lines) ? args.p_lines : [];
  if (!lines.length) fail('A purchase must contain at least one item.');
  const supplier = byId('suppliers', args.p_supplier_id);
  if (!supplier) fail('Supplier not found.');
  const method = String(args.p_payment_method || 'cash');
  if (!PAYMENT_METHODS.includes(method)) fail('Unknown payment method.');
  const day = today();
  for (const l of lines) { const p = byId('products', l.product_id); if (p?.status === 'discontinued') fail(`${p.name} is discontinued. Reactivate it in Products before receiving stock.`); }
  if (rowReceipt) {
    const draft = importDrafts[0];
    const state = draft.state || {};
    const rowsByIndex = state.rows || [];
    const matchedProducts = state.matched_product_ids || {};
    const matchedRows = new Set((state.matched_rows || []).map(Number));
    for (const line of lines.filter((item) => rowIndices.includes(Number(item.import_row_index)))) {
      const index = Number(line.import_row_index);
      const row = rowsByIndex[index];
      const product = byId('products', line.product_id);
      if (!row || !product || !matchedRows.has(index) || matchedProducts[index] !== product.id) fail(`Import row ${index + 2} no longer matches the selected product.`);
      const kind = row.unit_kind;
      const unitName = kind === 'purchase' ? product.purchase_unit : kind === 'sell' ? product.sell_unit : kind === 'base' ? product.base_unit : '';
      const unitFactor = kind === 'purchase' ? Number(product.purchase_to_base) || 1 : kind === 'sell' ? Number(product.sell_to_base) || 1 : kind === 'base' ? 1 : 0;
      if (!unitName || String(row.unit || '').trim() !== String(unitName).trim() || String(line.purchase_unit || '').trim() !== String(unitName).trim() || Math.abs(Number(line.purchase_to_base) - unitFactor) > 0.000001) fail(`Import row ${index + 2} has an outdated or unconfigured received unit.`);
      if (Number(line.quantity) !== Number(row.quantity) || Number(line.unit_cost) !== Number(row.unit_cost)
        || String(line.batch_no || '').trim() !== String(row.batch_no || '').trim()
        || String(line.manufacture_date || '') !== String(row.manufacture_date || '')
        || String(line.expiry_date || '') !== String(row.expiry_date || '')
        || Number(line.sell_price || 0) !== Number(row.sell_price ?? product.sell_price ?? 0)
        || Number(line.min_stock || 0) !== Number(row.min_stock ?? product.min_stock ?? 0)) {
        fail(`Import row ${index + 2} changed after it was saved. Save the corrected row before receiving it.`);
      }
    }
  }
  const planned = purchaseLinePlan(lines);
  const subtotal = r2(planned.reduce((s, x) => s + x.qty * x.unitCost, 0));
  const paid = r2(Math.max(0, Number(args.p_paid || 0)));
  if (paid > subtotal + 0.5) fail('Amount paid cannot be more than the purchase total.');
  const id = uuid(); const reference = ref('PU'); const stamp = now(); const balance = r2(Math.max(0, subtotal - paid));
  const purchase = { id, reference, supplier_id: supplier.id, invoice_no: args.p_invoice_no ? String(args.p_invoice_no).slice(0, 60) : null, subtotal, discount: 0, tax: 0, total: subtotal, paid, balance, payment_method: paid > 0 ? method : null, payment_status: balance <= 0.5 ? 'paid' : paid > 0 ? 'partial' : 'unpaid', status: 'received', received_by: auth.id, notes: args.p_notes ? String(args.p_notes).slice(0, 500) : null, business_date: day, created_at: stamp };
  const work = new Map(); // product|batch -> batch row being built
  for (const b of rows('batches')) work.set(`${b.product_id}|${b.batch_no}`, b);
  const items = []; const ledger = []; const productUpdates = new Map();
  for (const x of planned) {
    const k = `${x.p.id}|${x.batchNo}`;
    const costPerBase = x.unitCost / x.conversion;
    let b = work.get(k);
    if (b) {
      const oldQty = Math.max(0, Number(b.quantity_base || 0));
      const newQty = oldQty + x.qtyBase;
      const avg = newQty > 0 ? (oldQty * Number(b.purchase_cost || 0) + x.qtyBase * costPerBase) / newQty : costPerBase;
      b = { ...b, quantity_base: r2(newQty), status: 'active', manufacture_date: x.l.manufacture_date, expiry_date: x.l.expiry_date, purchase_cost: Math.round(avg * 10000) / 10000, supplier_id: supplier.id };
    } else {
      b = { id: uuid(), product_id: x.p.id, batch_no: x.batchNo, manufacture_date: x.l.manufacture_date, expiry_date: x.l.expiry_date, quantity_base: x.qtyBase, purchase_cost: Math.round(costPerBase * 10000) / 10000, supplier_id: supplier.id, status: 'active', received_at: stamp, created_at: stamp };
    }
    work.set(k, b);
    put('batches', b);
    items.push({ id: uuid(), purchase_id: id, product_id: x.p.id, batch_id: b.id, batch_no: x.batchNo, manufacture_date: x.l.manufacture_date, expiry_date: x.l.expiry_date, quantity_purchase: x.qty, quantity_base: x.qtyBase, unit: x.l.purchase_unit, purchase_to_base: x.conversion, unit_cost: x.unitCost, line_total: r2(x.qty * x.unitCost), sell_price: Number(x.l.sell_price) > 0 ? Number(x.l.sell_price) : null, created_at: stamp });
    ledger.push({ id: uuid(), product_id: x.p.id, batch_id: b.id, movement_type: 'receipt', quantity_base: x.qtyBase, reason: 'Purchase receipt', reference, user_id: auth.id, created_at: stamp });
    const upd = productUpdates.get(x.p.id) || { ...byId('products', x.p.id) };
    upd.purchase_price = Math.round(costPerBase * 10000) / 10000;
    if (Number(x.l.sell_price) > 0 && can(auth, 'can_change_prices')) upd.sell_price = Number(x.l.sell_price);
    if (Number(x.l.min_stock) > 0) upd.min_stock = Number(x.l.min_stock);
    if (Number(x.l.reorder_qty) > 0) upd.reorder_qty = Number(x.l.reorder_qty);
    if (!upd.supplier_id) upd.supplier_id = supplier.id;
    productUpdates.set(x.p.id, upd);
  }
  put('purchases', purchase);
  put('purchase_items', items);
  put('stock_ledger', ledger);
  if (productUpdates.size) put('products', [...productUpdates.values()]);
  const entries = [{ code: '1100', debit: subtotal }];
  if (paid > 0) entries.push({ code: accountFor(method), credit: paid });
  if (balance > 0) entries.push({ code: '2000', credit: balance });
  postJournal(reference, 'purchase', id, `Purchase from ${supplier.name}`, entries);
  if (paid > 0) put('supplier_payments', { id: uuid(), reference: `${reference}-PAY`, supplier_id: supplier.id, amount: paid, method, reference_no: purchase.invoice_no, allocations: [{ purchase_id: id, reference, amount: paid }], paid_by: auth.id, kind: 'on_purchase', created_at: stamp });
  audit(auth, 'create', 'purchase', id, { reference, total: subtotal, supplier: supplier.name });
  if (importDrafts.length) {
    if (rowReceipt) {
      const draft = importDrafts[0];
      const receivedRows = { ...(draft.state?.received_rows || {}) };
      for (const rowIndex of rowIndices) receivedRows[rowIndex] = id;
      const updated = { ...draft, state: { ...draft.state, received_rows: receivedRows }, status: 'received', received_at: stamp, updated_at: stamp };
      put('purchase_import_drafts', updated);
      audit(auth, 'purchase_import_draft_received', 'purchase_import_draft', draft.id, { title: draft.title, purchase_id: id, rows: rowIndices });
    } else {
      put('purchase_import_drafts', importDrafts.map((draft) => ({ ...draft, status: 'received', received_at: stamp, updated_at: stamp })));
      for (const draft of importDrafts) audit(auth, 'purchase_import_draft_received', 'purchase_import_draft', draft.id, { title: draft.title, purchase_id: id });
    }
  }
  return purchase;
}

/*
 * Edit a purchase after it was entered (wrong quantity, cost, batch, dates, supplier or
 * invoice). Stock moves by the difference, the accounting entries are reversed and posted
 * again on the purchase date, and the supplier balance follows. Stock already sold from a
 * batch cannot be "un-received": the edit is refused if a batch would go below zero.
 */
function purchaseLinePlan(lines, { allowPastExpiry = new Set() } = {}) {
  const day = today();
  return lines.map((l0) => {
    const p = byId('products', l0.product_id);
    if (!p) fail('A product on this purchase no longer exists.');
    const batchRequired = tracksBatch(p);
    const manufactureRequired = tracksManufactureDate(p);
    const expiryRequired = tracksExpiry(p);
    const enteredBatch = String(l0.batch_no || '').trim();
    const batchNo = batchRequired ? enteredBatch : enteredBatch || (manufactureRequired || expiryRequired ? `AUTO-${uuid()}` : DEFAULT_BATCH);
    const l = {
      ...l0,
      batch_no: batchNo,
      manufacture_date: manufactureRequired ? l0.manufacture_date || null : null,
      expiry_date: expiryRequired ? l0.expiry_date || null : null,
    };
    const qty = Number(l.quantity); const unitCost = Number(l.unit_cost);
    if (!(qty > 0) || !Number.isFinite(qty)) fail(`Enter a quantity greater than zero for ${p.name}.`);
    if (!(unitCost >= 0) || !Number.isFinite(unitCost)) fail(`Enter a valid cost for ${p.name}.`);
    if (Number(l.sell_price) < 0) fail(`The selling price of ${p.name} cannot be negative.`);
    if (batchRequired && !batchNo) fail(`Enter the batch number for ${p.name}.`);
    if (manufactureRequired && !l.manufacture_date) fail(`Enter the manufacturing date for ${p.name}.`);
    if (expiryRequired && !l.expiry_date) fail(`Enter the expiry date for ${p.name}.`);
    if (manufactureRequired && expiryRequired && l.manufacture_date && l.expiry_date && String(l.expiry_date) <= String(l.manufacture_date)) fail(`Batch ${batchNo} of ${p.name}: expiry date must be after the manufacturing date.`);
    if (l.manufacture_date && String(l.manufacture_date) > day) fail(`Batch ${batchNo} of ${p.name}: the manufacturing date cannot be in the future.`);
    if (expiryRequired && l.expiry_date && String(l.expiry_date) < day && !allowPastExpiry.has(`${p.id}|${batchNo}|${l.expiry_date}`)) fail(`Batch ${batchNo} of ${p.name} has already expired.`);
    const conversion = Number(l.purchase_to_base || 0);
    if (!(conversion > 0) || !l.purchase_unit) fail(`Select a valid purchase unit for ${p.name}.`);
    return { l, p, qty, unitCost, conversion, batchNo, qtyBase: r2(qty * conversion) };
  });
}
function purchaseAllocations(purchaseId) {
  let later = 0; let onPurchase = null;
  for (const sp of rows('supplier_payments')) {
    const share = (sp.allocations || []).filter((a) => a.purchase_id === purchaseId).reduce((t, a) => t + Number(a.amount || 0), 0);
    if (!share) continue;
    if (sp.kind === 'on_purchase') onPurchase = sp; else later += share;
  }
  return { later: r2(later), onPurchase };
}
function updatePurchase(auth, args) {
  assertCanPurchase(auth, 'edit purchases');
  const purchase = byId('purchases', args.p_purchase_id);
  if (!purchase) fail('Purchase not found.');
  if (purchase.status === 'cancelled') fail('This purchase was cancelled and cannot be edited.');
  const lines = Array.isArray(args.p_lines) ? args.p_lines : [];
  if (!lines.length) fail('A purchase must contain at least one item.');
  const supplier = byId('suppliers', args.p_supplier_id || purchase.supplier_id);
  if (!supplier) fail('Supplier not found.');
  const oldItems = rows('purchase_items').filter((i) => i.purchase_id === purchase.id);
  const { later, onPurchase } = purchaseAllocations(purchase.id);
  if (supplier.id !== purchase.supplier_id && later > 0) fail('Supplier payments have already been allocated to this purchase, so its supplier cannot be changed.');
  const oldOnPaid = r2(Math.max(0, Number(purchase.paid || 0) - later));
  const onPaid = args.p_paid === undefined || args.p_paid === null || args.p_paid === '' ? oldOnPaid : r2(Number(args.p_paid));
  if (!(onPaid >= 0) || !Number.isFinite(onPaid)) fail('Amount paid cannot be negative.');
  const method = String(args.p_payment_method || purchase.payment_method || onPurchase?.method || 'cash');
  if (!PAYMENT_METHODS.includes(method)) fail('Unknown payment method.');
  const allowPastExpiry = new Set(oldItems.map((i) => `${i.product_id}|${i.batch_no}|${i.expiry_date}`));
  const planned = purchaseLinePlan(lines, { allowPastExpiry });
  const subtotal = r2(planned.reduce((s, x) => s + x.qty * x.unitCost, 0));
  const paid = r2(onPaid + later);
  if (paid > subtotal + 0.5) fail(later > 0 ? `${later.toLocaleString('en-UG')} UGX has already been paid to the supplier against this purchase, so its total cannot be less than ${paid.toLocaleString('en-UG')} UGX.` : 'Amount paid cannot be more than the purchase total.');
  const stamp = now();
  const date = purchase.business_date || businessDate(purchase.created_at || stamp);
  assertEntryDate(auth, date, 'purchases');
  // Work on copies of every batch: take the old quantities out, put the new ones in.
  const work = new Map(rows('batches').map((b) => [b.id, { ...b }]));
  const byKey = new Map([...work.values()].map((b) => [`${b.product_id}|${b.batch_no}`, b]));
  const before = new Map();
  const touch = (b) => { if (!before.has(b.id)) before.set(b.id, Number(byId('batches', b.id)?.quantity_base || 0)); };
  for (const it of oldItems) {
    const b = it.batch_id ? work.get(it.batch_id) : byKey.get(`${it.product_id}|${it.batch_no}`);
    if (!b) continue;
    touch(b);
    b.quantity_base = r2(Number(b.quantity_base || 0) - Number(it.quantity_base || 0));
  }
  const items = []; const productUpdates = new Map();
  for (const x of planned) {
    const k = `${x.p.id}|${x.batchNo}`;
    const costPerBase = x.unitCost / x.conversion;
    let b = byKey.get(k);
    if (b) {
      touch(b);
      const oldQty = Math.max(0, Number(b.quantity_base || 0));
      const newQty = oldQty + x.qtyBase;
      const avg = newQty > 0 ? (oldQty * Number(b.purchase_cost || 0) + x.qtyBase * costPerBase) / newQty : costPerBase;
      Object.assign(b, { quantity_base: r2(Number(b.quantity_base || 0) + x.qtyBase), manufacture_date: x.l.manufacture_date, expiry_date: x.l.expiry_date, purchase_cost: Math.round(avg * 10000) / 10000, supplier_id: supplier.id });
      if (b.status === 'disposed' || (b.status === 'expired' && x.l.expiry_date >= today())) b.status = 'active';
    } else {
      b = { id: uuid(), product_id: x.p.id, batch_no: x.batchNo, manufacture_date: x.l.manufacture_date, expiry_date: x.l.expiry_date, quantity_base: x.qtyBase, purchase_cost: Math.round(costPerBase * 10000) / 10000, supplier_id: supplier.id, status: 'active', received_at: purchase.created_at || stamp, created_at: stamp };
      before.set(b.id, 0);
      work.set(b.id, b); byKey.set(k, b);
    }
    items.push({ id: uuid(), purchase_id: purchase.id, product_id: x.p.id, batch_id: b.id, batch_no: x.batchNo, manufacture_date: x.l.manufacture_date, expiry_date: x.l.expiry_date, quantity_purchase: x.qty, quantity_base: x.qtyBase, unit: x.l.purchase_unit, purchase_to_base: x.conversion, unit_cost: x.unitCost, line_total: r2(x.qty * x.unitCost), sell_price: Number(x.l.sell_price) > 0 ? Number(x.l.sell_price) : null, created_at: purchase.created_at || stamp });
    const upd = productUpdates.get(x.p.id) || { ...byId('products', x.p.id) };
    upd.purchase_price = Math.round(costPerBase * 10000) / 10000;
    if (Number(x.l.sell_price) > 0 && can(auth, 'can_change_prices')) upd.sell_price = Number(x.l.sell_price);
    productUpdates.set(x.p.id, upd);
  }
  const ledger = [];
  for (const [id, q0] of before) {
    const b = work.get(id);
    const name = byId('products', b.product_id)?.name || 'a product';
    if (Number(b.quantity_base) < -0.0001) fail(`Batch ${b.batch_no} of ${name}: ${r2(-b.quantity_base)} ${byId('products', b.product_id)?.base_unit || 'units'} have already been sold, so stock would go below zero.`);
    b.quantity_base = r2(Math.max(0, b.quantity_base));
    const delta = r2(b.quantity_base - q0);
    put('batches', b);
    if (Math.abs(delta) > 0.0001) ledger.push({ id: uuid(), product_id: b.product_id, batch_id: b.id, movement_type: 'purchase_edit', quantity_base: delta, reason: `Purchase ${purchase.reference} edited`, reference: purchase.reference, user_id: auth.id, created_at: stamp });
  }
  remove(oldItems.map((i) => keyOf('purchase_items', i.id)));
  put('purchase_items', items);
  if (ledger.length) put('stock_ledger', ledger);
  if (productUpdates.size) put('products', [...productUpdates.values()]);
  const balance = r2(Math.max(0, subtotal - paid));
  const next = { ...purchase, supplier_id: supplier.id, invoice_no: args.p_invoice_no !== undefined ? (args.p_invoice_no ? String(args.p_invoice_no).slice(0, 60) : null) : purchase.invoice_no, notes: args.p_notes !== undefined ? (args.p_notes ? String(args.p_notes).slice(0, 500) : null) : purchase.notes, subtotal, total: subtotal, paid, balance, payment_method: onPaid > 0 ? method : later > 0 ? purchase.payment_method : null, payment_status: balance <= 0.5 ? 'paid' : paid > 0 ? 'partial' : 'unpaid', edited_at: stamp, edited_by: auth.id, edit_count: Number(purchase.edit_count || 0) + 1 };
  put('purchases', next);
  if (onPaid > 0) put('supplier_payments', { ...(onPurchase || { id: uuid(), reference: `${purchase.reference}-PAY`, kind: 'on_purchase', paid_by: auth.id, created_at: stamp }), supplier_id: supplier.id, amount: onPaid, method, reference_no: next.invoice_no, allocations: [{ purchase_id: purchase.id, reference: purchase.reference, amount: onPaid }] });
  else if (onPurchase) remove([keyOf('supplier_payments', onPurchase.id)]);
  const n = next.edit_count;
  reverseJournal(purchase.id, purchase.reference, 'purchase', 'purchase_edit', `${purchase.reference}-E${n}`, `Purchase ${purchase.reference} edited (previous entries reversed)`, date);
  const entries = [{ code: '1100', debit: subtotal }];
  if (onPaid > 0) entries.push({ code: accountFor(method), credit: onPaid });
  if (subtotal - onPaid > 0) entries.push({ code: '2000', credit: r2(subtotal - onPaid) });
  postJournal(purchase.reference, 'purchase', purchase.id, `Purchase from ${supplier.name} (edited)`, entries, date);
  audit(auth, 'update', 'purchase', purchase.id, { reference: purchase.reference, total: { from: purchase.total, to: subtotal }, supplier: { from: byId('suppliers', purchase.supplier_id)?.name, to: supplier.name }, lines: { from: oldItems.length, to: items.length }, paid_on_purchase: { from: oldOnPaid, to: onPaid } });
  return next;
}

function updateExpense(auth, args) {
  const e = byId('expenses', args.p_expense_id);
  if (!e) fail('Expense not found.');
  if (e.status === 'voided') fail('This expense was voided and cannot be edited.');
  if (isAdmin(auth)) assertAdminCan(auth, 'admin_void');
  else {
    requirePermission(auth, 'can_record_expenses', 'edit expenses');
    requirePermission(auth, 'can_edit_records', 'edit existing records');
    if (e.recorded_by !== auth.id && !can(auth, 'can_view_expenses')) fail('You can only edit expenses you recorded.');
  }
  const amount = r2(args.p_amount ?? e.amount);
  if (!(amount > 0)) fail('Expense amount must be greater than zero.');
  const category = String(args.p_category ?? e.category ?? '').trim();
  if (!category) fail('Choose an expense category.');
  const method = String(args.p_payment_method || e.payment_method || 'cash');
  if (!PAYMENT_METHODS.includes(method)) fail('Unknown payment method.');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(args.p_expense_date || '')) ? String(args.p_expense_date) : e.expense_date;
  if (date > today()) fail('The expense date cannot be in the future.');
  assertEntryDate(auth, e.expense_date, 'expenses'); assertEntryDate(auth, date, 'expenses');
  const next = { ...e, category: category.slice(0, 80), description: args.p_description !== undefined ? (args.p_description ? String(args.p_description).slice(0, 300) : null) : e.description, amount, payment_method: method, reference: args.p_reference !== undefined ? (args.p_reference ? String(args.p_reference).slice(0, 80) : null) : e.reference, expense_date: date, edited_at: now(), edited_by: auth.id, edit_count: Number(e.edit_count || 0) + 1 };
  const legacyRef = e.reference || `EX-${e.id.slice(0, 8).toUpperCase()}`;
  reverseJournal(e.id, legacyRef, 'expense', 'expense_edit', `${legacyRef}-E${next.edit_count}`, `Expense edited (previous entries reversed): ${e.category}`, e.expense_date);
  postJournal(next.reference || `EX-${e.id.slice(0, 8).toUpperCase()}`, 'expense', e.id, `Expense: ${category}`, [{ code: '6000', debit: amount }, { code: accountFor(method), credit: amount }], date);
  put('expenses', next);
  const changes = {};
  for (const k of ['category', 'description', 'amount', 'payment_method', 'reference', 'expense_date']) if (e[k] !== next[k]) changes[k] = { from: e[k], to: next[k] };
  audit(auth, 'update', 'expense', e.id, changes);
  return next;
}

function recordExpense(auth, args) {
  assertDayOpen('expenses');
  requirePermission(auth, 'can_record_expenses', 'record expenses');
  const amount = r2(args.p_amount);
  if (!(amount > 0)) fail('Expense amount must be greater than zero.');
  const category = String(args.p_category || '').trim();
  if (!category) fail('Choose an expense category.');
  const method = String(args.p_payment_method || 'cash');
  if (!PAYMENT_METHODS.includes(method)) fail('Unknown payment method.');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(args.p_expense_date || '')) ? String(args.p_expense_date) : today();
  if (date > today()) fail('The expense date cannot be in the future.');
  assertEntryDate(auth, date, 'expenses');
  const id = uuid();
  const row = { id, category, description: args.p_description ? String(args.p_description).slice(0, 300) : null, amount, payment_method: method, reference: args.p_reference ? String(args.p_reference).slice(0, 80) : null, expense_date: date, status: 'posted', recorded_by: auth.id, created_at: now() };
  put('expenses', row);
  postJournal(row.reference || `EX-${id.slice(0, 8).toUpperCase()}`, 'expense', id, `Expense: ${category}`, [{ code: '6000', debit: amount }, { code: accountFor(method), credit: amount }], date);
  audit(auth, 'create', 'expense', id, { amount, category });
  return row;
}

/*
 * Net profit (Profit & Loss) for a period, from the books:
 *   Revenue (sales less discounts, without VAT)
 * - Cost of goods sold                      = Gross profit
 * - Stock losses (expired, damaged, counts)
 * - Operating expenses (rent, salaries, ...) = Net profit
 * Grouped by day and month, with expenses by category.
 */
function netProfit(auth, args) {
  if (!can(auth, 'can_view_profits') || (isAdmin(auth) ? !adminCan(auth, 'admin_net_profit') : !can(auth, 'can_view_expenses') || !can(auth, 'can_view_net_profit'))) fail('You are not allowed to see net profit. Ask an administrator.');
  const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const to = isDate(args.p_to) ? String(args.p_to) : today();
  const from = isDate(args.p_from) ? String(args.p_from) : `${to.slice(0, 8)}01`;
  if (from > to) fail('The start date is after the end date.');
  const acc = new Map(rows('accounts').map((a) => [a.id, a]));
  const blank = () => ({ revenue: 0, sales: 0, discounts: 0, cogs: 0, losses: 0, expenses: 0, other_income: 0 });
  const total = blank(); const byDay = new Map(); const byMonth = new Map(); const byAccount = new Map();
  for (const e of rows('journal_entries')) {
    const d = e.entry_date; if (!d || d < from || d > to) continue;
    const a = acc.get(e.account_id); if (!a || (a.type !== 'income' && a.type !== 'expense')) continue;
    const amt = a.type === 'income' ? Number(e.credit || 0) - Number(e.debit || 0) : Number(e.debit || 0) - Number(e.credit || 0);
    const key = a.type === 'income' ? (a.code === '4000' ? 'sales' : a.code === '4100' ? 'discounts' : 'other_income') : a.code === '5000' ? 'cogs' : a.code === '5100' ? 'losses' : 'expenses';
    for (const bucket of [total, byDay.get(d) || byDay.set(d, blank()).get(d), byMonth.get(d.slice(0, 7)) || byMonth.set(d.slice(0, 7), blank()).get(d.slice(0, 7))]) {
      bucket[key] += amt; if (a.type === 'income') bucket.revenue += amt;
    }
    const k = `${a.code}`; const r = byAccount.get(k) || { code: a.code, name: a.name, type: a.type, amount: 0 }; r.amount += amt; byAccount.set(k, r);
  }
  const finish = (b) => { const gross = b.revenue - b.cogs; const net = gross - b.losses - b.expenses; return { ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, r2(v)])), discounts: r2(-b.discounts), gross: r2(gross), net: r2(net), gross_margin: b.revenue ? Math.round((gross / b.revenue) * 1000) / 10 : null, net_margin: b.revenue ? Math.round((net / b.revenue) * 1000) / 10 : null }; };
  const cats = new Map();
  for (const x of rows('expenses')) { if (x.status === 'voided' || !x.expense_date || x.expense_date < from || x.expense_date > to) continue; const c = String(x.category || 'Other'); cats.set(c, r2((cats.get(c) || 0) + Number(x.amount || 0))); }
  return {
    from, to, mode: S.name, totals: finish(total),
    by_day: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, b]) => ({ date, ...finish(b) })),
    by_month: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, b]) => ({ month, ...finish(b) })),
    expense_categories: [...cats.entries()].sort((a, b) => b[1] - a[1]).map(([category, amount]) => ({ category, amount })),
    accounts: [...byAccount.values()].map((r) => ({ ...r, amount: r2(r.amount) })).sort((a, b) => a.code.localeCompare(b.code)),
  };
}
function voidExpense(auth, args) {
  assertAdminCan(auth, 'admin_void');
  const e = byId('expenses', args.p_expense_id);
  if (!e) fail('Expense not found.');
  if (e.status === 'voided') fail('This expense is already voided.');
  assertEntryDate(auth, e.expense_date, 'expenses');
  const reason = String(args.p_reason || '').trim();
  if (reason.length < 3) fail('Enter a reason for voiding this expense.');
  reverseJournal(e.id, e.reference || `EX-${e.id.slice(0, 8)}`, 'expense', 'expense_void', `${e.reference || 'EX-' + e.id.slice(0, 8).toUpperCase()}-VOID`, `Void of expense: ${e.category}`);
  put('expenses', { ...e, status: 'voided', voided_by: auth.id, voided_at: now(), void_reason: reason });
  audit(auth, 'void', 'expense', e.id, { amount: e.amount, category: e.category, reason });
  return true;
}

/* With opts.offline the money was taken on a till while the main computer was off. It is
 * recorded with its original time; if the customer had meanwhile paid elsewhere, the extra
 * is kept as an advance (Customer Deposits) instead of being refused. */
function receiveCustomerPayment(auth, args, opts = {}) {
  const offline = !!opts.offline;
  const warnings = [];
  let stamp = now();
  if (offline && opts.createdAt && !Number.isNaN(Date.parse(opts.createdAt))) { const t = new Date(opts.createdAt).toISOString(); if (t < stamp) stamp = t; }
  if (offline) { if (dayClosed(businessDate(stamp))) warnings.push(`Recorded after the business day ${businessDate(stamp)} was closed.`); } else assertDayOpen('payments');
  if (!can(auth, 'can_edit_customers')) { if (offline) warnings.push('Taken by staff not allowed to receive customer payments.'); else requirePermission(auth, 'can_edit_customers', 'receive customer payments'); }
  const customer = byId('customers', args.p_customer_id);
  if (!customer) fail('Customer not found.');
  const amount = r2(args.p_amount);
  if (!(amount > 0)) fail('Enter the amount received.');
  const method = String(args.p_method || 'cash');
  if (!PAYMENT_METHODS.includes(method)) fail('Unknown payment method.');
  const due = customerOutstanding(customer.id);
  let advance = 0;
  if (amount > due + 0.5) {
    if (!offline) fail(`${customer.name} owes ${due.toLocaleString('en-UG')} UGX. The payment cannot be more than the amount owed.`);
    advance = r2(amount - due);
    warnings.push(`${customer.name} paid ${advance.toLocaleString('en-UG')} UGX more than owed. Kept as an advance (account 2200).`);
  }
  const reference = offline && /^OFFP-[A-Z0-9]{4,16}$/.test(String(opts.offlineRef || '')) && !rows('customer_payments').some((x) => x.reference === opts.offlineRef) ? String(opts.offlineRef) : ref('RC');
  let left = amount; const allocations = []; let openingPortion = 0;
  const openingDue = Math.max(0, Number(customer.opening_balance || 0) - Number(customer.opening_balance_paid || 0));
  if (openingDue > 0 && left > 0) {
    openingPortion = r2(Math.min(openingDue, left)); left = r2(left - openingPortion);
    put('customers', { ...customer, opening_balance_paid: r2(Number(customer.opening_balance_paid || 0) + openingPortion) });
    allocations.push({ opening_balance: true, amount: openingPortion });
  }
  const open = rows('sales').filter((s) => s.customer_id === customer.id && s.status === 'completed' && Number(s.balance) > 0).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const s of open) {
    if (left <= 0) break;
    const x = r2(Math.min(Number(s.balance), left)); left = r2(left - x);
    const newBalance = r2(Number(s.balance) - x);
    put('sales', { ...s, paid: r2(Number(s.paid) + x), balance: newBalance, payment_status: newBalance <= 0.5 ? 'paid' : 'partial' });
    put('sale_payments', { id: uuid(), sale_id: s.id, method, amount: x, reference: reference, kind: 'debt_payment', created_at: stamp });
    allocations.push({ sale_id: s.id, reference: s.reference, amount: x });
  }
  const salesPortion = r2(amount - openingPortion - advance);
  const entries = [{ code: accountFor(method), debit: amount }];
  if (salesPortion > 0) entries.push({ code: '1200', credit: salesPortion });
  if (openingPortion > 0) entries.push({ code: '3000', credit: openingPortion, description: 'Customer opening balance collected' });
  if (advance > 0) { entries.push({ code: '2200', credit: advance, description: 'Customer advance (paid offline)' }); allocations.push({ advance: true, amount: advance }); }
  const id = uuid();
  postJournal(reference, 'customer_payment', id, `Payment from ${customer.name}`, entries, businessDate(stamp));
  const payment = { id, reference, customer_id: customer.id, amount, method, reference_no: args.p_reference ? String(args.p_reference).slice(0, 80) : null, notes: args.p_notes ? String(args.p_notes).slice(0, 300) : null, allocations, received_by: auth.id, created_at: stamp, ...(offline ? { offline_id: opts.offlineId, synced_at: now(), sync_warnings: warnings.length ? warnings : null } : {}) };
  put('customer_payments', payment);
  audit(auth, offline ? 'sync_offline_payment' : 'create', 'customer_payment', id, { reference, amount, customer: customer.name, ...(offline ? { warnings } : {}) });
  return { ...payment, remaining: r2(Math.max(0, due - amount)) };
}

function paySupplier(auth, args) {
  assertAdminCan(auth, 'admin_purchases');
  assertDayOpen('payments');
  const supplier = byId('suppliers', args.p_supplier_id);
  if (!supplier) fail('Supplier not found.');
  const amount = r2(args.p_amount);
  if (!(amount > 0)) fail('Enter the amount paid.');
  const method = String(args.p_method || 'cash');
  if (!PAYMENT_METHODS.includes(method)) fail('Unknown payment method.');
  const due = supplierOutstanding(supplier.id);
  if (amount > due + 0.5) fail(`You owe ${supplier.name} ${due.toLocaleString('en-UG')} UGX. The payment cannot be more than the amount owed.`);
  const reference = ref('SP'); const stamp = now();
  let left = amount; const allocations = []; let openingPortion = 0;
  const openingDue = Math.max(0, Number(supplier.opening_balance || 0) - Number(supplier.opening_balance_paid || 0));
  if (openingDue > 0) {
    openingPortion = r2(Math.min(openingDue, left)); left = r2(left - openingPortion);
    put('suppliers', { ...supplier, opening_balance_paid: r2(Number(supplier.opening_balance_paid || 0) + openingPortion) });
    allocations.push({ opening_balance: true, amount: openingPortion });
  }
  const open = rows('purchases').filter((p) => p.supplier_id === supplier.id && p.status !== 'cancelled' && Number(p.balance) > 0).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const p of open) {
    if (left <= 0) break;
    const x = r2(Math.min(Number(p.balance), left)); left = r2(left - x);
    const nb = r2(Number(p.balance) - x);
    put('purchases', { ...p, paid: r2(Number(p.paid) + x), balance: nb, payment_status: nb <= 0.5 ? 'paid' : 'partial' });
    allocations.push({ purchase_id: p.id, reference: p.reference, amount: x });
  }
  const id = uuid();
  const purchasesPortion = r2(amount - openingPortion);
  const entries = [{ code: accountFor(method), credit: amount }];
  if (purchasesPortion > 0) entries.push({ code: '2000', debit: purchasesPortion });
  if (openingPortion > 0) entries.push({ code: '3000', debit: openingPortion, description: 'Supplier opening balance paid' });
  postJournal(reference, 'supplier_payment', id, `Payment to ${supplier.name}`, entries);
  const payment = { id, reference, supplier_id: supplier.id, amount, method, reference_no: args.p_reference ? String(args.p_reference).slice(0, 80) : null, notes: args.p_notes ? String(args.p_notes).slice(0, 300) : null, allocations, paid_by: auth.id, kind: 'settlement', created_at: stamp };
  put('supplier_payments', payment);
  audit(auth, 'create', 'supplier_payment', id, { reference, amount, supplier: supplier.name });
  return { ...payment, remaining: r2(due - amount) };
}

function addBatch(auth, args) {
  requirePermission(auth, 'can_manage_products', 'add stock batches');
  const product = byId('products', args.p_product_id);
  if (!product) fail('Product not found.');
  const batchRequired = tracksBatch(product);
  const manufactureRequired = tracksManufactureDate(product);
  const expiryRequired = tracksExpiry(product);
  const enteredBatch = String(args.p_batch_no || '').trim();
  const batchNo = batchRequired ? enteredBatch : enteredBatch || (manufactureRequired || expiryRequired ? `AUTO-${uuid()}` : DEFAULT_BATCH);
  if (batchRequired && !batchNo) fail('Enter the batch number.');
  if (manufactureRequired && !args.p_manufacture_date) fail('Enter the manufacturing date.');
  if (expiryRequired && !args.p_expiry_date) fail('Enter the expiry date.');
  args = {
    ...args,
    p_manufacture_date: manufactureRequired ? args.p_manufacture_date || null : null,
    p_expiry_date: expiryRequired ? args.p_expiry_date || null : null,
  };
  if (args.p_manufacture_date && args.p_expiry_date && String(args.p_expiry_date) <= String(args.p_manufacture_date)) fail('Expiry date must be after the manufacturing date.');
  const qty = r2(args.p_quantity_base);
  if (!(qty > 0)) fail('Enter a quantity greater than zero.');
  const cost = can(auth, 'can_view_costs') ? Math.max(0, Number(args.p_purchase_cost || 0)) : Number(product.purchase_price || 0);
  const stamp = now();
  const existing = rows('batches').find((b) => b.product_id === product.id && b.batch_no === batchNo);
  let batch;
  if (existing) {
    const oldQty = Math.max(0, Number(existing.quantity_base || 0)); const newQty = oldQty + qty;
    batch = { ...existing, quantity_base: r2(newQty), purchase_cost: newQty ? (oldQty * Number(existing.purchase_cost || 0) + qty * cost) / newQty : cost, manufacture_date: args.p_manufacture_date, expiry_date: args.p_expiry_date, status: 'active' };
  } else {
    batch = { id: uuid(), product_id: product.id, batch_no: batchNo, manufacture_date: args.p_manufacture_date, expiry_date: args.p_expiry_date, quantity_base: qty, purchase_cost: cost, supplier_id: product.supplier_id || null, status: 'active', received_at: stamp, created_at: stamp };
  }
  put('batches', batch);
  put('stock_ledger', { id: uuid(), product_id: product.id, batch_id: batch.id, movement_type: 'opening', quantity_base: qty, reason: `Opening / manual stock for batch ${batchNo}`, reference: 'OPENING', user_id: auth.id, created_at: stamp });
  if (qty * cost > 0) postJournal(`OPEN-${batchNo}`, 'opening_stock', batch.id, `Opening stock: ${product.name} (${batchNo})`, [{ code: '1100', debit: qty * cost }, { code: '3000', credit: qty * cost }]);
  audit(auth, 'create', 'batch', batch.id, { product: product.name, batch_no: batchNo, quantity: qty });
  return batch;
}

function setBatchStatus(auth, args) {
  requirePermission(auth, 'can_manage_products', 'change batch status');
  const b = byId('batches', args.p_batch_id);
  if (!b) fail('Batch not found.');
  const status = String(args.p_status || '');
  if (!['active', 'quarantined', 'recalled', 'expired', 'disposed'].includes(status)) fail('Unknown batch status.');
  if (b.status === 'disposed') fail('This batch has been disposed of and cannot be changed.');
  if (status === b.status) return b;
  const reason = String(args.p_reason || '').trim() || `Marked ${status}`;
  const product = byId('products', b.product_id);
  const stamp = now();
  if (status === 'disposed') {
    const qty = Number(b.quantity_base || 0);
    const value = r2(qty * Number(b.purchase_cost || 0));
    put('batches', { ...b, status, quantity_base: 0, disposed_at: stamp, disposal_reason: reason });
    if (qty > 0) put('stock_ledger', { id: uuid(), product_id: b.product_id, batch_id: b.id, movement_type: 'disposal', quantity_base: -qty, reason, reference: `DISP-${b.batch_no}`, user_id: auth.id, created_at: stamp });
    if (value > 0) postJournal(`DISP-${b.batch_no}`, 'disposal', b.id, `Disposal: ${product?.name || ''} batch ${b.batch_no}`, [{ code: '5100', debit: value }, { code: '1100', credit: value }]);
  } else {
    if (status === 'active' && tracksExpiry(product) && b.expiry_date && b.expiry_date < today()) fail('This batch has expired and cannot be made available for sale again.');
    put('batches', { ...b, status });
    put('stock_ledger', { id: uuid(), product_id: b.product_id, batch_id: b.id, movement_type: status === 'active' ? 'release' : status, quantity_base: 0, reason, reference: `STATUS-${b.batch_no}`, user_id: auth.id, created_at: stamp });
  }
  audit(auth, 'update', 'batch', b.id, { batch_no: b.batch_no, product: product?.name, from: b.status, to: status, reason });
  return byId('batches', b.id);
}

function adjustStockQuantity(auth, args) {
  if (byId('settings', 1)?.stock_adjustments_enabled === false) fail('Stock adjustments are disabled in Settings → Business.');
  if (isAdmin(auth)) assertAdminCan(auth, 'admin_stocktake');
  else requirePermission(auth, 'can_manage_products', 'adjust stock at POS');
  const batch = byId('batches', String(args.p_batch_id || ''));
  if (!batch || batch.status !== 'active') fail('Choose an active stock batch to adjust.');
  const product = byId('products', batch.product_id);
  if (!product || product.status !== 'active') fail('The product for this batch is not active.');
  const stocktakeId = String(args.p_stocktake_id || '');
  let stocktake = null;
  let stocktakeItem = null;
  if (stocktakeId) {
    assertStocktakeModule(auth);
    if (isAdmin(auth)) assertAdminCan(auth, 'admin_adjust_stock_from_stocktake');
    else requirePermission(auth, 'can_adjust_stock_from_stocktake', 'correct stocktake quantities from POS');
    stocktake = byId('stocktakes', stocktakeId);
    if (!stocktake || !['in_progress', 'completed'].includes(stocktake.status)
      || (stocktake.status === 'completed' && stocktake.adjustments_posted === true)) {
      fail('Only an in-progress or count-only completed stocktake can be corrected from POS.');
    }
    stocktakeItem = byId('stocktake_items', String(args.p_stocktake_item_id || ''));
    if (!stocktakeItem || stocktakeItem.stocktake_id !== stocktake.id || stocktakeItem.product_id !== product.id) fail('The selected stocktake item does not match this product.');
    if (Number(stocktakeItem.revision || 0) !== Number(args.p_stocktake_item_revision)) fail('This stocktake count changed on another device. Reopen it and try again.');
    if (stocktakeItem.counted_qty === null || stocktakeItem.counted_qty === undefined || stocktakeItem.counted_qty === '') fail('Enter and save a physical count before correcting this stocktake item in POS.');
    if (Math.abs(r2(Number(stocktakeItem.counted_qty) - Number(stocktakeItem.system_qty || 0))) < 0.00005) fail('This stocktake item has no outstanding variance to correct.');
  }
  const rawQuantity = Number(args.p_quantity);
  if (!Number.isFinite(rawQuantity) || rawQuantity < 0 || rawQuantity > 1_000_000_000) fail('Enter a non-negative stock quantity.');
  const reason = String(args.p_reason || '').trim();
  if (reason.length < 3 || reason.length > 500) fail('Enter an adjustment reason between 3 and 500 characters.');
  const quantity = Math.round(rawQuantity * 10_000) / 10_000;
  const previous = Math.round(Number(batch.quantity_base || 0) * 10_000) / 10_000;
  const change = Math.round((quantity - previous) * 10_000) / 10_000;
  if (Math.abs(change) < 0.00005) fail('The new quantity matches the current stock; no adjustment was made.');

  const stamp = now();
  const reference = ref('ADJ');
  put('batches', { ...batch, quantity_base: quantity });
  put('stock_ledger', {
    id: uuid(), product_id: product.id, batch_id: batch.id, movement_type: 'pos_adjustment',
    quantity_base: change, reason, reference, ...(stocktake ? { stocktake_id: stocktake.id, stocktake_item_id: stocktakeItem.id } : {}),
    user_id: auth.id, created_at: stamp,
  });
  let stocktakeBaseline = null;
  if (stocktake && stocktakeItem) {
    const newSystemQty = r2(rows('batches').filter((row) => row.product_id === product.id && row.status === 'active').reduce((total, row) => total + Number(row.quantity_base || 0), 0));
    stocktakeBaseline = { previous: Number(stocktakeItem.system_qty || 0), current: newSystemQty, counted: Number(stocktakeItem.counted_qty) };
    put('stocktake_items', { ...stocktakeItem, system_qty: newSystemQty, revision: Number(stocktakeItem.revision || 0) + 1 });
  }
  const value = r2(Math.abs(change) * Math.max(0, Number(batch.purchase_cost || 0)));
  if (value >= 0.01) {
    postJournal(reference, 'pos_adjustment', batch.id, `POS stock adjustment: ${product.name}`, change < 0
      ? [{ code: '5100', debit: value }, { code: '1100', credit: value }]
      : [{ code: '1100', debit: value }, { code: '5100', credit: value }]);
  }
  audit(auth, 'adjust_stock', 'batch', batch.id, {
    reference, product: product.name, batch_no: batch.batch_no, from: previous, to: quantity, change, reason,
    ...(stocktake ? { stocktake_reference: stocktake.reference, stocktake_item_id: stocktakeItem.id, stocktake_baseline: stocktakeBaseline } : {}),
  });
  return { reference, batch_id: batch.id, product_id: product.id, previous_quantity: previous, quantity, change, value, ...(stocktake ? { stocktake_id: stocktake.id, stocktake_baseline: stocktakeBaseline } : {}) };
}

function completeStocktake(auth, args) {
  assertStocktakeModule(auth);
  requirePermission(auth, 'can_manage_products', 'complete stocktakes');
  const st = byId('stocktakes', args.p_stocktake_id);
  if (!st) fail('Stocktake not found.');
  if (['completed', 'cancelled'].includes(st.status)) fail(`This stocktake is already ${st.status}.`);
  const items = rows('stocktake_items').filter((i) => i.stocktake_id === st.id);
  const stamp = now();
  const summary = { counted: 0, shortage_qty: 0, shortage_value: 0, surplus_qty: 0, surplus_value: 0, unapplied: [] };
  for (const it of items) {
    if (it.counted_qty === null || it.counted_qty === undefined || it.counted_qty === '') continue;
    summary.counted++;
    const variance = r2(Number(it.counted_qty) - Number(it.system_qty || 0));
    put('stocktake_items', { ...it, variance });
    if (variance < 0) summary.shortage_qty = r2(summary.shortage_qty - variance);
    if (variance > 0) summary.surplus_qty = r2(summary.surplus_qty + variance);
  }
  put('stocktakes', { ...st, status: 'completed', completed_at: stamp, completed_by: auth.id, adjustments_posted: false, adjustment_summary: summary });
  audit(auth, 'complete', 'stocktake', st.id, { reference: st.reference, apply: false, ...summary, unapplied: summary.unapplied.length });
  return summary;
}

function saveStocktakeDraft(auth, args) {
  assertStocktakeModule(auth);
  const stocktakeId = String(args.p_stocktake_id || '');
  const st = byId('stocktakes', stocktakeId);
  if (!st) fail('Stocktake not found.');
  if (st.status !== 'in_progress' && st.status !== 'draft') fail('This stocktake is closed and can no longer be changed.');
  const changes = args.p_items;
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > 1000) fail('Select one or more stocktake lines to save.');
  const seen = new Set();
  const saved = [];
  const stamp = now();
  for (const change of changes) {
    const itemId = String(change?.id || '');
    if (!itemId || seen.has(itemId)) fail('The stocktake save contains a missing or repeated line.');
    seen.add(itemId);
    const item = byId('stocktake_items', itemId);
    if (!item || item.stocktake_id !== st.id) fail('A stocktake line no longer belongs to this stocktake.');
    const expectedRevision = Number(change.expected_revision);
    const currentRevision = Number(item.revision || 0);
    if (!Number.isInteger(expectedRevision) || expectedRevision !== currentRevision) {
      fail(`The count for ${item.product_name || 'this product'} changed on another device. Reload the stocktake before saving again.`);
    }
    const rawCount = change.counted_qty;
    const countedQty = rawCount === null || rawCount === undefined || rawCount === '' ? null : Number(rawCount);
    if (countedQty !== null && (!Number.isFinite(countedQty) || countedQty < 0)) fail('Counted quantity must be a non-negative number.');
    const note = change.notes === null || change.notes === undefined || change.notes === '' ? null : String(change.notes);
    if (note && note.length > 500) fail('A stocktake line note cannot exceed 500 characters.');
    const changed = (item.counted_qty ?? null) !== countedQty || (item.notes ?? null) !== note;
    if (isAdmin(auth) && !adminCan(auth, 'admin_edit_stocktake') && item.counted_qty !== null && item.counted_qty !== undefined && changed) {
      fail('Your account is not permitted to edit saved stocktake results. Ask the main administrator.');
    }
    if (changed) put('stocktake_items', { ...item, counted_qty: countedQty, notes: note, revision: currentRevision + 1, updated_at: stamp });
    saved.push({ id: item.id, counted_qty: changed ? countedQty : item.counted_qty ?? null, notes: changed ? note : item.notes ?? null, revision: currentRevision + (changed ? 1 : 0) });
  }
  audit(auth, 'autosave', 'stocktake', st.id, { reference: st.reference, lines: saved.filter((item) => changes.find((change) => change.id === item.id)?.expected_revision !== item.revision).map((item) => item.id) });
  return { saved_at: stamp, items: saved };
}

function editClosedStocktake(auth, args) {
  assertStocktakeModule(auth);
  fail('Completed stocktake quantities cannot adjust inventory. Use Correct in POS on the variance row.');
}

function closeBusinessDay(auth, dateArg) {
  assertAdminCan(auth, 'admin_day_close');
  const date = String(dateArg || today());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('A valid business date is required.');
  if (rows('day_closures').some((c) => c.business_date === date && ['closed', 'sent'].includes(c.status))) fail(`Business day ${date} is already closed.`);
  const sales = rows('sales').filter((s) => s.status === 'completed' && (s.business_date || businessDate(s.created_at)) === date);
  const pays = rows('sale_payments').filter((p) => businessDate(p.created_at) === date);
  const byMethod = {};
  for (const p of pays) byMethod[p.method] = r2((byMethod[p.method] || 0) + Number(p.amount));
  const summary = { sales_count: sales.length, sales_total: r2(sales.reduce((t, s) => t + Number(s.total), 0)), collected_by_method: byMethod, expenses_total: r2(rows('expenses').filter((e) => e.expense_date === date && e.status !== 'voided').reduce((t, e) => t + Number(e.amount), 0)) };
  put('day_closures', [{ id: uuid(), business_date: date, status: 'closed', closed_by: auth.id, closed_at: now(), summary }]);
  audit(auth, 'close', 'business_day', date, summary);
  return { business_date: date, status: 'closed', summary, message: `Business day ${date} closed. Sales: ${summary.sales_count}, total ${summary.sales_total.toLocaleString('en-UG')} UGX.` };
}
function reopenBusinessDay(auth, dateArg) {
  assertAdminCan(auth, 'admin_day_close');
  const date = String(dateArg || today());
  const closed = rows('day_closures').filter((c) => c.business_date === date && ['closed', 'sent'].includes(c.status));
  if (!closed.length) fail(`Business day ${date} is not currently closed.`);
  put('day_closures', closed.map((c) => ({ ...c, status: 'reopened', reopened_by: auth.id, reopened_at: now() })));
  audit(auth, 'reopen', 'business_day', date, { previousClosures: closed.length });
  return { business_date: date, status: 'reopened', message: `Business day ${date} reopened. Transactions may now be recorded.` };
}

/* ------------------------------------------------------------------ test data & fresh start */

/* Records created by Settings > Test data are all marked DEMO. This finds them and every
 * transaction, payment, stock movement and accounting line that belongs to them. */
const isDemo = (v) => /^DEMO\b/i.test(String(v || '').trim());
function demoData() {
  const ids = (t, f) => new Set(rows(t).filter(f).map((r) => r.id));
  const products = ids('products', (p) => isDemo(p.name) || isDemo(p.product_code));
  const customers = ids('customers', (c) => isDemo(c.name));
  const suppliers = ids('suppliers', (c) => isDemo(c.name));
  const itemsBySale = new Map();
  for (const i of rows('sale_items')) { if (!itemsBySale.has(i.sale_id)) itemsBySale.set(i.sale_id, []); itemsBySale.get(i.sale_id).push(i); }
  const sales = ids('sales', (x) => isDemo(x.notes) || customers.has(x.customer_id) || ((itemsBySale.get(x.id) || []).length > 0 && itemsBySale.get(x.id).every((i) => products.has(i.product_id))));
  const purchaseItems = new Map();
  for (const i of rows('purchase_items')) { if (!purchaseItems.has(i.purchase_id)) purchaseItems.set(i.purchase_id, []); purchaseItems.get(i.purchase_id).push(i); }
  const purchases = ids('purchases', (x) => isDemo(x.notes) || isDemo(x.invoice_no) || suppliers.has(x.supplier_id) || ((purchaseItems.get(x.id) || []).length > 0 && purchaseItems.get(x.id).every((i) => products.has(i.product_id))));
  // A real sale or delivery that includes a demo product keeps that product.
  const keep = new Set([...rows('sale_items').filter((i) => !sales.has(i.sale_id)), ...rows('purchase_items').filter((i) => !purchases.has(i.purchase_id))].map((i) => i.product_id).filter((id) => products.has(id)));
  for (const id of keep) products.delete(id);
  const batches = ids('batches', (b) => products.has(b.product_id));
  const expenses = ids('expenses', (e) => isDemo(e.reference) || isDemo(e.description));
  const customerPayments = ids('customer_payments', (x) => customers.has(x.customer_id) || isDemo(x.reference));
  const supplierPayments = ids('supplier_payments', (x) => suppliers.has(x.supplier_id) || [...(x.allocations || [])].some((a) => purchases.has(a.purchase_id)));
  const sources = new Set([...sales, ...purchases, ...expenses, ...customerPayments, ...supplierPayments, ...batches]);
  const keys = [];
  const add = (t, f) => { for (const r of rows(t)) if (f(r)) keys.push(keyOf(t, r.id)); };
  add('products', (r) => products.has(r.id)); add('customers', (r) => customers.has(r.id)); add('suppliers', (r) => suppliers.has(r.id));
  add('sales', (r) => sales.has(r.id)); add('sale_items', (r) => sales.has(r.sale_id)); add('sale_payments', (r) => sales.has(r.sale_id));
  add('purchases', (r) => purchases.has(r.id)); add('purchase_items', (r) => purchases.has(r.purchase_id));
  add('batches', (r) => batches.has(r.id)); add('stock_ledger', (r) => products.has(r.product_id) || batches.has(r.batch_id));
  add('expenses', (r) => expenses.has(r.id)); add('customer_payments', (r) => customerPayments.has(r.id)); add('supplier_payments', (r) => supplierPayments.has(r.id));
  add('journal_entries', (r) => sources.has(r.source_id)); add('stocktake_items', (r) => products.has(r.product_id));
  const counts = { products: products.size, customers: customers.size, suppliers: suppliers.size, sales: sales.size, purchases: purchases.size, expenses: expenses.size, payments: customerPayments.size + supplierPayments.size, records: keys.length, kept_products: keep.size };
  return { keys, counts };
}
function removeDemoData(auth) {
  assertOwnerArea(auth, 'test_data');
  const { keys, counts } = demoData();
  if (!keys.length) return { ...counts, message: 'No test (DEMO) data was found.' };
  const copy = safetyCopy('pre-remove-test-data');
  remove(keys);
  audit(auth, 'remove_test_data', 'system', null, { ...counts, safety_copy: path.basename(copy) });
  return { ...counts, safetyCopy: path.basename(copy), message: `Removed ${counts.records} test records.` };
}
/* Start fresh: keeps staff accounts, settings, categories and the chart of accounts. */
const ERASE_TABLES = ['products', 'batches', 'stock_ledger', 'suppliers', 'customers', 'sales', 'sale_items', 'sale_payments', 'purchases', 'purchase_items', 'purchase_import_drafts', 'expenses', 'journal_entries', 'financing_parties', 'financing_movements', 'stocktakes', 'stocktake_items', 'day_closures', 'customer_payments', 'supplier_payments', 'audit_log', 'proformas'];
function eraseAllBusinessData(auth, args) {
  assertOwner(auth, 'erase all records');
  if (String(args.p_confirm || '') !== 'ERASE') fail('Type ERASE to confirm.');
  const me = byId('local_users', auth.id);
  if (!me || hashPassword(String(args.p_password || ''), me.password_salt) !== me.password_hash) fail('Your password is incorrect.');
  const copy = safetyCopy('pre-erase');
  const keys = allRecords().filter((r) => ERASE_TABLES.includes(r.table)).map((r) => r.key);
  const financingAccountIds = rows('financing_parties').map((party) => party.account_id).filter(Boolean);
  remove(keys);
  remove(financingAccountIds.map((id) => keyOf('accounts', id)));
  put('accounts', rows('accounts').map((a) => ({ ...a, opening_balance: 0 })));
  audit(auth, 'erase_all_records', 'system', null, { records: keys.length, safety_copy: path.basename(copy) });
  return { records: keys.length, safetyCopy: path.basename(copy) };
}

/* A staff member's job title (Cashier, Pharmacist, Store keeper…), free text, for display. */
const jobTitle = (v) => { const t = String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 40); return t || null; };
function activeAdmins() { return rows('profiles').filter((p) => p.role === 'admin' && p.active); }
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
/* Everything a till needs to keep selling if the main computer goes off: active products,
 * sellable batches, categories, customers with balances and the receipt settings. */
function offlineSnapshot(auth) {
  requirePermission(auth, 'can_sell', 'make sales at the POS');
  const day = today();
  const products = rows('products').filter((p) => p.status === 'active');
  const ids = new Set(products.map((p) => p.id));
  const batches = rows('batches').filter((b) => ids.has(b.product_id) && b.status === 'active' && Number(b.quantity_base) > 0 && (!tracksExpiry(byId('products', b.product_id)) || !(b.expiry_date && b.expiry_date < day)));
  const customers = tableVisible(auth, 'customers') ? rows('customers') : [];
  const cfg = settings();
  return {
    generated_at: now(), business_date: day, revision: S.revision, mode: S.name,
    products: products.map((p) => sanitize(auth, 'products', p)),
    batches: batches.map((b) => sanitize(auth, 'batches', b)),
    categories: rows('categories'),
    customers: customers.map((c) => ({ ...sanitize(auth, 'customers', c), outstanding: customerOutstanding(c.id) })),
    settings: { app_name: DEFAULT_APP_NAME, ...Object.fromEntries(['pharmacy_name', 'address', 'phone', 'email', 'tin', 'currency', 'tax_rate', 'tax_inclusive', 'receipt_footer', 'receipt_notice', 'require_prescription_ref', 'prevent_below_cost_price', 'logo_data_url', 'receipt_width', 'receipt_font_size', 'receipt_margin_mm'].filter((k) => k in cfg).map((k) => [k, cfg[k]])) },
    profile: sanitize(auth, 'profiles', auth.profile),
  };
}

function rpc(auth, name, args) {
  switch (name) {
    case 'admin_create_staff': {
      assertAdminCan(auth, 'admin_manage_staff');
      if (args.p_role === 'admin') assertOwner(auth, 'create administrator accounts');
      const email = String(args.p_email || '').trim().toLowerCase(); const password = String(args.p_password || '');
      const suppliedUsername = String(args.p_username || '').trim().toLowerCase();
      const defaultUsername = String(email.split('@')[0] || '').replace(/[^a-z0-9._-]/g, '-').toLowerCase();
      const username = suppliedUsername || (/^[a-z0-9][a-z0-9._-]{2,29}$/.test(defaultUsername) ? defaultUsername : `user-${defaultUsername || crypto.randomBytes(3).toString('hex')}`);
      if (!validEmail(email)) fail('Enter a valid email address.');
      if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) fail('Username must be 3-30 characters and use letters, numbers, dots, underscores or hyphens.');
      if (password.length < 6) fail('Password must be at least 6 characters.');
      if (rows('local_users').some((u) => String(u.email || '').trim().toLowerCase() === email)) fail('A user with that email already exists.');
      if (rows('local_users').some((u) => String(u.username || '').toLowerCase() === username)) fail('That username is already in use.');
      const id = uuid(); const salt = crypto.randomBytes(16).toString('hex');
      put('local_users', [{ id, email, username, password_hash: hashPassword(password, salt), password_salt: salt, created_at: now() }]);
      const startPerms = args.p_role !== 'admin' && args.p_dispenser_permissions && typeof args.p_dispenser_permissions === 'object' ? Object.fromEntries(Object.entries(args.p_dispenser_permissions).map(([k, v]) => [k, v === true])) : {};
      put('profiles', [{ id, email, username, full_name: String(args.p_full_name || 'Pharmacy User').trim() || 'Pharmacy User', role: args.p_role === 'admin' ? 'admin' : 'dispenser', job_title: jobTitle(args.p_job_title), active: true, is_owner: false, dispenser_permissions: startPerms, wholesale_permissions: { ...startPerms }, admin_permissions: {}, archive_permissions: {}, created_at: now() }]);
      audit(auth, 'create_staff', 'staff', id, { person: String(args.p_full_name || '').trim() || undefined, email, username, role: args.p_role, job_title: jobTitle(args.p_job_title) });
      return true;
    }
    case 'admin_update_staff': {
      assertAdminCan(auth, 'admin_manage_staff');
      const p = byId('profiles', args.p_user_id);
      if (!p) fail('Staff account not found.');
      const user = byId('local_users', p.id);
      if (!user) fail('Staff login not found.');
      const email = String(args.p_email === undefined ? (user.email || p.email || '') : args.p_email).trim().toLowerCase();
      const username = String(args.p_username === undefined ? (user.username || p.username || '') : args.p_username).trim().toLowerCase();
      if (!validEmail(email)) fail('Enter a valid email address.');
      if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) fail('Username must be 3-30 characters and use letters, numbers, dots, underscores or hyphens.');
      if (rows('local_users').some((entry) => entry.id !== p.id && String(entry.email || '').trim().toLowerCase() === email)) fail('A user with that email already exists.');
      if (rows('local_users').some((entry) => entry.id !== p.id && String(entry.username || '').toLowerCase() === username)) fail('That username is already in use.');
      if (p.id === auth.id && (email !== user.email || username !== user.username)) fail('Change your own sign-in details through your account settings.');
      const role = args.p_role === 'admin' || args.p_role === 'dispenser' ? args.p_role : p.role;
      const active = args.p_active === undefined ? p.active : !!args.p_active;
      if (p.is_owner && p.id !== auth.id) fail('Only the main administrator can change the main administrator account.');
      if (p.id === auth.id && (role !== 'admin' || !active)) fail('You cannot remove your own administrator access or deactivate yourself. Ask another administrator.');
      if (p.is_owner && (role !== 'admin' || !active)) fail('Make someone else main administrator first.');
      if ((p.role === 'admin' || role === 'admin') && p.id !== auth.id) assertOwner(auth, 'add, change or remove administrators');
      if (p.role === 'admin' && p.active && (role !== 'admin' || !active) && activeAdmins().length <= 1) fail('At least one active administrator is required.');
      const clean = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === true]));
      const perms = args.p_dispenser_permissions && typeof args.p_dispenser_permissions === 'object' ? clean(args.p_dispenser_permissions) : p.dispenser_permissions;
      if (!isOwner(auth) && ['can_submit_efris', 'can_process_glovo_orders'].some((k) => (perms?.[k] === true) !== (p.dispenser_permissions?.[k] === true))) {
        fail('Only the main administrator can change EFRIS or Glovo access.');
      }
      let adminPerms = p.admin_permissions || {};
      if (args.p_admin_permissions && typeof args.p_admin_permissions === 'object') {
        const next = Object.fromEntries(Object.entries(clean(args.p_admin_permissions)).filter(([k]) => Object.prototype.hasOwnProperty.call(ADMIN_PERMISSIONS, k)));
        const changed = Object.keys(ADMIN_PERMISSIONS).some((k) => (next[k] === true) !== (adminPerms[k] === true));
        if (changed) {
          assertOwner(auth, 'change administrator restrictions');
          if (p.is_owner) fail('The main administrator is never restricted.');
          adminPerms = next;
        }
      }
      let archivePerms = p.archive_permissions || {};
      if (args.p_archive_permissions && typeof args.p_archive_permissions === 'object') {
        const next = Object.fromEntries(Object.keys(RECORD_ARCHIVE_TABLES).map((key) => [key, args.p_archive_permissions[key] === true]));
        const changed = Object.keys(RECORD_ARCHIVE_TABLES).some((key) => (next[key] === true) !== (archivePerms[key] === true));
        if (changed) {
          assertOwner(auth, 'change record archive permissions');
          if (p.is_owner) fail('The main administrator always has archive access and cannot be restricted.');
          archivePerms = next;
        }
      }
      // Wholesale restrictions (separate list). Side keys always follow the Retail list (Works in).
      const sideKeys = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !GLOBAL_STAFF_KEYS.has(k)));
      const wsPerms = args.p_wholesale_permissions && typeof args.p_wholesale_permissions === 'object' ? sideKeys(clean(args.p_wholesale_permissions)) : (p.wholesale_permissions ?? null);
      let adminPermsWs = p.admin_permissions_ws ?? null;
      if (args.p_admin_permissions_ws && typeof args.p_admin_permissions_ws === 'object') {
        const nextWs = Object.fromEntries(Object.entries(clean(args.p_admin_permissions_ws)).filter(([k]) => Object.prototype.hasOwnProperty.call(ADMIN_PERMISSIONS, k) && !GLOBAL_ADMIN_KEYS.has(k)));
        const base = adminPermsWs || adminPerms;
        if (Object.keys(ADMIN_PERMISSIONS).filter((k) => !GLOBAL_ADMIN_KEYS.has(k)).some((k) => (nextWs[k] === true) !== (base[k] === true))) {
          assertOwner(auth, 'change administrator restrictions');
          if (p.is_owner) fail('The main administrator is never restricted.');
        }
        adminPermsWs = nextWs;
      }
      const title = args.p_job_title === undefined ? (p.job_title ?? null) : jobTitle(args.p_job_title);
      assertHasSide(role === 'admin' ? { profile: { role: 'admin', admin_permissions: adminPerms } } : { profile: { role, dispenser_permissions: perms || {} } });
      put('local_users', { ...user, email, username });
      put('profiles', { ...p, email, username, role, active, job_title: title, dispenser_permissions: perms || {}, wholesale_permissions: wsPerms, admin_permissions: adminPerms, admin_permissions_ws: adminPermsWs, archive_permissions: archivePerms });
      if (!active) dropSessionsFor(p.id);
      audit(auth, 'update', 'staff', p.id, { person: p.full_name, role, active, email: email !== user.email ? { from: user.email, to: email } : undefined, username: username !== user.username ? { from: user.username, to: username } : undefined, restrictions: Object.keys(perms || {}).filter((k) => perms[k]), wholesale_restrictions: Object.keys(wsPerms || {}).filter((k) => wsPerms[k]), admin_restrictions: Object.keys(adminPerms).filter((k) => adminPerms[k]), admin_restrictions_wholesale: Object.keys(adminPermsWs || {}).filter((k) => adminPermsWs[k]), archive_permissions: Object.keys(archivePerms).filter((k) => archivePerms[k] === true) });
      return true;
    }
    case 'archive_record':
      return archiveBusinessRecord(auth, String(args.p_table || ''), String(args.p_record_id || ''), String(args.p_module || ''));
    case 'restore_archived_record':
      return restoreBusinessRecord(auth, String(args.p_table || ''), String(args.p_record_id || ''), String(args.p_module || ''));
    case 'list_archived_records':
      return listBusinessArchives(auth);
    case 'admin_update_admin_account': {
      assertAdmin(auth);
      const uid = String(args.p_user_id || '');
      const target = byId('profiles', uid);
      if (!target || uid === auth.id) fail('Choose another account; use account settings to edit your own credentials.');
      if (target.is_owner && !isOwner(auth)) fail('Only the main administrator can manage the main administrator account.');
      const user = byId('local_users', uid);
      if (!user) fail('Administrator login not found.');
      const fullName = String(args.p_full_name || '').trim();
      if (!fullName) fail('Name is required.');
      const email = String(args.p_email || '').trim().toLowerCase();
      if (!validEmail(email)) fail('Enter a valid email address.');
      const username = String(args.p_username === undefined ? (user.username || target.username || '') : args.p_username).trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) fail('Username must be 3-30 characters and use letters, numbers, dots, underscores or hyphens.');
      if (rows('local_users').some((entry) => entry.id !== uid && String(entry.email || '').trim().toLowerCase() === email)) {
        fail('A user with that email already exists.');
      }
      if (rows('local_users').some((entry) => entry.id !== uid && String(entry.username || '').toLowerCase() === username)) {
        fail('That username is already in use.');
      }
      const password = String(args.p_new_password || '');
      const confirmedPassword = String(args.p_confirm_password || '');
      if (password && password.length < 6) fail('Password must be at least 6 characters.');
      if (confirmedPassword && password !== confirmedPassword) fail('The two new passwords do not match.');
      const emailChanged = email !== String(user.email || '').trim().toLowerCase();
      const usernameChanged = username !== String(user.username || '').trim().toLowerCase();
      const nameChanged = fullName !== String(target.full_name || '');
      if (!emailChanged && !usernameChanged && !nameChanged && !password) fail('No account changes were provided.');
      const updatedUser = { ...user, email, username };
      if (password) {
        const salt = crypto.randomBytes(16).toString('hex');
        updatedUser.password_hash = hashPassword(password, salt);
        updatedUser.password_salt = salt;
      }
      put('local_users', [updatedUser]);
      put('profiles', [{ ...target, full_name: fullName, email, username }]);
      if (password) dropSessionsFor(uid);
      audit(auth, 'update', 'staff', uid, {
        person: target.full_name,
        full_name_changed: nameChanged,
        email_changed: emailChanged,
        username_changed: usernameChanged,
        password_changed: !!password,
      });
      return true;
    }
    case 'update_my_account': {
      if (!isAdmin(auth)) fail('Only administrators can edit this account.');
      const profile = byId('profiles', auth.id);
      const user = byId('local_users', auth.id);
      if (!profile || !user) fail('Account not found.');
      const fullName = String(args.p_full_name || '').trim();
      if (!fullName) fail('Name is required.');
      const email = String(args.p_email || '').trim().toLowerCase();
      if (!validEmail(email)) fail('Enter a valid email address.');
      if (rows('local_users').some((entry) => entry.id !== auth.id && String(entry.email || '').trim().toLowerCase() === email)) {
        fail('A user with that email already exists.');
      }
      const username = String(args.p_username === undefined ? (user.username || profile.username || '') : args.p_username).trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) fail('Username must be 3-30 characters and use letters, numbers, dots, underscores or hyphens.');
      if (rows('local_users').some((entry) => entry.id !== auth.id && String(entry.username || '').toLowerCase() === username)) {
        fail('That username is already in use.');
      }
      const password = String(args.p_new_password || '');
      const confirmedPassword = String(args.p_confirm_password || '');
      if (password && password.length < 6) fail('The new password must be at least 6 characters.');
      if (confirmedPassword && password !== confirmedPassword) fail('The two new passwords do not match.');
      const emailChanged = email !== String(user.email || '').trim().toLowerCase();
      const usernameChanged = username !== String(user.username || '').trim().toLowerCase();
      const nameChanged = fullName !== String(profile.full_name || '');
      if (!emailChanged && !usernameChanged && !nameChanged && !password) fail('No account changes were provided.');
      if (password) {
        const currentPassword = String(args.p_current_password || '');
        if (!currentPassword || !passwordMatches(user, currentPassword)) fail('Your current password is incorrect.');
      }
      const updatedUser = { ...user, email, username };
      if (password) {
        const salt = crypto.randomBytes(16).toString('hex');
        updatedUser.password_hash = hashPassword(password, salt);
        updatedUser.password_salt = salt;
      }
      put('local_users', [updatedUser]);
      put('profiles', [{ ...profile, full_name: fullName, email, username }]);
      audit(auth, 'update', 'staff', auth.id, {
        person: profile.full_name,
        full_name_changed: nameChanged,
        email_changed: emailChanged,
        username_changed: usernameChanged,
        password_changed: !!password,
      });
      return true;
    }
    case 'transfer_main_admin': {
      assertOwner(auth, 'hand over the main administrator role');
      const p = byId('profiles', args.p_user_id);
      if (!p || p.id === auth.id) fail('Choose another administrator.');
      if (p.role !== 'admin' || !p.active) fail('The new main administrator must be an active administrator.');
      const me = byId('local_users', auth.id);
      if (!me || hashPassword(String(args.p_password || ''), me.password_salt) !== me.password_hash) fail('Your password is incorrect.');
      put('profiles', [{ ...auth.profile, is_owner: false, admin_permissions: {} }, { ...p, is_owner: true, admin_permissions: {} }]);
      audit(auth, 'transfer_main_admin', 'staff', p.id, { from: auth.profile.email, to: p.email });
      return true;
    }
    case 'admin_delete_user': {
      assertAdminCan(auth, 'admin_manage_staff');
      const uid = String(args.p_user_id || '');
      if (uid === auth.id) fail('You cannot delete your own account.');
      const p = byId('profiles', uid);
      if (!p) fail('Staff account not found.');
      if (p?.is_owner) fail('The main administrator account cannot be deleted.');
      if (p?.role === 'admin') assertOwner(auth, 'delete administrator accounts');
      if (p?.role === 'admin' && p.active && activeAdmins().length <= 1) fail('At least one active administrator is required.');
      if (!p.active) return true;
      put('profiles', { ...p, active: false });
      dropSessionsFor(uid);
      audit(auth, 'deactivate_user', 'staff', uid, { email: p.email, note: 'Account deactivated; profile and history retained.' });
      return true;
    }
    case 'admin_reset_password': {
      assertAdminCan(auth, 'admin_manage_staff');
      const uid = String(args.p_user_id || '');
      if (uid === auth.id) fail('Use "Change my password" in the account menu for your own account.');
      const target = byId('profiles', uid);
      if (target?.is_owner) fail('Only the main administrator can change the main administrator password.');
      if (target?.role === 'admin') assertOwner(auth, 'reset administrator passwords');
      const password = String(args.p_password || '');
      if (password.length < 6) fail('Password must be at least 6 characters.');
      const user = byId('local_users', uid);
      if (!user) fail('Staff account not found.');
      const salt = crypto.randomBytes(16).toString('hex');
      put('local_users', [{ ...user, password_hash: hashPassword(password, salt), password_salt: salt }]);
      dropSessionsFor(uid);
      audit(auth, 'update', 'staff', uid, { password_reset: true });
      return true;
    }
    case 'change_my_password': {
      const user = byId('local_users', auth.id);
      if (!user) fail('Account not found.');
      if (hashPassword(String(args.p_current || ''), user.password_salt) !== user.password_hash) fail('Your current password is incorrect.');
      const next = String(args.p_new || '');
      if (next.length < 6) fail('The new password must be at least 6 characters.');
      const salt = crypto.randomBytes(16).toString('hex');
      put('local_users', [{ ...user, password_hash: hashPassword(next, salt), password_salt: salt }]);
      audit(auth, 'update', 'staff', auth.id, { password_changed: true });
      return true;
    }
    case 'update_main_admin_account': {
      assertOwner(auth, 'update the main administrator account');
      const currentPassword = String(args.p_current_password || '');
      const user = byId('local_users', auth.id);
      if (!user) fail('Account not found.');
      if (hashPassword(currentPassword, user.password_salt) !== user.password_hash) fail('Your current password is incorrect.');
      const fullName = String(args.p_full_name || '').trim();
      if (!fullName) fail('Main administrator name is required.');
      const username = String(args.p_username || '').trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) fail('Username must be 3-30 characters and use letters, numbers, dots, underscores or hyphens.');
      if (rows('local_users').some((entry) => entry.id !== auth.id && String(entry.username || '').toLowerCase() === username)) fail('That username is already in use.');
      const profile = byId('profiles', auth.id);
      if (!profile?.is_owner) fail('Only the main administrator can update this account.');
      const email = String(args.p_email === undefined ? (user.email || profile.email || '') : args.p_email).trim().toLowerCase();
      if (!validEmail(email)) fail('Enter a valid email address.');
      if (rows('local_users').some((entry) => entry.id !== auth.id && String(entry.email || '').trim().toLowerCase() === email)) fail('A user with that email already exists.');
      const nextPassword = String(args.p_new_password || '');
      if (nextPassword && nextPassword.length < 6) fail('The new password must be at least 6 characters.');
      const updatedUser = { ...user, email, username };
      if (nextPassword) {
        const salt = crypto.randomBytes(16).toString('hex');
        updatedUser.password_hash = hashPassword(nextPassword, salt);
        updatedUser.password_salt = salt;
      }
      put('local_users', [updatedUser]);
      put('profiles', [{ ...profile, email, username, full_name: fullName }]);
      audit(auth, 'update', 'staff', auth.id, { main_admin_account_changed: true, email_changed: user.email !== email, username_changed: user.username !== username, password_changed: !!nextPassword });
      return true;
    }
    case 'update_my_profile': {
      const name2 = String(args.p_full_name || '').trim();
      if (!name2) fail('Name is required.');
      const p = byId('profiles', auth.id);
      if (!p) fail('Profile not found.');
      put('profiles', [{ ...p, full_name: name2 }]);
      audit(auth, 'update', 'staff', auth.id, { full_name_changed: true });
      return true;
    }
    case 'admin_delete_row': {
      fail('Permanent record deletion is disabled. Use the module-specific archive and restore controls.');
    }
    case 'record_expense': return recordExpense(auth, args);
    case 'record_financing_movement': return recordFinancingMovement(auth, args);
    case 'record_manual_journal': return recordManualJournal(auth, args);
    case 'void_expense': return voidExpense(auth, args);
    case 'complete_sale': return completeSale(auth, args);
    case 'create_proforma': return saveProforma(auth, args);
    case 'update_proforma': return saveProforma(auth, args);
    case 'list_proformas': return listProformas(auth);
    case 'confirm_proforma': return confirmProforma(auth, args);
    case 'cancel_proforma': return cancelProforma(auth, args);
    case 'void_sale': return voidSale(auth, args);
    case 'update_sale_details': return updateSaleDetails(auth, args);
    case 'update_sale': return updateSale(auth, args);
    case 'complete_purchase': return completePurchase(auth, args);
    case 'update_purchase': return updatePurchase(auth, args);
    case 'update_expense': return updateExpense(auth, args);
    case 'sync_offline_sale': return syncOfflineSale(auth, args);
    case 'register_till': {
      const id = String(args.p_till_id || '');
      if (!/^till-[A-Za-z0-9-]{8,80}$/.test(id)) fail('This device has no valid till identifier.');
      const existing = byId('till_devices', id);
      put('till_devices', { id, created_at: existing?.created_at || now(), last_seen: now() });
      return { count: rows('till_devices').filter((t) => Date.now() - Date.parse(t.last_seen) <= 120000).length };
    }
    case 'till_count':
      return rows('till_devices').filter((t) => Date.now() - Date.parse(t.last_seen) <= 120000).length;
    case 'sync_offline_customer_payment': {
      const offlineId = String(args.p_offline_id || '').trim();
      if (!/^[A-Za-z0-9_-]{8,80}$/.test(offlineId)) fail('This offline payment has no valid identifier.');
      const dup = rows('customer_payments').find((x) => x.offline_id === offlineId);
      if (dup) return { ...dup, duplicate: true };
      return receiveCustomerPayment(auth, args, { offline: true, offlineId, createdAt: args.p_created_at, offlineRef: args.p_offline_ref });
    }
    case 'offline_snapshot': return offlineSnapshot(auth);
    case 'copy_from_retail': {
      assertOwnerArea(auth, 'wholesale_page');
      const w = args.p_what || {};
      return copyRetailSetup({ settings: !!w.settings, accounts: !!w.accounts, categories: !!w.categories || !!w.products, suppliers: !!w.suppliers || !!w.products, products: !!w.products }, auth);
    }
    case 'wholesale_info': return { mode: S.name, edition: edition(), enabled: wholesaleEnabled(), allowed: canUseWholesale(auth), retail: canUseRetail(auth) };
    case 'receive_customer_payment': return receiveCustomerPayment(auth, args);
    case 'pay_supplier': return paySupplier(auth, args);
    case 'add_batch': return addBatch(auth, args);
    case 'set_batch_status': return setBatchStatus(auth, args);
    case 'adjust_stock_quantity': return adjustStockQuantity(auth, args);
    case 'complete_stocktake': return completeStocktake(auth, args);
    case 'save_stocktake_draft': return saveStocktakeDraft(auth, args);
    case 'edit_closed_stocktake': return editClosedStocktake(auth, args);
    case 'close_business_day': return closeBusinessDay(auth, args.p_date);
    case 'reopen_business_day': return reopenBusinessDay(auth, args.p_date);
    case 'customer_balances': {
      if (!tableVisible(auth, 'customers')) return {};
      return Object.fromEntries(rows('customers').map((c) => [c.id, customerOutstanding(c.id)]));
    }
    case 'supplier_balances': {
      if (!tableVisible(auth, 'suppliers')) return {};
      return Object.fromEntries(rows('suppliers').map((s) => [s.id, supplierOutstanding(s.id)]));
    }
    case 'demo_data_summary': assertOwnerArea(auth, 'test_data'); return demoData().counts;
    case 'update_pack_units': return updatePackUnits(auth, args);
    case 'set_owner_grants': fail('Main Admin pages cannot be delegated.');
    case 'set_owner_visibility': {
      assertOwner(auth, 'change main administrator visibility');
      const hidden = args.p_hidden === true;
      const settings = byId('settings', 1) || { id: 1 };
      if ((settings.hide_owner_account === true) !== hidden) {
        put('settings', { ...settings, hide_owner_account: hidden });
        audit(auth, 'owner_account_visibility', 'settings', 1, { hidden });
      }
      return hidden;
    }
    case 'set_efris_visibility': {
      assertOwner(auth, 'change EFRIS visibility');
      const p = byId('profiles', args.p_user_id);
      if (!p) fail('Account not found.');
      if (p.is_owner) fail('The main administrator always has EFRIS access.');
      const visible = args.p_visible === true;
      if (p.role === 'admin') put('profiles', { ...p, efris_visible: visible });
      else put('profiles', { ...p, dispenser_permissions: { ...(p.dispenser_permissions || {}), can_submit_efris: !visible } });
      audit(auth, 'efris_visibility', 'staff', p.id, { person: p.full_name, role: p.role, visible });
      return visible;
    }
    case 'set_glovo_visibility': {
      assertOwner(auth, 'change Glovo visibility');
      const p = byId('profiles', args.p_user_id);
      if (!p) fail('Account not found.');
      if (p.is_owner) fail('The main administrator always has Glovo access.');
      const visible = args.p_visible === true;
      if (p.role === 'admin') put('profiles', { ...p, glovo_visible: visible });
      else put('profiles', { ...p, dispenser_permissions: { ...(p.dispenser_permissions || {}), can_process_glovo_orders: !visible } });
      audit(auth, 'glovo_visibility', 'staff', p.id, { person: p.full_name, role: p.role, visible });
      return visible;
    }
    case 'remove_demo_data': return removeDemoData(auth);
    case 'erase_all_business_data': return eraseAllBusinessData(auth, args);
    case 'net_profit': return netProfit(auth, args);
    case 'add_expense_category': {
      // Anyone who may record expenses can add a new category (kept for everyone, per Retail / Wholesale).
      if (!can(auth, 'can_record_expenses')) fail('You are not allowed to record expenses.');
      if (!can(auth, 'can_add_expense_categories')) fail('You are not allowed to add expense categories. Ask an administrator.');
      const name = String(args.p_name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (name.length < 2) fail('Type the new category name.');
      const cfg = byId('settings', 1) || { id: 1 };
      const list = Array.isArray(cfg.expense_categories) ? cfg.expense_categories : [];
      if (list.some((c) => String(c).toLowerCase() === name.toLowerCase())) return { name, list };
      const next = [...list, name].slice(-200);
      put('settings', { ...cfg, expense_categories: next });
      audit(auth, 'add_expense_category', 'settings', 1, { name });
      return { name, list: next };
    }
    case 'business_day_status': return { business_date: today(), closed: rows('day_closures').some((c) => c.business_date === today() && ['closed', 'sent'].includes(c.status)) };
    default: fail(`Unsupported pharmacy operation: ${name}`);
  }
}

/* ------------------------------------------------------------------ HTTP */

function writeJson(req, res, status, obj) {
  let body = Buffer.from(JSON.stringify(obj));
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (body.length > 16384 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) { body = zlib.gzipSync(body, { level: 5 }); headers['Content-Encoding'] = 'gzip'; }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers);
  res.end(body);
}
/* In hosted tenant mode a handler's response is held until its queued record changes
 * have been committed to PostgreSQL, so clients never see an uncommitted success. */
function json(req, res, status, obj) {
  if (tenantContext?.capture) {
    tenantContext.response = { status, obj };
    return;
  }
  writeJson(req, res, status, obj);
}
const tailscale = createTailscale();
const keepAwake = createKeepAwake();
const cleanIP = (ip) => String(ip || '').replace(/^::ffff:/, '');
/* The address of the device that sent the request, as this server sees it. */
function clientInfo(req) {
  const address = cleanIP(req.socket.remoteAddress);
  const kind = address === '127.0.0.1' || address === '::1' ? 'this-computer' : isTailscaleIP(address) ? 'tailscale' : /^(10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address) ? 'lan' : 'other';
  return { address, kind };
}
/* A request typed on the host computer itself (not forwarded through a proxy such as `tailscale serve`). */
function isLocalRequest(req) {
  if (clientInfo(req).kind !== 'this-computer') return false;
  const h = req.headers;
  if (h['x-forwarded-for'] || h.forwarded || h['tailscale-user-login'] || h['x-real-ip']) return false;
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(String(h.host || ''));
}
function efrisOriginIsLocal(req) {
  const origin = String(req.headers.origin || '');
  if (!origin || !isLocalRequest(req)) return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:' && parsed.host === String(req.headers.host || '') && /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(parsed.hostname);
  } catch { return false; }
}
function efrisInvoiceForSale(sale) {
  const cfg = settings();
  const required = (value, label) => {
    const text = String(value ?? '').trim();
    if (!text) throw new Error(`Configure ${label} before sending this sale to EFRIS.`);
    return text;
  };
  const saleDate = new Date(sale.created_at);
  if (!Number.isFinite(saleDate.getTime())) throw new Error('The saved sale date is invalid and cannot be sent to EFRIS.');
  const issuedDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(saleDate);
  const items = rows('sale_items').filter((item) => item.sale_id === sale.id);
  if (!items.length) throw new Error('This sale has no saved items.');
  if (Number(sale.discount || 0) > 0 || items.some((item) => Number(item.discount || 0) > 0)) throw new Error('EFRIS discount-line mapping is not configured. Do not send discounted sales until URA has confirmed the discount representation.');
  const buyer = sale.customer_id ? byId('customers', sale.customer_id) : null;
  const buyerExtra = sale.customer_details && typeof sale.customer_details === 'object' ? sale.customer_details : {};
  const buyerTin = String(buyer?.tin || '').trim();
  const buyerType = required(buyerTin ? buyer?.efris_buyer_type : cfg.efris_buyer_type, buyerTin ? 'the URA buyer type code on this customer' : 'the URA walk-in buyer type code in Settings > EFRIS');
  const citizenship = required(buyerTin ? buyer?.efris_buyer_citizenship : cfg.efris_buyer_citizenship, buyerTin ? 'the URA buyer-citizenship code on this customer' : 'the URA walk-in buyer-citizenship code in Settings > EFRIS');
  const sector = required(buyerTin ? buyer?.efris_buyer_sector : cfg.efris_buyer_sector, buyerTin ? 'the URA buyer-sector code on this customer' : 'the URA walk-in buyer-sector code in Settings > EFRIS');
  const buyerName = String(buyer?.name || buyerExtra.name || cfg.efris_walkin_buyer_name || '').trim();
  if (!buyerName) throw new Error('Add the buyer name to the customer/sale or set the URA-approved walk-in buyer name in Settings > EFRIS.');
  if (cfg.currency !== 'UGX') throw new Error('EFRIS invoice currency must be UGX for this connector.');
  const invoiceNo = required(sale.reference, 'the sale invoice reference');
  if (invoiceNo.length > 20) throw new Error('The saved sale reference exceeds the URA invoice-number limit of 20 characters.');
  const taxInclusive = cfg.tax_inclusive === true;
  const taxGroups = new Map();
  const goodsDetails = items.map((item, index) => {
    const product = byId('products', item.product_id);
    if (!product) throw new Error(`Product for ${item.product_name || 'a sale line'} no longer exists.`);
    const itemCode = required(product.efris_item_code, `EFRIS item code for ${product.name}`);
    const goodsCategoryId = required(product.efris_goods_category_id, `EFRIS goods category ID for ${product.name}`);
    const goodsCategoryName = required(product.efris_goods_category_name, `EFRIS goods category name for ${product.name}`);
    const taxCategoryCode = required(product.efris_tax_category_code, `EFRIS tax category code for ${product.name}`);
    const unitOfMeasure = required(product.efris_unit_of_measure, `EFRIS unit of measure for ${product.name}`);
    const deemedFlag = required(product.efris_deemed_flag, `URA deemed flag for ${product.name}`);
    const exciseFlag = required(product.efris_excise_flag, `URA excise flag for ${product.name}`);
    const vatApplicableFlag = required(product.efris_vat_applicable_flag, `URA VAT-applicable flag for ${product.name}`);
    if (exciseFlag === '1') throw new Error(`URA excise calculation is not supported for ${product.name}; this item cannot be submitted.`);
    const rate = Number(product.efris_tax_rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 1) throw new Error(`Enter the exact EFRIS tax rate as a decimal for ${product.name}.`);
    const qty = Number(item.quantity_sell);
    const unitPrice = Number(item.unit_price);
    const lineGrossOrNet = Number(item.line_total);
    if (!(qty > 0) || !(unitPrice >= 0) || !(lineGrossOrNet >= 0)) throw new Error(`Sale line for ${product.name} has an invalid quantity or amount.`);
    const lineTax = r2(taxInclusive ? (rate > 0 ? lineGrossOrNet - lineGrossOrNet / (1 + rate) : 0) : lineGrossOrNet * rate);
    const lineNet = taxInclusive ? r2(lineGrossOrNet - lineTax) : lineGrossOrNet;
    const lineGross = taxInclusive ? lineGrossOrNet : r2(lineNet + lineTax);
    const taxRateName = String(product.efris_tax_rate_name || '').trim();
    const group = taxGroups.get(taxCategoryCode) || { taxCategoryCode, netAmount: 0, taxRate: rate, taxRateName, taxAmount: 0, grossAmount: 0 };
    if (Math.abs(group.taxRate - rate) > 0.000001 || group.taxRateName !== taxRateName) throw new Error(`EFRIS tax code ${taxCategoryCode} has inconsistent rate details across sale items.`);
    group.netAmount += lineNet; group.taxAmount += lineTax; group.grossAmount += lineGross;
    taxGroups.set(taxCategoryCode, group);
    return {
      item: String(product.name).slice(0, 50), itemCode, qty: qty.toFixed(2),
      unitOfMeasure, unitPrice: (lineNet / qty).toFixed(2), total: lineNet.toFixed(2),
      taxRate: rate.toString(), tax: lineTax.toFixed(2), discountTotal: '0',
      discountTaxRate: '0', orderNumber: index + 1, discountFlag: '2',
      deemedFlag, exciseFlag, vatApplicableFlag,
      goodsCategoryId, goodsCategoryName,
    };
  });
  const sum = (field) => [...taxGroups.values()].reduce((total, group) => total + group[field], 0);
  const net = sum('netAmount');
  const tax = sum('taxAmount');
  const gross = sum('grossAmount');
  if (Math.abs(tax - Number(sale.tax || 0)) > 0.02 || Math.abs(gross - Number(sale.total || 0)) > 0.02) {
    throw new Error('Product tax mappings do not match the saved sale total. Correct the EFRIS tax codes/rates or Pharmacy tax settings before sending.');
  }
  const paymentCodes = {
    cash: cfg.efris_payment_cash_code,
    mobile_money: cfg.efris_payment_mobile_money_code,
    bank: cfg.efris_payment_bank_code,
    card: cfg.efris_payment_card_code,
  };
  const payments = rows('sale_payments').filter((payment) => payment.sale_id === sale.id && payment.kind !== 'debt_payment')
    .map((payment, index) => {
      const code = paymentCodes[payment.method] ? String(paymentCodes[payment.method]).trim() : '';
      if (!code) throw new Error(`EFRIS payment mapping is not defined for ${payment.method}.`);
      return { paymentMode: code, paymentAmount: Number(payment.amount).toFixed(2), orderNumber: String(index + 1) };
    });
  if (Number(sale.balance || 0) > 0) payments.push({ paymentMode: required(cfg.efris_payment_credit_code, 'the URA credit-payment code in Settings > EFRIS'), paymentAmount: Number(sale.balance).toFixed(2), orderNumber: String(payments.length + 1) });
  if (!payments.length) throw new Error('This sale has no recorded payment method to send to EFRIS.');
  return {
    sellerDetails: {
      tin: required(cfg.tin, 'the pharmacy TIN in Settings > Business'),
      ninBrn: String(cfg.efris_brn || ''),
      legalName: required(cfg.efris_legal_name, 'the URA-registered seller legal name in Settings > EFRIS'),
      businessName: required(cfg.efris_business_name, 'the URA-registered seller business name in Settings > EFRIS'),
      address: String(cfg.address || ''),
      mobilePhone: String(cfg.phone || ''),
      emailAddress: required(cfg.email, 'the seller email address in Settings > Business'),
      placeOfBusiness: String(cfg.address || ''),
      referenceNo: sale.reference,
      branchId: required(cfg.efris_branch_id, 'the URA branch ID in Settings > EFRIS'),
      isCheckReferenceNo: '0',
    },
    basicInformation: {
      invoiceNo,
      deviceNo: required(cfg.efris_device_no, 'the URA device number in Settings > EFRIS'),
      issuedDate,
      operator: String(cfg.efris_user_name || 'admin').slice(0, 150),
      currency: 'UGX',
      invoiceType: '1',
      invoiceKind: required(cfg.efris_invoice_kind, 'the URA-confirmed invoice kind in Settings > EFRIS'),
      dataSource: '103',
      invoiceIndustryCode: required(cfg.efris_invoice_industry_code, 'the URA invoice industry code in Settings > EFRIS'),
      isBatch: '0',
    },
    buyerDetails: {
      buyerTin: buyerTin || '',
      buyerNinBrn: String(buyer?.nin_brn || ''),
      buyerLegalName: buyerName,
      buyerBusinessName: String(buyer?.business_name || buyerName),
      buyerAddress: String(buyer?.address || buyerExtra.address || ''),
      buyerEmail: String(buyer?.email || buyerExtra.email || ''),
      buyerMobilePhone: String(buyer?.phone || buyerExtra.phone || ''),
      buyerType,
      buyerCitizenship: citizenship,
      buyerSector: sector,
    },
    goodsDetails,
    taxDetails: [...taxGroups.values()].map((group) => ({
      taxCategoryCode: group.taxCategoryCode,
      netAmount: group.netAmount.toFixed(2),
      taxRate: String(group.taxRate),
      taxAmount: group.taxAmount.toFixed(2),
      grossAmount: group.grossAmount.toFixed(2),
      ...(group.taxRateName ? { taxRateName: group.taxRateName } : {}),
    })),
    summary: {
      netAmount: net.toFixed(2), taxAmount: tax.toFixed(2), grossAmount: gross.toFixed(2),
      itemCount: goodsDetails.length, modeCode: '1', remarks: '', qrCode: '',
    },
    payWay: payments,
  };
}
function inDataStore(dataStore, action) {
  const previous = S;
  S = dataStore;
  try { return action(); }
  finally { S = previous; }
}
function setEfrisState(saleId, patch, dataStore = S) {
  return inDataStore(dataStore, () => {
    const sale = byId('sales', saleId);
    if (!sale) return null;
    const updated = { ...sale, ...patch, efris_updated_at: now() };
    tx(() => put('sales', updated));
    return updated;
  });
}
async function submitSaleToEfris(saleId, dataStore = S, automatic = false) {
  let invoice;
  let invoiceSettings;
  let claimed = false;
  try {
    inDataStore(dataStore, () => {
      const sale = byId('sales', saleId);
      if (!sale || sale.status !== 'completed') throw new Error('Only a completed sale can be sent to EFRIS.');
      if (['accepted', 'submitting', 'unknown'].includes(sale.efris_status) || (sale.efris_status === 'queued' && !automatic)) {
        throw new Error(`This sale is already ${sale.efris_status} in EFRIS. Do not send it again.`);
      }
      const credentials = efrisCredentialStatus();
      if (!credentials.configured) throw new Error('Configure and test the URA PFX certificate on the Windows pharmacy host before sending.');
      invoice = efrisInvoiceForSale(sale);
      invoiceSettings = settings();
      setEfrisState(saleId, { efris_status: 'submitting', efris_error: null, efris_auto_selected: automatic });
      claimed = true;
    });
    const response = await submitEfrisInvoice(invoice, invoiceSettings);
    const content = response?.data?.content && typeof response.data.content === 'object' ? response.data.content : {};
    const basic = content.basicInformation || {};
    const summary = content.summary || {};
    setEfrisState(saleId, {
      efris_status: 'accepted',
      efris_fdn: String(basic.fdn || basic.fiscalDocumentNumber || content.fdn || '') || null,
      efris_qr_code: String(summary.qrCode || content.qrCode || '') || null,
      efris_error: null,
      efris_auto_selected: automatic,
    }, dataStore);
    return { accepted: true, fdn: basic.fdn || basic.fiscalDocumentNumber || content.fdn || null };
  } catch (error) {
    const current = inDataStore(dataStore, () => byId('sales', saleId));
    if (current && (claimed || !['accepted', 'submitting', 'unknown', 'queued'].includes(current.efris_status)
      || (automatic && current.efris_status === 'queued' && current.efris_auto_selected === true))) {
      setEfrisState(saleId, {
        efris_status: error.outcomeUncertain ? 'unknown' : 'failed',
        efris_error: String(error.message || error).slice(0, 500),
        efris_auto_selected: automatic,
      }, dataStore);
    }
    throw error;
  }
}
let efrisQueue = Promise.resolve();
function scheduleEfrisQueue(dataStore, saleIds) {
  efrisQueue = efrisQueue.then(async () => {
    for (const saleId of saleIds) {
      const queued = inDataStore(dataStore, () => byId('sales', saleId));
      if (!queued || queued.efris_status !== 'queued' || queued.efris_auto_selected !== true) continue;
      try { await submitSaleToEfris(saleId, dataStore, true); } catch { /* Per-sale result is recorded for administrator review. */ }
    }
  });
  return efrisQueue;
}
function recoverEfrisQueue() {
  const recover = [];
  for (const dataStore of STORES) {
    if (!dataStore.ready) continue;
    const pending = inDataStore(dataStore, () => rows('sales').filter((sale) => sale.status === 'completed'));
    for (const sale of pending) {
      if (sale.efris_status === 'submitting') {
        setEfrisState(sale.id, {
          efris_status: 'unknown',
          efris_error: 'The server restarted during an EFRIS submission. Check the URA sandbox before taking any further action; do not resend.',
        }, dataStore);
      } else if (sale.efris_status === 'queued' && sale.efris_auto_selected === true) {
        recover.push([dataStore, sale.id]);
      }
    }
  }
  for (const [dataStore, saleId] of recover) void scheduleEfrisQueue(dataStore, [saleId]);
}
/* A computer often has several network adapters (Wi-Fi, Ethernet cable, VirtualBox,
 * Hyper-V/WSL, VPNs), each with its own address - that is why several links appeared.
 * Only one is the Wi-Fi/LAN the tills use, so one "main" address is chosen: the one the
 * administrator picked, otherwise a real Wi-Fi/Ethernet adapter, preferring 192.168.x. */
let cachedWindowsInterfaces = null;
let cachedWindowsInterfacesAt = 0;
let windowsNetworkDiscoveryFailed = false;
function currentNetworkInterfaces() {
  const native = os.networkInterfaces();
  if (process.platform !== 'win32') return native;
  if (cachedWindowsInterfaces && Date.now() - cachedWindowsInterfacesAt < 15000) return cachedWindowsInterfaces;
  try {
    const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; $items=@(Get-NetIPConfiguration | Where-Object { $_.IPv4Address } | ForEach-Object { [pscustomobject]@{ interface=$_.InterfaceAlias; addresses=@($_.IPv4Address | ForEach-Object { $_.IPAddress }) } }); ConvertTo-Json -InputObject $items -Compress -Depth 4"],
    { encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 });
    cachedWindowsInterfaces = mergeWindowsNetworkInterfaces(native, output);
    cachedWindowsInterfacesAt = Date.now();
    windowsNetworkDiscoveryFailed = false;
    return cachedWindowsInterfaces;
  } catch (error) {
    console.warn('Could not query Windows network adapter addresses; using Node network interfaces:', error.message);
    cachedWindowsInterfaces = native;
    cachedWindowsInterfacesAt = Date.now();
    windowsNetworkDiscoveryFailed = true;
    return native;
  }
}
/* Written by scripts/setup-auto-start.ps1 when the main computer was set up to keep serving. */
function powerSetupInfo() {
  for (const f of [path.join(DATA_DIR, 'auto-start-setup.json'), path.join(ROOT, 'data', 'auto-start-setup.json')]) {
    try { const j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); return { version: Number(j.version) || 1, at: j.at || null, buttons: !!j.buttons, sleepRestored: j.sleepRestored || null }; } catch { /* not set up */ }
  }
  return null;
}
async function detectNetworkInfo(req) {
  const interfaces = currentNetworkInterfaces();
  const lan = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal || entry.address.startsWith('169.254.')) continue;
      if (!isTailscaleIP(entry.address) && /^(10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(entry.address)) {
        lan.push({ address: entry.address, interface: name, hotspot: isWindowsHotspotInterface(name, entry.address) });
      }
    }
  }
  let ts = await tailscale.selfIPs().catch(() => []);
  if (!ts.length) for (const entries of Object.values(interfaces)) for (const e of entries || []) if (e.family === 'IPv4' && isTailscaleIP(e.address)) ts.push(e.address);
  ts = [...new Set(ts)];
  const primary = choosePrimaryLan(lan, retailSettings().preferred_lan_ip);
  for (const l of lan) { l.virtual = !l.hotspot && /vEthernet|VirtualBox|VMware|Hyper-V|WSL|Docker|Loopback|vmnet|vboxnet|Bluetooth|ZeroTier|Npcap|TAP|Hamachi|OpenVPN|WireGuard|Radmin|br-|docker|virbr|veth/i.test(l.interface); l.primary = l.address === primary?.address; }
  const secure = ts.length ? await tailscale.serveStatus(PORT).catch(() => null) : null;
  return { secureUrl: secure?.active ? secure.url : null, powerSetup: powerSetupInfo(), lan, primary: primary ? primary.address : null, preferred: retailSettings().preferred_lan_ip || null, networkWarning: windowsNetworkDiscoveryFailed && !primary ? 'Windows could not provide the full adapter list. The network address may be incomplete; check Windows PowerShell, then refresh.' : null, tailscale: ts, port: PORT, host: HOST, hostname: os.hostname(), client: clientInfo(req), detectedAt: now(), keepAwake: keepAwake.status(), autoStart: await keepAwake.autoStartStatus() };
}
async function handleTailscale(req, res, route, auth) {
  const local = isLocalRequest(req);
  const manager = auth && adminCan(auth, 'admin_network');
  const view = { canTest: !!manager || local, local };
  if (route === '/api/tailscale/status' && req.method === 'GET') {
    if (!manager && !local) fail(auth ? 'Your account is not permitted to manage the network and Tailscale VPN.' : 'Sign in as an administrator to see Tailscale details.');
    const st = await tailscale.status();
    const secure = st.state === 'Running' ? await tailscale.serveStatus(PORT, st.self?.dnsName).catch(() => null) : null;
    return json(req, res, 200, { ...st, ...view, secure, port: PORT, client: clientInfo(req), hostname: os.hostname() });
  }
  if (req.method !== 'POST') return json(req, res, 404, { error: 'Unknown Tailscale action.' });
  const body = await readRequestBody(req).catch(() => ({}));
  if (route === '/api/tailscale/ping') {
    if (!view.canTest) fail('Only a network administrator, or someone using the main computer itself, can test a Tailscale device.');
    const ip = String(body?.ip || '').trim();
    if (!isTailscaleIP(ip) || !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) fail('Choose a valid Tailscale device from the list.');
    const st = await tailscale.status();
    if (!st.peers?.some((peer) => peer.ips.includes(ip))) fail('That address is not a device on this Tailscale network.');
    return json(req, res, 200, await tailscale.pingPeer(ip));
  }
  return json(req, res, 404, { error: 'Unknown Tailscale action.' });
}
function readRequestBody(req, limitMb = 60) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limitMb * 1024 * 1024) { reject(new UserError('Request is too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { const s = Buffer.concat(chunks).toString('utf8'); resolve(s ? JSON.parse(s) : {}); } catch { reject(new UserError('Invalid JSON request.')); } });
    req.on('error', reject);
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.map': 'application/json' };

function importBackup(auth, backup) {
  let source = [];
  const validTable = (table) => ALL_TABLES.has(table)
    || (typeof table === 'string' && table.startsWith(WHOLESALE_RECORD_PREFIX) && ALL_TABLES.has(table.slice(WHOLESALE_RECORD_PREFIX.length)));
  if (backup?.product === 'Pharmacy Manager Offline Backup' && backup.version === 1 && Array.isArray(backup.records)) {
    if (!backup.records.every((r) => r && typeof r.key === 'string' && validTable(r.table) && r.data && typeof r.data === 'object')) fail('The backup file contains invalid records.');
    source = backup.records.filter((r) => !['local_users', 'profiles', 'day_closures'].includes(r.table)).map((r) => ({ table: r.table, data: r.data }));
  } else if (!backup?.product && Array.isArray(backup?.records) && backup.records.every((r) => r && typeof r.table === 'string' && r.data && typeof r.data === 'object')) {
    // A database file from the automatic daily backups folder (or a pre-update safety copy).
    source = backup.records.filter((r) => validTable(r.table) && !['local_users', 'profiles', 'day_closures'].includes(r.table)).map((r) => ({ table: r.table, data: r.data }));
  } else if (backup?.product === 'Pharmacy Manager Cloud Export' && backup.version === 1 && backup.tables && typeof backup.tables === 'object') {
    const allowed = new Set(['settings', 'categories', 'suppliers', 'customers', 'products', 'batches', 'stock_ledger', 'sales', 'sale_items', 'sale_payments', 'purchases', 'purchase_items', 'expenses', 'accounts', 'journal_entries', 'financing_parties', 'financing_movements', 'audit_log', 'stocktakes', 'stocktake_items']);
    for (const [table, values] of Object.entries(backup.tables)) {
      if (!allowed.has(table)) continue;
      if (!Array.isArray(values)) fail(`Invalid table data in migration file: ${table}`);
      for (const value of values) source.push({ table, data: value });
    }
  } else fail('This is not a supported Pharmacy Manager backup file.');
  // Hosted snapshots store Retail under its own table names and Wholesale-only tables with the
  // `wholesale_` prefix. A hosted restore brings back both sides together.
  let imported = source.map(({ table, data }) => {
    const wholesaleTable = table.startsWith(WHOLESALE_RECORD_PREFIX);
    const baseTable = wholesaleTable ? table.slice(WHOLESALE_RECORD_PREFIX.length) : table;
    const target = tenantContext ? (wholesaleTable ? WHOLESALE : RETAIL) : (wholesaleTable ? WHOLESALE : S);
    return { rec: makeRecord(baseTable, data), store: target };
  });
  if (tenantContext) {
    imported = imported.filter((entry) => !SHARED_TABLES.has(entry.rec.table) || entry.store === RETAIL);
  } else if (S !== RETAIL) {
    // In local Wholesale a restore brings back Wholesale sales, purchases and books; the shared
    // stock list is restored from Retail.
    imported = imported.filter((entry) => !SHARED_TABLES.has(entry.rec.table));
  }
  const copy = tenantContext ? tenantSafetyCopy('pre-restore') : safetyCopy('pre-restore');
  tx(() => {
    const clearStore = (store) => remove(allRecords(store).filter((r) => !['local_users', 'profiles'].includes(r.table)).map((r) => r.key), store);
    if (tenantContext) {
      clearStore(RETAIL);
      clearStore(WHOLESALE);
    } else {
      clearStore(S);
      if (S !== WHOLESALE && imported.some((entry) => entry.store === WHOLESALE)) clearStore(WHOLESALE);
    }
    for (const { rec, store } of imported) putRecord(rec, store);
    audit(auth, 'restore', 'backup', null, { records: imported.length, safety_copy: copy ? path.basename(copy) : null });
  });
  if (!tenantContext) compact();
  if (tenantContext) {
    const prev = S; S = RETAIL;
    try { ensureSeed(); } finally { S = prev; }
  } else ensureSeed();
  return { imported: imported.length, safetyCopy: copy }; 
}

function tableCounts() { const out = {}; for (const [t, m] of S.tables) out[t] = m.size; return out; }

/* Mode of a request: Retail unless the app asks for Wholesale. */
/* System edition (set by the main administrator, Settings → Retail & Wholesale):
 *   'retail'    - Retail only (the original system)
 *   'wholesale' - Wholesale only: every screen works on the Wholesale data, no switch
 *   'both'      - Retail and Wholesale with the switch at the top */
const EDITIONS = ['retail', 'wholesale', 'both'];
function edition() {
  const r = RETAIL.tables.get('settings')?.get(keyOf('settings', 1))?.data || {};
  return EDITIONS.includes(r.edition) ? r.edition : r.wholesale_enabled === true ? 'both' : 'retail';
}
const wholesaleEnabled = () => edition() !== 'retail';
// In a Retail only (or Wholesale only) system everyone works on that side; the Use Retail / Use
// Wholesale restrictions only matter in a Retail + Wholesale system (and are hidden otherwise).
const canUseRetail = (auth) => !!auth && (edition() === 'retail' || (isAdmin(auth) ? adminCan(auth, 'admin_retail') : can(auth, 'can_use_retail')));
const canUseWholesale = (auth) => !!auth && (edition() === 'wholesale' || (isAdmin(auth) ? adminCan(auth, 'admin_wholesale') : can(auth, 'can_use_wholesale')));
function storeForRequest(req) { return String(req.headers['x-pharmacy-mode'] || '').toLowerCase() === 'wholesale' ? WHOLESALE : RETAIL; }

async function handleRequest(req, res) {
  let url;
  try { url = new URL(req.url || '/', 'http://localhost'); } catch { res.writeHead(400); res.end(); return; }
  const route = url.pathname;
  const store = storeForRequest(req);
  S = RETAIL;
  let active = RETAIL;
  // Reads the request body, then switches back to this request's data set (another request
  // may have run while waiting). Everything after it is synchronous.
  const readBody = async (...a) => { const b = await readRequestBody(...a); S = active; return b; };
  try {
    // Public, tokenized URS intake form used by clients; no staff or owner sign-in.
    if (route.startsWith('/api/urs/')) {
      const body = req.method === 'GET' ? {} : await readRequestBody(req, 1);
      const result = await platformControl.handleUrs({ method: req.method, route, body });
      return json(req, res, result.status, result.body);
    }
    // Tenant business routes are always isolated by the signed-in owner's membership, so they
    // stay available even when the deployment is not in the global fail-closed SaaS mode.
    if (route.startsWith('/api/tenant-business/')) {
      let tenantIdentity;
      try {
        tenantIdentity = await resolveTenantRequestIdentity(platformPool, req.headers);
      } catch (error) {
        const result = tenantRequestError(error);
        return json(req, res, result.status, result.body);
      }
      if (route === '/api/tenant-business/status' && req.method === 'GET') {
        return json(req, res, 200, {
          ok: true,
          tenant: {
            id: tenantIdentity.tenantId,
            slug: tenantIdentity.tenantSlug,
            name: tenantIdentity.tenantName,
          },
          owner: {
            email: tenantIdentity.ownerEmail,
            name: tenantIdentity.ownerName,
          },
          migration: { businessWorkflowsReady: false },
        });
      }
      if (route === '/api/tenant-business/query' && req.method === 'POST') {
        if (!tenantBusinessApi) {
          return json(req, res, 503, { error: 'Tenant business PostgreSQL storage is not configured.', code: 'tenant_storage_unconfigured' });
        }
        const body = await readRequestBody(req, 2);
        try {
          const data = await tenantBusinessApi.handleQuery({
            tenantId: tenantIdentity.tenantId,
            userId: tenantIdentity.membershipId,
          }, body);
          return json(req, res, 200, { data, error: null });
        } catch (error) {
          if (error?.code === '23505') {
            return json(req, res, 409, { data: null, error: { message: 'A category with this name already exists.', code: 'duplicate_category' } });
          }
          if (error?.code === '42P01') {
            return json(req, res, 503, { data: null, error: { message: 'Tenant business storage is not ready yet. Ask your platform administrator to apply the tenant business migration.', code: 'tenant_business_storage_unavailable' } });
          }
          if (error?.code === '42703') {
            return json(req, res, 503, { data: null, error: { message: 'Tenant business storage is out of date. Ask your platform administrator to apply the latest tenant migrations.', code: 'tenant_business_storage_outdated' } });
          }
          if (error?.code === '42501') {
            return json(req, res, 503, { data: null, error: { message: 'Tenant business storage permissions are not set up. Ask your platform administrator to check the database grants and row-level security policies.', code: 'tenant_business_permission_denied' } });
          }
          if (['23502', '23514', '22P02'].includes(error?.code)) {
            return json(req, res, 400, { data: null, error: { message: 'This pharmacy record is not valid.', code: 'tenant_business_invalid_record' } });
          }
          if (error?.status) return json(req, res, error.status, { data: null, error: { message: error.message, code: error.code } });
          console.error('Tenant business query failed:', error?.code || error?.message);
          throw error;
        }
      }
      return json(req, res, 503, {
        error: 'Tenant business workflows are still being migrated to PostgreSQL.',
        code: 'tenant_business_migration_incomplete',
        tenantId: tenantIdentity.tenantId,
      });
    }
    // Hosted deployments use the owner sign-in at /tenant. Local staff setup/sign-in is
    // disabled there, and an unauthenticated visitor can discover that this is hosted.
    if (TENANT_SAAS_MODE && (route === '/api/auth/signup' || route === '/api/auth/signin') && req.method === 'POST') {
      return json(req, res, 403, {
        error: 'Use the pharmacy owner sign-in at /tenant.',
        code: 'tenant_owner_signin_required',
        signInUrl: '/tenant',
      });
    }
    if (TENANT_SAAS_MODE && route === '/api/auth/status' && req.method === 'GET' && !tenantContext) {
      return json(req, res, 200, {
        hosted: true,
        setupComplete: true,
        tenantSignInUrl: '/tenant',
        businessDate: today(),
        businessTimeZone: TIMEZONE,
        appName: appName(),
        pharmacyName: null,
        logoDataUrl: null,
      });
    }
    if (!tenantContext && shouldBlockLegacyRequest(route, TENANT_SAAS_MODE)) {
      return json(req, res, 503, {
        error: 'Pharmacy workflows are unavailable until the tenant-scoped data migration is complete.',
        code: 'tenant_saas_migration_incomplete',
      });
    }
    const glovoWebhook = /^\/glovo\/orders\/(dispatched|picked_up|cancelled)$/.exec(route);
    if (glovoWebhook) {
      if (req.method !== 'POST') return json(req, res, 405, { error: 'POST required.' });
      let config;
      try { config = glovoPartnerConfig(); } catch { config = null; }
      if (!config) return json(req, res, 503, { error: 'Glovo Partner webhook is not configured on this host.' });
      const supplied = String(req.headers.authorization || '');
      const expected = Buffer.from(config.token);
      const received = Buffer.from(supplied);
      if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) return json(req, res, 401, { error: 'Invalid Glovo webhook token.' });
      const body = await readRequestBody(req, 2);
      const orderId = String(body?.order_id ?? '').trim();
      const storeId = String(body?.store_id ?? '').trim();
      if (!orderId || !storeId || storeId !== config.storeId) return json(req, res, 400, { error: 'The notification has no valid order ID or does not match the configured Glovo store.' });
      if (glovoWebhook[1] === 'dispatched' && (!Array.isArray(body.products) || body.products.length === 0)) return json(req, res, 400, { error: 'A dispatched order must include at least one product.' });
      S = RETAIL;
      const id = `${storeId}:${orderId}`;
      const existing = byId('glovo_orders', id);
      const event = glovoWebhook[1];
      const status = event === 'dispatched' ? (existing?.status === 'received' ? 'received' : existing?.status || 'received') : event === 'picked_up' ? 'picked_up' : 'cancelled';
      tx(() => put('glovo_orders', {
        ...(existing || {}), id, order_id: orderId, store_id: storeId, status, event,
        payload: body, received_at: existing?.received_at || now(), last_notification_at: now(),
        pharmacy_sale_id: existing?.pharmacy_sale_id || null,
      }));
      return json(req, res, 200, { ok: true });
    }
    if (route.startsWith('/api/')) {
      if (route === '/api/health' && req.method === 'GET') {
        if (TENANT_SAAS_MODE) {
          const ready = Boolean(platformPool && tenantRecordStore);
          return json(req, res, ready ? 200 : 503, {
            ok: ready, ready, hosted: true, storage: ready ? 'tenant-postgres' : 'tenant-storage-unconfigured',
            ...(ready ? {} : { error: 'Tenant PostgreSQL storage is not configured.' }),
            host: HOST, port: PORT, version: deploymentVersion,
          });
        }
        return json(req, res, 200, { ok: true, storage: 'central-local-json', host: HOST, port: PORT, revision: RETAIL.revision, version: deploymentVersion });
      }
      if (route.startsWith('/api/tenant-auth/')) {
        const body = req.method === 'GET' ? {} : await readRequestBody(req, 2);
        const result = await tenantAuth.handle({ method: req.method, route, headers: req.headers, body });
        return json(req, res, result.status, result.body);
      }
      if (route.startsWith('/api/platform/')) {
        const body = req.method === 'GET' ? {} : await readRequestBody(req, 2);
        const result = await platformControl.handle({ method: req.method, route, headers: req.headers, body });
        return json(req, res, result.status, result.body);
      }
      if (route === '/api/auth/tab-close' && req.method === 'POST') {
        const body = await readBody(req);
        const closed = tenantContext ? false : closeAuthTab(body || {});
        return json(req, res, 200, { ok: closed });
      }
      const deviceId = String(req.headers['x-pharmacy-device-id'] || '');
      if (!tenantContext) {
        if (!CLIENT_DEVICE_ID.test(deviceId)) return json(req, res, 400, { error: 'This browser needs to refresh to use the current Pharmacy Manager version.', code: 'device_id_required' });
        const device = touchClientDevice(deviceId, req);
        if (device.blocked) return json(req, res, 403, { error: 'This browser has been blocked by a pharmacy administrator. Contact the main administrator.', code: 'device_blocked' });
      }
      if (route === '/api/network-info' && req.method === 'GET') {
        if (tenantContext) {
          return json(req, res, 200, {
            lan: [], primary: null, preferred: null, networkWarning: null, secureUrl: null, powerSetup: null,
            tailscale: [], port: 0, hostname: os.hostname(), client: { address: '', kind: 'other' },
            keepAwake: { active: false, platform: 'hosted', reason: null, since: null },
            autoStart: { supported: false, installed: false },
          });
        }
        return json(req, res, 200, await detectNetworkInfo(req));
      }
      if (route === '/api/auth/status' && req.method === 'GET') {
        const cfg = settings();
        return json(req, res, 200, {
          hosted: TENANT_SAAS_MODE,
          setupComplete: hasExistingUsers(),
          pharmacyId: cfg.pharmacy_id,
          businessDate: today(),
          businessTimeZone: TIMEZONE,
          appName: appName(),
          pharmacyName: cfg.pharmacy_name || null,
          logoDataUrl: cfg.logo_data_url || null,
        });
      }
      if (route === '/api/auth/signup' && req.method === 'POST') {
        const body = await readBody(req);
        const email = String(body.email || '').trim().toLowerCase();
        const username = String(body.username || '').trim().toLowerCase();
        if (!validEmail(email)) fail('Enter a valid email address.');
        if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) fail('Username must be 3-30 characters and use letters, numbers, dots, underscores or hyphens.');
        if (String(body.password || '').length < 6) fail('Password must contain at least 6 characters.');
        const id = uuid(); const salt = crypto.randomBytes(16).toString('hex');
        tx(() => {
          if (hasExistingUsers()) fail('First-time setup has already been completed. Sign in with an existing staff account.');
          put('local_users', [{ id, email, username, password_hash: hashPassword(String(body.password), salt), password_salt: salt, created_at: now() }]);
          put('profiles', [{ id, email, username, full_name: String(body.fullName || 'Pharmacy Administrator').trim() || 'Pharmacy Administrator', role: 'admin', active: true, is_owner: true, dispenser_permissions: {}, admin_permissions: {}, created_at: now() }]);
          audit({ id }, 'create_staff', 'staff', id, { email, username, role: 'admin', first_time_setup: true });
        });
        return json(req, res, 201, { user: { id, email, username }, token: createToken(id, deviceId, req.headers['x-pharmacy-tab-id']) });
      }
      if (route === '/api/auth/signin' && req.method === 'POST') {
        const body = await readBody(req);
        const pharmacyId = String(body.pharmacyId || '').trim().toUpperCase();
        const username = String(body.username || '').trim().toLowerCase();
        checkLockout(username);
        const user = rows('local_users').find((u) => String(u.username || '').toLowerCase() === username);
        if (pharmacyId !== String(settings().pharmacy_id || '').toUpperCase() || !user || !passwordMatches(user, body.password || '')) {
          noteFailedLogin(username);
          fail('Pharmacy ID, username or password is incorrect.');
        }
        failedLogins.delete(username);
        if (!profileFor(user.id)) fail('This staff account is inactive. Contact your administrator.');
        return json(req, res, 200, { user: { id: user.id, email: user.email, username: user.username }, token: createToken(user.id, deviceId, req.headers['x-pharmacy-tab-id']) });
      }
      const auth = getAuth(req);
      if (auth && !tenantContext) touchClientDevice(deviceId, req, auth.id);
      const dataRoute = auth && !['/api/auth/session', '/api/auth/signout'].includes(route) && !route.startsWith('/api/update/') && !route.startsWith('/api/tailscale/') && !route.startsWith('/api/system/');
      /* Which data set this request may use. A device on the wrong one (Wholesale turned off,
       * the person not allowed, or the system locked to one side) can still READ - it is answered
       * from the allowed side and told to switch (X-Pharmacy-Mode-Used) - but nothing is WRITTEN
       * to a side the device did not ask for. */
      let mismatch = null;
      if (dataRoute) {
        const ed = edition();
        const okR = ed !== 'wholesale' && canUseRetail(auth); const okW = ed !== 'retail' && canUseWholesale(auth);
        // This person may work in neither side: nothing is served.
        if (!okR && !okW) return json(req, res, 403, { error: 'Your account is not allowed to use Retail or Wholesale. Ask an administrator.', code: 'no_side' });
        let use = store;
        if (store === WHOLESALE && !okW) { use = RETAIL; mismatch = ed === 'retail' ? { error: 'Wholesale is off. The main administrator can turn it on in Settings.', code: 'wholesale_off' } : { error: 'You are not allowed to use Wholesale. Ask an administrator.', code: 'wholesale_denied' }; }
        else if (store === RETAIL && !okR) { use = WHOLESALE; mismatch = ed === 'wholesale' ? { error: 'This system is set to Wholesale only.', code: 'retail_off' } : { error: 'You are not allowed to use Retail. Ask an administrator.', code: 'retail_denied' }; }
        if (use === WHOLESALE) openStore(WHOLESALE);
        active = use; S = use;
        res.setHeader('X-Pharmacy-Mode-Used', use.name);
        if (mismatch) res.setHeader('X-Pharmacy-Mode-Note', encodeURIComponent(mismatch.error));
        if (mismatch && req.method !== 'GET' && route !== '/api/query' && route !== '/api/rpc') return json(req, res, 403, mismatch);
      }
      const READ_RPCS = new Set(['net_profit', 'offline_snapshot', 'business_day_status', 'customer_balances', 'supplier_balances', 'wholesale_info', 'demo_data_summary']);
      if (route.startsWith('/api/tailscale/')) {
        if (tenantContext) return json(req, res, 403, { error: 'Network and VPN controls run on the pharmacy host computer and are not available in the hosted app.', code: 'host_only_feature' });
        return await handleTailscale(req, res, route, auth);
      }
      if (route === '/api/auth/session' && req.method === 'GET') return json(req, res, 200, {
        hosted: TENANT_SAAS_MODE,
        user: auth ? { id: auth.id, email: byId('local_users', auth.id)?.email || auth.profile.email, username: byId('local_users', auth.id)?.username || auth.profile.username } : null,
      });
      if (route === '/api/auth/signout' && req.method === 'POST') {
        if (tenantContext) {
          const result = await tenantAuth.handle({ method: 'POST', route: '/api/tenant-auth/signout', headers: req.headers, body: {} });
          return json(req, res, result.status, result.body);
        }
        sessions.delete(hashToken(req.headers['x-pharmacy-session'] || '')); saveSessions(); return json(req, res, 200, { ok: true });
      }
      if (!auth) return json(req, res, 401, { error: 'Your sign-in has expired. Please sign in again.' });
      if (tenantContext) {
        /* Host-only features (local backups, updates, network/Tailscale, EFRIS/Glovo host
         * credentials and security telemetry) are not available to hosted tenants. Return
         * safe read-only stubs for screens that probe them, and refuse host actions. */
        if (route === '/api/status' && req.method === 'GET') {
          const counts = tableCounts();
          return json(req, res, 200, {
            mode: 'retail', recordCount: Object.values(counts).reduce((a, b) => a + b, 0), tables: Object.keys(counts).length,
            database: 'Hosted tenant storage', backupFolder: null, lastBackup: null, backupCount: 0,
            businessDate: today(), backupTime: backupTime(), lastAutoBackup: null, hosted: true,
          });
        }
        if (route === '/api/backup/events' || route === '/api/notices') return json(req, res, 200, { events: [], last: 0 });
        if (route === '/api/backup/export' && req.method === 'GET') {
          assertAdminCan(auth, 'admin_backups');
          return json(req, res, 200, { backup: { product: 'Pharmacy Manager Offline Backup', version: 1, exported_at: now(), records: allTenantRecords().filter((r) => !['till_devices', 'local_users', 'profiles'].includes(r.table)) } });
        }
        if (route === '/api/backup/import' && req.method === 'POST') {
          assertAdminCan(auth, 'admin_backups');
          const body = await readBody(req, 400);
          return json(req, res, 200, { ok: true, ...importBackup(auth, body.backup) });
        }
        if (route === '/api/backup/list' && req.method === 'GET') {
          assertAdminCan(auth, 'admin_backups');
          return json(req, res, 200, { files: tenantBackupFiles(), folder: 'Hosted tenant storage' });
        }
        if (route === '/api/backup/settings' && req.method === 'GET') {
          assertAdminCan(auth, 'admin_backups');
          const times = backupTimes();
          const latest = tenantBackupFiles().find((f) => f.kind === 'daily');
          return json(req, res, 200, { time: times[0] || '20:00', time2: times[1] || '', folder: null, effectiveFolder: 'Hosted tenant storage', defaultFolder: 'Hosted tenant storage', last: latest ? { file: latest.name, at: latest.modified } : null, now: clockNow(), lastEvent: 0, hosted: true });
        }
        if (route === '/api/backup/settings' && req.method === 'POST') {
          const body = await readBody(req);
          if ('time' in body || 'time2' in body) {
            assertAdminCan(auth, 'admin_backups');
            const t = normalizeBackupTime(body.time, backupTime());
            const t2raw = String(body.time2 ?? '').trim();
            const t2 = t2raw ? normalizeBackupTime(t2raw, '') : '';
            if ('time' in body && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(body.time || ''))) fail('Choose a time such as 20:00.');
            if (t2raw && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t2raw)) fail('Choose a valid second backup time.');
            const prev = S; S = RETAIL;
            try { tx(() => { put('settings', { ...byId('settings', 1), backup_time: t, backup_time_2: t2 || null }); audit(auth, 'backup_time', 'system', null, { time: t, time2: t2 || null }); }); } finally { S = prev; }
          }
          const times = backupTimes();
          return json(req, res, 200, { ok: true, time: times[0] || '20:00', time2: times[1] || '', folder: null, effectiveFolder: 'Hosted tenant storage', defaultFolder: 'Hosted tenant storage', hosted: true });
        }
        if (route === '/api/backup/run' && req.method === 'POST') {
          assertAdminCan(auth, 'admin_backups');
          const hhmm = clockNow().replace(':', '');
          const target = writeTenantBackup(`pharmacy-manager-${today()}-manual-${hhmm}.json`);
          if (!target) fail('A backup was already saved this minute, or the backup could not be saved. Try again in a minute.');
          return json(req, res, 200, { ok: true, file: path.basename(target) });
        }
        if (route === '/api/backup/restore-file' && req.method === 'POST') {
          assertAdminCan(auth, 'admin_backups');
          const body = await readBody(req);
          const name = path.basename(String(body.name || ''));
          const dir = tenantBackupDir(tenantContext.identity.tenantId);
          const file = dir ? path.join(dir, name) : '';
          if (!name.endsWith('.json') || !file || !fs.existsSync(file)) fail('That backup file was not found.');
          let parsed; try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { fail('That backup file is damaged and cannot be read.'); }
          return json(req, res, 200, { ok: true, ...importBackup(auth, parsed), from: name });
        }
        if (route === '/api/backup/browse' && req.method === 'GET') return json(req, res, 403, { error: 'Hosted backups are stored in secure hosted storage. Download a copy from Download backups.', code: 'host_only_feature' });
        if (route.startsWith('/api/backup/')) return json(req, res, 403, { error: 'That backup action is not available in the hosted app.', code: 'host_only_feature' });
        if (route === '/api/update/progress' && req.method === 'GET') return json(req, res, 200, { active: false, restarting: false, step: '' });
        if (route.startsWith('/api/update/')) return json(req, res, 403, { error: 'Program updates are not available in the hosted app. The platform publishes releases.', code: 'host_only_feature' });
        if (route === '/api/network/devices' && req.method === 'GET') return json(req, res, 200, { devices: [] });
        if (route.startsWith('/api/network/')) return json(req, res, 403, { error: 'Browser device controls run on the pharmacy host computer and are not available in the hosted app.', code: 'host_only_feature' });
        if (route.startsWith('/api/efris/')) {
          if (route === '/api/efris/status' && req.method === 'GET') return json(req, res, 200, { sandboxOnly: true, mode: 'hosted-unavailable', configured: false, transmissionEnabled: false, reason: 'EFRIS is configured on the pharmacy host computer, not in the hosted app.' });
          if (route === '/api/efris/candidates' && req.method === 'GET') return json(req, res, 200, []);
          return json(req, res, 403, { error: 'EFRIS submission and certificate setup run on the pharmacy host computer and are not available in the hosted app.', code: 'host_only_feature' });
        }
        if (route === '/api/glovo/status' && req.method === 'GET') return json(req, res, 200, { configured: false, integrationEnabled: false, webhookConfigured: false, reason: 'Glovo Partner credentials are configured on the pharmacy host computer, not in the hosted app.' });
        if (route === '/api/glovo/orders' && req.method === 'GET') return json(req, res, 200, []);
        if (route.startsWith('/api/glovo/')) return json(req, res, 403, { error: 'Glovo Partner setup runs on the pharmacy host computer and is not available in the hosted app.', code: 'host_only_feature' });
        if (route.startsWith('/api/security/')) return json(req, res, 200, { enabled: false, events: [], integrityIssues: [], pendingEvents: 0, notificationDeliveryEnabled: false, hosted: true });
        if (route.startsWith('/api/tailscale/') || route.startsWith('/api/system/')) return json(req, res, 403, { error: 'Network and power controls run on the pharmacy host computer and are not available in the hosted app.', code: 'host_only_feature' });
      }
      if (route === '/api/network/devices' && req.method === 'GET') {
        assertAdminCan(auth, 'admin_device_access');
        return json(req, res, 200, { devices: publicClientDevices() });
      }
      if (route === '/api/network/devices/block' && req.method === 'POST') {
        assertAdminCan(auth, 'admin_device_access');
        const body = await readBody(req);
        const targetId = String(body.deviceId || '');
        if (!CLIENT_DEVICE_ID.test(targetId)) fail('Choose a valid browser device.');
        if (targetId === deviceId) fail('You cannot block the browser you are using. Use another administrator device.');
        const target = clientDevices.get(targetId);
        if (!target) fail('That browser device is no longer registered. Refresh the device list.');
        const blocked = body.blocked === true;
        const previous = { ...target };
        clientDevices.set(targetId, {
          ...target,
          blocked,
          blockedAt: blocked ? now() : null,
          blockedBy: blocked ? auth.id : null,
        });
        try { saveClientDevices(); }
        catch (error) {
          clientDevices.set(targetId, previous);
          console.error('Could not save client device access records:', error);
          fail('The device access change could not be saved. Check that the data folder is writable and try again.');
        }
        if (blocked) {
          for (const [hash, session] of sessions) if (session.deviceId === targetId) sessions.delete(hash);
          saveSessions();
        }
        tx(() => audit(auth, blocked ? 'block_device' : 'unblock_device', 'client_device', targetId, { address: target.address, user: target.userId ? byId('profiles', target.userId)?.full_name || null : null }));
        return json(req, res, 200, { ok: true, devices: publicClientDevices() });
      }
      if (route === '/api/reports/glovo-sales' && req.method === 'GET') {
        requirePermission(auth, 'can_view_sales', 'view Glovo sales');
        const from = String(url.searchParams.get('from') || '');
        const to = String(url.searchParams.get('to') || '');
        const validDate = (value) => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
          const date = new Date(`${value}T00:00:00Z`);
          return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
        };
        if (!validDate(from) || !validDate(to) || from > to) return json(req, res, 400, { error: 'Choose a valid Glovo sales report date range.' });
        const salesById = new Map(rows('sales').map((sale) => [sale.id, sale]));
        const report = rows('glovo_orders').flatMap((order) => {
          if (!order.pharmacy_sale_id) return [];
          const sale = salesById.get(order.pharmacy_sale_id);
          if (!sale || sale.status !== 'completed') return [];
          const saleDate = businessDate(sale.created_at);
          if (saleDate < from || saleDate > to) return [];
          return [{
            order_code: String(order.payload?.order_code || order.order_id || ''),
            reference: String(sale.reference || sale.id),
            created_at: sale.created_at,
            total: Number(sale.total || 0),
            status: String(order.status || ''),
          }];
        }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        return json(req, res, 200, report);
      }
      if (route === '/api/glovo/status' && req.method === 'GET') {
        assertGlovoVisible(auth);
        const credentials = glovoPartnerStatus();
        return json(req, res, 200, {
          ...credentials,
          integrationEnabled: false,
          webhookConfigured: credentials.configured === true,
          reason: credentials.configured ? 'Public HTTPS reachability and Glovo onboarding have not been independently verified.' : credentials.reason || 'Enter the Glovo Partner POS webhook details on the pharmacy host.',
        });
      }
      if (route === '/api/glovo/orders' && req.method === 'GET') {
        assertGlovoVisible(auth);
        const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 50));
        return json(req, res, 200, rows('glovo_orders').filter((order) => !order.archived_at).sort((a, b) => String(b.received_at).localeCompare(String(a.received_at))).slice(0, limit));
      }
      if (route === '/api/glovo/order-action' && req.method === 'POST') {
        assertGlovoVisible(auth);
        const body = await readBody(req, 1);
        const id = String(body.id || '').trim();
        const action = String(body.action || '');
        const order = byId('glovo_orders', id);
        if (!order || order.archived_at) return json(req, res, 404, { error: 'Glovo order not found.' });
        if (action === 'link_sale') {
          const sale = byId('sales', String(body.saleId || ''));
          if (!sale || sale.status !== 'completed') return json(req, res, 404, { error: 'A completed Pharmacy Manager sale is required.' });
          if (order.pharmacy_sale_id && order.pharmacy_sale_id !== sale.id) return json(req, res, 409, { error: 'This Glovo order is already linked to another sale.' });
          tx(() => put('glovo_orders', { ...order, pharmacy_sale_id: sale.id, status: order.status === 'cancelled' ? 'cancelled' : 'sale_recorded' }));
          return json(req, res, 200, { ok: true, order: byId('glovo_orders', id) });
        }
        if (action !== 'ready_for_pickup') return json(req, res, 400, { error: 'Choose a supported Glovo order action.' });
        if (!order.pharmacy_sale_id || byId('sales', order.pharmacy_sale_id)?.status !== 'completed') return json(req, res, 409, { error: 'Record and link the completed Pharmacy Manager sale before marking the Glovo order ready.' });
        if (order.status === 'ready_for_pickup') return json(req, res, 200, { ok: true, order });
        if (order.status === 'ready_unknown') return json(req, res, 409, { error: 'The last Glovo response was uncertain. Check the Glovo Partner app before attempting another update.' });
        const config = glovoPartnerConfig();
        if (!config || config.storeId !== order.store_id) return json(req, res, 503, { error: 'Glovo Partner credentials are not configured for this store.' });
        const host = config.environment === 'stage' ? 'https://stageapi.glovoapp.com' : 'https://api.glovoapp.com';
        try {
          const response = await fetch(`${host}/api/v0/integrations/orders/${encodeURIComponent(order.order_id)}/ready_for_pickup`, {
            method: 'PUT',
            headers: { Authorization: config.token, 'Content-Type': 'application/json', 'Glovo-Store-Address-External-Id': config.storeId },
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) {
            if (response.status >= 500) {
              tx(() => put('glovo_orders', { ...order, status: 'ready_unknown', ready_attempted_at: now() }));
              return json(req, res, 502, { error: 'Glovo returned a server error, so the outcome may be uncertain. Check the Partner app before attempting another update.' });
            }
            const text = (await response.text()).slice(0, 300);
            return json(req, res, 409, { error: `Glovo returned HTTP ${response.status}${text ? `: ${text}` : '.'}` });
          }
          tx(() => put('glovo_orders', { ...order, status: 'ready_for_pickup', ready_at: now() }));
          return json(req, res, 200, { ok: true, order: byId('glovo_orders', id) });
        } catch {
          tx(() => put('glovo_orders', { ...order, status: 'ready_unknown', ready_attempted_at: now() }));
          return json(req, res, 502, { error: 'Glovo did not confirm the ready-for-pickup update. Check the Partner app before retrying.' });
        }
      }
      if (route === '/api/glovo/configure' && req.method === 'POST') {
        assertGlovoVisible(auth);
        assertOwner(auth, 'configure Glovo');
        if (!efrisOriginIsLocal(req)) return json(req, res, 403, { error: 'For safety, configure Glovo credentials only from the host computer at http://localhost:4174.' });
        if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return json(req, res, 415, { error: 'Expected a local JSON setup request.' });
        const body = await readBody(req, 1);
        const result = configureGlovoPartner({ environment: body.environment, storeId: body.storeId, token: body.token, publicBaseUrl: body.publicBaseUrl });
        return json(req, res, 200, { ...result, message: 'Glovo Partner token protected with Windows DPAPI. HTTPS reachability has not been tested.' });
      }
      if (route === '/api/glovo/clear-credentials' && req.method === 'POST') {
        assertGlovoVisible(auth);
        assertOwner(auth, 'remove Glovo credentials');
        if (!efrisOriginIsLocal(req)) return json(req, res, 403, { error: 'For safety, remove Glovo credentials only from the host computer at http://localhost:4174.' });
        return json(req, res, 200, clearGlovoPartner());
      }
      if (route === '/api/efris/status' && req.method === 'GET') {
        assertEfrisVisible(auth);
        const credentials = efrisCredentialStatus();
        return json(req, res, 200, {
          sandboxOnly: true,
          mode: 'selected-only',
          configured: credentials.configured,
          secureCredentialStore: credentials.credentialStore,
          certificateThumbprint: credentials.certificateThumbprint,
          transmissionEnabled: credentials.configured,
          reason: credentials.configured ? null : credentials.reason || 'Configure the URA PFX certificate on the Windows pharmacy host.',
        });
      }
      if (route === '/api/efris/candidates' && req.method === 'GET') {
        assertEfrisVisible(auth);
        const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit')) || 50));
        const candidates = rows('sales').filter((sale) => sale.status === 'completed' && !['accepted', 'submitting', 'unknown'].includes(sale.efris_status))
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, limit)
          .map(({ id, reference, total, created_at, efris_status, efris_error }) => ({ id, reference, total, created_at, efris_status, efris_error }));
        return json(req, res, 200, candidates);
      }
      if (route === '/api/efris/configure' && req.method === 'POST') {
        assertEfrisVisible(auth);
        assertOwner(auth, 'configure EFRIS');
        if (!efrisOriginIsLocal(req)) return json(req, res, 403, { error: 'For safety, configure the EFRIS certificate only from the host computer at http://localhost:4174.' });
        if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return json(req, res, 415, { error: 'Expected a local JSON setup request.' });
        const body = await readBody(req, 1);
        const result = configureEfrisCredentials({ pfxPath: body.pfxPath, password: body.password });
        return json(req, res, 200, result);
      }
      if (route === '/api/efris/clear-credentials' && req.method === 'POST') {
        assertEfrisVisible(auth);
        assertOwner(auth, 'remove EFRIS credentials');
        if (!efrisOriginIsLocal(req)) return json(req, res, 403, { error: 'For safety, remove the EFRIS certificate only from the host computer at http://localhost:4174.' });
        return json(req, res, 200, clearEfrisCredentials());
      }
      if (route === '/api/efris/test' && req.method === 'POST') {
        assertEfrisVisible(auth);
        assertOwner(auth, 'test EFRIS');
        try {
          await testEfrisConnection(settings());
          return json(req, res, 200, { connected: true, sandbox: true, message: 'EFRIS sandbox key handshake succeeded.' });
        } catch (error) {
          return json(req, res, 502, { connected: false, sandbox: true, error: String(error.message || error).slice(0, 500) });
        }
      }
      if (route === '/api/efris/send' && req.method === 'POST') {
        assertEfrisSubmit(auth);
        const body = await readBody(req, 1);
        const sale = byId('sales', String(body.saleId || ''));
        if (!sale || sale.status !== 'completed') return json(req, res, 404, { error: 'Completed sale not found. No EFRIS request was sent.' });
        if (['accepted', 'submitting', 'unknown'].includes(sale.efris_status)) return json(req, res, 409, { error: `This sale is already ${sale.efris_status} in EFRIS. Do not send it again.` });
        try {
          const result = await submitSaleToEfris(sale.id, active);
          return json(req, res, 200, result);
        } catch (error) {
          return json(req, res, error.outcomeUncertain ? 502 : 409, {
            error: String(error.message || error).slice(0, 500),
            status: byId('sales', sale.id)?.efris_status || 'failed',
          });
        }
      }
      if (route === '/api/efris/bulk' && req.method === 'POST') {
        const body = await readBody(req, 1);
        const action = String(body.action || '');
        assertEfrisSubmit(auth, action);
        const saleIds = Array.isArray(body.saleIds) ? [...new Set(body.saleIds.map((id) => String(id || '').trim()).filter(Boolean))] : [];
        if (!['manual', 'automatic'].includes(action)) return json(req, res, 400, { error: 'Choose manual or automatic submission.' });
        if (!saleIds.length || saleIds.length > 50) return json(req, res, 400, { error: 'Select between 1 and 50 completed invoices.' });
        const dataStore = active;
        if (action === 'automatic') {
          const results = [];
          const queuedIds = [];
          for (const saleId of saleIds) {
            const sale = inDataStore(dataStore, () => byId('sales', saleId));
            if (!sale || sale.status !== 'completed') { results.push({ saleId, status: 'failed', error: 'Completed invoice not found.' }); continue; }
            if (['accepted', 'submitting', 'unknown', 'queued'].includes(sale.efris_status)) { results.push({ saleId, status: sale.efris_status, error: 'Already submitted, in progress, queued, or uncertain. Do not select again.' }); continue; }
            setEfrisState(saleId, { efris_status: 'queued', efris_error: null, efris_auto_selected: true }, dataStore);
            queuedIds.push(saleId);
            results.push({ saleId, status: 'queued' });
          }
          if (queuedIds.length) setImmediate(() => { void scheduleEfrisQueue(dataStore, queuedIds); });
          return json(req, res, 200, { queued: queuedIds.length, results });
        }
        const results = [];
        for (const saleId of saleIds) {
          const sale = inDataStore(dataStore, () => byId('sales', saleId));
          if (!sale || sale.status !== 'completed') { results.push({ saleId, status: 'failed', error: 'Completed invoice not found.' }); continue; }
          try {
            const result = await submitSaleToEfris(saleId, dataStore, false);
            results.push({ saleId, status: 'accepted', fdn: result.fdn });
          } catch (error) {
            const current = inDataStore(dataStore, () => byId('sales', saleId));
            results.push({ saleId, status: current?.efris_status || 'failed', error: String(error.message || error).slice(0, 500) });
          }
        }
        return json(req, res, 200, { results });
      }
      if (route === '/api/purchase-import-drafts') {
        assertCanPurchase(auth, 'save or resume purchase import progress');
        if (req.method === 'GET') {
          const id = url.searchParams.get('id');
          if (id) {
            const draft = byId('purchase_import_drafts', id);
            if (!draft || draft.owner_id !== auth.id) fail('That saved import draft is no longer available.');
            if (draft.status === 'received') fail('This import draft has already been received and cannot be resumed.');
            return json(req, res, 200, { draft });
          }
          const drafts = rows('purchase_import_drafts')
            .filter((draft) => draft.owner_id === auth.id)
            .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
            .map(({ source_data_url: _sourceData, ...draft }) => draft);
          return json(req, res, 200, { drafts });
        }
        if (req.method === 'POST') {
          const body = await readBody(req, 160);
          if (body.action === 'delete') {
            const id = String(body.id || '');
            const draft = byId('purchase_import_drafts', id);
            if (!draft || draft.owner_id !== auth.id) fail('That saved import draft is no longer available.');
            tx(() => { remove([keyOf('purchase_import_drafts', id)]); audit(auth, 'purchase_import_draft_deleted', 'purchase_import_draft', id, { title: draft.title }); });
            return json(req, res, 200, { ok: true });
          }
          const incoming = body.draft;
          if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming) || !incoming.state || typeof incoming.state !== 'object' || Array.isArray(incoming.state)) fail('The import progress is incomplete and could not be saved.');
          if (!Array.isArray(incoming.state.rows) || incoming.state.rows.length > 10000) fail('The import draft must contain no more than 10,000 rows.');
          const sourceSize = Number(incoming.source_size);
          if (!Number.isFinite(sourceSize) || sourceSize < 0 || sourceSize > 100 * 1024 * 1024) fail('The original invoice file must be 100 MB or smaller to save with import progress.');
          const sourceDataUrl = String(incoming.source_data_url || '');
          if (!/^data:[^,]*;base64,[A-Za-z0-9+/=]*$/.test(sourceDataUrl) || sourceDataUrl.length > 140 * 1024 * 1024) fail('The original invoice file is missing or too large to save with import progress.');
          const requestedId = incoming.id ? String(incoming.id) : '';
          const id = requestedId || uuid();
          const existing = requestedId ? byId('purchase_import_drafts', requestedId) : null;
          if (requestedId && (!existing || existing.owner_id !== auth.id)) fail('That saved import draft is no longer available.');
          if (existing?.status === 'received') fail('This import draft has already been received and cannot be changed or resumed.');
          const priorReceivedRows = existing?.state?.received_rows && typeof existing.state.received_rows === 'object' ? existing.state.received_rows : {};
          let state = { ...incoming.state };
          if (Object.prototype.hasOwnProperty.call(incoming.state, 'received_rows') || Object.keys(priorReceivedRows).length) {
            state.received_rows = { ...priorReceivedRows };
          }
          if (Object.keys(priorReceivedRows).length) {
            if (incoming.state.rows.length !== (existing.state.rows || []).length) fail('An import with received rows cannot change its number of source rows.');
            const rows = [...incoming.state.rows];
            const matchedProductIds = { ...(incoming.state.matched_product_ids || {}) };
            const matchedRows = new Set((incoming.state.matched_rows || []).map(Number));
            for (const [indexText, purchaseId] of Object.entries(priorReceivedRows)) {
              const index = Number(indexText);
              rows[index] = existing.state.rows[index];
              matchedProductIds[index] = existing.state.matched_product_ids?.[index];
              matchedRows.add(index);
              if (!purchaseId) fail('A received import row is missing its purchase reference.');
            }
            state = {
              ...state,
              rows,
              matched_product_ids: matchedProductIds,
              matched_rows: [...matchedRows],
              received_rows: { ...priorReceivedRows },
            };
          }
          const title = String(incoming.title || incoming.source_name || 'Purchase import').trim().slice(0, 200) || 'Purchase import';
          const saved = {
            id,
            owner_id: auth.id,
            title,
            source_name: String(incoming.source_name || 'purchase-import').slice(0, 255),
            source_type: String(incoming.source_type || 'application/octet-stream').slice(0, 120),
            source_size: sourceSize,
            source_last_modified: Math.max(0, Number(incoming.source_last_modified) || 0),
            source_data_url: sourceDataUrl,
            state,
            row_count: state.rows.length,
            status: existing?.status || 'open',
            created_at: existing?.created_at || now(),
            updated_at: now(),
          };
          tx(() => { put('purchase_import_drafts', [saved]); audit(auth, 'purchase_import_draft_saved', 'purchase_import_draft', id, { title, rows: saved.row_count }); });
          return json(req, res, 200, { draft: saved });
        }
        return json(req, res, 405, { error: 'GET or POST required.' });
      }
      if (route === '/api/query' && req.method === 'POST') {
        const body = await readBody(req);
        if (mismatch && body.action && body.action !== 'select') return json(req, res, 403, mismatch);
        try { return json(req, res, 200, { data: runQuery(auth, body), error: null }); }
        catch (e) { if (!(e instanceof UserError)) console.error('Query failed:', e); return json(req, res, 200, { data: null, error: { message: e.message || String(e) } }); }
      }
      if (route === '/api/rpc' && req.method === 'POST') {
        const body = await readBody(req);
        if (mismatch && !READ_RPCS.has(String(body.name || ''))) return json(req, res, 403, mismatch);
        try {
          const rpcName = String(body.name || '');
          const value = tx(() => rpc(auth, rpcName, body.args || {}));
          return json(req, res, 200, { data: value ?? null, error: null });
        }
        catch (e) { if (!(e instanceof UserError)) console.error('Operation failed:', e); return json(req, res, 200, { data: null, error: { message: e.message || String(e) } }); }
      }
      if (route === '/api/system/restore-sleep' && req.method === 'POST') {
        assertAdminCan(auth, 'admin_network');
        if (process.platform !== 'win32') fail('Only available on Windows.');
        const r = await keepAwake.restoreSleep(ROOT);
        return json(req, res, 200, { ok: true, ...r });
      }
      if (route === '/api/system/setup-auto-start' && req.method === 'POST') {
        assertAdminCan(auth, 'admin_network');
        if (!isLocalRequest(req)) fail('Do this on the main computer itself.');
        const r = await keepAwake.runSetup(ROOT);
        return json(req, res, 200, { ok: true, ...r });
      }
      if (route === '/api/update/progress' && req.method === 'GET') {
        const job = updater.status();
        const active = job.state === 'running' || job.state === 'restarting';
        const steps = new Set(['Back up database', 'Prepare libraries', 'Type check', 'Business self-test', 'Build', 'Back up current program', 'Install new files', 'Restart']);
        return json(req, res, 200, { active, restarting: job.state === 'restarting', step: steps.has(job.step) ? job.step : '' });
      }
      if (route.startsWith('/api/update/')) {
        assertOwnerArea(auth, 'updates');
        if (route === '/api/update/status' && req.method === 'GET') return json(req, res, 200, { ...updater.status(), files: updater.list(), rollbacks: updater.rollbacks(), finder: finder.status(), updateUrl: retailSettings().update_url || '' });
        if (route === '/api/update/scan' && req.method === 'POST') { const r = await finder.scan(); return json(req, res, 200, { ...r, files: updater.list() }); }
        if (route === '/api/update/upload' && req.method === 'POST') return json(req, res, 200, await updater.saveUpload(req, url.searchParams.get('name')).catch((e) => fail(e.message)));
        const body = await readBody(req);
        const wrap = async (fn) => { try { return json(req, res, 200, { data: await fn(), error: null }); } catch (e) { return json(req, res, 200, { data: null, error: { message: e.message } }); } };
        if (route === '/api/update/inspect' && req.method === 'POST') return wrap(() => updater.inspect(body.name));
        if (route === '/api/update/install' && req.method === 'POST') { tx(() => audit(auth, 'update_install', 'system', null, { file: body.name })); return wrap(() => updater.install(body.name)); }
        if (route === '/api/update/rollback' && req.method === 'POST') { tx(() => audit(auth, 'update_rollback', 'system', null, { id: body.id || 'latest' })); return wrap(() => updater.rollback(body.id)); }
        if (route === '/api/update/delete' && req.method === 'POST') return wrap(() => updater.removeFile(body.name));
        return json(req, res, 404, { error: 'Unknown update action.' });
      }
      if (route === '/api/status' && req.method === 'GET') {
        const counts = tableCounts();
        const backups = fs.existsSync(S.backupDir) ? fs.readdirSync(S.backupDir).filter((f) => f.endsWith('.json')).sort() : [];
        return json(req, res, 200, { mode: S.name, recordCount: Object.values(counts).reduce((a, b) => a + b, 0), tables: Object.keys(counts).length, database: isAdmin(auth) ? S.dbFile : 'Central database on the pharmacy host computer', backupFolder: isAdmin(auth) ? (chosenBackupDir(S) || S.backupDir) : null, lastBackup: backups.filter((f) => f.startsWith('pharmacy-manager-')).pop() || null, backupCount: backups.length, businessDate: today(), backupTime: backupTime(), lastAutoBackup: S.lastAutoBackup });
      }
      if (route === '/api/security/status' && req.method === 'GET') {
        assertOwner(auth, 'view security monitoring');
        const pharmacy = settings();
        securityMonitor.setInstallationName(pharmacy.pharmacy_name || pharmacy.app_name || '');
        securityMonitor.setNotificationsEnabled(pharmacy.security_notifications_enabled !== false);
        const mismatches = securityMonitor.scanIntegrity();
        void securityMonitor.flush().catch((error) => console.warn('Security notification queue flush failed:', error.message));
        void securityMonitor.heartbeat().catch((error) => console.warn('Security heartbeat failed:', error.message));
        return json(req, res, 200, { ...securityMonitor.status(), integrityIssues: mismatches });
      }
      if (route === '/api/security/events' && req.method === 'GET') {
        assertOwner(auth, 'view security events');
        return json(req, res, 200, { events: securityMonitor.readQueue().slice(-100) });
      }
      if (route === '/api/audit/clear' && req.method === 'POST') {
        assertAdminCan(auth, 'admin_audit');
        const body = await readBody(req).catch(() => ({}));
        const confirm = String(body?.confirm || '').trim().toUpperCase();
        if (confirm !== 'CLEAR AUDIT TRAIL') fail('Type CLEAR AUDIT TRAIL to confirm.');
        tx(() => {
          const rows = list('audit_log');
          for (const row of rows) del('audit_log', row.id);
          put('audit_log', { id: uuid(), user_id: auth.id, action: 'delete_audit_trail', entity: 'audit_log', entity_id: null, details: { cleared: rows.length, at: now() }, created_at: now() });
        });
        return json(req, res, 200, { ok: true });
      }
      if (route === '/api/backup/export' && req.method === 'GET') { assertAdminCan(auth, 'admin_backups'); return json(req, res, 200, { backup: { product: 'Pharmacy Manager Offline Backup', version: 1, exported_at: now(), records: allRecords().filter((r) => r.table !== 'till_devices') } }); }
      if (route === '/api/backup/import' && req.method === 'POST') { assertAdminCan(auth, 'admin_backups'); const body = await readBody(req, 400); return json(req, res, 200, { ok: true, ...importBackup(auth, body.backup) }); }
      if (route === '/api/backup/list' && req.method === 'GET') {
        assertAdminCan(auth, 'admin_backups');
        const seen = new Set(); const files = [];
        for (const dir of backupDirs(S)) {
          let names = []; try { names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : []; } catch { names = []; }
          for (const name of names) { if (seen.has(name)) continue; seen.add(name); try { const st = fs.statSync(path.join(dir, name)); files.push({ name, size: st.size, modified: st.mtime.toISOString(), kind: name.startsWith('pharmacy-manager-') ? 'daily' : 'safety', folder: dir }); } catch { /* skip */ } }
        }
        files.sort((a, b) => b.modified.localeCompare(a.modified));
        return json(req, res, 200, { files, folder: chosenBackupDir(S) || S.backupDir });
      }
      if (route === '/api/backup/settings' && req.method === 'GET') {
        assertAdminCan(auth, 'admin_backups');
        const times = backupTimes();
        return json(req, res, 200, { time: times[0] || '20:00', time2: times[1] || '', folder: backupFolderSetting() || null, effectiveFolder: chosenBackupDir(S) || S.backupDir, defaultFolder: S.backupDir, last: S.lastAutoBackup, now: clockNow(), lastEvent: backupEventSeq });
      }
      if (route === '/api/backup/settings' && req.method === 'POST') {
        const body = await readBody(req);
        if ('time' in body || 'time2' in body) {
          assertAdminCan(auth, 'admin_backups');
          const t = normalizeBackupTime(body.time, backupTime());
          const t2raw = String(body.time2 ?? '').trim();
          const t2 = t2raw ? normalizeBackupTime(t2raw, '') : '';
          if ('time' in body && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(body.time || ''))) fail('Choose a time such as 20:00.');
          if (t2raw && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t2raw)) fail('Choose a valid second backup time.');
          const prev = S; S = RETAIL;
          try { tx(() => { put('settings', { ...byId('settings', 1), backup_time: t, backup_time_2: t2 || null }); audit(auth, 'backup_time', 'system', null, { time: t, time2: t2 || null }); }); } finally { S = prev; }
        }
        const out = 'folder' in body ? setBackupFolder(auth, body.folder) : { folder: backupFolderSetting() || null };
        const times = backupTimes();
        return json(req, res, 200, { ok: true, time: times[0] || '20:00', time2: times[1] || '', ...out, effectiveFolder: chosenBackupDir(S) || S.backupDir });
      }
      if (route === '/api/backup/browse' && req.method === 'GET') { assertAdminCan(auth, 'admin_backups'); return json(req, res, 200, browseFolders(url.searchParams.get('path'))); }
      if (route === '/api/backup/run' && req.method === 'POST') {
        assertAdminCan(auth, 'admin_backups');
        const hhmm = clockNow().replace(':', '');
        backupEvent('started', S, `${S === RETAIL ? 'Retail' : 'Wholesale'} backup started (requested by ${auth.profile.full_name || auth.profile.email}).`);
        const target = writeAutoBackup(`pharmacy-manager-${today()}-manual-${hhmm}.json`, 'backup now', S);
        if (!target) fail('A backup was already saved this minute, or the backup could not be saved. Try again in a minute.');
        return json(req, res, 200, { ok: true, file: target });
      }
      if ((route === '/api/backup/events' || route === '/api/notices') && req.method === 'GET') {
        const since = Number(url.searchParams.get('since') || 0);
        const backups = adminCan(auth, 'admin_backups'); const stock = tableVisible(auth, 'products');
        return json(req, res, 200, { events: backupEvents.filter((e) => e.id > since && ((e.audience === 'backups' && backups) || (e.audience === 'stock' && stock && route === '/api/notices'))), last: backupEventSeq });
      }
      if (route === '/api/backup/restore-file' && req.method === 'POST') {
        assertAdminCan(auth, 'admin_backups');
        const body = await readBody(req);
        const name = path.basename(String(body.name || ''));
        const file = backupDirs(S).map((d) => path.join(d, name)).find((f) => fs.existsSync(f)) || path.join(S.backupDir, name);
        if (!name.endsWith('.json') || !fs.existsSync(file)) fail('That backup file was not found.');
        let parsed; try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { fail('That backup file is damaged and cannot be read.'); }
        return json(req, res, 200, { ok: true, ...importBackup(auth, parsed), from: name });
      }
      return json(req, res, 404, { error: 'API endpoint not found.' });
    }
    // Keep the installable-app manifest name fixed to the product name.
    if (route === '/manifest.webmanifest') {
      let m = {}; try { m = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.webmanifest'), 'utf8')); } catch { /* use defaults */ }
      const name = appName();
      const body = Buffer.from(JSON.stringify({ ...m, name, short_name: name }));
      res.writeHead(200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache', 'Content-Length': body.length });
      return res.end(body);
    }
    let relative;
    try { relative = decodeURIComponent(route === '/' ? '/index.html' : route); } catch { relative = '/index.html'; }
    const file = path.resolve(DIST, '.' + relative);
    if (!file.startsWith(DIST + path.sep) && file !== path.join(DIST, 'index.html')) return json(req, res, 403, { error: 'Forbidden' });
    let target = file;
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) target = path.join(DIST, 'index.html');
    if (!fs.existsSync(target)) return json(req, res, 503, { error: 'Application build is missing. Run the installer again.' });
    // The page carries the running version, so open windows notice an update and reload themselves.
    if (path.basename(target) === 'index.html') {
      const html = fs.readFileSync(target, 'utf8').replace('<head>', `<head><meta name="pm-version" content="${String(deploymentVersion).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}">`);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(html);
    }
    const hashed = /[-.][A-Za-z0-9_-]{8,}\.(js|css|woff2|png|svg|mjs)$/.test(target) && target.includes(`${path.sep}assets${path.sep}`);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream', 'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(target).pipe(res);
  } catch (e) {
    const known = e instanceof UserError;
    if (!known) console.error('Request failed:', e);
    const status = !known ? 500 : /administrator|not permitted|Only /i.test(e.message || '') ? 403 : 400;
    json(req, res, status, { error: known ? e.message : 'The pharmacy server hit an unexpected error. Details were written to the server log.' });
  }
}

/* ------------------------------------------------------------------ hosted tenant engine */

/* The legacy engine keeps its stores and sessions in module-level variables. Hosted
 * tenant requests are therefore serialized through one queue: each request hydrates the
 * signed-in tenant's records into memory, runs the real engine, and commits its queued
 * changes through RLS before the response is sent. Nothing stays in memory for the next
 * tenant, and nothing touches the local JSON files. */
let tenantQueue = Promise.resolve();
function withTenantMutex(task) {
  const run = tenantQueue.then(task, task);
  tenantQueue = run.then(() => undefined, () => undefined);
  return run;
}
function clearTenantStore(store) {
  store.tables.clear();
  store.revision = 0;
  store.pendingInventory = null;
}
function hydrateTenantRecords(rowList) {
  clearTenantStore(RETAIL);
  clearTenantStore(WHOLESALE);
  RETAIL.ready = true;
  WHOLESALE.ready = false;
  let skipped = 0;
  let hasWholesaleSettings = false;
  for (const row of rowList || []) {
    const rawTable = row?.record_type;
    const wholesaleRow = typeof rawTable === 'string' && rawTable.startsWith(WHOLESALE_RECORD_PREFIX);
    const table = wholesaleRow ? rawTable.slice(WHOLESALE_RECORD_PREFIX.length) : rawTable;
    if (!ALL_TABLES.has(table)) { skipped++; continue; }
    const store = wholesaleRow ? WHOLESALE : RETAIL;
    const recordId = String(row.record_id ?? '');
    if (!recordId) { skipped++; continue; }
    const data = row.data && typeof row.data === 'object' && !Array.isArray(row.data) ? { ...row.data } : null;
    if (!data) { skipped++; continue; }
    const id = table === 'settings' && /^\d+$/.test(recordId) ? Number(recordId) : recordId;
    if (data.id !== id) data.id = id;
    setRecord({ key: keyOf(table, id), table, id, data }, store);
    if (store === WHOLESALE && table === 'settings' && id === 1) hasWholesaleSettings = true;
  }
  WHOLESALE.ready = hasWholesaleSettings;
  if (skipped) console.warn(`Ignored ${skipped} unsupported tenant record(s) while opening the hosted store.`);
}
function ensureTenantOwnerIdentity(identity) {
  const id = identity.membershipId;
  const email = identity.ownerEmail || '';
  const username = String(identity.ownerUsername || '').trim() || email.split('@')[0] || 'owner';
  const displayName = identity.ownerName || 'Pharmacy Owner';
  let user = byId('local_users', id);
  if (!user) {
    const salt = crypto.randomBytes(16).toString('hex');
    user = { id, email, username, password_hash: hashPassword(crypto.randomBytes(32).toString('hex'), salt), password_salt: salt, created_at: now() };
    tx(() => put('local_users', user));
  } else if ((email && user.email !== email) || user.username !== username) {
    user = { ...user, email: email || user.email, username };
    tx(() => put('local_users', user));
  }
  let profile = byId('profiles', id);
  if (!profile) {
    profile = { id, email, username, full_name: displayName, role: 'admin', active: true, is_owner: true, dispenser_permissions: {}, admin_permissions: {}, created_at: now() };
    tx(() => put('profiles', profile));
  } else {
    const patch = {};
    if (profile.email !== email) patch.email = email;
    if (profile.username !== username) patch.username = username;
    if (profile.role !== 'admin') patch.role = 'admin';
    if (profile.is_owner !== true) patch.is_owner = true;
    if (profile.active !== true) patch.active = true;
    if (Object.keys(patch).length) { profile = { ...profile, ...patch }; tx(() => put('profiles', profile)); }
  }
  const otherOwners = rows('profiles').filter((entry) => entry.id !== id && entry.is_owner === true);
  if (otherOwners.length) tx(() => put('profiles', otherOwners.map((entry) => ({ ...entry, is_owner: false }))));
}
function ensureTenantSettings(identity) {
  ensureSeed();
  const cfg = byId('settings', 1) || {};
  const patch = {};
  if (cfg.pharmacy_id !== identity.tenantPharmacyId) patch.pharmacy_id = identity.tenantPharmacyId;
  if (!cfg.pharmacy_name || cfg.pharmacy_name === 'My Pharmacy') patch.pharmacy_name = identity.tenantName;
  if (cfg.app_name !== DEFAULT_APP_NAME) patch.app_name = DEFAULT_APP_NAME;
  if (Object.keys(patch).length) tx(() => put('settings', { ...cfg, ...patch }));
}
async function hydrateTenant(identity) {
  const rows = await tenantRecordStore.loadAll({ tenantId: identity.tenantId, userId: identity.membershipId });
  hydrateTenantRecords(rows);
  ensureSeed();
  if (identity.isOwner) ensureTenantOwnerIdentity(identity);
  migrate();
  if (identity.isOwner) ensureTenantSettings(identity);
}
async function runTenantEngineRequest(req, res, identity) {
  return withTenantMutex(async () => {
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const context = { identity, token: bearer, changes: new Map(), response: null, capture: true };
    tenantContext = context;
    try {
      S = RETAIL;
      await hydrateTenant(identity);
      await handleRequest(req, res);
      if (!context.response) {
        if (!res.headersSent) writeJson(req, res, 500, { error: 'The hosted pharmacy server did not produce a response.' });
        return;
      }
      if (context.changes.size) {
        const puts = [];
        const dels = [];
        for (const change of context.changes.values()) {
          if (change.type === 'put') puts.push(change.rec);
          else dels.push(change.key);
        }
        try {
          await tenantRecordStore.applyChanges({ tenantId: identity.tenantId, userId: identity.membershipId }, { puts, dels });
        } catch (error) {
          console.error('Tenant record save failed:', error?.code || error?.message);
          if (!res.headersSent) writeJson(req, res, 503, { error: 'Your pharmacy data could not be saved. Nothing was changed; please try again.', code: 'tenant_save_failed' });
          return;
        }
      }
      if (!res.headersSent) writeJson(req, res, context.response.status, context.response.obj);
    } catch (error) {
      console.error('Tenant engine request failed:', error?.code || error?.message);
      if (!res.headersSent) writeJson(req, res, 503, { error: 'The hosted pharmacy storage could not complete this request. Please try again.', code: 'tenant_engine_failed' });
    } finally {
      tenantContext = null;
      S = RETAIL;
    }
  });
}
function isPublicHostedRoute(route) {
  // /api/auth/status stays outside: without an owner token the engine answers with the
  // hosted sign-in stub, and a signed-in owner gets the real pharmacy status.
  return route === '/api/health'
    || route.startsWith('/api/tenant-auth/')
    || route.startsWith('/api/platform/')
    || route.startsWith('/api/urs/')
    || route.startsWith('/api/tenant-business/');
}
async function routeRequest(req, res) {
  let route = '';
  try { route = new URL(req.url || '/', 'http://localhost').pathname; } catch { return handleRequest(req, res); }
  if (TENANT_SAAS_MODE && route.startsWith('/api/') && !isPublicHostedRoute(route)) {
    let identity = null;
    try {
      identity = await resolveTenantRequestIdentity(platformPool, req.headers);
    } catch (error) {
      if (error?.code === 'tenant_signin_required' || error?.code === 'tenant_storage_unconfigured') return handleRequest(req, res);
      const result = tenantRequestError(error);
      return writeJson(req, res, result.status, result.body);
    }
    if (identity) {
      if (!tenantRecordStore) return writeJson(req, res, 503, { error: 'Tenant PostgreSQL storage is not configured.', code: 'tenant_storage_unconfigured' });
      return runTenantEngineRequest(req, res, identity);
    }
  }
  return handleRequest(req, res);
}
const server = http.createServer((req, res) => {
  void routeRequest(req, res).catch((error) => {
    console.error('Request routing failed:', error?.message || error);
    if (!res.headersSent) writeJson(req, res, 500, { error: 'The pharmacy server hit an unexpected error.' });
  });
});

/* ------------------------------------------------------------------ start */

const updater = TENANT_SAAS_MODE
  ? {
      status: () => ({ state: 'idle', step: '', steps: [], log: [], error: null, file: null, from: null, to: null, current: appVersion, updatesFolder: '', files: [], rollbacks: [] }),
      list: () => [], rollbacks: () => [], currentVersion: () => appVersion,
      inspect: async () => { throw new Error('Updates are not available in the hosted app.'); },
      install: async () => { throw new Error('Updates are not available in the hosted app.'); },
      rollback: async () => { throw new Error('Updates are not available in the hosted app.'); },
      removeFile: () => { throw new Error('Updates are not available in the hosted app.'); },
      saveUpload: async () => { throw new Error('Updates are not available in the hosted app.'); },
    }
  : createUpdater({ root: ROOT, onBeforeRestart: { safetyCopy: (label) => { let first = null; eachStore((st) => { const t = safetyCopy(label, st); first = first || t; }); return first; }, flush: () => { compactAll(); saveSessions(); } }, pruneOnStartup: process.env.PHARMACY_SELFTEST !== '1' });
const finder = TENANT_SAAS_MODE
  ? { status: () => ({ at: null, found: [], error: null, searched: [], running: false, online: null }), start() {}, scan: async () => ({ found: [], searched: [], online: null }) }
  : createUpdateFinder({ updatesDir: path.join(ROOT, 'updates'), currentVersion: () => updater.currentVersion(), getSettings: () => retailSettings(), onFound: (name) => { void Promise.resolve().then(() => updater.inspect(name)).catch(() => undefined); } });
if (!TENANT_SAAS_MODE) {
  /*
   * Local host computer mode: load the JSON databases and start the background jobs that
   * belong to one pharmacy computer. Hosted SaaS mode uses PostgreSQL-backed tenant records,
   * which are hydrated per request, so none of these single-store/file jobs may run there.
   */
  openStore(RETAIL);
  // Wholesale data is opened at start when it exists (so its backups run), otherwise on first use.
  if (fs.existsSync(WHOLESALE.dbFile)) openStore(WHOLESALE);
  checkLowStock(true);
  loadSessions();
  startupBackup();
  setInterval(scheduledBackupTick, 60 * 1000).unref();
  keepAwake.start();
  keepAwake.autoRestoreSleep(ROOT, DATA_DIR);
  finder.start();
  securityMonitor.ensureBaseline?.();
  securityMonitor.setNotificationsEnabled(settings().security_notifications_enabled !== false);
  securityMonitor.scanIntegrity();
  void securityMonitor.flush().catch((error) => console.warn('Security notification queue flush failed:', error.message));
  void securityMonitor.heartbeat().catch((error) => console.warn('Security heartbeat failed:', error.message));
  setInterval(() => {
    securityMonitor.setNotificationsEnabled(settings().security_notifications_enabled !== false);
    try { securityMonitor.scanIntegrity(); }
    catch (error) { console.error('Security integrity scan failed:', error.message); }
  }, 10 * 60 * 1000).unref();
  setInterval(() => {
    securityMonitor.setNotificationsEnabled(settings().security_notifications_enabled !== false);
    void securityMonitor.flush().catch((error) => console.warn('Security notification queue flush failed:', error.message));
    void securityMonitor.heartbeat().catch((error) => console.warn('Security heartbeat failed:', error.message));
  }, 60 * 1000).unref();
  setInterval(() => { if (sessionsDirty) saveSessions(); }, 5 * 60 * 1000).unref();
  setInterval(compactAll, 15 * 60 * 1000).unref();
} else if (platformPool) {
  // Hosted tenants: run each pharmacy's own twice-daily automatic backups.
  setTimeout(() => { void tenantBackupTick(); }, 15_000).unref?.();
  setInterval(() => { void tenantBackupTick(); }, 60 * 1000).unref?.();
}
const ARCHIVE_RETENTION_MS = 48 * 60 * 60 * 1000;
async function purgeExpiredArchives() {
  const cutoff = Date.now() - ARCHIVE_RETENTION_MS;
  if (!TENANT_SAAS_MODE) {
    for (const store of [RETAIL, WHOLESALE]) {
      try {
        openStore(store);
        const prev = S; S = store;
        const expired = allRecords().filter((r) => r?.data?.archived_at && Date.parse(String(r.data.archived_at)) < cutoff);
        if (expired.length) tx(() => { for (const rec of expired) del(rec.table, rec.id); });
        S = prev;
      } catch (error) { console.error('Archive purge failed:', error?.message || error); }
    }
  }
  if (platformPool) {
    try {
      await platformPool.query(`DELETE FROM tenant_business_records WHERE (data->>'archived_at') IS NOT NULL AND (data->>'archived_at') <> '' AND ((data->>'archived_at')::timestamptz < now() - interval '48 hours')`);
    } catch (error) { console.error('Hosted archive purge failed:', error?.message || error); }
  }
}
setInterval(() => { void purgeExpiredArchives(); }, 60 * 60 * 1000).unref?.();
void purgeExpiredArchives();
const shutdown = () => { try { if (!TENANT_SAAS_MODE) { compactAll(); if (sessionsDirty) saveSessions(); } } catch (e) { console.error(e.message); } process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// An unexpected error is written to the log; the data is saved and the server stops with code 2
// so the supervisor (or the Windows start-at-boot task) starts it again.
process.on('uncaughtException', (e) => { console.error(`[${new Date().toISOString()}] Unexpected error:`, e?.stack || e); try { if (!TENANT_SAAS_MODE) compactAll(); } catch { /* ignore */ } process.exit(2); });
process.on('unhandledRejection', (e) => { console.error(`[${new Date().toISOString()}] Unhandled problem (server keeps running):`, e?.stack || e); });
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Is Pharmacy Manager already running?` : e.message); process.exit(1); });
server.listen(PORT, HOST, () => {
  console.log(TENANT_SAAS_MODE
    ? `Pharmacy Manager hosted server listening on http://${HOST}:${PORT}; tenant storage: PostgreSQL`
    : `Pharmacy Manager central server listening on http://${HOST}:${PORT}; database: ${RETAIL.dbFile}`);
  if (!TENANT_SAAS_MODE) recoverEfrisQueue();
});
