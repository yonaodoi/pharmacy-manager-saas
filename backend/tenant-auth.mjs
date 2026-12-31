import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { isValidPharmacyId, normalizePharmacyId } from './pharmacy-ids.mjs';

const scrypt = promisify(crypto.scrypt);
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const validEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
const PASSWORD_RESET_MESSAGE = 'If those details match an active owner account, a password reset link will be sent to the email on file.';
const dummySalt = crypto.randomBytes(16).toString('hex');
const dummyHash = crypto.scryptSync('not-a-valid-tenant-password', dummySalt, 64).toString('hex');
const dummyStaffSalt = crypto.randomBytes(16).toString('hex');
const dummyStaffHash = crypto.pbkdf2Sync('not-a-valid-staff-password', dummyStaffSalt, 120000, 32, 'sha256').toString('hex');
const STAFF_SESSION_ACTION = 'tenant_staff_session';
const STAFF_SESSION_REVOKED_ACTION = 'tenant_staff_session_revoked';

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

// Staff passwords are created by the pharmacy engine with PBKDF2, not the owner's scrypt.
function staffPasswordMatches(password, salt, expectedHash) {
  const actual = crypto.pbkdf2Sync(String(password), String(salt || ''), 120000, 32, 'sha256');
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
    clean(displayName),
    clean(local),
    parts.length > 1 ? clean(`${parts[0]}.${parts[parts.length - 1]}`) : '',
    parts.length > 1 ? clean(`${parts[0]}${parts[parts.length - 1][0]}`) : '',
    clean(parts[0] || ''),
  ];
  return [...new Set(candidates)].filter((value) => /^[a-z0-9][a-z0-9._-]{2,29}$/.test(value)).slice(0, 4);
}

