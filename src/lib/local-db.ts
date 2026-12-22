/*
 * Pharmacy Manager data client.
 * All records live in the central database on the pharmacy host computer.
 * Queries and transactions are executed by that server (scripts/central-server.mjs),
 * which applies staff permissions before returning any data. No cloud service is used.
 */
 
import { getMode, switchMode, type Mode } from '@/lib/mode';
import { serverConnectionError } from '@/lib/connectionError';
import { formatDisplayDate } from '@/lib/displayPreferences';

export type LocalError = { message: string; code?: string } | null;
export type LocalResult<T = any> = { data: T; error: LocalError };

const SESSION_KEY = 'pharmacy-manager-local-session';
const TOKEN_KEY = 'pharmacy-manager-central-session-token';
const DEVICE_KEY = 'pharmacy-manager-client-device-id';
const AUTH_CHANNEL_NAME = 'pharmacy-manager-auth-session';
export const AUTH_SESSION_STORAGE_KEYS = [SESSION_KEY, TOKEN_KEY] as const;
export const SESSION_EXPIRED_EVENT = 'pharmacy-session-expired';
let memoryDeviceId: string | null = null;
const memoryAuthStorage = new Map<string, string>();
const AUTH_TAB_ID = globalThis.crypto.randomUUID();
const TENANT_TOKEN_KEY = 'pharmacy-tenant-owner-session';
/** Storage key for the hosted owner session used by /tenant and the full app. */
export const TENANT_SESSION_STORAGE_KEY = TENANT_TOKEN_KEY;
export function tenantSessionToken(): string | null {
  try { return sessionStorage.getItem(TENANT_TOKEN_KEY); } catch { return null; }
}
export function setTenantSessionToken(token: string | null) {
  try { if (token) sessionStorage.setItem(TENANT_TOKEN_KEY, token); else sessionStorage.removeItem(TENANT_TOKEN_KEY); } catch { /* storage unavailable */ }
}
const authChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(AUTH_CHANNEL_NAME);
const pendingAuthShares = new Map<string, (shared: boolean) => void>();

