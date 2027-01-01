import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, Building2, CheckCircle2, KeyRound, Loader2, ShieldCheck, Sparkles, UserRound } from 'lucide-react';
import { VendorCredit } from '@/components/Vendor';
import { tenantRequest as request } from '@/lib/tenant-api';
import { setTenantSessionToken, tenantSessionToken } from '@/lib/local-db';
import { PHARMACY_ID_INPUT_PATTERN, PHARMACY_ID_PLACEHOLDER } from '@/lib/pharmacy-id';

const ACTIVATED_USERNAME_KEY = 'pharmacy-tenant-activated-username';

const fieldClass = 'w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:ring-4 focus:ring-brand-100/80';
const buttonClass = 'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-3.5 text-sm font-semibold text-white shadow-lg shadow-brand-900/20 transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60';

type Mode = 'signin' | 'redeem' | 'forgot' | 'reset';

export function TenantLogin({ activation = false }: { activation?: boolean }) {
  const query = new URLSearchParams(window.location.search);
  const resetToken = activation ? '' : window.location.pathname.match(/^\/tenant\/reset\/([A-Za-z0-9_-]{43})\/?$/)?.[1] || '';
  const inviteFromUrl = activation ? query.get('invite') || '' : '';
  const activated = !activation && query.get('activated') === '1';
  const [token, setToken] = useState(() => tenantSessionToken() || '');
  // /tenant-activate is activation only; /tenant is sign-in only (plus password reset/help).
  const [mode, setMode] = useState<Mode>(() => (activation ? 'redeem' : resetToken ? 'reset' : 'signin'));
  const [inviteSuggestions, setInviteSuggestions] = useState<string[]>([]);
  const [redeemUsername, setRedeemUsername] = useState('');
  const [activatedUsername] = useState(() => {
    if (!activated) return '';
    try { const name = sessionStorage.getItem(ACTIVATED_USERNAME_KEY) || ''; sessionStorage.removeItem(ACTIVATED_USERNAME_KEY); return name; } catch { return ''; }
  });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(() => (activated ? 'Your account is activated. Sign in with your username and password.' : ''));
  const [loading, setLoading] = useState(false);

  // Invitations that still point to the old /tenant?invite=... address are forwarded to
  // the dedicated activation page so old emails keep working.
  useEffect(() => {
    if (activation) return;
    const invite = new URLSearchParams(window.location.search).get('invite');
    if (invite) window.location.replace(`/tenant-activate?invite=${encodeURIComponent(invite)}`);
  }, [activation]);

  useEffect(() => {
    // A reset link must stay usable even if this browser still holds an owner session.
    if (activation || !token || resetToken) return;
    setLoading(true);
    // A stored owner session opens the full Pharmacy Manager app.
    request('/api/tenant-auth/session', token)
      .then(() => { window.location.assign('/'); })
      .catch(() => { setTenantSessionToken(null); setToken(''); })
      .finally(() => setLoading(false));
  }, [activation, token, resetToken]);

  const previewInvite = useCallback(async (value: string) => {
    const inviteToken = value.trim();
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(inviteToken)) return;
    try {
      const result = await request<{ suggestions?: string[]; inviteStatus?: string }>('/api/tenant-auth/invite-preview', '', { inviteToken });
      if (result.inviteStatus === 'already_activated') {
        // The invitation was already used to activate the account. Never leave the
        // owner on a dead activation form: send them to the /tenant sign-in page.
        window.location.replace('/tenant?activated=1');
        return;
      }
      if (result.inviteStatus === 'expired') setError('This invitation has expired. Ask your platform administrator to reinvite you.');
      // Links issued before used invitations were remembered look unknown; point the
      // owner to sign-in instead of leaving them on a form that cannot succeed.
      if (result.inviteStatus === 'invalid') setError('This activation link is no longer valid. If your account is already activated, sign in instead.');
      const suggestions = Array.isArray(result.suggestions) ? result.suggestions.filter((entry) => typeof entry === 'string') : [];
      setInviteSuggestions(suggestions);
      setRedeemUsername((current) => current || suggestions[0] || '');
    } catch { /* suggestions are optional */ }
  }, []);
  useEffect(() => {
    if (inviteFromUrl) void previewInvite(inviteFromUrl);
  }, [inviteFromUrl, previewInvite]);

  const redeem = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setLoading(true); setError(''); setNotice('');
    try {
      await request<{ token: string }>('/api/tenant-auth/redeem', '', {
        inviteToken: data.get('inviteToken'),
        username: data.get('username'),
        password: data.get('password'),
      });
      // Activation does not sign the owner in: it sends them to the /tenant sign-in
      // page with their new username filled in.
      setTenantSessionToken(null);
      try { sessionStorage.setItem(ACTIVATED_USERNAME_KEY, String(data.get('username') || '')); } catch { /* storage may be blocked */ }
      window.location.assign('/tenant?activated=1');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  };

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setLoading(true); setError(''); setNotice('');
    try {
      const result = await request<{ token: string }>('/api/tenant-auth/signin', '', {
        pharmacyId: data.get('pharmacyId'),
        username: data.get('username'),
        password: data.get('password'),
      });
      setTenantSessionToken(result.token);
      window.location.assign('/');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  };

  const requestReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setLoading(true); setError(''); setNotice('');
    try {
      const result = await request<{ message?: string }>('/api/tenant-auth/password-reset/request', '', {
        pharmacyId: data.get('pharmacyId'),
        username: data.get('username'),
      });
      setNotice(result.message || 'If those details match an active owner account, a password reset link will be sent to the email on file.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  };

  const confirmReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') || '');
    if (password !== data.get('confirmPassword')) {
      setError('The passwords do not match.');
      return;
    }
    setLoading(true); setError(''); setNotice('');
    try {
      await request('/api/tenant-auth/password-reset/confirm', '', { token: resetToken, password });
      setTenantSessionToken(null);
      setToken('');
      try { window.history.replaceState({}, '', '/tenant'); } catch { /* ignore */ }
      setMode('signin');
      setNotice('Password reset. Sign in with your new password.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  };

  const eyebrow = mode === 'signin' ? 'Welcome back' : mode === 'redeem' ? 'Activate your account' : mode === 'forgot' ? 'Account help' : 'Password recovery';
  const heading = mode === 'redeem' ? 'Activate your owner account' : 'Pharmacy owner portal';
  const description = mode === 'signin'
    ? 'Sign in with your pharmacy ID, username, and password.'
    : mode === 'redeem'
      ? 'Activate your owner account using the invitation from your platform administrator.'
      : mode === 'forgot'
        ? 'Enter your pharmacy ID and username. If they match an active owner account, we will email a password reset link to the address on file.'
        : 'Choose a new password for your owner account.';
  const submitLabel = mode === 'signin' ? 'Sign in' : mode === 'redeem' ? 'Activate owner account' : mode === 'forgot' ? 'Send reset link' : 'Set new password';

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
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-brand-700">{eyebrow}</p>
              <h1 className="mt-2.5 text-3xl font-bold tracking-tight text-slate-950">{heading}</h1>
              <p className="mt-2.5 text-sm leading-6 text-slate-500">{description}</p>
            </div>
            <form onSubmit={mode === 'signin' ? signIn : mode === 'redeem' ? redeem : mode === 'forgot' ? requestReset : confirmReset} className="space-y-4">
              {error && <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"><AlertCircle size={17} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
              {notice && <div role="status" className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-800"><CheckCircle2 size={17} className="mt-0.5 shrink-0" /><span>{notice}</span></div>}
              {mode === 'signin' && (
                <>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-pharmacy-id">Pharmacy ID</label><input id="tenant-pharmacy-id" className={`${fieldClass} font-mono uppercase tracking-wide`} name="pharmacyId" autoComplete="organization" required pattern={PHARMACY_ID_INPUT_PATTERN} placeholder={PHARMACY_ID_PLACEHOLDER} /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-username">Username</label><input id="tenant-username" className={fieldClass} name="username" autoComplete="off" defaultValue={activatedUsername} required minLength={3} maxLength={30} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,29}" placeholder="Your pharmacy username" /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-password">Password</label><input id="tenant-password" className={fieldClass} name="password" type="password" autoComplete="current-password" minLength={6} required placeholder="Enter your account password" /></div>
                  <div className="flex justify-end">
                    <button type="button" onClick={() => { setMode('forgot'); setError(''); setNotice(''); }} className="text-xs font-semibold text-brand-700 underline decoration-brand-200 underline-offset-4 hover:text-brand-900">Forgot password?</button>
                  </div>
                </>
              )}
              {mode === 'redeem' && (
                <>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-invite">Single-use invite token</label><input id="tenant-invite" className={`${fieldClass} font-mono`} name="inviteToken" defaultValue={inviteFromUrl} onBlur={(event) => void previewInvite(event.target.value)} required placeholder="Paste your invitation token" /><p className="mt-1.5 text-xs text-slate-500">Paste the full token from your invitation email, or open the invitation link directly.</p></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-new-username">Choose a username</label><input id="tenant-new-username" className={fieldClass} name="username" autoComplete="username" list="tenant-redeem-usernames" value={redeemUsername} onChange={(event) => setRedeemUsername(event.target.value)} required minLength={3} maxLength={30} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,29}" placeholder="3–30 letters, numbers, . _ -" /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-new-password">Create owner password</label><input id="tenant-new-password" className={fieldClass} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required placeholder="At least 12 characters" /></div>
                  <datalist id="tenant-redeem-usernames">
                    {inviteSuggestions.map((username) => <option key={username} value={username} />)}
                  </datalist>
                </>
              )}
              {mode === 'forgot' && (
                <>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-reset-pharmacy-id">Pharmacy ID</label><input id="tenant-reset-pharmacy-id" className={`${fieldClass} font-mono uppercase tracking-wide`} name="pharmacyId" autoComplete="organization" required pattern={PHARMACY_ID_INPUT_PATTERN} placeholder={PHARMACY_ID_PLACEHOLDER} /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-reset-username">Username</label><input id="tenant-reset-username" className={fieldClass} name="username" autoComplete="off" required minLength={3} maxLength={30} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,29}" placeholder="Your pharmacy username" /></div>
                </>
              )}
              {mode === 'reset' && (
                <>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-reset-password">New password</label><input id="tenant-reset-password" className={fieldClass} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required placeholder="At least 12 characters" /></div>
                  <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="tenant-reset-confirm">Confirm new password</label><input id="tenant-reset-confirm" className={fieldClass} name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required placeholder="Repeat your new password" /></div>
                </>
              )}
              <button className={buttonClass} disabled={loading}>{loading ? <Loader2 size={17} className="animate-spin" /> : mode === 'forgot' || mode === 'reset' ? <KeyRound size={16} /> : <UserRound size={16} />}{loading ? 'Please wait…' : submitLabel}{!loading && <ArrowRight size={16} />}</button>
            </form>
            {(mode === 'forgot' || mode === 'reset') && (
              <button type="button" onClick={() => { if (resetToken) setTenantSessionToken(null); try { window.history.replaceState({}, '', '/tenant'); } catch { /* ignore */ } setToken(''); setMode('signin'); setError(''); setNotice(''); }} className="mt-4 w-full text-center text-sm font-medium text-slate-600 underline decoration-slate-300 underline-offset-4 hover:text-slate-900">Back to sign in</button>
            )}
            {mode === 'signin' && (
              <p className="mt-5 text-center text-sm text-slate-500">Have an invitation? <a href="/tenant-activate" className="font-semibold text-brand-700 hover:text-brand-900">Activate your account</a></p>
            )}
            {activation && (
              <p className="mt-5 text-center text-sm text-slate-500">Already activated? <a href="/tenant" className="font-semibold text-brand-700 hover:text-brand-900">Sign in</a></p>
            )}
            <VendorCredit className="mt-6 text-center lg:hidden" />
          </div>
        </section>
      </div>
    </main>
  );
}
