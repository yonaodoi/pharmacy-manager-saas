import { FormEvent, useEffect, useState } from 'react';
import { Building2, CircleAlert, LogOut, ShieldCheck } from 'lucide-react';

const TOKEN_KEY = 'pharmacy-tenant-owner-session';

type TenantIdentity = {
  owner: { id: string; username: string; email: string; displayName: string; role: 'owner' };
  tenant: { id: string; pharmacyId: string; slug: string; name: string };
  token: string;
};

const fieldClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100';
const buttonClass = 'inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-700 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-brand-900/15 transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60';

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
        username: data.get('username'),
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
        pharmacyId: data.get('pharmacyId'),
        username: data.get('username'),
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
      <main className="min-h-screen bg-[radial-gradient(ellipse_at_top_left,_rgba(16,185,129,0.12),_transparent_38%),linear-gradient(135deg,#f1f5f9,#eaf5f1)] p-3 sm:p-6 lg:p-8">
        <section className="mx-auto min-h-[calc(100vh-1.5rem)] max-w-6xl overflow-hidden rounded-[1.75rem] border border-white/80 bg-white shadow-2xl shadow-slate-900/10 lg:grid lg:min-h-[min(760px,calc(100vh-4rem))] lg:grid-cols-[0.85fr_1.15fr]">
          <div className="relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex xl:p-14" style={{ background: 'linear-gradient(145deg, var(--pm-sidebar) 0%, rgb(var(--brand-900)) 55%, rgb(var(--brand-700)) 100%)' }}>
            <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full border border-white/10 bg-white/5" />
            <div className="absolute -bottom-36 -left-20 h-96 w-96 rounded-full border border-white/10 bg-white/5" />
            <div className="relative flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white p-1.5 shadow-lg"><img src="/pharmacy-manager-icon.png" alt="" className="h-full w-full object-contain" /></span>
              <div><div className="font-semibold tracking-tight">Pharmacy Manager</div><div className="text-xs text-white/60">Secure online workspace</div></div>
            </div>
            <div className="relative max-w-lg py-12">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-emerald-100"><ShieldCheck size={14} /> Your pharmacy, in control</div>
              <h2 className="text-4xl font-semibold leading-[1.12] tracking-tight xl:text-[3.25rem]">Your pharmacy, in one connected workspace.</h2>
              <p className="mt-5 max-w-md text-base leading-7 text-white/70">A dedicated online workspace for each pharmacy, with owner access managed separately.</p>
              <div className="mt-8 grid gap-3 text-sm text-white/85">
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><span className="h-2 w-2 rounded-full bg-emerald-300" /> Dedicated pharmacy workspace</div>
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><span className="h-2 w-2 rounded-full bg-sky-300" /> Secure owner sign-in</div>
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><span className="h-2 w-2 rounded-full bg-amber-300" /> Pharmacy features are being prepared</div>
              </div>
            </div>
            <p className="relative flex items-center gap-2 text-xs text-white/60"><ShieldCheck size={14} /> Tenant business access remains disabled during migration.</p>
          </div>
          <div className="flex items-center justify-center bg-white px-5 py-9 sm:px-10 lg:px-12">
            <div className="w-full max-w-md">
              <div className="mb-8 flex items-center gap-3 lg:hidden">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 p-1.5"><img src="/pharmacy-manager-icon.png" alt="" className="h-full w-full object-contain" /></span>
                <div><div className="font-semibold text-slate-900">Pharmacy Manager</div><div className="text-xs text-slate-500">Secure online workspace</div></div>
              </div>
              <div className="mb-7 flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="hidden rounded-xl bg-brand-50 p-3 text-brand-700 sm:inline-flex"><Building2 /></span>
                  <div><h1 className="text-2xl font-semibold tracking-tight text-slate-950">{identity.tenant.name}</h1><p className="text-sm text-slate-500">{identity.owner.displayName} · Pharmacy ID {identity.tenant.pharmacyId} · Username {identity.owner.username}</p></div>
                </div>
                <button onClick={() => void signOut()} className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700 transition hover:border-brand-200 hover:bg-brand-50"><LogOut size={16} />Sign out</button>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
                <div className="flex items-start gap-3"><CircleAlert className="mt-0.5 shrink-0" size={20} /><div><h2 className="font-semibold">Your owner sign-in is ready</h2><p className="mt-1 text-sm leading-6">Pharmacy workflows are still being migrated to tenant-scoped storage. Business access stays disabled until that work and its isolation checks are complete.</p></div></div>
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_top_left,_rgba(16,185,129,0.12),_transparent_38%),linear-gradient(135deg,#f1f5f9,#eaf5f1)] p-3 sm:p-6 lg:p-8">
      <div className="mx-auto grid min-h-[calc(100vh-1.5rem)] max-w-6xl overflow-hidden rounded-[1.75rem] border border-white/80 bg-white shadow-2xl shadow-slate-900/10 lg:min-h-[min(760px,calc(100vh-4rem))] lg:grid-cols-[1.05fr_0.95fr]">
        <section className="relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex xl:p-14" style={{ background: 'linear-gradient(145deg, var(--pm-sidebar) 0%, rgb(var(--brand-900)) 55%, rgb(var(--brand-700)) 100%)' }}>
          <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full border border-white/10 bg-white/5" />
          <div className="absolute -bottom-36 -left-20 h-96 w-96 rounded-full border border-white/10 bg-white/5" />
          <div className="relative flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white p-1.5 shadow-lg"><img src="/pharmacy-manager-icon.png" alt="" className="h-full w-full object-contain" /></span>
            <div><div className="font-semibold tracking-tight">Pharmacy Manager</div><div className="text-xs text-white/60">Secure online workspace</div></div>
          </div>
          <div className="relative max-w-lg py-12">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-emerald-100"><ShieldCheck size={14} /> Your pharmacy, in control</div>
            <h2 className="text-4xl font-semibold leading-[1.12] tracking-tight xl:text-[3.25rem]">A clearer view of your pharmacy, every day.</h2>
            <p className="mt-5 max-w-md text-base leading-7 text-white/70">Sign in to your dedicated online pharmacy workspace.</p>
            <div className="mt-8 grid gap-3 text-sm text-white/85">
              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><span className="h-2 w-2 rounded-full bg-emerald-300" /> One secure owner account</div>
              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><span className="h-2 w-2 rounded-full bg-sky-300" /> Private pharmacy workspace</div>
              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><span className="h-2 w-2 rounded-full bg-amber-300" /> Pharmacy features coming online after migration</div>
            </div>
          </div>
          <p className="relative flex items-center gap-2 text-xs text-white/60"><ShieldCheck size={14} /> Tenant business access remains disabled during migration.</p>
        </section>
        <section className="flex items-center justify-center bg-white px-5 py-9 sm:px-10 lg:px-12">
          <div className="w-full max-w-md">
            <div className="mb-8 flex items-center gap-3 lg:hidden">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 p-1.5"><img src="/pharmacy-manager-icon.png" alt="" className="h-full w-full object-contain" /></span>
              <div><div className="font-semibold text-slate-900">Pharmacy Manager</div><div className="text-xs text-slate-500">Secure online workspace</div></div>
            </div>
            <div className="mb-7">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-700">{mode === 'signin' ? 'Welcome back' : 'Getting started'}</p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Pharmacy owner portal</h1>
              <p className="mt-2 text-sm leading-6 text-slate-500">{mode === 'signin' ? 'Sign in with your pharmacy ID, username, and password.' : 'Activate your owner account using the invitation from your platform administrator.'}</p>
            </div>
            <div className="mb-5 flex rounded-lg border border-slate-200 bg-slate-50 p-1">
              <button type="button" onClick={() => { setMode('signin'); setError(''); }} className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition ${mode === 'signin' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>Sign in</button>
              <button type="button" onClick={() => { setMode('redeem'); setError(''); }} className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition ${mode === 'redeem' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>Redeem invite</button>
            </div>
            <form onSubmit={mode === 'signin' ? signIn : redeem} className="space-y-4">
              {error && <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"><CircleAlert size={16} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
              {mode === 'signin' ? (
                <>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700">Pharmacy ID</label><input className={`${fieldClass} font-mono uppercase`} name="pharmacyId" autoComplete="organization" required pattern="PH-[0-9A-Fa-f]{16}" placeholder="PH-XXXXXXXXXXXXXXXX" /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700">Username</label><input className={fieldClass} name="username" autoComplete="username" required minLength={3} maxLength={30} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,29}" placeholder="Your pharmacy username" /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700">Password</label><input className={fieldClass} name="password" type="password" autoComplete="current-password" minLength={12} required placeholder="Enter your account password" /></div>
                </>
              ) : (
                <>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700">Single-use invite token</label><input className={`${fieldClass} font-mono`} name="inviteToken" defaultValue={inviteFromUrl} required placeholder="Paste your invitation token" /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700">Choose a username</label><input className={fieldClass} name="username" autoComplete="username" required minLength={3} maxLength={30} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,29}" placeholder="3–30 letters, numbers, . _ -" /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700">Create owner password</label><input className={fieldClass} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required placeholder="At least 12 characters" /></div>
                </>
              )}
              <button className={buttonClass} disabled={loading}>{loading ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Activate owner account'}</button>
            </form>
          </div>
        </section>
      </div>
    </main>
  );
}
