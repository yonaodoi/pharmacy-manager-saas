import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Activity, Building2, Check, CircleAlert, Copy, LogOut, Mail, Plus, RefreshCw, ShieldCheck, Users } from 'lucide-react';

type Tenant = {
  id: string;
  pharmacy_id: string;
  name: string;
  slug: string;
  status: 'provisioning' | 'active' | 'suspended';
  plan_code: string;
  subscription_status: string;
  subscription_expires_at?: string | null;
  owner_email?: string | null;
  owner_display_name?: string | null;
  owner_username?: string | null;
  owner_status?: string | null;
  owner_invite_expires_at?: string | null;
  created_at: string;
};
type Overview = {
  tenants: { total: number; active: number; suspended: number };
  owners: { invited: number; active: number };
  activity: Array<{ id: number; action: string; tenant_id: string | null; created_at: string }>;
  usage: { tracked: boolean };
};
type PlatformToken = {
  id: string;
  tenant_id: string;
  label: string;
  token_prefix: string;
  status: 'active' | 'revoked';
  expires_at?: string | null;
  created_at: string;
  revoked_at?: string | null;
  last_used_at?: string | null;
  tenant_name?: string;
  tenant_pharmacy_id?: string;
};
type PlatformAdmin = {
  id: string;
  email: string;
  active: boolean;
  created_at: string;
};
type AuthMode = 'sign-in' | 'create-admin' | 'request-reset' | 'confirm-reset';
type PlanOption = {
  value: string;
  label: string;
  tagline: string;
  covers: string[];
};
const PLAN_OPTIONS: PlanOption[] = [
  {
    value: 'trial',
    label: 'Trial',
    tagline: 'Evaluate the core pharmacy workflow.',
    covers: ['Point of Sale & receipts', 'Products, stock & expiry alerts', 'Basic sales reports', 'Owner account setup'],
  },
  {
    value: 'basic',
    label: 'Basic',
    tagline: 'Daily sales and stock control for one pharmacy.',
    covers: ['Everything in Trial', 'Purchases & suppliers', 'Customers & credit sales', 'Stocktake', 'Stock & purchase reports'],
  },
  {
    value: 'standard',
    label: 'Standard',
    tagline: 'Complete day-to-day pharmacy operations.',
    covers: ['Everything in Basic', 'Expenses tracking', 'Full reporting suite', 'Staff accounts & permissions', 'Audit trail'],
  },
  {
    value: 'premium',
    label: 'Premium',
    tagline: 'Full operational and financial control.',
    covers: ['Everything in Standard', 'Accounting & ledger', 'Profit & loss, balance sheet & cash flow', 'Advanced reconciliation reports', 'Priority support'],
  },
  {
    value: 'enterprise',
    label: 'Enterprise',
    tagline: 'Tailored rollout for larger pharmacy groups.',
    covers: ['Everything in Premium', 'Dedicated onboarding & training', 'Data migration assistance', 'Integrations (EFRIS, Glovo)', 'Priority support & custom setup'],
  },
];
const TOKEN_KEY = 'pharmacy-platform-session';
class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
const request = async <T,>(route: string, token: string, body?: unknown, method?: string): Promise<T> => {
  const response = await fetch(route, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(result.error || `Request failed (${response.status}).`, response.status);
  return result as T;
};
const label = (value: string) => value.replace(/_/g, ' ').replace(/\b\w/g, (letter: string) => letter.toUpperCase());
const planFor = (value: string): PlanOption => PLAN_OPTIONS.find((plan) => plan.value === value)
  || { value, label: label(value), tagline: 'Custom package coverage.', covers: ['Custom coverage — confirm details with the platform administrator.'] };
const tenantSlugFromName = (name: string) => name
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 50)
  .replace(/-+$/g, '');
const fieldClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100';
const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButtonClass = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50';
const planCoverageClass = 'flex items-start gap-2';

