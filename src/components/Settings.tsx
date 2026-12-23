 
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest, localDb, serverVersion, exportLocalBackup, localStorageStatus, listServerBackups, restoreServerBackup, ServerBackupFile, todayKey, formatDate, formatDateTime } from '@/lib/local-db';
import { downloadExcelBackup, readBackupFile, restoreBackup } from '@/lib/backup';
import { Settings as SettingsType, Profile, Role, DispenserPermissions, DispenserPermission, ALL_DISPENSER_PERMISSIONS, AdminPermissions, AdminPermission, ALL_ADMIN_PERMISSIONS, JOB_TITLES, isBlocked, presetPermissions, GLOBAL_STAFF_KEYS, GLOBAL_ADMIN_KEYS, DEFAULT_RECEIPT_NOTICE, Product, tracksBatch, tracksExpiry, tracksManufactureDate, RECORD_ARCHIVE_MODULES, RecordArchivePermissions } from '@/lib/types';
import { Button, Card, CardHeader, Input, PhoneInput, Select, PageHeader, Badge, Modal, Tabs, Checkbox, Loading, SearchInput, EmptyState, toast, confirmDialog, promptDialog, CollapsibleSection } from '@/components/ui';
import { Save, Trash2, Plus, ShieldCheck, Download, Upload, RefreshCw, KeyRound, HardDrive, Crown, FileSpreadsheet, RotateCcw, Eraser, Pencil } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { formatPhone } from '@/lib/phone';
import { adminCreateStaff, adminDeleteUser, adminResetPassword } from '@/lib/admin';
import { InstallAppCard, UpdatesPanel } from '@/components/Updates';
import { OwnerAccess } from '@/components/MainAdmin';
import { DeviceAccessCard } from '@/components/Network';
import { ThemePicker } from '@/components/ThemePicker';
import { AboutCard } from '@/components/Vendor';
import { getMode, switchMode } from '@/lib/mode';
import { editionOf, type Edition } from '@/lib/types';
import { ReportTemplate, readTemplateFile, readLogoFile, loadReportTemplates, templateList, TEMPLATES_EVENT, letterheadHtml, templateById, setLetterheadAlign, setLetterheadOffset, setBranding } from '@/lib/letterhead';
import { exportPDF } from '@/lib/exports';
import { getAlertPreferences, saveAlertPreferences, type AlertPreferences } from '@/lib/alertPreferences';
import { backupSettings, saveBackupSettings, browseFolders, backupNow, askNotificationPermission, notificationsSupported, notificationsAllowed, type BackupSettingsInfo, type FolderListing } from '@/lib/backupNotices';
import { Bell, FolderOpen, Folder, ArrowUp, Clock } from 'lucide-react';
import { takeAuditTarget } from '@/lib/auditTarget';
import { DEFAULT_PRINT_ITEMS_PER_PAGE, isValidPrintItemsPerPage, normalizePrintItemsPerPage } from '@/lib/invoiceLayout';

type Tab = 'business' | 'security' | 'reports' | 'staff' | 'backup' | 'network' | 'tracking' | 'access' | 'integrations' | 'business_mode' | 'system' | 'appearance' | 'about';
export function Settings({ initialTab }: { initialTab?: Tab } = {}) {
  const { adminCan, isOwner, hosted, canViewEfris, canViewGlovo } = useAuth();
  const localMainComputer = typeof window !== 'undefined' && ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname.toLowerCase());
    const allowed = useMemo<Record<Tab, boolean>>(() => ({ business: adminCan('admin_settings'), security: adminCan('admin_settings'), reports: adminCan('admin_letterhead'), staff: adminCan('admin_manage_staff') && !hosted, backup: adminCan('admin_backups') && !hosted, network: adminCan('admin_device_access') && !hosted, tracking: adminCan('admin_settings'), access: isOwner && !hosted, integrations: isOwner && !hosted && (canViewEfris || canViewGlovo), business_mode: isOwner && !hosted, system: isOwner && !hosted, appearance: true, about: true }), [adminCan, isOwner, hosted, canViewEfris, canViewGlovo, localMainComputer]);
  const firstTab = useMemo(() => (Object.keys(allowed) as Tab[]).find((t) => allowed[t]) || 'appearance', [allowed]);
  // Opens on the tab asked for (Update ready), else the one last used, also after switching Retail / Wholesale.
  const [tab, setTabState] = useState<Tab>(() => {
    if (initialTab && allowed[initialTab]) return initialTab;
    try {
      const requested = (sessionStorage.getItem('pm-settings-tab') || sessionStorage.getItem('pm-settings-tab-last')) as Tab | 'updates' | null;
      sessionStorage.removeItem('pm-settings-tab');
      if (requested === 'updates') {
        return allowed.system ? 'system' : firstTab;
      }
      if (requested && allowed[requested]) return requested;
    } catch { /* ignore */ }
    return firstTab;
  });
  const setTab = useCallback((t: Tab) => { setTabState(t); try { sessionStorage.setItem('pm-settings-tab-last', t); } catch { /* ignore */ } }, []);
  useEffect(() => {
    const openAdminUpdates = () => {
      if (allowed.system) setTabState('system');
    };
    window.addEventListener('pm-open-admin-updates', openAdminUpdates);
    return () => window.removeEventListener('pm-open-admin-updates', openAdminUpdates);
  }, [allowed.system]);
  useEffect(() => {
    const target = takeAuditTarget('settings');
    if (!target) return;
    const requested: Tab = target.entity === 'profile' || target.entity === 'profiles' || target.entity === 'staff'
      ? 'staff'
      : target.entity === 'report_templates' ? 'reports'
        : target.entity === 'network' ? 'network'
          : target.entity === 'security' ? 'security' : 'business';
    setTab(allowed[requested] ? requested : firstTab);
  }, [allowed, firstTab, setTab]);
  const show = allowed[tab] ? tab : firstTab;
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => { void serverVersion().then(setVersion); }, []);
  return (
    <div>
      <PageHeader title={getMode() === 'wholesale' ? 'Admin Controls - Wholesale' : 'Admin Controls'} subtitle="One place for authorized business, staff, security, backups and system controls." />
      <Tabs tabs={[{ id: 'business', label: 'Business', hidden: !allowed.business }, { id: 'tracking', label: 'Product tracking', hidden: !allowed.tracking }, { id: 'security', label: 'Security & sign-out', hidden: !allowed.security }, { id: 'reports', label: 'Reports & letterhead', hidden: !allowed.reports }, { id: 'staff', label: 'Staff & access', hidden: !allowed.staff }, { id: 'backup', label: 'Backups', hidden: !allowed.backup }, { id: 'network', label: 'Device access', hidden: !allowed.network }, { id: 'integrations', label: 'Integrations', hidden: !allowed.integrations }, { id: 'business_mode', label: 'Retail & Wholesale', hidden: !allowed.business_mode }, { id: 'access', label: 'Owner & access', hidden: !allowed.access }, { id: 'system', label: 'System & updates', hidden: !allowed.system }, { id: 'appearance', label: 'Appearance' }, { id: 'about', label: 'About & support' }]} value={show} onChange={setTab} />
      {show === 'business' && <BusinessSettings />}
      {show === 'tracking' && <ProductTrackingSettings />}
      {show === 'security' && <SecuritySettings />}
      {show === 'reports' && <ReportSettings />}
      {show === 'staff' && <StaffSettings />}
      {show === 'backup' && <BackupSettings />}
      {show === 'network' && <div className="max-w-5xl space-y-4">{adminCan('admin_device_access') && <DeviceAccessCard />}</div>}
      {show === 'integrations' && <div className="max-w-4xl space-y-6"><EfrisSettings /><GlovoSettings /></div>}
      {show === 'business_mode' && <WholesaleSettings />}
      {show === 'access' && <OwnerAccess />}
      {show === 'system' && <div className="max-w-4xl space-y-4"><UpdatesPanel /><div className="max-w-xl"><InstallAppCard /></div><DemoData /></div>}
      {show === 'appearance' && <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start"><ThemePicker /><div className="space-y-4"><GlobalFeedbackSoundCard /><NotificationsCard /><AppearanceSettings /><InstallAppCard /></div></div>}
      {show === 'about' && <div className="max-w-xl"><AboutCard version={version} /></div>}
    </div>
  );
}

type ProductTrackingRow = Pick<Product, 'id' | 'name' | 'item_type' | 'track_batch' | 'track_expiry' | 'track_manufacture_date'> & { product_code?: string | null };
type ProductTrackingField = 'track_batch' | 'track_expiry' | 'track_manufacture_date';

function ProductTrackingSettings() {
  const [products, setProducts] = useState<ProductTrackingRow[] | null>(null);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await localDb.from('products').select('id, name, product_code, item_type, track_batch, track_expiry, track_manufacture_date').order('name');
    if (error) { toast(error.message, 'error'); setProducts([]); return; }
    setProducts((data || []) as ProductTrackingRow[]);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const query = search.trim().toLowerCase();
  const filtered = (products || []).filter((p) => !query || [p.name, p.product_code].some((value) => value?.toLowerCase().includes(query)));
  const update = async (product: ProductTrackingRow, field: ProductTrackingField, value: boolean) => {
    setSaving(product.id);
    const tracking = { track_batch: tracksBatch(product), track_expiry: tracksExpiry(product), track_manufacture_date: tracksManufactureDate(product), [field]: value };
    const { error } = await localDb.from('products').update(tracking).eq('id', product.id);
    setSaving(null);
    if (error) { toast(error.message, 'error'); return; }
    setProducts((current) => (current || []).map((p) => p.id === product.id ? { ...p, ...tracking } : p));
    toast(`${product.name} tracking settings saved.`, 'success');
  };
  return (
    <div className="max-w-6xl">
      <CollapsibleSection id="settings-product-tracking" title="Product tracking" subtitle="Choose which stock details are collected for each product">
        <div className="p-4 space-y-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Search product name or codeΓÇª" />
          <p className="text-xs text-slate-500">When batch numbers are off, Pharmacy Manager still keeps internal stock lots. Turning expiry tracking off stops expiry checks for that product. Existing records are preserved.</p>
          {products === null ? <Loading /> : filtered.length === 0 ? <EmptyState message={query ? 'No products match that search.' : 'No products have been added yet.'} /> : (
            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
              {filtered.map((product) => (
                <div key={product.id} className="grid grid-cols-1 xl:grid-cols-[minmax(12rem,1fr)_repeat(3,minmax(12rem,1fr))] gap-3 p-3 items-center">
                  <div className="min-w-0"><div className="font-medium text-sm text-slate-900">{product.name}</div><div className="text-xs text-slate-500">{product.product_code || product.item_type || 'Product'}</div></div>
                  <Checkbox label="Batch / lot number" description="Require supplier batch numbers" checked={tracksBatch(product)} disabled={saving === product.id} onChange={(value) => void update(product, 'track_batch', value)} />
                  <Checkbox label="Expiry date" description="Require dates and block expired stock" checked={tracksExpiry(product)} disabled={saving === product.id} onChange={(value) => void update(product, 'track_expiry', value)} />
                  <Checkbox label="Manufacturing date" description="Require the production date" checked={tracksManufactureDate(product)} disabled={saving === product.id} onChange={(value) => void update(product, 'track_manufacture_date', value)} />
                </div>
              ))}
            </div>
          )}
        </div>
      </CollapsibleSection>
    </div>
  );
}

