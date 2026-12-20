import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, Building2, CheckCircle2, KeyRound, Loader2, LogOut, ShieldCheck, Sparkles, UserRound } from 'lucide-react';
import { VendorCredit } from '@/components/Vendor';
import { TenantWorkspace } from '@/components/TenantWorkspace';
import { tenantRequest as request, type TenantIdentity } from '@/lib/tenant-api';

const TOKEN_KEY = 'pharmacy-tenant-owner-session';
const INVITE_REDEEMED_KEY = 'pharmacy-tenant-invite-redeemed';
const REDEEMED_INVITE_TOKEN_KEY = 'pharmacy-tenant-redeemed-token';
const USERNAMES_KEY = 'pharmacy-tenant-usernames';

const fieldClass = 'w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:ring-4 focus:ring-brand-100/80';
const buttonClass = 'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-3.5 text-sm font-semibold text-white shadow-lg shadow-brand-900/20 transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60';

export function TenantLogin() {
  const inviteFromUrl = new URLSearchParams(window.location.search).get('invite') || '';
  const [token, setToken] = useState(() => { try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } });
  const [identity, setIdentity] = useState<Omit<TenantIdentity, 'token'> | null>(null);
  // Remembers on this browser that an invite token was already redeemed (or the owner
  // already signed in) so the redeem section disappears and only sign-in remains.
  const [inviteRedeemed, setInviteRedeemed] = useState(() => {
    try { return localStorage.getItem(INVITE_REDEEMED_KEY) === '1'; } catch { return false; }
  });
  const [redeemedInviteToken, setRedeemedInviteToken] = useState(() => {
    try { return localStorage.getItem(REDEEMED_INVITE_TOKEN_KEY) || ''; } catch { return ''; }
  });
  // A fresh invite link (with a token that was not redeemed yet) opens the redeem form directly.
  const [mode, setMode] = useState<'signin' | 'redeem'>(() => (inviteFromUrl && (!inviteRedeemed || inviteFromUrl !== redeemedInviteToken) ? 'redeem' : 'signin'));
  const [rememberedUsernames, setRememberedUsernames] = useState<{ username: string; pharmacyId: string }[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(USERNAMES_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry.username === 'string').slice(0, 8) : [];
    } catch { return []; }
  });
  const [inviteSuggestions, setInviteSuggestions] = useState<string[]>([]);
  const [redeemUsername, setRedeemUsername] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    request<Omit<TenantIdentity, 'token'>>('/api/tenant-auth/session', token)
      .then((authIdentity) => setIdentity(authIdentity))
      .catch(() => { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ } setToken(''); })
      .finally(() => setLoading(false));
  }, [token]);

  const previewInvite = useCallback(async (value: string) => {
    const inviteToken = value.trim();
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(inviteToken)) return;
    try {
      const result = await request<{ suggestions?: string[] }>('/api/tenant-auth/invite-preview', '', { inviteToken });
      const suggestions = Array.isArray(result.suggestions) ? result.suggestions.filter((entry) => typeof entry === 'string') : [];
      setInviteSuggestions(suggestions);
      setRedeemUsername((current) => current || suggestions[0] || '');
    } catch { /* suggestions are optional */ }
  }, []);
  useEffect(() => {
    if (inviteFromUrl) void previewInvite(inviteFromUrl);
  }, [inviteFromUrl, previewInvite]);

  const rememberUsername = (username: string, pharmacyId: string) => {
    if (!username) return;
    setRememberedUsernames((entries) => {
      const next = [{ username, pharmacyId }, ...entries.filter((entry) => !(entry.username === username && entry.pharmacyId === pharmacyId))].slice(0, 8);
      try { localStorage.setItem(USERNAMES_KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
      return next;
    });
  };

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
      const usedInviteToken = String(data.get('inviteToken') || '').trim();
      try {
        localStorage.setItem(INVITE_REDEEMED_KEY, '1');
        localStorage.setItem(REDEEMED_INVITE_TOKEN_KEY, usedInviteToken);
      } catch { /* storage may be blocked (for example Safari private browsing) */ }
      setInviteRedeemed(true);
      setRedeemedInviteToken(usedInviteToken);
      try { if (window.location.search) window.history.replaceState({}, '', window.location.pathname); } catch { /* keep the invite query if history is restricted */ }
      try { sessionStorage.setItem(TOKEN_KEY, result.token); } catch { /* keep the session in memory */ }
      rememberUsername(result.owner.username, result.tenant.pharmacyId);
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
      // A successful sign-in means the owner already activated their account.
      try { localStorage.setItem(INVITE_REDEEMED_KEY, '1'); } catch { /* storage may be blocked */ }
      setInviteRedeemed(true);
      try { sessionStorage.setItem(TOKEN_KEY, result.token); } catch { /* keep the session in memory */ }
      rememberUsername(result.owner.username, result.tenant.pharmacyId);
      setToken(result.token);
      setIdentity({ owner: result.owner, tenant: result.tenant });
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  };

  const signOut = async () => {
    await request('/api/tenant-auth/signout', token, {}).catch(() => undefined);
    try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
    setToken('');
    setIdentity(null);
    setMode('signin');
    setError('');
  };

  const heroPanel = (
    <section
      className="relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex xl:p-14"
      style={{ background: 'linear-gradient(145deg, var(--pm-sidebar) 0%, rgb(var(--brand-900)) 48%, rgb(var(--brand-700)) 100%)' }}
    >
      <div className="pointer-events-none absolute -right-28 -top-28 h-96 w-96 rounded-full border border-white/10 bg-white/5" />
      <div className="pointer-events-none absolute -bottom-36 -left-24 h-[26rem] w-[26rem] rounded-full border border-white/10 bg-white/5" />
      <div className="relative flex items-center gap-3.5">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white p-1.5 shadow-lg shadow-black/10"><img src="/pharmacy-manager-icon.png" alt="" className="h-full w-full object-contain" /></span>
        <div><div className="font-semibold tracking-tight">Pharmacy Manager</div><div className="text-xs text-white/60">Owner portal</div></div>
      </div>
      <div className="relative max-w-lg py-10">
        <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-emerald-100"><Sparkles size={14} /> Your pharmacy, in control</div>
        <h2 className="text-4xl font-semibold leading-[1.1] tracking-tight xl:text-[3.35rem]">Your pharmacy, in one <span className="text-emerald-200">connected workspace.</span></h2>
        <p className="mt-5 max-w-md text-base leading-7 text-white/70">A dedicated online workspace for your pharmacy, with owner access managed securely and separately.</p>
        <div className="mt-8 grid gap-3 text-sm text-white/85">
          <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.07] px-4 py-3.5"><Building2 size={17} className="text-emerald-200" /> Dedicated workspace for your pharmacy</div>
          <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.07] px-4 py-3.5"><ShieldCheck size={17} className="text-sky-200" /> Secure owner sign-in and one-time invitations</div>
          <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.07] px-4 py-3.5"><KeyRound size={17} className="text-amber-200" /> Activate your account with your invite link</div>
        </div>
      </div>
      <p className="relative flex items-center gap-2 text-xs text-white/60"><ShieldCheck size={14} className="text-emerald-200" /> Your pharmacy records, connected securely to your owner account.</p>
    </section>
  );

  if (identity) {
    return (
      <main className="relative min-h-screen overflow-hidden bg-[#f2f6f3] p-3 sm:p-5 lg:p-6">
        <div className="pointer-events-none absolute -left-24 top-10 h-80 w-80 rounded-full bg-brand-200/40 blur-3xl" />
        <div className="pointer-events-none absolute -right-24 bottom-0 h-96 w-96 rounded-full bg-emerald-200/30 blur-3xl" />
        <div className="relative mx-auto w-full max-w-5xl overflow-hidden rounded-[2rem] border border-white/90 bg-white shadow-2xl shadow-slate-900/10">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-8">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 p-1.5 ring-1 ring-brand-100"><img src="/pharmacy-manager-icon.png" alt="" className="h-full w-full object-contain" /></span>
              <div><div className="font-semibold text-slate-900">Pharmacy Manager</div><div className="text-xs text-slate-500">Owner portal</div></div>
            </div>
            <button onClick={() => void signOut()} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:border-brand-200 hover:bg-brand-50"><LogOut size={16} />Sign out</button>
          </header>
          <div className="p-5 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 ring-1 ring-brand-100"><Building2 size={22} /></span>
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">{identity.tenant.name}</h1>
                  <p className="mt-1 text-sm text-slate-500">Welcome, {identity.owner.displayName}</p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200"><CheckCircle2 size={14} /> Owner account active</span>
            </div>

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Pharmacy ID</div>
                <div className="mt-1.5 break-all font-mono text-sm font-semibold text-slate-900">{identity.tenant.pharmacyId}</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Username</div>
                <div className="mt-1.5 font-mono text-sm font-semibold text-slate-900">@{identity.owner.username}</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Email</div>
                <div className="mt-1.5 break-all text-sm font-medium text-slate-900">{identity.owner.email}</div>
              </div>
            </div>

            <TenantWorkspace identity={identity} token={token} />
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#f2f6f3] p-3 sm:p-5 lg:p-6">
      <div className="pointer-events-none absolute -left-24 top-10 h-80 w-80 rounded-full bg-brand-200/40 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 bottom-0 h-96 w-96 rounded-full bg-emerald-200/30 blur-3xl" />
      <div className="relative mx-auto grid min-h-[calc(100vh-1.5rem)] max-w-6xl overflow-hidden rounded-[2rem] border border-white/90 bg-white shadow-2xl shadow-slate-900/10 lg:min-h-[min(740px,calc(100vh-3rem))] lg:grid-cols-[1.04fr_0.96fr]">
        {heroPanel}
        <section className="relative flex items-center justify-center bg-white px-5 py-9 sm:px-10 lg:px-12 xl:px-14">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-brand-50/60 to-transparent" />
          <div className="relative w-full max-w-md">
            <div className="mb-8 flex items-center gap-3 lg:hidden">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 p-1.5 ring-1 ring-brand-100"><img src="/pharmacy-manager-icon.png" alt="" className="h-full w-full object-contain" /></span>
              <div><div className="font-semibold text-slate-900">Pharmacy Manager</div><div className="text-xs text-slate-500">Owner portal</div></div>
            </div>
            <div className="mb-7">
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-brand-700">{mode === 'signin' ? 'Welcome back' : 'Getting started'}</p>
              <h1 className="mt-2.5 text-3xl font-bold tracking-tight text-slate-950">Pharmacy owner portal</h1>
              <p className="mt-2.5 text-sm leading-6 text-slate-500">{mode === 'signin' ? 'Sign in with your pharmacy ID, username, and password.' : 'Activate your owner account using the invitation from your platform administrator.'}</p>
            </div>
            {(!inviteRedeemed || mode === 'redeem') && (
              <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
                <button type="button" onClick={() => { setMode('signin'); setError(''); }} className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${mode === 'signin' ? 'bg-white text-brand-800 shadow-sm ring-1 ring-slate-200/70' : 'text-slate-600 hover:text-slate-900'}`}>Sign in</button>
                <button type="button" onClick={() => { setMode('redeem'); setError(''); }} className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${mode === 'redeem' ? 'bg-white text-brand-800 shadow-sm ring-1 ring-slate-200/70' : 'text-slate-600 hover:text-slate-900'}`}>Redeem invite</button>
              </div>
            )}
            <form onSubmit={mode === 'signin' ? signIn : redeem} className="space-y-4">
              {error && <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"><AlertCircle size={17} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
              {mode === 'signin' ? (
                <>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-pharmacy-id">Pharmacy ID</label><input id="tenant-pharmacy-id" className={`${fieldClass} font-mono uppercase tracking-wide`} name="pharmacyId" autoComplete="organization" required pattern="PH-[0-9A-Fa-f]{16}" placeholder="PH-XXXXXXXXXXXXXXXX" /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-username">Username</label><input id="tenant-username" className={fieldClass} name="username" autoComplete="username" list="tenant-signin-usernames" required minLength={3} maxLength={30} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,29}" placeholder="Your pharmacy username" /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-password">Password</label><input id="tenant-password" className={fieldClass} name="password" type="password" autoComplete="current-password" minLength={12} required placeholder="Enter your account password" /></div>
                </>
              ) : (
                <>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-invite">Single-use invite token</label><input id="tenant-invite" className={`${fieldClass} font-mono`} name="inviteToken" defaultValue={inviteFromUrl} onBlur={(event) => void previewInvite(event.target.value)} required placeholder="Paste your invitation token" /><p className="mt-1.5 text-xs text-slate-500">Paste the full token from your invitation email, or open the invitation link directly.</p></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-new-username">Choose a username</label><input id="tenant-new-username" className={fieldClass} name="username" autoComplete="username" list="tenant-redeem-usernames" value={redeemUsername} onChange={(event) => setRedeemUsername(event.target.value)} required minLength={3} maxLength={30} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,29}" placeholder="3–30 letters, numbers, . _ -" /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-new-password">Create owner password</label><input id="tenant-new-password" className={fieldClass} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required placeholder="At least 12 characters" /></div>
                </>
              )}
              <datalist id="tenant-signin-usernames">
                {rememberedUsernames.map((entry) => <option key={`${entry.pharmacyId}-${entry.username}`} value={entry.username}>{entry.pharmacyId}</option>)}
              </datalist>
              <datalist id="tenant-redeem-usernames">
                {inviteSuggestions.map((username) => <option key={username} value={username} />)}
              </datalist>
              <button className={buttonClass} disabled={loading}>{loading ? <Loader2 size={17} className="animate-spin" /> : <UserRound size={16} />}{loading ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Activate owner account'}{!loading && <ArrowRight size={16} />}</button>
            </form>
            <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-5 text-xs text-slate-500">
              <span>Pharmacy staff?</span>
              <a href="/" className="font-semibold text-brand-700 hover:text-brand-900">Go to staff sign in</a>
            </div>
            <VendorCredit className="mt-4 text-center lg:hidden" />
          </div>
        </section>
      </div>
    </main>
  );
}
