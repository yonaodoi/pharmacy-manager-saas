import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { setupStatus } from '@/lib/local-db';
import { useAppName } from '@/lib/appName';
import { Loader2, AlertCircle, Eye, EyeOff, ShieldCheck, Globe } from 'lucide-react';
import { Modal, Button } from '@/components/ui';
import { TailscalePanel, ConnectDevicesCard } from '@/components/Network';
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
  const [networkOpen, setNetworkOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const onPhone = deviceKind() !== 'desktop' && !isInstalled();
  const localMainComputer = typeof window !== 'undefined' && ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname.toLowerCase());

  useEffect(() => {
    setupStatus().then((status) => {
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

  const field = 'w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100';
  const title = mode === 'signin' ? 'Sign in to your pharmacy' : 'Set up your pharmacy';
  const description = mode === 'signin'
    ? 'Sign in with your pharmacy ID, username, and password.'
    : 'Create the main administrator only on a fresh data store with no existing users. Restoring pharmacy data keeps its existing accounts.';

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top_left,_rgba(16,185,129,0.12),_transparent_38%),linear-gradient(135deg,#f1f5f9,#eaf5f1)] p-3 sm:p-6 lg:p-8">
      <div className="mx-auto grid min-h-[calc(100vh-1.5rem)] max-w-6xl overflow-hidden rounded-[1.75rem] border border-white/80 bg-white shadow-2xl shadow-slate-900/10 lg:min-h-[min(760px,calc(100vh-4rem))] lg:grid-cols-[1.05fr_0.95fr]">
        <section className="relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex xl:p-14" style={{ background: 'linear-gradient(145deg, var(--pm-sidebar) 0%, rgb(var(--brand-900)) 55%, rgb(var(--brand-700)) 100%)' }}>
          <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full border border-white/10 bg-white/5" />
          <div className="absolute -bottom-36 -left-20 h-96 w-96 rounded-full border border-white/10 bg-white/5" />
          <div className="relative flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white p-1.5 shadow-lg"><img src={logoDataUrl || '/pharmacy-manager-icon.png'} alt="" className="h-full w-full object-contain" /></span>
            <div><div className="font-semibold tracking-tight">{pharmacyName || appName}</div><div className="text-xs text-white/60">{appName} · Pharmacy operations</div></div>
          </div>
          <div className="relative max-w-lg py-12">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-emerald-100"><ShieldCheck size={14} /> Your pharmacy, in control</div>
            <h2 className="text-4xl font-semibold leading-[1.12] tracking-tight xl:text-[3.25rem]">A clearer view of your pharmacy, every day.</h2>
            <p className="mt-5 max-w-md text-base leading-7 text-white/70">Manage sales, stock, batches and patient service in one calm, connected workspace.</p>
            <div className="mt-8 grid gap-3 text-sm text-white/85">
              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><span className="h-2 w-2 rounded-full bg-emerald-300" /> Batch-aware dispensing and expiry alerts</div>
              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><span className="h-2 w-2 rounded-full bg-sky-300" /> Cash, Mobile Money and customer balances</div>
              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><span className="h-2 w-2 rounded-full bg-amber-300" /> Stocktakes, daily close and useful reports</div>
            </div>
          </div>
          <div className="relative space-y-3"><p className="flex items-center gap-2 text-xs text-white/60"><ShieldCheck size={14} /> Your data stays on this pharmacy's computer.</p><VendorCredit dark /></div>
        </section>
        <section className="flex items-center justify-center bg-white px-5 py-9 sm:px-10 lg:px-12">
          <div className="w-full max-w-md">
            <div className="mb-8 flex items-center gap-3 lg:hidden">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 p-1.5"><img src={logoDataUrl || '/pharmacy-manager-icon.png'} alt="" className="h-full w-full object-contain" /></span>
              <div><div className="font-semibold text-slate-900">{pharmacyName || appName}</div><div className="text-xs text-slate-500">{appName} · Pharmacy operations</div></div>
            </div>
            {mode === null ? <div className="flex justify-center py-16 text-slate-500"><Loader2 className="animate-spin" /></div> : (
              <>
                <div className="mb-7">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-700">{mode === 'signin' ? 'Welcome back' : 'Getting started'}</p>
                  <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">{title}</h1>
                  <p className="mt-2 text-sm leading-6 text-slate-500">{description}</p>
                </div>
                <form onSubmit={submit} className="space-y-4">
                  {mode === 'signin' && (
                    <div><label className="mb-1.5 block text-sm font-medium text-slate-700">Pharmacy ID</label><input type="text" autoComplete="organization" value={pharmacyId} onChange={(event) => setPharmacyId(event.target.value.toUpperCase())} required pattern="PH-[0-9A-Fa-f]{16}" className={`${field} font-mono uppercase`} placeholder="PH-XXXXXXXXXXXXXXXX" /><p className="mt-1 text-xs text-slate-500">Ask your pharmacy manager for this ID.</p></div>
                  )}
                  {mode === 'signup' && (
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-slate-700">Email address</label>
                      <input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required className={field} placeholder="name@example.com" />
                    </div>
                  )}
                  {mode === 'signup' && (
                    <div><label className="mb-1.5 block text-sm font-medium text-slate-700">Your full name</label><input type="text" value={fullName} onChange={(event) => setFullName(event.target.value)} required className={field} placeholder="e.g. Grace Namusoke" /></div>
                  )}
                  {(mode === 'signin' || mode === 'signup') && (
                    <div><label className="mb-1.5 block text-sm font-medium text-slate-700">Username</label><input type="text" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required minLength={3} maxLength={30} pattern={'[A-Za-z0-9][A-Za-z0-9._\\x2D]{2,29}'} autoFocus={mode === 'signin'} className={field} placeholder="3-30 letters, numbers, . _ -" /></div>
                  )}
                  {(mode === 'signin' || mode === 'signup') && (
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-slate-700">Password</label>
                      <div className="relative">
                        <input type={showPassword ? 'text' : 'password'} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={6} className={`${field} pr-10`} placeholder={mode === 'signin' ? 'Enter your account password' : 'At least 6 characters'} />
                        <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" tabIndex={-1} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
                      </div>
                    </div>
                  )}
                  {mode === 'signup' && (
                    <div><label className="mb-1.5 block text-sm font-medium text-slate-700">Repeat password</label><input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} required minLength={6} className={field} /></div>
                  )}
                  {error && <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"><AlertCircle size={16} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
                  <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-700 py-3 font-semibold text-white shadow-lg shadow-brand-900/15 transition hover:bg-brand-800 disabled:opacity-60">
                    {busy && <Loader2 size={18} className="animate-spin" />}
                    {mode === 'signin' ? 'Sign in' : 'Create administrator account'}
                  </button>
                </form>
                {mode !== 'signin' && <button type="button" onClick={returnToSignIn} className="mt-4 w-full text-center text-sm font-medium text-brand-700 hover:text-brand-900">Return to sign in</button>}
                {localMainComputer && <div className="mt-6 border-t border-slate-100 pt-5">
                  <button type="button" onClick={() => setNetworkOpen(true)} className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-700 transition hover:border-brand-200 hover:bg-brand-50"><Globe size={15} className="text-brand-700" /> Network &amp; Tailscale VPN</button>
                  <p className="mt-1.5 text-center text-[0.7rem] text-slate-400">This computer's addresses and Tailscale sign-in.</p>
                </div>}
                {onPhone && <button type="button" onClick={() => setInstallOpen(true)} className="mt-3 w-full rounded-lg border border-brand-200 bg-brand-50 px-3 py-2.5 text-sm font-medium text-brand-800 transition hover:bg-brand-100">Add {appName} to this phone's home screen</button>}
                <VendorCredit className="mt-8 text-center lg:hidden" />
              </>
            )}
          </div>
        </section>
      </div>
      {installOpen && <Modal open onClose={() => setInstallOpen(false)} title="Install on this phone" size="md" footer={<Button variant="secondary" onClick={() => setInstallOpen(false)}>Close</Button>}><InstallAppCard /></Modal>}
      {networkOpen && localMainComputer && (
        <Modal open onClose={() => setNetworkOpen(false)} title="Network & Tailscale VPN" subtitle="Device addresses and Tailscale" size="lg" footer={<Button variant="secondary" onClick={() => setNetworkOpen(false)}>Close</Button>}>
          <div className="space-y-4"><TailscalePanel /><ConnectDevicesCard /></div>
        </Modal>
      )}
    </div>
  );
}
