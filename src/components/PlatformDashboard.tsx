import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import {
  Activity, ArrowDown, ArrowRight, ArrowUp, Ban, Building2, CalendarDays, Check, CheckCheck, CheckCircle2, ChevronDown, CircleAlert, ClipboardList, Copy, Database, Download, GitBranch, HardDrive, KeyRound, Layers, LayoutDashboard, Loader2,
  LogOut, Link2, Mail, Phone, Pencil, Plus, PlayCircle, RefreshCw, Rocket, Server, ShieldCheck, Sparkles, Trash2, UserRound, Users, XCircle,
} from 'lucide-react';
import { SearchInput } from '@/components/ui';
import { pharmacyPrefixFromName } from '@/lib/pharmacy-id';
import { subscriptionPeriodLabel } from '@/lib/subscription-period';
import { URS_PRIORITIES } from '@/lib/urs';

type Tenant = {
  id: string;
  pharmacy_id: string;
  name: string;
  slug: string;
  status: 'provisioning' | 'active' | 'suspended';
  plan_code: string;
  subscription_status: string;
  subscription_period?: string | null;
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
  subscriptionReminders?: { autoSuspend: boolean };
};
type ActivityRecord = Overview['activity'][number] & { details?: Record<string, unknown> | null };
type ActivityCategory = 'all' | 'tenant' | 'owner' | 'subscription' | 'release' | 'settings' | 'other';
const activityCategoryOf = (action: string): Exclude<ActivityCategory, 'all'> => {
  if (action.startsWith('owner_')) return 'owner';
  if (action.startsWith('subscription_') || action.startsWith('tenant_plan') || action.startsWith('tenant_auto')) return 'subscription';
  if (action.startsWith('release_')) return 'release';
  if (action.startsWith('platform_setting') || action.startsWith('tenant_business') || action.startsWith('tenant_integration') || action.startsWith('tenant_owner_account')) return 'settings';
  if (action.startsWith('tenant_')) return 'tenant';
  return 'other';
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

const TRIAL_PLAN: PlanOption = {
  value: 'trial',
  label: 'Trial',
  tagline: 'Try the core pharmacy workflow before choosing Complete.',
  accent: 'border-t-slate-400',
  badge: 'bg-slate-100 text-slate-700',
  covers: [
    'Point of Sale & receipts',
    'Products, batches & expiry alerts',
    'Customers & credit sales',
    'Daily sales & stock dashboard',
  ],
};
const COMPLETE_PLAN: PlanOption = {
  value: 'complete',
  label: 'Complete',
  tagline: 'Every Pharmacy Manager feature included — one package with no limits.',
  accent: 'border-t-indigo-500',
  badge: 'bg-indigo-50 text-indigo-700',
  covers: [
    'Everything in Trial',
    'Purchases, suppliers & receiving',
    'Stocktake & stock adjustments',
    'Expenses & bookkeeping',
    'Accounting, P&L, balance sheet & cash flow',
    'Net profit & reconciliation reports',
    'Full reports library & exports',
    'Retail & wholesale modes',
    'Staff accounts, permissions & audit trail',
    'Multi-pharmacy or group rollout',
    'Onboarding, training & data migration',
    'Integrations (Glovo, EFRIS) & custom setup',
  ],
};
const PLAN_OPTIONS: PlanOption[] = [TRIAL_PLAN, COMPLETE_PLAN];

const SUBSCRIPTION_STATUS_OPTIONS = ['active', 'expired'];
const subscriptionStatusValue = (value: string) => {
  const normalized = String(value || '').trim().toLowerCase();
  return normalized === 'expired' || normalized === 'cancelled' ? 'expired' : 'active';
};
const subscriptionStatusLabel = (value: string) => subscriptionStatusValue(value) === 'expired' ? 'Expired' : 'Active';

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
const planFor = (value: string): PlanOption => (String(value || '').trim().toLowerCase() === 'trial' ? TRIAL_PLAN : COMPLETE_PLAN);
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
const fieldClass = 'w-full rounded-xl border border-indigo-100 bg-white/95 px-3 py-2 text-sm text-slate-900 shadow-[inset_0_1px_2px_rgba(30,27,75,0.04)] outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-100 disabled:bg-slate-50 disabled:text-slate-500';
const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 px-4 py-2 text-sm font-semibold text-white shadow-[0_12px_28px_-14px_rgba(109,40,217,0.9)] transition hover:from-indigo-500 hover:via-violet-500 hover:to-fuchsia-500 hover:shadow-[0_16px_34px_-14px_rgba(109,40,217,0.95)] disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButtonClass = 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-100 bg-white/90 px-3 py-2 text-xs font-semibold text-indigo-950 shadow-[0_6px_18px_-12px_rgba(49,46,129,0.45)] transition hover:border-indigo-300 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50';
const planCoverageClass = 'flex items-start gap-2';

const ModalShell = ({ children, maxWidth = 'max-w-md' }: { children: ReactNode; maxWidth?: string }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b0820]/70 p-4 backdrop-blur-sm">
    <div className={`max-h-[calc(100vh-2rem)] w-full ${maxWidth} overflow-y-auto rounded-3xl border border-white/70 bg-white/95 p-6 shadow-[0_32px_100px_-24px_rgba(30,27,75,0.65)] backdrop-blur-xl`}>
      {children}
    </div>
  </div>
);

type PlatformView = 'overview' | 'pharmacies' | 'orders' | 'releases' | 'tokens' | 'performance' | 'access' | 'activity';
type PharmacyFilter = 'all' | Tenant['status'];
type PharmacySort = 'created_at' | 'name' | 'pharmacy_id' | 'status' | 'plan_code';
type SortDirection = 'asc' | 'desc';
type OrderFilter = 'all' | ClientOrderStatus;
type NavItem = { id: PlatformView; label: string; icon: typeof LayoutDashboard };

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'pharmacies', label: 'Pharmacies', icon: Building2 },
      { id: 'orders', label: 'Client orders', icon: ClipboardList },
    ],
  },
  {
    label: 'Operations',
    items: [
      { id: 'releases', label: 'Releases', icon: Rocket },
      { id: 'tokens', label: 'Subscription tokens', icon: KeyRound },
      { id: 'performance', label: 'Performance', icon: Server },
    ],
  },
  {
    label: 'Administration',
    items: [
      { id: 'access', label: 'Admins & links', icon: ShieldCheck },
      { id: 'activity', label: 'Activity & health', icon: Activity },
    ],
  },
];
const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);
const VIEW_TITLES: Record<PlatformView, string> = {
  overview: 'Overview',
  pharmacies: 'Pharmacies',
  orders: 'Client orders',
  releases: 'Releases & publishing',
  tokens: 'Subscription tokens',
  performance: 'Performance',
  access: 'Admins & links',
  activity: 'Activity & health',
};
function readPlatformView(): PlatformView {
  if (typeof window === 'undefined') return 'overview';
  const raw = window.location.hash.replace(/^#\/?/, '');
  return NAV_ITEMS.some((item) => item.id === raw) ? raw as PlatformView : 'overview';
}

const PlatformNavButton = ({ item, active, count, onSelect }: { item: NavItem; active: boolean; count?: number; onSelect: () => void }) => {
  const Icon = item.icon;
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onSelect}
      className={`group flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium transition ${active ? 'bg-gradient-to-r from-indigo-500/45 via-fuchsia-500/20 to-transparent text-white shadow-[0_10px_28px_-18px_rgba(165,180,252,0.9)] ring-1 ring-inset ring-indigo-300/25' : 'text-indigo-100/70 hover:bg-white/[0.07] hover:text-white'}`}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon size={16} className={active ? 'text-amber-300' : 'text-indigo-200/50 group-hover:text-indigo-100'} />
        <span className="truncate">{item.label}</span>
      </span>
      {count !== undefined && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${active ? 'bg-amber-300/20 text-amber-100' : 'bg-white/[0.06] text-indigo-200/60'}`}>{count}</span>}
    </button>
  );
};

const ModalFeedback = ({ feedback }: { feedback: InviteFeedback | null }) => {
  if (!feedback) return null;
  return feedback.kind === 'success' ? (
    <div role="status" className="mb-4 rounded-xl border border-indigo-200 bg-indigo-50 p-3.5 text-sm text-indigo-950">
      <div className="flex items-start gap-2.5">
        <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-indigo-700" />
        <div>
          <div className="font-semibold">{feedback.reinvited ? 'New invitation sent' : 'Invitation sent'}</div>
          <p className="mt-0.5 leading-5 text-indigo-900">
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

const PlanSettingsForm = ({ tenant, saving, onSubmit }: {
  tenant: Tenant;
  saving: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>, tenant: Tenant) => void;
}) => {
  const [expiryDate, setExpiryDate] = useState(() => {
    if (!tenant.subscription_expires_at) return '';
    const date = new Date(tenant.subscription_expires_at);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  });
  return (
    <form onSubmit={(event) => void onSubmit(event, tenant)} className="border-t border-slate-100 p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)_auto] lg:items-end">
        <label className="block min-w-0 text-xs font-medium text-slate-600">Package
          <select aria-label={`${tenant.name} plan`} name="plan" defaultValue={planFor(tenant.plan_code).value} className={`${fieldClass} mt-1`}>
            {PLAN_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label className="block min-w-0 text-xs font-medium text-slate-600">Subscription status
          <select aria-label={`${tenant.name} subscription`} name="subscription" defaultValue={subscriptionStatusValue(tenant.subscription_status)} className={`${fieldClass} mt-1`}>
            {SUBSCRIPTION_STATUS_OPTIONS.map((option) => <option key={option} value={option}>{label(option)}</option>)}
          </select>
        </label>
        <label className="block min-w-0 text-xs font-medium text-slate-600">Expiry date
          <input aria-label={`${tenant.name} subscription expiry`} name="subscriptionExpiresAt" type="date" value={expiryDate} onChange={(event) => setExpiryDate(event.currentTarget.value)} className={`${fieldClass} mt-1`} />
        </label>
        <button className={`${buttonClass} h-[38px]`} disabled={saving}>
          {saving && <Loader2 size={14} className="animate-spin" />}
          {saving ? 'Saving…' : 'Save plan'}
        </button>
      </div>
      <p className="mt-2.5 text-[11px] leading-5 text-slate-500">Subscription is either <strong>Active</strong> or <strong>Expired</strong>. Set an expiry date if you want reminders and automatic suspension to run.</p>
    </form>
  );
};

const TENANT_EFRIS_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'efris_branch_id', label: 'Branch ID' },
  { key: 'efris_branch_name', label: 'Branch name' },
  { key: 'efris_device_no', label: 'Device number' },
  { key: 'efris_device_mac', label: 'Device MAC' },
  { key: 'efris_taxpayer_id', label: 'Taxpayer ID' },
  { key: 'efris_user_name', label: 'EFRIS user name' },
  { key: 'efris_legal_name', label: 'Legal name' },
  { key: 'efris_business_name', label: 'Business name' },
  { key: 'efris_buyer_type', label: 'Walk-in buyer type' },
  { key: 'efris_buyer_citizenship', label: 'Buyer citizenship' },
  { key: 'efris_buyer_sector', label: 'Buyer sector' },
  { key: 'efris_invoice_industry_code', label: 'Invoice industry code' },
  { key: 'efris_walkin_buyer_name', label: 'Walk-in buyer name' },
  { key: 'efris_payment_cash_code', label: 'Cash payment code' },
  { key: 'efris_payment_mobile_money_code', label: 'Mobile money code' },
  { key: 'efris_payment_bank_code', label: 'Bank payment code' },
  { key: 'efris_payment_card_code', label: 'Card payment code' },
  { key: 'efris_payment_credit_code', label: 'Credit payment code' },
];

type TenantAdminData = {
  settings: Record<string, string | number | boolean | null> | null;
  profiles: Array<{ id: string; fullName: string; email: string; role: string; active: boolean; efrisVisible: boolean; glovoVisible: boolean }>;
  owner: { email: string; display_name: string; username: string; status: string } | null;
};

const TenantAdminDetails = ({ tenant, token }: { tenant: Tenant; token: string }) => {
  const [open, setOpen] = useState(false);
  return (
    <details className="group mt-3 rounded-xl border border-slate-200 bg-white shadow-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><ShieldCheck size={15} className="text-indigo-700" />Business settings</h4>
          <p className="mt-0.5 text-xs text-slate-500">Owner account, package edition, integrations and staff access for this pharmacy.</p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-600 group-open:bg-indigo-50 group-open:text-indigo-800">Manage<ChevronDown size={14} className="transition-transform group-open:rotate-180" /></span>
      </summary>
      {open && <TenantAdminSettings tenant={tenant} token={token} />}
    </details>
  );
};

type CardNotice = { kind: 'success' | 'error'; message: string } | null;

const PlatformSettingCard = ({
  title, description, icon, summary, open, onToggle, editing, onEdit, onCancel, notice, view, children,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  summary?: ReactNode;
  open: boolean;
  onToggle: () => void;
  editing: boolean;
  onEdit?: () => void;
  onCancel?: () => void;
  notice?: CardNotice;
  view?: ReactNode;
  children?: ReactNode;
}) => (
  <section className="rounded-xl border border-slate-200 bg-white">
    <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-start gap-2 text-left">
        <span className="mt-0.5 shrink-0 text-indigo-700">{icon}</span>
        <span className="min-w-0">
          <span className="block text-sm font-bold text-slate-900">{title}</span>
          <span className="mt-0.5 block text-xs leading-5 text-slate-500">{description}</span>
          {!open && summary && <span className="mt-1 block truncate text-[11px] font-normal tracking-wide text-slate-500">{summary}</span>}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-1.5">
        {open && !editing && onEdit && <button type="button" onClick={onEdit} className={secondaryButtonClass}><Pencil size={12} />Edit</button>}
        {open && editing && onCancel && <button type="button" onClick={onCancel} className={secondaryButtonClass}>Cancel</button>}
        <button type="button" onClick={onToggle} aria-label={open ? `Collapse ${title}` : `Expand ${title}`} className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 shadow-sm transition hover:bg-slate-50"><ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} /></button>
      </div>
    </div>
    {open && (
      <div className="border-t border-slate-100 p-4">
        {notice && <div role={notice.kind === 'error' ? 'alert' : 'status'} className={`mb-3 rounded-lg border px-3 py-2 text-sm ${notice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-indigo-200 bg-indigo-50 text-indigo-900'}`}>{notice.message}</div>}
        {editing ? children : view}
      </div>
    )}
  </section>
);