function isAuthKey(key: string) { return key === SESSION_KEY || key === TOKEN_KEY; }
function readStorage(key: string): string | null {
  if (isAuthKey(key)) {
    let current: string | null = null;
    try {
      current = sessionStorage.getItem(key);
    } catch { /* use the in-memory session if browser storage is unavailable */ }
    if (current !== null) {
      memoryAuthStorage.set(key, current);
      return current;
    }
    const memoryValue = memoryAuthStorage.get(key);
    if (memoryValue) return memoryValue;
    let legacy: string | null = null;
    try { legacy = localStorage.getItem(key); } catch { /* no persistent-storage fallback */ }
    if (legacy === null) return null;
    memoryAuthStorage.set(key, legacy);
    try { sessionStorage.setItem(key, legacy); } catch { /* keep the in-memory session */ }
    try { localStorage.removeItem(key); } catch { /* legacy data will be migrated again if available */ }
    return legacy;
  }
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeStorage(key: string, value: string | null) {
  if (isAuthKey(key)) {
    if (value === null) memoryAuthStorage.delete(key);
    else memoryAuthStorage.set(key, value);
    try {
      if (value === null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, value);
    } catch { /* retain the tab-only in-memory session */ }
    try { localStorage.removeItem(key); } catch { /* auth is never intentionally persisted here */ }
    return;
  }
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
function broadcastSignOut(token?: string | null) {
  try { authChannel?.postMessage({ type: 'signout', token: token || null }); } catch { /* browser channel unavailable */ }
}
function requestSharedAuthSession(): Promise<boolean> {
  if (!authChannel || typeof window === 'undefined') return Promise.resolve(false);
  const requestId = globalThis.crypto.randomUUID();
  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => {
      pendingAuthShares.delete(requestId);
      resolve(false);
    }, 350);
    pendingAuthShares.set(requestId, (shared) => {
      window.clearTimeout(timeout);
      pendingAuthShares.delete(requestId);
      resolve(shared);
    });
    authChannel.postMessage({ type: 'request-session', requestId });
  });
}
if (authChannel) authChannel.onmessage = (event: MessageEvent) => {
  const message = event.data;
  if (!message || typeof message !== 'object') return;
  if (message.type === 'request-session' && typeof message.requestId === 'string') {
    const userId = readStorage(SESSION_KEY);
    const token = readStorage(TOKEN_KEY);
    if (userId && token) authChannel.postMessage({ type: 'shared-session', requestId: message.requestId, userId, token });
  } else if (message.type === 'shared-session' && typeof message.requestId === 'string'
    && typeof message.userId === 'string' && typeof message.token === 'string') {
    const resolve = pendingAuthShares.get(message.requestId);
    if (!resolve) return;
    writeStorage(SESSION_KEY, message.userId);
    writeStorage(TOKEN_KEY, message.token);
    resolve(true);
  } else if (message.type === 'signout') {
    const currentToken = readStorage(TOKEN_KEY);
    if (!message.token || currentToken === message.token) {
      writeStorage(SESSION_KEY, null);
      writeStorage(TOKEN_KEY, null);
      window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
    }
  }
};
export function closeLocalAuthTab() {
  const token = readStorage(TOKEN_KEY);
  const userId = readStorage(SESSION_KEY);
  const deviceId = readStorage(DEVICE_KEY);
  if (!token || !userId || !deviceId) return;
  const body = new Blob([JSON.stringify({ token, userId, deviceId, tabId: AUTH_TAB_ID })], { type: 'application/json' });
  try {
    if (navigator.sendBeacon('/api/auth/tab-close', body)) return;
  } catch { /* fall back to a keepalive fetch */ }
  void fetch('/api/auth/tab-close', { method: 'POST', body, keepalive: true, credentials: 'same-origin' }).catch(() => undefined);
}
export function clientDeviceId(): string {
  const saved = readStorage(DEVICE_KEY);
  if (saved && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved)) return saved;
  if (memoryDeviceId) return memoryDeviceId;
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  memoryDeviceId = id;
  writeStorage(DEVICE_KEY, id);
  return id;
}