export function EfrisSettings() {
  const { settings, refreshSettings, isOwner } = useAuth();
  const canManage = isOwner;
  const [branch, setBranch] = useState(settings.efris_branch_id || '');
  const [branchName, setBranchName] = useState(settings.efris_branch_name || '');
  const [device, setDevice] = useState(settings.efris_device_no || '');
  const [deviceMac, setDeviceMac] = useState(settings.efris_device_mac || '');
  const [taxpayerId, setTaxpayerId] = useState(settings.efris_taxpayer_id || '');
  const [userName, setUserName] = useState(settings.efris_user_name || 'admin');
  const [legalName, setLegalName] = useState(settings.efris_legal_name || '');
  const [businessName, setBusinessName] = useState(settings.efris_business_name || '');
  const [buyerType, setBuyerType] = useState(settings.efris_buyer_type || '');
  const [buyerCitizenship, setBuyerCitizenship] = useState(settings.efris_buyer_citizenship || '');
  const [buyerSector, setBuyerSector] = useState(settings.efris_buyer_sector || '');
  const [industryCode, setIndustryCode] = useState(settings.efris_invoice_industry_code || '');
  const [invoiceKind, setInvoiceKind] = useState<'' | '1' | '2'>(settings.efris_invoice_kind || '');
  const [walkInName, setWalkInName] = useState(settings.efris_walkin_buyer_name || '');
  const [paymentCodes, setPaymentCodes] = useState({
    cash: settings.efris_payment_cash_code || '',
    mobileMoney: settings.efris_payment_mobile_money_code || '',
    bank: settings.efris_payment_bank_code || '',
    card: settings.efris_payment_card_code || '',
    credit: settings.efris_payment_credit_code || '',
  });
  const [pfxPath, setPfxPath] = useState('');
  const [password, setPassword] = useState('');
  const [sales, setSales] = useState<any[]>([]);
  const [selectedSales, setSelectedSales] = useState<string[]>([]);
  const [status, setStatus] = useState<{ configured: boolean; transmissionEnabled: boolean; secureCredentialStore: string; certificateThumbprint?: string | null; reason?: string } | null>(null);
  const [testResult, setTestResult] = useState('');
  const [busy, setBusy] = useState(false);
  const localHost = typeof window !== 'undefined' && ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
  const loadSales = async () => {
    const { data } = await localDb.from('sales').select('id, reference, total, created_at, efris_status, efris_error, efris_fdn').eq('status', 'completed').order('created_at', { ascending: false }).limit(50);
    setSales(data || []);
  };
  const loadStatus = async () => {
    try { setStatus(await apiRequest('/api/efris/status')); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };
  useEffect(() => {
    setBranch(settings.efris_branch_id || '');
    setBranchName(settings.efris_branch_name || '');
    setDevice(settings.efris_device_no || '');
    setDeviceMac(settings.efris_device_mac || '');
    setTaxpayerId(settings.efris_taxpayer_id || '');
    setUserName(settings.efris_user_name || 'admin');
    setLegalName(settings.efris_legal_name || '');
    setBusinessName(settings.efris_business_name || '');
    setBuyerType(settings.efris_buyer_type || '');
    setBuyerCitizenship(settings.efris_buyer_citizenship || '');
    setBuyerSector(settings.efris_buyer_sector || '');
    setIndustryCode(settings.efris_invoice_industry_code || '');
    setInvoiceKind(settings.efris_invoice_kind || '');
    setWalkInName(settings.efris_walkin_buyer_name || '');
    setPaymentCodes({
      cash: settings.efris_payment_cash_code || '',
      mobileMoney: settings.efris_payment_mobile_money_code || '',
      bank: settings.efris_payment_bank_code || '',
      card: settings.efris_payment_card_code || '',
      credit: settings.efris_payment_credit_code || '',
    });
  }, [settings.efris_branch_id, settings.efris_branch_name, settings.efris_device_no, settings.efris_device_mac, settings.efris_taxpayer_id, settings.efris_user_name, settings.efris_legal_name, settings.efris_business_name, settings.efris_buyer_type, settings.efris_buyer_citizenship, settings.efris_buyer_sector, settings.efris_invoice_industry_code, settings.efris_invoice_kind, settings.efris_walkin_buyer_name, settings.efris_payment_cash_code, settings.efris_payment_mobile_money_code, settings.efris_payment_bank_code, settings.efris_payment_card_code, settings.efris_payment_credit_code]);
  useEffect(() => {
    void loadSales();
    void loadStatus();
    const timer = window.setInterval(() => void loadSales(), 3000);
    return () => window.clearInterval(timer);
  }, []);
  const save = async () => {
    setBusy(true);
    const { error } = await localDb.from('settings').upsert({
      id: 1, efris_mode: 'manual', efris_branch_id: branch.trim() || null, efris_branch_name: branchName.trim() || null,
      efris_device_no: device.trim() || null, efris_device_mac: deviceMac.trim() || null, efris_taxpayer_id: taxpayerId.trim() || null, efris_user_name: userName.trim() || 'admin',
      efris_legal_name: legalName.trim() || null, efris_business_name: businessName.trim() || null,
      efris_buyer_type: buyerType, efris_buyer_citizenship: buyerCitizenship.trim() || null, efris_buyer_sector: buyerSector.trim() || null,
      efris_invoice_industry_code: industryCode.trim() || null, efris_invoice_kind: invoiceKind || null, efris_walkin_buyer_name: walkInName.trim() || null,
      efris_payment_cash_code: paymentCodes.cash.trim() || null, efris_payment_mobile_money_code: paymentCodes.mobileMoney.trim() || null,
      efris_payment_bank_code: paymentCodes.bank.trim() || null, efris_payment_card_code: paymentCodes.card.trim() || null,
      efris_payment_credit_code: paymentCodes.credit.trim() || null,
    }).eq('id', 1);
    setBusy(false);
    if (error) { toast(error.message, 'error'); return; }
    await refreshSettings();
    toast('EFRIS sandbox settings saved.', 'success');
  };
  const send = async () => {
    if (!selectedSales.length) { toast('Select at least one completed invoice first.', 'error'); return; }
    if (!(await confirmDialog({ title: `Send ${selectedSales.length} invoice${selectedSales.length === 1 ? '' : 's'} to URA EFRIS sandbox?`, message: 'Selected invoices will be sent one at a time. Any timeout or uncertain result must be checked in URA before any retry.', confirmLabel: 'Send selected now' }))) return;
    setBusy(true);
    try {
      const result = await apiRequest('/api/efris/bulk', { saleIds: selectedSales, action: 'manual' }, 'POST');
      const accepted = result.results.filter((r: any) => r.status === 'accepted').length;
      const failed = result.results.length - accepted;
      toast(`EFRIS accepted ${accepted} of ${result.results.length} selected invoice${result.results.length === 1 ? '' : 's'}${failed ? `; ${failed} need review` : ''}.`, failed ? 'error' : 'success');
      setSelectedSales([]);
      await loadSales();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally { setBusy(false); }
  };
  const queueAutomatic = async () => {
    if (!selectedSales.length) { toast('Select at least one completed invoice first.', 'error'); return; }
    if (!(await confirmDialog({ title: `Queue ${selectedSales.length} invoice${selectedSales.length === 1 ? '' : 's'} for automatic sandbox submission?`, message: 'Only the invoices selected now will be submitted automatically. Each is sent once, in order; an uncertain result is never retried automatically.', confirmLabel: 'Queue selected invoices' }))) return;
    setBusy(true);
    try {
      const result = await apiRequest('/api/efris/bulk', { saleIds: selectedSales, action: 'automatic' }, 'POST');
      toast(`${result.queued} invoice${result.queued === 1 ? '' : 's'} queued for automatic EFRIS sandbox submission.`, 'success');
      setSelectedSales([]);
      await loadSales();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally { setBusy(false); }
  };
  const configure = async () => {
    if (!localHost) { toast('Open the app on the pharmacy host at http://localhost:4174 to configure the certificate.', 'error'); return; }
    if (!pfxPath.trim() || !password) { toast('Enter the local PFX file path and certificate password.', 'error'); return; }
    setBusy(true); setTestResult('');
    try {
      await apiRequest('/api/efris/configure', { pfxPath: pfxPath.trim(), password }, 'POST');
      setPassword('');
      setPfxPath('');
      await loadStatus();
      toast('The PFX password was protected with Windows DPAPI for this Windows user.', 'success');
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(false); }
  };
  const testConnection = async () => {
    setBusy(true); setTestResult('');
    try {
      const result = await apiRequest('/api/efris/test', {}, 'POST');
      setTestResult(result.message || 'EFRIS sandbox connection succeeded.');
      toast('EFRIS sandbox key handshake succeeded.', 'success');
    } catch (e) {
      setTestResult(e instanceof Error ? e.message : String(e));
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally { setBusy(false); }
  };
  const clearCredentials = async () => {
    if (!localHost) { toast('Remove the certificate from the pharmacy host at http://localhost:4174.', 'error'); return; }
    if (!(await confirmDialog({ title: 'Remove EFRIS certificate?', message: 'This removes the saved DPAPI-protected password and certificate path from this Windows user profile. It does not delete the PFX file.', confirmLabel: 'Remove certificate' }))) return;
    setBusy(true);
    try { await apiRequest('/api/efris/clear-credentials', {}, 'POST'); await loadStatus(); toast('EFRIS certificate configuration removed.', 'success'); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(false); }
  };
  return <div className="max-w-3xl space-y-4">
    <Card>
      <CardHeader title="URA EFRIS sandbox" subtitle="Main administrator setup; submission actions are available from POS only." />
      <div className="px-4 pb-4 space-y-4">
        <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">Access rule: users and other administrators submit selected invoices from POS. Reports shows read-only EFRIS status; integration setup stays with the main administrator.</p>
        <div role="status" className={`rounded-lg border p-3 text-sm ${status?.configured ? 'border-emerald-300 bg-emerald-50 text-emerald-950' : 'border-amber-300 bg-amber-50 text-amber-950'}`}>
          <strong>{status?.configured ? 'Sandbox certificate configured.' : 'Not configured.'}</strong> {status?.configured ? 'The password is protected with Windows DPAPI and is not stored in pharmacy settings or backups.' : status?.reason || 'Install your URA sandbox certificate below. No certificate or password is included with this update.'}
          {status?.certificateThumbprint && <p className="mt-1 break-all text-xs">Certificate thumbprint: <code>{status.certificateThumbprint}</code></p>}
        </div>
        <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950 space-y-2">
          <strong>Start URA sandbox onboarding</strong>
          <p>Tell URA: <strong>ΓÇ£I need EFRIS System-to-System sandbox onboarding and test access for my pharmacy.ΓÇ¥</strong> Ask for taxpayer/device/branch registration, RSA certificate thumbprint registration, the sandbox taxpayer ID, and the exact item, tax, category, buyer and unit codes. Never send your private key or its password by email or chat.</p>
          <p className="flex flex-wrap gap-x-3 gap-y-1">
            <a className="font-medium underline" href="https://efristest.ura.go.ug/efrissite" target="_blank" rel="noreferrer">URA EFRIS test portal</a>
            <a className="font-medium underline" href="https://efris.ura.go.ug/site/manualDownload/downloadManualById?id=569326253531712032&language=" target="_blank" rel="noreferrer">Official S2S onboarding guide</a>
            <a className="font-medium underline" href="https://efris.ura.go.ug/site/manualDownload/downloadManualById?id=299638647648159087&language=" target="_blank" rel="noreferrer">Official S2S API documentation</a>
            <a className="font-medium underline" href="https://efris.ura.go.ug/site/manualDownload/downloadManualById?id=102729662704726203&language=" target="_blank" rel="noreferrer">Device thumbprint registration guide</a>
          </p>
          <p className="text-xs">Prepare the sandbox PFX/private key and exact URA dictionary values. Configure the key only on the pharmacy host computer; actual submission still requires URA-approved mappings and taxpayer access.</p>
        </div>
        <fieldset disabled={!canManage} className="space-y-4">
        <p className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">Invoices are never submitted just because a sale is completed. Select the specific invoices below, then choose manual submission or automatic queueing.</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Input label="EFRIS branch ID" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="Enter the exact URA-issued branch ID" />
          <Input label="EFRIS branch name" value={branchName} onChange={(e) => setBranchName(e.target.value)} placeholder="Exact URA branch name" />
          <Input label="EFRIS device number" value={device} onChange={(e) => setDevice(e.target.value)} placeholder="Enter the exact URA-registered device number" />
          <Input label="Registered device MAC (12 hex characters)" value={deviceMac} onChange={(e) => setDeviceMac(e.target.value)} placeholder="Exact device MAC registered with URA" />
          <Input label="EFRIS taxpayer ID" value={taxpayerId} onChange={(e) => setTaxpayerId(e.target.value)} placeholder="URA-issued taxpayer ID" />
          <Input label="EFRIS operator/user name" value={userName} onChange={(e) => setUserName(e.target.value)} />
          <Input label="URA-registered seller legal name" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
          <Input label="URA-registered seller business name" value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
          <Select label="Invoice kind (confirm with URA)" value={invoiceKind} onChange={(e) => setInvoiceKind(e.target.value as '' | '1' | '2')}><option value="">Choose URA-confirmed value</option><option value="1">Invoice (code 1)</option><option value="2">Receipt (code 2)</option></Select>
          <Input label="Invoice industry code" value={industryCode} onChange={(e) => setIndustryCode(e.target.value)} placeholder="Exact URA code" />
          <Input label="Buyer type code for walk-in sales" value={buyerType} onChange={(e) => setBuyerType(e.target.value)} placeholder="Exact URA code" />
          <Input label="Buyer citizenship code" value={buyerCitizenship} onChange={(e) => setBuyerCitizenship(e.target.value)} placeholder="Exact URA dictionary value" />
          <Input label="Buyer sector code" value={buyerSector} onChange={(e) => setBuyerSector(e.target.value)} placeholder="Exact URA dictionary value" />
          <Input label="URA-approved walk-in buyer name" value={walkInName} onChange={(e) => setWalkInName(e.target.value)} placeholder="Use only if URA approves a generic walk-in name" />
        </div>
        <div className="rounded-lg border border-slate-200 p-3 space-y-3">
          <strong className="text-sm">Payment method codes</strong>
          <p className="text-xs text-slate-600">Enter the exact EFRIS payment-mode code URA gives you; leave unused methods blank. Credit is required for unpaid sale balances.</p>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Input label="Cash" value={paymentCodes.cash} onChange={(e) => setPaymentCodes({ ...paymentCodes, cash: e.target.value })} />
            <Input label="Mobile money" value={paymentCodes.mobileMoney} onChange={(e) => setPaymentCodes({ ...paymentCodes, mobileMoney: e.target.value })} />
            <Input label="Bank" value={paymentCodes.bank} onChange={(e) => setPaymentCodes({ ...paymentCodes, bank: e.target.value })} />
            <Input label="Card" value={paymentCodes.card} onChange={(e) => setPaymentCodes({ ...paymentCodes, card: e.target.value })} />
            <Input label="Credit / amount owing" value={paymentCodes.credit} onChange={(e) => setPaymentCodes({ ...paymentCodes, credit: e.target.value })} />
          </div>
        </div>
        <p className="text-xs text-slate-600">Seller TIN and pharmacy name come from Admin Controls ΓåÆ Business. Enter all taxpayer IDs and dictionary values exactly as URA gives them.</p>
        {canManage ? <Button loading={busy} onClick={() => void save()}><Save size={15} /> Save EFRIS settings</Button> : <p className="text-sm text-slate-600">View-only access. The main administrator has not granted you permission to change EFRIS settings.</p>}
        </fieldset>
      </div>
    </Card>
    <Card>
      <CardHeader title="Sandbox certificate" subtitle="Certificate passwords are accepted only from localhost and protected with Windows DPAPI for this Windows account." />
      <div className="p-4 space-y-3">
        {!localHost && <p className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">To configure the private key, open <strong>http://localhost:4174</strong> in a browser on the pharmacy host. Remote tills cannot upload credentials.</p>}
        {localHost && canManage && <>
          <Input label="PFX / P12 file path on this computer" value={pfxPath} onChange={(e) => setPfxPath(e.target.value)} placeholder="C:\Users\...\efris-sandbox.pfx" />
          <Input label="PFX password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} disabled={!pfxPath || !password} onClick={() => void configure()}>Protect and save certificate</Button>
            <Button variant="secondary" loading={busy} disabled={!status?.configured} onClick={() => void testConnection()}>Test URA sandbox connection</Button>
            {status?.configured && <Button variant="secondary" loading={busy} onClick={() => void clearCredentials()}>Remove certificate</Button>}
          </div>
        </>}
        {localHost && !canManage && <p className="text-sm text-slate-600">View-only access. Certificate setup and connection tests require Settings permission.</p>}
        {testResult && <p role="status" className="text-sm text-slate-700">{testResult}</p>}
      </div>
    </Card>
    <Card>
      <CardHeader title="Manual sandbox submission" subtitle="Only completed, mapped sales can be sent. A timeout is marked uncertain and must not be blindly retried." />
      <div className="p-4 flex flex-col sm:flex-row gap-3 items-end">
        <div className="w-full overflow-x-auto">
          <div className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" aria-label="Select all eligible invoices" checked={sales.filter((s) => !['accepted', 'submitting', 'unknown', 'queued'].includes(s.efris_status)).length > 0 && sales.filter((s) => !['accepted', 'submitting', 'unknown', 'queued'].includes(s.efris_status)).every((s) => selectedSales.includes(s.id))} onChange={(e) => setSelectedSales(e.target.checked ? sales.filter((s) => !['accepted', 'submitting', 'unknown', 'queued'].includes(s.efris_status)).map((s) => s.id) : [])} /> Select all eligible ({selectedSales.length}/50 max)</div>
          <table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="p-2">Select</th><th className="p-2">Invoice / voucher</th><th className="p-2">Date</th><th className="p-2 text-right">Amount</th><th className="p-2">EFRIS status / result</th></tr></thead>
            <tbody>{sales.map((sale) => {
              const eligible = !['accepted', 'submitting', 'unknown', 'queued'].includes(sale.efris_status);
              return <tr key={sale.id} className="border-b border-slate-100"><td className="p-2"><input type="checkbox" aria-label={`Select invoice ${sale.reference}`} checked={selectedSales.includes(sale.id)} disabled={!eligible || (!selectedSales.includes(sale.id) && selectedSales.length >= 50)} onChange={(e) => setSelectedSales(e.target.checked ? [...selectedSales, sale.id] : selectedSales.filter((id) => id !== sale.id))} /></td><td className="p-2 font-medium">{sale.reference}</td><td className="p-2">{formatDate(sale.created_at)}</td><td className="p-2 text-right">UGX {Number(sale.total || 0).toLocaleString()}</td><td className="p-2">{sale.efris_status || 'not submitted'}{sale.efris_fdn ? ` ┬╖ FDN ${sale.efris_fdn}` : ''}{sale.efris_error && <div className="max-w-sm text-xs text-red-700">{sale.efris_error}</div>}</td></tr>;
            })}</tbody></table>
        </div>
      </div>
      {canManage && <div className="px-4 pb-4 flex flex-wrap gap-2">
        <Button variant="secondary" loading={busy} disabled={!selectedSales.length || !status?.transmissionEnabled} onClick={() => void send()}>Send selected now</Button>
        <Button loading={busy} disabled={!selectedSales.length || !status?.transmissionEnabled} onClick={() => void queueAutomatic()}>Automatically submit selected</Button>
      </div>}
    </Card>
  </div>;
}

export function GlovoSettings() {
  const { isOwner, settings, refreshSettings } = useAuth();
  const [environment, setEnvironment] = useState<'stage' | 'production'>('stage');
  const [storeId, setStoreId] = useState('');
  const [token, setToken] = useState('');
  const [publicBaseUrl, setPublicBaseUrl] = useState('');
  const [status, setStatus] = useState<{ configured: boolean; environment?: 'stage' | 'production'; storeId?: string; publicBaseUrl?: string; dispatchedUrl?: string; pickedUpUrl?: string; cancelledUrl?: string; credentialStore?: string; publicReachabilityVerified?: boolean; reason?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [hideSalesCard, setHideSalesCard] = useState(settings.hide_glovo_sales_card === true);
  const [savingSalesCard, setSavingSalesCard] = useState(false);
  useEffect(() => setHideSalesCard(settings.hide_glovo_sales_card === true), [settings.hide_glovo_sales_card]);
  const localHost = typeof window !== 'undefined' && ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
  const refresh = async () => {
    try { setStatus(await apiRequest('/api/glovo/status')); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };
  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    if (!status) return;
    if (status.environment) setEnvironment(status.environment);
    if (status.storeId) setStoreId(status.storeId);
    if (status.publicBaseUrl) setPublicBaseUrl(status.publicBaseUrl);
  }, [status]);
  const save = async () => {
    setBusy(true);
    setMessage('');
    try {
      const result = await apiRequest('/api/glovo/configure', { environment, storeId, token, publicBaseUrl }, 'POST');
      setToken('');
      setMessage(result.message || 'Glovo Partner token protected on this Windows account.');
      await refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  const clear = async () => {
    if (!await confirmDialog({ title: 'Remove Glovo Partner setup?', message: 'This removes the DPAPI-protected shared webhook token and store setup from this Windows user profile. Saved Pharmacy Manager order history is kept.', confirmLabel: 'Remove setup' })) return;
    setBusy(true);
    setMessage('');
    try {
      await apiRequest('/api/glovo/clear-credentials', {}, 'POST');
      setStatus({ configured: false });
      setMessage('Saved Glovo Partner setup removed.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  const setSalesCardVisibility = async (hidden: boolean) => {
    setSavingSalesCard(true);
    const { error } = await localDb.from('settings').upsert({ id: 1, hide_glovo_sales_card: hidden }).eq('id', 1);
    setSavingSalesCard(false);
    if (error) { toast(error.message, 'error'); return; }
    setHideSalesCard(hidden);
    await refreshSettings();
    window.dispatchEvent(new Event('pharmacy-settings-updated'));
    toast(hidden ? 'Glovo sales card hidden from the dashboard.' : 'Glovo sales card shown on the dashboard.', 'success');
  };
  return <div className="max-w-3xl space-y-4">
    <Card>
      <CardHeader title="Dashboard visibility" subtitle="Main administrator control" />
      <div className="p-4"><Checkbox label="Hide Glovo sales card from the dashboard" description="Glovo sales remain available in Reports." checked={hideSalesCard} disabled={!isOwner || savingSalesCard} onChange={(v) => void setSalesCardVisibility(v)} /></div>
    </Card>
    <Card>
      <CardHeader title="Glovo Partner POS" subtitle="Main administrator setup; order processing is available from POS only." />
      <div className="p-4 space-y-4">
        <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">Access rule: order notifications and processing are available in POS only. Reports shows linked sales read-only; only the main administrator can access this setup.</p>
        <div className={`rounded-lg border p-3 text-sm ${status?.configured ? 'border-amber-200 bg-amber-50 text-amber-950' : 'border-sky-200 bg-sky-50 text-sky-950'}`}>
          <strong>{status?.configured ? 'Partner webhook configured; external reachability not verified.' : 'Waiting for Glovo Partner onboarding details.'}</strong>
          <p className="mt-1">This uses Glovo Partner POS webhooks (not the separate Glovo Business courier API). Orders are saved for staff review; products must be matched and checked in Pharmacy Manager before sale. A public HTTPS endpoint and Glovo-issued token are required.</p>
        </div>
        <div className="text-sm text-slate-700">
          Request Partner POS onboarding and the stage credentials from Glovo. Tell them you need the order-dispatched webhook for a pharmacy in Uganda; submit these endpoint URLs:
          <div className="mt-2 flex flex-wrap gap-4">
            <a className="font-medium underline" href="https://api-docs.glovoapp.com/partners/" target="_blank" rel="noreferrer">Official Partner POS API</a>
            <a className="font-medium underline" href="mailto:partner.integrationseu@glovoapp.com">Glovo Partner onboarding email</a>
          </div>
        </div>
        <fieldset disabled={!isOwner || busy} className="space-y-4">
          <Select label="Glovo environment" value={environment} onChange={(e) => setEnvironment(e.target.value as 'stage' | 'production')}>
            <option value="stage">Stage / test</option>
            <option value="production">Production</option>
          </Select>
          <Input label="Glovo store address external ID" autoComplete="off" value={storeId} onChange={(e) => setStoreId(e.target.value)} placeholder="Exact store address ID supplied by Glovo" />
          <Input label="Public HTTPS base URL" type="url" autoComplete="url" value={publicBaseUrl} onChange={(e) => setPublicBaseUrl(e.target.value)} placeholder="https://orders.example.com" hint="Must be reachable from any IP. Localhost and tailnet-only URLs do not work for Glovo." />
          <Input label="Glovo shared webhook token" type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} hint="Stored with Windows DPAPI. Never paste it into chat or email." />
          {isOwner ? <div className="flex flex-wrap gap-2">
            <Button loading={busy} disabled={!localHost || !storeId.trim() || !token.trim() || !publicBaseUrl.trim()} onClick={() => void save()}>Save Partner webhook setup</Button>
            {status?.configured && <Button variant="secondary" loading={busy} onClick={() => void clear()}>Remove saved setup</Button>}
          </div> : <p className="text-sm text-slate-600">View-only. Only the main administrator can configure Glovo.</p>}
        </fieldset>
        {!localHost && isOwner && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Open the tool at <strong>http://localhost:4174</strong> on the pharmacy host to save the secret. The public HTTPS URL needs a separately configured reverse proxy or hosting endpoint.</p>}
        {status?.configured && <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm space-y-1">
          <div className="font-medium text-slate-800">Webhook URLs to provide to Glovo</div>
          <div>Orders dispatched: <code className="break-all">{status.dispatchedUrl}</code></div>
          <div>Orders picked up (optional): <code className="break-all">{status.pickedUpUrl}</code></div>
          <div>Orders cancelled (optional): <code className="break-all">{status.cancelledUrl}</code></div>
          <div className="text-xs text-slate-500">Credential store: {status.credentialStore || 'Windows protected store'} ┬╖ Environment: {status.environment} ┬╖ Public reachability: not verified</div>
        </div>}
        {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
      </div>
    </Card>
  </div>;
}

function BusinessSettings() {
  const { refreshSettings } = useAuth();
  const [s, setS] = useState<Partial<SettingsType> | null>(null);
  const [a4ItemsPerPageDraft, setA4ItemsPerPageDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void localDb.from('settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => setS(data || {})); }, []);
  if (!s) return <Loading />;
  const set = (patch: Partial<SettingsType>) => setS({ ...s, ...patch });
  const save = async () => {
    if (!s.pharmacy_name?.trim()) { toast('Enter the pharmacy name.', 'error'); return; }
    const itemsPerPage = a4ItemsPerPageDraft === null ? normalizePrintItemsPerPage(s.a4_receipt_items_per_page ?? DEFAULT_PRINT_ITEMS_PER_PAGE) : a4ItemsPerPageDraft;
    if (!isValidPrintItemsPerPage(itemsPerPage)) { toast('Enter a whole number from 1 to 50 for items per A4 page.', 'error'); return; }
    const normalizedItemsPerPage = Number(itemsPerPage);
    setBusy(true);
    const payload = { id: 1, pharmacy_name: s.pharmacy_name.trim(), address: s.address || null, phone: formatPhone(s.phone) || null, email: s.email || null, tin: s.tin || null, currency: 'UGX', tax_rate: Number(s.tax_rate) || 0, tax_inclusive: !!s.tax_inclusive, receipt_footer: s.receipt_footer || null, receipt_notice: s.receipt_notice === undefined ? DEFAULT_RECEIPT_NOTICE : s.receipt_notice?.trim() || null, receipt_width: s.receipt_width === 58 ? 58 : 80, receipt_font_size: ['small', 'large'].includes(s.receipt_font_size || '') ? s.receipt_font_size : 'medium', receipt_margin_mm: Math.max(0, Math.min(8, Number(s.receipt_margin_mm ?? 3))), a4_receipt_items_per_page: normalizedItemsPerPage, low_stock_threshold: Number(s.low_stock_threshold) || 0, expiry_alert_days: Number(s.expiry_alert_days) || 90, require_prescription_ref: s.require_prescription_ref !== false, prevent_below_cost_price: s.prevent_below_cost_price === true, stock_adjustments_enabled: s.stock_adjustments_enabled !== false, hide_settings_from_dispenser: s.hide_settings_from_dispenser !== false, expiry_popup_enabled: s.expiry_popup_enabled !== false, expiry_popup_days: Math.max(1, Math.min(365, Number(s.expiry_popup_days) || 60)), financial_year_start_month: Math.min(12, Math.max(1, Number(s.financial_year_start_month) || 7)), date_format: s.date_format || 'dd MMM yyyy', use_abbreviations: s.use_abbreviations !== false, block_future_dates: s.block_future_dates !== false, block_past_dates: s.block_past_dates !== false, allow_backdate_days: Math.max(0, Math.min(3650, Math.floor(Number(s.allow_backdate_days) || 0))), lock_before: /^\d{4}-\d{2}-\d{2}$/.test(String(s.lock_before || '')) ? s.lock_before : null };
    const { error } = await localDb.from('settings').upsert(payload).eq('id', 1);
    setBusy(false);
    if (error) { toast(error.message, 'error'); return; }
    await refreshSettings();
    setA4ItemsPerPageDraft(String(normalizedItemsPerPage));
    window.dispatchEvent(new Event('pharmacy-settings-updated'));
    toast('Settings saved.', 'success');
  };
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      <CollapsibleSection id="settings-business-pharmacy-details" title="Pharmacy details" subtitle="On receipts and reports">
        <div className="p-4 grid grid-cols-2 gap-3">
          <Input label="Pharmacy / facility name" required className="col-span-2" value={s.pharmacy_name || ''} onChange={(e) => set({ pharmacy_name: e.target.value })} />
          <div className="col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"><span className="block text-sm font-medium text-slate-700">Pharmacy ID</span><code className="mt-1 block font-mono text-sm text-slate-900">{s.pharmacy_id || 'Unavailable'}</code><p className="mt-1 text-xs text-slate-500">Share this ID with staff so they can sign in to this pharmacy.</p></div>
          <div className="col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"><span className="font-medium text-slate-700">System name</span><span className="ml-2 text-slate-600">Pharmacy Manager</span><p className="mt-1 text-xs text-slate-500">The product name is fixed and cannot be changed.</p></div>
          <Input label="Address / location" className="col-span-2" value={s.address || ''} onChange={(e) => set({ address: e.target.value })} placeholder="e.g. Plot 4, Kampala Road, Kampala" />
          <PhoneInput label="Phone" value={s.phone || ''} onChange={(v) => set({ phone: v })} hint="Two numbers: use /" />
          <Input label="Email" value={s.email || ''} onChange={(e) => set({ email: e.target.value })} />
          <Input label="URA TIN" value={s.tin || ''} onChange={(e) => set({ tin: e.target.value })} hint="Printed on receipts" />
          <Input label="Receipt footer" value={s.receipt_footer || ''} onChange={(e) => set({ receipt_footer: e.target.value })} />
          <Input label="Receipt safety message" className="col-span-2" maxLength={200} value={s.receipt_notice === undefined ? DEFAULT_RECEIPT_NOTICE : s.receipt_notice || ''} onChange={(e) => set({ receipt_notice: e.target.value })} hint="Shown on thermal receipts. Clear this field to omit the message." />
        </div>
      </CollapsibleSection>
      <CollapsibleSection id="settings-business-rules" title="Rules" subtitle="Tax, alerts, dispensing">
        <div className="p-4 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Input label="VAT rate (%)" type="number" min="0" step="any" value={s.tax_rate ?? 0} onChange={(e) => set({ tax_rate: Number(e.target.value) })} hint="Leave 0 unless VAT-registered" />
            <Select label="Prices are" value={s.tax_inclusive ? 'inclusive' : 'exclusive'} onChange={(e) => set({ tax_inclusive: e.target.value === 'inclusive' })}><option value="exclusive">VAT added at checkout</option><option value="inclusive">VAT included in price</option></Select>
            <Input label="Expiry alert window (days)" type="number" min="1" value={s.expiry_alert_days ?? 90} onChange={(e) => set({ expiry_alert_days: Number(e.target.value) })} hint="Dashboard and reports" />
            <Input label="Daily expiry pop-up looks ahead (days)" type="number" min="1" max="365" value={s.expiry_popup_days ?? 60} onChange={(e) => set({ expiry_popup_days: Number(e.target.value) })} hint="60 days = 2 months" />
            <Select label="Financial year starts in" value={String(s.financial_year_start_month || 7)} onChange={(e) => set({ financial_year_start_month: Number(e.target.value) })} hint="Uganda: July - June">{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select>
            <Select label="Date format" value={s.date_format || 'dd MMM yyyy'} onChange={(e) => set({ date_format: e.target.value as SettingsType['date_format'] })} hint="Used throughout the app">
              <option value="dd MMM yyyy">15 Nov 2026</option>
              <option value="dd/MM/yyyy">15/11/2026</option>
              <option value="MM/dd/yyyy">11/15/2026</option>
              <option value="yyyy-MM-dd">2026-11-15</option>
            </Select>
          </div>
          <Checkbox label="Require a prescription reference for prescription-only medicines" description="Asked at the POS for Rx items" checked={s.require_prescription_ref !== false} onChange={(v) => set({ require_prescription_ref: v })} />
          <Checkbox label="Block sales at or below buying cost" description="Applies to all POS users, including sales discounts. Buying cost is checked for the selected stock batch; offline sales that cannot verify costs are paused." checked={s.prevent_below_cost_price === true} onChange={(v) => set({ prevent_below_cost_price: v })} />
          <Checkbox label="Allow controlled stock adjustments in Stocktake and POS" description="Only stock managers can post quantity changes. POS adjustments require a reason and are recorded in stock history and the audit trail." checked={s.stock_adjustments_enabled !== false} onChange={(v) => set({ stock_adjustments_enabled: v })} />
          <Checkbox label="Show the daily expiry pop-up" description="Once a day, list medicines expiring soon" checked={s.expiry_popup_enabled !== false} onChange={(v) => set({ expiry_popup_enabled: v })} />
          <Checkbox label="Use abbreviations" description="Short labels such as Qty, Rx and Exp; turn off to show full words." checked={s.use_abbreviations !== false} onChange={(v) => set({ use_abbreviations: v })} />
          <Checkbox label="Hide Settings from dispensers" description="Staff can still change their password" checked={s.hide_settings_from_dispenser !== false} onChange={(v) => set({ hide_settings_from_dispenser: v })} />
        </div>
      </CollapsibleSection>
      <CollapsibleSection id="settings-business-thermal-receipts" title="Thermal receipts" subtitle="Browser print and receipt PDF">
        <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Select label="Paper width" value={String(s.receipt_width === 58 ? 58 : 80)} onChange={(e) => set({ receipt_width: Number(e.target.value) as 58 | 80 })}>
            <option value="58">58 mm</option><option value="80">80 mm</option>
          </Select>
          <Select label="Receipt text size" value={s.receipt_font_size || 'medium'} onChange={(e) => set({ receipt_font_size: e.target.value as SettingsType['receipt_font_size'] })}>
            <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
          </Select>
          <Input label="Print margin (mm)" type="number" min="0" max="8" step="0.5" value={s.receipt_margin_mm ?? 3} onChange={(e) => set({ receipt_margin_mm: Number(e.target.value) })} hint="Use 0 for printers that handle margins themselves" />
          <p className="sm:col-span-3 text-xs text-slate-500">The pharmacy logo and business details appear on receipts. Printer and paper selection are controlled by Windows/Edge; set your preferred printer as the Windows default. Each print opens the system print dialog.</p>
        </div>
      </CollapsibleSection>
      <CollapsibleSection id="settings-business-a4-receipt" title="A4 cash receipt" subtitle="Choose the number of items on each large-paper page">
        <div className="p-4">
          <Input label="Items per A4 page" type="number" min="1" max="50" step="1" value={a4ItemsPerPageDraft ?? String(normalizePrintItemsPerPage(s.a4_receipt_items_per_page ?? DEFAULT_PRINT_ITEMS_PER_PAGE))} onChange={(e) => { setA4ItemsPerPageDraft(e.target.value); set({ a4_receipt_items_per_page: e.target.value === '' ? undefined : Number(e.target.value) }); }} hint="Clear the current value, enter a whole number from 1 to 50, then save." />
        </div>
      </CollapsibleSection>
      <CollapsibleSection id="settings-business-date-locks" title="Date locks" subtitle="Lock future and old dates" className="xl:col-span-2">
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-3">
            <Checkbox label="Block future dates" description="Nothing dated after today." checked={s.block_future_dates !== false} onChange={(v) => set({ block_future_dates: v })} />
            <Checkbox label="Lock earlier dates" description={'Older entries can only be added, edited or voided by people allowed "earlier dates".'} checked={s.block_past_dates !== false} onChange={(v) => set({ block_past_dates: v })} />
            {s.block_past_dates !== false && <Input label="Days back allowed for everyone" type="number" min="0" max="3650" value={s.allow_backdate_days ?? 0} onChange={(e) => set({ allow_backdate_days: Math.max(0, Number(e.target.value) || 0) })} hint="0 = today only, 1 = also yesterday" className="max-w-xs" />}
          </div>
          <div className="space-y-2">
            <Input label="Books closed up to and including" type="date" max={todayKey()} value={s.lock_before || ''} onChange={(e) => set({ lock_before: e.target.value || null })} hint="Optional. Nobody can change anything on or before this date." className="max-w-xs" />
            {s.lock_before && <button type="button" className="text-xs text-brand-700 hover:underline" onClick={() => set({ lock_before: null })}>Remove the closed period</button>}
          </div>
        </div>
      </CollapsibleSection>
      <div className="xl:col-span-2 flex justify-end"><Button loading={busy} onClick={() => void save()}><Save size={15} /> Save settings</Button></div>
    </div>
  );
}

function SecuritySettings() {
  const { settings, refreshSettings, isOwner, hosted } = useAuth();
  const [minutes, setMinutes] = useState(Number(settings.session_timeout_minutes) || 15);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setMinutes(Number(settings.session_timeout_minutes) || 15); }, [settings.session_timeout_minutes]);
  const save = async () => {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) { toast('Enter a whole number from 1 to 1,440 minutes.', 'error'); return; }
    setBusy(true);
    const { error } = await localDb.from('settings').update({ session_timeout_minutes: minutes }).eq('id', 1);
    setBusy(false);
    if (error) { toast(error.message, 'error'); return; }
    await refreshSettings();
    window.dispatchEvent(new Event('pharmacy-settings-updated'));
    toast('Automatic sign-out setting saved.', 'success');
  };
  return <div className="max-w-2xl">
    <Card><CardHeader title="Automatic sign-out" subtitle="Protect this account when a device is left unattended" />
      <div className="px-4 pb-4 space-y-4">
        <p className="text-sm text-slate-600">Choose how many minutes without activity before this device signs out. Closing or reloading the browser also signs out.</p>
        <Input label="Sign out after inactivity (minutes)" type="number" min="1" max="1440" step="1" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} hint="Default is 15 minutes. Enter 1ΓÇô1,440 minutes (up to 24 hours)." className="max-w-sm" />
        <Button loading={busy} onClick={() => void save()}><Save size={15} /> Save sign-out setting</Button>
      </div>
    </Card>
    {isOwner && !hosted && <div className="mt-4 space-y-4"><SecurityMonitoringPanel /></div>}
  </div>;
}

type SecurityEvent = {
  eventId: string;
  detectedAt: string;
  classification: string;
  eventType: string;
  description: string;
  transmissionStatus: string;
  attemptCount: number;
  lastError?: string | null;
};
type SecurityMonitorSnapshot = {
  installationId: string;
  notificationEndpointConfigured: boolean;
  notificationCredentialConfigured: boolean;
  notificationReady: boolean;
  pendingEvents: number;
  transmittedEvents: number;
  failedEvents: number;
  queueHashChainValid: boolean;
  integrityBaseline: { signed: boolean; trust: string; createdAt: string | null; fileCount: number };
  integrityIssues: Array<{ relative: string; issue: string }>;
  heartbeatEnabled: boolean;
  lastHeartbeatAt: string | null;
  heartbeatError: string | null;
};

function SecurityMonitoringPanel() {
  const [snapshot, setSnapshot] = useState<SecurityMonitorSnapshot | null>(null);
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [nextSnapshot, nextEvents] = await Promise.all([
        apiRequest<SecurityMonitorSnapshot>('/api/security/status'),
        apiRequest<{ events: SecurityEvent[] }>('/api/security/events'),
      ]);
      setSnapshot(nextSnapshot);
      setEvents(nextEvents.events.slice(-20).reverse());
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not load security monitoring status.', 'error');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  return <Card className="mt-4">
    <CardHeader title="Security monitoring" subtitle="Local monitoring status and incident notification delivery" />
    <div className="px-4 pb-4 space-y-4">
      <div className="flex justify-end">
        <Button variant="secondary" loading={loading} onClick={() => void refresh()}><RefreshCw size={15} /> Refresh</Button>
      </div>
      {!snapshot && loading && <p className="text-sm text-slate-500">Loading security statusΓÇª</p>}
      {snapshot && <>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">Queued incidents</p><p className="text-xl font-semibold">{snapshot.pendingEvents}</p></div>
          <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">Delivered incidents</p><p className="text-xl font-semibold">{snapshot.transmittedEvents}</p></div>
          <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">Queue hash chain</p><p className="text-sm font-semibold">{snapshot.queueHashChainValid ? 'Valid' : 'Integrity failure'}</p></div>
          <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">Remote service</p><p className="text-sm font-semibold">{snapshot.notificationReady ? 'Ready' : 'Not configured'}</p></div>
        </div>
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          Local integrity baseline is unsigned and stored with application data; it can detect accidental changes but is not a trusted release signature or protection against a local administrator.
        </div>
        {!snapshot.notificationReady && <p className="text-sm text-slate-600">Incidents stay queued locally until an HTTPS notification endpoint and per-installation credential are configured.</p>}
        {snapshot.integrityIssues.length > 0 && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          <p className="font-semibold">Protected-file changes detected</p>
          <ul className="mt-1 list-disc pl-5">{snapshot.integrityIssues.slice(0, 10).map((item) => <li key={`${item.relative}:${item.issue}`}>{item.relative}: {item.issue}</li>)}</ul>
        </div>}
        {snapshot.heartbeatEnabled && <p className="text-sm text-slate-600">
          Heartbeat: {snapshot.lastHeartbeatAt ? `last sent ${formatDateTime(snapshot.lastHeartbeatAt)}` : 'waiting for first successful delivery'}
          {snapshot.heartbeatError ? ` ΓÇö ${snapshot.heartbeatError}` : ''}
        </p>}
        <p className="text-xs text-slate-500">Installation ID: {snapshot.installationId} ┬╖ {snapshot.failedEvents} failed delivery attempt(s)</p>
        <div className="border-t pt-3">
          <p className="mb-2 text-sm font-semibold">Recent incidents</p>
          {events.length === 0 ? <p className="text-sm text-slate-500">No security events have been recorded.</p> : <ul className="space-y-2">
            {events.map((event) => <li key={event.eventId} className="rounded-lg bg-slate-50 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{event.eventType.replace(/_/g, ' ')}</span>
                <span className="text-xs text-slate-500">{event.classification} ┬╖ {event.transmissionStatus}</span>
              </div>
              <p className="mt-1 text-slate-600">{event.description}</p>
              <p className="mt-1 text-xs text-slate-500">{formatDateTime(event.detectedAt)} ┬╖ {event.attemptCount} attempt(s){event.lastError ? ` ┬╖ ${event.lastError}` : ''}</p>
            </li>)}
          </ul>}
        </div>
      </>}
    </div>
  </Card>;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function sampleReport(templateId: string) {
  const rows = [{ item: 'Paracetamol 500mg', qty: 120, amount: 240000 }, { item: 'Examination gloves (box)', qty: 15, amount: 375000 }, { item: 'Wheelchair, foldable', qty: 1, amount: 450000 }];
  try {
    exportPDF('Sample report', 'sample-report', [{ key: 'item', label: 'Item' }, { key: 'qty', label: 'Quantity', type: 'number', total: true }, { key: 'amount', label: 'Amount (UGX)', type: 'money', total: true }], rows, { subtitle: 'How your reports will look on this headed paper', summary: [{ label: 'Total sales', value: 'UGX 1,065,000' }, { label: 'Items', value: '3' }], templateId, landscape: false });
    toast('Sample report downloaded.', 'success');
  } catch (error) {
    toast(error instanceof Error ? error.message : 'The sample report could not be created.', 'error');
  }
}

function ReportSettings() {
  const { settings, refreshSettings } = useAuth();
  const [list, setList] = useState<ReportTemplate[]>(templateList());
  const [busy, setBusy] = useState(false);
  const [website, setWebsite] = useState(settings.website || '');
  const [offsetX, setOffsetX] = useState(Number(settings.letterhead_offset_x_mm || 0));
  const [offsetY, setOffsetY] = useState(Number(settings.letterhead_offset_y_mm || 0));
  const [adding, setAdding] = useState(false);
  const current = settings.report_template_id || 'builtin:classic';
  const finePositionSupported = templateById(current).kind === 'header' || (templateById(current).kind === 'builtin' && templateById(current).style !== 'plain');
  useEffect(() => { void loadReportTemplates().then(() => setList(templateList())); const h = () => setList(templateList()); window.addEventListener(TEMPLATES_EVENT, h); return () => window.removeEventListener(TEMPLATES_EVENT, h); }, []);
  useEffect(() => {
    setOffsetX(Number(settings.letterhead_offset_x_mm || 0));
    setOffsetY(Number(settings.letterhead_offset_y_mm || 0));
  }, [settings.letterhead_offset_x_mm, settings.letterhead_offset_y_mm]);
  // Preview of the default letterhead with the current details and position.
  const previewHtml = () => {
    setBranding({ name: settings.pharmacy_name || 'My Pharmacy', address: settings.address, phone: settings.phone, email: settings.email, tin: settings.tin, website: settings.website || null, logo: settings.logo_data_url || null });
    setLetterheadAlign(settings.letterhead_align);
    setLetterheadOffset(offsetX, offsetY);
    const t = templateById(current);
    if (t.kind === 'page' && t.page_image) return `<img src="${t.page_image}" alt="" style="width:100%;max-height:340px;object-fit:contain;object-position:top">`;
    return letterheadHtml(t) || '<div style="color:#64748b;font-size:13px">Plain - no letterhead.</div>';
  };
  const saveSetting = async (patch: Partial<SettingsType>, msg = 'Saved.') => {
    setBusy(true);
    const { error } = await localDb.from('settings').upsert({ id: 1, ...patch }).eq('id', 1);
    setBusy(false);
    if (error) { toast(error.message, 'error'); return false; }
    await refreshSettings(); window.dispatchEvent(new Event('pharmacy-settings-updated')); toast(msg, 'success'); return true;
  };
  const pickLogo = async (file?: File | null) => {
    if (!file) return;
    try { const url = await readLogoFile(file); await saveSetting({ logo_data_url: url }, 'Logo saved for all devices.'); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };
  const remove = async (t: ReportTemplate) => {
    if (!(await confirmDialog({ title: `Delete "${t.name}"?`, message: 'Reports will use the classic letterhead instead.', confirmLabel: 'Delete', danger: true }))) return;
    const { error } = await localDb.from('report_templates').delete().eq('id', t.id);
    if (error) { toast(error.message, 'error'); return; }
    if (current === t.id) await saveSetting({ report_template_id: 'builtin:classic' }, 'Deleted.');
    window.dispatchEvent(new Event('pharmacy-templates-saved')); await loadReportTemplates(); setList(templateList());
  };
  return (
    <div className="space-y-4">
    <CollapsibleSection id="settings-report-design" title="Report design and templates" subtitle="Letterhead, preview, and reusable report templates.">
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start p-3">
      <Card>
        <CardHeader title="Company headed paper" subtitle="Logo and details on reports" />
        <div className="p-5 space-y-4 text-sm">
          <div className="flex items-center gap-4">
            <div className="w-20 h-20 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden">{settings.logo_data_url ? <img src={settings.logo_data_url} alt="Logo" className="max-w-full max-h-full object-contain" /> : <span className="text-xs text-slate-400">No logo</span>}</div>
            <div className="space-y-1.5">
              <label className="inline-flex"><input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ''; }} data-testid="logo-input" /><span className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50"><Upload size={14} /> Upload logo</span></label>
              {settings.logo_data_url && <Button size="sm" variant="ghost" onClick={() => void saveSetting({ logo_data_url: null }, 'Logo removed.')}>Remove</Button>}
              <p className="text-xs text-slate-500">PNG or JPG. Used on reports, invoices and the menu.</p>
            </div>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">
            <div className="font-semibold text-slate-800 text-sm">{settings.pharmacy_name || 'My Pharmacy'}</div>
            <div>{[settings.address, settings.phone && `Tel: ${settings.phone}`, settings.email, settings.website, settings.tin && `TIN: ${settings.tin}`].filter(Boolean).join('  ┬╖  ') || 'Add the address, phone, email and TIN in Admin Controls ΓåÆ Business.'}</div>
          </div>
          <div className="flex items-end gap-2"><Input label="Website (optional)" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="www.example.ug" className="flex-1" /><Button variant="outline" loading={busy} onClick={() => void saveSetting({ website: website.trim() || null })}>Save</Button></div>
          <p className="text-xs text-slate-500">Name, address, phone, email and TIN come from Admin Controls ΓåÆ Business.</p>
          <div>
            <div className="text-[0.8rem] font-medium text-slate-700 mb-1">Letterhead position</div>
            <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden" role="radiogroup" aria-label="Letterhead position" data-testid="letterhead-align">
              {(['left', 'center', 'right'] as const).map((a, i) => <button key={a} type="button" role="radio" aria-checked={(settings.letterhead_align || 'left') === a} onClick={() => { setLetterheadAlign(a); void saveSetting({ letterhead_align: a }, `Letterhead set to the ${a === 'center' ? 'centre' : a}.`); }} className={`px-4 py-1.5 text-sm font-medium ${i ? 'border-l border-slate-300' : ''} ${(settings.letterhead_align || 'left') === a ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}>{a === 'left' ? 'Left' : a === 'center' ? 'Centre' : 'Right'}</button>)}
            </div>
            <p className="text-xs text-slate-500 mt-1">Used on reports, invoices and delivery notes. Fine offsets update the preview live.</p>
          </div>
          {finePositionSupported ? <div className="rounded-lg border border-slate-200 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2"><div className="text-sm font-medium text-slate-700">Fine position</div><Button size="sm" variant="outline" loading={busy} onClick={() => void saveSetting({ letterhead_offset_x_mm: offsetX, letterhead_offset_y_mm: offsetY }, 'Letterhead position saved.')}>Save position</Button></div>
            <label className="block text-xs text-slate-600">Horizontal: {offsetX.toFixed(1)} mm
              <input aria-label="Letterhead horizontal position" type="range" min="-50" max="50" step="0.5" value={offsetX} onChange={(event) => { const value = Number(event.target.value); setOffsetX(value); setLetterheadOffset(value, offsetY); }} className="mt-1 w-full accent-brand-600" />
            </label>
            <label className="block text-xs text-slate-600">Vertical: {offsetY.toFixed(1)} mm
              <input aria-label="Letterhead vertical position" type="range" min="-20" max="40" step="0.5" value={offsetY} onChange={(event) => { const value = Number(event.target.value); setOffsetY(value); setLetterheadOffset(offsetX, value); }} className="mt-1 w-full accent-brand-600" />
            </label>
            <p className="text-xs text-slate-500">Move the letterhead in half-millimetre steps. Full-page artwork is fixed in place; its content margins are controlled by the uploaded template.</p>
          </div> : null}
          <Checkbox label="Show faint logo watermark on reports and A4 documents" description="Thermal receipts stay clear and do not use a watermark." checked={settings.report_watermark !== false} disabled={busy} onChange={(v) => void saveSetting({ report_watermark: v }, v ? 'Document watermark enabled.' : 'Document watermark disabled.')} />
        </div>
      </Card>
      <Card>
        <CardHeader title="Preview" subtitle="How the top of your reports looks" />
        <div className="p-5"><div className="rounded-lg border border-slate-200 bg-white p-6 text-slate-900" style={{ fontFamily: 'Arial, sans-serif' }} data-testid="letterhead-preview" dangerouslySetInnerHTML={{ __html: previewHtml() }} /></div>
      </Card>
      <Card>
        <CardHeader title="Report templates" subtitle="Choose the default, or upload your own" action={<Button size="sm" onClick={() => setAdding(true)}><Plus size={14} /> Upload template</Button>} />
        <div className="divide-y divide-slate-100">
          {list.map((t) => (
            <div key={t.id} className="px-5 py-3 flex items-center gap-3 text-sm" data-testid="template-row">
              <input type="radio" name="pm-default-template" aria-label={`Use ${t.name} by default`} checked={current === t.id} onChange={() => void saveSetting({ report_template_id: t.id }, `${t.name} is now the default.`)} />
              <div className="flex-1 min-w-0"><div className="font-medium text-slate-800">{t.name}{current === t.id && <span className="ml-2"><Badge color="green">Default</Badge></span>}</div><div className="text-xs text-slate-500">{t.kind === 'builtin' ? 'Built in' : t.kind === 'page' ? 'Full-page template' : 'Header & footer'}</div></div>
              <Button size="sm" variant="outline" onClick={() => sampleReport(t.id)}><Download size={13} /> Sample</Button>
              {t.kind !== 'builtin' && <Button size="sm" variant="ghost" onClick={() => void remove(t)} aria-label={`Delete ${t.name}`}><Trash2 size={13} /></Button>}
            </div>
          ))}
        </div>
        <p className="px-5 py-3 text-xs text-slate-500 border-t border-slate-100">Used for every download. Change it in any Export menu.</p>
      </Card>
    </div>
    </CollapsibleSection>
    {adding && <TemplateUpload onClose={() => setAdding(false)} onSaved={async (id) => { setAdding(false); await loadReportTemplates(); setList(templateList()); window.dispatchEvent(new Event('pharmacy-templates-saved')); await saveSetting({ report_template_id: id }, 'Template saved and set as default.'); }} />}
    </div>
  );
}

function TemplateUpload({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'header' | 'page'>('page');
  const [imgs, setImgs] = useState<{ header?: { dataUrl: string; ratio: number }; footer?: { dataUrl: string; ratio: number }; page?: { dataUrl: string; ratio: number } }>({});
  const [m, setM] = useState({ top: '45', bottom: '25', side: '15' });
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const read = async (use: 'header' | 'footer' | 'page', file?: File | null) => {
    if (!file) return;
    setBusy(true);
    try { const r = await readTemplateFile(file, use); setImgs((x) => ({ ...x, [use]: r })); if (!name) setName(file.name.replace(/\.[^.]+$/, '').slice(0, 40)); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (!name.trim()) { toast('Give the template a name.', 'error'); return; }
    if (kind === 'page' && !imgs.page) { toast('Choose the letterhead file.', 'error'); return; }
    if (kind === 'header' && !imgs.header) { toast('Choose the header picture.', 'error'); return; }
    const id = `tpl-${Date.now().toString(36)}`;
    const row: ReportTemplate = kind === 'page'
      ? { id, name: name.trim(), kind, page_image: imgs.page!.dataUrl, page_ratio: imgs.page!.ratio, top_mm: Number(m.top) || 0, bottom_mm: Number(m.bottom) || 0, side_mm: Number(m.side) || 0 }
      : { id, name: name.trim(), kind, header_image: imgs.header!.dataUrl, header_ratio: imgs.header!.ratio, footer_image: imgs.footer?.dataUrl || null, footer_ratio: imgs.footer?.ratio || null, show_details: details };
    setBusy(true);
    const { error } = await localDb.from('report_templates').insert(row);
    setBusy(false);
    if (error) { toast(error.message, 'error'); return; }
    onSaved(id);
  };
  const file = (use: 'header' | 'footer' | 'page', label: string, hint: string) => (
    <div>
      <div className="text-[0.8rem] font-medium text-slate-700 mb-1">{label}</div>
      <label className="flex items-center gap-3 rounded-lg border border-dashed border-slate-300 p-3 cursor-pointer hover:bg-slate-50">
        <input type="file" accept="image/png,image/jpeg,application/pdf,.pdf" className="hidden" onChange={(e) => { void read(use, e.target.files?.[0]); e.target.value = ''; }} data-testid={`tpl-${use}`} />
        {imgs[use] ? <img src={imgs[use]!.dataUrl} alt="" className="h-16 max-w-[8rem] object-contain border border-slate-200 bg-white" /> : <Upload size={18} className="text-slate-400" />}
        <span className="text-xs text-slate-500">{imgs[use] ? 'Click to choose another file' : hint}</span>
      </label>
    </div>
  );
  return (
    <Modal open onClose={onClose} title="Upload report template" subtitle="Your standard headed paper" size="lg" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save template</Button></>}>
      <div className="space-y-4 text-sm">
        <Input label="Template name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Company letterhead 2026" />
        <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden" role="radiogroup">
          <button type="button" role="radio" aria-checked={kind === 'page'} onClick={() => setKind('page')} className={`px-3 py-1.5 text-sm font-medium ${kind === 'page' ? 'bg-brand-600 text-white' : 'bg-white text-slate-700'}`}>Full page (A4)</button>
          <button type="button" role="radio" aria-checked={kind === 'header'} onClick={() => setKind('header')} className={`px-3 py-1.5 text-sm font-medium border-l border-slate-300 ${kind === 'header' ? 'bg-brand-600 text-white' : 'bg-white text-slate-700'}`}>Header & footer</button>
        </div>
        {kind === 'page' ? <>
          {file('page', 'Letterhead page', 'A4 letterhead as PDF, PNG or JPG. The first page of a PDF is used.')}
          <div className="grid grid-cols-3 gap-3">
            <Input label="Space at top (mm)" type="number" min="0" value={m.top} onChange={(e) => setM({ ...m, top: e.target.value })} hint="Below your printed header" />
            <Input label="Space at bottom (mm)" type="number" min="0" value={m.bottom} onChange={(e) => setM({ ...m, bottom: e.target.value })} />
            <Input label="Side margins (mm)" type="number" min="0" value={m.side} onChange={(e) => setM({ ...m, side: e.target.value })} />
          </div>
        </> : <>
          {file('header', 'Header picture', 'Banner across the top of every page (PNG, JPG or PDF).')}
          {file('footer', 'Footer picture (optional)', 'Strip across the bottom of every page.')}
          <Checkbox label="Also print address and contacts under the header" checked={details} onChange={setDetails} />
        </>}
        <p className="text-xs text-slate-500">After saving, use Sample to check the margins.</p>
      </div>
    </Modal>
  );
}

export function WholesaleSettings() {
  const { settings, refreshSettings, adminCan, isOwner } = useAuth();
  const wholesale = getMode() === 'wholesale';
  const ed = editionOf(settings);
  const [busy, setBusy] = useState(false);
  const [what, setWhat] = useState({ settings: true, accounts: true, categories: true, suppliers: true, products: true });
  const [terms, setTerms] = useState(String(settings.invoice_terms_days ?? 30));
  const enabled = ed !== 'retail';
  const EDITIONS: { id: Edition; title: string; text: string }[] = [
    { id: 'retail', title: 'Retail only', text: 'A retail pharmacy or drug shop. No Wholesale anywhere.' },
    { id: 'wholesale', title: 'Wholesale only', text: 'A wholesaler. Every screen works on Wholesale; there is no switch.' },
    { id: 'both', title: 'Retail + Wholesale', text: 'Both businesses, separate data, switch at the top.' },
  ];
  const choose = async (next: Edition) => {
    if (next === ed) return;
    if (!isOwner) { toast('Only the main administrator can change this.', 'error'); return; }
    const msg = next === 'retail' ? 'Wholesale is hidden for everyone. Its data is kept and comes back if you choose it again.' : next === 'wholesale' ? 'Every device works on Wholesale. Retail data is kept and comes back if you choose it again. A new Wholesale starts with all your Retail settings.' : 'Both are used, each with its own data. Staff you allow can switch at the top.';
    if (!(await confirmDialog({ title: `Set the system to ${EDITIONS.find((e) => e.id === next)!.title}?`, message: msg, confirmLabel: 'Change' }))) return;
    setBusy(true);
    const { error } = await localDb.from('settings').upsert({ id: 1, edition: next, wholesale_enabled: next !== 'retail' }).eq('id', 1);
    setBusy(false);
    if (error) { toast(error.message, 'error'); return; }
    await refreshSettings(); toast(`The system is now ${EDITIONS.find((e) => e.id === next)!.title}.`, 'success');
  };
  const copy = async () => {
    if (!(await confirmDialog({ title: 'Copy from Retail?', message: 'Copies the set-up into Wholesale. No sales or money.', confirmLabel: 'Copy' }))) return;
    setBusy(true);
    const r = await localDb.rpc('copy_from_retail', { p_what: what });
    setBusy(false);
    if (r.error) { toast(r.error.message, 'error'); return; }
    const d = r.data || {};
    await refreshSettings(); window.dispatchEvent(new Event('pharmacy-settings-updated'));
    toast(`Copied: ${[d.settings !== undefined ? 'settings' : '', d.accounts ? `${d.accounts} accounts` : '', d.categories ? `${d.categories} categories` : '', d.suppliers ? `${d.suppliers} suppliers` : '', d.products ? `${d.products} products` : ''].filter(Boolean).join(', ') || 'nothing new'}.`, 'success');
  };
  const saveTerms = async () => {
    const { error } = await localDb.from('settings').upsert({ id: 1, invoice_terms_days: Math.max(0, Math.min(365, Math.floor(Number(terms) || 0))) }).eq('id', 1);
    if (error) { toast(error.message, 'error'); return; }
    await refreshSettings(); toast('Saved.', 'success');
  };
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
      <Card>
        <CardHeader title="Retail and Wholesale" subtitle="Choose how this system is used" />
        <div className="p-5 space-y-4 text-sm">
          <p className="text-slate-600">Retail, Wholesale or both. One stock; separate prices, sales and books.</p>
          <div>
            <div className="text-[0.8rem] font-medium text-slate-700 mb-2">Use this system as</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="System edition" data-testid="edition">
              {EDITIONS.map((e) => <button key={e.id} type="button" role="radio" aria-checked={ed === e.id} disabled={busy || !isOwner} onClick={() => void choose(e.id)} className={`text-left rounded-xl border p-3 transition ${ed === e.id ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'border-slate-200 bg-white hover:border-slate-300'} ${!isOwner ? 'cursor-not-allowed opacity-80' : ''}`}><div className="font-semibold text-slate-900">{e.title}</div><div className="text-xs text-slate-600 mt-1">{e.text}</div></button>)}
            </div>
            <p className="text-xs text-slate-500 mt-2">{isOwner ? 'Only you, the main administrator, can change this.' : 'Only the main administrator can change this.'}</p>
          </div>
          {ed === 'both' && <p className="text-xs text-slate-500">Who can switch: set in Restrictions ΓåÆ Use Wholesale.</p>}
          {ed === 'both' && <div className="flex gap-2">{wholesale ? <Button variant="outline" onClick={() => switchMode('retail')}>Open Retail</Button> : adminCan('admin_wholesale') && <Button onClick={() => switchMode('wholesale')}>Open Wholesale</Button>}</div>}
        </div>
      </Card>
      {wholesale ? (
        <Card>
          <CardHeader title="Copy from Retail" subtitle="Bring Retail set-up into Wholesale" />
          <div className="p-5 space-y-3 text-sm">
            <p className="text-slate-600">Copy Retail settings to Wholesale.</p>
            <p className="rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 px-3 py-2 text-xs" data-testid="shared-stock-note"><strong>One stock</strong> for Retail and Wholesale. Prices are separate.</p>
            <Checkbox label="All settings" description="Business, VAT, receipts, alerts, logo, theme" checked={what.settings} onChange={(v) => setWhat({ ...what, settings: v })} />
            <Checkbox label="Chart of accounts" description="Account names only, balances start at zero" checked={what.accounts} onChange={(v) => setWhat({ ...what, accounts: v })} />
            <div className="flex justify-end"><Button loading={busy} onClick={() => void copy()}><RefreshCw size={15} /> Copy now</Button></div>
            <div className="border-t border-slate-100 pt-3 flex items-end gap-2">
              <Input label="Invoice payment terms (days)" type="number" min="0" value={terms} onChange={(e) => setTerms(e.target.value)} hint="Printed on tax invoices as the due date" />
              <Button variant="outline" onClick={() => void saveTerms()}>Save</Button>
            </div>
          </div>
        </Card>
      ) : enabled ? <Card><CardHeader title="Wholesale set-up" /><div className="p-5 text-sm text-slate-600">Open Wholesale to copy settings and set invoice terms.</div></Card> : null}
    </div>
  );
}

/* Restrictions with a search box and Blocked / Allowed filter. */
/* Use Retail / Use Wholesale only mean something when the system is Retail + Wholesale; when
 * the main administrator has chosen Retail only or Wholesale only they are not shown. */
const SIDE_KEYS = new Set(['can_use_retail', 'can_use_wholesale', 'admin_retail', 'admin_wholesale']);
type RSection = { id: 'retail' | 'wholesale' | 'general'; title: string; items: { key: string; label: string; description: string }[]; isBlocked: (key: string) => boolean; onChange: (key: string, v: boolean) => void };
/* Restrictions in one or more lists (Retail, Wholesale, and things that are the same for both),
 * with one search box and an All / Blocked / Allowed filter. */
function RestrictionList({ sections }: { sections: RSection[] }) {
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'all' | 'blocked' | 'allowed'>('all');
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const total = sections.reduce((t, sc) => t + sc.items.length, 0);
  const nBlocked = sections.reduce((t, sc) => t + sc.items.filter((x) => sc.isBlocked(x.key)).length, 0);
  const shown = sections.map((sc) => ({ ...sc, list: sc.items.filter((x) => (show === 'all' || (show === 'blocked') === sc.isBlocked(x.key)) && words.every((w) => `${x.label} ${x.description} ${sc.title}`.toLowerCase().includes(w))) }));
  const none = shown.every((sc) => sc.list.length === 0);
  const tone = (id: RSection['id']) => (id === 'wholesale' ? 'border-amber-300 bg-amber-50 text-amber-900' : id === 'retail' ? 'border-brand-200 bg-brand-50 text-brand-800' : 'border-slate-200 bg-slate-50 text-slate-700');
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search, e.g. void, price" className="flex-1 min-w-[14rem]" />
        <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-xs font-medium" role="radiogroup" aria-label="Show">
          {([['all', `All (${total})`], ['blocked', `Blocked (${nBlocked})`], ['allowed', `Allowed (${total - nBlocked})`]] as const).map(([id, label], i) => <button key={id} type="button" role="radio" aria-checked={show === id} onClick={() => setShow(id)} className={`px-2.5 py-1.5 ${i ? 'border-l border-slate-300' : ''} ${show === id ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}>{label}</button>)}
        </div>
      </div>
      {none ? <p className="text-sm text-slate-500 py-6 text-center" data-testid="restrictions-empty">No match for ΓÇ£{q.trim()}ΓÇ¥.</p> : (
        <div className="space-y-4" data-testid="restrictions-list">
          {shown.filter((sc) => sc.list.length).map((sc) => (
            <section key={sc.id} data-testid={`restrictions-${sc.id}`}>
              {<div className={`mb-2 inline-flex items-center rounded-full border px-3 py-0.5 text-xs font-semibold ${tone(sc.id)}`}>{sc.id === 'general' ? sc.title : `${sc.title} restrictions`}</div>}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {sc.list.map((x) => <div key={x.key} className={`rounded-lg border p-3 ${sc.id === 'wholesale' ? 'border-amber-200' : 'border-slate-200'}`}><Checkbox label={`Block: ${x.label}${sc.id !== 'general' ? ` (${sc.id === 'retail' ? 'Retail' : 'Wholesale'})` : ''}`} description={x.description} checked={sc.isBlocked(x.key)} onChange={(v) => sc.onChange(x.key, v)} /></div>)}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/* Which lists to show: the side(s) the person works in, limited to the side(s) the system uses. */
function sidesShown(edition: Edition, worksRetail: boolean, worksWholesale: boolean): ('retail' | 'wholesale')[] {
  if (edition === 'retail') return ['retail'];
  if (edition === 'wholesale') return ['wholesale'];
  const out: ('retail' | 'wholesale')[] = [];
  if (worksRetail) out.push('retail');
  if (worksWholesale) out.push('wholesale');
  return out.length ? out : ['retail'];
}
const INTEGRATION_PERMISSION_KEYS = new Set(['can_submit_efris', 'can_process_glovo_orders']);
const noSideKeys = <T extends { key: string }>(items: T[], global: Set<string>) => items.filter((x) => !global.has(x.key) && !SIDE_KEYS.has(x.key) && !INTEGRATION_PERMISSION_KEYS.has(x.key));
const wsStart = <T extends Record<string, unknown>>(ws: T | null | undefined, retail: T | null | undefined, global: Set<string>) => Object.fromEntries(Object.entries({ ...(ws ?? retail ?? {}) }).filter(([k]) => !global.has(k))) as T;

/* Which side a person may work in. The server enforces it: switching to a blocked side never works. */
function WorksIn({ retail, wholesale, onChange }: { retail: boolean; wholesale: boolean; onChange: (retail: boolean, wholesale: boolean) => void }) {
  const cur = retail && wholesale ? 'both' : wholesale ? 'wholesale' : 'retail';
  const opts = [{ id: 'retail', label: 'Retail only', r: true, w: false }, { id: 'wholesale', label: 'Wholesale only', r: false, w: true }, { id: 'both', label: 'Retail + Wholesale', r: true, w: true }];
  return (
    <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="text-[0.8rem] font-semibold text-slate-800 mb-2">Works in</div>
      <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-white" role="radiogroup" aria-label="Works in" data-testid="works-in">
        {opts.map((o, i) => <button key={o.id} type="button" role="radio" aria-checked={cur === o.id} onClick={() => onChange(o.r, o.w)} className={`px-3 py-1.5 text-sm font-medium ${i ? 'border-l border-slate-300' : ''} ${cur === o.id ? (o.id === 'wholesale' ? 'bg-amber-500 text-white' : 'bg-brand-600 text-white') : 'text-slate-700 hover:bg-slate-50'}`}>{o.label}</button>)}
      </div>
      <p className="text-xs text-slate-500 mt-1.5">{cur === 'both' ? 'Both sides. Set restrictions for each below.' : `${cur === 'retail' ? 'Retail' : 'Wholesale'} only. Cannot switch.`}</p>
    </div>
  );
}

function StaffSettings() {
  const { user, isOwner, settings } = useAuth();
  const sides = editionOf(settings);
  const localMainComputer = typeof window !== 'undefined' && ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname.toLowerCase());
  const visibleAdminPermissions = localMainComputer ? ALL_ADMIN_PERMISSIONS : ALL_ADMIN_PERMISSIONS.filter((permission) => permission.key !== 'admin_network');
  const [staff, setStaff] = useState<Profile[] | null>(null);
  const [form, setForm] = useState({ email: '', username: '', full_name: '', role: 'dispenser' as Role, password: '', title: 'Cashier', customTitle: '' });
  const [busy, setBusy] = useState(false);
  const [loginEdit, setLoginEdit] = useState<{ p: Profile; email: string; username: string } | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [perms, setPerms] = useState<{ p: Profile; draft: DispenserPermissions; draftW: DispenserPermissions; title: string } | null>(null);
  const [adminPerms, setAdminPerms] = useState<{ p: Profile; draft: AdminPermissions; draftW: AdminPermissions } | null>(null);
  const [archivePerms, setArchivePerms] = useState<{ p: Profile; draft: RecordArchivePermissions } | null>(null);
  const load = useCallback(async () => { const { data } = await localDb.from('profiles').select('*').order('created_at'); setStaff((data || []) as Profile[]); }, []);
  useEffect(() => { void load(); }, [load]);
  const owner = staff?.find((p) => p.is_owner);
  const update = async (p: Profile, patch: { role?: Role; active?: boolean; perms?: DispenserPermissions; permsW?: DispenserPermissions; adminPerms?: AdminPermissions; adminPermsW?: AdminPermissions; archivePerms?: RecordArchivePermissions; title?: string | null; email?: string; username?: string }) => {
    const r = await localDb.rpc('admin_update_staff', { p_user_id: p.id, p_role: patch.role ?? p.role, p_active: patch.active ?? p.active, p_dispenser_permissions: patch.perms ?? p.dispenser_permissions ?? {}, p_admin_permissions: patch.adminPerms ?? p.admin_permissions ?? {}, ...(patch.permsW ? { p_wholesale_permissions: patch.permsW } : {}), ...(patch.adminPermsW ? { p_admin_permissions_ws: patch.adminPermsW } : {}), ...(patch.archivePerms ? { p_archive_permissions: patch.archivePerms } : {}), ...(patch.title !== undefined ? { p_job_title: patch.title } : {}), ...(patch.email !== undefined ? { p_email: patch.email } : {}), ...(patch.username !== undefined ? { p_username: patch.username } : {}) });
    if (r.error) { toast(r.error.message, 'error'); return false; }
    void load(); return true;
  };
  const saveLoginEdit = async () => {
    if (!loginEdit) return;
    const email = loginEdit.email.trim().toLowerCase();
    const username = loginEdit.username.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Enter a valid email address.', 'error'); return; }
    if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) { toast('Username must be 3-30 characters and use letters, numbers, dots, underscores or hyphens.', 'error'); return; }
    setLoginBusy(true);
    const saved = await update(loginEdit.p, { email, username });
    setLoginBusy(false);
    if (saved) {
      toast(`Login details updated for ${loginEdit.p.full_name}.`, 'success');
      setLoginEdit(null);
    }
  };
  const create = async () => {
    if (!form.full_name.trim() || !form.email.trim() || !form.username.trim()) { toast('Enter the name, username and email.', 'error'); return; }
    if (form.password.length < 6) { toast('The password must be at least 6 characters.', 'error'); return; }
    const title = form.title === 'Other' ? form.customTitle.trim() : form.title;
    if (form.title === 'Other' && !title) { toast('Type the job title.', 'error'); return; }
    const preset = JOB_TITLES.find((j) => j.title === title);
    setBusy(true);
    const { error } = await adminCreateStaff(form.email, form.username, form.password, form.full_name, form.role, title || null, form.role === 'admin' ? {} : (preset ? presetPermissions(preset.blocks, preset.allows) : {}));
    setBusy(false);
    if (error) { toast(error, 'error'); return; }
    toast(`Account created for ${form.full_name} (${title || 'Staff'}). Share the username and password.`, 'success');
    setForm({ email: '', username: '', full_name: '', role: 'dispenser', password: '', title: 'Cashier', customTitle: '' }); void load();
  };
  const reset = async (p: Profile) => {
    const pw = await promptDialog({ title: `New password for ${p.full_name}`, message: 'They will be signed out of other devices.', input: { label: 'New password (min 6 characters)', required: true, type: 'text' }, confirmLabel: 'Set password' });
    if (!pw) return;
    const { error } = await adminResetPassword(p.id, pw);
    if (error) toast(error, 'error'); else toast(`Password changed for ${p.full_name}.`, 'success');
  };
  const del = async (p: Profile) => {
    if (!(await confirmDialog({ title: `Deactivate ${p.full_name}?`, message: 'They will be signed out and cannot sign in. Their profile and history will be retained.', confirmLabel: 'Deactivate account', danger: true }))) return;
    const { error } = await adminDeleteUser(p.id);
    if (error) toast(error, 'error'); else { toast('Account deactivated; profile and history retained.', 'success'); void load(); }
  };
  if (!staff) return <Loading />;
  // Counts only the restrictions that are shown (Use Retail / Use Wholesale are hidden unless the system is both).
  // Blocked items on the side(s) the person works in.
  const blocked = (p: Profile) => sidesShown(sides, !isBlocked(p.dispenser_permissions, 'can_use_retail'), !isBlocked(p.dispenser_permissions, 'can_use_wholesale')).reduce((t, side) => t + noSideKeys(ALL_DISPENSER_PERMISSIONS, GLOBAL_STAFF_KEYS).filter((x) => isBlocked(side === 'retail' ? p.dispenser_permissions : (p.wholesale_permissions ?? p.dispenser_permissions), x.key)).length, 0);
  const adminBlocked = (p: Profile) => sidesShown(sides, p.admin_permissions?.admin_retail !== true, p.admin_permissions?.admin_wholesale !== true).reduce((t, side) => t + noSideKeys(visibleAdminPermissions, GLOBAL_ADMIN_KEYS).filter((x) => (side === 'retail' ? p.admin_permissions : (p.admin_permissions_ws ?? p.admin_permissions))?.[x.key] === true).length, 0) + visibleAdminPermissions.filter((x) => GLOBAL_ADMIN_KEYS.has(x.key) && !SIDE_KEYS.has(x.key) && p.admin_permissions?.[x.key] === true).length;
  return (
    <div className="space-y-4">
    <CollapsibleSection id="settings-staff-access" title="Staff accounts and access" subtitle="Accounts, role restrictions, and per-module archive permissions.">
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start p-3">
      <Card><CardHeader title="Staff accounts" subtitle={<>Pick a job title for sensible restrictions, then adjust. Main administrator: <strong>{owner ? owner.full_name : '-'}</strong>.</>} />
        <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Restrictions</th><th>Archive permissions</th><th></th></tr></thead>
          <tbody>{staff.map((p) => {
            const me = p.id === user?.id;
            // Only the main administrator may change administrator accounts; nobody changes the main administrator but themself.
            const locked = me || p.is_owner || (p.role === 'admin' && !isOwner);
            return (
              <tr key={p.id}>
                <td><div className="font-medium flex items-center gap-1">{p.full_name}{p.is_owner && <span title="Main administrator"><Crown size={13} className="text-amber-500" /></span>}{me && <span className="text-xs text-brand-700 ml-1">(you)</span>}</div><div className="text-xs text-slate-500">Username: {p.username || '-'} ┬╖ Email: {p.email}</div></td>
                <td><div className="text-sm font-medium text-slate-800">{p.is_owner ? 'Main administrator' : p.job_title || (p.role === 'admin' ? 'Administrator' : 'Staff')}</div>{!p.is_owner && (locked ? <div className="text-xs text-slate-500">{p.role === 'admin' ? 'Administrator access' : 'Staff access'}</div> : <select className="mt-0.5 text-xs border border-slate-300 rounded-md px-1.5 py-0.5" aria-label={`Access level for ${p.full_name}`} value={p.role} onChange={(e) => void update(p, { role: e.target.value as Role })}><option value="dispenser">Staff access</option>{isOwner && <option value="admin">Administrator access</option>}</select>)}</td>
                <td>{locked ? (p.active ? <Badge color="green">Active</Badge> : <Badge color="gray">Deactivated</Badge>) : <button type="button" onClick={() => void update(p, { active: !p.active })} title="Click to change">{p.active ? <Badge color="green">Active</Badge> : <Badge color="gray">Deactivated</Badge>}</button>}</td>
                <td>{p.role === 'admin'
                  ? (p.is_owner ? <span className="text-xs text-slate-500">Never restricted</span>
                    : isOwner ? <Button size="sm" variant="outline" onClick={() => setAdminPerms({ p, draft: { ...(p.admin_permissions || {}) }, draftW: wsStart(p.admin_permissions_ws, p.admin_permissions, GLOBAL_ADMIN_KEYS) })}><ShieldCheck size={13} /> {adminBlocked(p) ? `${adminBlocked(p)} blocked` : 'None'}</Button>
                    : <span className="text-xs text-slate-500">{adminBlocked(p) ? `${adminBlocked(p)} blocked by main admin` : 'None'}</span>)
                  : <Button size="sm" variant="outline" onClick={() => setPerms({ p, draft: { ...(p.dispenser_permissions || {}) }, draftW: wsStart(p.wholesale_permissions, p.dispenser_permissions, GLOBAL_STAFF_KEYS), title: p.job_title || '' })}><ShieldCheck size={13} /> {blocked(p) ? `${blocked(p)} blocked` : 'None'}</Button>}</td>
                <td>{p.is_owner ? <span className="text-xs text-slate-500">Always allowed</span> : isOwner
                  ? <Button size="sm" variant="outline" aria-label={`Manage archive permissions for ${p.full_name}`} onClick={() => setArchivePerms({ p, draft: { ...(p.archive_permissions || {}) } })}>{RECORD_ARCHIVE_MODULES.filter((module) => p.archive_permissions?.[module.key] === true).length}/{RECORD_ARCHIVE_MODULES.length} modules</Button>
                  : <span className="text-xs text-slate-500">{RECORD_ARCHIVE_MODULES.filter((module) => p.archive_permissions?.[module.key] === true).length}/{RECORD_ARCHIVE_MODULES.length} modules</span>}</td>
                <td className="text-right whitespace-nowrap">{!p.is_owner && !me && (p.role !== 'admin' || isOwner) && <Button size="sm" variant="ghost" onClick={() => setLoginEdit({ p, email: p.email, username: p.username || '' })} title="Edit sign-in username and email" aria-label={`Edit login details for ${p.full_name}`}><Pencil size={14} /></Button>}{!locked && <><Button size="sm" variant="ghost" onClick={() => void reset(p)} title="Reset password"><KeyRound size={14} /></Button><Button size="sm" variant="ghost" onClick={() => void del(p)} title="Deactivate account"><Trash2 size={14} className="text-red-500" /></Button></>}</td>
              </tr>
            );
          })}</tbody></table></div>
      </Card>
      <Card><CardHeader title="Add a staff member" subtitle="One login per person" />
        <form className="px-4 pb-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void create(); }}>
          <Input label="Full name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
          <Input label="Username (used to sign in)" autoComplete="username" minLength={3} maxLength={30} pattern={'[A-Za-z0-9][A-Za-z0-9._\\x2D]{2,29}'} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} hint="3-30 letters, numbers, dots, underscores or hyphens." />
          <Input label="Email (for account creation)" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Input label="Starting password" type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} hint="They can change it from the account menu after signing in." />
          <Select label="Job title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} hint={form.role === 'admin' ? undefined : (JOB_TITLES.find((j) => j.title === form.title)?.description || 'Starts with no restrictions - set them in the list') + '. You can change what they may do afterwards.'}>{JOB_TITLES.map((j) => <option key={j.title} value={j.title}>{j.title}</option>)}<option value="Other">Other - type a titleΓÇª</option></Select>
          {form.title === 'Other' && <Input label="Type the job title" value={form.customTitle} maxLength={40} onChange={(e) => setForm({ ...form, customTitle: e.target.value })} placeholder="e.g. Lab technician, Clinical officer" />}
          <Select label="Access level" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })} hint={isOwner ? 'Can do everything unless restricted.' : 'Only the main administrator can add administrators.'}><option value="dispenser">Staff - only what the job title allows</option>{isOwner && <option value="admin">Administrator / Director</option>}</Select>
          <Button type="submit" loading={busy} className="w-full"><Plus size={15} /> Create account</Button>
        </form>
      </Card>
    </div>
    </CollapsibleSection>
      {loginEdit && <Modal open onClose={() => setLoginEdit(null)} title={`Edit login details - ${loginEdit.p.full_name}`} subtitle="Changing these details does not change the account password." footer={<><Button variant="secondary" onClick={() => setLoginEdit(null)}>Cancel</Button><Button loading={loginBusy} onClick={() => void saveLoginEdit()}><Save size={15} /> Save login details</Button></>}>
        <div className="grid gap-3">
          <Input label="Sign-in username" autoComplete="username" minLength={3} maxLength={30} pattern={'[A-Za-z0-9][A-Za-z0-9._\\x2D]{2,29}'} required value={loginEdit.username} onChange={(event) => setLoginEdit({ ...loginEdit, username: event.target.value })} hint="3-30 letters, numbers, dots, underscores or hyphens." />
          <Input label="Email address" type="email" autoComplete="email" required value={loginEdit.email} onChange={(event) => setLoginEdit({ ...loginEdit, email: event.target.value })} />
        </div>
      </Modal>}
      {perms && (
        <Modal open onClose={() => setPerms(null)} title={`Job & restrictions - ${perms.p.full_name}`} subtitle="Tick what they must NOT do." size="lg" footer={<><Button variant="secondary" onClick={() => setPerms(null)}>Cancel</Button><Button onClick={async () => { if (await update(perms.p, { perms: perms.draft, permsW: perms.draftW, title: perms.title.trim() || null })) { toast('Saved.', 'success'); setPerms(null); } }}>Save</Button></>}>
          <div className="mb-4 grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-2 items-end">
            <div>
              <Input label="Job title" list="pm-job-titles" maxLength={40} value={perms.title} inputClassName="text-sm" onChange={(e) => setPerms({ ...perms, title: e.target.value })} placeholder="e.g. Cashier" />
              <datalist id="pm-job-titles">{JOB_TITLES.map((j) => <option className="text-sm" key={j.title} value={j.title} style={{ fontSize: '0.875rem' }} />)}</datalist>
            </div>
            {JOB_TITLES.some((j) => j.title.toLowerCase() === perms.title.trim().toLowerCase()) && <Button variant="outline" onClick={() => { const j = JOB_TITLES.find((x) => x.title.toLowerCase() === perms.title.trim().toLowerCase()); if (j) { const pr = presetPermissions(j.blocks, j.allows); setPerms({ ...perms, draft: { ...pr, can_use_retail: perms.draft.can_use_retail, can_use_wholesale: perms.draft.can_use_wholesale }, draftW: wsStart(null, pr, GLOBAL_STAFF_KEYS) }); } }}>Use standard {perms.title.trim()} restrictions</Button>}
          </div>
          {sides === 'both' && <WorksIn retail={!isBlocked(perms.draft, 'can_use_retail')} wholesale={!isBlocked(perms.draft, 'can_use_wholesale')} onChange={(r, w) => setPerms({ ...perms, draft: { ...perms.draft, can_use_retail: !r, can_use_wholesale: !w } })} />}
          <RestrictionList sections={sidesShown(sides, !isBlocked(perms.draft, 'can_use_retail'), !isBlocked(perms.draft, 'can_use_wholesale')).map((side): RSection => side === 'retail'
            ? { id: 'retail', title: 'Retail', items: noSideKeys(ALL_DISPENSER_PERMISSIONS, GLOBAL_STAFF_KEYS), isBlocked: (k) => isBlocked(perms.draft, k as DispenserPermission), onChange: (k, v) => setPerms({ ...perms, draft: { ...perms.draft, [k]: v } }) }
            : { id: 'wholesale', title: 'Wholesale', items: noSideKeys(ALL_DISPENSER_PERMISSIONS, GLOBAL_STAFF_KEYS), isBlocked: (k) => isBlocked(perms.draftW, k as DispenserPermission), onChange: (k, v) => setPerms({ ...perms, draftW: { ...perms.draftW, [k]: v } }) })} />
        </Modal>
      )}
      {adminPerms && (
        <Modal open onClose={() => setAdminPerms(null)} title={`Administrator restrictions for ${adminPerms.p.full_name}`} subtitle="Tick what they must NOT do." size="lg" footer={<><Button variant="ghost" className="mr-auto" onClick={() => setAdminPerms({ ...adminPerms, draft: { ...adminPerms.draft, ...Object.fromEntries(visibleAdminPermissions.map((x) => [x.key, false])) }, draftW: {} })}>Clear all</Button><Button variant="secondary" onClick={() => setAdminPerms(null)}>Cancel</Button><Button onClick={async () => { if (await update(adminPerms.p, { adminPerms: adminPerms.draft, adminPermsW: adminPerms.draftW })) { toast('Administrator restrictions saved.', 'success'); setAdminPerms(null); } }}>Save restrictions</Button></>}>
          <p className="text-sm text-slate-600 mb-3">Only the main administrator manages administrators.</p>
          {sides === 'both' && <WorksIn retail={adminPerms.draft.admin_retail !== true} wholesale={adminPerms.draft.admin_wholesale !== true} onChange={(r, w) => setAdminPerms({ ...adminPerms, draft: { ...adminPerms.draft, admin_retail: !r, admin_wholesale: !w } })} />}
          <RestrictionList sections={[...sidesShown(sides, adminPerms.draft.admin_retail !== true, adminPerms.draft.admin_wholesale !== true).map((side): RSection => side === 'retail'
            ? { id: 'retail', title: 'Retail', items: noSideKeys(visibleAdminPermissions, GLOBAL_ADMIN_KEYS), isBlocked: (k) => adminPerms.draft[k as AdminPermission] === true, onChange: (k, v) => setAdminPerms({ ...adminPerms, draft: { ...adminPerms.draft, [k]: v } }) }
            : { id: 'wholesale', title: 'Wholesale', items: noSideKeys(visibleAdminPermissions, GLOBAL_ADMIN_KEYS), isBlocked: (k) => adminPerms.draftW[k as AdminPermission] === true, onChange: (k, v) => setAdminPerms({ ...adminPerms, draftW: { ...adminPerms.draftW, [k]: v } }) }),
            { id: 'general', title: 'Both sides', items: visibleAdminPermissions.filter((x) => GLOBAL_ADMIN_KEYS.has(x.key) && !SIDE_KEYS.has(x.key)), isBlocked: (k) => adminPerms.draft[k as AdminPermission] === true, onChange: (k, v) => setAdminPerms({ ...adminPerms, draft: { ...adminPerms.draft, [k]: v } }) }]} />
        </Modal>
      )}
      {archivePerms && (
        <Modal open onClose={() => setArchivePerms(null)} title={`Archive permissions for ${archivePerms.p.full_name}`} subtitle="Archive access is off by default. These permissions affect this person only." size="md" footer={<><Button variant="secondary" onClick={() => setArchivePerms(null)}>Cancel</Button><Button onClick={async () => { if (await update(archivePerms.p, { archivePerms: archivePerms.draft })) { toast('Archive permissions saved.', 'success'); setArchivePerms(null); } }}>Save permissions</Button></>}>
          <div className="space-y-3">
            {RECORD_ARCHIVE_MODULES.map((module) => <Checkbox key={module.key} label={module.label} description={module.description} checked={archivePerms.draft[module.key] === true} onChange={(checked) => setArchivePerms({ ...archivePerms, draft: { ...archivePerms.draft, [module.key]: checked } })} />)}
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Archiving hides a record from active lists only. Posted stock, supplier balances, financial reports and accounting effects are retained; restoring never reposts them.</p>
          </div>
        </Modal>
      )}
    </div>
  );
}

function BackupSettings() {
  const { settings } = useAuth();
  const [status, setStatus] = useState<Awaited<ReturnType<typeof localStorageStatus>> | null>(null);
  const [auto, setAuto] = useState<ServerBackupFile[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    setStatus(await localStorageStatus().catch(() => null));
    setAuto(await listServerBackups().then((r) => r.files).catch(() => []));
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const excel = async () => { setBusy('excel'); try { const r = await downloadExcelBackup(settings.pharmacy_name || 'My Pharmacy'); toast(`Backup saved: ${r.file} (${r.records.toLocaleString()} records). Keep a copy on USB.`, 'success'); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } finally { setBusy(null); } };
  const json = async () => { setBusy('json'); try { await exportLocalBackup(); toast('Technical copy downloaded.', 'success'); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } finally { setBusy(null); } };
  const confirmRestore = (what: React.ReactNode) => promptDialog({ title: 'Restore this backup?', message: <>This <strong>replaces all pharmacy records</strong> (products, stock, sales, customersΓÇª) with the ones in {what}. Staff logins are kept. A safety copy of the current data is saved first, so this can be undone.</>, input: { label: 'Type RESTORE to confirm', required: true, mustEqual: 'RESTORE' }, confirmLabel: 'Restore', danger: true });
  const restoreFile = async (file: File) => {
    setBusy('restore');
    let read: Awaited<ReturnType<typeof readBackupFile>>;
    try { read = await readBackupFile(file); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); setBusy(null); return; }
    setBusy(null);
    if (!(await confirmRestore(<><em>{file.name}</em> ({read.records.toLocaleString()} records)</>))) return;
    setBusy('restore');
    try { const r = await restoreBackup(read.backup); toast(`Restored ${r.imported.toLocaleString()} records. ReloadingΓÇª`, 'success'); window.setTimeout(() => window.location.reload(), 1200); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); setBusy(null); }
  };
  const restoreAuto = async (f: ServerBackupFile) => {
    if (!(await confirmRestore(<>the automatic backup <em>{autoLabel(f)}</em></>))) return;
    setBusy(`auto:${f.name}`);
    try { const r = await restoreServerBackup(f.name); toast(`Restored ${r.imported.toLocaleString()} records. ReloadingΓÇª`, 'success'); window.setTimeout(() => window.location.reload(), 1200); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); setBusy(null); }
  };
  const autoLabel = (f: ServerBackupFile) => f.kind === 'daily' ? (() => { const m = f.name.match(/^pharmacy-manager-(\d{4}-\d{2}-\d{2})(?:-(startup|manual)-?(\d{2})?(\d{2})?)?\.json$/); if (!m) return f.name; return m[2] === 'manual' ? `Back up now - ${formatDate(m[1])} ${m[3]}:${m[4]}` : m[2] === 'startup' ? `Catch-up backup - ${formatDate(m[1])}` : `Daily backup - ${formatDate(m[1])}`; })() : `Safety copy before ${f.name.replace(/-\d{4}-\d{2}-\d{2}T.*$/, '').replace(/^pre-/, '').replace(/-/g, ' ')} - ${formatDateTime(f.modified)}`;
  useEffect(() => { const h = () => void refresh(); window.addEventListener('pharmacy-backup-event', h); return () => window.removeEventListener('pharmacy-backup-event', h); }, [refresh]);
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
      <AutoBackupCard onChanged={() => void refresh()} />
      <Card><CardHeader title="Back up your data" subtitle="One Excel file with all records" />
        <div className="px-4 pb-4 space-y-3 text-sm">
          <p className="text-slate-600">An <strong>Excel file</strong> with all records. Use it in <strong>Restore</strong> below, here or on a new computer.</p>
          <div className="flex flex-wrap gap-2">
            <Button loading={busy === 'excel'} onClick={() => void excel()}><FileSpreadsheet size={15} /> Download backup (Excel)</Button>
            <Button variant="ghost" loading={busy === 'json'} onClick={() => void json()} title="Exact copy for technical support"><Download size={14} /> Technical copy (.json)</Button>
          </div>
          <p className="text-xs text-slate-500">Download one weekly and keep it <strong>off this computer</strong> (USB, Google Drive).</p>
          <div className="rounded-lg bg-slate-50 p-3 space-y-1 text-xs text-slate-600">
            <div className="flex items-center gap-2"><HardDrive size={14} className="text-slate-500" /> <span className="break-all">{status?.database || 'ΓÇª'}</span></div>
            <div>{status ? `${status.recordCount.toLocaleString()} records in the database` : ''}</div>
          </div>
        </div>
      </Card>
      <Card><CardHeader title="Restore from a backup" subtitle="Put back the data from a backup file" />
        <div className="px-4 pb-4 space-y-3 text-sm">
          <p className="text-slate-600">Choose a backup made by this system: the <strong>Excel (.xlsx)</strong> file, a technical copy <strong>(.json)</strong>, or an automatic backup file. You will be asked to confirm first.</p>
          <label className={`inline-flex items-center gap-2 cursor-pointer rounded-lg bg-brand-600 hover:bg-brand-700 text-white px-3.5 py-2 text-sm font-medium ${busy ? 'opacity-50 pointer-events-none' : ''}`}><Upload size={15} /> {busy === 'restore' ? 'ReadingΓÇª' : 'Restore from a backup file'}<input type="file" accept=".xlsx,.xls,.json,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void restoreFile(f); }} /></label>
        </div>
      </Card>
      <Card><CardHeader title="Automatic backups on this computer" subtitle="Daily (last 30) and before updates" action={<Button variant="ghost" size="sm" onClick={() => void refresh()}><RefreshCw size={14} /> Refresh</Button>} />
        {!auto ? <Loading /> : auto.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-500">None yet - the first one is saved today.</p> : (
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">{auto.map((f) => (
            <div key={f.name} className="px-4 py-2 flex items-center justify-between gap-3 text-sm">
              <div className="min-w-0"><div className="font-medium text-slate-800">{autoLabel(f)}</div><div className="text-xs text-slate-500">{(f.size / 1024 / 1024).toFixed(1)} MB</div></div>
              <Button size="sm" variant="outline" loading={busy === `auto:${f.name}`} disabled={!!busy} onClick={() => void restoreAuto(f)}><RotateCcw size={13} /> Restore</Button>
            </div>
          ))}</div>
        )}
        {status?.backupFolder && <p className="px-4 pb-3 pt-2 text-xs text-slate-500 break-all">Folder: {status.backupFolder}</p>}
      </Card>
    </div>
  );
}

/* Automatic backup: time of day, the folder it is saved in, Back up now and notifications. */
function AutoBackupCard({ onChanged }: { onChanged: () => void }) {
  const [info, setInfo] = useState<BackupSettingsInfo | null>(null);
  const [time, setTime] = useState('20:00');
  const [busy, setBusy] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [perm, setPerm] = useState(() => (notificationsSupported() ? Notification.permission : 'unsupported'));
  const load = useCallback(async () => { try { const r = await backupSettings(); setInfo(r); setTime(r.time); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const h = () => void load(); window.addEventListener('pharmacy-backup-event', h); return () => window.removeEventListener('pharmacy-backup-event', h); }, [load]);
  const save = async (body: { time?: string; folder?: string | null }, msg: string) => {
    setBusy(body.time !== undefined ? 'time' : 'folder');
    try { await saveBackupSettings(body); toast(msg, 'success'); await load(); onChanged(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } finally { setBusy(null); }
  };
  const now = async () => {
    setBusy('now');
    try { await backupNow(); window.dispatchEvent(new Event('pharmacy-backup-check')); await load(); onChanged(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } finally { setBusy(null); }
  };
  const allowNotes = async () => { const r = await askNotificationPermission(); setPerm(r as NotificationPermission); if (r === 'granted') { try { new Notification('Backup notifications are on', { body: 'You will be told when the daily backup starts and when it is finished.' }); } catch { /* ignore */ } } else if (r === 'denied') toast('Notifications are blocked in this browser. Allow them in the browser site settings.', 'error'); };
  return (
    <Card>
      <CardHeader title="Automatic backup" subtitle="Daily" />
      <div className="px-4 pb-4 space-y-4 text-sm" data-testid="auto-backup">
        <div className="flex flex-wrap items-end gap-2">
          <Input label="Backup time (every day)" type="time" value={time} onChange={(e) => setTime(e.target.value)} hint="Missed? Done at next start." />
          <Button loading={busy === 'time'} disabled={!info || time === info.time} onClick={() => void save({ time }, `Automatic backup set for ${time} every day.`)}><Clock size={15} /> Save time</Button>
        </div>
        <div>
          <div className="text-[0.8rem] font-medium text-slate-700 mb-1">Backup location</div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex items-start gap-2">
            <FolderOpen size={16} className="text-brand-600 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1"><div className="font-medium text-slate-800 break-all" data-testid="backup-folder">{info ? info.effectiveFolder : 'ΓÇª'}</div><div className="text-xs text-slate-500">{info?.folder ? 'Your folder' : 'Default folder'}</div></div>
          </div>
          <div className="flex flex-wrap gap-2 mt-2">
            <Button variant="outline" onClick={() => setPicker(true)}><Folder size={15} /> Choose folderΓÇª</Button>
            {info?.folder && <Button variant="ghost" loading={busy === 'folder'} onClick={() => void save({ folder: null }, 'Backups go to the default folder again.')}>Use default folder</Button>}
          </div>
          <p className="text-xs text-slate-500 mt-1">For an online copy, choose a OneDrive, Google Drive or Dropbox folder that is synced on this main computer. The provider app uploads the backup when it is online; if it is paused or offline, the file waits in the folder. Keep a separate backup as well.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button loading={busy === 'now'} onClick={() => void now()}><HardDrive size={15} /> Back up now</Button>
          {perm !== 'unsupported' && (perm === 'granted' || notificationsAllowed() ? <span className="text-xs text-emerald-700 inline-flex items-center gap-1"><Bell size={13} /> Notifications on</span> : <Button variant="ghost" onClick={() => void allowNotes()}><Bell size={15} /> Turn on notifications</Button>)}
        </div>
        <p className="text-xs text-slate-500">You are told when it starts and finishes.{info?.last && !info.last.error ? ` Last backup: ${formatDateTime(info.last.at)}.` : ''}{info?.last?.error ? ` Last backup failed: ${info.last.error}` : ''}</p>
      </div>
      {picker && <FolderPicker start={info?.folder || null} onClose={() => setPicker(false)} onPick={(f) => { setPicker(false); void save({ folder: f }, `Backups will be saved in ${f}.`); }} />}
    </Card>
  );
}

function FolderPicker({ start, onClose, onPick }: { start: string | null; onClose: () => void; onPick: (folder: string) => void }) {
  const [list, setList] = useState<FolderListing | null>(null);
  const [typed, setTyped] = useState(start || '');
  const [newName, setNewName] = useState('');
  const open = useCallback(async (p: string | null) => { try { const r = await browseFolders(p); setList(r); if (r.path) setTyped(r.path); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } }, []);
  useEffect(() => { void open(start); }, [open, start]);
  const sub = () => { const n = newName.trim().replace(/[\\/:*?"<>|]/g, ''); if (!n || !list?.path) return; onPick(list.path.endsWith(list.sep) ? list.path + n : list.path + list.sep + n); };
  return (
    <Modal open onClose={onClose} title="Choose the backup folder" subtitle="Folders on the server computer" size="lg" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!typed.trim()} onClick={() => onPick(typed.trim())}>Use this folder</Button></>}>
      <div className="space-y-3 text-sm" data-testid="folder-picker">
        <div className="flex flex-wrap gap-1.5">{[...(list?.drives || []), ...(list?.places || [])].map((d) => <Button key={d.path} size="sm" variant="outline" onClick={() => void open(d.path)}><HardDrive size={13} /> {d.name}</Button>)}</div>
        <div className="flex gap-2 items-end"><div className="flex-1"><Input label="Folder" value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void open(typed); }} /></div><Button variant="outline" onClick={() => void open(typed)}>Open</Button></div>
        <div className="border border-slate-200 rounded-lg max-h-72 overflow-y-auto divide-y divide-slate-100">
          {list?.parent && <button type="button" className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center gap-2 text-slate-600" onClick={() => void open(list.parent)}><ArrowUp size={14} /> Up one level</button>}
          {!list ? <div className="p-3"><Loading /></div> : !list.path ? <p className="p-3 text-slate-500">Choose a drive or place above.</p> : list.dirs.length === 0 ? <p className="p-3 text-slate-500">No folders inside. You can use this folder or make a new one below.</p> : list.dirs.map((d) => <button key={d.path} type="button" className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center gap-2" onClick={() => void open(d.path)}><Folder size={14} className="text-amber-500" /> {d.name}</button>)}
        </div>
        {list?.path && <div className="flex gap-2 items-end"><div className="flex-1"><Input label="Or make a new folder here" placeholder="Pharmacy backups" value={newName} onChange={(e) => setNewName(e.target.value)} /></div><Button variant="outline" disabled={!newName.trim()} onClick={sub}>Create and use</Button></div>}
      </div>
    </Modal>
  );
}

function GlobalFeedbackSoundCard() {
  const { profile, settings, adminCan, refreshSettings } = useAuth();
  const canEdit = profile?.role === 'admin' && adminCan('admin_settings');
  const configured = typeof settings.feedback_sounds === 'boolean';
  const enabled = settings.feedback_sounds === true;
  const [saving, setSaving] = useState(false);
  const save = async (value: boolean) => {
    if (!canEdit || saving) return;
    setSaving(true);
    const { error } = await localDb.from('settings').update({ feedback_sounds: value }).eq('id', 1);
    setSaving(false);
    if (error) { toast(error.message, 'error'); return; }
    await refreshSettings();
    window.dispatchEvent(new Event('pharmacy-settings-updated'));
    toast(value ? 'System-wide notification sounds enabled.' : 'System-wide notification sounds disabled.', 'success');
  };
  if (!canEdit) return null;
  return (
    <div data-testid="global-feedback-sounds">
      <Card>
        <CardHeader title="System-wide feedback sounds" subtitle="All staff and devices" />
        <div className="px-4 pb-4 space-y-3">
          <p className="text-sm text-slate-600">Brief success/error feedback tones and in-app alert chimes follow this shared setting for every signed-in user in Retail and Wholesale. Text and accessible notifications remain available when sounds are off or blocked by the browser.</p>
          <Checkbox label="Play notification sounds" description="Success, error, and in-app alert chimes apply globally after saving." checked={enabled} disabled={saving} onChange={(value) => void save(value)} />
          {!configured && <p role="status" className="rounded-lg bg-blue-50 p-3 text-xs text-blue-900">Sounds are off until an authorized administrator saves the system-wide setting.</p>}
        </div>
      </Card>
    </div>
  );
}

/* Pop-up notifications on this computer (low stock, backups). */
function NotificationsCard() {
  const [perm, setPerm] = useState(() => (notificationsSupported() ? Notification.permission : 'unsupported'));
  const [preferences, setPreferences] = useState(getAlertPreferences);
  const updatePreference = (patch: Partial<AlertPreferences>) => {
    try { setPreferences(saveAlertPreferences(patch)); toast('Alert preferences saved on this device.', 'success'); }
    catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
  };
  const allow = async () => { const r = await askNotificationPermission(); setPerm(r as NotificationPermission); if (r === 'granted') { try { new Notification('Notifications are on', { body: 'You will be told when a product falls below its minimum stock.' }); } catch { /* ignore */ } } else toast('Notifications are blocked in this browser. Allow them in the browser site settings.', 'error'); };
  return (
    <Card><CardHeader title="Stock alerts & pop-up notifications" subtitle="This computer" />
      <div className="px-4 pb-4 text-sm space-y-2">
        <p className="text-slate-600">Choose which stock alerts this device receives. Low-stock alerts use each product's minimum stock level. System sounds are managed centrally above.</p>
        <Checkbox label="Low-stock alerts" description="Alert when stock reaches a product's minimum." checked={preferences.lowStock} onChange={(value) => updatePreference({ lowStock: value })} />
        <Checkbox label="Out-of-stock alerts" description="Alert when a product has no usable stock remaining." checked={preferences.outOfStock} onChange={(value) => updatePreference({ outOfStock: value })} />
        {perm === 'unsupported' ? <p className="text-xs text-slate-500">This browser does not support desktop pop-up notifications; in-app alerts remain available.</p> :
          perm === 'granted' ? <span className="text-xs text-emerald-700 inline-flex items-center gap-1"><Bell size={13} /> Desktop pop-ups are allowed for this computer</span> : <Button variant="outline" onClick={() => void allow()}><Bell size={15} /> Turn on desktop pop-ups</Button>}
      </div>
    </Card>
  );
}

function AppearanceSettings() {
  const read = (k: string, d: string) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
  const [font, setFont] = useState(read('pm-font-family', 'Inter, "Segoe UI", system-ui, sans-serif'));
  const [size, setSize] = useState(Number(read('pm-font-size', '14')));
  const apply = (f: string, s: number) => {
    try { localStorage.setItem('pm-font-family', f); localStorage.setItem('pm-font-size', String(s)); } catch { toast('This browser blocked saving display settings.', 'error'); }
    window.dispatchEvent(new CustomEvent('pharmacy-appearance-updated', { detail: { fontFamily: f, fontSize: s } }));
  };
  return (
    <Card><CardHeader title="Text size & typeface" subtitle="Saved on this device only" />
      <div className="px-4 pb-4 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select label="Typeface" value={font} onChange={(e) => { setFont(e.target.value); apply(e.target.value, size); }}>
            <option value={'Inter, "Segoe UI", system-ui, sans-serif'}>Inter (default)</option><option value={'"Segoe UI", system-ui, sans-serif'}>Segoe UI</option><option value="Arial, Helvetica, sans-serif">Arial</option><option value="Verdana, Geneva, sans-serif">Verdana (wide, easy to read)</option><option value="Tahoma, Geneva, sans-serif">Tahoma</option>
          </Select>
          <div><label className="block text-[0.8rem] font-medium text-slate-700 mb-1">Text size: {size}px</label><input type="range" min={12} max={18} value={size} onChange={(e) => { const v = Number(e.target.value); setSize(v); apply(font, v); }} className="w-full accent-brand-600" /><div className="flex justify-between text-xs text-slate-400"><span>Compact</span><span>Large</span></div></div>
        </div>
        <p className="text-xs text-slate-500">The business logo is set once for all devices in Admin Controls ΓåÆ Reports & letterhead.</p>
      </div>
    </Card>
  );
}

export function DemoData() {
  const [busy, setBusy] = useState(false);
  const seed = async () => {
    if (!(await confirmDialog({ title: 'Load test data?', message: 'Adds practice records marked DEMO. Real records are not changed.', confirmLabel: 'Load test data' }))) return;
    setBusy(true);
    try {
      const existing = await localDb.from('products').select('id').eq('product_code', 'DEMO-001');
      if ((existing.data || []).length) { toast('Test data is already loaded.', 'info'); return; }
      const sup = await localDb.from('suppliers').insert({ name: 'DEMO - Kampala Medical Supplies', phone: '+256 700 111 222', credit_days: 30, opening_balance: 0, notes: 'DEMO record' }).select('*').single();
      const cus = await localDb.from('customers').insert({ name: 'DEMO - Credit Customer', phone: '+256 700 333 444', credit_limit: 200000, credit_days: 14, opening_balance: 0, notes: 'DEMO record' }).select('*').single();
      if (sup.error || cus.error) throw new Error(sup.error?.message || cus.error?.message);
      const defs = [
        { name: 'DEMO - Paracetamol 500mg', generic_name: 'Paracetamol', base_unit: 'tablet', sell_unit: 'strip', purchase_unit: 'box', sell_to_base: 10, purchase_to_base: 100, sell_price: 1000, cost: 6000, qty: 10, min: 100 },
        { name: 'DEMO - Amoxicillin 250mg', generic_name: 'Amoxicillin', base_unit: 'capsule', sell_unit: 'strip', purchase_unit: 'box', sell_to_base: 10, purchase_to_base: 100, sell_price: 3000, cost: 18000, qty: 5, min: 50, prescription: true },
        { name: 'DEMO - Coartem 20/120', generic_name: 'Artemether/Lumefantrine', base_unit: 'tablet', sell_unit: 'pack', purchase_unit: 'pack', sell_to_base: 24, purchase_to_base: 24, sell_price: 9000, cost: 6000, qty: 20, min: 48, prescription: true },
        { name: 'DEMO - ORS Sachet', generic_name: 'Oral Rehydration Salts', base_unit: 'sachet', sell_unit: 'sachet', purchase_unit: 'box', sell_to_base: 1, purchase_to_base: 50, sell_price: 500, cost: 15000, qty: 2, min: 20 },
        { name: 'DEMO - Chlorhexidine 100ml', generic_name: 'Chlorhexidine', base_unit: 'bottle', sell_unit: 'bottle', purchase_unit: 'carton', sell_to_base: 1, purchase_to_base: 24, sell_price: 6000, cost: 96000, qty: 1, min: 6 },
      ];
      const products: any[] = [];
      for (let i = 0; i < defs.length; i++) {
        const d = defs[i];
        const r = await localDb.from('products').insert({ name: d.name, generic_name: d.generic_name, base_unit: d.base_unit, sell_unit: d.sell_unit, purchase_unit: d.purchase_unit, sell_to_base: d.sell_to_base, purchase_to_base: d.purchase_to_base, sell_price: d.sell_price, min_stock: d.min, prescription: !!d.prescription, is_otc: !d.prescription, status: 'active', product_code: `DEMO-00${i + 1}`, barcode: `99900000${i + 1}` }).select('*').single();
        if (r.error) throw new Error(r.error.message);
        products.push({ ...r.data, def: d });
      }
      const day = (n: number) => todayKey(n);
      const pu = await localDb.rpc('complete_purchase', { p_supplier_id: sup.data.id, p_paid: 100000, p_payment_method: 'cash', p_invoice_no: 'DEMO-INV-1', p_notes: 'DEMO test data', p_lines: products.map((p, i) => ({ product_id: p.id, purchase_unit: p.purchase_unit, purchase_to_base: p.purchase_to_base, batch_no: `DEMO-B${i + 1}`, manufacture_date: day(-120), expiry_date: day(i === 3 ? 45 : 400 + i * 30), quantity: p.def.qty, unit_cost: p.def.cost, sell_price: p.sell_price })) });
      if (pu.error) throw new Error(pu.error.message);
      const batches = (await localDb.from('batches').select('*').in('product_id', products.map((p) => p.id))).data || [];
      const b = (pid: string) => batches.find((x: any) => x.product_id === pid);
      const s1 = await localDb.rpc('complete_sale', { p_notes: 'DEMO test data', p_lines: [{ product_id: products[0].id, batch_id: b(products[0].id).id, quantity_sell: 2, quantity_base: 20, unit_price: 1000, unit: 'strip' }, { product_id: products[3].id, batch_id: b(products[3].id).id, quantity_sell: 4, quantity_base: 4, unit_price: 500, unit: 'sachet' }], p_payments: [{ method: 'cash', amount: 4000 }], p_cash_tendered: 5000, p_change_given: 1000 });
      const s2 = await localDb.rpc('complete_sale', { p_customer_id: cus.data.id, p_notes: 'DEMO test data', p_prescription_ref: 'DEMO Rx 001 - Dr. Demo', p_lines: [{ product_id: products[2].id, batch_id: b(products[2].id).id, quantity_sell: 2, quantity_base: 48, unit_price: 9000, unit: 'pack' }], p_payments: [{ method: 'mobile_money', amount: 8000, reference: 'DEMO-MOMO' }] });
      if (s1.error || s2.error) throw new Error(s1.error?.message || s2.error?.message);
      await localDb.rpc('receive_customer_payment', { p_customer_id: cus.data.id, p_amount: 5000, p_method: 'cash', p_reference: 'DEMO' });
      await localDb.rpc('record_expense', { p_category: 'Electricity (UMEME / Yaka)', p_amount: 50000, p_payment_method: 'mobile_money', p_description: 'DEMO Yaka tokens', p_reference: 'DEMO-EXP-1' });
      await localDb.rpc('record_expense', { p_category: 'Transport & Delivery', p_amount: 15000, p_payment_method: 'cash', p_description: 'DEMO boda delivery', p_reference: 'DEMO-EXP-2' });
      toast('Test data loaded. Look for items starting with ΓÇ£DEMOΓÇ¥.', 'success');
    } catch (e) { toast(`Test data could not be fully loaded: ${e instanceof Error ? e.message : String(e)}`, 'error'); }
    finally { setBusy(false); }
  };
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
      <Card><CardHeader title="Training / test data" />
        <div className="px-4 pb-4 space-y-3 text-sm text-slate-600">
          <p>Practice records, all labelled <strong>DEMO</strong>.</p>
          <p className="text-amber-800 bg-amber-50 rounded-lg px-3 py-2">They count in the books until you <strong>Remove test data</strong>.</p>
          <Button loading={busy} onClick={() => void seed()}><Plus size={15} /> Load test data</Button>
        </div>
      </Card>
      <FreshStart />
    </div>
  );
}

/* Remove the DEMO records, or erase everything and start using the system for real. */
function FreshStart() {
  const { isOwner } = useAuth();
  const [demo, setDemo] = useState<Record<string, number> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await localDb.rpc('demo_data_summary'); setDemo(r.error ? null : r.data); }, []);
  useEffect(() => { void load(); }, [load]);
  const removeDemo = async () => {
    if (!demo?.records) return;
    if (!(await confirmDialog({ title: 'Remove all test (DEMO) data?', confirmLabel: 'Remove test data', danger: true, message: <>Removes {demo.products} demo product(s), {demo.customers} customer(s), {demo.suppliers} supplier(s), {demo.sales} sale(s), {demo.purchases} purchase(s), {demo.expenses} expense(s) and their stock, payments and accounting lines - {demo.records} records in all. Your real records are not touched. A safety copy is saved first.</> }))) return;
    setBusy('demo');
    const r = await localDb.rpc('remove_demo_data');
    setBusy(null);
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast(r.data?.kept_products ? `${r.data.message} ${r.data.kept_products} demo product(s) were kept because real sales use them.` : r.data?.message || 'Test data removed.', 'success');
    void load();
  };
  const erase = async () => {
    const typed = await promptDialog({ title: 'Erase all records and start fresh?', danger: true, confirmLabel: 'Continue', message: <div className="space-y-2"><p>This deletes <strong>every</strong> product, stock batch, sale, purchase, customer, supplier, expense, payment, stocktake, accounting entry and the audit trail.</p><p>Kept: staff, settings, categories and accounts. A safety copy is saved first.</p></div>, input: { label: 'Type ERASE to confirm', required: true, mustEqual: 'ERASE' } });
    if (!typed) return;
    const pw = await promptDialog({ title: 'Confirm with your password', confirmLabel: 'Erase everything', danger: true, input: { label: 'Your password', required: true, type: 'password' } });
    if (!pw) return;
    setBusy('erase');
    const r = await localDb.rpc('erase_all_business_data', { p_confirm: 'ERASE', p_password: pw });
    setBusy(null);
    if (r.error) { toast(r.error.message, 'error'); return; }
    toast(`Done - ${Number(r.data?.records || 0).toLocaleString()} records erased. ReloadingΓÇª`, 'success');
    window.setTimeout(() => window.location.reload(), 1500);
  };
  return (
    <Card><CardHeader title={<span className="flex items-center gap-2"><Eraser size={16} className="text-brand-600" /> Start using the system for real</span>} subtitle="Clear practice data" />
      <div className="px-4 pb-4 space-y-4 text-sm text-slate-600">
        <div className="rounded-lg border border-slate-200 p-3 space-y-2">
          <div className="font-medium text-slate-800">1. Remove test data</div>
          <p>{demo === null ? 'CheckingΓÇª' : demo.records ? <>Found <strong>{demo.records}</strong> test records ({demo.products} products, {demo.sales} sales, {demo.purchases} purchases, {demo.expenses} expensesΓÇª).</> : 'No test (DEMO) data in the system.'}</p>
          <Button variant="outline" loading={busy === 'demo'} disabled={!demo?.records} onClick={() => void removeDemo()}><Trash2 size={14} /> Remove test data</Button>
        </div>
        <div className="rounded-lg border border-red-200 p-3 space-y-2">
          <div className="font-medium text-slate-800">2. Or erase everything and start fresh</div>
          <p>Use if you practised with made-up records. Staff and settings are kept.</p>
          {isOwner ? <Button variant="danger" loading={busy === 'erase'} onClick={() => void erase()}><Eraser size={14} /> Erase all recordsΓÇª</Button> : <p className="text-xs text-slate-500">Only the main administrator can do this.</p>}
        </div>
      </div>
    </Card>
  );
}