export function createTenantAuth({ pool, ownerInviteMailer = null }) {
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

  async function readStaffSession(headers) {
    const token = String(headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token || token.length > 256) return null;
    const result = await pool.query(
      `SELECT s.action, s.details,
              t.id AS tenant_id, t.pharmacy_id, t.slug, t.name, t.status AS tenant_status
       FROM platform_activity s
       JOIN pharmacy_tenants t ON t.id = s.tenant_id
       WHERE s.action IN ($1, $2) AND s.details->>'tokenHash' = $3
       ORDER BY s.id DESC
       LIMIT 1`,
      [STAFF_SESSION_ACTION, STAFF_SESSION_REVOKED_ACTION, hashToken(token)],
    );
    const row = result.rows[0];
    if (!row || row.action !== STAFF_SESSION_ACTION || row.tenant_status !== 'active') return null;
    const details = row.details || {};
    if (!details.profileId || new Date(details.expiresAt || 0).getTime() <= Date.now()) return null;
    return {
      profileId: details.profileId,
      username: details.username,
      email: details.email,
      displayName: details.displayName,
      role: details.role || 'dispenser',
      tenant: { id: row.tenant_id, pharmacyId: row.pharmacy_id, slug: row.slug, name: row.name },
    };
  }

  async function redeem(body) {
    const inviteToken = String(body.inviteToken || '').trim();
    // Store the username exactly as typed. Uniqueness and sign-in stay case-insensitive.
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(inviteToken)) return apiError(400, 'This invitation is invalid or has expired.');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,29}$/.test(username)) return apiError(400, 'Choose a username of 3 to 30 letters, numbers, dots, underscores, or hyphens.');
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
      // Keep invite_token_hash after activation (status becomes 'active'): it lets
      // invite-preview recognise a link that was already activated and forward the
      // owner to sign in instead of showing a dead activation form. Redemption itself
      // still requires status = 'invited', so the token cannot be used twice.
      await client.query(
        `UPDATE tenant_memberships
         SET username = $2, status = 'active', invite_expires_at = NULL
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
    const empty = { suggestions: [], pharmacyName: null, tenantStatus: null, inviteStatus: 'invalid' };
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
    if (!row) return { status: 200, body: empty };
    if (row.status !== 'invited') {
      return {
        status: 200,
        body: { suggestions: [], pharmacyName: row.pharmacy_name, tenantStatus: row.tenant_status, inviteStatus: 'already_activated' },
      };
    }
    if (!row.invite_valid) {
      return {
        status: 200,
        body: { suggestions: [], pharmacyName: row.pharmacy_name, tenantStatus: row.tenant_status, inviteStatus: 'expired' },
      };
    }
    return {
      status: 200,
      body: { suggestions: usernameSuggestions(row.display_name, row.email), pharmacyName: row.pharmacy_name, tenantStatus: row.tenant_status, inviteStatus: 'valid' },
    };
  }

  async function signIn(body) {
    const pharmacyId = normalizePharmacyId(body.pharmacyId);
    // Usernames match case-insensitively; the stored username keeps the owner's capitalization.
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!isValidPharmacyId(pharmacyId) || !/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username) || password.length < 6 || password.length > 1024) {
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
                t.status AS tenant_status, m.status AS membership_status,
                c.password_salt, c.password_hash
         FROM tenant_memberships m
         JOIN pharmacy_tenants t ON t.id = m.tenant_id
         LEFT JOIN tenant_owner_credentials c ON c.membership_id = m.id
         WHERE t.pharmacy_id = $1 AND lower(m.username) = $2
           AND m.role = 'owner'`,
        [pharmacyId, username],
      );
      const owner = lookup.rows[0];
      const valid = await passwordMatches(
        password,
        owner?.password_salt || dummySalt,
        owner?.password_hash || dummyHash,
      );
      let suspended = null;
      if (owner && valid) {
        if (owner.tenant_status !== 'active') suspended = 'This pharmacy account has been suspended. Contact your platform administrator.';
        else if (owner.membership_status !== 'active') suspended = 'This owner account has been suspended or inactivated. Contact your platform administrator.';
      }
      let staff = null;
      if (!owner || !valid) {
        const tenant = await client.query(
          `SELECT id, pharmacy_id, slug, name, status FROM pharmacy_tenants WHERE pharmacy_id = $1`,
          [pharmacyId],
        );
        const tenantRow = tenant.rows[0];
        if (tenantRow?.status === 'active') {
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantRow.id]);
          const staffLookup = await client.query(
            `SELECT u.record_id AS id,
                    u.data->>'email' AS email,
                    u.data->>'username' AS username,
                    u.data->>'password_salt' AS password_salt,
                    u.data->>'password_hash' AS password_hash,
                    p.data->>'full_name' AS full_name,
                    p.data->>'role' AS role,
                    COALESCE((p.data->>'active')::boolean, true) AS active
             FROM tenant_business_records u
             JOIN tenant_business_records p
               ON p.tenant_id = u.tenant_id AND p.record_type = 'profiles' AND p.record_id = u.record_id
             WHERE u.record_type = 'local_users' AND lower(u.data->>'username') = $1
             LIMIT 1`,
            [username],
          );
          const candidate = staffLookup.rows[0];
          const staffValid = staffPasswordMatches(
            password,
            candidate?.password_salt || dummyStaffSalt,
            candidate?.password_hash || dummyStaffHash,
          );
          if (candidate && staffValid) {
            if (candidate.active === false) suspended = 'This staff account is inactive. Contact your administrator.';
            else staff = { ...candidate, tenant: tenantRow };
          }
        }
      }
      if (suspended) return { suspended };
      if ((!owner || !valid) && !staff) {
        await client.query('INSERT INTO tenant_auth_attempts (subject_hash) VALUES ($1)', [subjectHash]);
        return { invalid: true };
      }

      await client.query('DELETE FROM tenant_auth_attempts WHERE subject_hash = $1', [subjectHash]);
      if (owner && valid) {
        await client.query(
          `INSERT INTO tenant_owner_sessions (token_hash, membership_id, expires_at)
           VALUES ($1, $2, now() + ($3 * interval '1 millisecond'))`,
          [hashToken(token), owner.membership_id, SESSION_TTL_MS],
        );
        return { owner };
      }
      await client.query(
        `INSERT INTO platform_activity (admin_id, tenant_id, action, details)
         VALUES (NULL, $1, $2, $3::jsonb)`,
        [staff.tenant.id, STAFF_SESSION_ACTION, JSON.stringify({
          tokenHash: hashToken(token),
          profileId: staff.id,
          expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
          username: staff.username,
          email: staff.email,
          displayName: staff.full_name,
          role: staff.role || 'dispenser',
        })],
      );
      return {
        staff: { id: staff.id, username: staff.username, email: staff.email, displayName: staff.full_name, role: staff.role || 'dispenser' },
        tenant: { id: staff.tenant.id, pharmacyId: staff.tenant.pharmacy_id, slug: staff.tenant.slug, name: staff.tenant.name },
      };
    });
    if (result.limited) return apiError(429, 'Too many sign-in attempts. Try again later.');
    if (result.suspended) return apiError(403, result.suspended);
    if (result.invalid) return apiError(401, 'Pharmacy ID, username, or password is incorrect.');
    if (result.staff) return { status: 200, body: { staff: result.staff, tenant: result.tenant, token } };
    return { status: 200, body: { ...publicIdentity(result.owner), token } };
  }

  async function requestPasswordReset(body) {
    const generic = { status: 200, body: { ok: true, message: PASSWORD_RESET_MESSAGE } };
    const pharmacyId = normalizePharmacyId(body.pharmacyId);
    const username = String(body.username || '').trim().toLowerCase();
    if (!isValidPharmacyId(pharmacyId) || !/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) return generic;

    const subjectHash = hashToken(`tenant-password-reset:${pharmacyId}\0${username}`);
    const resetToken = crypto.randomBytes(32).toString('base64url');
    const resetTokenHash = hashToken(resetToken);
    const mailer = ownerInviteMailer?.sendTenantPasswordReset ? ownerInviteMailer : null;
    if (!mailer && ownerInviteMailer?.error) {
      console.warn('Tenant owner password reset email is not configured:', ownerInviteMailer.error);
    }

    const owner = await withTransaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [subjectHash]);
      await client.query(`DELETE FROM tenant_auth_attempts WHERE attempted_at < now() - interval '1 day'`);
      const attempts = await client.query(
        `SELECT count(*)::int AS attempts FROM tenant_auth_attempts
         WHERE subject_hash = $1 AND attempted_at > now() - interval '1 hour'`,
        [subjectHash],
      );
      if (attempts.rows[0].attempts >= 6) return null;
      await client.query('INSERT INTO tenant_auth_attempts (subject_hash) VALUES ($1)', [subjectHash]);
      if (!mailer) return null;

      // Locking the active owner row serializes reset requests for this membership,
      // so a newer request always replaces the previous one-time link.
      const lookup = await client.query(
        `SELECT m.id AS membership_id, m.username, m.email, m.display_name, t.name AS pharmacy_name
         FROM tenant_memberships m
         JOIN pharmacy_tenants t ON t.id = m.tenant_id
         JOIN tenant_owner_credentials c ON c.membership_id = m.id
         WHERE t.pharmacy_id = $1 AND lower(m.username) = $2
           AND m.role = 'owner' AND m.status = 'active' AND t.status = 'active'
         FOR UPDATE OF m, t`,
        [pharmacyId, username],
      );
      const matchedOwner = lookup.rows[0];
      if (!matchedOwner || !validEmail(String(matchedOwner.email || '').trim())) return null;

      await client.query(
        'DELETE FROM tenant_owner_password_resets WHERE expires_at <= now() OR membership_id = $1',
        [matchedOwner.membership_id],
      );
      await client.query(
        `INSERT INTO tenant_owner_password_resets (token_hash, membership_id, expires_at)
         VALUES ($1, $2, now() + ($3 * interval '1 millisecond'))`,
        [resetTokenHash, matchedOwner.membership_id, PASSWORD_RESET_TTL_MS],
      );
      return matchedOwner;
    });
    if (!owner) return generic;

    setImmediate(() => {
      void (async () => {
        try {
          await mailer.sendTenantPasswordReset({
            email: owner.email,
            resetToken,
            expiresInMinutes: PASSWORD_RESET_TTL_MS / 60_000,
            ownerName: owner.display_name,
            pharmacyName: owner.pharmacy_name,
          });
        } catch (error) {
          console.error('Tenant owner password reset email delivery failed:', error?.code || 'unknown error', error?.status || '', error?.providerMessage || error?.resendMessage || '');
          try {
            await pool.query('DELETE FROM tenant_owner_password_resets WHERE token_hash = $1', [resetTokenHash]);
          } catch (cleanupError) {
            console.error('Tenant owner password reset cleanup failed:', cleanupError?.code || 'unknown error');
          }
        }
      })();
    });
    return generic;
  }

  async function confirmPasswordReset(body) {
    const resetToken = String(body.token || '');
    const password = body.password;
    if (!/^[A-Za-z0-9_-]{43}$/.test(resetToken)) return apiError(400, 'This reset link is invalid or expired.');
    if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
      return apiError(400, 'Choose a password of 12 to 1024 characters.');
    }
    const resetTokenHash = hashToken(resetToken);
    const updated = await withTransaction(pool, async (client) => {
      // Identify the owner first. Sign-in, reset requests and confirmations then serialize
      // on the same per-owner advisory keys before touching owner, attempt or token rows.
      const pending = await client.query(
        `SELECT r.membership_id, m.username, t.pharmacy_id
         FROM tenant_owner_password_resets r
         JOIN tenant_memberships m ON m.id = r.membership_id
         JOIN pharmacy_tenants t ON t.id = m.tenant_id
         WHERE r.token_hash = $1 AND r.expires_at > now()`,
        [resetTokenHash],
      );
      if (!pending.rowCount) return false;
      const pendingOwner = pending.rows[0];
      const normalizedPharmacyId = String(pendingOwner.pharmacy_id || '').trim().toUpperCase();
      const normalizedUsername = String(pendingOwner.username || '').trim().toLowerCase();
      const subjectHashes = [
        hashToken(`${normalizedPharmacyId}\0${normalizedUsername}`),
        hashToken(`tenant-password-reset:${normalizedPharmacyId}\0${normalizedUsername}`),
      ];
      // Lock in a fixed order: sign-in key first, then reset key. Sign-in only takes the
      // sign-in key and reset requests only take the reset key, so no lock cycle can form.
      for (const subjectHash of subjectHashes) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [subjectHash]);
      }
      const ownerResult = await client.query(
        `SELECT m.id, m.username, m.role, m.status, t.pharmacy_id, t.status AS tenant_status
         FROM tenant_memberships m
         JOIN pharmacy_tenants t ON t.id = m.tenant_id
         WHERE m.id = $1
         FOR UPDATE OF m, t`,
        [pendingOwner.membership_id],
      );
      const owner = ownerResult.rows[0];
      if (!owner || owner.role !== 'owner' || owner.status !== 'active' || owner.tenant_status !== 'active') {
        await client.query('DELETE FROM tenant_owner_password_resets WHERE token_hash = $1', [resetTokenHash]);
        return false;
      }
      const reset = await client.query(
        `SELECT membership_id FROM tenant_owner_password_resets
         WHERE token_hash = $1 AND membership_id = $2 AND expires_at > now()
         FOR UPDATE`,
        [resetTokenHash, owner.id],
      );
      if (!reset.rowCount) return false;

      const salt = crypto.randomBytes(16).toString('hex');
      const passwordDigest = await passwordHash(password, salt);
      await client.query(
        `INSERT INTO tenant_owner_credentials (membership_id, password_salt, password_hash, updated_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (membership_id) DO UPDATE
         SET password_salt = EXCLUDED.password_salt, password_hash = EXCLUDED.password_hash, updated_at = now()`,
        [owner.id, salt, passwordDigest],
      );
      await client.query('DELETE FROM tenant_owner_password_resets WHERE membership_id = $1', [owner.id]);
      await client.query('DELETE FROM tenant_owner_sessions WHERE membership_id = $1', [owner.id]);
      for (const subjectHash of subjectHashes) {
        await client.query('DELETE FROM tenant_auth_attempts WHERE subject_hash = $1', [subjectHash]);
      }
      return true;
    });
    if (!updated) return apiError(400, 'This reset link is invalid or expired.');
    return { status: 200, body: { ok: true } };
  }

  async function handle({ method, route, headers, body }) {
    if (!pool) return apiError(503, 'Tenant sign-in is not configured. Set DATABASE_URL and apply all documented migrations.');
    try {
      const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
      if (route === '/api/tenant-auth/redeem' && method === 'POST') return await redeem(input);
      if (route === '/api/tenant-auth/invite-preview' && method === 'POST') return await invitePreview(input);
      if (route === '/api/tenant-auth/signin' && method === 'POST') return await signIn(input);
      if (route === '/api/tenant-auth/password-reset/request' && method === 'POST') return await requestPasswordReset(input);
      if (route === '/api/tenant-auth/password-reset/confirm' && method === 'POST') return await confirmPasswordReset(input);
      if (route === '/api/tenant-auth/session' && method === 'GET') {
        const owner = await readSession(headers);
        if (owner) return { status: 200, body: publicIdentity(owner) };
        const staff = await readStaffSession(headers);
        if (staff) {
          return {
            status: 200,
            body: {
              staff: { id: staff.profileId, username: staff.username, email: staff.email, displayName: staff.displayName, role: staff.role },
              tenant: staff.tenant,
            },
          };
        }
        return apiError(401, 'Tenant sign-in is required.');
      }
      if (route === '/api/tenant-auth/signout' && method === 'POST') {
        const token = String(headers.authorization || '').replace(/^Bearer\s+/i, '');
        if (token) {
          await pool.query('DELETE FROM tenant_owner_sessions WHERE token_hash = $1', [hashToken(token)]);
          await pool.query(
            `INSERT INTO platform_activity (admin_id, tenant_id, action, details)
             SELECT NULL, tenant_id, $2, jsonb_build_object('tokenHash', $1::text)
             FROM platform_activity
             WHERE action = $3 AND details->>'tokenHash' = $1
             ORDER BY id DESC
             LIMIT 1`,
            [hashToken(token), STAFF_SESSION_REVOKED_ACTION, STAFF_SESSION_ACTION],
          );
        }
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
