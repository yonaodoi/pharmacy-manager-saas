import crypto from 'node:crypto';

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export async function resolveTenantRequestIdentity(pool, headers) {
  if (!pool) throw Object.assign(new Error('Tenant PostgreSQL storage is not configured.'), { status: 503, code: 'tenant_storage_unconfigured' });
  const authorization = String(headers?.authorization || '');
  const match = /^Bearer\s+([A-Za-z0-9_-]{40,128})$/i.exec(authorization.trim());
  if (!match) throw Object.assign(new Error('Tenant owner sign-in is required.'), { status: 401, code: 'tenant_signin_required' });

  const result = await pool.query(
    `SELECT s.membership_id, s.expires_at,
            m.username, m.email, m.display_name, m.role,
            t.id AS tenant_id, t.pharmacy_id, t.slug, t.name,
            t.status AS tenant_status, m.status AS membership_status
     FROM tenant_owner_sessions s
     JOIN tenant_memberships m ON m.id = s.membership_id
     JOIN pharmacy_tenants t ON t.id = m.tenant_id
     WHERE s.token_hash = $1`,
    [hashToken(match[1])],
  );
  const identity = result.rows[0];
  if (!identity
    || identity.membership_status !== 'active'
    || identity.tenant_status !== 'active'
    || identity.role !== 'owner'
    || new Date(identity.expires_at).getTime() <= Date.now()) {
    throw Object.assign(new Error('This tenant owner session is invalid or has expired.'), { status: 401, code: 'tenant_session_invalid' });
  }
  return Object.freeze({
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

export function tenantRequestError(error) {
  return {
    status: error?.status || 500,
    body: { error: error?.message || 'Tenant request could not be verified.', code: error?.code || 'tenant_request_failed' },
  };
}
