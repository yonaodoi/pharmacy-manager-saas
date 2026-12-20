import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const dummySalt = crypto.randomBytes(16).toString('hex');
const dummyHash = crypto.scryptSync('not-a-valid-tenant-password', dummySalt, 64).toString('hex');

function apiError(status, message) {
  return { status, body: { error: message } };
}

async function passwordHash(password, salt) {
  return Buffer.from(await scrypt(password, salt, 64)).toString('hex');
}

async function passwordMatches(password, salt, expectedHash) {
  const actual = Buffer.from(await passwordHash(password, salt), 'hex');
  const expected = Buffer.from(String(expectedHash || ''), 'hex');
  return actual.length === expected.length && actual.length > 0 && crypto.timingSafeEqual(actual, expected);
}

async function withTransaction(pool, operation) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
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

function publicIdentity(row) {
  return {
    owner: { id: row.membership_id, username: row.username, email: row.email, displayName: row.display_name, role: row.role },
    tenant: { id: row.tenant_id, pharmacyId: row.pharmacy_id, slug: row.slug, name: row.name },
  };
}

function usernameSuggestions(displayName, email) {
  const clean = (value) => String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]+/g, '')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, 30);
  const parts = String(displayName || '').toLowerCase().split(/\s+/).filter(Boolean);
  const local = String(email || '').split('@')[0];
  const candidates = [
    clean(local),
    clean(displayName),
    parts.length > 1 ? clean(`${parts[0]}.${parts[parts.length - 1]}`) : '',
    parts.length > 1 ? clean(`${parts[0]}${parts[parts.length - 1][0]}`) : '',
    clean(parts[0] || ''),
  ];
  return [...new Set(candidates)].filter((value) => /^[a-z0-9][a-z0-9._-]{2,29}$/.test(value)).slice(0, 4);
}

