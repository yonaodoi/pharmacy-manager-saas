import crypto from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(typeof input === 'string' ? input : JSON.stringify(input));
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function parseAuth(env = process.env) {
  const clientId = String(env.GOOGLE_DRIVE_CLIENT_ID || '').trim();
  const clientSecret = String(env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
  const refreshToken = String(env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
  if (clientId && clientSecret && refreshToken) {
    return { type: 'oauth', clientId, clientSecret, refreshToken };
  }
  const raw = String(env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;
  try {
    const json = JSON.parse(raw);
    const email = String(json.client_email || '').trim();
    const key = String(json.private_key || '').replace(/\\n/g, '\n').trim();
    if (!email || !key) return null;
    return { type: 'service_account', email, key };
  } catch {
    return null;
  }
}

async function getAccessToken(auth, fetchImpl) {
  if (auth.type === 'oauth') {
    const body = new URLSearchParams({
      client_id: auth.clientId,
      client_secret: auth.clientSecret,
      refresh_token: auth.refreshToken,
      grant_type: 'refresh_token',
    });
    const res = await fetchImpl(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`Google OAuth token refresh failed (${res.status})`);
    const data = await res.json();
    if (!data?.access_token) throw new Error('Google OAuth token response missing access_token');
    return data.access_token;
  }
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claim = { iss: auth.email, scope: 'https://www.googleapis.com/auth/drive', aud: TOKEN_URL, iat: now, exp: now + 3600 };
  const unsigned = `${b64url(header)}.${b64url(claim)}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const sig = signer.sign(auth.key).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const jwt = `${unsigned}.${sig}`;
  const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt });
  const res = await fetchImpl(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Google token request failed (${res.status})`);
  const data = await res.json();
  if (!data?.access_token) throw new Error('Google token response missing access_token');
  return data.access_token;
}

async function driveJson(fetchImpl, token, url, init = {}) {
  const res = await fetchImpl(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) }, signal: AbortSignal.timeout(30000) });
  const text = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(`Google Drive API ${res.status}: ${typeof data?.error?.message === 'string' ? data.error.message : text.slice(0, 200)}`);
  return data;
}

async function findChildFolder(fetchImpl, token, parentId, name) {
  const q = `'${parentId.replace(/'/g, "\\'")}' in parents and name='${name.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const data = await driveJson(fetchImpl, token, url);
  return data?.files?.[0]?.id || null;
}

async function ensureFolder(fetchImpl, token, parentId, name) {
  const existing = await findChildFolder(fetchImpl, token, parentId, name);
  if (existing) return existing;
  const created = await driveJson(fetchImpl, token, `${DRIVE_API}/files?supportsAllDrives=true`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] }),
  });
  return created.id;
}

async function findFile(fetchImpl, token, parentId, name) {
  const q = `'${parentId.replace(/'/g, "\\'")}' in parents and name='${name.replace(/'/g, "\\'")}' and trashed=false`;
  const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const data = await driveJson(fetchImpl, token, url);
  return data?.files?.[0]?.id || null;
}

async function uploadJson(fetchImpl, token, { parentId, name, content, fileId = null }) {
  const metadata = fileId ? { name } : { name, parents: [parentId] };
  const boundary = 'pmbackup' + Math.random().toString(16).slice(2);
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
  const method = fileId ? 'PATCH' : 'POST';
  const base = fileId ? `${UPLOAD_API}/files/${encodeURIComponent(fileId)}` : `${UPLOAD_API}/files`;
  const url = `${base}?uploadType=multipart&supportsAllDrives=true&fields=id,name`;
  return await driveJson(fetchImpl, token, url, { method, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
}

export function createGoogleDriveBackup(env = process.env, fetchImpl = globalThis.fetch) {
  const auth = parseAuth(env);
  const folderId = String(env.GOOGLE_DRIVE_BACKUP_FOLDER_ID || '').trim();
  if (!auth || !folderId) return { enabled: false, error: !auth ? 'Google Drive not configured (set OAuth refresh token or service account JSON)' : 'GOOGLE_DRIVE_BACKUP_FOLDER_ID not configured' };
  if (typeof fetchImpl !== 'function') return { enabled: false, error: 'fetch unavailable' };

  return {
    enabled: true,
    error: null,
    async uploadTenantSnapshot({ pharmacyId, fileName, json }) {
      const token = await getAccessToken(auth, fetchImpl);
      const safePharmacy = String(pharmacyId || 'unknown').replace(/[^a-zA-Z0-9._-]+/g, '_');
      const pharmacyFolderId = await ensureFolder(fetchImpl, token, folderId, safePharmacy);
      const existing = await findFile(fetchImpl, token, pharmacyFolderId, fileName);
      const result = await uploadJson(fetchImpl, token, { parentId: pharmacyFolderId, name: fileName, content: json, fileId: existing });
      return { fileId: result?.id || existing || null, folderId: pharmacyFolderId };
    },
  };
}
