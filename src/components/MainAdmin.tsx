import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, KeyRound, Save, ShieldCheck } from 'lucide-react';
import { apiRequest, localDb } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import type { Profile } from '@/lib/types';
import { Button, Card, CardHeader, Input, PageHeader, Tabs, Loading, SearchInput, Badge, Checkbox, Select, toast } from '@/components/ui';
import { UpdatesPanel, InstallAppCard } from '@/components/Updates';
import { WholesaleSettings, DemoData, EfrisSettings, GlovoSettings } from '@/components/Settings';
import { updateMainAdminAccount } from '@/lib/admin';

/* Main admin pages and integration configuration are never delegated. */
type Tab = 'wholesale_page' | 'updates' | 'test_data' | 'efris' | 'glovo' | 'access' | 'security_alerts';
const TAB_KEY = 'pm-mainadmin-tab';

export function MainAdmin({ embedded = false }: { embedded?: boolean }) {
  const { isOwner, profile, refreshProfile, ownerArea, canViewEfris, canViewGlovo, hosted } = useAuth();
  const [accountName, setAccountName] = useState('');
  const [accountUsername, setAccountUsername] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [accountBusy, setAccountBusy] = useState(false);
  const [activeAdmins, setActiveAdmins] = useState<Profile[] | null>(null);
  const [nextOwnerId, setNextOwnerId] = useState('');
  const [handoverPassword, setHandoverPassword] = useState('');
  const [handoverBusy, setHandoverBusy] = useState(false);
  const allowed: Record<Tab, boolean> = {
    wholesale_page: ownerArea('wholesale_page'),
    updates: ownerArea('updates'),
    test_data: ownerArea('test_data'),
    efris: isOwner && canViewEfris,
    glovo: isOwner && canViewGlovo,
    access: isOwner,
    security_alerts: isOwner && !hosted,
  };
  const first = (Object.keys(allowed) as Tab[]).find((t) => allowed[t]) || 'access';
  const [tab, setTabState] = useState<Tab>(() => {
    try {
      // "Update ready" opens the Updates tab.
      const asked = sessionStorage.getItem('pm-settings-tab') === 'updates' ? 'updates' : (sessionStorage.getItem(TAB_KEY) as Tab | null);
      sessionStorage.removeItem('pm-settings-tab');
      if (asked && allowed[asked]) return asked;
    } catch { /* ignore */ }
    return first;
  });
  const setTab = (t: Tab) => { setTabState(t); try { sessionStorage.setItem(TAB_KEY, t); } catch { /* ignore */ } };
  const show = allowed[tab] ? tab : first;
  const loadActiveAdmins = useCallback(async () => {
    const { data, error } = await localDb.from('profiles').select('*').order('full_name');
    if (error) { toast(error.message, 'error'); setActiveAdmins([]); return; }
    setActiveAdmins(((data || []) as Profile[]).filter((person) => person.id !== profile?.id && person.role === 'admin' && person.active && !person.is_owner));
  }, [profile?.id]);
  useEffect(() => { if (isOwner) void loadActiveAdmins(); }, [isOwner, loadActiveAdmins]);
  useEffect(() => {
    setAccountName(profile?.full_name || '');
    setAccountUsername(profile?.username || '');
    setAccountEmail(profile?.email || '');
  }, [profile?.full_name, profile?.username, profile?.email]);
  const saveAccount = async () => {
    const fullName = accountName.trim();
    const username = accountUsername.trim().toLowerCase();
    const email = accountEmail.trim().toLowerCase();
    if (!fullName) { toast('Enter the main administrator name.', 'error'); return; }
    if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) { toast('Username must be 3–30 characters and use letters, numbers, dots, underscores or hyphens.', 'error'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Enter a valid email address.', 'error'); return; }
    if (!currentPassword) { toast('Enter your current password to confirm these changes.', 'error'); return; }
    if (newPassword && newPassword.length < 6) { toast('The new password must be at least 6 characters.', 'error'); return; }
    if (newPassword !== confirmPassword) { toast('The new passwords do not match.', 'error'); return; }
    setAccountBusy(true);
    const { error } = await updateMainAdminAccount({ fullName, username, email, currentPassword, newPassword });
    setAccountBusy(false);
    if (error) { toast(error, 'error'); return; }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    await refreshProfile();
    toast('Main administrator account updated. Your current session remains active.', 'success');
  };
  const transferMainAdmin = async () => {
    if (!nextOwnerId) { toast('Select an active administrator to receive main administrator access.', 'error'); return; }
    if (!handoverPassword) { toast('Enter your current password to confirm the transfer.', 'error'); return; }
    setHandoverBusy(true);
    const { error } = await localDb.rpc('transfer_main_admin', { p_user_id: nextOwnerId, p_password: handoverPassword });
    setHandoverBusy(false);
    if (error) { toast(error.message, 'error'); return; }
    const successor = activeAdmins?.find((person) => person.id === nextOwnerId);
    setHandoverPassword('');
    toast(`${successor?.full_name || 'The selected administrator'} is now the main administrator. Your account remains an administrator without main administrator powers.`, 'success');
    await refreshProfile();
  };
  useEffect(() => {
    const openUpdates = () => setTab('updates');
    window.addEventListener('pm-open-admin-updates', openUpdates);
    return () => window.removeEventListener('pm-open-admin-updates', openUpdates);
  }, []);
  if (!isOwner) return <div><PageHeader title="Main admin" subtitle="Private controls for the main administrator" /><p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Only the main administrator can access these controls.</p></div>;
  if (hosted) return <div><PageHeader title="Platform managed" subtitle="Hosted pharmacy controls" /><p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-700">Platform releases, tenant access and subscription settings are managed from the platform control panel. Pharmacy owners keep their business, security, reports and appearance controls in Admin Controls.</p></div>;
  return (
    <div>
      {!embedded && <PageHeader title="Main admin" subtitle="Private controls for the main administrator" />}
      <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" data-testid="main-admin-only-controls">
        <strong>Main Administrator Only.</strong> These private controls remain hidden from other administrators and are protected by server-side authorization.
      </div>
      {!hosted && (<>
      <details className="mb-4 rounded-xl border border-slate-200 bg-white shadow-sm group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold text-slate-800 [&::-webkit-details-marker]:hidden">
          <span>Main administrator account</span>
          <ChevronDown size={16} className="shrink-0 text-slate-500 transition-transform group-open:rotate-180" />
        </summary>
        <div className="border-t border-slate-100 px-4 py-4">
          <p className="mb-3 text-sm text-slate-600">Change your name, sign-in username, email, or password. Your current password is required to save. Leave the new-password fields blank to keep your password.</p>
          <form className="grid grid-cols-1 gap-3 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void saveAccount(); }}>
            <Input label="Main administrator name" value={accountName} onChange={(event) => setAccountName(event.target.value)} />
            <Input label="Sign-in username" autoComplete="username" minLength={3} maxLength={30} pattern={'[A-Za-z0-9][A-Za-z0-9._\\x2D]{2,29}'} value={accountUsername} onChange={(event) => setAccountUsername(event.target.value)} hint="3–30 letters, numbers, dots, underscores or hyphens." />
            <Input label="Email address" type="email" autoComplete="email" required value={accountEmail} onChange={(event) => setAccountEmail(event.target.value)} />
            <Input label="Current password (required to save)" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
            <Input label="New password (optional)" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
            <Input label="Repeat new password" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
            <div className="flex items-end justify-end"><Button type="submit" loading={accountBusy}><KeyRound size={15} /> Save administrator account</Button></div>
          </form>
        </div>
      </details>
      <details className="mb-4 rounded-xl border border-amber-200 bg-white shadow-sm group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold text-slate-800 [&::-webkit-details-marker]:hidden">
          <span>Transfer main administrator role</span>
          <ChevronDown size={16} className="shrink-0 text-slate-500 transition-transform group-open:rotate-180" />
        </summary>
        <div className="border-t border-amber-100 px-4 py-4">
          <p className="mb-3 text-sm text-slate-600">Choose an active administrator to take over. After transfer, that person becomes the main administrator and your account remains a regular administrator.</p>
          {activeAdmins === null ? <Loading /> : activeAdmins.length === 0
            ? <p className="text-sm text-slate-500">There are no other active administrator accounts to transfer to. Create or promote an administrator in Admin Controls → Staff & access first.</p>
            : <form className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end" onSubmit={(event) => { event.preventDefault(); void transferMainAdmin(); }}>
              <Select label="New main administrator" value={nextOwnerId} onChange={(event) => setNextOwnerId(event.target.value)} required>
                <option value="">Select an active administrator</option>
                {activeAdmins.map((person) => <option key={person.id} value={person.id}>{person.full_name} ({person.username || person.email})</option>)}
              </Select>
              <Input label="Your current password" type="password" autoComplete="current-password" value={handoverPassword} onChange={(event) => setHandoverPassword(event.target.value)} required />
              <Button type="submit" variant="danger" loading={handoverBusy}>Transfer role</Button>
            </form>}
        </div>
      </details>
      </>)}
      <Tabs tabs={[
        { id: 'wholesale_page', label: 'Retail & Wholesale', hidden: !allowed.wholesale_page },
        { id: 'updates', label: 'Updates & install', hidden: !allowed.updates },
        { id: 'test_data', label: 'Test data & fresh start', hidden: !allowed.test_data },
        { id: 'efris', label: 'EFRIS', hidden: !allowed.efris },
        { id: 'glovo', label: 'Glovo', hidden: !allowed.glovo },
        { id: 'access', label: 'Access & privacy', hidden: !allowed.access },
        { id: 'security_alerts', label: 'Tamper alerts', hidden: !allowed.security_alerts },
      ]} value={show} onChange={(t) => setTab(t as Tab)} />
      {show === 'wholesale_page' && <WholesaleSettings />}
      {show === 'updates' && <div className="space-y-4"><UpdatesPanel /><div className="max-w-xl"><InstallAppCard /></div></div>}
      {show === 'test_data' && <DemoData />}
      {show === 'efris' && <EfrisSettings />}
      {show === 'glovo' && <GlovoSettings />}
      {show === 'access' && <AccessPanel />}
      {show === 'security_alerts' && <SecurityAlertsPanel />}
    </div>
  );
}

type SecurityAlertStatus = {
  notificationDeliveryEnabled: boolean;
  notificationRecipient: string;
  notificationReady: boolean;
  pendingEvents: number;
};

function SecurityAlertsPanel() {
  const { settings, refreshSettings } = useAuth();
  const [enabled, setEnabled] = useState(settings.security_notifications_enabled !== false);
  const [status, setStatus] = useState<SecurityAlertStatus | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => setEnabled(settings.security_notifications_enabled !== false), [settings.security_notifications_enabled]);
  const refresh = useCallback(async () => {
    try { setStatus(await apiRequest<SecurityAlertStatus>('/api/security/status')); }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not load tamper-alert status.', 'error'); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const save = async () => {
    setSaving(true);
    const { error } = await localDb.from('settings').update({ security_notifications_enabled: enabled }).eq('id', 1);
    setSaving(false);
    if (error) { toast(error.message, 'error'); return; }
    await refreshSettings();
    window.dispatchEvent(new Event('pharmacy-settings-updated'));
    await refresh();
    toast(enabled ? 'Tamper alert setting enabled.' : 'Tamper alert delivery disabled. New incidents will remain queued locally.', 'success');
  };
  return (
    <div className="max-w-3xl">
      <Card>
        <CardHeader title="Tamper alerts" subtitle="Security incidents detected on the pharmacy host" />
        <div className="px-4 pb-4 space-y-4">
          <p className="text-sm text-slate-600">Protected-file changes and security-event log tampering are recorded locally. When delivery is enabled and the host notification service is configured, incidents are sent to the recipient below.</p>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            <div className="font-medium text-slate-800">Alert recipient</div>
            <div className="mt-1 text-slate-700">{status?.notificationRecipient || 'nayotecsolutions@gmail.com'}</div>
          </div>
          <Checkbox label="Send tampering alerts" description="Deliver security incidents to the configured notification service. Turn off to keep incidents queued locally without remote delivery." checked={enabled} onChange={setEnabled} />
          {status && <div className={`rounded-lg p-3 text-sm ${status.notificationReady ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
            <p className="font-medium">{status.notificationReady
              ? status.notificationDeliveryEnabled ? 'Tamper alert delivery is enabled' : 'Tamper alert delivery is paused'
              : 'Notification service is not configured on the host'}</p>
            <p className="mt-1">{status.notificationReady
              ? `${status.pendingEvents} incident(s) waiting for delivery.`
              : `${status.pendingEvents} incident(s) are queued locally. Email delivery requires the provider-issued HTTPS endpoint and installation credential in the host environment.`}</p>
          </div>}
          <Button loading={saving} onClick={() => void save()}><Save size={15} /> Save tamper alert setting</Button>
        </div>
      </Card>
    </div>
  );
}

function AccessPanel() {
  const { isOwner, settings, refreshSettings } = useAuth();
  const [people, setPeople] = useState<Profile[] | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const [hideOwner, setHideOwner] = useState(settings.hide_owner_account === true);
  useEffect(() => setHideOwner(settings.hide_owner_account === true), [settings.hide_owner_account]);
  const load = useCallback(async () => {
    const r = await localDb.from('profiles').select('*').order('full_name');
    if (r.error) { toast(r.error.message, 'error'); return; }
    setPeople(((r.data || []) as Profile[]).filter((p) => !p.is_owner));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const list = useMemo(() => (people || []).filter((p) => !q.trim() || `${p.full_name} ${p.email} ${p.job_title || ''}`.toLowerCase().includes(q.trim().toLowerCase())), [people, q]);
  const toggleIntegration = async (p: Profile, kind: 'efris' | 'glovo', on: boolean) => {
    const key = kind === 'efris' ? 'efris_visible' : 'glovo_visible';
    const permission = kind === 'efris' ? 'can_submit_efris' : 'can_process_glovo_orders';
    const update = (visible: boolean) => setPeople((list0) => (list0 || []).map((x) => x.id !== p.id ? x : x.role === 'admin'
      ? { ...x, [key]: visible }
      : { ...x, dispenser_permissions: { ...(x.dispenser_permissions || {}), [permission]: !visible } }));
    const previous = p.role === 'admin' ? p[key] === true : p.dispenser_permissions?.[permission] === false;
    update(on);
    setBusy(`${p.id}:${kind}`);
    const r = await localDb.rpc(kind === 'efris' ? 'set_efris_visibility' : 'set_glovo_visibility', { p_user_id: p.id, p_visible: on });
    setBusy(null);
    if (r.error) { update(previous); toast(r.error.message, 'error'); return; }
    toast(on ? `${p.full_name} can now use ${kind === 'efris' ? 'EFRIS' : 'Glovo orders'}.` : `${kind === 'efris' ? 'EFRIS' : 'Glovo'} access removed from ${p.full_name}.`, 'success');
    update(r.data === true);
  };
  const toggleOwnerVisibility = async (hidden: boolean) => {
    if (!isOwner) return;
    const previous = hideOwner;
    setHideOwner(hidden);
    setSavingPrivacy(true);
    const { error } = await localDb.rpc('set_owner_visibility', { p_hidden: hidden });
    setSavingPrivacy(false);
    if (error) { setHideOwner(previous); toast(error.message, 'error'); return; }
    await refreshSettings();
    window.dispatchEvent(new Event('pharmacy-settings-updated'));
    toast(hidden ? 'Your account is hidden from ordinary staff and administrator lists. Audit attribution is retained.' : 'Your account is visible in staff and administrator lists.', 'success');
  };
  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
      <Card className="xl:col-span-2">
        <CardHeader title="Integration access" subtitle="Only the main administrator can change this" action={<div className="w-56"><SearchInput value={q} onChange={setQ} placeholder="Search people" /></div>} />
        {!people ? <Loading /> : list.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-500">No other accounts yet.</p> : (
          <div className="overflow-x-auto" data-testid="owner-access">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500 border-b border-slate-100"><th className="px-4 py-2">Person</th><th className="px-3 py-2 text-center">EFRIS</th><th className="px-3 py-2 text-center">Glovo orders</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((p) => (
                  <tr key={p.id} className={p.active ? '' : 'opacity-60'}>
                    <td className="px-4 py-2.5"><div className="font-medium text-slate-800">{p.full_name}</div><div className="text-xs text-slate-500">{p.role === 'admin' ? 'Administrator' : p.job_title || 'Staff'}{!p.active && ' · inactive'}</div></td>
                    <td className="px-3 py-2.5 text-center"><input type="checkbox" className="h-4 w-4 accent-brand-600 cursor-pointer disabled:opacity-50" aria-label={`EFRIS access for ${p.full_name}`} checked={p.role === 'admin' ? p.efris_visible === true : p.dispenser_permissions?.can_submit_efris === false} disabled={busy !== null && busy.startsWith(p.id)} onChange={(e) => void toggleIntegration(p, 'efris', e.target.checked)} /></td>
                    <td className="px-3 py-2.5 text-center"><input type="checkbox" className="h-4 w-4 accent-brand-600 cursor-pointer disabled:opacity-50" aria-label={`Glovo orders for ${p.full_name}`} checked={p.role === 'admin' ? p.glovo_visible === true : p.dispenser_permissions?.can_process_glovo_orders === false} disabled={busy !== null && busy.startsWith(p.id)} onChange={(e) => void toggleIntegration(p, 'glovo', e.target.checked)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card>
        <CardHeader title={<span className="flex items-center gap-2"><ShieldCheck size={16} className="text-brand-600" /> Privacy & policy</span>} />
        <div className="px-4 pb-4 space-y-3 text-sm">
          <Checkbox label="Hide my main administrator account" description="Remove your profile from other staff and administrator lists. Your identity remains in the protected audit trail." checked={hideOwner} disabled={!isOwner || savingPrivacy} onChange={(v) => void toggleOwnerVisibility(v)} />
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900"><Badge color="amber">Only you</Badge> Main Admin pages, integration setup, system-wide access, and privacy settings cannot be delegated.</div>
          <div><div className="font-medium text-slate-800">EFRIS access</div><div className="text-xs text-slate-600">Choose which administrators and staff may submit selected invoices. Integration setup and credentials are available only in the main administrator area.</div></div>
          <div><div className="font-medium text-slate-800">Glovo access</div><div className="text-xs text-slate-600">Choose who may process Glovo orders. Webhook setup and credentials are available only in the main administrator area.</div></div>
        </div>
      </Card>
    </div>
  );
}