const GET_RETRY_DELAYS_MS = [300, 900];
// Hosted deployments (HTTPS) can be waking up from a free-plan sleep, which takes
// much longer than a local restart, so wait patiently before reporting a failure.
const HOSTED_GET_RETRY_DELAYS_MS = [2000, 5000, 10000];
const getRetryDelays = () => (typeof window !== 'undefined' && window.location.protocol === 'https:' ? HOSTED_GET_RETRY_DELAYS_MS : GET_RETRY_DELAYS_MS);
function isTransientFetchFailure(error: unknown): boolean {
  const message = error instanceof Error ? `${error.message} ${String((error as Error & { cause?: unknown }).cause || '')}` : String(error || '');
  return /failed to fetch|fetch failed|networkerror|load failed|econnrefused|connection reset|socket hang up/i.test(message);
}
function retryDelay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function apiRequest<T = any>(path: string, body?: unknown, method?: string, mode?: Mode, keepalive = false): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Pharmacy-Mode': mode || getMode(), 'X-Pharmacy-Device-ID': clientDeviceId(), 'X-Pharmacy-Tab-ID': AUTH_TAB_ID };
  const tenantToken = tenantSessionToken();
  if (tenantToken) headers.Authorization = `Bearer ${tenantToken}`;
  const userId = readStorage(SESSION_KEY);
  const token = readStorage(TOKEN_KEY);
  if (userId) headers['X-Pharmacy-User-ID'] = userId;
  if (token) headers['X-Pharmacy-Session'] = token;
  const requestMethod = (method || (body === undefined ? 'GET' : 'POST')).toUpperCase();
  const retryDelays = getRetryDelays();
  let response: Response;
  for (let attempt = 0; ; attempt += 1) {
    try {
      response = await fetch(path, { method: requestMethod, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', keepalive });
    } catch (error) {
      if (requestMethod === 'GET' && attempt < retryDelays.length && isTransientFetchFailure(error)) {
        await retryDelay(retryDelays[attempt]);
        continue;
      }
      const hostname = typeof window === 'undefined' ? '' : window.location.hostname.toLowerCase();
      const localComputer = ['localhost', '127.0.0.1', '::1'].includes(hostname);
      const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
      const detail = error instanceof Error ? error.message : String(error || '');
      throw new Error(serverConnectionError(path, origin, detail, localComputer));
    }
    if (requestMethod === 'GET' && [502, 503, 504].includes(response.status) && attempt < retryDelays.length) {
      await retryDelay(retryDelays[attempt]);
      continue;
    }
    break;
  }
  const payload = await response.json().catch(() => ({}));
  if (response.status === 403 && payload?.code === 'device_blocked') {
    writeStorage(SESSION_KEY, null); writeStorage(TOKEN_KEY, null);
    broadcastSignOut(token);
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
  if (response.status === 401 && !path.startsWith('/api/auth/sign') && !path.startsWith('/api/tenant-auth/')) {
    if (tenantToken) setTenantSessionToken(null);
    writeStorage(SESSION_KEY, null); writeStorage(TOKEN_KEY, null);
    broadcastSignOut(token);
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
  // The main computer answered from the other side (Wholesale off, not allowed, or the system
  // is locked to Retail or Wholesale only): move this window there. Sync of offline sales passes
  // `mode` explicitly and is never switched.
  const used = response.headers.get('X-Pharmacy-Mode-Used');
  if (!mode && (used === 'retail' || used === 'wholesale') && used !== getMode()) {
    const note = response.headers.get('X-Pharmacy-Mode-Note');
    try { if (note) sessionStorage.setItem('pm-mode-msg', decodeURIComponent(note)); } catch { /* ignore */ }
    switchMode(used);
  }
  if (!response.ok) throw new Error(payload?.error || `Pharmacy server request failed (${response.status}).`);
  return payload as T;
}

/** The signed-in user id saved on this device (used to keep selling while the server is unreachable). */
export const storedUserId = () => readStorage(SESSION_KEY);
export const localAuthHeartbeat = () => apiRequest('/api/auth/session');

function normalizeError(error: unknown): LocalError {
  return { message: error instanceof Error ? error.message : String(error || 'The operation failed.') };
}

type Filter = { op: string; field: string; value: any };
class RemoteQuery implements PromiseLike<LocalResult<any>> {
  private action: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: any;
  private selection = '*';
  private filters: Filter[] = [];
  private orders: Array<{ field: string; ascending: boolean }> = [];
  private maxRows: number | null = null;
  private singleMode: 'single' | 'maybeSingle' | null = null;
  private returning = false;
  constructor(private table: string, private mode?: Mode) {}
  select(columns = '*'): this { this.selection = columns; this.returning = true; return this; }
  insert(values: any): this { this.action = 'insert'; this.payload = values; return this; }
  update(values: any): this { this.action = 'update'; this.payload = values; return this; }
  upsert(values: any): this { this.action = 'upsert'; this.payload = values; return this; }
  delete(): this { this.action = 'delete'; return this; }
  eq(field: string, value: any): this { this.filters.push({ op: 'eq', field, value }); return this; }
  neq(field: string, value: any): this { this.filters.push({ op: 'neq', field, value }); return this; }
  gt(field: string, value: any): this { this.filters.push({ op: 'gt', field, value }); return this; }
  gte(field: string, value: any): this { this.filters.push({ op: 'gte', field, value }); return this; }
  lt(field: string, value: any): this { this.filters.push({ op: 'lt', field, value }); return this; }
  lte(field: string, value: any): this { this.filters.push({ op: 'lte', field, value }); return this; }
  in(field: string, value: any[]): this { this.filters.push({ op: 'in', field, value }); return this; }
  is(field: string, value: any): this { this.filters.push({ op: 'is', field, value }); return this; }
  order(field: string, options: { ascending?: boolean } = {}): this { this.orders.push({ field, ascending: options.ascending !== false }); return this; }
  limit(value: number): this { this.maxRows = value; return this; }
  single(): Promise<LocalResult<any>> { this.singleMode = 'single'; return this.execute(); }
  maybeSingle(): Promise<LocalResult<any>> { this.singleMode = 'maybeSingle'; return this.execute(); }
  then<TResult1 = LocalResult<any>, TResult2 = never>(onfulfilled?: ((value: LocalResult<any>) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled || undefined, onrejected || undefined);
  }
  private async execute(): Promise<LocalResult<any>> {
    try {
      return await apiRequest<LocalResult<any>>('/api/query', {
        table: this.table, action: this.action, select: this.selection, filters: this.filters, orders: this.orders,
        limit: this.maxRows, single: this.singleMode, payload: this.payload, returning: this.returning,
      }, 'POST', this.mode);
    } catch (e) { return { data: null, error: normalizeError(e) }; }
  }
}

async function rpc(name: string, args: Record<string, any> = {}, mode?: Mode): Promise<LocalResult<any>> {
  try { return await apiRequest<LocalResult<any>>('/api/rpc', { name, args }, 'POST', mode); }
  catch (e) { return { data: null, error: normalizeError(e) }; }
}

export const localDb = {
  from(table: string, mode?: Mode) { return new RemoteQuery(table, mode); },
  rpc,
};

export interface PurchaseImportDraftRecord {
  id: string;
  title: string;
  source_name: string;
  source_type: string;
  source_size: number;
  source_last_modified: number;
  source_data_url?: string;
  state: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  row_count: number;
  status?: 'open' | 'partial' | 'received';
}

export const purchaseImportDrafts = {
  async list() {
    const result = await apiRequest<{ drafts: PurchaseImportDraftRecord[] }>('/api/purchase-import-drafts');
    return result.drafts;
  },
  async get(id: string) {
    const result = await apiRequest<{ draft: PurchaseImportDraftRecord }>(`/api/purchase-import-drafts?id=${encodeURIComponent(id)}`);
    return result.draft;
  },
  async save(draft: Partial<PurchaseImportDraftRecord>) {
    const result = await apiRequest<{ draft: PurchaseImportDraftRecord }>('/api/purchase-import-drafts', { draft }, 'POST');
    return result.draft;
  },
  async remove(id: string) {
    await apiRequest<{ ok: boolean }>('/api/purchase-import-drafts', { action: 'delete', id }, 'POST');
  },
};

export type BusinessDayInfo = { businessDate: string; businessTimeZone: string };
export async function fetchBusinessDayInfo(): Promise<BusinessDayInfo> {
  const status = await apiRequest<{ businessDate?: unknown; businessTimeZone?: unknown }>('/api/auth/status');
  if (typeof status.businessDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(status.businessDate) || typeof status.businessTimeZone !== 'string' || !status.businessTimeZone) {
    throw new Error('The pharmacy server did not provide a valid business date and time zone.');
  }
  try { new Intl.DateTimeFormat('en', { timeZone: status.businessTimeZone }); }
  catch { throw new Error(`The pharmacy server returned an invalid business time zone: ${status.businessTimeZone}`); }
  return { businessDate: status.businessDate, businessTimeZone: status.businessTimeZone };
}
export async function setupStatus(): Promise<{
  setupComplete: boolean;
  businessDate: string;
  businessTimeZone: string;
  pharmacyId: string;
  pharmacyName?: string;
  logoDataUrl?: string | null;
  hosted?: boolean;
  tenantSignInUrl?: string;
}> {
  return apiRequest('/api/auth/status');
}
export async function localSignUp(email: string, username: string, password: string, fullName: string) {
  const result = await apiRequest<{ user: { id: string; email: string; username: string }; token: string }>('/api/auth/signup', { email, username, password, fullName }, 'POST');
  writeStorage(SESSION_KEY, result.user.id); writeStorage(TOKEN_KEY, result.token); return result.user;
}
export async function localSignIn(pharmacyId: string, username: string, password: string) {
  const result = await apiRequest<{ user: { id: string; email: string; username: string }; token: string }>('/api/auth/signin', { pharmacyId, username, password }, 'POST');
  writeStorage(SESSION_KEY, result.user.id); writeStorage(TOKEN_KEY, result.token); return result.user;
}
export async function localGetSession() {
  // Hosted owner session: the /tenant bearer token is the session. The server resolves
  // the owner's pharmacy profile from it; no local staff session exists in hosted mode.
  if (tenantSessionToken()) {
    try {
      const result = await apiRequest<{ user: { id: string; email: string; username: string } | null; hosted?: boolean }>('/api/auth/session');
      if (!result.user) { setTenantSessionToken(null); return null; }
      return { user: result.user, hosted: result.hosted === true };
    } catch (e) {
      // A 401 has already cleared the expired owner session. Any other failure is
      // treated as temporary: keep the token and report the connection problem.
      if (tenantSessionToken()) throw e;
      return null;
    }
  }
  let id = readStorage(SESSION_KEY); let token = readStorage(TOKEN_KEY);
  if (!id || !token) {
    await requestSharedAuthSession();
    id = readStorage(SESSION_KEY); token = readStorage(TOKEN_KEY);
  }
  if (!id || !token) return null;
  try {
    const result = await apiRequest<{ user: { id: string; email: string; username: string } | null; hosted?: boolean }>('/api/auth/session');
    if (!result.user) { writeStorage(SESSION_KEY, null); writeStorage(TOKEN_KEY, null); return null; }
    return { user: result.user, hosted: result.hosted === true };
  } catch (e) {
    // Keep the session if the server is only temporarily unreachable.
    if (e instanceof Error && e.message.startsWith('Cannot reach')) throw e;
    writeStorage(SESSION_KEY, null); writeStorage(TOKEN_KEY, null); return null;
  }
}
export function localSignOut() {
  if (tenantSessionToken()) {
    void apiRequest('/api/tenant-auth/signout', {}, 'POST', undefined, true).catch(() => undefined);
    setTenantSessionToken(null);
    try { window.location.assign('/tenant'); } catch { /* navigation unavailable */ }
    return;
  }
  const token = readStorage(TOKEN_KEY);
  if (token) {
    void apiRequest('/api/auth/signout', {}, 'POST', undefined, true).catch(() => undefined);
    broadcastSignOut(token);
  }
  writeStorage(SESSION_KEY, null); writeStorage(TOKEN_KEY, null);
}
export async function getLocalProfile(id: string) {
  const { data } = await localDb.from('profiles').select('*').eq('id', id).maybeSingle();
  return data || null;
}

function downloadJson(obj: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export async function exportLocalBackup(): Promise<void> {
  const result = await apiRequest<{ backup: any }>('/api/backup/export');
  downloadJson(result.backup, `pharmacy-manager-backup-${todayKey()}.json`);
}
export async function importLocalBackup(file: File): Promise<{ imported: number }> {
  let parsed: unknown;
  try { parsed = JSON.parse(await file.text()); } catch { throw new Error('This file is not a valid Pharmacy Manager backup (it is not JSON).'); }
  return apiRequest('/api/backup/import', { backup: parsed }, 'POST');
}
/* Raw backup transfer used by src/lib/backup.ts (Excel and JSON backups). */
export type ServerBackupFile = { name: string; size: number; modified: string; kind: 'daily' | 'safety' };
export const fetchBackup = async () => (await apiRequest<{ backup: { product: string; version: number; exported_at: string; records: { key: string; table: string; data: Record<string, unknown> }[] } }>('/api/backup/export')).backup;
export const postBackup = (backup: unknown) => apiRequest<{ imported: number; safetyCopy: string }>('/api/backup/import', { backup }, 'POST');
export const listServerBackups = () => apiRequest<{ files: ServerBackupFile[]; folder: string }>('/api/backup/list');
export const restoreServerBackup = (name: string) => apiRequest<{ imported: number; from: string }>('/api/backup/restore-file', { name }, 'POST');
export async function localStorageStatus(): Promise<{ recordCount: number; tables: number; database: string; lastBackup: string | null; backupFolder: string | null; backupCount: number }> {
  return apiRequest('/api/status');
}

/* ---------- in-app updates (administrators) ---------- */
export type UpdateFile = { name: string; size: number; modified: string; inspected: UpdateInfo | null; newer?: boolean | null };
export type UpdateFinder = { at: string | null; found: { name: string; from: string }[]; error: string | null; searched: string[]; running?: boolean; online: { latest?: string; upToDate?: boolean; downloaded?: boolean; error?: string } | null };
export type UpdateInfo = { name: string; version: string; current: string; notes: string; dependenciesChanged: boolean; includesNodeModules: boolean; warning?: string; checkedAt: string };
export type UpdateStatus = { state: 'idle' | 'running' | 'restarting' | 'failed'; step: string; steps: { name: string; status: 'pending' | 'running' | 'done' | 'failed' }[]; log: string[]; error: string | null; file: string | null; from: string | null; to: string | null; current: string; updatesFolder: string; files: UpdateFile[]; rollbacks: { id: string; version: string; created: string }[]; finder?: UpdateFinder; updateUrl?: string };
export const scanForUpdates = () => apiRequest<UpdateFinder & { files: UpdateFile[] }>('/api/update/scan', {}, 'POST');
export const updateStatus = () => apiRequest<UpdateStatus>('/api/update/status');
export async function updateAction<T = unknown>(action: 'inspect' | 'install' | 'rollback' | 'delete', body: Record<string, unknown>): Promise<T> {
  const r = await apiRequest<LocalResult<T>>(`/api/update/${action}`, body, 'POST');
  if (r.error) throw new Error(r.error.message);
  return r.data;
}
export function uploadUpdate(file: File, onProgress?: (fraction: number) => void): Promise<{ name: string; size: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/update/upload?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('Content-Type', 'application/zip');
    const userId = readStorage(SESSION_KEY); const token = readStorage(TOKEN_KEY);
    xhr.setRequestHeader('X-Pharmacy-Device-ID', clientDeviceId());
    xhr.setRequestHeader('X-Pharmacy-Tab-ID', AUTH_TAB_ID);
    const tenantToken = tenantSessionToken();
    if (tenantToken) xhr.setRequestHeader('Authorization', `Bearer ${tenantToken}`);
    if (userId) xhr.setRequestHeader('X-Pharmacy-User-ID', userId);
    if (token) xhr.setRequestHeader('X-Pharmacy-Session', token);
    xhr.setRequestHeader('X-Pharmacy-Mode', getMode());
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      let payload: any = {}; try { payload = JSON.parse(xhr.responseText || '{}'); } catch { /* not JSON */ }
      if (xhr.status === 403 && payload?.code === 'device_blocked') {
        writeStorage(SESSION_KEY, null); writeStorage(TOKEN_KEY, null);
        window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(payload); else reject(new Error(payload?.error || `Upload failed (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error('The upload was interrupted. Check the connection to the main computer and try again.'));
    xhr.send(file);
  });
}
export async function serverVersion(): Promise<string | null> {
  try { const r = await fetch('/api/health', { cache: 'no-store' }); if (!r.ok) return null; return (await r.json()).version || null; } catch { return null; }
}

/* ---------- network & Tailscale VPN ---------- */
export type ClientAddress = { address: string; kind: 'this-computer' | 'tailscale' | 'lan' | 'other' };
export type NetworkInfo = {
  lan: { address: string; interface: string; virtual?: boolean; hotspot?: boolean; primary?: boolean }[]; primary?: string | null; preferred?: string | null;
  networkWarning?: string | null;
  secureUrl?: string | null; powerSetup?: { version: number; at: string | null; buttons: boolean; sleepRestored?: string | null } | null;
  tailscale: string[]; port: number; hostname?: string; client?: ClientAddress;
  keepAwake?: { active: boolean; platform: string; reason: string | null; since: string | null; modernStandby?: boolean | null };
  autoStart?: { supported: boolean; installed: boolean; status?: string | null; task?: string };
};
export const setupAutoStart = () => apiRequest<{ ok: boolean; elevated?: boolean }>('/api/system/setup-auto-start', {}, 'POST');
export const restoreSleep = () => apiRequest<{ ok: boolean; elevated?: boolean }>('/api/system/restore-sleep', {}, 'POST');
export type TailscaleDevice = { name: string; dnsName: string; os: string; ips: string[]; online: boolean; lastSeen: string | null; user: string | null };
export type TailscaleStatus = {
  installed: boolean;
  state: 'NotInstalled' | 'DetectionFailed' | 'CliUnavailable' | 'AccessDenied' | 'NotRunning' | 'NeedsLogin' | 'NeedsMachineAuth' | 'Starting' | 'Running' | 'Stopped' | 'NoState' | string;
  message?: string; platform: string; downloadUrl: string; version?: string | null;
  diagnostics?: { processArchitecture: string; candidatesChecked: number; executableSource: string | null; serviceCheck: string };
  tailnet?: string | null; user?: string | null; displayName?: string | null;
  self?: { name: string | null; dnsName: string | null; ips: string[]; online: boolean };
  peers?: TailscaleDevice[]; health?: string[];
  canTest: boolean; local: boolean; port: number; hostname: string; client: ClientAddress;
  secure?: { supported: boolean; active: boolean; url: string | null; expectedUrl?: string | null } | null;
};
export const networkInfo = () => apiRequest<NetworkInfo>('/api/network-info');
export type ClientDevice = { id: string; firstSeen: string; lastSeen: string; address: string; userAgent: string; user: string | null; blocked: boolean; blockedAt: string | null; blockedBy: string | null };
export const clientDevices = async () => (await apiRequest<{ devices: ClientDevice[] }>('/api/network/devices')).devices;
export const setClientDeviceBlocked = (deviceId: string, blocked: boolean) => apiRequest<{ ok: boolean; devices: ClientDevice[] }>('/api/network/devices/block', { deviceId, blocked }, 'POST');
export const tailscaleStatus = () => apiRequest<TailscaleStatus>('/api/tailscale/status');
export const tailscalePing = (ip: string) => apiRequest<{ reachable: boolean; message: string }>('/api/tailscale/ping', { ip }, 'POST');

/* ---------- formatting & dates (all dates are shown in the computer's local time, e.g. EAT) ---------- */
export function formatUGX(amount: number): string { const n = Number(amount); const rounded = Math.round(Number.isFinite(n) ? n : 0); return 'UGX ' + (Object.is(rounded, -0) ? 0 : rounded).toLocaleString('en-UG'); }
export function formatMoney(amount: number): string { const n = Number(amount); const rounded = Math.round(Number.isFinite(n) ? n : 0); return (Object.is(rounded, -0) ? 0 : rounded).toLocaleString('en-UG'); }
export function formatNumber(amount: number): string { const n = Number(amount); const finite = Number.isFinite(n) ? n : 0; return (Object.is(finite, -0) ? 0 : finite).toLocaleString('en-UG', { maximumFractionDigits: 2 }); }
export function formatDate(d: string | Date | null | undefined): string {
  if (!d) return '-';
  const date = typeof d === 'string' ? (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00`) : new Date(d)) : d;
  return Number.isNaN(date.getTime()) ? '-' : formatDisplayDate(date);
}
export function formatDateTime(d: string | Date | null | undefined): string {
  if (!d) return '-';
  const date = typeof d === 'string' ? new Date(d) : d;
  return Number.isNaN(date.getTime()) ? '-' : `${formatDisplayDate(date)} ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}
/** Local calendar date (YYYY-MM-DD) for a timestamp. */
export function localDateKey(d: string | Date): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function todayKey(offsetDays = 0): string { const d = new Date(); d.setDate(d.getDate() + offsetDays); return localDateKey(d); }
/** ISO timestamps bounding a local calendar day, for filtering created_at values. */
export function dayStartIso(day: string): string { return new Date(`${day}T00:00:00`).toISOString(); }
export function dayEndIso(day: string): string { return new Date(`${day}T23:59:59.999`).toISOString(); }
export function daysUntil(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const target = new Date(/^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? `${dateStr}T00:00:00` : dateStr);
  const nowDate = new Date(); nowDate.setHours(0, 0, 0, 0); target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - nowDate.getTime()) / 86400000);
}
export const PAYMENT_LABELS: Record<string, string> = { cash: 'Cash', mobile_money: 'Mobile Money', bank: 'Bank', card: 'Card', credit: 'Credit' };