export function PlatformDashboard() {
  const [initialReset] = useState(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const pathToken = window.location.pathname.match(/^\/platform\/reset\/([A-Za-z0-9_-]{43})\/?$/)?.[1] || '';
    return {
      token: searchParams.get('reset') || pathToken,
      isResetLink: searchParams.has('reset') || Boolean(pathToken),
    };
  });
  const resetToken = initialReset.token;
  const [authMode, setAuthMode] = useState<AuthMode>(() => initialReset.isResetLink ? 'confirm-reset' : 'sign-in');
  const [token, setToken] = useState(() => { try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } });
  const [adminEmail, setAdminEmail] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [setupComplete, setSetupComplete] = useState(true);
  const [bootstrapConfigured, setBootstrapConfigured] = useState(false);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [tokens, setTokens] = useState<PlatformToken[]>([]);
  const [admins, setAdmins] = useState<PlatformAdmin[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [adminOpen, setAdminOpen] = useState(false);
  const [inviteTenant, setInviteTenant] = useState<Tenant | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [inviteNotice, setInviteNotice] = useState<{ tenantId: string; email: string; expiresInDays: number; reinvited: boolean } | null>(null);
  const [tokenTenant, setTokenTenant] = useState<Tenant | null>(null);
  const [issuedToken, setIssuedToken] = useState<{ tenantName: string; token: string; label: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [tenantName, setTenantName] = useState('');
  const [tenantSlug, setTenantSlug] = useState('');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);

  const load = useCallback(async (sessionToken: string) => {
    const [tenantResult, summary, tokenResult, adminResult] = await Promise.all([
      request<{ tenants: Tenant[] }>('/api/platform/tenants', sessionToken),
      request<Overview>('/api/platform/overview', sessionToken),
      request<{ tokens: PlatformToken[] }>('/api/platform/tokens', sessionToken).catch(() => ({ tokens: [] })),
      request<{ admins: PlatformAdmin[] }>('/api/platform/admins', sessionToken).catch(() => ({ admins: [] })),
    ]);
    setTenants(tenantResult.tenants);
    setTokens(tokenResult.tokens);
    setAdmins(adminResult.admins);
    setOverview(summary);
  }, []);

  useEffect(() => {
    void request<{ setupComplete: boolean; bootstrapConfigured: boolean }>('/api/platform/setup-status', '')
      .then((result) => { setSetupComplete(result.setupComplete); setBootstrapConfigured(result.bootstrapConfigured); })
      .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
  }, []);
  useEffect(() => {
    if (!token || authMode !== 'sign-in') return;
    setLoading(true);
    request<{ admin: { email: string } }>('/api/platform/session', token)
      .then(async (result) => {
        setAdminEmail(result.admin.email);
        try {
          await load(token);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      })
      .catch((cause) => {
        if (cause instanceof ApiError && cause.status === 401) {
          sessionStorage.removeItem(TOKEN_KEY);
          setToken('');
          return;
        }
        setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => setLoading(false));
  }, [token, load, authMode]);

  const authenticate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const creatingAdmin = authMode === 'create-admin';
    if (creatingAdmin && data.get('password') !== data.get('confirmPassword')) {
      setError('The passwords do not match.');
      return;
    }
    setLoading(true); setError('');
    try {
      const useBootstrap = creatingAdmin || !setupComplete;
      const path = useBootstrap ? '/api/platform/bootstrap' : '/api/platform/login';
      const body = useBootstrap
        ? { email: data.get('email'), password: data.get('password'), bootstrapSecret: data.get('bootstrapSecret') }
        : { email: data.get('email'), password: data.get('password') };
      const result = await request<{ token: string; admin: { email: string } }>(path, '', body);
      sessionStorage.setItem(TOKEN_KEY, result.token);
      setAuthMode('sign-in');
      setAdminEmail(result.admin.email); setToken(result.token); setNotice(''); setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  };

  const requestPasswordReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setLoading(true); setError(''); setNotice('');
    try {
      const result = await request<{ message: string }>('/api/platform/password-reset/request', '', { email: data.get('email') });
      setNotice(result.message);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  };

  const confirmPasswordReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') || '');
    if (password !== data.get('confirmPassword')) {
      setError('The passwords do not match.');
      return;
    }
    setLoading(true); setError(''); setNotice('');
    try {
      await request('/api/platform/password-reset/confirm', '', { token: resetToken, password });
      window.history.replaceState({}, '', '/platform');
      sessionStorage.removeItem(TOKEN_KEY);
      setToken('');
      setAdminEmail('');
      setAuthMode('sign-in');
      setNotice('Password reset. Sign in using your new password.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  };

  const createTenant = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError(''); setNotice('');
    try {
      await request('/api/platform/tenants', token, { name: data.get('name'), slug: data.get('slug') });
      setCreateOpen(false);
      resetTenantForm();
      setNotice('Tenant registered in control-plane metadata. Business access remains disabled until tenant data migration and membership authentication are completed.');
      await load(token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const createAdmin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') || '').trim();
    const password = String(data.get('password') || '');
    if (password !== data.get('confirmPassword')) {
      setError('The passwords do not match.');
      return;
    }
    setError(''); setNotice('');
    try {
      const result = await request<{ admin: PlatformAdmin }>('/api/platform/admins', token, { email, password });
      setAdminOpen(false);
      setNotice(`Platform administrator account created for ${result.admin.email}. They can sign in at /platform using that email and password.`);
      await load(token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const resetTenantForm = () => {
    setTenantName('');
    setTenantSlug('');
    setSlugManuallyEdited(false);
  };
  const updateTenantName = (name: string) => {
    setTenantName(name);
    if (!slugManuallyEdited) setTenantSlug(tenantSlugFromName(name));
  };
  const updateTenantSlug = (slug: string) => {
    setTenantSlug(slug);
    setSlugManuallyEdited(slug !== tenantSlugFromName(tenantName));
  };
  const openTenantForm = () => {
    resetTenantForm();
    setCreateOpen(true);
  };
  const closeTenantForm = () => {
    setCreateOpen(false);
    resetTenantForm();
  };

  const setStatus = async (tenant: Tenant) => {
    const status = tenant.status === 'active' ? 'suspended' : 'active';
    setError('');
    try {
      await request(`/api/platform/tenants/${tenant.id}/status`, token, { status }, 'PATCH');
      setNotice(`Tenant status set to ${status}. This changes control metadata only; the existing pharmacy app is not tenant-isolated.`);
      await load(token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const savePlan = async (event: FormEvent<HTMLFormElement>, tenant: Tenant) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      const expiresValue = String(data.get('subscriptionExpiresAt') || '').trim();
      await request(`/api/platform/tenants/${tenant.id}`, token, {
        planCode: data.get('plan'),
        subscriptionStatus: data.get('subscription'),
        subscriptionExpiresAt: expiresValue ? new Date(`${expiresValue}T23:59:59`).toISOString() : null,
      }, 'PATCH');
      setNotice('Plan, subscription status and expiry saved. No billing or payment was initiated.');
      await load(token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const issueToken = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!tokenTenant) return;
    const data = new FormData(event.currentTarget);
    setError(''); setNotice('');
    try {
      const expiresValue = String(data.get('expiresAt') || '').trim();
      const result = await request<{ token: string; record: PlatformToken }>(`/api/platform/tenants/${tokenTenant.id}/tokens`, token, {
        label: data.get('label'),
        expiresAt: expiresValue ? new Date(`${expiresValue}T23:59:59`).toISOString() : null,
      }, 'POST');
      setIssuedToken({ tenantName: tokenTenant.name, token: result.token, label: result.record.label });
      setTokenTenant(null);
      await load(token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const revokeToken = async (record: PlatformToken) => {
    if (!window.confirm(`Revoke token "${record.label}" for ${record.tenant_name || 'this pharmacy'}?`)) return;
    setError(''); setNotice('');
    try {
      await request(`/api/platform/tokens/${record.id}/revoke`, token, {}, 'POST');
      setNotice('Subscription token revoked.');
      await load(token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const copyToken = async (value: string) => {
    setError(''); setNotice('');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable in this browser.');
      await navigator.clipboard.writeText(value);
      setNotice('Subscription token copied to clipboard.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const openInvite = (tenant: Tenant) => {
    setError(''); setNotice(''); setInviteNotice(null);
    setInviteTenant(tenant);
    setInviteEmail(tenant.owner_email || '');
    setInviteDisplayName(tenant.owner_display_name || '');
  };

  const issueOwnerInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!inviteTenant) return;
    const data = new FormData(event.currentTarget);
    try {
      const result = await request<{ owner: { email: string }; expiresInDays: number; delivery: 'email'; reinvited: boolean }>(`/api/platform/tenants/${inviteTenant.id}/owner`, token, { email: data.get('email'), displayName: data.get('displayName') });
      setInviteTenant(null); setInviteEmail(''); setInviteDisplayName('');
      setNotice('');
      setInviteNotice({ tenantId: inviteTenant.id, email: result.owner.email, expiresInDays: result.expiresInDays, reinvited: result.reinvited });
      await load(token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const signOut = async () => {
    await request('/api/platform/logout', token, {}).catch(() => undefined);
    sessionStorage.removeItem(TOKEN_KEY); setToken(''); setOverview(null); setTenants([]); setTokens([]); setAdmins([]); setAdminOpen(false);
  };
  const copyAccountLink = async (url: string, label: string) => {
    setError('');
    setNotice('');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable in this browser.');
      await navigator.clipboard.writeText(url);
      setNotice(`${label} copied to clipboard.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const platformDashboardUrl = new URL('/platform', window.location.origin).toString();
  const ownerActivationUrl = new URL('/tenant', window.location.origin).toString();
  const summaryCards: Array<{ title: string; value: string | number; Icon: typeof Building2 }> = [
    { title: 'Registered tenants', value: overview?.tenants.total ?? '—', Icon: Building2 },
    { title: 'Active tenants', value: overview?.tenants.active ?? '—', Icon: ShieldCheck },
    { title: 'Suspended tenants', value: overview?.tenants.suspended ?? '—', Icon: CircleAlert },
    { title: 'Owner accounts', value: `${overview?.owners.active ?? 0} active · ${overview?.owners.invited ?? 0} invited`, Icon: Users },
  ];

  if (authMode !== 'sign-in' || !token || !adminEmail) {
    const requestReset = authMode === 'request-reset';
    const confirmReset = authMode === 'confirm-reset';
    const createAdminMode = authMode === 'create-admin';
    return (
      <main className="min-h-screen bg-slate-100 px-4 py-12">
        <form onSubmit={requestReset ? requestPasswordReset : confirmReset ? confirmPasswordReset : authenticate} className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-lg">
          <div className="mb-6 flex items-center gap-3"><span className="rounded-xl bg-teal-100 p-3 text-teal-800"><ShieldCheck /></span><div><h1 className="text-xl font-bold text-slate-900">Pharmacy platform</h1><p className="text-sm text-slate-500">{confirmReset ? 'Reset platform administrator password' : requestReset ? 'Request a password reset' : createAdminMode ? 'Create platform administrator account' : setupComplete ? 'Platform administrator sign-in' : 'One-time administrator setup'}</p></div></div>
          {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          {notice && <p role="status" className="mb-4 rounded-lg bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}
          {requestReset && <><p className="mb-4 text-sm text-slate-600">If an active platform admin account uses that email, a reset link will be sent.</p><label className="mb-5 block text-sm font-medium text-slate-700">Administrator email<input className={`${fieldClass} mt-1`} name="email" type="email" autoComplete="username" value={resetEmail} onChange={(event) => setResetEmail(event.currentTarget.value)} required /></label></>}
          {confirmReset && <><label className="mb-4 block text-sm font-medium text-slate-700">New password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label><label className="mb-5 block text-sm font-medium text-slate-700">Confirm new password<input className={`${fieldClass} mt-1`} name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label></>}
          {createAdminMode && <><label className="mb-4 block text-sm font-medium text-slate-700">Administrator email<input className={`${fieldClass} mt-1`} name="email" type="email" autoComplete="username" required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Confirm password<input className={`${fieldClass} mt-1`} name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Admin setup key<input className={`${fieldClass} mt-1`} name="bootstrapSecret" type="password" autoComplete="off" minLength={32} required disabled={!bootstrapConfigured} /></label>{!bootstrapConfigured && <p className="mb-4 text-sm text-amber-800">The admin setup key is not configured on the server yet.</p>}</>}
          {!requestReset && !confirmReset && !createAdminMode && <><label className="mb-4 block text-sm font-medium text-slate-700">Administrator email<input className={`${fieldClass} mt-1`} name="email" type="email" autoComplete="username" required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete={setupComplete ? 'current-password' : 'new-password'} minLength={setupComplete ? 1 : 12} required /></label>{!setupComplete && <label className="mb-5 block text-sm font-medium text-slate-700">One-time bootstrap secret<input className={`${fieldClass} mt-1`} name="bootstrapSecret" type="password" autoComplete="off" minLength={32} required disabled={!bootstrapConfigured} /></label>}{!setupComplete && !bootstrapConfigured && <p className="mb-4 text-sm text-amber-800">Set a random secret of at least 32 characters in PLATFORM_ADMIN_BOOTSTRAP_SECRET, then restart the server.</p>}</>}
          <button className={`${buttonClass} w-full`} disabled={loading || (((!setupComplete && authMode === 'sign-in') || createAdminMode) && !bootstrapConfigured)}>{loading ? 'Please wait…' : confirmReset ? 'Set new password' : requestReset ? 'Send reset link' : createAdminMode ? 'Create admin account' : setupComplete ? 'Sign in' : 'Create platform admin'}</button>
          {setupComplete && authMode === 'sign-in' && <><button type="button" className="mt-4 w-full text-sm text-teal-800 underline" onClick={() => { setError(''); setNotice(''); setAuthMode('request-reset'); }}>Forgot password?</button>{bootstrapConfigured && <button type="button" className="mt-4 w-full text-sm text-teal-800 underline" onClick={() => { setError(''); setNotice(''); setAuthMode('create-admin'); }}>Create admin account</button>}</>}
          {authMode !== 'sign-in' && <button type="button" className="mt-4 w-full text-sm text-slate-600 underline" onClick={() => { window.history.replaceState({}, '', '/platform'); setError(''); setNotice(''); setAuthMode('sign-in'); }}>Back to sign in</button>}
          <p className="mt-5 text-xs leading-5 text-slate-500">The platform administrator is separate from pharmacy owner accounts. Never share this dashboard URL as a tenant login.</p>
        </form>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-4"><div className="flex items-center gap-3"><span className="rounded-xl bg-teal-100 p-2 text-teal-800"><Building2 /></span><div><h1 className="font-bold">Pharmacy platform control</h1><p className="text-xs text-slate-500">Signed in as {adminEmail}</p></div></div><button onClick={() => void signOut()} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm"><LogOut size={16} />Sign out</button></div></header>
      <div className="mx-auto max-w-7xl px-5 py-8">
        <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><strong>Control plane only.</strong> Pharmacy business data still uses the legacy shared JSON store. Do not activate real tenant access or migrate production records until all business routes are tenant-scoped and the app uses PostgreSQL.</div>
        {error && <div role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</div>}
        {notice && <div role="status" className="mb-4 rounded-lg bg-teal-50 p-3 text-sm text-teal-900">{notice}</div>}
        <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4"><h2 className="text-lg font-semibold">Account links</h2><p className="text-sm text-slate-500">Keep administrator access and pharmacy-owner account activation links together.</p></div>
          <div className="grid gap-4 md:grid-cols-2">
            <article className="rounded-lg border border-slate-200 p-4">
              <h3 className="font-semibold">Platform administrator</h3>
              <p className="mt-1 text-sm text-slate-500">Sign in here to register pharmacies and manage their accounts.</p>
              <a className="mt-3 block break-all text-sm text-teal-800 underline" href={platformDashboardUrl}>{platformDashboardUrl}</a>
              <button type="button" className="mt-3 inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-2 text-sm" onClick={() => void copyAccountLink(platformDashboardUrl, 'Admin link')}><Copy size={14} />Copy admin link</button>
            </article>
            <article className="rounded-lg border border-slate-200 p-4">
              <h3 className="font-semibold">Pharmacy owner account activation</h3>
              <p className="mt-1 text-sm text-slate-500">Email the owner an invitation; it includes their pharmacy ID and one-time activation link.</p>
              <a className="mt-3 block break-all text-sm text-teal-800 underline" href={ownerActivationUrl} target="_blank" rel="noreferrer">{ownerActivationUrl}</a>
              <button type="button" className="mt-3 inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-2 text-sm" onClick={() => void copyAccountLink(ownerActivationUrl, 'Owner activation link')}><Copy size={14} />Copy owner link</button>
            </article>
          </div>
          <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-600"><strong>Workflow:</strong> Register the pharmacy, choose <strong>Email owner invite</strong> in its row, and the owner receives their pharmacy ID and activation link by email.</p>
        </section>
        <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-lg font-semibold">Platform administrators</h2><p className="text-sm text-slate-500">Create additional accounts that can sign in here to manage pharmacies, subscriptions and platform admins.</p></div>
            <button className={buttonClass} onClick={() => { setError(''); setNotice(''); setAdminOpen(true); }}><Plus size={16} />Create admin account</button>
          </div>
          <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><thead className="border-b border-slate-200 text-xs uppercase text-slate-500"><tr><th className="py-3">Administrator</th><th>Role</th><th>Status</th><th>Created</th></tr></thead><tbody className="divide-y divide-slate-100">
            {admins.map((account) => <tr key={account.id}><td className="py-3 font-medium">{account.email}{account.email.toLowerCase() === adminEmail.toLowerCase() && <span className="ml-2 rounded-full bg-teal-50 px-2 py-0.5 text-xs font-normal text-teal-800">You</span>}</td><td className="py-3 text-xs">Platform admin</td><td className="py-3"><span className={`rounded-full px-2 py-1 text-xs ${account.active ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-600'}`}>{account.active ? 'Active' : 'Inactive'}</span></td><td className="py-3 text-xs">{new Date(account.created_at).toLocaleString()}</td></tr>)}
            {!admins.length && <tr><td colSpan={4} className="py-6 text-center text-slate-500">No platform administrators loaded. Refresh after signing in again.</td></tr>}
          </tbody></table></div>
        </section>
        <section className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {summaryCards.map(({ title, value, Icon }) => <article key={title} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex items-center justify-between text-sm text-slate-500"><span>{title}</span><Icon size={18} /></div><div className="mt-3 text-2xl font-bold">{value}</div></article>)}
        </section>
        <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Pharmacy tenants</h2><p className="text-sm text-slate-500">Register a pharmacy, set its package and subscription, and invite or reinvite the owner.</p></div><button className={buttonClass} onClick={openTenantForm}><Plus size={16} />Register tenant</button></div>

          <div className="mb-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">What each package covers</h3>
              <p className="text-xs text-slate-500">Coverage guide only — billing and package limits are not enforced in this dashboard yet.</p>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              {PLAN_OPTIONS.map((plan) => (
                <article key={plan.value} className="rounded-lg border border-slate-200 bg-white p-3">
                  <h4 className="text-sm font-semibold text-teal-900">{plan.label}</h4>
                  <p className="mt-1 text-xs leading-5 text-slate-500">{plan.tagline}</p>
                  <ul className="mt-2 space-y-1.5">
                    {plan.covers.map((item) => (
                      <li key={item} className={`${planCoverageClass} text-xs leading-4 text-slate-700`}>
                        <Check size={13} className="mt-0.5 shrink-0 text-teal-700" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>

          {!tenants.length && <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">{loading ? 'Loading tenants…' : 'No tenants have been registered.'}</div>}

          <div className="space-y-4">
            {tenants.map((tenant) => {
              const plan = planFor(tenant.plan_code);
              const statusClass = tenant.status === 'active'
                ? 'bg-teal-50 text-teal-800'
                : tenant.status === 'suspended'
                  ? 'bg-red-50 text-red-700'
                  : 'bg-amber-50 text-amber-800';
              const ownerStatusClass = tenant.owner_status === 'active'
                ? 'bg-teal-50 text-teal-800'
                : tenant.owner_status === 'suspended'
                  ? 'bg-red-50 text-red-700'
                  : 'bg-amber-50 text-amber-800';
              const invited = tenant.owner_status === 'invited';
              return (
                <article key={tenant.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900">{tenant.name}</h3>
                        <span className={`rounded-full px-2 py-1 text-xs font-medium ${statusClass}`}>{label(tenant.status)}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="font-mono text-slate-600">{tenant.pharmacy_id}</span>
                        <span>{tenant.slug}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button className={secondaryButtonClass} onClick={() => setTokenTenant(tenant)}>New token</button>
                      <button className={secondaryButtonClass} onClick={() => void setStatus(tenant)}>{tenant.status === 'active' ? 'Suspend' : 'Activate'}</button>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-4 lg:grid-cols-2">
                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Owner account</h4>
                      {tenant.owner_email ? (
                        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="text-sm font-medium text-slate-900">{tenant.owner_display_name || 'Pharmacy owner'}</div>
                            <div className="break-all text-sm text-slate-600">{tenant.owner_email}</div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              {tenant.owner_status && <span className={`rounded-full px-2 py-0.5 font-medium ${ownerStatusClass}`}>{label(tenant.owner_status)}</span>}
                              {tenant.owner_username && <span className="font-mono">@{tenant.owner_username}</span>}
                              {invited && tenant.owner_invite_expires_at && <span>Invite expires {new Date(tenant.owner_invite_expires_at).toLocaleDateString()}</span>}
                            </div>
                          </div>
                          {!tenant.owner_status || tenant.owner_status !== 'active' ? (
                            <button className={secondaryButtonClass} onClick={() => openInvite(tenant)}>
                              {invited ? <RefreshCw size={14} /> : <Mail size={14} />}
                              {invited ? 'Reinvite owner' : 'Email owner invite'}
                            </button>
                          ) : null}
                        </div>
                      ) : (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                          <p className="text-sm text-slate-500">No owner has been invited yet.</p>
                          <button className={secondaryButtonClass} onClick={() => openInvite(tenant)}><Mail size={14} />Email owner invite</button>
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Package &amp; subscription</h4>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-teal-50 px-2 py-1 text-xs font-semibold text-teal-800">{plan.label}</span>
                        <span className="text-xs text-slate-600">Subscription: <strong className="font-medium text-slate-800">{label(tenant.subscription_status)}</strong></span>
                        <span className="text-xs text-slate-600">Expires: <strong className="font-medium text-slate-800">{tenant.subscription_expires_at ? new Date(tenant.subscription_expires_at).toLocaleDateString() : 'Not set'}</strong></span>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-slate-500">{plan.tagline}</p>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {plan.covers.map((item) => <span key={item} className="rounded bg-white px-1.5 py-0.5 text-[11px] text-slate-600 ring-1 ring-slate-200">{item}</span>)}
                      </div>
                    </div>
                  </div>

                  {inviteNotice?.tenantId === tenant.id && (
                    <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-teal-50 p-3 text-sm text-teal-900">
                      <span>{inviteNotice.reinvited ? 'New invitation sent' : 'Invitation sent'} to {inviteNotice.email}. It includes the pharmacy ID and a new one-time activation link that expires in {inviteNotice.expiresInDays} days.</span>
                      <button type="button" className="shrink-0 underline" onClick={() => setInviteNotice(null)}>Dismiss</button>
                    </div>
                  )}

                  <form key={`${tenant.id}-${tenant.plan_code}-${tenant.subscription_status}-${tenant.subscription_expires_at || ''}`} onSubmit={(event) => void savePlan(event, tenant)} className="mt-4 grid gap-3 rounded-lg border border-slate-200 bg-white p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
                    <label className="block text-xs font-medium text-slate-600">Package
                      <select aria-label={`${tenant.name} plan`} name="plan" defaultValue={tenant.plan_code} className={`${fieldClass} mt-1 py-1.5`}>
                        {!PLAN_OPTIONS.some((option) => option.value === tenant.plan_code) && <option value={tenant.plan_code}>{label(tenant.plan_code)}</option>}
                        {PLAN_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-600">Subscription status
                      <input aria-label={`${tenant.name} subscription`} name="subscription" defaultValue={tenant.subscription_status} className={`${fieldClass} mt-1 py-1.5`} placeholder="trial, active, expired" />
                    </label>
                    <label className="block text-xs font-medium text-slate-600">Expiry date
                      <input aria-label={`${tenant.name} subscription expiry`} name="subscriptionExpiresAt" type="date" defaultValue={tenant.subscription_expires_at ? new Date(tenant.subscription_expires_at).toISOString().slice(0, 10) : ''} className={`${fieldClass} mt-1 py-1.5`} />
                    </label>
                    <button className={secondaryButtonClass}>Save plan</button>
                  </form>
                </article>
              );
            })}
          </div>
        </section>
        <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4"><h2 className="text-lg font-semibold">Subscription tokens</h2><p className="text-sm text-slate-500">Issue and revoke per-pharmacy access tokens. Only a token hash is stored; the full token is shown once after creation.</p></div>
          {issuedToken && <div role="status" className="mb-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-950"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{issuedToken.label} — {issuedToken.tenantName}</strong><button type="button" className="rounded border border-teal-300 bg-white px-2 py-1 text-xs" onClick={() => void copyToken(issuedToken.token)}>Copy token</button></div><code className="mt-2 block break-all rounded bg-white px-2 py-1 font-mono text-xs">{issuedToken.token}</code><button type="button" className="mt-2 text-xs underline" onClick={() => setIssuedToken(null)}>Dismiss</button></div>}
          <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead className="border-b border-slate-200 text-xs uppercase text-slate-500"><tr><th className="py-3">Pharmacy</th><th>Label</th><th>Token</th><th>Status</th><th>Expires</th><th>Created</th><th>Actions</th></tr></thead><tbody className="divide-y divide-slate-100">
            {tokens.map((record) => <tr key={record.id}><td className="py-3"><div className="font-medium">{record.tenant_name}</div><div className="font-mono text-xs text-slate-500">{record.tenant_pharmacy_id}</div></td><td className="py-3">{record.label}</td><td className="py-3 font-mono text-xs">{record.token_prefix}</td><td className="py-3"><span className={`rounded-full px-2 py-1 text-xs ${record.status === 'active' ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-600'}`}>{label(record.status)}</span></td><td className="py-3 text-xs">{record.expires_at ? new Date(record.expires_at).toLocaleDateString() : 'No expiry'}</td><td className="py-3 text-xs">{new Date(record.created_at).toLocaleString()}</td><td className="py-3">{record.status === 'active' ? <button className="rounded border border-slate-300 px-2 py-1 text-xs" onClick={() => void revokeToken(record)}>Revoke</button> : <span className="text-xs text-slate-400">Revoked</span>}</td></tr>)}
            {!tokens.length && <tr><td colSpan={7} className="py-8 text-center text-slate-500">No subscription tokens have been issued.</td></tr>}
          </tbody></table></div>
        </section>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5"><div className="mb-3 flex items-center gap-2"><Activity size={18} /><h2 className="font-semibold">Recent control activity</h2></div>{overview?.activity.length ? <ul className="divide-y divide-slate-100">{overview.activity.map((item) => <li key={item.id} className="flex justify-between gap-4 py-3 text-sm"><span>{label(item.action)}</span><time className="shrink-0 text-xs text-slate-500">{new Date(item.created_at).toLocaleString()}</time></li>)}</ul> : <p className="text-sm text-slate-500">No platform activity recorded yet.</p>}</section>
          <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Usage and service health</h2><p className="mt-3 text-sm text-amber-800">Tenant business usage is not tracked yet. Usage counts will be meaningful only after the existing pharmacy data engine is migrated to tenant-scoped PostgreSQL.</p><p className="mt-3 text-sm text-slate-600">Control-plane database: {overview ? 'Connected' : 'Checking…'}</p><p className="mt-2 text-xs text-slate-500">Plan and subscription values are metadata; no payment processor is connected.</p></section>
        </div>
      </div>
      {createOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"><form onSubmit={(event) => void createTenant(event)} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"><h2 className="mb-4 text-lg font-bold">Register a pharmacy tenant</h2><label className="mb-4 block text-sm">Pharmacy name<input name="name" className={`${fieldClass} mt-1`} value={tenantName} onChange={(event) => updateTenantName(event.currentTarget.value)} required minLength={2} maxLength={120} /></label><label className="mb-5 block text-sm">Pharmacy short ID<input name="slug" className={`${fieldClass} mt-1`} value={tenantSlug} onChange={(event) => updateTenantSlug(event.currentTarget.value)} required maxLength={50} pattern="[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])" autoCapitalize="none" /><span className="mt-1 block text-xs text-slate-500">Suggested from the pharmacy name. Use lowercase letters, numbers and hyphens; keep it unique. You can edit it.</span></label><div className="flex justify-end gap-2"><button type="button" className="rounded-lg border border-slate-300 px-4 py-2 text-sm" onClick={closeTenantForm}>Cancel</button><button className={buttonClass}>Register</button></div></form></div>}
      {inviteTenant && (() => {
        const reinviting = inviteTenant.owner_status === 'invited';
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
            <form onSubmit={(event) => void issueOwnerInvite(event)} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
              <h2 className="mb-1 text-lg font-bold">{reinviting ? 'Reinvite pharmacy owner' : 'Email owner invitation'}</h2>
              <p className="mb-1 text-sm text-slate-500">{inviteTenant.name}</p>
              <p className="mb-4 font-mono text-xs text-slate-600">Pharmacy ID: {inviteTenant.pharmacy_id}</p>
              <label className="mb-4 block text-sm">Owner name<input name="displayName" className={`${fieldClass} mt-1`} value={inviteDisplayName} onChange={(event) => setInviteDisplayName(event.currentTarget.value)} required minLength={2} maxLength={120} /></label>
              <label className="mb-5 block text-sm">Owner email<input name="email" type="email" className={`${fieldClass} mt-1`} value={inviteEmail} onChange={(event) => setInviteEmail(event.currentTarget.value)} required /></label>
              <p className="mb-4 text-xs text-amber-800">{reinviting ? 'Sending a new invitation replaces the previous activation link immediately. The owner will receive a fresh one-time link by email, valid for 7 days.' : 'We’ll email the owner their pharmacy ID and a one-time activation link. They choose their username when activating the account.'}</p>
              <div className="flex justify-end gap-2">
                <button type="button" className="rounded-lg border border-slate-300 px-4 py-2 text-sm" onClick={() => { setInviteTenant(null); setInviteEmail(''); setInviteDisplayName(''); }}>Cancel</button>
                <button className={buttonClass}>{reinviting ? 'Send new invitation' : 'Send invitation'}</button>
              </div>
            </form>
          </div>
        );
      })()}
      {tokenTenant && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"><form onSubmit={(event) => void issueToken(event)} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"><h2 className="mb-1 text-lg font-bold">Issue subscription token</h2><p className="mb-4 text-sm text-slate-500">{tokenTenant.name} · {tokenTenant.pharmacy_id}</p><label className="mb-4 block text-sm">Token label<input name="label" className={`${fieldClass} mt-1`} defaultValue="Subscription access" maxLength={120} required /></label><label className="mb-4 block text-sm">Expiry date (optional)<input name="expiresAt" type="date" className={`${fieldClass} mt-1`} /></label><p className="mb-4 text-xs text-amber-800">The full token is shown only once. Store it safely or share it with the pharmacy owner.</p><div className="flex justify-end gap-2"><button type="button" className="rounded-lg border border-slate-300 px-4 py-2 text-sm" onClick={() => setTokenTenant(null)}>Cancel</button><button className={buttonClass}>Create token</button></div></form></div>}
      {adminOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"><form onSubmit={(event) => void createAdmin(event)} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"><h2 className="mb-1 text-lg font-bold">Create platform admin account</h2><p className="mb-4 text-sm text-slate-500">This account can sign in at /platform and manage pharmacies, subscriptions and other platform admins. It is separate from pharmacy owner accounts.</p><label className="mb-4 block text-sm">Administrator email<input name="email" type="email" autoComplete="off" className={`${fieldClass} mt-1`} required /></label><label className="mb-4 block text-sm">Password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} className={`${fieldClass} mt-1`} required /><span className="mt-1 block text-xs text-slate-500">Use 12 to 1024 characters.</span></label><label className="mb-5 block text-sm">Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} className={`${fieldClass} mt-1`} required /></label><div className="flex justify-end gap-2"><button type="button" className="rounded-lg border border-slate-300 px-4 py-2 text-sm" onClick={() => setAdminOpen(false)}>Cancel</button><button className={buttonClass}>Create admin account</button></div></form></div>}
    </main>
  );
}
