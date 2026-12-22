/* eslint-disable react-refresh/only-export-components */
import { watchNotices } from '@/lib/backupNotices';
import { openReport, OPEN_REPORT_EVENT } from '@/lib/reportLink';
import { useEffect, useRef, useState } from 'react';
import { apiRequest, localDb, formatDate } from '@/lib/local-db';
import { getTillId } from '@/lib/till';
import { useAuth } from '@/lib/auth';
import { setReportBranding } from '@/lib/exports';
import { setDefaultTemplate, loadReportTemplates, setLetterheadAlign, setLetterheadOffset } from '@/lib/letterhead';
import { Role, DispenserPermission, AdminPermission, editionOf } from '@/lib/types';
import { canArchiveAnyModule } from '@/lib/recordArchive';
import { Modal, Input, Button, toast, confirmDialog } from '@/components/ui';
import { canInstall, onInstallChange, promptInstall } from '@/lib/install';
import { applyTheme, deviceTheme } from '@/lib/theme';
import { VENDOR } from '@/lib/vendor';
import { useAppName } from '@/lib/appName';
import { VendorCredit } from '@/components/Vendor';
import { IntegrationQuickActions } from '@/components/IntegrationQuickActions';
import { useExpiryAlert, ExpiryBell, ExpiryAlertModal } from '@/components/ExpiryAlert';
import { OfflineBanner } from '@/components/OfflineBanner';
import { isServerOnline, OFFLINE_EVENT } from '@/lib/offline';
import { updateStatus, type UpdateFile } from '@/lib/local-db';
import { getMode, switchMode, hasUnsavedSale } from '@/lib/mode';
import { directShortcutLabel, isFullscreenShortcut, isShortcutTargetEditable, listenForAltNumberShortcuts, listenForQuickOpen, navigationIndexForKey } from '@/lib/keyboardShortcuts';
import { VERSION_EVENT, pendingVersion, reloadToNewVersion } from '@/lib/versionWatch';
import { legacyLogoForMigration, logoSettingValue } from '@/lib/logoSync';
import { LayoutDashboard, ShoppingCart, Package, Truck, Users, Building2, Wallet, BookOpen, BarChart3, ScrollText, Settings as SettingsIcon, LogOut, Menu, X, ClipboardList, ChevronDown, KeyRound, Lock, MonitorDown, Sparkles, Store, Warehouse, Search, Keyboard, PanelLeftClose, PanelLeftOpen, Maximize2, Minimize2, Archive } from 'lucide-react';

export type Page = 'dashboard' | 'pos' | 'products' | 'purchases' | 'customers' | 'suppliers' | 'expenses' | 'accounting' | 'reports' | 'stocktake' | 'audit' | 'settings' | 'mainadmin' | 'archives';

interface NavItem { id: Page; label: string; icon: typeof LayoutDashboard; adminOnly?: boolean; adminNeeds?: AdminPermission; anyOf?: DispenserPermission[] }
const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'pos', label: 'Point of Sale', icon: ShoppingCart, anyOf: ['can_sell'] },
  { id: 'products', label: 'Products & Stock', icon: Package },
  { id: 'purchases', label: 'Purchases', icon: Truck, adminNeeds: 'admin_purchases', anyOf: ['can_view_purchases'] },
  { id: 'stocktake', label: 'Stocktake', icon: ClipboardList, adminNeeds: 'admin_stocktake', anyOf: ['can_create_stocktake', 'can_manage_products'] },
  { id: 'customers', label: 'Customers', icon: Users, anyOf: ['can_view_customers', 'can_edit_customers'] },
  { id: 'suppliers', label: 'Suppliers', icon: Building2, anyOf: ['can_view_suppliers', 'can_edit_suppliers'] },
  { id: 'expenses', label: 'Expenses', icon: Wallet, anyOf: ['can_record_expenses', 'can_view_expenses'] },
  { id: 'reports', label: 'Reports', icon: BarChart3, anyOf: ['can_view_sales', 'can_view_reports', 'can_view_purchases', 'can_view_inventory_valuation', 'can_view_expenses'] },
  { id: 'accounting', label: 'Accounting', icon: BookOpen, adminOnly: true, adminNeeds: 'admin_accounting' },
  { id: 'audit', label: 'Audit Trail', icon: ScrollText, adminOnly: true, adminNeeds: 'admin_audit' },
  { id: 'settings', label: 'Admin Controls', icon: SettingsIcon },
  { id: 'archives', label: 'Archived records', icon: Archive },
];
const ROLE_LABEL: Record<Role, string> = { admin: 'Administrator', dispenser: 'Dispenser' };

export function canOpenPage(page: Page, role: Role | undefined, hasPermission: (p: DispenserPermission) => boolean, settings: { hide_settings_from_dispenser?: boolean }, adminCan: (p: AdminPermission) => boolean = () => true, hasMainAdmin = false) {
  if (page === 'mainadmin') return hasMainAdmin;
  const item = NAV_ITEMS.find((i) => i.id === page);
  if (!item) return false;
  if (role === 'admin') return !item.adminNeeds || adminCan(item.adminNeeds);
  if (item.adminOnly) return false;
  if (page === 'settings') return settings.hide_settings_from_dispenser === false;
  return !item.anyOf || item.anyOf.some((p) => hasPermission(p));
}