const TenantAdminSettings = ({ tenant, token }: { tenant: Tenant; token: string }) => {
  const [data, setData] = useState<TenantAdminData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState('');
  const [openCards, setOpenCards] = useState<Record<string, boolean>>({});
  const [editingCard, setEditingCard] = useState<string | null>(null);
  const [cardNotice, setCardNotice] = useState<{ card: string; kind: 'success' | 'error'; message: string } | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      setData(await request<TenantAdminData>(`/api/platform/tenants/${tenant.id}/settings`, token));
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [tenant.id, token]);
  useEffect(() => { void load(); }, [load]);
  if (loading && !data) {
    return <div className="flex items-center gap-2 border-t border-slate-100 p-4 text-sm text-slate-500"><Loader2 size={15} className="animate-spin" />Loading business settings…</div>;
  }
  if (!data) {
    return <div role="alert" className="border-t border-slate-100 p-4 text-sm text-red-700">{loadError || 'Business settings could not be loaded.'}</div>;
  }
  const settings = data.settings || {};
  const isOpen = (card: string) => openCards[card] !== false;
  const toggleCard = (card: string) => setOpenCards((current) => ({ ...current, [card]: current[card] === false }));
  const noticeFor = (card: string): CardNotice => (cardNotice?.card === card ? cardNotice : null);
  const editionValue = String(settings.edition || (settings.wholesale_enabled ? 'both' : 'retail'));
  const editionLabel = editionValue === 'wholesale' ? 'Wholesale only' : editionValue === 'both' ? 'Retail + Wholesale' : 'Retail only';
  const efrisSavedCount = TENANT_EFRIS_FIELDS.filter((field) => String(settings[field.key] ?? '').trim()).length + (settings.efris_invoice_kind ? 1 : 0);
  const savePatch = async (card: string, kind: string, patch: Record<string, unknown>, message: string) => {
    setSaving(kind); setCardNotice(null);
    try {
      const result = await request<{ settings: TenantAdminData['settings'] }>(`/api/platform/tenants/${tenant.id}/settings`, token, patch, 'PATCH');
      setData((current) => current ? { ...current, settings: { ...(current.settings || {}), ...(result.settings || {}) } } : current);
      setCardNotice({ card, kind: 'success', message });
      return true;
    } catch (cause) {
      setCardNotice({ card, kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
      return false;
    } finally { setSaving(''); }
  };
  const saveEdition = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const edition = String(new FormData(event.currentTarget).get('edition') || 'retail');
    if (await savePatch('edition', 'edition', { edition, wholesale_enabled: edition !== 'retail' }, 'Business edition saved.')) setEditingCard(null);
  };
  const saveSessions = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await savePatch('sessions', 'sessions', {
      session_timeout_minutes: Number(form.get('session_timeout_minutes') || 15),
      hide_owner_account: form.get('hide_owner_account') === 'on',
    }, 'Session and privacy settings saved.')) setEditingCard(null);
  };
  const saveEfris = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const patch: Record<string, unknown> = {
      efris_invoice_kind: String(form.get('efris_invoice_kind') || ''),
      hide_efris: form.get('hide_efris') === 'on',
    };
    for (const field of TENANT_EFRIS_FIELDS) patch[field.key] = String(form.get(field.key) || '');
    if (await savePatch('efris', 'efris', patch, 'EFRIS settings saved.')) setEditingCard(null);
  };
  const saveGlovo = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await savePatch('glovo', 'glovo', { hide_glovo_sales_card: form.get('hide_glovo_sales_card') === 'on' }, 'Glovo display settings saved.')) setEditingCard(null);
  };
  const saveOwner = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving('owner'); setCardNotice(null);
    try {
      const result = await request<{ owner: TenantAdminData['owner'] }>(`/api/platform/tenants/${tenant.id}/owner`, token, {
        displayName: form.get('displayName'),
        email: form.get('email'),
        username: form.get('username'),
      }, 'PATCH');
      setData((current) => current ? { ...current, owner: result.owner } : current);
      setCardNotice({ card: 'owner', kind: 'success', message: 'Owner account updated. The owner keeps their existing password and sessions.' });
      setEditingCard(null);
    } catch (cause) {
      setCardNotice({ card: 'owner', kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally { setSaving(''); }
  };
  const toggleProfile = async (profile: TenantAdminData['profiles'][number], kind: 'efris' | 'glovo', value: boolean) => {
    setSaving(`${profile.id}:${kind}`); setCardNotice(null);
    try {
      const result = await request<{ profile: { efrisVisible: boolean; glovoVisible: boolean } }>(
        `/api/platform/tenants/${tenant.id}/profiles/${encodeURIComponent(profile.id)}`,
        token,
        kind === 'efris' ? { efrisVisible: value } : { glovoVisible: value },
        'PATCH',
      );
      setData((current) => current ? {
        ...current,
        profiles: current.profiles.map((person) => person.id === profile.id
          ? { ...person, efrisVisible: result.profile.efrisVisible, glovoVisible: result.profile.glovoVisible }
          : person),
      } : current);
      setCardNotice({ card: 'access', kind: 'success', message: `${profile.fullName}'s ${kind === 'efris' ? 'EFRIS' : 'Glovo'} access was updated.` });
    } catch (cause) {
      setCardNotice({ card: 'access', kind: 'error', message: cause instanceof Error ? cause.message : String(cause) });
    } finally { setSaving(''); }
  };
  const savingLabel = (kind: string, label: string) => saving === kind ? 'Saving…' : label;
  const savedValue = (value: unknown) => String(value ?? '').trim() || 'Not set';
  return (
    <div className="space-y-4 border-t border-slate-100 p-4">
      <PlatformSettingCard
        title="Business edition" description="Retail only, Wholesale only, or both sides with a switch." icon={<Layers size={15} />}
        summary={editionLabel} open={isOpen('edition')} onToggle={() => toggleCard('edition')}
        editing={editingCard === 'edition'} onEdit={() => setEditingCard('edition')} onCancel={() => setEditingCard(null)}
        notice={noticeFor('edition')}
        view={<p className="text-xs leading-5 text-slate-600">This pharmacy uses <strong className="font-semibold text-slate-800">{editionLabel}</strong>.</p>}
      >
        <form onSubmit={(event) => void saveEdition(event)} className="flex flex-wrap items-end gap-3">
          <label className="block min-w-[220px] flex-1 text-xs font-medium text-slate-600">Edition
            <select name="edition" defaultValue={editionValue} className={`${fieldClass} mt-1`}>
              <option value="retail">Retail only</option>
              <option value="wholesale">Wholesale only</option>
              <option value="both">Retail + Wholesale</option>
            </select>
          </label>
          <button className={buttonClass} disabled={saving === 'edition'}>{saving === 'edition' && <Loader2 size={14} className="animate-spin" />}{savingLabel('edition', 'Save edition')}</button>
        </form>
      </PlatformSettingCard>

      <PlatformSettingCard
        title="Sessions & privacy" description="Sign-out timing and whether the owner appears in staff lists." icon={<ShieldCheck size={15} />}
        summary={`${Number(settings.session_timeout_minutes) || 15} min · owner ${settings.hide_owner_account === true ? 'hidden' : 'visible'}`}
        open={isOpen('sessions')} onToggle={() => toggleCard('sessions')}
        editing={editingCard === 'sessions'} onEdit={() => setEditingCard('sessions')} onCancel={() => setEditingCard(null)}
        notice={noticeFor('sessions')}
        view={<div className="flex flex-wrap gap-x-6 gap-y-2 text-xs leading-5 text-slate-600"><span>Sign-out after <strong className="font-semibold text-slate-800">{Number(settings.session_timeout_minutes) || 15} minutes</strong></span><span>Owner account is <strong className="font-semibold text-slate-800">{settings.hide_owner_account === true ? 'hidden from' : 'visible in'} staff lists</strong></span></div>}
      >
        <form onSubmit={(event) => void saveSessions(event)} className="flex flex-wrap items-end gap-3">
          <label className="block min-w-[180px] flex-1 text-xs font-medium text-slate-600">Session timeout (minutes)
            <input name="session_timeout_minutes" type="number" min={1} max={1440} defaultValue={Number(settings.session_timeout_minutes) || 15} className={`${fieldClass} mt-1`} />
          </label>
          <label className="flex h-[38px] items-center gap-2 text-sm text-slate-700"><input name="hide_owner_account" type="checkbox" defaultChecked={settings.hide_owner_account === true} className="h-4 w-4 accent-indigo-700" />Hide owner from staff lists</label>
          <button className={buttonClass} disabled={saving === 'sessions'}>{saving === 'sessions' && <Loader2 size={14} className="animate-spin" />}{savingLabel('sessions', 'Save sessions')}</button>
        </form>
      </PlatformSettingCard>

      <PlatformSettingCard
        title="EFRIS" description="URA invoice configuration for this pharmacy. The certificate file stays in the protected store on the pharmacy host." icon={<KeyRound size={15} />}
        summary={`${settings.hide_efris === true ? 'Hidden' : 'Visible'} · ${efrisSavedCount} value${efrisSavedCount === 1 ? '' : 's'} saved`}
        open={isOpen('efris')} onToggle={() => toggleCard('efris')}
        editing={editingCard === 'efris'} onEdit={() => setEditingCard('efris')} onCancel={() => setEditingCard(null)}
        notice={noticeFor('efris')}
        view={(
          <div>
            <p className="mb-3 text-xs leading-5 text-slate-600">EFRIS is <strong className="font-semibold text-slate-800">{settings.hide_efris === true ? 'hidden from this pharmacy' : 'available to this pharmacy'}</strong>.</p>
            {efrisSavedCount ? (
              <dl className="grid gap-x-6 gap-y-2 text-xs leading-5 sm:grid-cols-2 lg:grid-cols-3">
                <div><dt className="text-xs text-slate-500">Invoice kind</dt><dd className="font-medium text-slate-800">{savedValue(settings.efris_invoice_kind)}</dd></div>
                {TENANT_EFRIS_FIELDS.filter((field) => String(settings[field.key] ?? '').trim()).map((field) => (
                  <div key={field.key}><dt className="text-xs text-slate-500">{field.label}</dt><dd className="break-words font-medium text-slate-800">{savedValue(settings[field.key])}</dd></div>
                ))}
              </dl>
            ) : <p className="text-xs leading-5 text-slate-500">No EFRIS values have been saved yet.</p>}
          </div>
        )}
      >
        <form onSubmit={(event) => void saveEfris(event)}>
          <label className="mb-3 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
            <input name="hide_efris" type="checkbox" defaultChecked={settings.hide_efris === true} className="h-4 w-4 accent-indigo-700" />
            Hide EFRIS from this pharmacy (screens and submission actions)
          </label>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="block text-xs font-medium text-slate-600">EFRIS invoice kind
              <select name="efris_invoice_kind" defaultValue={String(settings.efris_invoice_kind || '')} className={`${fieldClass} mt-1`}>
                <option value="">Not set</option>
                <option value="1">1</option>
                <option value="2">2</option>
              </select>
            </label>
            {TENANT_EFRIS_FIELDS.map((field) => (
              <label key={field.key} className="block text-xs font-medium text-slate-600">{field.label}
                <input name={field.key} defaultValue={String(settings[field.key] ?? '')} className={`${fieldClass} mt-1`} autoComplete="off" />
              </label>
            ))}
          </div>
          <div className="mt-3 flex justify-end"><button className={buttonClass} disabled={saving === 'efris'}>{saving === 'efris' && <Loader2 size={14} className="animate-spin" />}{savingLabel('efris', 'Save EFRIS settings')}</button></div>
        </form>
      </PlatformSettingCard>

      <PlatformSettingCard
        title="Glovo" description="Display options for Glovo orders. The webhook token stays in the protected store on the pharmacy host." icon={<Mail size={15} />}
        summary={settings.hide_glovo_sales_card === true ? 'Sales card hidden' : 'Sales card shown'}
        open={isOpen('glovo')} onToggle={() => toggleCard('glovo')}
        editing={editingCard === 'glovo'} onEdit={() => setEditingCard('glovo')} onCancel={() => setEditingCard(null)}
        notice={noticeFor('glovo')}
        view={<p className="text-xs leading-5 text-slate-600">The Glovo sales card is <strong className="font-semibold text-slate-800">{settings.hide_glovo_sales_card === true ? 'hidden' : 'shown'}</strong> on the dashboard.</p>}
      >
        <form onSubmit={(event) => void saveGlovo(event)} className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-700"><input name="hide_glovo_sales_card" type="checkbox" defaultChecked={settings.hide_glovo_sales_card === true} className="h-4 w-4 accent-indigo-700" />Hide the Glovo sales card from the dashboard</label>
          <button className={buttonClass} disabled={saving === 'glovo'}>{saving === 'glovo' && <Loader2 size={14} className="animate-spin" />}{savingLabel('glovo', 'Save Glovo settings')}</button>
        </form>
      </PlatformSettingCard>

      <PlatformSettingCard
        title="Owner account" description="The owner signs in at /tenant with this pharmacy ID, username and their password." icon={<UserRound size={15} />}
        summary={data.owner ? `${data.owner.display_name || 'Owner'} · ${data.owner.username || data.owner.email}` : 'No owner invited'}
        open={isOpen('owner')} onToggle={() => toggleCard('owner')}
        editing={editingCard === 'owner'} onEdit={data.owner ? () => setEditingCard('owner') : undefined} onCancel={() => setEditingCard(null)}
        notice={noticeFor('owner')}
        view={data.owner ? (
          <dl className="grid gap-x-6 gap-y-2 text-xs leading-5 sm:grid-cols-3">
            <div><dt className="text-xs text-slate-500">Owner name</dt><dd className="font-medium text-slate-800">{savedValue(data.owner.display_name)}</dd></div>
            <div><dt className="text-xs text-slate-500">Owner email</dt><dd className="break-all font-medium text-slate-800">{savedValue(data.owner.email)}</dd></div>
            <div><dt className="text-xs text-slate-500">Owner username</dt><dd className="font-medium text-slate-800">{savedValue(data.owner.username)}</dd></div>
          </dl>
        ) : <p className="text-xs leading-5 text-slate-500">No owner account has been invited yet.</p>}
      >
        {data.owner ? (
          <form onSubmit={(event) => void saveOwner(event)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
            <label className="block text-xs font-medium text-slate-600">Owner name<input name="displayName" defaultValue={data.owner.display_name || ''} required minLength={2} maxLength={120} className={`${fieldClass} mt-1`} /></label>
            <label className="block text-xs font-medium text-slate-600">Owner email<input name="email" type="email" defaultValue={data.owner.email || ''} required className={`${fieldClass} mt-1`} /></label>
            <label className="block text-xs font-medium text-slate-600">Owner username<input name="username" defaultValue={data.owner.username || ''} required minLength={3} maxLength={30} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,29}" className={`${fieldClass} mt-1`} /></label>
            <button className={buttonClass} disabled={saving === 'owner'}>{saving === 'owner' && <Loader2 size={14} className="animate-spin" />}{savingLabel('owner', 'Save owner')}</button>
          </form>
        ) : <p className="text-sm text-slate-500">Invite an owner from the pharmacy card first.</p>}
      </PlatformSettingCard>

      <PlatformSettingCard
        title="Integration access" description="Allow staff and administrators of this pharmacy to use EFRIS submission or Glovo order processing." icon={<Users size={15} />}
        summary={`${data.profiles.length} staff account${data.profiles.length === 1 ? '' : 's'}`}
        open={isOpen('access')} onToggle={() => toggleCard('access')}
        editing notice={noticeFor('access')}
      >
        {data.profiles.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-2 pr-3">Person</th><th className="px-3 py-2 text-center">EFRIS</th><th className="px-3 py-2 text-center">Glovo</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.profiles.map((person) => (
                  <tr key={person.id} className={person.active ? '' : 'opacity-60'}>
                    <td className="py-2.5 pr-3"><div className="font-medium text-slate-800">{person.fullName}</div><div className="text-xs text-slate-500">{person.role === 'admin' ? 'Administrator' : 'Staff'}{person.email ? ` · ${person.email}` : ''}</div></td>
                    <td className="px-3 py-2.5 text-center"><input type="checkbox" aria-label={`EFRIS access for ${person.fullName}`} checked={person.efrisVisible} disabled={saving === `${person.id}:efris`} onChange={(event) => void toggleProfile(person, 'efris', event.currentTarget.checked)} className="h-4 w-4 accent-indigo-700" /></td>
                    <td className="px-3 py-2.5 text-center"><input type="checkbox" aria-label={`Glovo access for ${person.fullName}`} checked={person.glovoVisible} disabled={saving === `${person.id}:glovo`} onChange={(event) => void toggleProfile(person, 'glovo', event.currentTarget.checked)} className="h-4 w-4 accent-indigo-700" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-slate-500">No staff profiles are stored for this pharmacy yet.</p>}
      </PlatformSettingCard>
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
  const [activityRecords, setActivityRecords] = useState<ActivityRecord[]>([]);
  const [activityQuery, setActivityQuery] = useState('');
  const [activityCategory, setActivityCategory] = useState<ActivityCategory>('all');
  const [deletingActivity, setDeletingActivity] = useState(false);
  const [autoSuspend, setAutoSuspend] = useState(false);
  const [savingAutoSuspend, setSavingAutoSuspend] = useState(false);
  const [systemHealth, setSystemHealth] = useState<any>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);
  const [healthError, setHealthError] = useState('');
  const [backupStatus, setBackupStatus] = useState<any>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMsg, setBackupMsg] = useState('');
  const [adminOpen, setAdminOpen] = useState(false);
  const [inviteTenant, setInviteTenant] = useState<Tenant | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [inviteFeedback, setInviteFeedback] = useState<InviteFeedback | null>(null);
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteNotice, setInviteNotice] = useState<{ tenantId: string; email: string; expiresInDays: number; reinvited: boolean } | null>(null);
  const [planNotice, setPlanNotice] = useState<{ tenantId: string; kind: 'success' | 'error'; message: string } | null>(null);
  const [savingPlanTenantId, setSavingPlanTenantId] = useState<string | null>(null);
  const [deletingTenantId, setDeletingTenantId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tokenTenant, setTokenTenant] = useState<Tenant | null>(null);
  const [dataTenant, setDataTenant] = useState<Tenant | null>(null);
  const [tenantDataSummary, setTenantDataSummary] = useState<Array<{ record_type: string; count: number; latest_at: string | null }>>([]);
  const [tenantDataLoading, setTenantDataLoading] = useState(false);
  const [tenantDataType, setTenantDataType] = useState('');
  const [tenantDataRecords, setTenantDataRecords] = useState<Array<{ record_id: string; updated_at: string | null; data: unknown }>>([]);
  const [tenantDataError, setTenantDataError] = useState('');
  const [tenantDataNotice, setTenantDataNotice] = useState('');
  const [tenantBackups, setTenantBackups] = useState<{ hasLatest: boolean; snapshots: string[]; backupDir: string | null } | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreSnapshot, setRestoreSnapshot] = useState('latest.json');
  const [issuedToken, setIssuedToken] = useState<{ tenantName: string; token: string; label: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [tenantName, setTenantName] = useState('');
  const [tenantSlug, setTenantSlug] = useState('');
  const [tenantPrefix, setTenantPrefix] = useState('');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [prefixManuallyEdited, setPrefixManuallyEdited] = useState(false);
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
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [ursLink, setUrsLink] = useState<{ url: string; expiresAt: string; emailedTo?: string | null; fixedPriority?: string | null; fixedNeededBy?: string | null } | null>(null);
  const [creatingUrsLink, setCreatingUrsLink] = useState(false);
  const [sendingUrsLink, setSendingUrsLink] = useState(false);
  const [ursNotice, setUrsNotice] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [view, setView] = useState<PlatformView>(readPlatformView);
  const [pharmacyQuery, setPharmacyQuery] = useState('');
  const [pharmacyFilter, setPharmacyFilter] = useState<PharmacyFilter>('all');
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('all');
  const [accessSections, setAccessSections] = useState<Record<'admins' | 'links', boolean>>({ admins: true, links: true });
  const [expandedPharmacyIds, setExpandedPharmacyIds] = useState<string[]>([]);
  const [pharmacySort, setPharmacySort] = useState<PharmacySort>('created_at');
  const [pharmacySortDirection, setPharmacySortDirection] = useState<SortDirection>('desc');
  const togglePharmacyExpanded = (tenantId: string) => setExpandedPharmacyIds((ids) => ids.includes(tenantId) ? ids.filter((id) => id !== tenantId) : [...ids, tenantId]);
  const [expandedOrderIds, setExpandedOrderIds] = useState<string[]>([]);
  const [intakeOpen, setIntakeOpen] = useState(true);
  const [showReminders, setShowReminders] = useState(false);
  const [showStatus, setShowStatus] = useState(false);
  const toggleOrderExpanded = (orderId: string) => setExpandedOrderIds((ids) => ids.includes(orderId) ? ids.filter((id) => id !== orderId) : [...ids, orderId]);

  const load = useCallback(async (sessionToken: string) => {
    const [tenantResult, summary, tokenResult, adminResult, releaseResult, orderResult, activityResult] = await Promise.all([
      request<{ tenants: Tenant[] }>('/api/platform/tenants', sessionToken),
      request<Overview>('/api/platform/overview', sessionToken),
      request<{ tokens: PlatformToken[] }>('/api/platform/tokens', sessionToken).catch(() => ({ tokens: [] })),
      request<{ admins: PlatformAdmin[] }>('/api/platform/admins', sessionToken).catch(() => ({ admins: [] })),
      request<{ release: ReleaseInfo | null }>('/api/platform/release', sessionToken).catch(() => ({ release: null })),
      request<{ orders: ClientOrder[] }>('/api/platform/client-orders', sessionToken).catch(() => ({ orders: [] })),
      request<{ activity: ActivityRecord[] }>('/api/platform/activity', sessionToken).catch(() => ({ activity: [] })),
    ]);
    setTenants(tenantResult.tenants);
    setTokens(tokenResult.tokens);
    setAdmins(adminResult.admins);
    setRelease(releaseResult.release);
    setClientOrders(orderResult.orders);
    setActivityRecords(activityResult.activity);
    setOverview(summary);
    setAutoSuspend(Boolean(summary.subscriptionReminders?.autoSuspend));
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
  useEffect(() => {
    const syncView = () => setView(readPlatformView());
    window.addEventListener('popstate', syncView);
    window.addEventListener('hashchange', syncView);
    return () => {
      window.removeEventListener('popstate', syncView);
      window.removeEventListener('hashchange', syncView);
    };
  }, []);

  const navigate = (next: PlatformView) => {
    setView(next);
    const base = `${window.location.pathname}${window.location.search}`;
    const target = next === 'overview' ? base : `${base}#${next}`;
    if (`${base}${window.location.hash}` !== target) window.history.pushState(null, '', target);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const refreshDashboard = async () => {
    if (!token || loading) return;
    setLoading(true);
    setError('');
    try {
      await load(token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!token) return;
    const refreshData = async () => {
      if (document.visibilityState !== 'visible') return;
      try { await load(token); } catch { /* keep current view; manual refresh shows errors */ }
    };
    const dataId = window.setInterval(() => { void refreshData(); }, 60_000);
    const reloadId = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const active = document.activeElement as HTMLElement | null;
      const tag = (active?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || active?.isContentEditable) return;
      if (document.querySelector('[role="dialog"]')) return;
      window.location.reload();
    }, 20 * 60_000);
    return () => { window.clearInterval(dataId); window.clearInterval(reloadId); };
  }, [token]);

  const loadSystemHealth = useCallback(async (notify = false) => {
    if (!token) return;
    setLoadingHealth(true);
    setHealthError('');
    try {
      const result = await request<any>(`/api/platform/system-health${notify ? '?notify=1' : ''}`, token);
      setSystemHealth(result);
    } catch (cause) {
      setHealthError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoadingHealth(false);
    }
  }, [token]);

  const loadBackupStatus = useCallback(async () => {
    if (!token) return;
    try {
      const result = await request<any>('/api/platform/backups', token);
      setBackupStatus(result);
    } catch (cause) {
      setBackupMsg(cause instanceof Error ? cause.message : String(cause));
    }
  }, [token]);

  const runBackupNow = async () => {
    setBackupBusy(true); setBackupMsg('');
    try {
      const result = await request<any>('/api/platform/backups/run', token, {}, 'POST');
      setBackupMsg(`Backup saved: ${result.tenantCount || 0} pharmacies at ${result.exportedAt ? new Date(result.exportedAt).toLocaleString() : 'now'}.`);
      await loadBackupStatus();
    } catch (cause) {
      setBackupMsg(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBackupBusy(false);
    }
  };

  useEffect(() => {
    if (view === 'performance' && token) { void loadSystemHealth(true); void loadBackupStatus(); }
  }, [view, token, loadSystemHealth, loadBackupStatus]);

  const updateAutoSuspend = async (next: boolean) => {
    setSavingAutoSuspend(true);
    setError('');
    try {
      const result = await request<{ subscriptionReminders: { autoSuspend: boolean } }>(
        '/api/platform/subscription-settings', token, { autoSuspend: next }, 'PATCH',
      );
      setAutoSuspend(result.subscriptionReminders.autoSuspend);
      setOverview((current) => current ? { ...current, subscriptionReminders: result.subscriptionReminders } : current);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSavingAutoSuspend(false);
    }
  };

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
      const result = await request<{ tenant: Tenant }>('/api/platform/tenants', token, {
        name: data.get('name'),
        slug: data.get('slug'),
        prefix: data.get('prefix'),
      });
      setCreateOpen(false);
      resetTenantForm();
      setPharmacyQuery('');
      setPharmacyFilter('all');
      setNotice(`Pharmacy registered as ${result.tenant.pharmacy_id}. You can now set its package and invite the owner.`);
      await load(token);
      navigate('pharmacies');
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
    setTenantPrefix('');
    setSlugManuallyEdited(false);
    setPrefixManuallyEdited(false);
    setCreateError('');
  };
  const updateTenantName = (name: string) => {
    setTenantName(name);
    if (!slugManuallyEdited) setTenantSlug(tenantSlugFromName(name));
    if (!prefixManuallyEdited) setTenantPrefix(pharmacyPrefixFromName(name));
  };
  const updateTenantSlug = (slug: string) => {
    setTenantSlug(slug);
    setSlugManuallyEdited(slug !== tenantSlugFromName(tenantName));
  };
  const updateTenantPrefix = (prefix: string) => {
    const nextPrefix = prefix.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 3);
    setTenantPrefix(nextPrefix);
    setPrefixManuallyEdited(nextPrefix !== pharmacyPrefixFromName(tenantName));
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

  const openTenantData = async (tenant: Tenant) => {
    setDataTenant(tenant);
    setTenantDataSummary([]);
    setTenantDataRecords([]);
    setTenantDataType('');
    setTenantDataError('');
    setTenantDataNotice('');
    setTenantBackups(null);
    setTenantDataLoading(true);
    setRestoreSnapshot('latest.json');
    void loadTenantBackups(tenant);
    try {
      const result = await request<{ summary: Array<{ record_type: string; count: number; latest_at: string | null }> }>(`/api/platform/tenants/${tenant.id}/data`, token);
      setTenantDataSummary(result.summary || []);
    } catch (cause) {
      setTenantDataError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setTenantDataLoading(false);
    }
  };


  const loadTenantBackups = async (tenant: Tenant) => {
    try {
      const result = await request<{ hasLatest: boolean; snapshots: string[]; backupDir: string | null }>(`/api/platform/tenants/${tenant.id}/backups`, token);
      setTenantBackups({ hasLatest: Boolean(result.hasLatest), snapshots: Array.isArray(result.snapshots) ? result.snapshots : [], backupDir: result.backupDir || null });
    } catch {
      setTenantBackups(null);
    }
  };

  const restoreTenantBackup = async (tenant: Tenant, snapshot = 'latest.json') => {
    const typed = window.prompt(`Restore ${tenant.name} (${tenant.pharmacy_id}) from backup "${snapshot}"? This will REPLACE this pharmacy's current data. Type the pharmacy ID to confirm:`, '');
    if (!typed) return;
    if (typed.trim().toUpperCase() !== String(tenant.pharmacy_id || '').trim().toUpperCase()) {
      setTenantDataError('Restore cancelled: pharmacy ID did not match.');
      return;
    }
    setRestoreBusy(true);
    setTenantDataError('');
    setTenantDataNotice('');
    try {
      const result = await request<{ ok: boolean; restoredRecords: number; preRestoreSnapshot: string; sourceExportedAt?: string | null }>(`/api/platform/tenants/${tenant.id}/restore`, token, { confirmPharmacyId: typed.trim(), snapshot }, 'POST');
      await loadTenantBackups(tenant);
      // refresh summary
      const summary = await request<{ summary: Array<{ record_type: string; count: number; latest_at: string | null }> }>(`/api/platform/tenants/${tenant.id}/data`, token);
      setTenantDataSummary(summary.summary || []);
      setTenantDataType('');
      setTenantDataRecords([]);
      setTenantDataNotice(`Restore complete for ${tenant.pharmacy_id} from ${snapshot} (${result.restoredRecords} records). Safety backup saved: ${result.preRestoreSnapshot}${result.sourceExportedAt ? ` (backup date: ${new Date(result.sourceExportedAt).toLocaleString()})` : ''}.`);
    } catch (cause) {
      setTenantDataError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRestoreBusy(false);
    }
  };
  const loadTenantDataType = async (tenant: Tenant, recordType: string) => {
    setTenantDataType(recordType);
    setTenantDataRecords([]);
    setTenantDataError('');
    setTenantDataLoading(true);
    try {
      const result = await request<{ records: Array<{ record_id: string; updated_at: string | null; data: unknown }> }>(`/api/platform/tenants/${tenant.id}/data/${encodeURIComponent(recordType)}`, token);
      setTenantDataRecords(result.records || []);
    } catch (cause) {
      setTenantDataError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setTenantDataLoading(false);
    }
  };

  const deleteTenant = async (tenant: Tenant) => {
    if (tenant.status !== 'suspended') {
      setError('Suspend the tenant before deleting it.');
      return;
    }
    const confirmed = window.confirm(`Delete "${tenant.name}" (${tenant.pharmacy_id}) permanently? This removes the tenant account, owner access, and stored tenant data. This cannot be undone.`);
    if (!confirmed) return;
    setDeletingTenantId(tenant.id);
    setError(''); setNotice('');
    try {
      await request(`/api/platform/tenants/${tenant.id}`, token, null, 'DELETE');
      setNotice(`${tenant.name} was deleted.`);
      await load(token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setDeletingTenantId(null); }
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
      navigate('tokens');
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

  // Always share links on the primary public custom domain, even when an admin
  // is working from the legacy alias or the underlying onrender.com address.
  const publicAppOrigin = (import.meta.env.VITE_PUBLIC_APP_URL as string | undefined)?.replace(/\/$/, '')
    || (window.location.hostname === 'pharmacy-manager.nayotecsolutions.com' || window.location.hostname.endsWith('.onrender.com')
      ? 'https://app.nayotecsolutions.com'
      : window.location.origin);

  const createUrsLink = async () => {
    if (creatingUrsLink) return;
    setCreatingUrsLink(true); setOrderNotice(null);
    try {
      const result = await request<{ token: string; path: string; expiresAt: string }>('/api/platform/urs-links', token, {});
      setUrsLink({ url: new URL(result.path, publicAppOrigin).toString(), expiresAt: result.expiresAt, emailedTo: null });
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
      setUrsLink({ url: new URL(result.path, publicAppOrigin).toString(), expiresAt: result.expiresAt, emailedTo: result.emailedTo, fixedPriority: result.fixedPriority, fixedNeededBy: result.fixedNeededBy });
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
  if (authMode !== 'sign-in' || !token || !adminEmail) {
    const requestReset = authMode === 'request-reset';
    const confirmReset = authMode === 'confirm-reset';
    const createAdminMode = authMode === 'create-admin';
    const submitDisabled = loading || (((!setupComplete && authMode === 'sign-in') || createAdminMode) && !bootstrapConfigured);
    const title = confirmReset ? 'Reset administrator password' : requestReset ? 'Request a password reset' : createAdminMode ? 'Create administrator account' : setupComplete ? 'Platform administrator sign-in' : 'One-time administrator setup';
    return (
      <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[radial-gradient(ellipse_at_top_left,_rgba(129,140,248,0.30),_transparent_46%),radial-gradient(ellipse_at_bottom_right,_rgba(217,70,239,0.24),_transparent_48%),linear-gradient(135deg,#08071a,#151032_52%,#241044)] p-4 sm:p-6 lg:p-8">
        <div className="pointer-events-none absolute -left-24 top-16 h-72 w-72 rounded-full bg-fuchsia-500/25 blur-3xl" />
        <div className="pointer-events-none absolute -right-16 bottom-10 h-80 w-80 rounded-full bg-indigo-500/30 blur-3xl" />
        <div className="relative grid w-full max-w-5xl overflow-hidden rounded-[2rem] border border-white/20 bg-white shadow-2xl shadow-black/50 lg:grid-cols-[1.02fr_0.98fr]">
          <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-indigo-600 via-violet-700 to-fuchsia-700 p-10 text-white lg:flex xl:p-12">
            <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full border border-white/10 bg-white/5" />
            <div className="pointer-events-none absolute -bottom-28 -left-20 h-80 w-80 rounded-full border border-white/10 bg-white/5" />
            <div className="relative flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 p-3 text-amber-200 ring-1 ring-white/15"><ShieldCheck /></span>
              <div><div className="font-semibold tracking-tight">Pharmacy platform</div><div className="text-xs text-white/60">Control plane</div></div>
            </div>
            <div className="relative py-10">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-amber-100"><Sparkles size={14} /> One workspace for every pharmacy</div>
              <h2 className="text-4xl font-semibold leading-[1.12] tracking-tight xl:text-[2.9rem]">Manage tenants, packages and owner access.</h2>
              <p className="mt-5 max-w-md text-base leading-7 text-white/70">Register pharmacies, assign package coverage, issue subscription tokens and invite owners from one secure dashboard.</p>
              <div className="mt-8 space-y-2.5 text-sm text-white/85">
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><Building2 size={15} className="text-amber-300" /> Pharmacy tenant cards with package coverage</div>
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><Mail size={15} className="text-sky-300" /> Owner invitations and one-time activation links</div>
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><KeyRound size={15} className="text-amber-300" /> Subscription tokens and control activity</div>
              </div>
            </div>
            <p className="relative text-xs leading-5 text-white/50">Platform administrators are separate from pharmacy owner accounts. Never share this dashboard URL as a tenant login.</p>
          </aside>
          <section className="flex items-center px-5 py-9 sm:px-10 lg:px-12">
            <div className="mx-auto w-full max-w-md">
              <div className="mb-7 flex items-center gap-3 lg:hidden">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-amber-300 via-fuchsia-500 to-indigo-500 text-white shadow-sm"><ShieldCheck size={20} /></span>
                <div><div className="font-semibold text-slate-900">Pharmacy platform</div><div className="text-xs text-slate-500">Control plane</div></div>
              </div>
              <div className="mb-6">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-fuchsia-600">{confirmReset ? 'Password recovery' : requestReset ? 'Account help' : createAdminMode ? 'Team access' : setupComplete ? 'Welcome back' : 'Getting started'}</p>
                <h1 className="mt-2 text-[1.7rem] font-extrabold tracking-[-0.03em] text-[#17123a] sm:text-[2rem]">{title}</h1>
              </div>
              <form onSubmit={requestReset ? requestPasswordReset : confirmReset ? confirmPasswordReset : authenticate}>
                {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
                {notice && <p role="status" className="mb-4 rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-900">{notice}</p>}
                {requestReset && <><p className="mb-4 text-sm leading-6 text-slate-600">If an active platform admin account uses that email, a reset link will be sent.</p><label className="mb-5 block text-sm font-medium text-slate-700">Administrator email<input className={`${fieldClass} mt-1`} name="email" type="email" autoComplete="username" value={resetEmail} onChange={(event) => setResetEmail(event.currentTarget.value)} required /></label></>}
                {confirmReset && <><label className="mb-4 block text-sm font-medium text-slate-700">New password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label><label className="mb-5 block text-sm font-medium text-slate-700">Confirm new password<input className={`${fieldClass} mt-1`} name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label></>}
                {createAdminMode && <><label className="mb-4 block text-sm font-medium text-slate-700">Administrator email<input className={`${fieldClass} mt-1`} name="email" type="email" autoComplete="username" required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Confirm password<input className={`${fieldClass} mt-1`} name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Admin setup key<input className={`${fieldClass} mt-1`} name="bootstrapSecret" type="password" autoComplete="off" minLength={32} required disabled={!bootstrapConfigured} /></label>{!bootstrapConfigured && <p className="mb-4 text-sm text-amber-800">The admin setup key is not configured on the server yet.</p>}</>}
                {!requestReset && !confirmReset && !createAdminMode && <><label className="mb-4 block text-sm font-medium text-slate-700">Administrator email<input className={`${fieldClass} mt-1`} name="email" type="email" autoComplete="username" required /></label><label className="mb-4 block text-sm font-medium text-slate-700">Password<input className={`${fieldClass} mt-1`} name="password" type="password" autoComplete={setupComplete ? 'current-password' : 'new-password'} minLength={setupComplete ? 1 : 12} required /></label>{!setupComplete && <label className="mb-5 block text-sm font-medium text-slate-700">One-time bootstrap secret<input className={`${fieldClass} mt-1`} name="bootstrapSecret" type="password" autoComplete="off" minLength={32} required disabled={!bootstrapConfigured} /></label>}{!setupComplete && !bootstrapConfigured && <p className="mb-4 text-sm text-amber-800">Set a random secret of at least 32 characters in PLATFORM_ADMIN_BOOTSTRAP_SECRET, then restart the server.</p>}</>}
                <button className={`${buttonClass} w-full py-2.5`} disabled={submitDisabled}>{loading && <Loader2 size={16} className="animate-spin" />}{loading ? 'Please wait…' : confirmReset ? 'Set new password' : requestReset ? 'Send reset link' : createAdminMode ? 'Create admin account' : setupComplete ? 'Sign in' : 'Create platform admin'}</button>
                {setupComplete && authMode === 'sign-in' && <><button type="button" className="mt-4 w-full text-sm font-medium text-indigo-800 underline decoration-indigo-300 underline-offset-4 hover:text-indigo-950" onClick={() => { setError(''); setNotice(''); setAuthMode('request-reset'); }}>Forgot password?</button>{bootstrapConfigured && <button type="button" className="mt-3 w-full text-sm font-medium text-slate-600 underline decoration-slate-300 underline-offset-4 hover:text-slate-900" onClick={() => { setError(''); setNotice(''); setAuthMode('create-admin'); }}>Create admin account</button>}</>}
                {authMode !== 'sign-in' && <button type="button" className="mt-4 w-full text-sm font-medium text-slate-600 underline decoration-slate-300 underline-offset-4 hover:text-slate-900" onClick={() => { window.history.replaceState({}, '', '/platform'); setError(''); setNotice(''); setAuthMode('sign-in'); }}>Back to sign in</button>}
                <p className="mt-6 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">The platform administrator is separate from pharmacy owner accounts. Never share this dashboard URL as a tenant login.</p>
              </form>
            </div>
          </section>
        </div>
      </main>
    );
  }


  const platformDashboardUrl = new URL('/platform', publicAppOrigin).toString();
  const ownerActivationUrl = new URL('/tenant-activate', publicAppOrigin).toString();
  const planCounts = tenants.reduce<Record<string, number>>((counts, tenant) => {
    const planCode = planFor(tenant.plan_code).value;
    counts[planCode] = (counts[planCode] || 0) + 1;
    return counts;
  }, {});
  const openOrders = clientOrders.filter((order) => order.status === 'new' || order.status === 'in_progress').length;
  const activeTokens = tokens.filter((record) => record.status === 'active').length;
  const navCounts: Partial<Record<PlatformView, number>> = {
    pharmacies: tenants.length,
    ...(openOrders ? { orders: openOrders } : {}),
    ...(activeTokens ? { tokens: activeTokens } : {}),
  };
  const summaryCards: Array<{ title: string; value: string | number; hint: string; Icon: typeof Building2; tone: string; onClick: () => void }> = [
    { title: 'Registered tenants', value: overview?.tenants.total ?? '—', hint: 'Pharmacies on the platform', Icon: Building2, tone: 'bg-indigo-50 text-indigo-700', onClick: () => { setPharmacyFilter('all'); navigate('pharmacies'); } },
    { title: 'Active tenants', value: overview?.tenants.active ?? '—', hint: 'Can access their workspace', Icon: ShieldCheck, tone: 'bg-emerald-50 text-emerald-700', onClick: () => { setPharmacyFilter('active'); navigate('pharmacies'); } },
    { title: 'Suspended tenants', value: overview?.tenants.suspended ?? '—', hint: 'Access paused by an admin', Icon: CircleAlert, tone: 'bg-red-50 text-red-700', onClick: () => { setPharmacyFilter('suspended'); navigate('pharmacies'); } },
    { title: 'Owner accounts', value: `${overview?.owners.active ?? 0} active · ${overview?.owners.invited ?? 0} invited`, hint: 'Owner sign-in readiness', Icon: Users, tone: 'bg-sky-50 text-sky-700', onClick: () => { setPharmacyFilter('all'); navigate('pharmacies'); } },
  ];
  const planMix = PLAN_OPTIONS.map((plan) => ({ ...plan, count: planCounts[plan.value] || 0 }));
  const pharmacyStatusOptions: Array<{ id: PharmacyFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: tenants.length },
    { id: 'active', label: 'Active', count: tenants.filter((tenant) => tenant.status === 'active').length },
    { id: 'suspended', label: 'Suspended', count: tenants.filter((tenant) => tenant.status === 'suspended').length },
    { id: 'provisioning', label: 'Provisioning', count: tenants.filter((tenant) => tenant.status === 'provisioning').length },
  ];
  const pharmacySearch = pharmacyQuery.trim().toLowerCase();
  const pharmacySortValue = (tenant: Tenant) => pharmacySort === 'created_at'
    ? new Date(tenant.created_at).getTime()
    : pharmacySort === 'plan_code'
      ? planFor(tenant.plan_code).label.toLowerCase()
      : String(tenant[pharmacySort] || '').toLowerCase();
  const visibleTenants = tenants.filter((tenant) => {
    if (pharmacyFilter !== 'all' && tenant.status !== pharmacyFilter) return false;
    if (!pharmacySearch) return true;
    return [tenant.name, tenant.pharmacy_id, tenant.slug, planFor(tenant.plan_code).value, planFor(tenant.plan_code).label, tenant.owner_email, tenant.owner_display_name, tenant.owner_username]
      .some((value) => String(value || '').toLowerCase().includes(pharmacySearch));
  }).sort((a, b) => {
    const direction = pharmacySortDirection === 'asc' ? 1 : -1;
    const left = pharmacySortValue(a);
    const right = pharmacySortValue(b);
    if (left < right) return -1 * direction;
    if (left > right) return 1 * direction;
    return a.name.localeCompare(b.name);
  });
  const orderCounts: Record<OrderFilter, number> = {
    all: clientOrders.length,
    new: clientOrders.filter((order) => order.status === 'new').length,
    in_progress: clientOrders.filter((order) => order.status === 'in_progress').length,
    completed: clientOrders.filter((order) => order.status === 'completed').length,
    cancelled: clientOrders.filter((order) => order.status === 'cancelled').length,
  };
  const orderFilterOptions: Array<{ id: OrderFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'new', label: 'New' },
    { id: 'in_progress', label: 'In progress' },
    { id: 'completed', label: 'Completed' },
    { id: 'cancelled', label: 'Cancelled' },
  ];
  const visibleOrders = clientOrders.filter((order) => orderFilter === 'all' || order.status === orderFilter);
  const suspendedCount = tenants.filter((tenant) => tenant.status === 'suspended').length;
  const ownersAwaitingCount = tenants.filter((tenant) => tenant.owner_status !== 'active').length;
  const recentActivity = overview?.activity || [];
  const activitySearch = activityQuery.trim().toLowerCase();
  const visibleActivity = activityRecords.filter((item) => (
    (activityCategory === 'all' || activityCategoryOf(item.action) === activityCategory)
    && (!activitySearch || item.action.toLowerCase().includes(activitySearch))
  ));
  const clearActivityFilters = () => { setActivityQuery(''); setActivityCategory('all'); };
  const deleteActivity = async (mode: 'shown' | 'all') => {
    const ids = visibleActivity.map((item) => item.id);
    if (mode === 'shown' && !ids.length) return;
    if (!window.confirm(mode === 'all'
      ? 'Delete all activity records? Platform settings, client orders and subscription reminders are kept because the system still needs them.'
      : `Delete the ${ids.length} activity record${ids.length === 1 ? '' : 's'} currently shown? This cannot be undone.`)) return;
    setDeletingActivity(true); setError(''); setNotice('');
    try {
      const result = await request<{ deleted: number; kept: number }>(
        '/api/platform/activity', token, mode === 'all' ? { all: true } : { ids }, 'DELETE',
      );
      setNotice(`${result.deleted} activity record${result.deleted === 1 ? '' : 's'} deleted${result.kept ? `; ${result.kept} protected record${result.kept === 1 ? '' : 's'} kept` : ''}.`);
      await load(token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setDeletingActivity(false); }
  };
  const attentionItems = [
    { key: 'suspended', label: 'Suspended pharmacies', detail: 'Paused accounts.', count: suspendedCount, tone: 'bg-red-50 text-red-700', onClick: () => { setPharmacyFilter('suspended'); navigate('pharmacies'); } },
    { key: 'owners', label: 'Owners not active', detail: 'Need invite or activation.', count: ownersAwaitingCount, tone: 'bg-amber-50 text-amber-700', onClick: () => { setPharmacyFilter('all'); navigate('pharmacies'); } },
    { key: 'orders', label: 'Open client orders', detail: 'New or in-progress requests.', count: openOrders, tone: 'bg-sky-50 text-sky-700', onClick: () => { setOrderFilter('all'); navigate('orders'); } },
  ];

  return (
    <div className="min-h-screen bg-[radial-gradient(1200px_520px_at_100%_-10%,rgba(139,92,246,0.14),transparent_60%),radial-gradient(900px_440px_at_0%_0%,rgba(99,102,241,0.10),transparent_55%),#f6f4fc] text-slate-900">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col overflow-hidden bg-[linear-gradient(180deg,#08071a_0%,#171034_48%,#28124c_100%)] text-indigo-100 shadow-[18px_0_50px_-30px_rgba(30,27,75,0.85)] lg:flex">
        <div className="relative flex h-16 shrink-0 items-center gap-3 border-b border-white/10 px-5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-300 via-fuchsia-500 to-indigo-500 text-white shadow-sm"><ShieldCheck size={18} /></span>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold tracking-tight text-white">Pharmacy platform</div>
            <div className="text-[11px] uppercase tracking-[0.2em] text-indigo-200/60">Control plane</div>
          </div>
        </div>
        <nav aria-label="Platform sections" className="flex-1 overflow-y-auto px-3 py-5">
          <div className="space-y-6">
            {NAV_GROUPS.map((group) => (
              <div key={group.label}>
                <div className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-indigo-200/45">{group.label}</div>
                <div className="space-y-1">
                  {group.items.map((item) => (
                    <PlatformNavButton key={item.id} item={item} active={view === item.id} count={navCounts[item.id]} onSelect={() => navigate(item.id)} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </nav>
        <div className="shrink-0 border-t border-white/10 p-4">
          <div className="rounded-2xl border border-white/10 bg-white/[0.07] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500 to-amber-400 text-sm font-bold text-white">{adminEmail.slice(0, 1).toUpperCase()}</span>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-white" title={adminEmail}>{adminEmail}</div>
                <div className="text-[11px] text-indigo-200/60">Platform administrator</div>
              </div>
            </div>
            <button type="button" onClick={() => void signOut()} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10 hover:text-white">
              <LogOut size={14} />Sign out
            </button>
          </div>
        </div>
      </aside>

      <div className="min-w-0 lg:pl-64">
        <header className="sticky top-0 z-30 border-b border-indigo-100/70 bg-[#f6f4fc]/85 backdrop-blur-xl">
          <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-300 via-fuchsia-500 to-indigo-500 text-white shadow-sm lg:hidden"><ShieldCheck size={17} /></span>
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-2 text-sm">
                  <span className="hidden text-slate-500 sm:inline">Platform control</span>
                  <span className="hidden text-slate-300 sm:inline">/</span>
                  <span className="truncate font-semibold text-slate-900">{VIEW_TITLES[view]}</span>
                </div>
                <div className="truncate text-xs text-slate-500">Signed in as {adminEmail}</div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button type="button" onClick={() => void refreshDashboard()} disabled={loading} className={secondaryButtonClass} aria-label="Refresh dashboard data">
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /><span className="hidden sm:inline">Refresh</span>
              </button>
              <button type="button" onClick={() => void signOut()} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 lg:hidden" aria-label="Sign out">
                <LogOut size={14} /><span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          </div>
          <nav aria-label="Platform sections" className="flex gap-1 overflow-x-auto border-t border-slate-100 px-3 py-2 lg:hidden">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              const count = navCounts[item.id];
              return (
                <button key={item.id} type="button" aria-current={active ? 'page' : undefined} onClick={() => navigate(item.id)} className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${active ? 'bg-gradient-to-r from-indigo-600 to-fuchsia-600 text-white shadow-sm' : 'text-slate-600 hover:bg-indigo-50 hover:text-indigo-900'}`}>
                  <Icon size={14} />{item.label}
                  {count !== undefined && <span className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'}`}>{count}</span>}
                </button>
              );
            })}
          </nav>
        </header>

        <main className="mx-auto w-full max-w-[1440px] px-4 py-4 sm:px-6 lg:px-8 lg:py-6">
          {error && <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800"><span className="flex items-start gap-2"><CircleAlert size={17} className="mt-0.5 shrink-0" />{error}</span><button type="button" onClick={() => setError('')} className="shrink-0 text-xs font-medium underline underline-offset-2">Dismiss</button></div>}
          {notice && <div role="status" className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50 p-3.5 text-sm text-indigo-900"><span className="flex items-start gap-2"><CheckCircle2 size={17} className="mt-0.5 shrink-0 text-indigo-700" />{notice}</span><button type="button" onClick={() => setNotice('')} className="shrink-0 text-xs font-medium underline underline-offset-2">Dismiss</button></div>}

          {view === 'overview' && (
            <div>
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-fuchsia-600">Platform overview</p>
                  <h1 className="mt-1.5 text-[1.7rem] font-extrabold tracking-[-0.03em] text-[#17123a] sm:text-[2rem]">Overview</h1>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Manage pharmacies, owner access, client orders and platform releases from one place.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={secondaryButtonClass} onClick={() => navigate('orders')}><ClipboardList size={14} />Client orders</button>
                  <button type="button" className={buttonClass} onClick={openTenantForm}><Plus size={16} />Register pharmacy</button>
                </div>
              </div>

              <div className="mb-4 flex items-start gap-2.5 rounded-2xl border border-indigo-200/80 bg-indigo-50/60 p-3.5 text-xs leading-5 text-indigo-950 sm:text-sm">
                <ShieldCheck size={18} className="mt-0.5 shrink-0 text-indigo-700" />
                <p><strong>Admin control panel.</strong> Manage pharmacies, owners, tokens, and client orders. Owners use <code className="rounded bg-indigo-100/80 px-1 py-0.5 font-mono text-[12px]">/tenant</code> for their workspace.</p>
              </div>

              <section className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Platform summary">
                {summaryCards.map(({ title, value, hint, Icon, tone, onClick }) => (
                  <button key={title} type="button" onClick={onClick} className="group rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-sm transition hover:border-indigo-300 hover:shadow-md">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</div>
                        <div className="mt-2 text-2xl font-bold tracking-tight text-slate-950">{value}</div>
                      </div>
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone}`}><Icon size={19} /></span>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>{hint}</span>
                      <ArrowRight size={14} className="shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-indigo-600" />
                    </div>
                  </button>
                ))}
              </section>
              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
                <div className="space-y-4">
                  <details open className="group rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                    <summary className="flex cursor-pointer list-none items-start justify-between gap-3 [&::-webkit-details-marker]:hidden">
                      <div>
                        <h2 className="text-base font-bold tracking-tight text-slate-950">Needs attention</h2>
                        <p className="mt-0.5 text-xs text-slate-500">Quick follow-ups.</p>
                      </div>
                      <span className="flex items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">{attentionItems.filter((item) => item.count > 0).length} open</span>
                        <ChevronDown size={16} className="mt-0.5 text-slate-400 transition-transform group-open:rotate-180" />
                      </span>
                    </summary>
                    <div className="mt-4 space-y-2">
                      {attentionItems.map((item) => (
                        <button key={item.key} type="button" onClick={item.onClick} disabled={item.count === 0} className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3 text-left transition enabled:hover:border-indigo-300 enabled:hover:bg-indigo-50/30 disabled:cursor-default disabled:border-slate-100 disabled:bg-slate-50/50">
                          <span className="flex min-w-0 items-center gap-3">
                            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold ${item.count > 0 ? item.tone : 'bg-slate-100 text-slate-400'}`}>{item.count}</span>
                            <span className="min-w-0">
                              <span className="block text-sm font-semibold text-slate-900">{item.label}</span>
                              <span className="block text-xs text-slate-500">{item.detail}</span>
                            </span>
                          </span>
                          <ArrowRight size={15} className={`shrink-0 ${item.count > 0 ? 'text-slate-400' : 'text-slate-200'}`} />
                        </button>
                      ))}
                      {attentionItems.every((item) => item.count === 0) && <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500">All clear.</p>}
                    </div>
                  </details>

                  <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div>
                        <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-slate-950"><Activity size={17} className="text-indigo-700" />Recent control activity</h2>
                        <p className="mt-0.5 text-xs text-slate-500">Latest changes recorded in the control plane.</p>
                      </div>
                      <button type="button" onClick={() => navigate('activity')} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900">View all<ArrowRight size={13} /></button>
                    </div>
                    {recentActivity.length ? (
                      <ul className="divide-y divide-slate-100">
                        {recentActivity.slice(0, 6).map((item) => (
                          <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm">
                            <span className="font-medium text-slate-700">{label(item.action)}</span>
                            <time className="shrink-0 text-xs text-slate-500">{new Date(item.created_at).toLocaleString()}</time>
                          </li>
                        ))}
                      </ul>
                    ) : <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-sm text-slate-500">No platform activity recorded yet.</p>}
                  </section>
                </div>

                <div className="space-y-4">
                  <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                    <button type="button" onClick={() => setShowStatus((v) => !v)} className="flex w-full items-start justify-between gap-3 text-left">
                      <div>
                        <h2 className="text-base font-bold tracking-tight text-slate-950">Platform status</h2>
                        <p className="mt-0.5 text-xs text-slate-500">Services and deployment.</p>
                      </div>
                      <span className="flex items-center gap-2">
                        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${overview ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200'}`}><span className={`h-1.5 w-1.5 rounded-full ${overview ? 'bg-emerald-500' : 'bg-slate-400'}`} />{overview ? 'Operational' : 'Checking'}</span>
                        <ChevronDown size={16} className={`text-slate-400 transition-transform ${showStatus ? 'rotate-180' : ''}`} />
                      </span>
                    </button>
                    {showStatus && (
                      <>
                        <dl className="mt-4 divide-y divide-slate-100 text-sm">
                          <div className="flex items-center justify-between gap-3 py-3">
                            <dt className="flex items-center gap-2 text-slate-600"><Database size={15} className="text-slate-400" />Database</dt>
                            <dd className={`font-semibold ${overview ? 'text-emerald-700' : 'text-slate-500'}`}>{overview ? 'Connected' : 'Checking…'}</dd>
                          </div>
                          <div className="flex items-center justify-between gap-3 py-3">
                            <dt className="flex items-center gap-2 text-slate-600"><Mail size={15} className="text-slate-400" />Email</dt>
                            <dd className={`font-semibold ${overview?.emailNotifications === false ? 'text-amber-700' : overview ? 'text-emerald-700' : 'text-slate-500'}`}>{overview ? (overview.emailNotifications === false ? 'Not configured' : 'Configured') : 'Checking…'}</dd>
                          </div>
                          <div className="flex items-center justify-between gap-3 py-3">
                            <dt className="flex items-center gap-2 text-slate-600"><Rocket size={15} className="text-slate-400" />Release</dt>
                            <dd className="text-right font-mono text-xs font-semibold text-slate-800">{release?.baseVersion || release?.version || 'Checking…'}</dd>
                          </div>
                          <div className="flex items-center justify-between gap-3 py-3">
                            <dt className="flex items-center gap-2 text-slate-600"><Link2 size={15} className="text-slate-400" />Deploy hook</dt>
                            <dd className={`font-semibold ${release?.deployHookConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>{release ? (release.deployHookConfigured ? 'Connected' : 'Not connected') : 'Checking…'}</dd>
                          </div>
                        </dl>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button type="button" onClick={() => navigate('releases')} className={secondaryButtonClass}><Rocket size={14} />Releases</button>
                          <button type="button" onClick={() => navigate('performance')} className={secondaryButtonClass}><Server size={14} />Performance</button>
                        </div>
                      </>
                    )}
                  </section>

                  <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                    <button type="button" onClick={() => setShowReminders((v) => !v)} className="flex w-full items-start justify-between gap-3 text-left">
                      <div>
                        <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-slate-950"><CalendarDays size={17} className="text-indigo-700" />Subscription reminders</h2>
                        <p className="mt-0.5 text-xs text-slate-500">Email owners before expiry (7/3/1 days).</p>
                      </div>
                      <span className="flex items-center gap-2">
                        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${autoSuspend ? 'bg-indigo-50 text-indigo-700 ring-indigo-200' : 'bg-slate-100 text-slate-600 ring-slate-200'}`}>{autoSuspend ? 'Auto-suspend on' : 'Manual'}</span>
                        <ChevronDown size={16} className={`text-slate-400 transition-transform ${showReminders ? 'rotate-180' : ''}`} />
                      </span>
                    </button>
                    {showReminders && (
                      <div className="mt-4">
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900">Auto-suspend on expiry</div>
                            <p className="mt-0.5 text-xs leading-5 text-slate-500">When on, expired tenants are signed out and blocked.</p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={autoSuspend}
                            aria-label="Suspend pharmacies automatically when their subscription expires"
                            disabled={savingAutoSuspend}
                            onClick={() => void updateAutoSuspend(!autoSuspend)}
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-indigo-300 focus:ring-offset-2 disabled:opacity-60 ${autoSuspend ? 'bg-indigo-600' : 'bg-slate-300'}`}
                          >
                            <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${autoSuspend ? 'translate-x-5' : 'translate-x-0.5'}`} />
                          </button>
                        </div>
                        <p className="mt-2 text-[11px] leading-5 text-slate-500">Sent once per expiry date while the server is running.</p>
                      </div>
                    )}
                  </section>

                  <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                    <div className="mb-4 flex items-start justify-between gap-3">
                      <div>
                        <h2 className="text-base font-bold tracking-tight text-slate-950">Package mix</h2>
                        <p className="mt-0.5 text-xs text-slate-500">Pharmacies by assigned package.</p>
                      </div>
                      <button type="button" onClick={() => { setPharmacyFilter('all'); navigate('pharmacies'); }} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900">View pharmacies<ArrowRight size={13} /></button>
                    </div>
                    {tenants.length ? (
                      <div className="space-y-3">
                        {planMix.map((plan) => (
                          <div key={plan.value}>
                            <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-slate-700">{plan.label}</span>
                              <span className="tabular-nums text-slate-500">{plan.count} {plan.count === 1 ? 'pharmacy' : 'pharmacies'}</span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-indigo-500" style={{ width: `${tenants.length ? (plan.count / tenants.length) * 100 : 0}%` }} /></div>
                          </div>
                        ))}
                      </div>
                    ) : <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500">Register the first pharmacy to see its package mix here.</p>}
                    <p className="mt-4 text-[11px] leading-5 text-slate-500">Plan and subscription values are descriptive metadata; no payment processor is connected and package limits are not enforced.</p>
                  </section>
                </div>
              </div>
            </div>
          )}
          {view === 'pharmacies' && (
            <div>
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-fuchsia-600">Tenant management</p>
                  <h1 className="mt-1.5 text-[1.7rem] font-extrabold tracking-[-0.03em] text-[#17123a] sm:text-[2rem]">Pharmacies</h1>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Register pharmacies, review package coverage, invite owners and manage subscription access.</p>
                </div>
                <button type="button" className={buttonClass} onClick={openTenantForm}><Plus size={16} />Register pharmacy</button>
              </div>

              <section className="mb-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center gap-3">
                  <SearchInput value={pharmacyQuery} onChange={setPharmacyQuery} placeholder="Search pharmacies, IDs, packages or owners" className="min-w-[220px] flex-1" />
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter pharmacies by status">
                    {pharmacyStatusOptions.map((option) => (
                      <button key={option.id} type="button" aria-pressed={pharmacyFilter === option.id} onClick={() => setPharmacyFilter(option.id)} className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${pharmacyFilter === option.id ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'}`}>
                        {option.label}
                        <span className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${pharmacyFilter === option.id ? 'bg-white/20 text-white' : 'bg-white text-slate-500'}`}>{option.count}</span>
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select aria-label="Sort pharmacies by" value={pharmacySort} onChange={(event) => setPharmacySort(event.currentTarget.value as PharmacySort)} className={`${fieldClass} w-auto`}>
                      <option value="created_at">Date created</option>
                      <option value="name">Name</option>
                      <option value="pharmacy_id">Pharmacy ID</option>
                      <option value="status">Status</option>
                      <option value="plan_code">Package</option>
                    </select>
                    <button type="button" onClick={() => setPharmacySortDirection((direction) => direction === 'asc' ? 'desc' : 'asc')} className={secondaryButtonClass} aria-label={`Sort ${pharmacySortDirection === 'asc' ? 'descending' : 'ascending'}`}>
                      {pharmacySortDirection === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
                      {pharmacySortDirection === 'asc' ? 'Ascending' : 'Descending'}
                    </button>
                  </div>
                </div>
              </section>

              <details className="group mb-4 rounded-2xl border border-slate-200/80 bg-white shadow-sm">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden sm:px-5">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700"><Layers size={17} /></span>
                    <div>
                      <h2 className="text-sm font-bold text-slate-950">What each package covers</h2>
                      <p className="mt-0.5 text-xs text-slate-500">Start with Trial, then unlock every feature with Complete.</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="hidden rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-500 md:inline">Coverage guide only — billing and limits are not enforced yet</span>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700">View guide<ChevronDown size={15} className="transition-transform group-open:rotate-180" /></span>
                  </div>
                </summary>
                <div className="border-t border-slate-100 p-4 sm:p-5">
                  <p className="mb-4 text-xs text-slate-500 md:hidden">Coverage guide only — billing and limits are not enforced yet</p>
                  <div className="grid gap-3 md:grid-cols-2">
                    {PLAN_OPTIONS.map((plan) => {
                      const inUse = planCounts[plan.value] || 0;
                      return (
                        <article key={plan.value} className={`flex flex-col rounded-xl border border-slate-200 border-t-4 bg-white p-3.5 shadow-sm ${plan.accent} ${inUse ? 'ring-2 ring-indigo-200 ring-offset-1' : ''}`}>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-sm font-bold text-slate-900">{plan.label}</h3>
                            <div className="flex flex-col items-end gap-1">
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${plan.badge}`}>Plan</span>
                              {inUse > 0 && <span className="text-[10px] font-semibold text-indigo-700">{inUse} {inUse === 1 ? 'pharmacy' : 'pharmacies'}</span>}
                            </div>
                          </div>
                          <p className="mt-1.5 min-h-[2.5rem] text-xs leading-5 text-slate-500">{plan.tagline}</p>
                          <ul className="mt-3 space-y-1.5">
                            {plan.covers.map((item) => (
                              <li key={item} className={`${planCoverageClass} text-xs leading-4 text-slate-700`}>
                                <Check size={13} className="mt-0.5 shrink-0 text-indigo-600" />
                                <span>{item}</span>
                              </li>
                            ))}
                          </ul>
                        </article>
                      );
                    })}
                  </div>
                </div>
              </details>

              {!tenants.length ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center">
                  <Building2 size={24} className="mx-auto text-slate-300" />
                  <h3 className="mt-3 text-sm font-semibold text-slate-900">{loading ? 'Loading pharmacies…' : 'No pharmacies registered yet'}</h3>
                  {!loading && <p className="mt-1 text-sm text-slate-500">Register the first pharmacy to configure its package and invite its owner.</p>}
                  {!loading && <button type="button" className={`${buttonClass} mt-4`} onClick={openTenantForm}><Plus size={16} />Register pharmacy</button>}
                </div>
              ) : !visibleTenants.length ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center">
                  <h3 className="text-sm font-semibold text-slate-900">No pharmacies match these filters</h3>
                  <p className="mt-1 text-sm text-slate-500">Try a different search term or reset the status filter.</p>
                  <button type="button" className={`${secondaryButtonClass} mt-4`} onClick={() => { setPharmacyQuery(''); setPharmacyFilter('all'); }}>Clear filters</button>
                </div>
              ) : (
                <>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-slate-500">Showing {visibleTenants.length} of {tenants.length} {tenants.length === 1 ? 'pharmacy' : 'pharmacies'}{pharmacySearch || pharmacyFilter !== 'all' ? ' matching your filters' : ''}.</p>
                    <div className="flex items-center gap-1.5">
                      <button type="button" className={secondaryButtonClass} onClick={() => setExpandedPharmacyIds(visibleTenants.map((tenant) => tenant.id))}>Expand all</button>
                      <button type="button" className={secondaryButtonClass} onClick={() => setExpandedPharmacyIds([])}>Collapse all</button>
                    </div>
                  </div>
                  <div className="space-y-4">
                    {visibleTenants.map((tenant, index) => {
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
                        <article key={tenant.id} className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm transition hover:border-slate-300 hover:shadow-md">
                          <button type="button" aria-expanded={expandedPharmacyIds.includes(tenant.id)} onClick={() => togglePharmacyExpanded(tenant.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50">
                            <span className="w-5 shrink-0 text-right text-[11px] font-semibold tabular-nums text-slate-400">{index + 1}</span>
                            <ChevronDown size={15} className={`shrink-0 text-slate-400 transition-transform ${expandedPharmacyIds.includes(tenant.id) ? 'rotate-180' : ''}`} />
                            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${tenant.status === 'active' ? 'bg-indigo-50 text-indigo-700' : tenant.status === 'suspended' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}><Building2 size={16} /></span>
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="truncate text-sm font-bold text-slate-950">{tenant.name}</span>
                                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${statusClass}`}>{label(tenant.status)}</span>
                                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${plan.badge}`}>{plan.label}</span>
                              </span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                                <span className="font-mono">{tenant.pharmacy_id}</span>
                                <span className="truncate">{tenant.owner_display_name || tenant.owner_email || 'No owner invited'}</span>
                                <span>{subscriptionStatusLabel(tenant.subscription_status)}{tenant.subscription_expires_at ? ` · expires ${formatDate(tenant.subscription_expires_at)}` : ''}</span>
                                <span>Created {formatDate(tenant.created_at)}</span>
                              </span>
                            </span>
                          </button>
                          {expandedPharmacyIds.includes(tenant.id) && (<>
                          <div className="flex flex-wrap items-start justify-between gap-3 border-t border-slate-100 p-4 sm:p-5">
                            <div className="flex min-w-0 items-start gap-3.5">
                              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tenant.status === 'active' ? 'bg-indigo-50 text-indigo-700' : tenant.status === 'suspended' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}><Building2 size={20} /></span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h3 className="text-lg font-bold tracking-tight text-slate-950">{tenant.name}</h3>
                                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${statusClass}`}>{label(tenant.status)}</span>
                                </div>
                                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                  <button type="button" title="Copy pharmacy ID" onClick={() => void copyValue(tenant.pharmacy_id, `id:${tenant.id}`, 'Pharmacy ID copied to clipboard.')} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono font-medium text-slate-700 shadow-sm transition hover:bg-slate-50">
                                    {tenant.pharmacy_id}
                                    {copiedKey === `id:${tenant.id}` ? <Check size={12} className="text-indigo-600" /> : <Copy size={12} className="text-slate-400" />}
                                  </button>
                                  <span className="rounded-md bg-slate-100 px-2 py-1 font-medium text-slate-600">{tenant.slug}</span>
                                  <span>Created {formatDate(tenant.created_at)}</span>
                                </div>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {ownerNeedsInvite && (
                                <button className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 px-3 py-2 text-xs font-semibold text-white shadow-[0_10px_24px_-14px_rgba(109,40,217,0.9)] transition hover:from-indigo-500 hover:via-violet-500 hover:to-fuchsia-500" onClick={() => openInvite(tenant)}>
                                  {invited ? <RefreshCw size={14} /> : <Mail size={14} />}
                                  {invited ? 'Reinvite owner' : 'Email owner invite'}
                                </button>
                              )}
                              <button className={secondaryButtonClass} onClick={() => void openTenantData(tenant)}><Database size={14} />View data</button>
                              <button className={secondaryButtonClass} onClick={() => { setTokenError(''); setIssuedToken(null); setTokenTenant(tenant); }}><KeyRound size={14} />New token</button>
                              <button
                                className={`${secondaryButtonClass} ${tenant.status === 'active' ? 'border-red-200 text-red-700 hover:border-red-300 hover:bg-red-50' : 'border-indigo-200 text-indigo-800 hover:border-indigo-300 hover:bg-indigo-50'}`}
                                onClick={() => void setStatus(tenant)}
                              >
                                {tenant.status === 'active' ? <Ban size={14} /> : <PlayCircle size={14} />}
                                {tenant.status === 'active' ? 'Suspend' : 'Activate'}
                              </button>
                              {tenant.status === 'suspended' && (
                                <button
                                  className={`${secondaryButtonClass} border-red-200 text-red-700 hover:border-red-300 hover:bg-red-50`}
                                  onClick={() => void deleteTenant(tenant)}
                                  disabled={deletingTenantId === tenant.id}
                                >
                                  <Trash2 size={14} />
                                  {deletingTenantId === tenant.id ? 'Deleting...' : 'Delete'}
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="grid gap-3 border-t border-slate-100 bg-slate-50/50 p-4 sm:p-5 lg:grid-cols-2">
                            <div className="rounded-xl border border-slate-200 bg-white p-4">
                              <div className="flex items-center justify-between gap-2">
                                <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500"><UserRound size={14} />Owner account</h4>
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
                                <p className="mt-3 text-sm leading-6 text-slate-500">No owner has been invited yet. Use <strong className="font-medium text-slate-700">Email owner invite</strong> above to send the pharmacy ID and activation link.</p>
                              )}
                            </div>

                            <div className="rounded-xl border border-slate-200 bg-white p-4">
                              <div className="flex items-center justify-between gap-2">
                                <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500"><Layers size={14} />Package &amp; subscription</h4>
                                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${plan.badge}`}>{plan.label}</span>
                              </div>
                              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                                <span>Subscription <strong className="font-semibold text-slate-800">{subscriptionStatusLabel(tenant.subscription_status)}</strong></span>
                                {tenant.subscription_period && <span>Renewal <strong className="font-semibold text-slate-800">{subscriptionPeriodLabel(tenant.subscription_period)}</strong></span>}
                                <span>Expires <strong className="font-semibold text-slate-800">{formatDate(tenant.subscription_expires_at)}</strong></span>
                              </div>
                              <p className="mt-2 text-xs leading-5 text-slate-500">{plan.tagline}</p>
                              <div className="mt-3 flex flex-wrap gap-1.5">
                                {plan.covers.map((item) => <span key={item} className="rounded-md bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600 ring-1 ring-inset ring-slate-200">{item}</span>)}
                              </div>
                            </div>
                          </div>

                          {(inviteNotice?.tenantId === tenant.id || planNotice?.tenantId === tenant.id) && (
                            <div className="space-y-3 border-t border-slate-100 px-4 py-3 sm:px-5">
                              {inviteNotice?.tenantId === tenant.id && (
                                <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50 p-3.5 text-sm text-indigo-950">
                                  <span className="flex items-start gap-2">
                                    <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-indigo-700" />
                                    <span><strong>{inviteNotice.reinvited ? 'New invitation sent' : 'Invitation sent'}</strong> to {inviteNotice.email}. It includes the pharmacy ID and a new one-time activation link valid for {inviteNotice.expiresInDays} days.</span>
                                  </span>
                                  <button type="button" className="shrink-0 text-xs font-semibold underline underline-offset-2" onClick={() => setInviteNotice(null)}>Dismiss</button>
                                </div>
                              )}
                              {planNotice?.tenantId === tenant.id && (
                                <div role="status" className={`rounded-xl border p-3 text-sm ${planNotice.kind === 'success' ? 'border-indigo-200 bg-indigo-50 text-indigo-900' : 'border-red-200 bg-red-50 text-red-800'}`}>{planNotice.message}</div>
                              )}
                            </div>
                          )}

                          <div className="border-t border-slate-100 p-4 sm:p-5">
                            <details className="group rounded-xl border border-slate-200 bg-white shadow-sm">
                              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
                                <div>
                                  <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Layers size={15} className="text-indigo-700" />Package &amp; subscription settings</h4>
                                  <p className="mt-0.5 text-xs text-slate-500">Current: {plan.label} · {subscriptionStatusLabel(tenant.subscription_status)}{tenant.subscription_period ? ` · ${subscriptionPeriodLabel(tenant.subscription_period)}` : ''} · Expires {formatDate(tenant.subscription_expires_at)}</p>
                                </div>
                                <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-600 group-open:bg-indigo-50 group-open:text-indigo-800">Edit<ChevronDown size={14} className="transition-transform group-open:rotate-180" /></span>
                              </summary>
                              <PlanSettingsForm
                                key={`${tenant.id}-${tenant.plan_code}-${tenant.subscription_status}-${tenant.subscription_period || ''}-${tenant.subscription_expires_at || ''}`}
                                tenant={tenant}
                                saving={savingPlanTenantId === tenant.id}
                                onSubmit={savePlan}
                              />
                            </details>
                            <TenantAdminDetails tenant={tenant} token={token} />
                          </div>
                          </>
                          )}
                        </article>
                      );
                    })}
                  </div>
                  <p className="mt-5 text-xs leading-5 text-slate-500">Reinviting replaces the previous activation link immediately. New subscription tokens are shown once after creation. Suspending a tenant signs out its owner sessions.</p>
                </>
              )}
            </div>
          )}
          {view === 'orders' && (
            <div>
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-fuchsia-600">Nayotec Solutions · URS intake</p>
                  <h1 className="mt-1.5 text-[1.7rem] font-extrabold tracking-[-0.03em] text-[#17123a] sm:text-[2rem]">Client orders</h1>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Orders arrive by email from the client intake form. Follow each order here from new to completed.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">{clientOrders.length} order{clientOrders.length === 1 ? '' : 's'} · {openOrders} open</span>
                  <button type="button" className={secondaryButtonClass} onClick={() => void createUrsLink()} disabled={creatingUrsLink}>
                    {creatingUrsLink ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}{creatingUrsLink ? 'Creating…' : 'Client form link'}
                  </button>
                </div>
              </div>

              <section className="mb-4 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700"><Mail size={17} /></span>
                    <div>
                      <h2 className="text-base font-bold tracking-tight text-slate-950">Share the client intake form</h2>
                      <p className="mt-0.5 max-w-2xl text-sm leading-6 text-slate-500">Create a one-time form link or email it to a client. You can optionally fix the priority and needed-by date for them.</p>
                    </div>
                  </div>
                  <button type="button" aria-expanded={intakeOpen} aria-controls="client-intake-form" onClick={() => setIntakeOpen((open) => !open)} className={secondaryButtonClass}>
                    {intakeOpen ? 'Collapse' : 'Expand'}<ChevronDown size={14} className={`transition-transform ${intakeOpen ? 'rotate-180' : ''}`} />
                  </button>
                </div>
                {intakeOpen && (
                <div id="client-intake-form" className="border-t border-slate-100 px-4 pb-4 pt-4 sm:px-5 sm:pb-5">
                <form onSubmit={emailUrsLink} className="grid gap-3 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)_minmax(0,1fr)_auto] lg:items-end">
                  <div className="min-w-0">
                    <label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="urs-email-to">Email the URS form to a client</label>
                    <input id="urs-email-to" name="clientEmail" type="email" required maxLength={254} className={fieldClass} placeholder="client@example.com" />
                  </div>
                  <div className="min-w-0">
                    <label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="urs-email-name">Client name (optional)</label>
                    <input id="urs-email-name" name="clientName" maxLength={120} className={fieldClass} placeholder="Client name" />
                  </div>
                  <div className="min-w-0">
                    <label className="mb-1 block text-xs font-semibold text-slate-600" htmlFor="urs-email-priority">Fix priority level (optional)</label>
                    <select id="urs-email-priority" name="priority" defaultValue="" className={fieldClass}>
                      <option value="">Client chooses</option>
                      {URS_PRIORITIES.map((priority) => <option key={priority.value} value={priority.value}>{priority.label} - {priority.timeline.toLowerCase()}</option>)}
                    </select>
                  </div>
                  <button type="submit" className={`${secondaryButtonClass} h-[38px] px-4`} disabled={sendingUrsLink}>
                    {sendingUrsLink ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}{sendingUrsLink ? 'Sending…' : 'Email form link'}
                  </button>
                </form>
                {overview && overview.emailNotifications === false && (
                  <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">Email is not configured on the server, so form links and new-order alerts cannot be sent. Set BREVO_API_KEY and BREVO_FROM (or the Resend settings) on Render.</p>
                )}
                {ursNotice && <div role={ursNotice.kind === 'error' ? 'alert' : 'status'} className={`mt-3 rounded-lg border px-3 py-2 text-xs ${ursNotice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-indigo-200 bg-indigo-50 text-indigo-900'}`}>{ursNotice.message}</div>}
                {ursLink && (
                  <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/70 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-indigo-950">Client URS form link (works once)</div>
                        <a className="mt-1 block break-all text-xs font-medium text-indigo-800 underline underline-offset-2" href={ursLink.url} target="_blank" rel="noreferrer">{ursLink.url}</a>
                        <div className="mt-1 text-[11px] leading-5 text-indigo-700">{ursLink.emailedTo ? `Emailed to ${ursLink.emailedTo}. ` : ''}{ursLink.fixedPriority ? `Priority fixed to ${label(ursLink.fixedPriority)}${ursLink.fixedNeededBy ? ` (needed by ${formatDay(ursLink.fixedNeededBy)})` : ''}. ` : ''}Expires {new Date(ursLink.expiresAt).toLocaleString()}. Copy it now; it cannot be shown again after you leave this page.</div>
                      </div>
                      <button type="button" className={secondaryButtonClass} onClick={() => void copyValue(ursLink.url, 'urs-link', 'Client form link copied to clipboard.')}>{copiedKey === 'urs-link' ? <Check size={14} className="text-indigo-600" /> : <Copy size={14} />}{copiedKey === 'urs-link' ? 'Copied' : 'Copy link'}</button>
                    </div>
                  </div>
                )}
                </div>
                )}
              </section>

              {orderNotice && (
                <div role={orderNotice.kind === 'error' ? 'alert' : 'status'} className={`mb-4 flex items-start gap-2 rounded-xl border p-3.5 text-sm ${orderNotice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-indigo-200 bg-indigo-50 text-indigo-900'}`}>
                  {orderNotice.kind === 'error' ? <CircleAlert size={16} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={16} className="mt-0.5 shrink-0" />}
                  <span>{orderNotice.message}</span>
                </div>
              )}

              <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold tracking-tight text-slate-950">Order pipeline</h2>
                      <p className="mt-0.5 text-xs text-slate-500">Orders arrive by email from the client intake form. Track each request from intake to completion.</p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter client orders by status">
                    {orderFilterOptions.map((option) => (
                      <button key={option.id} type="button" aria-pressed={orderFilter === option.id} onClick={() => setOrderFilter(option.id)} className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${orderFilter === option.id ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'}`}>
                        {option.label}
                        <span className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${orderFilter === option.id ? 'bg-white/20 text-white' : 'bg-white text-slate-500'}`}>{orderCounts[option.id]}</span>
                      </button>
                    ))}
                  </div>
                  <div className="mt-4 space-y-3">
                    {visibleOrders.map((order) => {
                      const expanded = expandedOrderIds.includes(order.id);
                      const priority = URS_PRIORITIES.find((option) => option.value === order.priority);
                      return (
                      <article key={order.id} className="max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          aria-controls={`order-details-${order.id}`}
                          title={`${order.clientName}${order.service ? ` · ${order.service}` : ''} · Qty ${order.quantity}`}
                          onClick={() => toggleOrderExpanded(order.id)}
                          className="flex w-full max-w-full min-w-0 flex-nowrap items-center gap-2 overflow-hidden px-4 py-3 text-left transition hover:bg-slate-50"
                        >
                          <ChevronDown size={14} className={`shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                          <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${order.status === 'completed' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : order.status === 'cancelled' ? 'bg-slate-100 text-slate-600 ring-slate-200' : order.status === 'in_progress' ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-sky-50 text-sky-700 ring-sky-200'}`}>{label(order.status)}</span>
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900">{order.clientName}{order.organization && <span className="hidden font-normal text-slate-500 sm:inline"> · {order.organization}</span>}</span>
                        </button>
                        {expanded && (
                        <div id={`order-details-${order.id}`} className="border-t border-slate-100 p-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="text-xs text-slate-500">{order.service} · Qty {order.quantity}</div>
                            <select
                              aria-label={`Priority for ${order.clientName}`}
                              title={priority?.timeline}
                              value={order.priority}
                              onChange={(event) => void updateOrderPriority(order, event.target.value)}
                              disabled={updatingOrderId === order.id}
                              className={`cursor-pointer rounded-full border-0 px-2 py-0.5 text-[11px] font-semibold outline-none ring-1 ring-inset ring-transparent transition focus:ring-indigo-300 disabled:opacity-60 ${order.priority === 'urgent' ? 'bg-red-50 text-red-700' : order.priority === 'high' ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-600'}`}
                            >
                              {URS_PRIORITIES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                            {order.email && <a href={`mailto:${order.email}`} className="flex items-center gap-1 hover:text-indigo-700"><Mail size={12} />{order.email}</a>}
                            {order.phone && <a href={`tel:${order.phone}`} className="flex items-center gap-1 hover:text-indigo-700"><Phone size={12} />{order.phone}</a>}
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
                        </div>
                        )}
                      </article>
                      );
                    })}
                    {!visibleOrders.length && <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">{clientOrders.length ? 'No orders match this status filter.' : 'No client orders yet. Share the client intake form above to receive the first one.'}</p>}
                  </div>
              </section>
            </div>
          )}
          {view === 'releases' && (
            <div>
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-fuchsia-600">Update publishing</p>
                  <h1 className="mt-1.5 text-[1.7rem] font-extrabold tracking-[-0.03em] text-[#17123a] sm:text-[2rem]">Releases &amp; publishing</h1>
                  <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-500">Send the latest hosted version to every Pharmacy Manager user. Hosted users are updated by deploying the code on GitHub <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs">main</code>; there is no separate zip upload for the hosted platform.</p>
                </div>
                <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset ${release?.deployHookConfigured ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${release?.deployHookConfigured ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                  {release?.deployHookConfigured ? 'Publish button connected' : 'Deploy hook not connected'}
                </span>
              </div>

              <section className="mb-4 grid gap-3 sm:grid-cols-3" aria-label="Release information">
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Current version</div>
                  <div className="mt-1 break-all font-mono text-sm font-semibold text-slate-900">{release?.baseVersion || release?.version || 'Checking…'}</div>
                  {release?.version && release.version !== release.baseVersion && <div className="mt-1 text-[11px] text-slate-500">Live build: <span className="break-all font-mono">{release.version}</span></div>}
                </div>
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Branch</div>
                  <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900"><GitBranch size={14} className="text-slate-400" />{release?.branch || 'main'}</div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Commit</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">{release?.commit ? release.commit.slice(0, 7) : 'Local / self-hosted'}</div>
                </div>
              </section>

              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
                <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-300 via-fuchsia-500 to-indigo-500 text-white shadow-sm"><Rocket size={18} /></span>
                    <div>
                      <h2 className="text-base font-bold tracking-tight text-slate-950">Publish latest release</h2>
                      <p className="mt-0.5 text-sm leading-6 text-slate-500">Trigger a deployment of the latest code already on GitHub main, or connect the Render deploy hook used by the Publish button.</p>
                    </div>
                  </div>
                  <div className="mt-5 space-y-4">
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
                              <input aria-label="Render deploy hook URL" type="url" value={deployHookInput} onChange={(event) => setDeployHookInput(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50" placeholder="https://api.render.com/deploy/srv-...?key=..." autoComplete="off" spellCheck={false} disabled={connectingHook} required />
                              <button type="submit" className={`${buttonClass} shrink-0`} disabled={connectingHook}>{connectingHook ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />}{connectingHook ? 'Connecting…' : 'Connect deploy hook'}</button>
                            </div>
                          </div>
                        </div>
                      </form>
                    )}
                    {release?.deployHookConfigured && release.deployHookSource === 'platform' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs leading-5 text-indigo-900">
                        <span className="flex items-start gap-1.5"><Link2 size={14} className="mt-0.5 shrink-0 text-indigo-700" /><span>Deploy hook connected from this panel. The URL stays hidden from browsers and is only used to request Render deployments.</span></span>
                        <button type="button" className="font-semibold underline underline-offset-2 disabled:opacity-50" disabled={removingHook} onClick={() => void disconnectDeployHook()}>{removingHook ? 'Removing…' : 'Disconnect'}</button>
                      </div>
                    )}
                    {release?.deployHookConfigured && release.deployHookSource === 'env' && (
                      <p className="text-xs leading-5 text-slate-500">Deploy hook connected from the server environment (<code className="font-mono">RENDER_DEPLOY_HOOK_URL</code>).</p>
                    )}
                    {hookNotice && (
                      <div role={hookNotice.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm leading-6 ${hookNotice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-indigo-200 bg-indigo-50 text-indigo-950'}`}>
                        {hookNotice.kind === 'error' ? <CircleAlert size={17} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-indigo-700" />}
                        <span>{hookNotice.message}</span>
                      </div>
                    )}
                    {releaseNotice && (
                      <div role={releaseNotice.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm leading-6 ${releaseNotice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-indigo-200 bg-indigo-50 text-indigo-950'}`}>
                        {releaseNotice.kind === 'error' ? <CircleAlert size={17} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-indigo-700" />}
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
                </section>

                <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                  <h2 className="text-base font-bold tracking-tight text-slate-950">How updates reach users</h2>
                  <ol className="mt-4 space-y-4 text-sm leading-6 text-slate-600">
                    <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-indigo-600 to-fuchsia-600 text-xs font-bold text-white">1</span><span><strong className="font-semibold text-slate-900">Release the code.</strong> New code is pushed to the connected GitHub <code className="rounded bg-slate-50 px-1.5 py-0.5 font-mono text-xs ring-1 ring-slate-200">main</code> branch.</span></li>
                    <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-indigo-600 to-fuchsia-600 text-xs font-bold text-white">2</span><span><strong className="font-semibold text-slate-900">Deploy to all users.</strong> Render builds and deploys automatically, or use <strong className="font-semibold text-slate-900">Publish latest release</strong> to redeploy the latest main commit.</span></li>
                    <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-indigo-600 to-fuchsia-600 text-xs font-bold text-white">3</span><span><strong className="font-semibold text-slate-900">Users get the new version.</strong> Every hosted user loads the new deployment; open tabs reload automatically when a new deployment version is detected (after finishing any sale in progress).</span></li>
                  </ol>
                  <p className="mt-5 border-t border-slate-200 pt-4 text-xs leading-5 text-slate-500"><strong className="font-semibold text-slate-700">Local pharmacy computers:</strong> the update .zip installer in Admin Controls, Updates remains separate and installs only on that main computer; hosted users do not download that zip.</p>
                </section>
              </div>
            </div>
          )}
          {view === 'performance' && (() => {
            const fmtBytes = (n: number | null | undefined) => {
              const v = Number(n);
              if (!Number.isFinite(v) || v < 0) return 'n/a';
              const units = ['B', 'KB', 'MB', 'GB', 'TB'];
              let i = 0; let x = v;
              while (x >= 1024 && i < units.length - 1) { x /= 1024; i += 1; }
              return `${x >= 10 || i === 0 ? x.toFixed(0) : x.toFixed(1)} ${units[i]}`;
            };
            const pctColor = (pct: number | null | undefined) => !Number.isFinite(Number(pct)) ? 'bg-slate-300' : Number(pct) >= 80 ? 'bg-rose-500' : Number(pct) >= 50 ? 'bg-amber-500' : 'bg-emerald-500';
            const pctText = (pct: number | null | undefined) => !Number.isFinite(Number(pct)) ? 'text-slate-500' : Number(pct) >= 80 ? 'text-rose-700' : Number(pct) >= 50 ? 'text-amber-700' : 'text-emerald-700';
            const MetricCard = ({ icon, title, used, total, pct, detail, note }: { icon: ReactNode; title: string; used: string; total?: string; pct?: number | null; detail?: string; note?: string }) => (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><span className="text-slate-500">{icon}</span>{title}</div>
                  <span className={`text-xs font-semibold ${pctText(pct)}`}>{Number.isFinite(Number(pct)) ? `${pct}%` : 'n/a'}</span>
                </div>
                <div className="mt-2 text-lg font-bold tracking-tight text-slate-950">{used}{total ? <span className="text-sm font-medium text-slate-400"> / {total}</span> : null}</div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${pctColor(pct)}`} style={{ width: `${Math.max(0, Math.min(100, Number(pct) || 0))}%` }} /></div>
                {detail && <p className="mt-2 text-xs text-slate-500">{detail}</p>}
                {note && <p className="mt-1 text-[11px] leading-4 text-slate-400">{note}</p>}
              </div>
            );
            const s = systemHealth?.service || {};
            const d = systemHealth?.disk || {};
            const db = systemHealth?.db || {};
            const alerts = (systemHealth?.alerts || []) as Array<{ kind: string; message: string }>;
            const threshold = Number(systemHealth?.thresholdPercent || 50);
            return (
              <div>
                <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-fuchsia-600">Hosting health</p>
                    <h1 className="mt-1.5 text-[1.7rem] font-extrabold tracking-[-0.03em] text-[#17123a] sm:text-[2rem]">Performance</h1>
                    <p className="mt-1 text-sm text-slate-500">Track web service, disk, and database usage. Alerts trigger when usage goes above {threshold}%.</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {systemHealth?.checkedAt && <span className="text-xs text-slate-400">Checked {new Date(systemHealth.checkedAt).toLocaleString()}</span>}
                    <button type="button" className={secondaryButtonClass} onClick={() => void loadSystemHealth(true)} disabled={loadingHealth}>
                      <RefreshCw size={14} className={loadingHealth ? 'animate-spin' : ''} />{loadingHealth ? 'Checking...' : 'Refresh & check'}
                    </button>
                  </div>
                </div>

                {healthError && <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"><CircleAlert size={16} className="mt-0.5 shrink-0" />{healthError}</div>}

                {alerts.length > 0 ? (
                  <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
                    <div className="flex items-start gap-2 text-amber-900">
                      <CircleAlert size={16} className="mt-0.5 shrink-0" />
                      <div>
                        <p className="text-sm font-semibold">Usage above {threshold}%</p>
                        <ul className="mt-1 list-disc pl-4 text-sm">{alerts.map((a) => <li key={a.kind}>{a.message}</li>)}</ul>
                        <p className="mt-2 text-xs text-amber-800">
                          {systemHealth?.notification?.sent ? `Email alert sent to ${(systemHealth.notification.recipients || []).join(', ')}.` : systemHealth?.notification?.requested ? `Email alert not sent (${systemHealth.notification.reason || 'unknown reason'}).` : 'Refresh to send an email alert (30 min cooldown).'}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : systemHealth ? (
                  <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">All tracked resources are below {threshold}%.</div>
                ) : null}

                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <MetricCard icon={<Server size={16} />} title="Web service memory" used={fmtBytes(s.rssBytes)} total={Number.isFinite(s.memoryLimitBytes) ? fmtBytes(s.memoryLimitBytes) : undefined} pct={s.memoryUsedPercent} detail={`Uptime ${Math.floor((Number(s.uptimeSeconds) || 0) / 3600)}h ${Math.floor(((Number(s.uptimeSeconds) || 0) % 3600) / 60)}m`} note={Number.isFinite(s.memoryLimitBytes) ? `Limit from WEB_MEMORY_LIMIT_MB (${Math.round(Number(s.memoryLimitBytes) / 1024 / 1024)} MB).` : 'Set WEB_MEMORY_LIMIT_MB for an exact %.'} />
                  <MetricCard icon={<HardDrive size={16} />} title="Disk usage" used={fmtBytes(d.usedBytes)} total={Number.isFinite(d.totalBytes) ? fmtBytes(d.totalBytes) : undefined} pct={d.usedPercent} detail={d.path ? `Path: ${d.path}` : undefined} note={d.note || 'Persistent disk/storage used by the app.'} />
                  <MetricCard icon={<Database size={16} />} title="Database connections" used={String(db.connections ?? 'n/a')} total={Number.isFinite(db.maxConnections) ? String(db.maxConnections) : undefined} pct={db.connectionsPercent} detail={db.name ? `DB: ${db.name}` : undefined} note={db.version ? `Postgres ${db.version}` : db.error || 'Connection usage vs max_connections.'} />
                  <MetricCard icon={<Database size={16} />} title="Database size" used={fmtBytes(db.sizeBytes)} pct={null} detail={db.error ? `Error: ${db.error}` : 'Storage used by the database.'} note="Upgrade plan/storage before the database limit is reached." />
                </div>

                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h2 className="text-sm font-semibold text-slate-900">Email alerts</h2>
                    <ul className="mt-2 space-y-1 text-sm text-slate-600">
                      <li>Automatic checks run on the server every 15 minutes (and when this page is refreshed).</li>
                      <li>If web memory, disk, or DB connections go above {threshold}%, an email alert is sent.</li>
                      <li>Recipients: active platform admins + <span className="font-mono text-xs">PLATFORM_ALERT_EMAIL</span> (Render env, optional).</li>
                      <li>Cooldown: 1 alert per metric every 30 minutes.</li>
                    </ul>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h2 className="text-sm font-semibold text-slate-900">Upgrade / manage hosting</h2>
                    <p className="mt-2 text-sm text-slate-600">Use these Render links to upgrade the plan or check limits.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <a className={secondaryButtonClass} href="https://dashboard.render.com/web/srv-dchqnl1ksfps73a5r37g" target="_blank" rel="noreferrer"><Server size={14} />Web service (upgrade)</a>
                      <a className={secondaryButtonClass} href="https://dashboard.render.com/d/dpg-dchv3hgu01pc73cctg9g-a" target="_blank" rel="noreferrer"><Database size={14} />Database (upgrade)</a>
                    </div>
                    <p className="mt-3 text-xs text-slate-500">On Render, open the service/database → Settings/Plan to change plan size.</p>
                  </div>
                </div>

                <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">Data backups (pharmacy-wise)</h2>
                      <p className="mt-1 text-sm text-slate-600">Automatic JSON exports run every 15 minutes on the server disk, in separate folders per pharmacy.</p>
                      <p className="mt-1 text-xs text-slate-500">Server folder: <span className="font-mono">{backupStatus?.backupDir || '/var/data/platform-backups'}</span></p>
                      {backupStatus?.latest?.exportedAt && <p className="mt-1 text-xs text-slate-500">Last backup: {new Date(backupStatus.latest.exportedAt).toLocaleString()} ({backupStatus.latest.tenantCount ?? 0} pharmacies)</p>}
                      <p className="mt-1 text-xs text-slate-500">Google Drive: {backupStatus?.googleDrive?.enabled ? <span className="font-semibold text-emerald-700">Connected</span> : <span className="font-semibold text-amber-700">Not configured</span>} {backupStatus?.googleDrive?.folderId ? `(folder ${backupStatus.googleDrive.folderId})` : ''}</p>
                      {backupMsg && <p className="mt-2 text-xs text-slate-700">{backupMsg}</p>}
                    </div>
                    <button type="button" className={secondaryButtonClass} onClick={() => void runBackupNow()} disabled={backupBusy}><RefreshCw size={14} className={backupBusy ? 'animate-spin' : ''} />{backupBusy ? 'Backing up...' : 'Run backup now'}</button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <a className={secondaryButtonClass} href="https://dashboard.render.com/web/srv-dchqnl1ksfps73a5r37g" target="_blank" rel="noreferrer"><HardDrive size={14} />Open Render disk/service</a>
                    <a className={secondaryButtonClass} href="https://dashboard.render.com/d/dpg-dchv3hgu01pc73cctg9g-a" target="_blank" rel="noreferrer"><Database size={14} />Open Render database backups</a>
                  </div>
                  <p className="mt-3 text-xs text-amber-700">Stored on Render disk at <span className="font-mono">{backupStatus?.backupDir || '/var/data/platform-backups'}</span>. Copy important backups off-server (e.g. Google Drive) regularly.</p>
                </div>
              </div>
            );
          })()}
          {view === 'tokens' && (
            <div>
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-fuchsia-600">Access control</p>
                  <h1 className="mt-1.5 text-[1.7rem] font-extrabold tracking-[-0.03em] text-[#17123a] sm:text-[2rem]">Subscription tokens</h1>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Issue and revoke per-pharmacy access tokens. Only a token hash is stored; the full token is shown once after creation. Open a pharmacy card to issue a new token.</p>
                </div>
                <button type="button" className={secondaryButtonClass} onClick={() => navigate('pharmacies')}><Building2 size={14} />Open pharmacies</button>
              </div>

              {issuedToken && (
                <div role="status" className="mb-5 rounded-2xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-950 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2"><CheckCircle2 size={16} className="text-indigo-700" /><strong>{issuedToken.label} — {issuedToken.tenantName}</strong></span>
                    <div className="flex items-center gap-2">
                      <button type="button" className="rounded-md border border-indigo-300 bg-white px-2.5 py-1 text-xs font-semibold" onClick={() => void copyValue(issuedToken.token, 'issued-token', 'Subscription token copied to clipboard.')}>{copiedKey === 'issued-token' ? 'Copied' : 'Copy token'}</button>
                      <button type="button" className="text-xs font-medium underline underline-offset-2" onClick={() => setIssuedToken(null)}>Dismiss</button>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-indigo-800">Copy this token now — it will not be shown again.</p>
                  <code className="mt-2 block break-all rounded-lg bg-white px-2.5 py-2 font-mono text-xs ring-1 ring-indigo-200">{issuedToken.token}</code>
                </div>
              )}

              <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
                  <div>
                    <h2 className="text-base font-bold tracking-tight text-slate-950">Issued tokens</h2>
                    <p className="mt-0.5 text-xs text-slate-500">{tokens.length} total · {activeTokens} active · {tokens.length - activeTokens} revoked</p>
                  </div>
                </div>
                <div className="overflow-x-auto border-t border-slate-100">
                  <table className="w-full min-w-[900px] text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Pharmacy</th><th className="px-4 py-3">Label</th><th className="px-4 py-3">Token</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Expires</th><th className="px-4 py-3">Created</th><th className="px-4 py-3">Actions</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {tokens.map((record) => <tr key={record.id} className="hover:bg-slate-50/60"><td className="px-4 py-3"><div className="font-semibold text-slate-900">{record.tenant_name}</div><div className="font-mono text-xs text-slate-500">{record.tenant_pharmacy_id}</div></td><td className="px-4 py-3 text-slate-700">{record.label}</td><td className="px-4 py-3 font-mono text-xs text-slate-600">{record.token_prefix}</td><td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${record.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{label(record.status)}</span></td><td className="px-4 py-3 text-xs text-slate-600">{record.expires_at ? new Date(record.expires_at).toLocaleDateString() : 'No expiry'}</td><td className="px-4 py-3 text-xs text-slate-600">{new Date(record.created_at).toLocaleString()}</td><td className="px-4 py-3">{record.status === 'active' ? <button className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-semibold text-red-700 transition hover:bg-red-50" onClick={() => void revokeToken(record)}>Revoke</button> : <span className="text-xs text-slate-400">Revoked</span>}</td></tr>)}
                      {!tokens.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">No subscription tokens have been issued. Open a pharmacy card to create the first one.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
          {view === 'access' && (
            <div>
              <div className="mb-4">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-fuchsia-600">Administration</p>
                <h1 className="mt-1.5 text-[1.7rem] font-extrabold tracking-[-0.03em] text-[#17123a] sm:text-[2rem]">Admins &amp; links</h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Manage who can access the control plane and keep the administrator and pharmacy-owner portal links together.</p>
              </div>

              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
                <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                    <button type="button" onClick={() => setAccessSections((current) => ({ ...current, admins: !current.admins }))} aria-expanded={accessSections.admins} className="flex min-w-0 flex-1 items-start gap-2 text-left">
                      <ChevronDown size={16} className={`mt-1 shrink-0 text-slate-400 transition-transform ${accessSections.admins ? 'rotate-180' : ''}`} />
                      <span className="min-w-0">
                        <h2 className="text-base font-bold tracking-tight text-slate-950">Platform administrators</h2>
                        <p className="mt-0.5 text-sm text-slate-500">Accounts that can sign in here to manage pharmacies and platform admins.</p>
                      </span>
                    </button>
                    <button type="button" className={buttonClass} onClick={() => { setAdminError(''); setError(''); setNotice(''); setAdminOpen(true); }}><Plus size={16} />Create admin</button>
                  </div>
                  {accessSections.admins && (
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full min-w-[520px] text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Administrator</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Created</th></tr></thead>
                      <tbody className="divide-y divide-slate-100">
                        {admins.map((account) => <tr key={account.id}><td className="px-4 py-3 font-medium text-slate-900">{account.email}{account.email.toLowerCase() === adminEmail.toLowerCase() && <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-800">You</span>}</td><td className="px-4 py-3 text-xs text-slate-600">Platform admin</td><td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${account.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{account.active ? 'Active' : 'Inactive'}</span></td><td className="px-4 py-3 text-xs text-slate-600">{new Date(account.created_at).toLocaleString()}</td></tr>)}
                        {!admins.length && <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-500">No platform administrators loaded. Refresh after signing in again.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  )}
                </section>

                <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                  <div className="mb-4">
                    <button type="button" onClick={() => setAccessSections((current) => ({ ...current, links: !current.links }))} aria-expanded={accessSections.links} className="flex w-full items-start gap-2 text-left">
                      <ChevronDown size={16} className={`mt-1 shrink-0 text-slate-400 transition-transform ${accessSections.links ? 'rotate-180' : ''}`} />
                      <span>
                        <h2 className="text-base font-bold tracking-tight text-slate-950">Account links</h2>
                        <p className="mt-0.5 text-sm text-slate-500">Copy the right link.</p>
                      </span>
                    </button>
                  </div>
                  {accessSections.links && (<>
                  <div className="grid gap-3">
                    <article className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-indigo-700 ring-1 ring-slate-200"><ShieldCheck size={15} /></span>
                          <div><h3 className="text-sm font-semibold text-slate-900">Admin portal</h3><p className="mt-0.5 text-xs text-slate-500">For platform admins.</p></div>
                        </div>
                        <button type="button" className={secondaryButtonClass} onClick={() => void copyValue(platformDashboardUrl, 'link-admin', 'Admin link copied to clipboard.')}>{copiedKey === 'link-admin' ? <Check size={14} className="text-indigo-600" /> : <Copy size={14} />}{copiedKey === 'link-admin' ? 'Copied' : 'Copy link'}</button>
                      </div>
                      <a className="mt-3 block break-all text-xs font-medium text-indigo-800 underline underline-offset-2" href={platformDashboardUrl}>{platformDashboardUrl}</a>
                    </article>
                    <article className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-indigo-700 ring-1 ring-slate-200"><Building2 size={15} /></span>
                          <div><h3 className="text-sm font-semibold text-slate-900">Owner portal</h3><p className="mt-0.5 text-xs text-slate-500">For pharmacy owner activation/sign-in.</p></div>
                        </div>
                        <button type="button" className={secondaryButtonClass} onClick={() => void copyValue(ownerActivationUrl, 'link-owner', 'Owner activation link copied to clipboard.')}>{copiedKey === 'link-owner' ? <Check size={14} className="text-indigo-600" /> : <Copy size={14} />}{copiedKey === 'link-owner' ? 'Copied' : 'Copy link'}</button>
                      </div>
                      <a className="mt-3 block break-all text-xs font-medium text-indigo-800 underline underline-offset-2" href={ownerActivationUrl} target="_blank" rel="noreferrer">{ownerActivationUrl}</a>
                    </article>
                  </div>
                  <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600"><strong>Flow:</strong> Register pharmacy → invite owner → owner activates by email link.</p>
                  </>)}
                </section>
              </div>
            </div>
          )}

          {view === 'activity' && (
            <div>
              <div className="mb-4">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-fuchsia-600">Monitoring</p>
                <h1 className="mt-1.5 text-[1.7rem] font-extrabold tracking-[-0.03em] text-[#17123a] sm:text-[2rem]">Activity &amp; health</h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Review recent control-plane changes and the status of the supporting services.</p>
              </div>

              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
                <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                  <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-slate-950"><Activity size={17} className="text-indigo-700" />Recent control activity</h2>
                      <p className="mt-0.5 text-xs text-slate-500">Changes made by platform administrators.</p>
                    </div>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">{visibleActivity.length} of {activityRecords.length} event{activityRecords.length === 1 ? '' : 's'}</span>
                  </div>
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <SearchInput value={activityQuery} onChange={setActivityQuery} placeholder="Filter activity" className="min-w-[180px] flex-1" />
                    <select aria-label="Filter activity by type" value={activityCategory} onChange={(event) => setActivityCategory(event.currentTarget.value as ActivityCategory)} className={`${fieldClass} w-auto min-w-[140px]`}>
                      <option value="all">All types</option>
                      <option value="tenant">Tenants</option>
                      <option value="owner">Owners</option>
                      <option value="subscription">Subscriptions</option>
                      <option value="release">Releases</option>
                      <option value="settings">Settings</option>
                      <option value="other">Other</option>
                    </select>
                    {(activityQuery || activityCategory !== 'all') && (
                      <button type="button" className={secondaryButtonClass} onClick={clearActivityFilters}><XCircle size={13} />Clear filter</button>
                    )}
                    <button type="button" className={`${secondaryButtonClass} border-red-200 text-red-700 hover:border-red-300 hover:bg-red-50`} onClick={() => void deleteActivity('shown')} disabled={!visibleActivity.length || deletingActivity}><Trash2 size={13} />Delete shown</button>
                    <button type="button" className={`${secondaryButtonClass} border-red-200 text-red-700 hover:border-red-300 hover:bg-red-50`} onClick={() => void deleteActivity('all')} disabled={deletingActivity || !activityRecords.length}><Trash2 size={13} />Delete all</button>
                  </div>
                  {visibleActivity.length ? (
                    <ul className="divide-y divide-slate-100">
                      {visibleActivity.map((item) => {
                        const detail = item.action === 'tenant_data_restored' && item.details
                          ? `Restored ${String(item.details.restoredRecords ?? '?')} records from ${String(item.details.snapshot || 'backup')}${item.details.preRestoreSnapshot ? ` (safety: ${String(item.details.preRestoreSnapshot)})` : ''}`
                          : '';
                        return (
                        <li key={item.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3 text-sm">
                          <div>
                            <span className="font-medium text-slate-700">{label(item.action)}</span>
                            {detail && <p className="mt-0.5 text-xs text-slate-500">{detail}</p>}
                          </div>
                          <time className="shrink-0 text-xs text-slate-500">{new Date(item.created_at).toLocaleString()}</time>
                        </li>
                        );
                      })}
                    </ul>
                  ) : <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">{activityRecords.length ? 'No activity records match this filter.' : 'No platform activity recorded yet.'}</p>}
                  <p className="mt-3 text-[11px] leading-5 text-slate-500">Service health is live status, not a stored record. Deleting activity never removes platform settings, client orders or subscription reminders that the system still needs.</p>
                </section>

                <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
                  <div className="mb-4">
                    <h2 className="text-base font-bold tracking-tight text-slate-950">Usage and service health</h2>
                    <p className="mt-0.5 text-xs text-slate-500">Connection and feature readiness at a glance.</p>
                  </div>
                  <dl className="divide-y divide-slate-100 text-sm">
                    <div className="flex items-center justify-between gap-3 py-3">
                      <dt className="flex items-center gap-2 text-slate-600"><Database size={15} className="text-slate-400" />Control-plane database</dt>
                      <dd className={`font-semibold ${overview ? 'text-emerald-700' : 'text-slate-500'}`}>{overview ? 'Connected' : 'Checking…'}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 py-3">
                      <dt className="flex items-center gap-2 text-slate-600"><Mail size={15} className="text-slate-400" />Email notifications</dt>
                      <dd className={`font-semibold ${overview?.emailNotifications === false ? 'text-amber-700' : overview ? 'text-emerald-700' : 'text-slate-500'}`}>{overview ? (overview.emailNotifications === false ? 'Not configured' : 'Configured') : 'Checking…'}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 py-3">
                      <dt className="flex items-center gap-2 text-slate-600"><Activity size={15} className="text-slate-400" />Tenant usage tracking</dt>
                      <dd className={`font-semibold ${overview?.usage.tracked ? 'text-emerald-700' : 'text-slate-500'}`}>{overview?.usage.tracked ? 'Tracked' : 'Not tracked yet'}</dd>
                    </div>
                  </dl>
                  <div className="mt-4 space-y-3 text-sm">
                    {overview?.usage.tracked
                      ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs leading-5 text-emerald-900">Tenant business usage is being tracked for this deployment.</p>
                      : <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">Tenant business usage is not tracked yet. Usage counts will be meaningful only after pharmacy workflows are migrated to tenant-scoped PostgreSQL.</p>}
                    <p className="text-xs leading-5 text-slate-500">Plan and subscription values are descriptive metadata; no payment processor is connected and package limits are not enforced.</p>
                  </div>
                </section>
              </div>
            </div>
          )}
        </main>
      </div>

      {createOpen && (
        <ModalShell>
          <form onSubmit={(event) => void createTenant(event)}>
            <h2 className="text-lg font-bold tracking-tight text-slate-950">Register a pharmacy tenant</h2>
            <p className="mb-4 mt-1 text-sm text-slate-500">Add the pharmacy to the control plane, then configure its package and invite the owner.</p>
            {createError && <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"><CircleAlert size={16} className="mt-0.5 shrink-0" />{createError}</div>}
            <label className="mb-4 block text-sm font-medium text-slate-700">Pharmacy name<input name="name" className={`${fieldClass} mt-1`} value={tenantName} onChange={(event) => updateTenantName(event.currentTarget.value)} required minLength={2} maxLength={120} /></label>
            <label className="mb-4 block text-sm font-medium text-slate-700">Pharmacy ID prefix<input name="prefix" className={`${fieldClass} mt-1 font-mono uppercase tracking-wide`} value={tenantPrefix} onChange={(event) => updateTenantPrefix(event.currentTarget.value)} required minLength={3} maxLength={3} pattern="[A-Z]{3}" autoCapitalize="characters" autoComplete="off" spellCheck={false} /><span className="mt-1 block text-xs leading-5 text-slate-500">Three letters suggested from the pharmacy name. The number is assigned automatically in ascending order, for example <span className="font-mono font-medium text-slate-700">{tenantPrefix.length === 3 ? tenantPrefix : 'EPL'}-0001</span>.</span></label>
            <label className="mb-5 block text-sm font-medium text-slate-700">Workspace slug<input name="slug" className={`${fieldClass} mt-1`} value={tenantSlug} onChange={(event) => updateTenantSlug(event.currentTarget.value)} required maxLength={50} pattern={"[a-z0-9](?:[a-z0-9\\-]{0,48}[a-z0-9])"} autoCapitalize="none" /><span className="mt-1 block text-xs leading-5 text-slate-500">Suggested from the pharmacy name. Use lowercase letters, numbers and hyphens; keep it unique. You can edit it.</span></label>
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
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${reinviting ? 'bg-amber-50 text-amber-700' : 'bg-indigo-50 text-indigo-700'}`}>{reinviting ? <RefreshCw size={18} /> : <Mail size={18} />}</span>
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

      {dataTenant && (
        <ModalShell maxWidth="max-w-4xl">
          <div>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-slate-950">Pharmacy data</h2>
                <p className="mt-1 text-sm text-slate-500">{dataTenant.name} · <span className="font-mono text-xs">{dataTenant.pharmacy_id}</span></p>
              </div>
              <button type="button" className={secondaryButtonClass} onClick={() => { setDataTenant(null); setTenantDataSummary([]); setTenantDataRecords([]); setTenantDataType(''); setTenantDataError(''); }}>Close</button>
            </div>
            {tenantDataError && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{tenantDataError}</div>}
            {tenantDataNotice && <div role="status" className="mb-4 rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-900">{tenantDataNotice}</div>}
            {tenantDataLoading && <div className="flex items-center gap-2 py-6 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" />Loading…</div>}
            {!tenantDataLoading && !tenantDataType && (
              <div>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm text-slate-600">Stored record types for this pharmacy (read-only).</p>
                    <p className="mt-1 text-xs text-slate-500">Restore uses server backup files for this pharmacy only. A safety snapshot is saved before restore.</p>
                    <p className="mt-1 text-xs text-slate-500">{tenantBackups?.hasLatest ? 'Latest backup available.' : 'No latest backup found yet.'}{tenantBackups?.backupDir ? ` Folder: ${tenantBackups.backupDir}` : ''}</p>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                  <label className="text-xs text-slate-600">
                    <span className="mb-1 block font-medium">Backup snapshot</span>
                    <select className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs text-slate-800" value={restoreSnapshot} onChange={(e) => setRestoreSnapshot(e.currentTarget.value)} disabled={restoreBusy}>
                      <option value="latest.json">latest.json (most recent)</option>
                      {(tenantBackups?.snapshots || []).map((name) => <option key={name} value={name}>{name}</option>)}
                    </select>
                  </label>
                  <button type="button" className={secondaryButtonClass} disabled={(!tenantBackups?.hasLatest && restoreSnapshot==='latest.json') || restoreBusy} onClick={() => dataTenant && void restoreTenantBackup(dataTenant, restoreSnapshot)}>{restoreBusy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}Restore selected backup</button>
                  <button type="button" className={secondaryButtonClass} disabled={!tenantDataSummary.length} onClick={async () => {
                    if (!dataTenant) return;
                    setTenantDataLoading(true); setTenantDataError('');
                    try {
                      const all: Record<string, unknown[]> = {};
                      for (const row of tenantDataSummary) {
                        const result = await request<{ records: Array<{ record_id: string; updated_at: string | null; data: unknown }> }>(`/api/platform/tenants/${dataTenant.id}/data/${encodeURIComponent(row.record_type)}`, token);
                        all[row.record_type] = result.records || [];
                      }
                      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), tenant: { id: dataTenant.id, pharmacy_id: dataTenant.pharmacy_id, name: dataTenant.name }, data: all }, null, 2)], { type: 'application/json' });
                      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${dataTenant.pharmacy_id}-all-data.json`; a.click(); URL.revokeObjectURL(a.href);
                    } catch (cause) { setTenantDataError(cause instanceof Error ? cause.message : String(cause)); }
                    finally { setTenantDataLoading(false); }
                  }}><Download size={14} />Download all JSON</button>
                  </div>
                </div>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2">Record type</th><th className="px-3 py-2">Count</th><th className="px-3 py-2">Last updated</th><th className="px-3 py-2">Action</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {tenantDataSummary.map((row) => (
                        <tr key={row.record_type}>
                          <td className="px-3 py-2 font-medium text-slate-800">{label(row.record_type)}</td>
                          <td className="px-3 py-2 text-slate-600">{row.count}</td>
                          <td className="px-3 py-2 text-xs text-slate-500">{row.latest_at ? new Date(row.latest_at).toLocaleString() : '—'}</td>
                          <td className="px-3 py-2"><button type="button" className="text-xs font-semibold text-indigo-700 hover:text-indigo-900" onClick={() => void loadTenantDataType(dataTenant, row.record_type)}>View</button></td>
                        </tr>
                      ))}
                      {!tenantDataSummary.length && <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-500">No stored records found.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {!tenantDataLoading && tenantDataType && (
              <div>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <button type="button" className={secondaryButtonClass} onClick={() => { setTenantDataType(''); setTenantDataRecords([]); setTenantDataError(''); }}>← Back</button>
                  <span className="text-sm font-semibold text-slate-900">{label(tenantDataType)}</span>
                  <span className="text-xs text-slate-500">({tenantDataRecords.length} shown, max 200)</span>
                  <button type="button" className={secondaryButtonClass} onClick={() => {
                    const blob = new Blob([JSON.stringify({ tenant: { id: dataTenant.id, pharmacy_id: dataTenant.pharmacy_id, name: dataTenant.name }, recordType: tenantDataType, records: tenantDataRecords }, null, 2)], { type: 'application/json' });
                    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${dataTenant.pharmacy_id}-${tenantDataType}.json`; a.click(); URL.revokeObjectURL(a.href);
                  }}><Download size={14} />Download JSON</button>
                </div>
                <div className="max-h-[60vh] overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <pre className="whitespace-pre-wrap break-words text-[11px] leading-5 text-slate-700">{JSON.stringify(tenantDataRecords, null, 2)}</pre>
                </div>
              </div>
            )}
          </div>
        </ModalShell>
      )}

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
    </div>
  );
}
