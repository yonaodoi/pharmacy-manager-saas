import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { setupStatus } from '@/lib/local-db';
import { useAppName } from '@/lib/appName';
import { AlertCircle, ArrowRight, BarChart3, Boxes, Eye, EyeOff, Loader2, ShieldCheck, ShoppingCart, Smartphone, Sparkles } from 'lucide-react';
import { Modal, Button } from '@/components/ui';
import { InstallAppCard } from '@/components/Updates';
import { deviceKind, isInstalled } from '@/lib/install';
import { VendorCredit } from '@/components/Vendor';

type AuthMode = 'signin' | 'signup' | null;

export function AuthScreen() {
  const { signIn, signUp } = useAuth();
  const appName = useAppName();
  const [pharmacyName, setPharmacyName] = useState('');
  const [pharmacyId, setPharmacyId] = useState('');
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [mode, setMode] = useState<AuthMode>(null);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [hosted, setHosted] = useState(false);
  const onPhone = deviceKind() !== 'desktop' && !isInstalled();

  useEffect(() => {
    setupStatus().then((status) => {
      // Hosted deployments use the owner sign-in at /tenant; there is no local staff setup.
      if (status.hosted) {
        setHosted(true);
        window.location.replace(status.tenantSignInUrl || '/tenant');
        return;
      }
      setMode(status.setupComplete ? 'signin' : 'signup');
      setPharmacyId(status.pharmacyId || '');
      setPharmacyName(status.pharmacyName || '');
      setLogoDataUrl(status.logoDataUrl || null);
    }).catch(() => setMode('signin'));
  }, []);

  const returnToSignIn = () => {
    setError(null);
    setPassword('');
    setConfirm('');
    setMode('signin');
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (mode === 'signup' && password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') {
        const result = await signIn(pharmacyId.trim(), username.trim(), password);
        if (result.error) setError(result.error);
      } else if (mode === 'signup') {
        const result = await signUp(email.trim(), username.trim(), password, fullName.trim() || 'Pharmacy Owner');
        if (result.error) setError(result.error);
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : String(requestError));
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:ring-4 focus:ring-brand-100/80';
  const title = mode === 'signin' ? 'Sign in to your pharmacy' : 'Set up your pharmacy';
  const description = mode === 'signin'
    ? 'Sign in with your pharmacy ID, username, and password.'
    : 'Create the main administrator only on a fresh data store with no existing users. Restoring pharmacy data keeps its existing accounts.';
  const heroFeatures = [
    { Icon: ShoppingCart, title: 'Fast point of sale', text: 'Quick dispensing, receipts and flexible payment methods.' },
    { Icon: Boxes, title: 'Stock that stays in control', text: 'Batch tracking, low-stock alerts and expiry watch.' },
    { Icon: BarChart3, title: 'Reports you can act on', text: 'Daily sales, profit, debts, purchases and accounting.' },
  ];

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#f2f6f3] p-3 sm:p-5 lg:p-6">
      <div className="pointer-events-none absolute -left-24 top-10 h-80 w-80 rounded-full bg-brand-200/40 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 bottom-0 h-96 w-96 rounded-full bg-emerald-200/30 blur-3xl" />
      <div className="relative mx-auto grid min-h-[calc(100vh-1.5rem)] max-w-7xl overflow-hidden rounded-[2rem] border border-white/90 bg-white shadow-2xl shadow-slate-900/10 lg:min-h-[min(780px,calc(100vh-3rem))] lg:grid-cols-[1.06fr_0.94fr]">
        <section
          className="relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex xl:p-14"
          style={{ background: 'linear-gradient(145deg, var(--pm-sidebar) 0%, rgb(var(--brand-900)) 48%, rgb(var(--brand-700)) 100%)' }}
        >
          <div className="pointer-events-none absolute -right-28 -top-28 h-96 w-96 rounded-full border border-white/10 bg-white/5" />
          <div className="pointer-events-none absolute -bottom-36 -left-24 h-[26rem] w-[26rem] rounded-full border border-white/10 bg-white/5" />
          <div className="pointer-events-none absolute right-16 top-1/3 h-40 w-40 rounded-full bg-emerald-300/10 blur-2xl" />
          <div className="relative flex items-center gap-3.5">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white p-1.5 shadow-lg shadow-black/10">
              <img src={logoDataUrl || '/pharmacy-manager-icon.png'} alt="" className="h-full w-full object-contain" />
            </span>
            <div>
              <div className="font-semibold tracking-tight">{pharmacyName || appName}</div>
              <div className="text-xs text-white/60">{appName} · Pharmacy operations</div>
            </div>
          </div>

          <div className="relative max-w-xl py-10">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-emerald-100 backdrop-blur">
              <Sparkles size={14} /> Calm, connected pharmacy management
            </div>
            <h2 className="text-4xl font-semibold leading-[1.1] tracking-tight xl:text-[3.35rem]">
              A clearer view of your pharmacy, <span className="text-emerald-200">every day.</span>
            </h2>
            <p className="mt-5 max-w-md text-base leading-7 text-white/70">
              Sales, stock, batches and patient service in one thoughtful workspace built for busy pharmacy teams.
            </p>
            <div className="mt-8 grid gap-3">
              {heroFeatures.map(({ Icon, title: featureTitle, text }) => (
                <div key={featureTitle} className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/[0.07] px-4 py-3.5 backdrop-blur-sm">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-emerald-200 ring-1 ring-white/10"><Icon size={17} /></span>
                  <div>
                    <div className="text-sm font-semibold text-white">{featureTitle}</div>
                    <div className="mt-0.5 text-xs leading-5 text-white/60">{text}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="relative flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
            <p className="flex items-center gap-2 text-xs text-white/60"><ShieldCheck size={14} className="text-emerald-200" /> Secure access for your pharmacy team.</p>
            <VendorCredit dark />
          </div>
        </section>

        <section className="relative flex items-center justify-center bg-white px-5 py-9 sm:px-10 lg:px-12 xl:px-16">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-brand-50/60 to-transparent" />
          <div className="relative w-full max-w-md">
            <div className="mb-8 flex items-center gap-3 lg:hidden">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 p-1.5 ring-1 ring-brand-100"><img src={logoDataUrl || '/pharmacy-manager-icon.png'} alt="" className="h-full w-full object-contain" /></span>
              <div><div className="font-semibold text-slate-900">{pharmacyName || appName}</div><div className="text-xs text-slate-500">{appName} · Pharmacy operations</div></div>
            </div>
            {hosted ? (
              <div className="rounded-xl border border-brand-100 bg-brand-50 px-4 py-5 text-sm text-brand-900">
                <p className="font-semibold">Owner sign-in</p>
                <p className="mt-1 text-brand-800/80">This hosted pharmacy opens with the owner account. Taking you to the owner sign-in&hellip;</p>
                <a href="/tenant" className="mt-3 inline-flex font-semibold text-brand-700 hover:text-brand-900">Continue to /tenant</a>
              </div>
            ) : mode === null ? <div className="flex justify-center py-16 text-slate-500"><Loader2 className="animate-spin" /></div> : (
              <>
                <div className="mb-7">
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-brand-700">{mode === 'signin' ? 'Welcome back' : 'Getting started'}</p>
                  <h1 className="mt-2.5 text-3xl font-bold tracking-tight text-slate-950 sm:text-[2.1rem]">{title}</h1>
                  <p className="mt-2.5 text-sm leading-6 text-slate-500">{description}</p>
                </div>
                <form onSubmit={submit} className="space-y-4">
                  {mode === 'signin' && (
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="auth-pharmacy-id">Pharmacy ID</label>
                      <input id="auth-pharmacy-id" type="text" autoComplete="organization" value={pharmacyId} onChange={(event) => setPharmacyId(event.target.value.toUpperCase())} required pattern="PH-[0-9A-Fa-f]{16}" className={`${field} font-mono uppercase tracking-wide`} placeholder="PH-XXXXXXXXXXXXXXXX" />
                      <p className="mt-1.5 text-xs text-slate-500">Ask your pharmacy manager for this ID.</p>
                    </div>
                  )}
                  {mode === 'signup' && (
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="auth-email">Email address</label>
                      <input id="auth-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required className={field} placeholder="name@example.com" />
                    </div>
                  )}
                  {mode === 'signup' && (
                    <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="auth-full-name">Your full name</label><input id="auth-full-name" type="text" value={fullName} onChange={(event) => setFullName(event.target.value)} required className={field} placeholder="e.g. Grace Namusoke" /></div>
                  )}
                  {(mode === 'signin' || mode === 'signup') && (
                    <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="auth-username">Username</label><input id="auth-username" type="text" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required minLength={3} maxLength={30} pattern={'[A-Za-z0-9][A-Za-z0-9._\\x2D]{2,29}'} autoFocus={mode === 'signin'} className={field} placeholder="3-30 letters, numbers, . _ -" /></div>
                  )}
                  {(mode === 'signin' || mode === 'signup') && (
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="auth-password">Password</label>
                      <div className="relative">
                        <input id="auth-password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={6} className={`${field} pr-11`} placeholder={mode === 'signin' ? 'Enter your account password' : 'At least 6 characters'} />
                        <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" tabIndex={-1} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
                      </div>
                    </div>
                  )}
                  {mode === 'signup' && (
                    <div><label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="auth-confirm">Repeat password</label><input id="auth-confirm" type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} required minLength={6} className={field} /></div>
                  )}
                  {error && <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"><AlertCircle size={17} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
                  <button type="submit" disabled={busy} className="group flex w-full items-center justify-center gap-2 rounded-xl bg-brand-700 py-3.5 font-semibold text-white shadow-lg shadow-brand-900/20 transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60">
                    {busy ? <Loader2 size={18} className="animate-spin" /> : null}
                    {mode === 'signin' ? 'Sign in' : 'Create administrator account'}
                    {!busy && <ArrowRight size={17} className="transition group-hover:translate-x-0.5" />}
                  </button>
                </form>
                {mode !== 'signin' && <button type="button" onClick={returnToSignIn} className="mt-4 w-full text-center text-sm font-medium text-brand-700 hover:text-brand-900">Return to sign in</button>}
                {onPhone && <button type="button" onClick={() => setInstallOpen(true)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2.5 text-sm font-medium text-brand-800 transition hover:bg-brand-100"><Smartphone size={16} />Add {appName} to this phone&apos;s home screen</button>}
                <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-5 text-xs text-slate-500">
                  <span>Pharmacy owner?</span>
                  <a href="/tenant" className="font-semibold text-brand-700 hover:text-brand-900">Open owner portal</a>
                </div>
                <VendorCredit className="mt-4 text-center lg:hidden" />
              </>
            )}
          </div>
        </section>
      </div>
      {installOpen && <Modal open onClose={() => setInstallOpen(false)} title="Install on this phone" size="md" footer={<Button variant="secondary" onClick={() => setInstallOpen(false)}>Close</Button>}><InstallAppCard /></Modal>}
    </div>
  );
}