export function AppShell({ page, setPage, children }: { page: Page; setPage: (p: Page) => void; children: React.ReactNode }) {
  const { profile, signOut, hasPermission, adminCan, isOwner, ownerArea, hasMainAdmin, settings, hosted } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const fullscreenToggleRef = useRef<() => void>(() => undefined);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [logo, setLogo] = useState(() => { try { return localStorage.getItem('pm-pharmacy-logo') || ''; } catch { return ''; } });
  const [dayClosed, setDayClosed] = useState(false);
  const [, setInstallTick] = useState(0);
  const [pendingUpdates, setPendingUpdates] = useState(0);
  const [readyFile, setReadyFile] = useState<UpdateFile | null>(null);
  const [updateProgress, setUpdateProgress] = useState<{ active: boolean; restarting: boolean; step: string } | null>(null);
  const [newVersion, setNewVersion] = useState<string | null>(pendingVersion());
  useEffect(() => { const h = () => setNewVersion(pendingVersion()); window.addEventListener(VERSION_EVENT, h); return () => window.removeEventListener(VERSION_EVENT, h); }, []);
  const toggleFullscreen = () => {
    const action = document.fullscreenElement
      ? document.exitFullscreen()
      : document.fullscreenEnabled ? document.documentElement.requestFullscreen() : Promise.reject(new Error('Full-screen mode is not available in this browser.'));
    void action.catch((error: unknown) => toast(error instanceof Error ? error.message : 'Could not change full-screen mode.', 'error'));
  };
  fullscreenToggleRef.current = toggleFullscreen;
  useEffect(() => {
    const updateFullscreen = () => setFullscreen(!!document.fullscreenElement);
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isFullscreenShortcut(event) || event.repeat || isShortcutTargetEditable(event.target)) return;
      event.preventDefault();
      fullscreenToggleRef.current();
    };
    document.addEventListener('fullscreenchange', updateFullscreen);
    window.addEventListener('keydown', onKeyDown);
    updateFullscreen();
    return () => { document.removeEventListener('fullscreenchange', updateFullscreen); window.removeEventListener('keydown', onKeyDown); };
  }, []);
  useEffect(() => onInstallChange(() => setInstallTick((x) => x + 1)), []);
  const canUpdate = ownerArea('updates');
  useEffect(() => {
    if (!profile || !canUpdate) return;
    let alive = true;
    const check = () => { void apiRequest<{ active: boolean; restarting: boolean; step: string }>('/api/update/progress').then((r) => { if (alive) setUpdateProgress(r); }).catch(() => { if (alive) setUpdateProgress(null); }); };
    check();
    const timer = window.setInterval(check, 12000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [profile?.id, canUpdate]);
  const setPageRef = useRef(setPage); setPageRef.current = setPage;
  useEffect(() => {
    if (!profile) return;
    const register = () => { void localDb.rpc('register_till', { p_till_id: getTillId() }); };
    register();
    const timer = window.setInterval(register, 60000);
    return () => window.clearInterval(timer);
  }, [profile]);
  useEffect(() => (profile && !hosted ? watchNotices(() => openReport({ report: 'reorder' })) : undefined), [profile?.id, hosted]);
  // Any "open this report" link goes to Reports.
  useEffect(() => { const h = () => setPageRef.current('reports'); window.addEventListener(OPEN_REPORT_EVENT, h); return () => window.removeEventListener(OPEN_REPORT_EVENT, h); }, []);
  useEffect(() => {
    if (!canUpdate) return;
    const check = () => { updateStatus().then((s) => {
      const ready = s.files.filter((f) => f.newer !== false);
      setPendingUpdates(ready.length);
      // A new version was found (downloaded to this computer, or online): offer it at once, once per file.
      const top = ready[0];
      let dismissed = ''; try { dismissed = sessionStorage.getItem('pm-update-dismissed') || ''; } catch { /* ignore */ }
      if (top && s.state === 'idle' && dismissed !== top.name) setReadyFile(top);
    }).catch(() => undefined); };
    check(); const t = window.setInterval(check, 15000);
    window.addEventListener('pharmacy-updates-changed', check);
    return () => { window.clearInterval(t); window.removeEventListener('pharmacy-updates-changed', check); };
  }, [canUpdate]);
  const openUpdates = () => {
    try { sessionStorage.setItem('pm-settings-tab', 'admin'); sessionStorage.setItem('pm-mainadmin-tab', 'updates'); } catch { /* ignore */ }
    setPage('settings');
    window.dispatchEvent(new Event('pm-open-admin-updates'));
  };
  const pharmacyName = (settings.pharmacy_name || 'My Pharmacy').trim();
  const appName = useAppName();
  const expiry = useExpiryAlert();
  // Colour theme: this device's own choice, otherwise the pharmacy's theme set by an administrator.
  useEffect(() => {
    const apply = () => { try { if (settings.theme) localStorage.setItem('pm-theme-pharmacy', settings.theme); else localStorage.removeItem('pm-theme-pharmacy'); } catch { /* ignore */ } applyTheme(deviceTheme() || settings.theme); };
    apply();
    window.addEventListener('pharmacy-theme-changed', apply);
    return () => window.removeEventListener('pharmacy-theme-changed', apply);
  }, [settings.theme]);

  useEffect(() => {
    document.title = `${pharmacyName}${getMode() === 'wholesale' ? ' (Wholesale)' : ''} - ${appName}`;
    setReportBranding({ name: pharmacyName, address: settings.address, phone: settings.phone, email: settings.email, tin: settings.tin, website: settings.website || null, logo: settings.logo_data_url || null, watermark: settings.report_watermark !== false, preparedBy: profile ? `${profile.full_name} (${profile.is_owner && profile.role === 'admin' ? (hosted ? 'Pharmacy owner' : 'Main administrator') : profile.job_title || (profile.role === 'admin' ? 'Administrator' : 'Staff')})` : null });
    setDefaultTemplate(settings.report_template_id);
    setLetterheadAlign(settings.letterhead_align);
    setLetterheadOffset(settings.letterhead_offset_x_mm, settings.letterhead_offset_y_mm);
  }, [pharmacyName, appName, settings.address, settings.phone, settings.email, settings.tin, settings.website, settings.logo_data_url, settings.report_watermark, settings.report_template_id, settings.letterhead_align, settings.letterhead_offset_x_mm, settings.letterhead_offset_y_mm, profile?.full_name, profile?.job_title, profile?.is_owner, profile?.role, hosted]);
  // The business logo (Admin Controls → Reports & letterhead) shows on every device.
  // A logo saved on this device by an older version becomes the shared business logo.
  const mayChangeSettings = profile?.role === 'admin' && adminCan('admin_settings');
  useEffect(() => {
    if (!mayChangeSettings || !settings.id) return;
    let old = ''; try { old = localStorage.getItem('pm-pharmacy-logo') || ''; } catch { /* ignore */ }
    const logo = legacyLogoForMigration(settings.logo_data_url, old);
    if (logo) void localDb.from('settings').upsert({ id: 1, logo_data_url: logo }).eq('id', 1).then(({ error }) => { if (!error) window.dispatchEvent(new Event('pharmacy-settings-updated')); });
  }, [mayChangeSettings, settings.logo_data_url, settings.id]);
  useEffect(() => {
    const businessLogo = logoSettingValue(settings.logo_data_url);
    if (businessLogo === undefined) return;
    setLogo(businessLogo);
    try {
      if (businessLogo) localStorage.setItem('pm-pharmacy-logo', businessLogo);
      else localStorage.removeItem('pm-pharmacy-logo');
    } catch { /* ignore */ }
  }, [settings.logo_data_url]);
  useEffect(() => { void loadReportTemplates().catch(() => undefined); const h = () => void loadReportTemplates().catch(() => undefined); window.addEventListener('pharmacy-templates-saved', h); return () => window.removeEventListener('pharmacy-templates-saved', h); }, []);

  useEffect(() => {
    try {
      const f = localStorage.getItem('pm-font-family'); const s = localStorage.getItem('pm-font-size');
      if (f) document.documentElement.style.setProperty('--pm-font-family', f);
      if (s) document.documentElement.style.setProperty('--pm-font-size', `${Number(s)}px`);
    } catch { /* storage unavailable */ }
    const onAppearance = (event: Event) => {
      const d = (event as CustomEvent<{ pharmacyLogo?: string; fontFamily?: string; fontSize?: number }>).detail;
      if (d?.pharmacyLogo !== undefined) setLogo(d.pharmacyLogo);
      if (d?.fontFamily) document.documentElement.style.setProperty('--pm-font-family', d.fontFamily);
      if (d?.fontSize) document.documentElement.style.setProperty('--pm-font-size', `${d.fontSize}px`);
    };
    window.addEventListener('pharmacy-appearance-updated', onAppearance);
    return () => window.removeEventListener('pharmacy-appearance-updated', onAppearance);
  }, []);

  useEffect(() => {
    let alive = true;
    const check = async () => { const r = await localDb.rpc('business_day_status'); if (alive && r.data) setDayClosed(!!r.data.closed); };
    void check();
    const t = window.setInterval(check, 60000);
    window.addEventListener('pharmacy-day-status-changed', check);
    return () => { alive = false; window.clearInterval(t); window.removeEventListener('pharmacy-day-status-changed', check); };
  }, []);

  useEffect(() => {
    if (!accountOpen) return;
    const close = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('[data-account-menu]')) setAccountOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [accountOpen]);
  useEffect(() => {
    if (accountOpen) accountMenuRef.current?.querySelector<HTMLElement>('[data-account-menu-item]')?.focus();
  }, [accountOpen]);
  const handleAccountMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!accountOpen) return;
    const root = accountMenuRef.current;
    if (!root) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setAccountOpen(false);
      root.querySelector<HTMLButtonElement>(':scope > button')?.focus();
      return;
    }
    const items = Array.from(root.querySelectorAll<HTMLElement>('[data-account-menu-item]'));
    const current = items.indexOf(event.target as HTMLElement);
    const trigger = event.target === root.querySelector(':scope > button');
    const next = trigger && event.key === 'ArrowDown' ? 0
      : trigger && event.key === 'ArrowUp' ? items.length - 1
      : navigationIndexForKey(event.key, current, items.length, 'vertical');
    if (next === current || next < 0) return;
    event.preventDefault();
    items[next]?.focus();
  };
  const handleSidebarNavigationKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && mobileOpen) {
      event.preventDefault();
      setMobileOpen(false);
      document.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')?.focus();
      return;
    }
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.pm-nav-btn'));
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    if (current < 0) return;
    const next = navigationIndexForKey(event.key, current, buttons.length, 'vertical');
    if (next === current || next < 0) return;
    event.preventDefault();
    buttons[next].focus();
  };
  useEffect(() => {
    const handleRadioGroupKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const radio = target.closest<HTMLElement>('[role="radio"]');
      const group = radio?.closest('[role="radiogroup"]');
      if (!radio || !group) return;
      const options = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]:not([disabled])'));
      const current = options.indexOf(radio);
      const next = navigationIndexForKey(event.key, current, options.length, 'both');
      if (next === current || next < 0) return;
      event.preventDefault();
      options[next].focus();
      options[next].click();
    };
    document.addEventListener('keydown', handleRadioGroupKeyDown);
    return () => document.removeEventListener('keydown', handleRadioGroupKeyDown);
  }, []);

  // Retail / Wholesale switch: shown when Wholesale is on and this person may use it.
  const mode = getMode(); const wholesale = mode === 'wholesale';
  const mayWholesale = profile?.role === 'admin' ? adminCan('admin_wholesale') : hasPermission('can_use_wholesale');
  const mayRetail = profile?.role === 'admin' ? adminCan('admin_retail') : hasPermission('can_use_retail');
  const ed = editionOf(settings);
  // The switch shows only to people allowed on both sides.
  const showSwitch = ed === 'both' && mayWholesale && mayRetail;
  // System locked to one side by the main administrator: keep this window on it.
  useEffect(() => { if (!settings.id || !profile) return; const toW = ed === 'wholesale' || (ed === 'both' && !mayRetail && mayWholesale); const toR = ed === 'retail' || (ed === 'both' && !mayWholesale && mayRetail); if (toW && mode !== 'wholesale') switchMode('wholesale'); else if (toR && mode === 'wholesale') switchMode('retail'); }, [ed, mode, settings.id, profile, mayRetail, mayWholesale]);
  useEffect(() => { try { const m = sessionStorage.getItem('pm-mode-msg'); if (m) { sessionStorage.removeItem('pm-mode-msg'); toast(m, 'info'); } } catch { /* ignore */ } }, []);
  useEffect(() => { document.documentElement.dataset.mode = mode; }, [mode]);
  const changeMode = async (m: 'retail' | 'wholesale') => {
    if (m === mode) return;
    if (!online) { toast('Switching needs the main computer. Try again when it is on.', 'error'); return; }
    if (hasUnsavedSale() && !(await confirmDialog({ title: `Switch to ${m === 'wholesale' ? 'Wholesale' : 'Retail'}?`, message: 'The open sale will be cleared.', confirmLabel: 'Switch' }))) return;
    switchMode(m);
  };
  // One sliding switch: green for Retail, amber for Wholesale. Alt+W switches.
  useEffect(() => {
    if (!showSwitch) return;
    const k = (e: KeyboardEvent) => { if (e.altKey && (e.key === 'w' || e.key === 'W')) { e.preventDefault(); void changeMode(wholesale ? 'retail' : 'wholesale'); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  });
  const ModeSwitch = showSwitch ? (
    <div className="relative inline-grid grid-cols-2 rounded-full bg-slate-100 p-0.5 text-xs font-semibold ring-1 ring-slate-200" role="radiogroup" aria-label="Retail or Wholesale" title="Switch Retail / Wholesale" data-testid="mode-switch">
      <span aria-hidden="true" className={`absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-full shadow-sm transition-transform duration-200 ${wholesale ? 'translate-x-full bg-amber-500' : 'translate-x-0 bg-brand-600'}`} />
      <button type="button" role="radio" aria-label="Retail" aria-checked={!wholesale} onClick={() => void changeMode('retail')} className={`relative z-10 px-3 py-1.5 inline-flex items-center justify-center gap-1.5 rounded-full transition-colors ${!wholesale ? 'text-white' : 'text-slate-600 hover:text-slate-900'}`}><Store size={13} /> <span className="hidden sm:inline">Retail</span></button>
      <button type="button" role="radio" aria-label="Wholesale" aria-checked={wholesale} onClick={() => void changeMode('wholesale')} className={`relative z-10 px-3 py-1.5 inline-flex items-center justify-center gap-1.5 rounded-full transition-colors ${wholesale ? 'text-white' : 'text-slate-600 hover:text-slate-900'}`}><Warehouse size={13} /> <span className="hidden sm:inline">Wholesale</span></button>
    </div>
  ) : null;

  const go = (p: Page) => { setPage(p); setMobileOpen(false); window.scrollTo({ top: 0 }); };
  // While the main computer is off only the POS and Customers work; other menu items are dimmed.
  const [online, setOnline] = useState(isServerOnline());
  useEffect(() => { const h = () => setOnline(isServerOnline()); window.addEventListener(OFFLINE_EVENT, h); return () => window.removeEventListener(OFFLINE_EVENT, h); }, []);
  const worksOffline = (id: Page) => id === 'pos' || id === 'customers';
  const visible = (i: NavItem) => canOpenPage(i.id, profile?.role, hasPermission, settings, adminCan, hasMainAdmin) && (i.id !== 'archives' || canArchiveAnyModule(profile));
  const visibleNavItems = NAV_ITEMS.filter(visible);
  const visibleNavItemsRef = useRef(visibleNavItems); visibleNavItemsRef.current = visibleNavItems;
  const pageRef = useRef(page); pageRef.current = page;
  const goRef = useRef(go); goRef.current = go;
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');
  const [quickSelection, setQuickSelection] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const openQuickOpen = useRef(() => {
    setQuickSearch('');
    setQuickSelection(0);
    setQuickOpen(true);
  });
  useEffect(() => listenForQuickOpen(() => openQuickOpen.current()), []);
  useEffect(() => listenForAltNumberShortcuts(() => Math.min(10, visibleNavItemsRef.current.length), (index) => {
    if (pageRef.current === 'reports') return;
    const item = visibleNavItemsRef.current[index];
    if (item) goRef.current(item.id);
  }, () => pageRef.current !== 'reports'), []);
  const filteredQuickItems = visibleNavItems.filter((item) => `${item.label} ${item.id}`.toLowerCase().includes(quickSearch.trim().toLowerCase()));
  const selectQuickItem = (item: NavItem) => { setQuickOpen(false); go(item.id); };
  // Two initials from the first and last name ("Grace Namuli" -> "GN"); one for a single name.
  const initial = (() => { const parts = (profile?.full_name || '').trim().split(/\s+/).filter(Boolean); if (!parts.length) return '?'; return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0][0]).toUpperCase(); })();

  const Sidebar = (
    <div className="flex flex-col h-full pm-sidebar">
      <div className="flex items-center gap-3 px-4 py-4 border-b border-white/10">
        <div className="w-10 h-10 rounded-xl overflow-hidden bg-white flex items-center justify-center shrink-0 shadow-sm ring-1 ring-white/20">
          <img src={logo || '/pharmacy-manager-icon.png'} alt="" className="w-full h-full object-contain" />
        </div>
        <div className="min-w-0 leading-tight">
          <div className="font-semibold text-white text-[0.95rem] tracking-tight break-words">{pharmacyName}</div>
          <div className="text-[0.7rem] text-white/55">{appName}{wholesale && <span className="ml-1.5 rounded bg-amber-500 px-1.5 py-px text-[0.6rem] font-bold uppercase tracking-wider text-white">Wholesale</span>}</div>
        </div>
      </div>
      <nav className="flex-1 px-2.5 py-3 overflow-y-auto space-y-0.5" aria-label="Main" onKeyDown={handleSidebarNavigationKeyDown}>
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          return (
            <button key={item.id} type="button" onClick={() => go(item.id)} disabled={!online && !worksOffline(item.id)} aria-label={item.label} aria-current={page === item.id ? 'page' : undefined} title={!online && !worksOffline(item.id) ? 'Reconnect to the main computer to use this module' : undefined} className={`pm-nav-btn w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition ${!online && !worksOffline(item.id) ? 'opacity-40 cursor-not-allowed' : ''}`}>
              <Icon size={17} className="shrink-0 opacity-90" />
              <span className="min-w-0 flex-1 text-left">{item.label}</span>
              {!online && worksOffline(item.id) && <span className="text-[0.6rem] uppercase tracking-wide text-amber-300">offline OK</span>}
            </button>
          );
        })}
      </nav>
      <div className="px-2.5 py-3 border-t border-white/10">
        <button type="button" onClick={() => setShortcutsOpen(true)} className="w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-white/80 hover:bg-white/10 hover:text-white" aria-label="Open keyboard shortcuts reference">
          <Keyboard size={17} className="shrink-0" />
          <span>Keyboard shortcuts</span>
        </button>
        <div className="px-1.5 pt-2 text-[0.7rem] text-white/40 space-y-0.5"><div>Business date: {formatDate(new Date())}</div><div>by <a href={`mailto:${VENDOR.email}`} className="text-white/60 hover:text-white">{VENDOR.name}</a></div></div>
      </div>
    </div>
  );

  const AccountMenu = (
    <div data-account-menu ref={accountMenuRef} onKeyDown={handleAccountMenuKeyDown} className="relative">
      <button type="button" onClick={() => setAccountOpen((v) => !v)} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white pl-1.5 pr-2 py-1 hover:bg-slate-50" aria-expanded={accountOpen}>
        <span className="min-w-7 h-7 px-1 rounded-md bg-brand-100 text-brand-800 flex items-center justify-center font-semibold text-[0.78rem] tracking-wide" aria-hidden="true">{initial}</span>
        <span className="hidden sm:block text-left leading-tight max-w-[12rem]"><span className="block text-xs font-semibold text-slate-800 truncate">{profile?.full_name}</span><span className="block text-[0.68rem] text-slate-500">{profile ? (isOwner ? (hosted ? 'Pharmacy owner' : 'Main administrator') : profile.job_title || ROLE_LABEL[profile.role]) : ''}</span></span>
        <ChevronDown size={14} className="text-slate-400" />
      </button>
      {accountOpen && (
        <div className="absolute right-0 mt-2 w-64 rounded-xl border border-slate-200 bg-white shadow-pop z-40 p-1.5">
          <div className="px-2.5 py-2 border-b border-slate-100 mb-1"><div className="text-sm font-semibold text-slate-800">{profile?.full_name}</div><div className="text-xs text-slate-500 break-all">{profile?.email}</div></div>
          {!hosted && <button type="button" data-account-menu-item onClick={() => { setAccountOpen(false); setPasswordOpen(true); }} className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm text-slate-700 hover:bg-slate-50"><KeyRound size={15} /> Change my password</button>}
          <button type="button" data-account-menu-item onClick={() => { setAccountOpen(false); void signOut(); }} className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm text-red-600 hover:bg-red-50"><LogOut size={15} /> Sign out / switch user</button>
        </div>
      )}
    </div>
  );

  const title = NAV_ITEMS.find((i) => i.id === page)?.label || '';
  return (
    <div className={`pm-shell ${sidebarCollapsed ? 'pm-shell-sidebar-collapsed' : ''}`}>
      <aside id="modules-sidebar" className={`hidden ${sidebarCollapsed ? '' : 'lg:block sticky top-0 h-screen no-print'}`}>{Sidebar}</aside>
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex no-print">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] h-full">{Sidebar}</aside>
          <button type="button" aria-label="Close menu" onClick={() => setMobileOpen(false)} className="relative m-3 h-9 w-9 rounded-lg bg-white/90 flex items-center justify-center"><X size={20} /></button>
        </div>
      )}
      <div className="min-w-0 flex flex-col">
        {wholesale && <div className="no-print h-1 bg-amber-500" data-testid="wholesale-band" title="Wholesale" />}
        <header className="sticky top-0 z-20 h-14 px-4 lg:px-6 flex items-center justify-between gap-3 bg-white/85 backdrop-blur-md border-b border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.04)] no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button type="button" className="lg:hidden text-slate-600" aria-label="Open menu" onClick={() => setMobileOpen(true)}><Menu size={22} /></button>
            <button type="button" className="hidden lg:inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900" aria-label={sidebarCollapsed ? 'Show modules sidebar' : 'Collapse modules sidebar'} title={sidebarCollapsed ? 'Show modules sidebar' : 'Collapse modules sidebar'} aria-expanded={!sidebarCollapsed} aria-controls="modules-sidebar" onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}>
              {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
            <span className="font-semibold tracking-tight text-slate-900 truncate">{title}</span>
            {wholesale && <span className="hidden md:inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[0.68rem] font-bold uppercase tracking-wider text-white" data-testid="wholesale-indicator"><Warehouse size={11} /> Wholesale</span>}
            {dayClosed && <span className="hidden sm:inline-flex items-center gap-1 text-xs font-medium text-amber-800 bg-amber-50 ring-1 ring-amber-200 rounded-md px-2 py-0.5"><Lock size={12} /> Business day closed</span>}
          </div>
          <div className="flex items-center gap-2">
            {ModeSwitch}
            {!showSwitch && wholesale && ed !== 'wholesale' && mayRetail && <Button size="sm" variant="outline" onClick={() => switchMode('retail')}>Back to Retail</Button>}
            <Button size="sm" variant="outline" aria-label="Quick open modules" title="Quick open modules" onClick={() => openQuickOpen.current()}><Search size={14} /><span className="hidden xl:inline">Quick open</span></Button>
            <Button size="sm" variant="outline" aria-label={fullscreen ? 'Exit full screen' : 'Expand to full screen'} title={`${fullscreen ? 'Exit full screen' : 'Expand to full screen'} (Ctrl+Alt+F)`} onClick={toggleFullscreen}>{fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}<span className="hidden xl:inline">{fullscreen ? 'Exit full screen' : 'Expand screen'}</span></Button>
            <Button size="sm" variant="outline" aria-label="Keyboard shortcuts" title="Show all keyboard shortcuts" onClick={() => setShortcutsOpen(true)}><Keyboard size={14} /><span>Shortcuts</span></Button>
            <ExpiryBell alert={expiry} />
            {pendingUpdates > 0 && <Button size="sm" variant="outline" onClick={openUpdates} title="A new version was found"><Sparkles size={14} className="text-amber-500" /> <span className="hidden sm:inline">Update ready</span></Button>}
            {canInstall() && <Button size="sm" variant="outline" onClick={async () => { if ((await promptInstall()) === 'accepted') toast(`Installed. Open ${appName} from the desktop or Start menu.`, 'success'); }} title="Install Pharmacy Manager as an app on this device"><MonitorDown size={14} /> <span className="hidden sm:inline">Install app</span></Button>}
            {AccountMenu}
          </div>
        </header>
        {newVersion && <div className="no-print bg-brand-700 text-white text-sm px-4 py-2 flex flex-wrap items-center justify-center gap-3" role="status" data-testid="new-version"><Sparkles size={15} /> A new version is installed ({newVersion.split(' ')[0]}). Finish the sale, then reload. <button type="button" onClick={() => void reloadToNewVersion()} className="rounded-md bg-white text-brand-800 font-semibold px-3 py-1 text-xs">Reload now</button></div>}
        <main className="flex-1 min-w-0 w-full p-4 sm:p-6 lg:p-8 pm-page-enter" key={page}>
          <div className="mx-auto w-full max-w-[1680px]">
            {updateProgress?.active && <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950" role="status"><MonitorDown size={17} className="shrink-0" /><div className="min-w-[14rem] flex-1"><strong>{updateProgress.restarting ? 'Update is finishing.' : 'Update is running in the background.'}</strong> {updateProgress.restarting ? 'Expect a brief reconnect while the main computer restarts.' : `You can continue working in other modules${updateProgress.step ? `; current step: ${updateProgress.step}` : ''}.`}</div>{isOwner && <Button size="sm" variant="outline" onClick={openUpdates}>View update progress</Button>}</div>}
            {page === 'pos' && <IntegrationQuickActions setPage={go} />}
            <OfflineBanner onOpenPos={() => go('pos')} isPos={page === 'pos'} />
            {children}
          </div>
        </main>
        <footer className="no-print border-t border-slate-200 px-4 lg:px-7 py-3"><VendorCredit /></footer>
      </div>
      {passwordOpen && !hosted && <ChangePasswordModal onClose={() => setPasswordOpen(false)} />}
      <ExpiryAlertModal alert={expiry} onOpenProducts={() => go('products')} />
      {readyFile && (
        <Modal open onClose={() => { try { sessionStorage.setItem('pm-update-dismissed', readyFile.name); } catch { /* ignore */ } setReadyFile(null); }} title="New version ready" subtitle={readyFile.inspected?.version || readyFile.name} size="sm" footer={<>
          <Button variant="secondary" onClick={() => { try { sessionStorage.setItem('pm-update-dismissed', readyFile.name); } catch { /* ignore */ } setReadyFile(null); }}>Later</Button>
          <Button onClick={() => { try { sessionStorage.setItem('pm-update-dismissed', readyFile.name); sessionStorage.setItem('pm-install-file', readyFile.name); } catch { /* ignore */ } setReadyFile(null); openUpdates(); }} data-testid="install-now"><Sparkles size={15} /> Install now</Button>
        </>}>
          <div className="space-y-2 text-sm text-slate-700" data-testid="update-ready">
            <p>The system found <strong>{readyFile.name}</strong> on this computer and checked it.</p>
            {readyFile.inspected?.notes && <p className="text-slate-600 bg-slate-50 rounded-lg px-3 py-2 whitespace-pre-line">{readyFile.inspected.notes.slice(0, 400)}</p>}
            <p className="text-xs text-slate-500">Backed up and tested first. Tills pause a few seconds.</p>
          </div>
        </Modal>
      )}
      <Modal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} title="Keyboard shortcuts" subtitle="All Pharmacy Manager keyboard shortcuts" size="lg">
        <div className="space-y-5 text-sm">
          <section>
            <h4 className="font-semibold text-slate-900">Expand the app</h4>
            <p className="mt-1 text-slate-600">Use the expand button in the top bar or press <kbd className="rounded border px-1 font-mono">Ctrl+Alt+F</kbd>. Press it again or use Esc to return to the normal screen.</p>
          </section>
          <section>
            <h4 className="font-semibold text-slate-900">Moving through the app</h4>
            <p className="mt-1 text-slate-600">Use Tab / Shift+Tab to move between controls and Enter to activate the focused control. Use arrow keys within the main menu, tab strips, choice groups, and open menus; Home / End jump to the first / last item. Esc closes an open menu or dialog. Text fields and native dropdowns keep their normal browser key behavior.</p>
          </section>
          <section>
            <h4 className="font-semibold text-slate-900">Open a module</h4>
            <p className="mt-1 text-xs text-slate-500">The shortcut number follows the visible module order in the menu.</p>
            <div className="mt-2 grid gap-1 sm:grid-cols-2">
              {visibleNavItems.map((item, index) => {
                const Icon = item.icon;
                return <div key={item.id} className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2"><Icon size={15} className="text-slate-500" /><span className="flex-1">{item.label}</span><kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs">{directShortcutLabel(index) || 'Quick open'}</kbd></div>;
              })}
            </div>
            <p className="mt-2 text-xs text-slate-500">Press <kbd className="rounded border px-1 font-mono">Ctrl+Alt+K</kbd> or select Quick open to search any available module. In the search box, use ↑/↓ and Enter.</p>
          </section>
          <section className="border-t border-slate-100 pt-4">
            <h4 className="font-semibold text-slate-900">Reports</h4>
            <p className="mt-1 text-slate-600">On the Reports page, <kbd className="rounded border px-1 font-mono">Alt+1</kbd>–<kbd className="rounded border px-1 font-mono">Alt+9</kbd> and <kbd className="rounded border px-1 font-mono">Alt+0</kbd> open the first ten available reports in their alphabetical list. Use Search reports for the rest.</p>
          </section>
          <section className="border-t border-slate-100 pt-4">
            <h4 className="font-semibold text-slate-900">Other shortcuts</h4>
            <dl className="mt-2 grid gap-2 sm:grid-cols-[12rem_1fr]">
              <dt><kbd className="rounded border px-1 font-mono text-xs">Alt+W</kbd></dt><dd className="text-slate-600">Switch Retail / Wholesale when you have access to both.</dd>
              <dt><kbd className="rounded border px-1 font-mono text-xs">Enter</kbd></dt><dd className="text-slate-600">POS: add a barcode, exact-name or only matching product; use ↑/↓ then Enter when several products match. After editing a cart quantity or price, Enter returns to product search. Purchases search: choose the first product result. Settings folder field: open the entered folder. New expense category: add the category.</dd>
              <dt><kbd className="rounded border px-1 font-mono text-xs">F4</kbd></dt><dd className="text-slate-600">POS product search: open payment for the current sale. Sale validation still applies before checkout.</dd>
              <dt><kbd className="rounded border px-1 font-mono text-xs">Esc</kbd></dt><dd className="text-slate-600">POS: clear product search. Purchases: close product search results. Network menu, dialogs, and document preview: close the current view.</dd>
            </dl>
          </section>
          <p className="border-t border-slate-100 pt-3 text-xs text-slate-500">Global Alt-number, Ctrl+Alt+K and Ctrl+Alt+F shortcuts do not activate while focus is in a text field or dialog.</p>
        </div>
      </Modal>
      <Modal open={quickOpen} onClose={() => setQuickOpen(false)} title="Quick open" subtitle="Search for a module." size="sm">
        <input
          autoFocus
          value={quickSearch}
          onChange={(event) => { setQuickSearch(event.target.value); setQuickSelection(0); }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              const next = navigationIndexForKey(event.key, quickSelection, filteredQuickItems.length, 'vertical');
              if (next >= 0 && next !== quickSelection) { event.preventDefault(); setQuickSelection(next); }
            }
            if (event.key === 'Enter' && filteredQuickItems[quickSelection]) { event.preventDefault(); selectQuickItem(filteredQuickItems[quickSelection]); }
            if (event.key === 'Escape') { event.preventDefault(); setQuickOpen(false); }
          }}
          placeholder="Search modules…"
          aria-label="Search modules"
          className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        />
        <div className="mt-3 max-h-[50vh] overflow-y-auto">
          {filteredQuickItems.length ? filteredQuickItems.map((item, index) => {
            const Icon = item.icon;
            return <button key={item.id} type="button" onMouseEnter={() => setQuickSelection(index)} onClick={() => selectQuickItem(item)} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm ${index === quickSelection ? 'bg-brand-50 text-brand-800' : 'text-slate-700 hover:bg-slate-50'}`}><Icon size={16} /><span className="flex-1">{item.label}</span></button>;
          }) : <p className="px-3 py-5 text-center text-sm text-slate-500">No modules match that search.</p>}
        </div>
      </Modal>
    </div>
  );
}

function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState(''); const [next, setNext] = useState(''); const [again, setAgain] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const save = async () => {
    setError('');
    if (next.length < 6) { setError('The new password must be at least 6 characters.'); return; }
    if (next !== again) { setError('The two new passwords do not match.'); return; }
    setBusy(true);
    const r = await localDb.rpc('change_my_password', { p_current: current, p_new: next });
    setBusy(false);
    if (r.error) { setError(r.error.message); return; }
    toast('Your password has been changed.', 'success'); onClose();
  };
  return (
    <Modal open onClose={onClose} title="Change my password" size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} loading={busy}>Change password</Button></>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Input label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
        <Input label="New password" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} hint="At least 6 characters." />
        <Input label="Repeat new password" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}
