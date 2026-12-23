/*
 * Keep selling when the main computer is off, asleep or unreachable.
 *
 * While the server is reachable, every till keeps a recent copy of what it needs to sell
 * (products, sellable batches, categories, customers, receipt settings). If the server
 * stops answering, the POS switches to that copy: sales are saved on this device in a
 * queue, stock in the copy is reduced so the same packet is not sold twice from this till,
 * and receipts get an OFF-… number. As soon as the main computer answers again the queue
 * is sent automatically (each sale once, with its original time) and the copy is refreshed.
 *
 * Limits: a browser tab that is already open keeps working; opening the system fresh on a
 * device while the main computer is off only works where the browser kept the app offline
 * (installed app / main computer). Only the Point of Sale works offline.
 */
import { apiRequest, localDb } from '@/lib/local-db';
import { getMode, type Mode } from '@/lib/mode';
import type { Batch, Category, Customer, Product, Profile, Settings } from '@/lib/types';
import { readLocalJson, writeLocalJson, writeLocalJsonRequired } from '@/lib/offlineStorage';

export type OfflineSnapshot = {
  generated_at: string; business_date: string; revision?: number;
  products: Product[]; batches: Batch[]; categories: Category[];
  customers: (Customer & { outstanding?: number })[];
  settings: Partial<Settings>; profile: Profile;
};
export type QueuedSale = {
  offline_id: string; offline_ref: string; created_at: string;
  args: Record<string, any>; total: number; summary: string;
  attempts: number; last_error?: string | null; user_id: string;
  /** 'sale' (default) or a customer debt 'payment' taken offline. */
  kind?: 'sale' | 'payment';
  /** The printed receipt, so it can be reprinted from this device until it is sent. */
  receipt?: unknown;
};

/* Retail and Wholesale each keep their own copy and queue on this device. */
const sfx = (m: Mode) => (m === 'wholesale' ? '-wholesale' : '');
const snapKey = (m: Mode = getMode()) => `pm-offline-snapshot-v1${sfx(m)}`;
const queueKey = (m: Mode = getMode()) => `pm-offline-queue-v1${sfx(m)}`;
export const OFFLINE_EVENT = 'pharmacy-offline-changed';

const read = <T,>(key: string): T | null => readLocalJson<T>(key);
const write = (key: string, value: unknown) => writeLocalJson(key, value);
const emit = () => { try { window.dispatchEvent(new Event(OFFLINE_EVENT)); } catch { /* ignore */ } };

/* ---------------- connection state ---------------- */
let online = true;
let lastChecked = 0;
let timer: number | null = null;
let syncing = false;

export const isServerOnline = () => online;
export const isUnreachableError = (message?: string | null) => !!message && /cannot reach the pharmacy server|failed to fetch|networkerror|load failed/i.test(message);

async function ping(): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = window.setTimeout(() => ctrl.abort(), 4000);
    const r = await fetch('/api/health', { cache: 'no-store', signal: ctrl.signal });
    window.clearTimeout(t);
    return r.ok;
  } catch { return false; }
}
export async function checkConnection(): Promise<boolean> {
  const ok = await ping();
  lastChecked = Date.now();
  if (ok !== online) {
    online = ok; emit();
    if (ok) { void syncQueue(); void refreshSnapshot(); }
  }
  return ok;
}
/** Marks the server as unreachable right away (a request just failed). */
export function noteUnreachable() { if (online) { online = false; emit(); } schedule(); }
function schedule() {
  if (timer !== null) window.clearTimeout(timer);
  // Check often while offline so sales are sent within seconds of the main computer coming back.
  timer = window.setTimeout(async () => { await checkConnection(); schedule(); }, online ? 30000 : 5000);
}
export function startConnectionMonitor() {
  if (typeof window === 'undefined' || timer !== null) return;
  schedule();
  window.addEventListener('online', () => void checkConnection());
  window.addEventListener('focus', () => { if (Date.now() - lastChecked > 10000) void checkConnection(); });
  if (pendingSales('retail').length || pendingSales('wholesale').length) void checkConnection().then((ok) => { if (ok) void syncQueue(); });
  // Retry waiting records quietly while the connection is up; failures keep their
  // stored reason and are retried again later without interrupting the user.
  window.setInterval(() => {
    if (online && (pendingSales('retail').length || pendingSales('wholesale').length)) void syncQueue();
  }, 60000);
}