export function createTenantAuth({ pool }) {
  async function readSession(headers) {
    const token = String(headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token || token.length > 256) return null;
    const result = await pool.query(
      `SELECT s.membership_id, m.username, m.email, m.display_name, m.role,
              t.id AS tenant_id, t.pharmacy_id, t.slug, t.name
       FROM tenant_owner_sessions s
       JOIN tenant_memberships m ON m.id = s.membership_id
       JOIN pharmacy_tenants t ON t.id = m.tenant_id
       WHERE s.token_hash = $1 AND s.expires_at > now()
         AND m.status = 'active' AND t.status = 'active'`,
      [hashToken(token)],
    );
    return result.rows[0] || null;
  }

  async function redeem(body) {
    const inviteToken = String(body.inviteToken || '').trim();
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(inviteToken)) return apiError(400, 'This invitation is invalid or has expired.');
    if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) return apiError(400, 'Choose a username of 3 to 30 letters, numbers, dots, underscores, or hyphens.');
    if (password.length < 12 || password.length > 1024) return apiError(400, 'Choose a password of 12 to 1024 characters.');

    const inviteHash = hashToken(inviteToken);
    // Explain why an invitation cannot be used instead of always saying "invalid or expired".
    const invite = await pool.query(
      `SELECT m.id, m.status, m.invite_expires_at > now() AS invite_valid, t.status AS tenant_status
       FROM tenant_memberships m
       JOIN pharmacy_tenants t ON t.id = m.tenant_id
       WHERE m.invite_token_hash = $1`,
      [inviteHash],
    );
    const record = invite.rows[0];
    if (!record) return apiError(400, 'This invitation is invalid. Check that you pasted the full token, or ask your platform administrator for a new invitation.');
    if (record.status !== 'invited') return apiError(400, 'This invitation was already used. Sign in instead, or ask your platform administrator for a new invitation.');
    if (!record.invite_valid) return apiError(400, 'This invitation has expired. Ask your platform administrator to reinvite you.');
    if (record.tenant_status !== 'active') return apiError(409, 'Your pharmacy is not active yet. Your platform administrator must activate it before you can redeem this invitation.');

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordDigest = await passwordHash(password, salt);
    const token = crypto.randomBytes(32).toString('base64url');
    const result = await withTransaction(pool, async (client) => {
      const membership = await client.query(
        `SELECT m.id AS membership_id, m.username, m.email, m.display_name, m.role,
                t.id AS tenant_id, t.pharmacy_id, t.slug, t.name
         FROM tenant_memberships m
         JOIN pharmacy_tenants t ON t.id = m.tenant_id
         WHERE m.invite_token_hash = $1 AND m.status = 'invited'
           AND m.invite_expires_at > now() AND t.status = 'active'
         FOR UPDATE OF m, t`,
        [inviteHash],
      );
      if (!membership.rowCount) return null;
      const owner = membership.rows[0];
      await client.query(
        `INSERT INTO tenant_owner_credentials (membership_id, password_salt, password_hash)
         VALUES ($1, $2, $3)`,
        [owner.membership_id, salt, passwordDigest],
      );
      await client.query(
        `UPDATE tenant_memberships
         SET username = $2, status = 'active', invite_token_hash = NULL, invite_expires_at = NULL
         WHERE id = $1`,
        [owner.membership_id, username],
      );
      owner.username = username;
      await client.query(
        `INSERT INTO tenant_owner_sessions (token_hash, membership_id, expires_at)
         VALUES ($1, $2, now() + ($3 * interval '1 millisecond'))`,
        [hashToken(token), owner.membership_id, SESSION_TTL_MS],
      );
      return owner;
    });
    if (!result) return apiError(400, 'This invitation is invalid or has expired.');
    return { status: 201, body: { ...publicIdentity(result), token } };
  }

  async function invitePreview(body) {
    const inviteToken = String(body.inviteToken || '').trim();
    const empty = { suggestions: [], pharmacyName: null, tenantStatus: null };
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(inviteToken)) return { status: 200, body: empty };
    const result = await pool.query(
      `SELECT m.display_name, m.email, m.status, m.invite_expires_at > now() AS invite_valid,
              t.name AS pharmacy_name, t.status AS tenant_status
       FROM tenant_memberships m
       JOIN pharmacy_tenants t ON t.id = m.tenant_id
       WHERE m.invite_token_hash = $1`,
      [hashToken(inviteToken)],
    );
    const row = result.rows[0];
    if (!row || row.status !== 'invited' || !row.invite_valid) return { status: 200, body: empty };
    return {
      status: 200,
      body: { suggestions: usernameSuggestions(row.display_name, row.email), pharmacyName: row.pharmacy_name, tenantStatus: row.tenant_status },
    };
  }

  async function signIn(body) {
    const pharmacyId = String(body.pharmacyId || '').trim().toUpperCase();
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!/^PH-[0-9A-F]{16}$/.test(pharmacyId) || !/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username) || password.length < 12 || password.length > 1024) {
      return apiError(400, 'Enter a valid pharmacy ID, username, and password.');
    }

    const subjectHash = hashToken(`${pharmacyId}\0${username}`);
    const token = crypto.randomBytes(32).toString('base64url');
    const result = await withTransaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [subjectHash]);
      await client.query(`DELETE FROM tenant_auth_attempts WHERE attempted_at < now() - interval '1 day'`);
      const attempts = await client.query(
        `SELECT count(*)::int AS attempts FROM tenant_auth_attempts
         WHERE subject_hash = $1 AND attempted_at > now() - interval '15 minutes'`,
        [subjectHash],
      );
      if (attempts.rows[0].attempts >= 10) return { limited: true };

      const lookup = await client.query(
        `SELECT m.id AS membership_id, m.username, m.email, m.display_name, m.role,
                t.id AS tenant_id, t.pharmacy_id, t.slug, t.name,
                c.password_salt, c.password_hash
         FROM tenant_memberships m
         JOIN pharmacy_tenants t ON t.id = m.tenant_id
         LEFT JOIN tenant_owner_credentials c ON c.membership_id = m.id
         WHERE t.pharmacy_id = $1 AND lower(m.username) = $2
           AND m.role = 'owner' AND m.status = 'active' AND t.status = 'active'`,
        [pharmacyId, username],
      );
      const owner = lookup.rows[0];
      const valid = await passwordMatches(
        password,
        owner?.password_salt || dummySalt,
        owner?.password_hash || dummyHash,
      );
      if (!owner || !valid) {
        await client.query('INSERT INTO tenant_auth_attempts (subject_hash) VALUES ($1)', [subjectHash]);
        return { invalid: true };
      }

      await client.query('DELETE FROM tenant_auth_attempts WHERE subject_hash = $1', [subjectHash]);
      await client.query(
        `INSERT INTO tenant_owner_sessions (token_hash, membership_id, expires_at)
         VALUES ($1, $2, now() + ($3 * interval '1 millisecond'))`,
        [hashToken(token), owner.membership_id, SESSION_TTL_MS],
      );
      return { owner };
    });
    if (result.limited) return apiError(429, 'Too many sign-in attempts. Try again later.');
    if (result.invalid) return apiError(401, 'Pharmacy ID, username, or password is incorrect.');
    return { status: 200, body: { ...publicIdentity(result.owner), token } };
  }

  async function handle({ method, route, headers, body }) {
    if (!pool) return apiError(503, 'Tenant sign-in is not configured. Set DATABASE_URL and apply all documented migrations.');
    try {
      const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
      if (route === '/api/tenant-auth/redeem' && method === 'POST') return await redeem(input);
      if (route === '/api/tenant-auth/invite-preview' && method === 'POST') return await invitePreview(input);
      if (route === '/api/tenant-auth/signin' && method === 'POST') return await signIn(input);
      if (route === '/api/tenant-auth/session' && method === 'GET') {
        const owner = await readSession(headers);
        return owner
          ? { status: 200, body: publicIdentity(owner) }
          : apiError(401, 'Tenant owner sign-in is required.');
      }
      if (route === '/api/tenant-auth/signout' && method === 'POST') {
        const token = String(headers.authorization || '').replace(/^Bearer\s+/i, '');
        if (token) await pool.query('DELETE FROM tenant_owner_sessions WHERE token_hash = $1', [hashToken(token)]);
        return { status: 200, body: { ok: true } };
      }
      return apiError(404, 'Tenant authentication route not found.');
    } catch (error) {
      if (error?.code === '23505' && error?.constraint === 'tenant_memberships_tenant_username_uq') {
        return apiError(409, 'That username is already in use for this pharmacy.');
      }
      if (error?.code === '23505') return apiError(409, 'This invitation has already been used.');
      console.error('Tenant owner authentication failed:', error?.message || error);
      return apiError(500, 'Tenant authentication could not be completed.');
    }
  }

  return { handle };
}
