export type TenantIdentity = {
  owner: { id: string; username: string; email: string; displayName: string; role: 'owner' };
  tenant: { id: string; pharmacyId: string; slug: string; name: string };
  token: string;
};

export type TenantPublicIdentity = Omit<TenantIdentity, 'token'>;

/** Calls the tenant owner API with the owner's bearer session. */
export async function tenantRequest<T>(route: string, token: string, body?: unknown): Promise<T> {
  const response = await fetch(route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = (result as { error?: unknown })?.error;
    const message = typeof error === 'string'
      ? error
      : (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : '');
    throw new Error(message || `Request failed (${response.status}).`);
  }
  return result as T;
}
