import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import {
  Activity, Ban, Building2, CalendarDays, Check, CheckCheck, CheckCircle2, ChevronDown, ChevronUp, CircleAlert, ClipboardList, Copy, GitBranch, KeyRound, Layers, Loader2,
  LogOut, Link2, Mail, Phone, Plus, PlayCircle, RefreshCw, Rocket, ShieldCheck, Sparkles, UserRound, Users, XCircle,
} from 'lucide-react';
import { URS_PRIORITIES, ursNeededByDate } from '@/lib/urs';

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
  emailNotifications?: boolean;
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
  accent: string;
  badge: string;
  covers: string[];
};
type InviteFeedback = {
  kind: 'success' | 'error';
  message: string;
  email?: string;
  expiresInDays?: number;
  reinvited?: boolean;
};
type ReleaseInfo = {
  version: string;
  baseVersion?: string;
  commit?: string | null;
  branch?: string | null;
  serviceName?: string | null;
  hosted?: boolean;
  deployHookConfigured: boolean;
  deployHookError?: string | null;
  deployHookSource?: 'env' | 'platform' | null;
  lastRequest?: { at: string; ok: boolean; error?: string; deployId?: string | null } | null;
  lastPublish?: { action: string; createdAt: string; adminEmail?: string | null; deployId?: string | null } | null;
};
type ClientOrderStatus = 'new' | 'in_progress' | 'completed' | 'cancelled';
type ClientOrder = {
  id: string;
  clientName: string;
  organization?: string;
  email?: string;
  phone?: string;
  service: string;
  quantity: number;
  priority: 'normal' | 'high' | 'urgent';
  neededBy?: string;
  notes?: string;
  status: ClientOrderStatus;
  createdAt: string;
  updatedAt: string;
  createdBy?: string | null;
  updatedBy?: string | null;
};

const PLAN_OPTIONS: PlanOption[] = [
  {
    value: 'trial',
    label: 'Trial',
    tagline: 'Evaluate the core pharmacy workflow.',
    accent: 'border-t-slate-400',
    badge: 'bg-slate-100 text-slate-700',
    covers: [
      'Point of Sale & receipts',
      'Products, batches & expiry alerts',
      'Customers & credit sales',
      'Daily sales & stock dashboard',
    ],
  },
  {
    value: 'basic',
    label: 'Basic',
    tagline: 'Daily sales and stock control for one pharmacy.',
    accent: 'border-t-sky-500',
    badge: 'bg-sky-50 text-sky-700',
    covers: [
      'Everything in Trial',
      'Purchases, suppliers & receiving',
      'Stocktake & stock adjustments',
      'Expenses tracking',
      'Core sales, stock & expiry reports',
    ],
  },
  {
    value: 'standard',
    label: 'Standard',
    tagline: 'Complete day-to-day pharmacy operations.',
    accent: 'border-t-teal-500',
    badge: 'bg-teal-50 text-teal-700',
    covers: [
      'Everything in Basic',
      'Full reports library & exports',
      'Retail & Wholesale modes',
      'Staff accounts & permissions',
      'Audit trail & archived records',
    ],
  },
  {
    value: 'premium',
    label: 'Premium',
    tagline: 'Full operational and financial control.',
    accent: 'border-t-indigo-500',
    badge: 'bg-indigo-50 text-indigo-700',
    covers: [
      'Everything in Standard',
      'Accounting & bookkeeping',
      'Profit & loss, balance sheet & cash flow',
      'Net profit & reconciliation reports',
      'Priority support',
    ],
  },
  {
    value: 'enterprise',
    label: 'Enterprise',
    tagline: 'Tailored rollout for larger pharmacy groups.',
    accent: 'border-t-amber-500',
    badge: 'bg-amber-50 text-amber-800',
    covers: [
      'Everything in Premium',
      'Multi-pharmacy or group rollout',
      'Dedicated onboarding & training',
      'Data migration assistance',
      'Integrations (Glovo, EFRIS) & custom setup',
    ],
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
  || { value, label: label(value), tagline: 'Custom package coverage.', accent: 'border-t-slate-400', badge: 'bg-slate-100 text-slate-700', covers: ['Custom coverage — confirm details with the platform administrator.'] };
const tenantSlugFromName = (name: string) => name
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 50)
  .replace(/-+$/g, '');
const formatDate = (value?: string | null) => value ? new Date(value).toLocaleDateString() : '—';
const formatDay = (value?: string | null) => value ? new Date(`${value}T00:00:00`).toLocaleDateString() : '—';
const fieldClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-teal-600 focus:ring-2 focus:ring-teal-100 disabled:bg-slate-50 disabled:text-slate-500';
const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButtonClass = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';
const planCoverageClass = 'flex items-start gap-2';

const ModalShell = ({ children, maxWidth = 'max-w-md' }: { children: ReactNode; maxWidth?: string }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]">
    <div className={`max-h-[calc(100vh-2rem)] w-full ${maxWidth} overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl`}>
      {children}
    </div>
  </div>
);

const SECTION_KEY_PREFIX = 'pm-platform-section-';
/** Remembers whether a dashboard section is folded open in this browser. */
function useSectionOpen(id: string, defaultOpen = true) {
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(SECTION_KEY_PREFIX + id);
      return saved === null ? defaultOpen : saved === '1';
    } catch { return defaultOpen; }
  });
  const toggle = () => setOpen((value) => {
    const next = !value;
    try { localStorage.setItem(SECTION_KEY_PREFIX + id, next ? '1' : '0'); } catch { /* storage blocked */ }
    return next;
  });
  return [open, toggle] as const;
}
const SectionBody = ({ open, children }: { open: boolean; children: ReactNode }) => (open ? <>{children}</> : null);
const SectionToggle = ({ open, onToggle, label }: { open: boolean; onToggle: () => void; label: string }) => (
  <button type="button" onClick={onToggle} aria-expanded={open} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 shadow-sm transition hover:border-slate-400 hover:bg-slate-50">
    {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}{open ? 'Hide' : 'Show'}<span className="sr-only"> {label}</span>
  </button>
);

