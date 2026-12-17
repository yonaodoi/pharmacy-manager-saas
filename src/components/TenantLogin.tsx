import { FormEvent, useEffect, useState } from 'react';
import { Building2, CircleAlert, LogOut, ShieldCheck } from 'lucide-react';

const TOKEN_KEY = 'pharmacy-tenant-owner-session';

type TenantIdentity = {
  owner: { id: string; email: string; displayName: string; role: 'owner' };
  tenant: { id: string; slug: string; name: string };
  token: string;
};

const fieldClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100';
const buttonClass = 'inline-flex w-full items-center justify-center rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50';

async function request<T>(route: string, token: string, body?: unknown): Promise<T> {
  const response = await fetch(route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
  return result as T;
}

export function TenantLogin() {
  const inviteFromUrl = new URLSearchParams(window.location.search).get('invite') || '';
  const [token, setToken] = useState(() => { try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } });
  const [identity, setIdentity] = useState<Omit<TenantIdentity, 'token'> | null>(null);
  const [mode, setMode] = useState<'signin' | 'redeem'>(inviteFromUrl ? 'redeem' : 'signin');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    request<Omit<TenantIdentity, 'token'>>('/api/tenant-auth/session', token)
      .then((authIdentity) => setIdentity(authIdentity))
      .catch(() => { sessionStorage.removeItem(TOKEN_KEY); setToken(''); })
      .finally(() => setLoading(false));
  }, [token]);

  const redeem = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setLoading(true); setError('');
    try {
      const result = await request<TenantIdentity>('/api/tenant-auth/redeem', '', {
        inviteToken: data.get('inviteToken'),
        password: data.get('password'),
      });
      sessionStorage.setItem(TOKEN_KEY, result.token);
      setToken(result.token);
      setIdentity({ owner: result.owner, tenant: result.tenant });
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  };

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setLoading(true); setError('');
    try {
      const result = await request<TenantIdentity>('/api/tenant-auth/signin', '', {
        tenantSlug: data.get('tenantSlug'),
        email: data.get('email'),
        password: data.get('password'),
      });
      sessionStorage.setItem(TOKEN_KEY, result.token);
      setToken(result.token);
      setIdentity({ owner: result.owner, tenant: result.tenant });
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  };

  const signOut = async () => {
    await request('/api/tenant-auth/signout', token, {}).catch(() => undefined);
    sessionStorage.removeItem(TOKEN_KEY);
    setToken('');
    setIdentity(null);
  };

  if (identity) {
    return (
      <main className="min-h-screen bg-slate-100 px-4 py-12">
        <section className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 shadow-lg">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="rounded-xl bg-teal-100 p-3 text-teal-800"><Building2 /></span>
              <div>
                <h1 className="text-xl font-bold text-slate-900">{identity.tenant.name}</h1>
                <p className="text-sm text-slate-500">{identity.owner.displayName} · {identity.owner.email}</p>
              </div>
            </div>
            <button onClick={() => void signOut()} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm"><LogOut size={16} />Sign out</button>
          </div>
          <div className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950">
            <div className="flex items-start gap-3"><CircleAlert className="mt-0.5 shrink-0" size={20} /><div><h2 className="font-semibold">Tenant sign-in is verified, but pharmacy access is not enabled yet</h2><p className="mt-1 text-sm">The tenant-scoped Pharmacy Manager data plane and all business routes are still undergoing migration. Signing in here does not grant access to another tenant’s business data.</p></div></div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-12">
      <div className="mx-auto max-w-md">
        <div className="mb-4 flex rounded-lg border border-slate-200 bg-white p-1">
          <button type="button" onClick={() => { setMode('signin'); setError(''); }} className={`flex-1 rounded-md px-3 py-2 text-sm ${mode === 'signin' ? 'bg-teal-700 font-semibold text-white' : 'text-slate-600'}`}>Sign in</button>
          <button type="button" onClick={() => { setMode('redeem'); setError(''); }} className={`flex-1 rounded-md px-3 py-2 text-sm ${mode === 'redeem' ? 'bg-teal-700 font-semibold text-white' : 'text-slate-600'}`}>Redeem invite</button>
        </div>
        <form onSubmit={mode === 'signin' ? signIn : redeem} className="rounded-2xl border border-slate-200 bg-white p-8 shadow-lg">
          <div className="mb-6 flex items-center gap-3"><span className="rounded-xl bg-teal-100 p-3 text-teal-800"><ShieldCheck /></span><div><h1 className="text-xl font-bold text-slate-900">Pharmacy owner portal</h1><p className="text-sm text-slate-500">{mode === 'signin' ? 'Sign in to a pharmacy workspace' : 'Activate the owner account'}</p></div></div>
          {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          {mode === 'signin' ? (
            <>
              <label className="mb-4 block text-sm font-medium text-slate-700">Workspace slug<input className={`${fieldClass} mt-1`} name="tenantSlug" autoComplete="organization" required pattern="[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])" /></label>
              <label className="mb-4 block text-sm font-medium text-slate-700">Owner email<input className={`${fieldClass} mt-1`} name="email" type="email" autoComplete="username" required /></label>
              <label className="mb-5 block text-sm font-medium text-slate-700">Password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete="current-password" minLength={12} required /></label>
            </>
          ) : (
            <>
              <label className="mb-4 block text-sm font-medium text-slate-700">Single-use invite token<input className={`${fieldClass} mt-1 font-mono`} name="inviteToken" defaultValue={inviteFromUrl} required /></label>
              <label className="mb-5 block text-sm font-medium text-slate-700">Create owner password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label>
            </>
          )}
          <button className={buttonClass} disabled={loading}>{loading ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Activate account'}</button>
        </form>
      </div>
    </main>
  );
}
