import crypto from 'node:crypto';

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export async function resolveTenantRequestIdentity(pool, headers) {
  if (!pool) throw Object.assign(new Error('Tenant PostgreSQL storage is not configured.'), { status: 503, code: 'tenant_storage_unconfigured' });
  const authorization = String(headers?.authorization || '');
  const match = /^Bearer\s+([A-Za-z0-9_-]{40,128})$/i.exec(authorization.trim());
  if (!match) throw Object.assign(new Error('Tenant owner sign-in is required.'), { status: 401, code: 'tenant_signin_required' });
  const tokenHash = hashToken(match[1]);

  const result = await pool.query(
    `SELECT s.membership_id, s.expires_at,
            m.username, m.email, m.display_name, m.role,
            t.id AS tenant_id, t.pharmacy_id, t.slug, t.name,
            t.status AS tenant_status, m.status AS membership_status
     FROM tenant_owner_sessions s
     JOIN tenant_memberships m ON m.id = s.membership_id
     JOIN pharmacy_tenants t ON t.id = m.tenant_id
     WHERE s.token_hash = $1`,
    [tokenHash],
  );
  const identity = result.rows[0];
  if (!identity) {
    console.warn('[tenant-auth] owner session not found for token hash prefix', tokenHash.slice(0, 8));
  } else if (!(identity.membership_status === 'active' && identity.tenant_status === 'active' && identity.role === 'owner' && new Date(identity.expires_at).getTime() > Date.now())) {
    console.warn('[tenant-auth] owner session rejected', { ms: identity.membership_status, ts: identity.tenant_status, role: identity.role, exp: identity.expires_at });
  }
  if (identity
    && identity.membership_status === 'active'
    && identity.tenant_status === 'active'
    && identity.role === 'owner'
    && new Date(identity.expires_at).getTime() > Date.now()) {
    return Object.freeze({
      isOwner: true,
      membershipId: identity.membership_id,
      tenantId: identity.tenant_id,
      tenantPharmacyId: identity.pharmacy_id,
      tenantSlug: identity.slug,
      tenantName: identity.name,
      ownerEmail: identity.email,
      ownerName: identity.display_name,
      ownerUsername: identity.username,
    });
  }

  const staffResult = await pool.query(
    `SELECT s.action, s.details,
            t.id AS tenant_id, t.pharmacy_id, t.slug, t.name, t.status AS tenant_status
     FROM platform_activity s
     JOIN pharmacy_tenants t ON t.id = s.tenant_id
     WHERE s.action IN ('tenant_staff_session', 'tenant_staff_session_revoked')
       AND s.details->>'tokenHash' = $1
     ORDER BY s.id DESC
     LIMIT 1`,
    [tokenHash],
  );
  const staff = staffResult.rows[0];
  const rawDetails = staff?.details;
  const details = rawDetails && typeof rawDetails === 'object' && !Array.isArray(rawDetails)
    ? rawDetails
    : (typeof rawDetails === 'string' ? (() => { try { return JSON.parse(rawDetails); } catch { return {}; } })() : {});
  if (!staff) {
    console.warn('[tenant-auth] no owner/staff session found for token hash prefix', tokenHash.slice(0, 8));
  } else if (staff.action !== 'tenant_staff_session' || staff.tenant_status !== 'active' || !details.profileId || new Date(details.expiresAt || 0).getTime() <= Date.now()) {
    console.warn('[tenant-auth] staff session rejected', { action: staff.action, ts: staff.tenant_status, hasProfile: !!details.profileId, exp: details.expiresAt });
  }
  if (!staff
    || staff.action !== 'tenant_staff_session'
    || staff.tenant_status !== 'active'
    || !details.profileId
    || new Date(details.expiresAt || 0).getTime() <= Date.now()) {
    throw Object.assign(new Error('This tenant session is invalid or has expired.'), { status: 401, code: 'tenant_session_invalid' });
  }
  return Object.freeze({
    isOwner: false,
    membershipId: details.profileId,
    tenantId: staff.tenant_id,
    tenantPharmacyId: staff.pharmacy_id,
    tenantSlug: staff.slug,
    tenantName: staff.name,
    ownerEmail: details.email || '',
    ownerName: details.displayName || '',
    ownerUsername: details.username || '',
  });
}

export function tenantRequestError(error) {
  return {
    status: error?.status || 500,
    body: { error: error?.message || 'Tenant request could not be verified.', code: error?.code || 'tenant_request_failed' },
  };
}