const ModalFeedback = ({ feedback }: { feedback: InviteFeedback | null }) => {
  if (!feedback) return null;
  return feedback.kind === 'success' ? (
    <div role="status" className="mb-4 rounded-xl border border-teal-200 bg-teal-50 p-3.5 text-sm text-teal-950">
      <div className="flex items-start gap-2.5">
        <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-teal-700" />
        <div>
          <div className="font-semibold">{feedback.reinvited ? 'New invitation sent' : 'Invitation sent'}</div>
          <p className="mt-0.5 leading-5 text-teal-900">
            We emailed {feedback.email} a fresh one-time activation link with the pharmacy ID. It expires in {feedback.expiresInDays} days.
          </p>
        </div>
      </div>
    </div>
  ) : (
    <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900">
      <div className="flex items-start gap-2.5">
        <CircleAlert size={18} className="mt-0.5 shrink-0 text-red-600" />
        <div>
          <div className="font-semibold">Invitation not sent</div>
          <p className="mt-0.5 leading-5">{feedback.message}</p>
        </div>
      </div>
    </div>
  );
};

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
  const [inviteFeedback, setInviteFeedback] = useState<InviteFeedback | null>(null);
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteNotice, setInviteNotice] = useState<{ tenantId: string; email: string; expiresInDays: number; reinvited: boolean } | null>(null);
  const [planNotice, setPlanNotice] = useState<{ tenantId: string; kind: 'success' | 'error'; message: string } | null>(null);
  const [savingPlanTenantId, setSavingPlanTenantId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tokenTenant, setTokenTenant] = useState<Tenant | null>(null);
  const [issuedToken, setIssuedToken] = useState<{ tenantName: string; token: string; label: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [tenantName, setTenantName] = useState('');
  const [tenantSlug, setTenantSlug] = useState('');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [createError, setCreateError] = useState('');
  const [adminError, setAdminError] = useState('');
  const [tokenError, setTokenError] = useState('');
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [releaseNotice, setReleaseNotice] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [publishingRelease, setPublishingRelease] = useState(false);
  const [deployHookInput, setDeployHookInput] = useState('');
  const [connectingHook, setConnectingHook] = useState(false);
  const [removingHook, setRemovingHook] = useState(false);
  const [hookNotice, setHookNotice] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [clientOrders, setClientOrders] = useState<ClientOrder[]>([]);
  const [orderNotice, setOrderNotice] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [orderPriority, setOrderPriority] = useState('normal');
  const [orderNeededBy, setOrderNeededBy] = useState(() => ursNeededByDate('normal'));
  const [ursLink, setUrsLink] = useState<{ url: string; expiresAt: string; emailedTo?: string | null; fixedPriority?: string | null; fixedNeededBy?: string | null } | null>(null);
  const [creatingUrsLink, setCreatingUrsLink] = useState(false);
  const [sendingUrsLink, setSendingUrsLink] = useState(false);
  const [ursNotice, setUrsNotice] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [ordersOpen, toggleOrders] = useSectionOpen('client-orders');
  const [tenantsOpen, toggleTenants] = useSectionOpen('pharmacy-tenants');
  const [publishingOpen, togglePublishing] = useSectionOpen('update-publishing', false);
  const [tokensOpen, toggleTokens] = useSectionOpen('subscription-tokens', false);
  const [adminsOpen, toggleAdmins] = useSectionOpen('platform-admins', false);
  const [linksOpen, toggleLinks] = useSectionOpen('account-links', false);
  const [activityOpen, toggleActivity] = useSectionOpen('control-activity', false);
  const [usageOpen, toggleUsage] = useSectionOpen('service-health', false);

  const load = useCallback(async (sessionToken: string) => {
    const [tenantResult, summary, tokenResult, adminResult, releaseResult, orderResult] = await Promise.all([
      request<{ tenants: Tenant[] }>('/api/platform/tenants', sessionToken),
      request<Overview>('/api/platform/overview', sessionToken),
      request<{ tokens: PlatformToken[] }>('/api/platform/tokens', sessionToken).catch(() => ({ tokens: [] })),
      request<{ admins: PlatformAdmin[] }>('/api/platform/admins', sessionToken).catch(() => ({ admins: [] })),
      request<{ release: ReleaseInfo | null }>('/api/platform/release', sessionToken).catch(() => ({ release: null })),
      request<{ orders: ClientOrder[] }>('/api/platform/client-orders', sessionToken).catch(() => ({ orders: [] })),
    ]);
    setTenants(tenantResult.tenants);
    setTokens(tokenResult.tokens);
    setAdmins(adminResult.admins);
    setRelease(releaseResult.release);
    setClientOrders(orderResult.orders);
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
    setCreateError('');
    try {
      await request('/api/platform/tenants', token, { name: data.get('name'), slug: data.get('slug') });
      setCreateOpen(false);
      resetTenantForm();
      setNotice('Pharmacy registered. You can now set its package and invite the owner.');
      await load(token);
    } catch (cause) { setCreateError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const createAdmin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') || '').trim();
    const password = String(data.get('password') || '');
    if (password !== data.get('confirmPassword')) {
      setAdminError('The passwords do not match.');
      return;
    }
    setAdminError('');
    try {
      const result = await request<{ admin: PlatformAdmin }>('/api/platform/admins', token, { email, password });
      setAdminOpen(false);
      setNotice(`Platform administrator account created for ${result.admin.email}. They can sign in at /platform using that email and password.`);
      await load(token);
    } catch (cause) { setAdminError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const resetTenantForm = () => {
    setTenantName('');
    setTenantSlug('');
    setSlugManuallyEdited(false);
    setCreateError('');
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
    setError(''); setNotice('');
    try {
      await request(`/api/platform/tenants/${tenant.id}/status`, token, { status }, 'PATCH');
      setNotice(`${tenant.name} is now ${status === 'active' ? 'active' : 'suspended'}.`);
      await load(token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const savePlan = async (event: FormEvent<HTMLFormElement>, tenant: Tenant) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSavingPlanTenantId(tenant.id);
    setPlanNotice(null);
    setError('');
    try {
      const expiresValue = String(data.get('subscriptionExpiresAt') || '').trim();
      await request(`/api/platform/tenants/${tenant.id}`, token, {
        planCode: data.get('plan'),
        subscriptionStatus: data.get('subscription'),
        subscriptionExpiresAt: expiresValue ? new Date(`${expiresValue}T23:59:59`).toISOString() : null,
      }, 'PATCH');
      setPlanNotice({ tenantId: tenant.id, kind: 'success', message: 'Package, subscription status and expiry saved.' });
      await load(token);
    } catch (cause) {
      setPlanNotice({ tenantId: tenant.id, kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setSavingPlanTenantId(null);
    }
  };

  const issueToken = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!tokenTenant) return;
    const data = new FormData(event.currentTarget);
    setTokenError(''); setError(''); setNotice('');
    try {
      const expiresValue = String(data.get('expiresAt') || '').trim();
      const result = await request<{ token: string; record: PlatformToken }>(`/api/platform/tenants/${tokenTenant.id}/tokens`, token, {
        label: data.get('label'),
        expiresAt: expiresValue ? new Date(`${expiresValue}T23:59:59`).toISOString() : null,
      }, 'POST');
      setIssuedToken({ tenantName: tokenTenant.name, token: result.token, label: result.record.label });
      setTokenTenant(null);
      setTokenError('');
      await load(token);
    } catch (cause) { setTokenError(cause instanceof Error ? cause.message : String(cause)); }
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

  const copyValue = async (value: string, key: string, successMessage: string) => {
    setError(''); setNotice('');
    // Safari only allows copying while the click is still being handled, and can
    // reject navigator.clipboard on older iOS or non-focused pages. Try the
    // synchronous selection copy first (selecting a plain <textarea> works in
    // Safari because it is not inside a disabled fieldset), then fall back to
    // the async Clipboard API.
    const legacyCopy = () => {
      if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.setAttribute('aria-hidden', 'true');
      area.style.position = 'fixed';
      area.style.top = '0';
      area.style.left = '-9999px';
      area.style.fontSize = '16px';
      document.body.appendChild(area);
      try {
        area.focus({ preventScroll: true });
        area.select();
        area.setSelectionRange(0, area.value.length);
        return document.execCommand('copy');
      } catch {
        return false;
      } finally {
        document.body.removeChild(area);
      }
    };
    try {
      let copied = false;
      try { copied = legacyCopy(); } catch { copied = false; }
      if (!copied && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(value);
          copied = true;
        } catch {
          copied = false;
        }
      }
      if (!copied) throw new Error('Clipboard access is unavailable in this browser. Select the link and copy it manually.');
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => current === key ? null : current), 2200);
      setNotice(successMessage);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const openInvite = (tenant: Tenant) => {
    setError(''); setNotice(''); setInviteNotice(null); setInviteFeedback(null); setInviteSubmitting(false);
    setInviteTenant(tenant);
    setInviteEmail(tenant.owner_email || '');
    setInviteDisplayName(tenant.owner_display_name || '');
  };

  const closeInvite = () => {
    setInviteTenant(null);
    setInviteEmail('');
    setInviteDisplayName('');
    setInviteFeedback(null);
    setInviteSubmitting(false);
  };

  const issueOwnerInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!inviteTenant || inviteSubmitting) return;
    const data = new FormData(event.currentTarget);
    setInviteSubmitting(true);
    setInviteFeedback(null);
    setError(''); setNotice('');
    try {
      const result = await request<{ owner: { email: string }; expiresInDays: number; delivery: 'email'; reinvited: boolean }>(`/api/platform/tenants/${inviteTenant.id}/owner`, token, { email: data.get('email'), displayName: data.get('displayName') });
      setInviteFeedback({
        kind: 'success',
        message: '',
        email: result.owner.email,
        expiresInDays: result.expiresInDays,
        reinvited: result.reinvited,
      });
      setInviteNotice({ tenantId: inviteTenant.id, email: result.owner.email, expiresInDays: result.expiresInDays, reinvited: result.reinvited });
      await load(token).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
    } catch (cause) {
      setInviteFeedback({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setInviteSubmitting(false);
    }
  };

  const publishRelease = async () => {
    if (publishingRelease) return;
    setPublishingRelease(true);
    setReleaseNotice(null);
    try {
      const result = await request<{ release: ReleaseInfo; message: string }>('/api/platform/release/publish', token, {});
      setRelease(result.release);
      setReleaseNotice({ kind: 'success', message: result.message });
      await load(token).catch(() => undefined);
    } catch (cause) {
      setReleaseNotice({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setPublishingRelease(false);
    }
  };

  const connectDeployHook = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (connectingHook) return;
    const url = deployHookInput.trim();
    if (!url) { setHookNotice({ kind: 'error', message: 'Paste the Render deploy hook URL first.' }); return; }
    setConnectingHook(true); setHookNotice(null);
    try {
      const result = await request<{ release: ReleaseInfo; message: string }>('/api/platform/release/deploy-hook', token, { url });
      setRelease(result.release);
      setDeployHookInput('');
      setHookNotice({ kind: 'success', message: result.message });
    } catch (cause) {
      setHookNotice({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setConnectingHook(false);
    }
  };

  const disconnectDeployHook = async () => {
    if (removingHook) return;
    setRemovingHook(true); setHookNotice(null); setReleaseNotice(null);
    try {
      const result = await request<{ release: ReleaseInfo; message: string }>('/api/platform/release/deploy-hook', token, undefined, 'DELETE');
      setRelease(result.release);
      setHookNotice({ kind: 'success', message: result.message });
    } catch (cause) {
      setHookNotice({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setRemovingHook(false);
    }
  };

  const recordClientOrder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingOrder) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setSavingOrder(true); setOrderNotice(null);
    try {
      const result = await request<{ order: ClientOrder }>('/api/platform/client-orders', token, {
        clientName: data.get('clientName'),
        organization: data.get('organization'),
        email: data.get('email'),
        phone: data.get('phone'),
        service: data.get('service'),
        quantity: Number(data.get('quantity') || 1),
        priority: data.get('priority'),
        neededBy: data.get('neededBy') || '',
        notes: data.get('notes'),
      });
      setClientOrders((orders) => [result.order, ...orders]);
      form.reset();
      setOrderPriority('normal');
      setOrderNeededBy(ursNeededByDate('normal'));
      setOrderNotice({ kind: 'success', message: `Order from ${result.order.clientName} recorded.` });
    } catch (cause) {
      setOrderNotice({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setSavingOrder(false);
    }
  };

  const updateClientOrder = async (order: ClientOrder, status: ClientOrderStatus) => {
    if (updatingOrderId) return;
    setUpdatingOrderId(order.id); setOrderNotice(null);
    try {
      const result = await request<{ order: ClientOrder }>(`/api/platform/client-orders/${order.id}`, token, { status }, 'PATCH');
      setClientOrders((orders) => orders.map((item) => (item.id === result.order.id ? result.order : item)));
      setOrderNotice({ kind: 'success', message: `Order from ${result.order.clientName} marked ${label(status)}.` });
    } catch (cause) {
      setOrderNotice({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const updateOrderPriority = async (order: ClientOrder, priority: string) => {
    if (updatingOrderId || priority === order.priority) return;
    setUpdatingOrderId(order.id); setOrderNotice(null);
    try {
      const result = await request<{ order: ClientOrder }>(`/api/platform/client-orders/${order.id}`, token, { priority }, 'PATCH');
      setClientOrders((orders) => orders.map((item) => (item.id === result.order.id ? result.order : item)));
      setOrderNotice({ kind: 'success', message: `${result.order.clientName}'s order priority set to ${label(priority)}.` });
    } catch (cause) {
      setOrderNotice({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const createUrsLink = async () => {
    if (creatingUrsLink) return;
    setCreatingUrsLink(true); setOrderNotice(null);
    try {
      const result = await request<{ token: string; path: string; expiresAt: string }>('/api/platform/urs-links', token, {});
      setUrsLink({ url: new URL(result.path, window.location.origin).toString(), expiresAt: result.expiresAt, emailedTo: null });
      setOrderNotice({ kind: 'success', message: 'Client form link created. Copy it and send it to your client.' });
    } catch (cause) {
      setOrderNotice({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setCreatingUrsLink(false);
    }
  };

  const emailUrsLink = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sendingUrsLink) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setSendingUrsLink(true); setUrsNotice(null);
    try {
      const result = await request<{ token: string; path: string; expiresAt: string; emailedTo: string | null; fixedPriority: string | null; fixedNeededBy: string | null }>(
        '/api/platform/urs-links',
        token,
        { email: data.get('clientEmail'), clientName: data.get('clientName'), priority: data.get('priority') || '' },
      );
      setUrsLink({ url: new URL(result.path, window.location.origin).toString(), expiresAt: result.expiresAt, emailedTo: result.emailedTo, fixedPriority: result.fixedPriority, fixedNeededBy: result.fixedNeededBy });
      form.reset();
      setUrsNotice({ kind: 'success', message: result.emailedTo ? `URS form link emailed to ${result.emailedTo}.` : 'Client form link created.' });
    } catch (cause) {
      setUrsNotice({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setSendingUrsLink(false);
    }
  };

  const signOut = async () => {
    await request('/api/platform/logout', token, {}).catch(() => undefined);
    sessionStorage.removeItem(TOKEN_KEY); setToken(''); setOverview(null); setTenants([]); setTokens([]); setAdmins([]); setAdminOpen(false);
    setRelease(null); setReleaseNotice(null); setDeployHookInput(''); setHookNotice(null);
    setClientOrders([]); setOrderNotice(null); setUrsLink(null); setUrsNotice(null);
  };
  const platformDashboardUrl = new URL('/platform', window.location.origin).toString();
  const ownerActivationUrl = new URL('/tenant', window.location.origin).toString();
  const summaryCards: Array<{ title: string; value: string | number; hint: string; Icon: typeof Building2; tone: string }> = [
    { title: 'Registered tenants', value: overview?.tenants.total ?? '—', hint: 'Pharmacies on the platform', Icon: Building2, tone: 'bg-teal-50 text-teal-700' },
    { title: 'Active tenants', value: overview?.tenants.active ?? '—', hint: 'Can access their workspace', Icon: ShieldCheck, tone: 'bg-emerald-50 text-emerald-700' },
    { title: 'Suspended tenants', value: overview?.tenants.suspended ?? '—', hint: 'Access paused by an admin', Icon: CircleAlert, tone: 'bg-red-50 text-red-700' },
    { title: 'Owner accounts', value: `${overview?.owners.active ?? 0} active · ${overview?.owners.invited ?? 0} invited`, hint: 'Owner sign-in readiness', Icon: Users, tone: 'bg-sky-50 text-sky-700' },
  ];
  const planCounts = tenants.reduce<Record<string, number>>((counts, tenant) => {
    counts[tenant.plan_code] = (counts[tenant.plan_code] || 0) + 1;
    return counts;
  }, {});

  if (authMode !== 'sign-in' || !token || !adminEmail) {
    const requestReset = authMode === 'request-reset';
    const confirmReset = authMode === 'confirm-reset';
    const createAdminMode = authMode === 'create-admin';
    const submitDisabled = loading || (((!setupComplete && authMode === 'sign-in') || createAdminMode) && !bootstrapConfigured);
    const title = confirmReset ? 'Reset administrator password' : requestReset ? 'Request a password reset' : createAdminMode ? 'Create administrator account' : setupComplete ? 'Platform administrator sign-in' : 'One-time administrator setup';
    return (
      <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[radial-gradient(ellipse_at_top_left,_rgba(13,148,136,0.14),_transparent_42%),radial-gradient(ellipse_at_bottom_right,_rgba(15,118,110,0.10),_transparent_45%),linear-gradient(135deg,#f8fafc,#f1f5f9)] p-4 sm:p-6 lg:p-8">
        <div className="pointer-events-none absolute -left-24 top-16 h-72 w-72 rounded-full bg-teal-200/30 blur-3xl" />
        <div className="pointer-events-none absolute -right-16 bottom-10 h-80 w-80 rounded-full bg-emerald-200/30 blur-3xl" />
        <div className="relative grid w-full max-w-5xl overflow-hidden rounded-3xl border border-white/80 bg-white shadow-2xl shadow-slate-900/10 lg:grid-cols-[1.02fr_0.98fr]">
          <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-slate-950 via-teal-950 to-teal-800 p-10 text-white lg:flex xl:p-12">
            <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full border border-white/10 bg-white/5" />
            <div className="pointer-events-none absolute -bottom-28 -left-20 h-80 w-80 rounded-full border border-white/10 bg-white/5" />
            <div className="relative flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 p-3 text-emerald-200 ring-1 ring-white/15"><ShieldCheck /></span>
              <div><div className="font-semibold tracking-tight">Pharmacy platform</div><div className="text-xs text-white/60">Control plane</div></div>
            </div>
            <div className="relative py-10">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-emerald-100"><Sparkles size={14} /> One workspace for every pharmacy</div>
              <h2 className="text-4xl font-semibold leading-[1.12] tracking-tight xl:text-[2.9rem]">Manage tenants, packages and owner access.</h2>
              <p className="mt-5 max-w-md text-base leading-7 text-white/70">Register pharmacies, assign package coverage, issue subscription tokens and invite owners from one secure dashboard.</p>
              <div className="mt-8 space-y-2.5 text-sm text-white/85">
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><Building2 size={15} className="text-emerald-300" /> Pharmacy tenant cards with package coverage</div>
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><Mail size={15} className="text-sky-300" /> Owner invitations and one-time activation links</div>
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><KeyRound size={15} className="text-amber-300" /> Subscription tokens and control activity</div>
              </div>
            </div>
            <p className="relative text-xs leading-5 text-white/50">Platform administrators are separate from pharmacy owner accounts. Never share this dashboard URL as a tenant login.</p>
          </aside>
          <section className="flex items-center px-5 py-9 sm:px-10 lg:px-12">
            <div className="mx-auto w-full max-w-md">
              <div className="mb-7 flex items-center gap-3 lg:hidden">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-700 text-white"><ShieldCheck size={20} /></span>
                <div><div className="font-semibold text-slate-900">Pharmacy platform</div><div className="text-xs text-slate-500">Control plane</div></div>
              </div>
              <div className="mb-6">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">{confirmReset ? 'Password recovery' : requestReset ? 'Account help' : createAdminMode ? 'Team access' : setupComplete ? 'Welcome back' : 'Getting started'}</p>
                <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">{title}</h1>
              </div>
              <form onSubmit={requestReset ? requestPasswordReset : confirmReset ? confirmPasswordReset : authenticate}>
                {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
                {notice && <p role="status" className="mb-4 rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}
                {requestReset && <><p className="mb-4 text-sm leading-6 text-slate-600">If an active platform admin account uses that email, a reset link will be sent.</p><label className="mb-5 block text-sm font-medium text-slate-700">Administrator email<input className={`${fieldClass} mt-1`} name="email" type="email" autoComplete="username" value={resetEmail} onChange={(event) => setResetEmail(event.currentTarget.value)} required /></label></>}
                {confirmReset && <><label className="mb-4 block text-sm font-medium text-slate-700">New password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label><label className="mb-5 block text-sm font-medium text-slate-700">Confirm new password<input className={`${fieldClass} mt-1`} name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label></>}
                {createAdminMode && <><label className="mb-4 block text-sm font-medium text-slate-700">Administrator email<input className={`${fieldClass} mt-1`} name="email" type="email" autoComplete="username" required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Confirm password<input className={`${fieldClass} mt-1`} name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Admin setup key<input className={`${fieldClass} mt-1`} name="bootstrapSecret" type="password" autoComplete="off" minLength={32} required disabled={!bootstrapConfigured} /></label>{!bootstrapConfigured && <p className="mb-4 text-sm text-amber-800">The admin setup key is not configured on the server yet.</p>}</>}
                {!requestReset && !confirmReset && !createAdminMode && <><label className="mb-4 block text-sm font-medium text-slate-700">Administrator email<input className={`${fieldClass} mt-1`} name="email" type="email" autoComplete="username" required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete={setupComplete ? 'current-password' : 'new-password'} minLength={setupComplete ? 1 : 12} required /></label>{!setupComplete && <label className="mb-5 block text-sm font-medium text-slate-700">One-time bootstrap secret<input className={`${fieldClass} mt-1`} name="bootstrapSecret" type="password" autoComplete="off" minLength={32} required disabled={!bootstrapConfigured} /></label>}{!setupComplete && !bootstrapConfigured && <p className="mb-4 text-sm text-amber-800">Set a random secret of at least 32 characters in PLATFORM_ADMIN_BOOTSTRAP_SECRET, then restart the server.</p>}</>}
                <button className={`${buttonClass} w-full py-2.5`} disabled={submitDisabled}>{loading && <Loader2 size={16} className="animate-spin" />}{loading ? 'Please wait…' : confirmReset ? 'Set new password' : requestReset ? 'Send reset link' : createAdminMode ? 'Create admin account' : setupComplete ? 'Sign in' : 'Create platform admin'}</button>
                {setupComplete && authMode === 'sign-in' && <><button type="button" className="mt-4 w-full text-sm font-medium text-teal-800 underline decoration-teal-300 underline-offset-4 hover:text-teal-950" onClick={() => { setError(''); setNotice(''); setAuthMode('request-reset'); }}>Forgot password?</button>{bootstrapConfigured && <button type="button" className="mt-3 w-full text-sm font-medium text-slate-600 underline decoration-slate-300 underline-offset-4 hover:text-slate-900" onClick={() => { setError(''); setNotice(''); setAuthMode('create-admin'); }}>Create admin account</button>}</>}
                {authMode !== 'sign-in' && <button type="button" className="mt-4 w-full text-sm font-medium text-slate-600 underline decoration-slate-300 underline-offset-4 hover:text-slate-900" onClick={() => { window.history.replaceState({}, '', '/platform'); setError(''); setNotice(''); setAuthMode('sign-in'); }}>Back to sign in</button>}
                <p className="mt-6 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">The platform administrator is separate from pharmacy owner accounts. Never share this dashboard URL as a tenant login.</p>
              </form>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_top,_rgba(13,148,136,0.06),_transparent_38%),#f8fafc] text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-600 to-emerald-700 text-white shadow-sm"><Building2 size={20} /></span>
            <div className="min-w-0">
              <h1 className="truncate font-bold tracking-tight text-slate-950">Pharmacy platform control</h1>
              <p className="truncate text-xs text-slate-500">Signed in as {adminEmail}</p>
            </div>
          </div>
          <button onClick={() => void signOut()} className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"><LogOut size={16} />Sign out</button>
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm leading-6 text-amber-950">
          <ShieldCheck size={18} className="mt-0.5 shrink-0 text-amber-700" />
          <p><strong>Control plane.</strong> This dashboard manages tenant metadata, package labels, invitations and subscription tokens. Owners can already open their business workspace at <code className="rounded bg-amber-100 px-1 py-0.5 text-[12px]">/tenant</code> to view their inventory and manage categories; stock-moving workflows and billing enforcement are not enabled here yet.</p>
        </div>
        {error && <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800"><CircleAlert size={17} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
        {notice && <div role="status" className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 p-3.5 text-sm text-teal-900"><span className="flex items-start gap-2"><CheckCircle2 size={17} className="mt-0.5 shrink-0 text-teal-700" />{notice}</span><button type="button" onClick={() => setNotice('')} className="shrink-0 text-xs font-medium underline underline-offset-2">Dismiss</button></div>}

        <section className="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {summaryCards.map(({ title, value, hint, Icon, tone }) => (
            <article key={title} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</div>
                  <div className="mt-2 text-2xl font-bold tracking-tight text-slate-950">{value}</div>
                </div>
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone}`}><Icon size={19} /></span>
              </div>
              <p className="mt-3 text-xs text-slate-500">{hint}</p>
            </article>
          ))}
        </section>

        <section className="mb-8 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-700"><Layers size={16} /></span><h2 className="text-xl font-bold tracking-tight text-slate-950">Pharmacy tenants</h2></div>
              <p className="mt-1.5 max-w-2xl text-sm text-slate-500">Register a pharmacy, review its package coverage, invite or reinvite the owner, and manage subscription tokens from one tenant card.</p>
            </div>
            <div className="flex items-center gap-2">
              <button className={buttonClass} onClick={openTenantForm}><Plus size={16} />Register tenant</button>
              <SectionToggle open={tenantsOpen} onToggle={toggleTenants} label="pharmacy tenants" />
            </div>
          </div>
          <SectionBody open={tenantsOpen}>

          <div className="mb-6 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">What each package covers</h3>
                <p className="mt-0.5 text-xs text-slate-500">A quick comparison of the features included at each level.</p>
              </div>
              <p className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-500">Coverage guide only — billing and limits are not enforced yet</p>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              {PLAN_OPTIONS.map((plan) => {
                const inUse = planCounts[plan.value] || 0;
                return (
                  <article key={plan.value} className={`flex flex-col rounded-xl border border-slate-200 border-t-4 bg-white p-3.5 shadow-sm ${plan.accent} ${inUse ? 'ring-2 ring-teal-200 ring-offset-1' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900">{plan.label}</h4>
                      <div className="flex flex-col items-end gap-1">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${plan.badge}`}>Plan</span>
                        {inUse > 0 && <span className="text-[10px] font-semibold text-teal-700">{inUse} {inUse === 1 ? 'pharmacy' : 'pharmacies'}</span>}
                      </div>
                    </div>
                    <p className="mt-1.5 min-h-[2.5rem] text-xs leading-5 text-slate-500">{plan.tagline}</p>
                    <ul className="mt-3 space-y-1.5">
                      {plan.covers.map((item) => (
                        <li key={item} className={`${planCoverageClass} text-xs leading-4 text-slate-700`}>
                          <Check size={13} className="mt-0.5 shrink-0 text-teal-600" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                );
              })}
            </div>
          </div>

          {!tenants.length && <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/50 p-10 text-center text-sm text-slate-500">{loading ? 'Loading tenants…' : 'No tenants have been registered yet. Click Register tenant to add the first pharmacy.'}</div>}

          <div className="space-y-5">
            {tenants.map((tenant) => {
              const plan = planFor(tenant.plan_code);
              const statusClass = tenant.status === 'active'
                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                : tenant.status === 'suspended'
                  ? 'bg-red-50 text-red-700 ring-red-200'
                  : 'bg-amber-50 text-amber-800 ring-amber-200';
              const ownerStatusClass = tenant.owner_status === 'active'
                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                : tenant.owner_status === 'suspended'
                  ? 'bg-red-50 text-red-700 ring-red-200'
                  : 'bg-amber-50 text-amber-800 ring-amber-200';
              const invited = tenant.owner_status === 'invited';
              const ownerNeedsInvite = tenant.owner_status !== 'active';
              return (
                <article key={tenant.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:border-slate-300 hover:shadow-md">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 bg-gradient-to-r from-slate-50/80 to-white p-5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-lg font-bold tracking-tight text-slate-950">{tenant.name}</h3>
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${statusClass}`}>{label(tenant.status)}</span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <button type="button" title="Copy pharmacy ID" onClick={() => void copyValue(tenant.pharmacy_id, `id:${tenant.id}`, 'Pharmacy ID copied to clipboard.')} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono font-medium text-slate-700 shadow-sm transition hover:bg-slate-50">
                          {tenant.pharmacy_id}
                          {copiedKey === `id:${tenant.id}` ? <Check size={12} className="text-teal-600" /> : <Copy size={12} className="text-slate-400" />}
                        </button>
                        <span className="rounded-md bg-slate-100 px-2 py-1 font-medium text-slate-600">{tenant.slug}</span>
                        <span>Created {formatDate(tenant.created_at)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm">
                      <span className={`h-2 w-2 rounded-full ${tenant.status === 'active' ? 'bg-emerald-500' : tenant.status === 'suspended' ? 'bg-red-500' : 'bg-amber-500'}`} />
                      {tenant.status === 'active' ? 'Workspace active' : tenant.status === 'suspended' ? 'Workspace suspended' : 'Provisioning'}
                    </div>
                  </div>

                  <div className="grid gap-4 p-5 lg:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500"><UserRound size={14} /> Owner account</h4>
                        {tenant.owner_status && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${ownerStatusClass}`}>{label(tenant.owner_status)}</span>}
                      </div>
                      {tenant.owner_email ? (
                        <div className="mt-3 space-y-2">
                          <div>
                            <div className="text-sm font-semibold text-slate-900">{tenant.owner_display_name || 'Pharmacy owner'}</div>
                            <div className="break-all text-sm text-slate-600">{tenant.owner_email}</div>
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                            {tenant.owner_username && <span>Username <span className="font-mono font-medium text-slate-700">@{tenant.owner_username}</span></span>}
                            {invited && <span>Invite expires <strong className="font-medium text-slate-700">{formatDate(tenant.owner_invite_expires_at)}</strong></span>}
                            {tenant.owner_status === 'active' && <span className="text-emerald-700">Owner has activated this account.</span>}
                          </div>
                        </div>
                      ) : (
                        <p className="mt-3 text-sm leading-6 text-slate-500">No owner has been invited yet. Use <strong className="font-medium text-slate-700">Email owner invite</strong> below to send the pharmacy ID and activation link.</p>
                      )}
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500"><Layers size={14} /> Package &amp; subscription</h4>
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${plan.badge}`}>{plan.label}</span>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span>Subscription <strong className="font-semibold text-slate-800">{label(tenant.subscription_status)}</strong></span>
                        <span>Expires <strong className="font-semibold text-slate-800">{formatDate(tenant.subscription_expires_at)}</strong></span>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-slate-500">{plan.tagline}</p>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {plan.covers.map((item) => <span key={item} className="rounded-md bg-white px-2 py-0.5 text-[11px] text-slate-600 ring-1 ring-inset ring-slate-200">{item}</span>)}
                      </div>
                    </div>
                  </div>

                  {inviteNotice?.tenantId === tenant.id && (
                    <div role="status" className="mx-5 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 p-3.5 text-sm text-teal-950">
                      <span className="flex items-start gap-2">
                        <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-teal-700" />
                        <span><strong>{inviteNotice.reinvited ? 'New invitation sent' : 'Invitation sent'}</strong> to {inviteNotice.email}. It includes the pharmacy ID and a new one-time activation link valid for {inviteNotice.expiresInDays} days.</span>
                      </span>
                      <button type="button" className="shrink-0 text-xs font-semibold underline underline-offset-2" onClick={() => setInviteNotice(null)}>Dismiss</button>
                    </div>
                  )}

                  <div className="border-t border-slate-100 bg-slate-50/70 p-5">
                    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Sparkles size={15} className="text-teal-700" /> Actions</h4>
                          <p className="mt-0.5 text-xs text-slate-500">Owner invitation, subscription tokens and workspace status.</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {ownerNeedsInvite && (
                            <button className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-teal-800" onClick={() => openInvite(tenant)}>
                              {invited ? <RefreshCw size={14} /> : <Mail size={14} />}
                              {invited ? 'Reinvite owner' : 'Email owner invite'}
                            </button>
                          )}
                          <button className={secondaryButtonClass} onClick={() => { setTokenError(''); setIssuedToken(null); setTokenTenant(tenant); }}><KeyRound size={14} />New token</button>
                          <button
                            className={`${secondaryButtonClass} ${tenant.status === 'active' ? 'border-red-200 text-red-700 hover:border-red-300 hover:bg-red-50' : 'border-teal-200 text-teal-800 hover:border-teal-300 hover:bg-teal-50'}`}
                            onClick={() => void setStatus(tenant)}
                          >
                            {tenant.status === 'active' ? <Ban size={14} /> : <PlayCircle size={14} />}
                            {tenant.status === 'active' ? 'Suspend tenant' : 'Activate tenant'}
                          </button>
                        </div>
                      </div>
                      <p className="mt-3 border-t border-slate-100 pt-3 text-xs leading-5 text-slate-500">Reinviting replaces the previous activation link immediately. New tokens are shown once after creation. Suspending a tenant signs out its owner sessions.</p>
                    </div>

                    {planNotice?.tenantId === tenant.id && (
                      <div role="status" className={`mt-4 rounded-xl border p-3 text-sm ${planNotice.kind === 'success' ? 'border-teal-200 bg-teal-50 text-teal-900' : 'border-red-200 bg-red-50 text-red-800'}`}>{planNotice.message}</div>
                    )}

                    <form key={`${tenant.id}-${tenant.plan_code}-${tenant.subscription_status}-${tenant.subscription_expires_at || ''}`} onSubmit={(event) => void savePlan(event, tenant)} className="mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Package &amp; subscription settings</h4>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
                        <label className="block text-xs font-medium text-slate-600">Package
                          <select aria-label={`${tenant.name} plan`} name="plan" defaultValue={tenant.plan_code} className={`${fieldClass} mt-1`}>
                            {!PLAN_OPTIONS.some((option) => option.value === tenant.plan_code) && <option value={tenant.plan_code}>{label(tenant.plan_code)}</option>}
                            {PLAN_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                          </select>
                        </label>
                        <label className="block text-xs font-medium text-slate-600">Subscription status
                          <input aria-label={`${tenant.name} subscription`} name="subscription" list="platform-subscription-statuses" defaultValue={tenant.subscription_status} className={`${fieldClass} mt-1`} placeholder="trial, active, expired" />
                        </label>
                        <label className="block text-xs font-medium text-slate-600">Expiry date
                          <input aria-label={`${tenant.name} subscription expiry`} name="subscriptionExpiresAt" type="date" defaultValue={tenant.subscription_expires_at ? new Date(tenant.subscription_expires_at).toISOString().slice(0, 10) : ''} className={`${fieldClass} mt-1`} />
                        </label>
                        <button className={buttonClass} disabled={savingPlanTenantId === tenant.id}>
                          {savingPlanTenantId === tenant.id && <Loader2 size={14} className="animate-spin" />}
                          {savingPlanTenantId === tenant.id ? 'Saving…' : 'Save plan'}
                        </button>
                      </div>
                    </form>
                  </div>
                </article>
              );
            })}
          </div>
          <datalist id="platform-subscription-statuses">
            <option value="trial" />
            <option value="active" />
            <option value="past_due" />
            <option value="expired" />
            <option value="cancelled" />
          </datalist>
          </SectionBody>
        </section>

        <section className="mb-8 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 bg-gradient-to-r from-slate-50 via-white to-teal-50/40 p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-600 to-emerald-700 text-white shadow-sm"><ClipboardList size={20} /></span>
              <div>
                <h2 className="text-lg font-bold tracking-tight text-slate-950">Client orders (URS)</h2>
                <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">Record what a client needs from Nayotec Solutions, then follow each order from new to completed.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">{clientOrders.length} order{clientOrders.length === 1 ? '' : 's'}</span>
              <button type="button" className={secondaryButtonClass} onClick={() => void createUrsLink()} disabled={creatingUrsLink}>
                {creatingUrsLink ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}{creatingUrsLink ? 'Creating…' : 'Client form link'}
              </button>
              <SectionToggle open={ordersOpen} onToggle={toggleOrders} label="client orders" />
            </div>
          </div>
          <SectionBody open={ordersOpen}>
          <div className="border-b border-slate-100 px-5 py-3 sm:px-6">
            <form onSubmit={emailUrsLink} className="flex flex-wrap items-end gap-2">
              <div className="min-w-[180px] flex-1">
                <label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="urs-email-to">Email the URS form to a client</label>
                <input id="urs-email-to" name="clientEmail" type="email" required maxLength={254} className={fieldClass} placeholder="client@example.com" />
              </div>
              <div className="min-w-[160px]">
                <label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="urs-email-name">Client name (optional)</label>
                <input id="urs-email-name" name="clientName" maxLength={120} className={fieldClass} placeholder="Client name" />
              </div>
              <div className="min-w-[170px]">
                <label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="urs-email-priority">Fix priority level (optional)</label>
                <select id="urs-email-priority" name="priority" defaultValue="" className={fieldClass}>
                  <option value="">Client chooses</option>
                  {URS_PRIORITIES.map((priority) => <option key={priority.value} value={priority.value}>{priority.label} — {priority.timeline.toLowerCase()}</option>)}
                </select>
              </div>
              <button type="submit" className={secondaryButtonClass} disabled={sendingUrsLink}>
                {sendingUrsLink ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}{sendingUrsLink ? 'Sending…' : 'Email form link'}
              </button>
            </form>
            {overview && overview.emailNotifications === false && (
              <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Email is not configured on the server, so form links and new-order alerts cannot be sent. Set BREVO_API_KEY and BREVO_FROM (or the Resend settings) on Render.</p>
            )}
            {ursNotice && <div role={ursNotice.kind === 'error' ? 'alert' : 'status'} className={`mt-2 rounded-lg border px-3 py-2 text-xs ${ursNotice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-teal-200 bg-teal-50 text-teal-900'}`}>{ursNotice.message}</div>}
          </div>
          {ursLink && (
            <div className="border-b border-slate-100 bg-teal-50/60 px-5 py-3 sm:px-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-teal-950">Client URS form link (works once)</div>
                  <a className="block break-all text-xs font-medium text-teal-800 underline underline-offset-2" href={ursLink.url} target="_blank" rel="noreferrer">{ursLink.url}</a>
                  <div className="mt-0.5 text-[11px] text-teal-700">{ursLink.emailedTo ? `Emailed to ${ursLink.emailedTo}. ` : ''}{ursLink.fixedPriority ? `Priority fixed to ${label(ursLink.fixedPriority)}${ursLink.fixedNeededBy ? ` (needed by ${formatDay(ursLink.fixedNeededBy)})` : ''}. ` : ''}Expires {new Date(ursLink.expiresAt).toLocaleString()}. Copy it now; it cannot be shown again after you leave this page.</div>
                </div>
                <button type="button" className={secondaryButtonClass} onClick={() => void copyValue(ursLink.url, 'urs-link', 'Client form link copied to clipboard.')}>{copiedKey === 'urs-link' ? <Check size={14} className="text-teal-600" /> : <Copy size={14} />}{copiedKey === 'urs-link' ? 'Copied' : 'Copy link'}</button>
              </div>
            </div>
          )}
          <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
            <form onSubmit={recordClientOrder} className="rounded-2xl border border-slate-200 p-4 sm:p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Plus size={16} className="text-teal-700" />New client order</h3>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div><label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="order-client">Client contact *</label><input id="order-client" name="clientName" required minLength={2} maxLength={120} className={fieldClass} placeholder="e.g. Dr. Sarah Namuli" /></div>
                <div><label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="order-org">Organization</label><input id="order-org" name="organization" maxLength={160} className={fieldClass} placeholder="Clinic or company" /></div>
                <div><label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="order-email">Email</label><input id="order-email" name="email" type="email" maxLength={254} className={fieldClass} placeholder="client@example.com" /></div>
                <div><label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="order-phone">Phone</label><input id="order-phone" name="phone" type="tel" maxLength={30} className={fieldClass} placeholder="+256 ..." /></div>
                <div className="sm:col-span-2"><label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="order-service">Product or service requested *</label><input id="order-service" name="service" required minLength={2} maxLength={200} className={fieldClass} placeholder="e.g. Pharmacy Manager installation and setup" /></div>
                <div><label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="order-quantity">Quantity</label><input id="order-quantity" name="quantity" type="number" min={1} max={100000} defaultValue={1} className={fieldClass} /></div>
                <div><label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="order-priority">Priority</label><select id="order-priority" name="priority" value={orderPriority} onChange={(event) => { setOrderPriority(event.target.value); setOrderNeededBy(ursNeededByDate(event.target.value)); }} className={fieldClass}>{URS_PRIORITIES.map((priority) => <option key={priority.value} value={priority.value}>{priority.label} — {priority.timeline.toLowerCase()}</option>)}</select></div>
                <div className="sm:col-span-2"><label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="order-needed">Needed by *</label><input id="order-needed" name="neededBy" type="date" required value={orderNeededBy} onChange={(event) => setOrderNeededBy(event.target.value)} className={fieldClass} /><p className="mt-1 text-[11px] text-slate-500">Suggested from the priority; you can change it.</p></div>
                <div className="sm:col-span-2"><label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="order-notes">Requirements / notes</label><textarea id="order-notes" name="notes" rows={3} maxLength={2000} className={fieldClass} placeholder="Anything else the client asked for..." /></div>
              </div>
              <button className={`${buttonClass} mt-4 w-full`} disabled={savingOrder}>{savingOrder ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}{savingOrder ? 'Recording...' : 'Record order'}</button>
            </form>

            <div>
              {orderNotice && (
                <div role={orderNotice.kind === 'error' ? 'alert' : 'status'} className={`mb-3 flex items-start gap-2 rounded-xl border p-3.5 text-sm ${orderNotice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-teal-200 bg-teal-50 text-teal-900'}`}>
                  {orderNotice.kind === 'error' ? <CircleAlert size={16} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={16} className="mt-0.5 shrink-0" />}
                  <span>{orderNotice.message}</span>
                </div>
              )}
              <div className="max-h-[560px] space-y-3 overflow-y-auto pr-1">
                {clientOrders.map((order) => (
                  <article key={order.id} className="rounded-2xl border border-slate-200 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">{order.clientName}{order.organization && <span className="font-normal text-slate-500"> · {order.organization}</span>}</div>
                        <div className="mt-0.5 text-xs text-slate-500">{order.service} · Qty {order.quantity}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label={`Priority for ${order.clientName}`}
                          title={URS_PRIORITIES.find((priority) => priority.value === order.priority)?.timeline}
                          value={order.priority}
                          onChange={(event) => void updateOrderPriority(order, event.target.value)}
                          disabled={updatingOrderId === order.id}
                          className={`cursor-pointer rounded-full border-0 px-2 py-0.5 text-[11px] font-semibold outline-none ring-1 ring-inset ring-transparent transition focus:ring-teal-300 disabled:opacity-60 ${order.priority === 'urgent' ? 'bg-red-50 text-red-700' : order.priority === 'high' ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-600'}`}
                        >
                          {URS_PRIORITIES.map((priority) => <option key={priority.value} value={priority.value}>{priority.label}</option>)}
                        </select>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${order.status === 'completed' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : order.status === 'cancelled' ? 'bg-slate-100 text-slate-600 ring-slate-200' : order.status === 'in_progress' ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-sky-50 text-sky-700 ring-sky-200'}`}>{label(order.status)}</span>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                      {order.email && <a href={`mailto:${order.email}`} className="flex items-center gap-1 hover:text-teal-700"><Mail size={12} />{order.email}</a>}
                      {order.phone && <a href={`tel:${order.phone}`} className="flex items-center gap-1 hover:text-teal-700"><Phone size={12} />{order.phone}</a>}
                      {order.neededBy && <span className="flex items-center gap-1"><CalendarDays size={12} />Needed by {formatDay(order.neededBy)}</span>}
                    </div>
                    {order.notes && <p className="mt-2 rounded-lg bg-slate-50 p-2.5 text-xs leading-5 text-slate-600">{order.notes}</p>}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                      <span className="text-[11px] text-slate-400">Updated {new Date(order.updatedAt).toLocaleString()}{order.updatedBy ? ` · ${order.updatedBy}` : ''}</span>
                      <div className="flex items-center gap-1.5">
                        {(order.status === 'new' || order.status === 'in_progress') && (
                          <button type="button" className={secondaryButtonClass} onClick={() => void updateClientOrder(order, order.status === 'new' ? 'in_progress' : 'completed')} disabled={updatingOrderId === order.id}>
                            {updatingOrderId === order.id ? <Loader2 size={13} className="animate-spin" /> : order.status === 'new' ? <PlayCircle size={13} /> : <CheckCheck size={13} />}
                            {order.status === 'new' ? 'Start' : 'Complete'}
                          </button>
                        )}
                        {(order.status === 'new' || order.status === 'in_progress') && (
                          <button type="button" className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 shadow-sm transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50" onClick={() => void updateClientOrder(order, 'cancelled')} disabled={updatingOrderId === order.id}><XCircle size={13} />Cancel</button>
                        )}
                        {order.status === 'cancelled' && (
                          <button type="button" className={secondaryButtonClass} onClick={() => void updateClientOrder(order, 'new')} disabled={updatingOrderId === order.id}><RefreshCw size={13} />Reopen</button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
                {!clientOrders.length && <p className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">No client orders yet. Use the form to record the first one.</p>}
              </div>
            </div>
          </div>
          </SectionBody>
        </section>

        <section className="mb-8 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 bg-gradient-to-r from-slate-50 via-white to-teal-50/40 p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-600 to-emerald-700 text-white shadow-sm"><Rocket size={20} /></span>
              <div>
                <h2 className="text-lg font-bold tracking-tight text-slate-950">Update publishing</h2>
                <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">Send the latest hosted version to every Pharmacy Manager user. Hosted users are updated by deploying the code on GitHub <code>main</code>; there is no separate zip upload for the hosted platform.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${release?.deployHookConfigured ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}`}>{release?.deployHookConfigured ? 'Publish button connected' : 'Deploy hook not connected'}</span>
              <SectionToggle open={publishingOpen} onToggle={togglePublishing} label="update publishing" />
            </div>
          </div>
          <SectionBody open={publishingOpen}>
          <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:col-span-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Current version</div>
                  <div className="mt-1 break-all font-mono text-sm font-semibold text-slate-900">{release?.baseVersion || release?.version || 'Checking…'}</div>
                  {release?.version && release.version !== release.baseVersion && <div className="mt-1 text-[11px] text-slate-500">Live build: <span className="break-all font-mono">{release.version}</span></div>}
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Branch</div>
                  <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900"><GitBranch size={14} className="text-slate-400" />{release?.branch || 'main'}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Commit</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">{release?.commit ? release.commit.slice(0, 7) : 'Local / self-hosted'}</div>
                </div>
              </div>
              {release?.deployHookError && <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"><CircleAlert size={16} className="mt-0.5 shrink-0" />{release.deployHookError}</div>}
              {!release?.deployHookConfigured && !release?.deployHookError && (
                <form onSubmit={(event) => void connectDeployHook(event)} className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-950">
                  <div className="flex items-start gap-2.5">
                    <Link2 size={17} className="mt-0.5 shrink-0 text-amber-700" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">Connect Render to enable Publish latest release</div>
                      <p className="mt-0.5 text-xs leading-5 text-amber-900">One-time setup — no server environment changes needed:</p>
                      <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-5 text-amber-900">
                        <li>Open <a className="font-semibold underline underline-offset-2" href="https://dashboard.render.com/" target="_blank" rel="noreferrer">Render&apos;s dashboard</a> → your <strong>pharmacy-manager</strong> service → <strong>Settings</strong> → <strong>Deploy Hook</strong> → <strong>Create Deploy Hook</strong>.</li>
                        <li>Copy the URL that starts with <code className="break-all rounded bg-white/80 px-1 py-0.5 font-mono text-[11px]">https://api.render.com/deploy/</code>.</li>
                        <li>Paste it below and click <strong>Connect deploy hook</strong>.</li>
                      </ol>
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                        <input aria-label="Render deploy hook URL" type="url" value={deployHookInput} onChange={(event) => setDeployHookInput(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-100 disabled:bg-slate-50" placeholder="https://api.render.com/deploy/srv-...?key=..." autoComplete="off" spellCheck={false} disabled={connectingHook} required />
                        <button type="submit" className={`${buttonClass} shrink-0`} disabled={connectingHook}>{connectingHook ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />}{connectingHook ? 'Connecting…' : 'Connect deploy hook'}</button>
                      </div>
                    </div>
                  </div>
                </form>
              )}
              {release?.deployHookConfigured && release.deployHookSource === 'platform' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs leading-5 text-teal-900">
                  <span className="flex items-start gap-1.5"><Link2 size={14} className="mt-0.5 shrink-0 text-teal-700" /><span>Deploy hook connected from this panel. The URL stays hidden from browsers and is only used to request Render deployments.</span></span>
                  <button type="button" className="font-semibold underline underline-offset-2 disabled:opacity-50" disabled={removingHook} onClick={() => void disconnectDeployHook()}>{removingHook ? 'Removing…' : 'Disconnect'}</button>
                </div>
              )}
              {release?.deployHookConfigured && release.deployHookSource === 'env' && (
                <p className="text-xs leading-5 text-slate-500">Deploy hook connected from the server environment (<code className="font-mono">RENDER_DEPLOY_HOOK_URL</code>).</p>
              )}
              {hookNotice && (
                <div role={hookNotice.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm leading-6 ${hookNotice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-teal-200 bg-teal-50 text-teal-950'}`}>
                  {hookNotice.kind === 'error' ? <CircleAlert size={17} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-teal-700" />}
                  <span>{hookNotice.message}</span>
                </div>
              )}
              {releaseNotice && (
                <div role={releaseNotice.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm leading-6 ${releaseNotice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-teal-200 bg-teal-50 text-teal-950'}`}>
                  {releaseNotice.kind === 'error' ? <CircleAlert size={17} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-teal-700" />}
                  <span>{releaseNotice.message}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className={buttonClass} disabled={!release?.deployHookConfigured || publishingRelease} onClick={() => void publishRelease()}>
                  {publishingRelease ? <Loader2 size={16} className="animate-spin" /> : <Rocket size={16} />}
                  {publishingRelease ? 'Requesting deployment…' : 'Publish latest release'}
                </button>
                <span className="text-xs text-slate-500">Deploys the latest code already on GitHub main; it does not upload new code.</span>
              </div>
              {release?.lastPublish && (
                <p className="text-xs leading-5 text-slate-500">
                  Last publish {release.lastPublish.action === 'release_publish_requested' ? 'requested' : 'attempt failed'} {new Date(release.lastPublish.createdAt).toLocaleString()}{release.lastPublish.adminEmail ? ` by ${release.lastPublish.adminEmail}` : ''}.
                </p>
              )}
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
              <h3 className="text-sm font-bold text-slate-900">How updates reach users</h3>
              <ol className="mt-3 space-y-3 text-sm leading-6 text-slate-600">
                <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">1</span><span><strong className="font-semibold text-slate-900">Release the code.</strong> New code is pushed to the connected GitHub <code className="rounded bg-white px-1.5 py-0.5 font-mono text-xs ring-1 ring-slate-200">main</code> branch.</span></li>
                <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">2</span><span><strong className="font-semibold text-slate-900">Deploy to all users.</strong> Render builds and deploys automatically, or use <strong className="font-semibold text-slate-900">Publish latest release</strong> above to redeploy the latest main commit.</span></li>
                <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">3</span><span><strong className="font-semibold text-slate-900">Users get the new version.</strong> Every hosted user loads the new deployment; open tabs reload automatically when a new deployment version is detected (after finishing any sale in progress).</span></li>
              </ol>
              <p className="mt-4 border-t border-slate-200 pt-3 text-xs leading-5 text-slate-500"><strong className="font-semibold text-slate-700">Local pharmacy computers:</strong> the update .zip installer in Admin Controls, Updates remains separate and installs only on that main computer; hosted users do not download that zip.</p>
            </div>
          </div>
          </SectionBody>
        </section>

        <section className="mb-8 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="text-lg font-bold tracking-tight text-slate-950">Subscription tokens</h2><p className="mt-0.5 max-w-2xl text-sm text-slate-500">Issue and revoke per-pharmacy access tokens. Only a token hash is stored; the full token is shown once after creation.</p></div>
            <SectionToggle open={tokensOpen} onToggle={toggleTokens} label="subscription tokens" />
          </div>
          <SectionBody open={tokensOpen}>
          {issuedToken && <div role="status" className="mb-4 rounded-xl border border-teal-200 bg-teal-50 p-3.5 text-sm text-teal-950"><div className="flex flex-wrap items-center justify-between gap-2"><span className="flex items-center gap-2"><CheckCircle2 size={16} className="text-teal-700" /><strong>{issuedToken.label} — {issuedToken.tenantName}</strong></span><div className="flex items-center gap-2"><button type="button" className="rounded-md border border-teal-300 bg-white px-2.5 py-1 text-xs font-semibold" onClick={() => void copyValue(issuedToken.token, 'issued-token', 'Subscription token copied to clipboard.')}>{copiedKey === 'issued-token' ? 'Copied' : 'Copy token'}</button><button type="button" className="text-xs font-medium underline underline-offset-2" onClick={() => setIssuedToken(null)}>Dismiss</button></div></div><p className="mt-2 text-xs text-teal-800">Copy this token now — it will not be shown again.</p><code className="mt-2 block break-all rounded-lg bg-white px-2.5 py-2 font-mono text-xs ring-1 ring-teal-200">{issuedToken.token}</code></div>}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Pharmacy</th><th className="px-4 py-3">Label</th><th className="px-4 py-3">Token</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Expires</th><th className="px-4 py-3">Created</th><th className="px-4 py-3">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {tokens.map((record) => <tr key={record.id} className="hover:bg-slate-50/60"><td className="px-4 py-3"><div className="font-semibold text-slate-900">{record.tenant_name}</div><div className="font-mono text-xs text-slate-500">{record.tenant_pharmacy_id}</div></td><td className="px-4 py-3 text-slate-700">{record.label}</td><td className="px-4 py-3 font-mono text-xs text-slate-600">{record.token_prefix}</td><td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${record.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{label(record.status)}</span></td><td className="px-4 py-3 text-xs text-slate-600">{record.expires_at ? new Date(record.expires_at).toLocaleDateString() : 'No expiry'}</td><td className="px-4 py-3 text-xs text-slate-600">{new Date(record.created_at).toLocaleString()}</td><td className="px-4 py-3">{record.status === 'active' ? <button className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-semibold text-red-700 transition hover:bg-red-50" onClick={() => void revokeToken(record)}>Revoke</button> : <span className="text-xs text-slate-400">Revoked</span>}</td></tr>)}
                {!tokens.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">No subscription tokens have been issued.</td></tr>}
              </tbody>
            </table>
          </div>
          </SectionBody>
        </section>

        <div className="mb-8 grid gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div><h2 className="text-lg font-bold tracking-tight text-slate-950">Platform administrators</h2><p className="mt-0.5 text-sm text-slate-500">Accounts that can sign in here to manage pharmacies and platform admins.</p></div>
              <div className="flex items-center gap-2">
                <button className={buttonClass} onClick={() => { setAdminError(''); setError(''); setNotice(''); setAdminOpen(true); }}><Plus size={16} />Create admin</button>
                <SectionToggle open={adminsOpen} onToggle={toggleAdmins} label="platform administrators" />
              </div>
            </div>
            <SectionBody open={adminsOpen}>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Administrator</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Created</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {admins.map((account) => <tr key={account.id}><td className="px-4 py-3 font-medium text-slate-900">{account.email}{account.email.toLowerCase() === adminEmail.toLowerCase() && <span className="ml-2 rounded-full bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800">You</span>}</td><td className="px-4 py-3 text-xs text-slate-600">Platform admin</td><td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${account.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{account.active ? 'Active' : 'Inactive'}</span></td><td className="px-4 py-3 text-xs text-slate-600">{new Date(account.created_at).toLocaleString()}</td></tr>)}
                  {!admins.length && <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">No platform administrators loaded. Refresh after signing in again.</td></tr>}
                </tbody>
              </table>
            </div>
            </SectionBody>
          </section>

          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div><h2 className="text-lg font-bold tracking-tight text-slate-950">Account links</h2><p className="mt-0.5 text-sm text-slate-500">Keep administrator access and pharmacy-owner activation links together.</p></div>
              <SectionToggle open={linksOpen} onToggle={toggleLinks} label="account links" />
            </div>
            <SectionBody open={linksOpen}>
            <div className="grid gap-3">
              <article className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div><h3 className="text-sm font-semibold text-slate-900">Platform administrator</h3><p className="mt-0.5 text-xs text-slate-500">Sign in here to manage pharmacies and owners.</p></div>
                  <button type="button" className={secondaryButtonClass} onClick={() => void copyValue(platformDashboardUrl, 'link-admin', 'Admin link copied to clipboard.')}>{copiedKey === 'link-admin' ? <Check size={14} className="text-teal-600" /> : <Copy size={14} />}{copiedKey === 'link-admin' ? 'Copied' : 'Copy link'}</button>
                </div>
                <a className="mt-3 block break-all text-xs font-medium text-teal-800 underline underline-offset-2" href={platformDashboardUrl}>{platformDashboardUrl}</a>
              </article>
              <article className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div><h3 className="text-sm font-semibold text-slate-900">Pharmacy owner portal</h3><p className="mt-0.5 text-xs text-slate-500">Owners activate their invitation and sign in here.</p></div>
                  <button type="button" className={secondaryButtonClass} onClick={() => void copyValue(ownerActivationUrl, 'link-owner', 'Owner activation link copied to clipboard.')}>{copiedKey === 'link-owner' ? <Check size={14} className="text-teal-600" /> : <Copy size={14} />}{copiedKey === 'link-owner' ? 'Copied' : 'Copy link'}</button>
                </div>
                <a className="mt-3 block break-all text-xs font-medium text-teal-800 underline underline-offset-2" href={ownerActivationUrl} target="_blank" rel="noreferrer">{ownerActivationUrl}</a>
              </article>
            </div>
            <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600"><strong>Workflow:</strong> Register the pharmacy, review its package coverage, then use <strong>Email owner invite</strong> or <strong>Reinvite owner</strong>. The owner receives their pharmacy ID and a one-time activation link by email.</p>
            </SectionBody>
          </section>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2"><Activity size={18} className="text-teal-700" /><h2 className="font-bold tracking-tight text-slate-950">Recent control activity</h2></div>
              <SectionToggle open={activityOpen} onToggle={toggleActivity} label="recent control activity" />
            </div>
            <SectionBody open={activityOpen}>
            {overview?.activity.length ? <ul className="divide-y divide-slate-100">{overview.activity.map((item) => <li key={item.id} className="flex justify-between gap-4 py-3 text-sm"><span className="text-slate-700">{label(item.action)}</span><time className="shrink-0 text-xs text-slate-500">{new Date(item.created_at).toLocaleString()}</time></li>)}</ul> : <p className="text-sm text-slate-500">No platform activity recorded yet.</p>}
            </SectionBody>
          </section>
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold tracking-tight text-slate-950">Usage and service health</h2>
              <SectionToggle open={usageOpen} onToggle={toggleUsage} label="usage and service health" />
            </div>
            <SectionBody open={usageOpen}>
            <div className="mt-3 space-y-3 text-sm">
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">Tenant business usage is not tracked yet. Usage counts will be meaningful only after pharmacy workflows are migrated to tenant-scoped PostgreSQL.</p>
              <p className="text-slate-600">Control-plane database: <strong className={overview ? 'text-emerald-700' : 'text-slate-500'}>{overview ? 'Connected' : 'Checking…'}</strong></p>
              <p className="text-xs leading-5 text-slate-500">Plan and subscription values are descriptive metadata; no payment processor is connected and package limits are not enforced.</p>
            </div>
            </SectionBody>
          </section>
        </div>
      </div>

      {createOpen && (
        <ModalShell>
          <form onSubmit={(event) => void createTenant(event)}>
            <h2 className="text-lg font-bold tracking-tight text-slate-950">Register a pharmacy tenant</h2>
            <p className="mb-4 mt-1 text-sm text-slate-500">Add the pharmacy to the control plane, then configure its package and invite the owner.</p>
            {createError && <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"><CircleAlert size={16} className="mt-0.5 shrink-0" />{createError}</div>}
            <label className="mb-4 block text-sm font-medium text-slate-700">Pharmacy name<input name="name" className={`${fieldClass} mt-1`} value={tenantName} onChange={(event) => updateTenantName(event.currentTarget.value)} required minLength={2} maxLength={120} /></label>
            <label className="mb-5 block text-sm font-medium text-slate-700">Pharmacy short ID<input name="slug" className={`${fieldClass} mt-1`} value={tenantSlug} onChange={(event) => updateTenantSlug(event.currentTarget.value)} required maxLength={50} pattern="[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])" autoCapitalize="none" /><span className="mt-1 block text-xs leading-5 text-slate-500">Suggested from the pharmacy name. Use lowercase letters, numbers and hyphens; keep it unique. You can edit it.</span></label>
            <div className="flex justify-end gap-2"><button type="button" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" onClick={closeTenantForm}>Cancel</button><button className={buttonClass}>Register</button></div>
          </form>
        </ModalShell>
      )}

      {inviteTenant && (() => {
        const reinviting = inviteTenant.owner_status === 'invited';
        const succeeded = inviteFeedback?.kind === 'success';
        return (
          <ModalShell>
            <form onSubmit={(event) => void issueOwnerInvite(event)}>
              <div className="mb-4 flex items-start gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${reinviting ? 'bg-amber-50 text-amber-700' : 'bg-teal-50 text-teal-700'}`}>{reinviting ? <RefreshCw size={18} /> : <Mail size={18} />}</span>
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-slate-950">{reinviting ? 'Reinvite pharmacy owner' : 'Email owner invitation'}</h2>
                  <p className="text-sm text-slate-500">{inviteTenant.name} · <span className="font-mono text-xs">{inviteTenant.pharmacy_id}</span></p>
                </div>
              </div>
              <ModalFeedback feedback={inviteFeedback} />
              {succeeded ? (
                <div className="flex justify-end gap-2">
                  <button type="button" className={buttonClass} onClick={closeInvite}>Done</button>
                </div>
              ) : (
                <>
                  <label className="mb-4 block text-sm font-medium text-slate-700">Owner name<input name="displayName" className={`${fieldClass} mt-1`} value={inviteDisplayName} onChange={(event) => setInviteDisplayName(event.currentTarget.value)} required minLength={2} maxLength={120} disabled={inviteSubmitting} /></label>
                  <label className="mb-4 block text-sm font-medium text-slate-700">Owner email<input name="email" type="email" className={`${fieldClass} mt-1`} value={inviteEmail} onChange={(event) => setInviteEmail(event.currentTarget.value)} required disabled={inviteSubmitting} /></label>
                  <p className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">{reinviting ? 'Sending a new invitation replaces the previous activation link immediately. The owner will receive a fresh one-time link by email, valid for 7 days.' : 'We’ll email the owner their pharmacy ID and a one-time activation link. They choose their username when activating the account.'}</p>
                  <div className="flex justify-end gap-2">
                    <button type="button" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50" onClick={closeInvite} disabled={inviteSubmitting}>Cancel</button>
                    <button className={buttonClass} disabled={inviteSubmitting}>
                      {inviteSubmitting && <Loader2 size={15} className="animate-spin" />}
                      {inviteSubmitting ? 'Sending invitation…' : reinviting ? 'Send new invitation' : 'Send invitation'}
                    </button>
                  </div>
                </>
              )}
            </form>
          </ModalShell>
        );
      })()}

      {tokenTenant && (
        <ModalShell>
          <form onSubmit={(event) => void issueToken(event)}>
            <h2 className="mb-1 text-lg font-bold tracking-tight text-slate-950">Issue subscription token</h2>
            <p className="mb-4 text-sm text-slate-500">{tokenTenant.name} · <span className="font-mono text-xs">{tokenTenant.pharmacy_id}</span></p>
            {tokenError && <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"><CircleAlert size={16} className="mt-0.5 shrink-0" />{tokenError}</div>}
            <label className="mb-4 block text-sm font-medium text-slate-700">Token label<input name="label" className={`${fieldClass} mt-1`} defaultValue="Subscription access" maxLength={120} required /></label>
            <label className="mb-4 block text-sm font-medium text-slate-700">Expiry date (optional)<input name="expiresAt" type="date" className={`${fieldClass} mt-1`} /></label>
            <p className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">The full token is shown only once. Store it safely or share it with the pharmacy owner.</p>
            <div className="flex justify-end gap-2"><button type="button" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" onClick={() => { setTokenTenant(null); setTokenError(''); }}>Cancel</button><button className={buttonClass}>Create token</button></div>
          </form>
        </ModalShell>
      )}

      {adminOpen && (
        <ModalShell>
          <form onSubmit={(event) => void createAdmin(event)}>
            <h2 className="mb-1 text-lg font-bold tracking-tight text-slate-950">Create platform admin account</h2>
            <p className="mb-4 text-sm leading-6 text-slate-500">This account can sign in at /platform and manage pharmacies, subscriptions and other platform admins. It is separate from pharmacy owner accounts.</p>
            {adminError && <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"><CircleAlert size={16} className="mt-0.5 shrink-0" />{adminError}</div>}
            <label className="mb-4 block text-sm font-medium text-slate-700">Administrator email<input name="email" type="email" autoComplete="off" className={`${fieldClass} mt-1`} required /></label>
            <label className="mb-4 block text-sm font-medium text-slate-700">Password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} className={`${fieldClass} mt-1`} required /><span className="mt-1 block text-xs text-slate-500">Use 12 to 1024 characters.</span></label>
            <label className="mb-5 block text-sm font-medium text-slate-700">Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} className={`${fieldClass} mt-1`} required /></label>
            <div className="flex justify-end gap-2"><button type="button" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" onClick={() => { setAdminOpen(false); setAdminError(''); }}>Cancel</button><button className={buttonClass}>Create admin account</button></div>
          </form>
        </ModalShell>
      )}
    </main>
  );
}