/* ---------------- catalogue copy ---------------- */
export const getSnapshot = () => read<OfflineSnapshot>(snapKey());
export async function refreshSnapshot(): Promise<OfflineSnapshot | null> {
  const { data, error } = await localDb.rpc('offline_snapshot');
  if (error || !data) { if (isUnreachableError(error?.message)) noteUnreachable(); return null; }
  const snap = data as OfflineSnapshot;
  // Sales still waiting to be sent are not in the server's stock yet: keep them deducted.
  applyQueuedStock(snap);
  if (!write(snapKey(), snap)) {
    // Too big for this browser's storage: keep products and stock, drop optional extras.
    write(snapKey(), { ...snap, customers: snap.customers.slice(0, 2000), settings: { ...snap.settings, logo_data_url: undefined } as Partial<Settings> });
  }
  return snap;
}
function applyQueuedStock(snap: OfflineSnapshot) {
  const left = new Map(snap.batches.map((b) => [b.id, b]));
  const cust = new Map((snap.customers || []).map((c) => [c.id, c]));
  for (const q of pendingSales()) {
    if (q.kind === 'payment') { const c = cust.get(q.args.p_customer_id); if (c) c.outstanding = Math.max(0, Number(c.outstanding || 0) - Number(q.args.p_amount || 0)); continue; }
    for (const l of q.args.p_lines || []) { const b = left.get(l.batch_id); if (b) b.quantity_base = Math.max(0, Number(b.quantity_base) - Number(l.quantity_base || 0)); }
    if (q.args.p_customer_id) { const c = cust.get(q.args.p_customer_id); if (c) c.outstanding = Number(c.outstanding || 0) + Math.max(0, q.total - (q.args.p_payments || []).reduce((t: number, p: any) => t + Number(p.amount || 0), 0)); }
  }
  snap.batches = snap.batches.filter((b) => Number(b.quantity_base) > 0);
}

/* ---------------- offline sales queue ---------------- */
/** Changes the receipt wording of a sale still waiting on this device (customer details, notes…). */
export function updateQueuedSale(offlineId: string, patch: Record<string, any>) {
  const q = pendingSales(); const i = q.findIndex((x) => x.offline_id === offlineId);
  if (i < 0) return false;
  q[i] = { ...q[i], args: { ...q[i].args, ...patch } }; return saveQueue(q);
}
export const pendingSales = (m: Mode = getMode()) => read<QueuedSale[]>(queueKey(m)) || [];
const saveQueue = (q: QueuedSale[], m: Mode = getMode()) => {
  if (!write(queueKey(m), q)) return false;
  emit();
  return true;
};
const rand = (n: number) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map((x) => x.toString(36).padStart(2, '0')).join('').toUpperCase().slice(0, n * 2); };

/** Saves a sale on this device. Returns the receipt number to print. */
export function queueOfflineSale(args: Record<string, any>, info: { total: number; summary: string; userId: string; receipt?: unknown }, offlineId?: string): QueuedSale {
  const item: QueuedSale = { offline_id: offlineId || `off-${Date.now().toString(36)}-${rand(6)}`, offline_ref: `OFF-${rand(3).slice(0, 6)}`, created_at: new Date().toISOString(), args, total: info.total, summary: info.summary, attempts: 0, user_id: info.userId, kind: 'sale', receipt: info.receipt };
  const q = pendingSales(); q.push(item);
  writeLocalJsonRequired(queueKey(), q, 'This device could not save the offline sale. The sale was not completed; keep this screen open, reconnect or free browser storage, then retry.');
  emit();
  // Reduce stock in the local copy so this till does not sell the same packet twice.
  const snap = getSnapshot();
  if (snap) {
    for (const l of args.p_lines || []) { const b = snap.batches.find((x) => x.id === l.batch_id); if (b) b.quantity_base = Math.max(0, Number(b.quantity_base) - Number(l.quantity_base || 0)); }
    snap.batches = snap.batches.filter((b) => Number(b.quantity_base) > 0);
    if (args.p_customer_id) { const c = snap.customers.find((x) => x.id === args.p_customer_id); if (c) c.outstanding = Number(c.outstanding || 0) + Math.max(0, info.total - (args.p_payments || []).reduce((s: number, p: any) => s + Number(p.amount || 0), 0)); }
    write(snapKey(), snap);
  }
  return item;
}

/** Keeps the printed receipt with a waiting sale, for reprinting on this device. */
export function attachReceipt(offlineId: string, receipt: unknown) {
  const q = pendingSales(); const i = q.findIndex((x) => x.offline_id === offlineId);
  if (i >= 0) { q[i] = { ...q[i], receipt }; saveQueue(q); }
}

/** Saves a customer debt payment taken while the main computer was off. */
export function queueOfflinePayment(args: { p_customer_id: string; p_amount: number; p_method: string; p_reference?: string; p_notes?: string }, info: { customerName: string; userId: string }): QueuedSale {
  const item: QueuedSale = { offline_id: `offp-${Date.now().toString(36)}-${rand(6)}`, offline_ref: `OFFP-${rand(3).slice(0, 6)}`, created_at: new Date().toISOString(), args, total: Number(args.p_amount), summary: `Payment from ${info.customerName}`, attempts: 0, user_id: info.userId, kind: 'payment' };
  const q = pendingSales(); q.push(item);
  writeLocalJsonRequired(queueKey(), q, 'This device could not save the offline payment. It was not recorded; reconnect or free browser storage, then retry.');
  emit();
  const snap = getSnapshot();
  if (snap) { const c = snap.customers.find((x) => x.id === args.p_customer_id); if (c) { c.outstanding = Math.max(0, Number(c.outstanding || 0) - Number(args.p_amount)); write(snapKey(), snap); } }
  return item;
}

/** Deletes a waiting sale from this device (it will not be recorded). */
export function discardQueued(offlineId: string) { return saveQueue(pendingSales().filter((x) => x.offline_id !== offlineId)); }

export type SyncResult = { sent: number; failed: number; warnings: string[] };
/** Sends waiting offline sales to the main computer. Safe to call repeatedly. */
export async function syncQueue(): Promise<SyncResult> {
  const result: SyncResult = { sent: 0, failed: 0, warnings: [] };
  if (syncing) return result;
  syncing = true;
  try {
    // Sales waiting in either mode are sent to that mode's data set.
    modes: for (const mode of ['retail', 'wholesale'] as Mode[]) for (const item of pendingSales(mode)) {
      let r;
      try { r = await apiRequest<{ data: any; error: { message: string } | null }>('/api/rpc', { name: item.kind === 'payment' ? 'sync_offline_customer_payment' : 'sync_offline_sale', args: { ...item.args, p_offline_id: item.offline_id, p_offline_ref: item.offline_ref, p_created_at: item.created_at } }, 'POST', mode); }
      catch (e) { if (isUnreachableError(e instanceof Error ? e.message : String(e))) { noteUnreachable(); break modes; } r = { data: null, error: { message: e instanceof Error ? e.message : String(e) } }; }
      const q = pendingSales(mode);
      const i = q.findIndex((x) => x.offline_id === item.offline_id);
      if (r.error || !r.data) {
        result.failed++;
        if (i >= 0) {
          q[i] = { ...q[i], attempts: q[i].attempts + 1, last_error: r.error?.message || 'Not recorded' };
          if (!saveQueue(q, mode)) result.warnings.push(`${item.offline_ref}: the sync error could not be saved on this device; the sale remains queued.`);
        }
        continue;
      }
      result.sent++;
      for (const w of r.data.sync_warnings || []) result.warnings.push(`${r.data.reference}: ${w}`);
      if (i >= 0) {
        q.splice(i, 1);
        if (!saveQueue(q, mode)) result.warnings.push(`${item.offline_ref}: recorded by the main computer but still queued here because local storage failed. It will retry safely.`);
      }
    }
  } finally { syncing = false; }
  if (result.sent || result.warnings.length) { emit(); window.dispatchEvent(new CustomEvent('pharmacy-offline-synced', { detail: result })); }
  return result;
}
