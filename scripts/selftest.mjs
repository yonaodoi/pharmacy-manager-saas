/*
 * Pharmacy Manager business-logic self test.
 * Starts a throw-away server with an empty temporary database and exercises every
 * module end to end: setup, staff & restrictions, products, batches, purchases,
 * POS sales, credit & payments, voids, expenses, stocktake, day closing,
 * accounting balance, backups and crash recovery.
 * Your real database is never touched.   Run:  npm test
 */
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import forge from 'node-forge';
import ts from 'typescript';
import * as XLSX from 'xlsx';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { buildEncryptedEnvelope, buildGlobalInfo, clearEfrisCredentials, configureEfrisCredentials, efrisCredentialStatus } from './efris.mjs';
import { clearGlovoCredentials, configureGlovoCredentials, glovoCredentialStatus } from './glovo.mjs';
import { configureGlovoPartner, glovoPartnerStatus } from './glovo-partner.mjs';
import { createTailscale, tailscaleCandidates } from './tailscale.mjs';
import { isNewer, versionKey } from './update-finder.mjs';
import { isCarryArchive, isUpdateArchive } from './update-archive.mjs';
import { choosePrimaryLan, isWindowsHotspotInterface, mergeWindowsNetworkInterfaces, WINDOWS_HOTSPOT_SUBNET } from './network-info.mjs';
import { copyProgramFiles, restoreProgramFromSnapshot } from './update-files.mjs';
import { carryAlongInstallerPath, installerName, publishInstaller } from './installer-publish.mjs';
import { createPackageFileHashes, verifyPackageFileHashes } from './installer-integrity.mjs';
import { createUpdater, regulateStorage, removePreviousInstalledUpdates, startInstallerRefresh } from './updater.mjs';
import { removeSecurityMonitoringData } from './remove-security-monitoring-data.mjs';
import { create as createQr } from 'qrcode';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readStocktakeTemplate = () => XLSX.read(
  fs.readFileSync(path.join(ROOT, 'public', 'new-and-existing-blank.xlsx')),
  { type: 'buffer', cellStyles: true },
);
async function loadClientModule(file) {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8')
    .replace(/import\s*\{([^}]+)\}\s*from\s*['"](?:\.\/productOptions|@\/lib\/productOptions)['"];?/g,
      (_, names) => `const {${names}} = globalThis.__SELFTEST_PRODUCT_OPTIONS;`)
    .replace(/import\s*\{([^}]+)\}\s*from\s*['"](?:\.\/bulkImportColumns|@\/lib\/bulkImportColumns)['"];?/g,
      (_, names) => `const {${names}} = globalThis.__SELFTEST_BULK_PRODUCT_COLUMNS;`)
    .replace(/import\s*\{([^}]+)\}\s*from\s*['"](?:\.\/types|@\/lib\/types)['"];?/g,
      (_, names) => `const {${names}} = globalThis.__SELFTEST_PRODUCT_TYPES;`)
    .replace(/import\s*\{([^}]+)\}\s*from\s*['"](?:\.\/productDisplay|@\/lib\/productDisplay)['"];?/g,
      (_, names) => `const {${names}} = globalThis.__SELFTEST_PRODUCT_DISPLAY;`)
    .replace("import * as XLSX from 'xlsx';", 'const XLSX = globalThis.__SELFTEST_XLSX;')
    .replace(/import\s*\{([^}]+)\}\s*from\s*['"]fflate['"];?/g,
      (_, names) => `const {${names}} = globalThis.__SELFTEST_FFLATE;`)
    .replace("import { fetchBackup, postBackup, todayKey } from '@/lib/local-db';", 'const { fetchBackup, postBackup, todayKey } = globalThis.__SELFTEST_BACKUP_LOCAL_DB;')
    .replace("import { vendorLine } from '@/lib/vendor';", 'const { vendorLine } = globalThis.__SELFTEST_VENDOR;')
    .replace("import { getAppName } from '@/lib/appName';", 'const { getAppName } = globalThis.__SELFTEST_APP_NAME;')
    .replace("import { parseBackupCsvTable, serializeBackupCsvTable, type BackupCsvTableMetadata } from '@/lib/backupCsv';",
      'const { parseBackupCsvTable, serializeBackupCsvTable } = globalThis.__SELFTEST_BACKUP_CSV;');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);
}
const reorderLogic = await loadClientModule('src/lib/reorder.ts');
const linkClipboard = await loadClientModule('src/lib/linkClipboard.ts');
const connectionErrors = await loadClientModule('src/lib/connectionError.ts');
const statementSummary = await loadClientModule('src/lib/statementSummary.ts');
const reportLayout = await loadClientModule('src/lib/reportLayout.ts');
const reportIndexes = await loadClientModule('src/lib/reportIndexes.ts');
const invoiceLayout = await loadClientModule('src/lib/invoiceLayout.ts');
const productDisplay = await loadClientModule('src/lib/productDisplay.ts');
globalThis.__SELFTEST_PRODUCT_DISPLAY = productDisplay;
const productOptions = await loadClientModule('src/lib/productOptions.ts');
globalThis.__SELFTEST_PRODUCT_OPTIONS = productOptions;
const productTypes = await loadClientModule('src/lib/types.ts');
globalThis.__SELFTEST_PRODUCT_TYPES = productTypes;
const bulkProductColumns = await loadClientModule('src/lib/bulkImportColumns.ts');
globalThis.__SELFTEST_BULK_PRODUCT_COLUMNS = bulkProductColumns;
const productImportTemplate = await loadClientModule('src/lib/productImportTemplate.ts');
const productBulkImport = await loadClientModule('src/lib/productBulkImport.ts');
globalThis.__SELFTEST_FFLATE = { unzipSync, zipSync, strFromU8, strToU8 };
const keyboardShortcuts = await loadClientModule('src/lib/keyboardShortcuts.ts');
const offlineStorage = await loadClientModule('src/lib/offlineStorage.ts');
const documentQrPayload = await loadClientModule('src/lib/documentQrPayload.ts');
const stocktakeDraft = await loadClientModule('src/lib/stocktakeDraft.ts');
const networkLinks = await loadClientModule('src/lib/networkLinks.ts');
const themePreferences = await loadClientModule('src/lib/theme.ts');
const appearancePreferences = await loadClientModule('src/lib/appearance.ts');
const stockUnits = await loadClientModule('src/lib/stockUnits.ts');
const productUnitConversions = await loadClientModule('src/lib/productUnitConversions.ts');
const productPricing = await loadClientModule('src/lib/productPricing.ts');
const backupCsv = await loadClientModule('src/lib/backupCsv.ts');
globalThis.__SELFTEST_BACKUP_CSV = backupCsv;
globalThis.__SELFTEST_XLSX = XLSX;
let backupFixture;
globalThis.__SELFTEST_BACKUP_LOCAL_DB = {
  fetchBackup: async () => backupFixture,
  postBackup: async (backup) => backup,
  todayKey: () => '2027-01-01',
};
globalThis.__SELFTEST_VENDOR = { vendorLine: () => 'Nayotec Solutions · support' };
globalThis.__SELFTEST_APP_NAME = { getAppName: () => 'Pharmacy Manager' };
const backupFormats = await loadClientModule('src/lib/backup.ts');
const productSaleUnits = await loadClientModule('src/lib/productSaleUnits.ts');
const purchaseImportTemplate = await loadClientModule('src/lib/purchaseImportTemplate.ts');
const workbookDropdowns = await loadClientModule('src/lib/workbookDropdowns.ts');
const purchaseImportUnits = await loadClientModule('src/lib/purchaseImportUnits.ts');
const purchaseImportLines = await loadClientModule('src/lib/purchaseImportLines.ts');
const purchaseImportMatching = await loadClientModule('src/lib/purchaseImportMatching.ts');
const purchaseSupplierDetection = await loadClientModule('src/lib/purchaseSupplierDetection.ts');
const stocktakeWorkbook = await loadClientModule('src/lib/stocktakeWorkbook.ts');
const purchasePdf = await loadClientModule('src/lib/purchasePdf.ts');
const userProfit = await loadClientModule('src/lib/profitByUser.ts');
const financialStatements = await loadClientModule('src/lib/financialStatements.ts');
const logoSync = await loadClientModule('src/lib/logoSync.ts');
const displayPreferences = await loadClientModule('src/lib/displayPreferences.ts');
const alertPreferences = await loadClientModule('src/lib/alertPreferences.ts');
const stocktakeReport = await loadClientModule('src/lib/stocktakeReport.ts');
const businessTime = await loadClientModule('src/lib/businessTime.ts');
const auditText = await loadClientModule('src/lib/auditText.ts');
globalThis.__SELFTEST_XLSX = XLSX;
globalThis.__SELFTEST_PARSE_PURCHASE_PDF_ROWS = purchasePdf.parsePurchasePdfRows;
globalThis.__SELFTEST_PDFJS = {
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 1,
      getPage: async () => ({
        getTextContent: async () => ({ items: globalThis.__SELFTEST_PDF_ITEMS || [] }),
      }),
    }),
  }),
};
const bulkImportRuntimeSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'bulkImport.ts'), 'utf8')
  .replace("import { loadPdfjs } from '@/lib/pdfjs';", 'const loadPdfjs = async () => globalThis.__SELFTEST_PDFJS;')
  .replace("import { parsePurchasePdfRows } from '@/lib/purchasePdf';", 'const parsePurchasePdfRows = globalThis.__SELFTEST_PARSE_PURCHASE_PDF_ROWS;')
  .replace("const XLSX = await import('xlsx');", 'const XLSX = globalThis.__SELFTEST_XLSX;')
  .replace("return import('xlsx').then((XLSX) =>", "return Promise.resolve(globalThis.__SELFTEST_XLSX).then((XLSX) =>");
const bulkImportRuntimeOutput = ts.transpileModule(bulkImportRuntimeSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
const bulkImportRuntime = await import(`data:text/javascript;base64,${Buffer.from(bulkImportRuntimeOutput).toString('base64')}`);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pharmacy-selftest-'));
const PORT = 4300 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_DEVICE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TEST_TAB_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
let server; let passed = 0; let failed = 0;
let durablePurchaseImportDraftId = '';

// A stand-in for the Tailscale command-line tool (not on Windows, where the real one is used read-only).
const FAKE_TS = process.platform === 'win32' ? null : path.join(DATA, 'fake-tailscale');
if (FAKE_TS) fs.writeFileSync(FAKE_TS, `#!/bin/sh\nif [ "$1" = "status" ]; then echo '{"Version":"1.80.0","BackendState":"Running","TailscaleIPs":["100.101.102.103","fd7a::1"],"Self":{"HostName":"PHARMACY-PC","DNSName":"pharmacy-pc.tail1234.ts.net.","TailscaleIPs":["100.101.102.103"],"UserID":1,"Online":true},"User":{"1":{"LoginName":"owner@gmail.com","DisplayName":"Owner"}},"CurrentTailnet":{"Name":"owner@gmail.com"},"Peer":{"k1":{"HostName":"TILL-2","DNSName":"till-2.tail1234.ts.net.","OS":"windows","TailscaleIPs":["100.88.1.2"],"Online":true,"UserID":1}}}'; exit 0; fi\nif [ "$1" = "serve" ] && [ "$2" = "status" ]; then if [ -f "$0.serve" ]; then P=$(cat "$0.serve"); echo "{\\"TCP\\":{\\"443\\":{\\"HTTPS\\":true}},\\"Web\\":{\\"pharmacy-pc.tail1234.ts.net:443\\":{\\"Handlers\\":{\\"/\\":{\\"Proxy\\":\\"http://127.0.0.1:$P\\"}}}}}"; else echo '{}'; fi; exit 0; fi\nif [ "$1" = "serve" ] && [ "$2" = "--bg" ]; then echo "$4" > "$0.serve"; echo 'Available within your tailnet: https://pharmacy-pc.tail1234.ts.net/'; exit 0; fi\nif [ "$1" = "serve" ]; then rm -f "$0.serve"; exit 0; fi\nif [ "$1" = "ip" ]; then echo 100.101.102.103; exit 0; fi\nif [ "$1" = "version" ]; then echo 1.80.0; exit 0; fi\nif [ "$1" = "login" ]; then echo; echo 'To authenticate, visit:' 1>&2; echo '	https://login.tailscale.com/a/abc123' 1>&2; sleep 2; exit 0; fi\nexit 0\n`, { mode: 0o755 });

function start() {
  server = spawn(process.execPath, [path.join(ROOT, 'backend', 'central-server.mjs')], { env: { ...process.env, LOCALAPPDATA: DATA, PHARMACY_DATA_DIR: DATA, PHARMACY_PORT: String(PORT), PHARMACY_HOST: '127.0.0.1', PHARMACY_UPDATE_SCAN: '0', PHARMACY_EFRIS_DISABLE_NETWORK: '1', PHARMACY_UPDATE_SEARCH_DIRS: path.join(DATA, 'downloads'), PHARMACY_SELFTEST: '1', ...(FAKE_TS ? { PHARMACY_TAILSCALE_CMD: FAKE_TS } : {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
  return waitReady();
}
async function waitReady() { for (let i = 0; i < 60; i++) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 150)); } throw new Error('Server did not start'); }
async function stop(signal = 'SIGTERM') { if (!server) return; const s = server; server = null; await new Promise((r) => { s.on('exit', r); s.kill(signal); }); }

async function call(p, body, h = {}) {
  const res = await fetch(BASE + p, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Pharmacy-Device-ID': TEST_DEVICE_ID, 'X-Pharmacy-Tab-ID': TEST_TAB_ID, ...h }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, mode: res.headers.get('x-pharmacy-mode-used'), body: await res.json().catch(() => ({})) };
}
const session = (login, tabId = TEST_TAB_ID) => ({ 'X-Pharmacy-User-ID': login.user.id, 'X-Pharmacy-Session': login.token, 'X-Pharmacy-Tab-ID': tabId });
const rpc = async (h, name, args = {}) => (await call('/api/rpc', { name, args }, h)).body;
const q = async (h, spec) => (await call('/api/query', spec, h)).body;
const select = async (h, table, filters = [], sel = '*') => (await q(h, { table, select: sel, filters })).data;
function check(label, cond, extra) { if (cond) { passed++; console.log(`  PASS  ${label}`); } else { failed++; console.log(`  FAIL  ${label}${extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 400) : ''}`); } }
const ok = (label, res) => check(label, res && !res.error, res?.error);
const denied = (label, res, pattern) => check(label, res?.error && (!pattern || pattern.test(res.error.message)), res);
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.01;
const r2t = (n) => Math.round(Number(n) * 100) / 100;
const today = new Date(); const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysFromNow = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return iso(d); };
const GLOVO_TEST_TOKEN = 'ephemeral-glovo-partner-token';
let glovoWebhookConfigured = false;

async function main() {
  console.log(`\n=== Pharmacy Manager self test (temporary data: ${DATA}) ===\n`);
  const settingsSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Settings.tsx'), 'utf8');
  const collapsibleSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'ui.tsx'), 'utf8');
  const appShellAppearanceSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'AppShell.tsx'), 'utf8');
  const themePickerSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'ThemePicker.tsx'), 'utf8');
  const vendorSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'vendor.ts'), 'utf8');
  const vendorComponentSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Vendor.tsx'), 'utf8');
  const productsSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Products.tsx'), 'utf8');
  check('Automatic sign-out remains editable and its saved timeout is independent of collapse state',
    settingsSource.includes('CollapsibleSection id="settings-automatic-signout"')
      && settingsSource.includes('value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}')
      && settingsSource.includes("update({ session_timeout_minutes: minutes })")
      && collapsibleSource.includes('aria-expanded={open}'));
  check('staff management has independent existing-user and default-collapsed Add new staff sections',
    settingsSource.includes('title="Manage existing user accounts"')
      && settingsSource.includes('id="settings-staff-add-user" title="Add new staff"')
      && settingsSource.includes('defaultOpen={false}'));
  check('backup-only controls are organized in independent collapsible subsections while device setup stays in Network',
    settingsSource.includes('id="settings-backup-automatic"')
      && settingsSource.includes('id="settings-backup-download"')
      && settingsSource.includes('id="settings-backup-restore-file"')
      && !settingsSource.includes('Excel (.xlsx)')
      && !settingsSource.includes('downloadExcelBackup')
      && settingsSource.includes('accept=".zip,.json,application/zip,application/json"')
      && settingsSource.includes('id="settings-backup-history"')
      && settingsSource.includes("show === 'network' && <div className=\"max-w-5xl space-y-4\">")
      && settingsSource.includes('<ConnectDevicesCard />'));
  check('Network & VPN retains local links, Tailscale and device access in independent collapsible sections',
    settingsSource.includes('id="settings-network-local-links"')
      && settingsSource.includes('id="settings-network-tailscale"')
      && settingsSource.includes('id="settings-network-device-access"'));
  const themeIds = themePreferences.THEMES.map((theme) => theme.id);
  check('built-in theme selection keeps existing palettes, adds new palettes, and retains custom colors',
    themePreferences.THEMES.length >= 14
      && new Set(themeIds).size === themeIds.length
      && ['green', 'blue', 'teal', 'purple', 'maroon', 'orange', 'gold', 'slate', 'indigo', 'rose', 'cyan', 'mint', 'copper', 'sky'].every((id) => themeIds.includes(id))
      && themePreferences.resolveTheme('custom:#123456').id === 'custom:#123456'
      && themePickerSource.includes('type="color"'));
  check('theme choices remain reachable in a vertically scrollable grid and Appearance cards collapse independently',
    themePickerSource.includes('max-h-[55vh] overflow-y-auto overscroll-contain touch-pan-y')
      && themePickerSource.includes('aria-pressed={on}')
      && settingsSource.includes('id="settings-appearance-feedback-sounds"')
      && settingsSource.includes('id="settings-appearance-notifications"')
      && settingsSource.includes('id="settings-appearance-typeface"')
      && settingsSource.includes('id="settings-appearance-install-app"'));
  check('Nayotec support displays retain both existing phone contacts, add the new number, and preserve the email',
    vendorSource.includes("email: 'nayotecsolutions@gmail.com'")
      && vendorSource.includes("phones: ['+256 778 453 970', '+256 757 138 745', '+256 708 454 929']")
      && vendorSource.includes("VENDOR.phones.join(' / ')")
      && vendorSource.includes("website: 'https://nayotecsolutions.com/'")
      && vendorComponentSource.includes('href={VENDOR.website}'));
  check('shared page layout uses compact responsive padding and About & support can use desktop width',
    fs.readFileSync(path.join(ROOT, 'src', 'components', 'AppShell.tsx'), 'utf8').includes('w-full p-3 sm:p-4 lg:p-5 pm-page-enter')
      && settingsSource.includes('show === \'about\' && <div className="w-full max-w-5xl">')
      && settingsSource.includes('min-h-24 min-w-0 overflow-x-auto')
      && settingsSource.includes('className="xl:col-span-2"'));
  check('keyboard users can skip to main content and focus it directly',
    appShellAppearanceSource.includes('href="#main-content"')
      && appShellAppearanceSource.includes('id="main-content" tabIndex={-1}')
      && appShellAppearanceSource.includes('focus:not-sr-only'));
  check('mobile navigation behaves as an accessible dialog with focus containment and Escape dismissal',
    appShellAppearanceSource.includes('role="dialog" aria-modal="true" aria-label="Main menu"')
      && appShellAppearanceSource.includes("if (event.key === 'Escape')")
      && appShellAppearanceSource.includes("event.key !== 'Tab'")
      && appShellAppearanceSource.includes('mobileMenuTriggerRef.current?.focus()')
      && appShellAppearanceSource.includes('aria-expanded={mobileOpen}'));
  check('keyboard activation supports Enter and Space on custom button roles, and modal focus skips hidden descendants',
    appShellAppearanceSource.includes("event.key === 'Enter' || event.key === ' '")
      && collapsibleSource.includes("el.closest('[hidden], [aria-hidden=\"true\"], [inert]')")
      && collapsibleSource.includes('el.getClientRects().length > 0'));
  check('typeface choices grow, font size is clamped to 10–18px, and stored values are normalized on app load',
    appearancePreferences.FONT_FAMILIES.length >= 9
      && appearancePreferences.FONT_FAMILIES.some((font) => font.value === 'Arial, Helvetica, sans-serif')
      && appearancePreferences.normalizeFontFamily('Arial, Helvetica, sans-serif') === 'Arial, Helvetica, sans-serif'
      && appearancePreferences.normalizeFontFamily('invalid-family') === appearancePreferences.FONT_FAMILIES[0].value
      && appearancePreferences.normalizeFontSize(9) === 10
      && appearancePreferences.normalizeFontSize(14) === 14
      && appearancePreferences.normalizeFontSize(99) === 18
      && settingsSource.includes('min={FONT_SIZE_MIN} max={FONT_SIZE_MAX}')
      && appShellAppearanceSource.includes('normalizeFontFamily(f)')
      && appShellAppearanceSource.includes('normalizeFontSize(s)'));
  const migrationFixture = path.join(DATA, 'monitoring-retirement-fixture');
  const fixtureSecurityDir = path.join(migrationFixture, 'security');
  fs.mkdirSync(fixtureSecurityDir, { recursive: true });
  fs.writeFileSync(path.join(fixtureSecurityDir, 'security-events.jsonl'), `${Array.from({ length: 75 }, (_, i) => JSON.stringify({ eventId: `queued-${i + 1}` })).join('\n')}\n`);
  fs.writeFileSync(path.join(fixtureSecurityDir, 'integrity-baseline.json'), '{"files":[]}');
  fs.writeFileSync(path.join(migrationFixture, 'pharmacy-manager.json'), '{"business":"preserve"}');
  fs.writeFileSync(path.join(migrationFixture, 'audit-log.json'), '{"audit":"preserve"}');
  fs.writeFileSync(path.join(migrationFixture, 'sessions.json'), '{"sessions":"preserve"}');
  const fixtureRemoved = removeSecurityMonitoringData(migrationFixture);
  check('security-monitoring migration removes all 75 queued incidents and baseline, preserving business, audit and session files',
    fixtureRemoved && !fs.existsSync(fixtureSecurityDir)
      && fs.readFileSync(path.join(migrationFixture, 'pharmacy-manager.json'), 'utf8') === '{"business":"preserve"}'
      && fs.readFileSync(path.join(migrationFixture, 'audit-log.json'), 'utf8') === '{"audit":"preserve"}'
      && fs.readFileSync(path.join(migrationFixture, 'sessions.json'), 'utf8') === '{"sessions":"preserve"}');
  const retiredQueue = path.join(DATA, 'security', 'security-events.jsonl');
  fs.mkdirSync(path.dirname(retiredQueue), { recursive: true });
  fs.writeFileSync(retiredQueue, `${Array.from({ length: 75 }, (_, i) => JSON.stringify({ eventId: `queued-${i + 1}` })).join('\n')}\n`);
  fs.writeFileSync(path.join(DATA, 'security', 'integrity-baseline.json'), '{"files":[]}');
  const tailscaleWindowsEnv = {
    PHARMACY_TAILSCALE_CMD: 'D:\\old\\tailscale.exe',
    ProgramFiles: 'D:\\Apps',
    ProgramW6432: 'C:\\ProgramFiles64',
    'ProgramFiles(x86)': 'E:\\Apps',
    LOCALAPPDATA: 'C:\\Users\\Tester\\AppData\\Local',
    APPDATA: 'C:\\Users\\Tester\\AppData\\Roaming',
    PATH: 'C:\\Tools\\One;C:\\Tailscale\\bin',
  };
  const tailscalePaths = tailscaleCandidates({ platform: 'win32', env: tailscaleWindowsEnv });
  check('Tailscale detection includes common MSI and per-user Windows install locations',
    tailscalePaths[0] === 'D:\\old\\tailscale.exe'
      && tailscalePaths.includes(path.win32.join('D:\\Apps', 'Tailscale', 'tailscale.exe'))
      && tailscalePaths.includes(path.win32.join('E:\\Apps', 'Tailscale IPN', 'tailscale.exe'))
      && tailscalePaths.includes(path.win32.join('C:\\Users\\Tester\\AppData\\Local', 'Tailscale', 'tailscale.exe'))
      && tailscalePaths.includes(path.win32.join('C:\\Users\\Tester\\AppData\\Local', 'Programs', 'Tailscale', 'tailscale.exe'))
      && tailscalePaths.includes(path.win32.join('C:\\Users\\Tester\\AppData\\Roaming', 'Tailscale IPN', 'tailscale.exe')));
  check('Tailscale discovery includes the standard Program Files path used by packaged Windows installs',
    tailscaleCandidates({ platform: 'win32', env: {} }).includes('C:\\Program Files\\Tailscale\\tailscale.exe'));
  check('Tailscale PATH discovery uses explicit absolute Windows directories',
    tailscalePaths.includes('C:\\Tailscale\\bin\\tailscale.exe') && !tailscaleCandidates({ platform: 'win32', env: { PATH: '.;relative\\bin' } }).some((candidate) => candidate.startsWith('.')));
  const windowsStatusJson = JSON.stringify({ Version: '1.80.0', BackendState: 'Running', Self: { HostName: 'PHARMACY-PC', TailscaleIPs: ['100.101.102.103'], UserID: 1 }, User: { '1': { LoginName: 'owner@example.test' } }, Peer: {} });
  const missingExecutable = () => Object.assign(new Error('file not found'), { code: 'ENOENT' });
  const attemptedTailscalePaths = [];
  const staleOverrideFallback = createTailscale({
    platform: 'win32',
    env: { PHARMACY_TAILSCALE_CMD: 'D:\\stale\\tailscale.exe', PATH: 'C:\\Tools\\Tailscale' },
    log: () => {},
    execFileImpl: (file, args, _options, callback) => {
      attemptedTailscalePaths.push(file);
      if (file === 'C:\\Tools\\Tailscale\\tailscale.exe' && args[0] === 'status') callback(null, windowsStatusJson, '');
      else callback(missingExecutable(), '', '');
    },
  });
  const staleOverrideStatus = await staleOverrideFallback.status();
  check('a stale configured Tailscale path falls back to the installed CLI found on PATH',
    attemptedTailscalePaths[0] === 'D:\\stale\\tailscale.exe'
      && staleOverrideStatus.installed && staleOverrideStatus.state === 'Running'
      && attemptedTailscalePaths.includes('C:\\Tools\\Tailscale\\tailscale.exe'));
  const serviceExecutablePath = '"C:\\Program Files (x86)\\Tailscale IPN\\tailscaled.exe"';
  const serviceQuery = `\nSERVICE_NAME: Tailscale\n        TYPE               : 10  WIN32_OWN_PROCESS\n        BINARY_PATH_NAME   : ${serviceExecutablePath}\n`;
  const serviceSiblingPath = 'C:\\Program Files (x86)\\Tailscale IPN\\tailscale.exe';
  let serviceSiblingWasTried = false;
  const servicePathDetection = createTailscale({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    log: () => {},
    execFileImpl: (file, args, _options, callback) => {
      if (args[0] === 'qc' && args[1] === 'Tailscale') { callback(null, serviceQuery, ''); return; }
      if (file === serviceSiblingPath && args[0] === 'status') { serviceSiblingWasTried = true; callback(null, windowsStatusJson, ''); return; }
      callback(missingExecutable(), '', '');
    },
  });
  const servicePathStatus = await servicePathDetection.status();
  check('Windows service ImagePath resolves the adjacent CLI for an MSI install',
    serviceSiblingWasTried && servicePathStatus.installed && servicePathStatus.state === 'Running');
  const serviceOnlyDetection = createTailscale({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    log: () => {},
    execFileImpl: (_file, args, _options, callback) => {
      if (args[0] === 'qc' && args[1] === 'Tailscale') callback(null, serviceQuery, '');
      else callback(missingExecutable(), '', '');
    },
  });
  const serviceOnlyStatus = await serviceOnlyDetection.status();
  check('a registered Tailscale service without a discoverable CLI is not misreported as uninstalled',
    serviceOnlyStatus.installed && serviceOnlyStatus.state === 'CliUnavailable' && /service is installed.*command-line tool/i.test(serviceOnlyStatus.message)
      && serviceOnlyStatus.diagnostics?.serviceCheck === 'found');
  const serviceAbsentDetection = createTailscale({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    log: () => {},
    execFileImpl: (_file, args, _options, callback) => {
      if (args[0] === 'qc' && args[1] === 'Tailscale') callback(Object.assign(new Error('service absent'), { code: 1060 }), '', '[SC] OpenService FAILED 1060');
      else callback(missingExecutable(), '', '');
    },
  });
  const serviceAbsentStatus = await serviceAbsentDetection.status();
  check('Tailscale is reported absent only when both CLI discovery and the service query confirm absence',
    !serviceAbsentStatus.installed && serviceAbsentStatus.state === 'NotInstalled' && serviceAbsentStatus.diagnostics?.serviceCheck === 'absent');
  const serviceCheckFailure = createTailscale({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    log: () => {},
    execFileImpl: (_file, args, _options, callback) => {
      if (args[0] === 'qc' && args[1] === 'Tailscale') callback(Object.assign(new Error('service query unavailable'), { code: 1 }), '', 'Service Control Manager unavailable');
      else callback(missingExecutable(), '', '');
    },
  });
  const serviceCheckFailureStatus = await serviceCheckFailure.status();
  check('an unavailable Windows service check produces actionable indeterminate diagnostics, not a false uninstall claim',
    !serviceCheckFailureStatus.installed && serviceCheckFailureStatus.state === 'DetectionFailed'
      && /Do not reinstall based only on this message/i.test(serviceCheckFailureStatus.message)
      && serviceCheckFailureStatus.diagnostics?.serviceCheck === 'unavailable');
  check('official-client Tailscale release version is newer than R98.11.5 and recognized by update discovery',
    versionKey('2026.12.16-R98.11.6').join('|') === '20261216|98|11|6'
      && isNewer('2026.12.16-R98.11.6', '2026.12.16-R98.11.5')
      && !isNewer('2026.12.16-R98.11.6', '2026.12.16-R98.12'));
  check('R001 reset is newer than the prior dated release only when its release date is later',
    isNewer('2027.01.01-R001', '2026.12.28-R98.11.61')
      && !isNewer('2026.12.27-R001', '2026.12.28-R98.11.61'));
  const installerSourceForTailscale = fs.readFileSync(path.join(ROOT, 'scripts', 'make-installer.mjs'), 'utf8');
  const packagedLauncherSource = fs.readFileSync(path.join(ROOT, 'scripts', 'open-pharmacy.mjs'), 'utf8');
  const packagedWindowsPath = tailscaleCandidates({ platform: 'win32', env: { PATH: 'C:\\Program Files\\Tailscale' } });
  check('packaged desktop startup includes Tailscale detection and preserves the host PATH for discovery',
    installerSourceForTailscale.includes("'tailscale.mjs'") && packagedLauncherSource.includes("process.env.PATH || ''")
      && packagedWindowsPath.includes('C:\\Program Files\\Tailscale\\tailscale.exe'));
  const readOnlyTailscale = createTailscale({ platform: 'linux', env: {}, execFileImpl: (_command, args, _options, callback) => {
    callback(null, args[0] === 'status' ? windowsStatusJson : '', '');
  } });
  check('Tailscale helper exposes only observation and peer diagnostics, never account or configuration mutations',
    Object.keys(readOnlyTailscale).sort().join('|') === 'pingPeer|selfIPs|serveStatus|status'
      && !('login' in readOnlyTailscale) && !('logout' in readOnlyTailscale) && !('connect' in readOnlyTailscale)
      && !('configureServe' in readOnlyTailscale));
  const productCategories = [{ id: 'category-otc', name: 'Analgesics & Antipyretics', medicine_class: 'otc' }];
  const productSuppliers = [{ id: 'supplier-1', name: 'Template Supplier' }];
  const productTemplate = productImportTemplate.buildProductImportWorkbook(XLSX, productCategories, productSuppliers);
  const productTemplateRows = XLSX.utils.sheet_to_json(productTemplate.workbook.Sheets.Products, { header: 1, defval: '', blankrows: true });
  const productHeaderLabels = productTemplateRows[0].map(String);
  const productTemplateFields = bulkProductColumns.BULK_PRODUCT_COLUMNS.map((column) => column.key);
  check('product catalogue workbook uses the full supported product fields without fake sample products or stock quantities',
    productHeaderLabels.includes('Product / brand name (required)')
      && productHeaderLabels.includes('Active ingredient (optional)')
      && productHeaderLabels.includes('Smallest stock unit (required) [DROPDOWN]')
      && productHeaderLabels.includes('Price per whole purchase pack (optional) (UGX)')
      && productHeaderLabels.includes('EFRIS tax rate (optional) [OWNER ONLY]')
      && !productHeaderLabels.some((header) => /on.hand|opening stock|quantity on hand/i.test(header))
      && productTemplateRows.slice(1).every((row) => row.every((value) => String(value).trim() === ''))
      && productTemplate.workbook.SheetNames[0] === 'Products');
  const productValues = {
    name: 'Template Test Medicine',
    brand_name: 'Example brand',
    generic_name: 'Example active',
    active_ingredient: 'Example ingredient',
    strength: '250 mg',
    dosage_form: 'tablet',
    item_type: 'medicine',
    category: 'Analgesics & Antipyretics',
    supplier: 'Template Supplier',
    product_code: 'TEMPLATE-TEST-001',
    status: 'active',
    base_unit: 'tablet',
    sell_unit: 'strip',
    sell_to_base: 10,
    purchase_unit: 'box',
    purchase_to_base: 100,
    sell_price: 1000,
    wholesale_price: 900,
    pack_price: 8000,
    purchase_price: 25,
    min_stock: 5,
    max_stock: 50,
    reorder_qty: 2,
    reorder_unit: 'purchase',
    track_batch: 'Yes',
    track_expiry: 'Yes',
    track_manufacture_date: 'Yes',
    prescription: 'No',
    controlled: 'No',
    restrict_small_unit_sales: 'No',
    restrict_to_small_unit_sales: 'No',
    efris_item_code: 'URA-ITEM-001',
    efris_goods_category_id: 'URA-CAT-01',
    efris_goods_category_name: 'Verified category',
    efris_tax_category_code: 'VAT',
    efris_unit_of_measure: 'U',
    efris_tax_rate: 0.18,
    efris_tax_rate_name: 'Standard',
    efris_deemed_flag: '0',
    efris_excise_flag: '0',
    efris_vat_applicable_flag: '1',
  };
  XLSX.utils.sheet_add_aoa(productTemplate.workbook.Sheets.Products, [
    productTemplateFields.map((field) => productValues[field] ?? ''),
  ], { origin: 'A2' });
  const productWorkbookBytes = workbookDropdowns.serializeWorkbookWithDropdowns(
    XLSX, productTemplate.workbook, productTemplate.lists, productTemplate.rules,
  );
  const productWorkbook = XLSX.read(productWorkbookBytes, { type: 'array' });
  const productWorkbookZip = unzipSync(productWorkbookBytes);
  const productSheetXml = strFromU8(productWorkbookZip['xl/worksheets/sheet1.xml']);
  const productOptionsRows = XLSX.utils.sheet_to_json(productWorkbook.Sheets['Dropdown options'], { header: 1, defval: '' });
  const categoryChoicesIndex = productOptionsRows[0].findIndex((value) => String(value).startsWith('Categories'));
  const supplierChoicesIndex = productOptionsRows[0].findIndex((value) => String(value).startsWith('Suppliers'));
  check('product template writes dropdowns populated from the current category and supplier lists',
    productSheetXml.includes('sqref="H2:H101"')
      && productSheetXml.includes('sqref="I2:I101"')
      && productSheetXml.includes('sqref="G2:G101"')
      && productOptionsRows.slice(1).some((row) => row[categoryChoicesIndex] === 'Analgesics & Antipyretics')
      && productOptionsRows.slice(1).some((row) => row[supplierChoicesIndex] === 'Template Supplier'));
  const productImportFile = new Blob([productWorkbookBytes]);
  Object.defineProperty(productImportFile, 'name', { value: 'product-import.xlsx' });
  const parsedProductRows = await bulkImportRuntime.parseFile(productImportFile);
  const productPermissions = { canViewProfits: true, canConfigureSaleUnits: true, canConfigureEfris: true, canManageSuppliers: true };
  const productImportIssue = productBulkImport.validateProductImportRow(parsedProductRows[0], productCategories, productSuppliers, productPermissions);
  const mappedProduct = productBulkImport.buildProductImportPayload(parsedProductRows[0], 'category-otc', 'supplier-1', productCategories, productPermissions);
  check('product template round-trips through the importer into exact product fields and units',
    parsedProductRows.length === 1
      && parsedProductRows[0].active_ingredient === 'Example ingredient'
      && parsedProductRows[0].sell_to_base === 10
      && parsedProductRows[0].purchase_to_base === 100
      && parsedProductRows[0].track_batch === true
      && parsedProductRows[0].restrict_small_unit_sales === false
      && parsedProductRows[0].efris_tax_rate === 0.18
      && productImportIssue === ''
      && mappedProduct.name === 'Template Test Medicine'
      && mappedProduct.brand_name === 'Example brand'
      && mappedProduct.purchase_price === 25
      && mappedProduct.sell_price === 1000
      && mappedProduct.reorder_unit === 'box'
      && mappedProduct.reorder_to_base === 100
      && mappedProduct.is_otc === true
      && mappedProduct.track_manufacture_date === true
      && mappedProduct.efris_item_code === 'URA-ITEM-001');
  const flexibleProductWorkbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(flexibleProductWorkbook, XLSX.utils.aoa_to_sheet([['Product catalog import']]), 'Instructions');
  XLSX.utils.book_append_sheet(flexibleProductWorkbook, XLSX.utils.aoa_to_sheet([
    ['Product / brand name (required)', 'Generic name', 'Strength / size', 'Dosage form [DROPDOWN]', 'Item type', 'Category', 'Usual supplier', 'Smallest stock unit', 'Unit sold to customer', 'Stock units in one selling unit', 'Purchase pack unit', 'Stock units in one purchase unit', 'Selling price per selling unit (UGX)'],
    ['Zinc sulfate 20 mg', 'Zinc sulfate', '20 mg', 'lozenge', 'medicine', 'Community Care', 'Nayotec Wholesale', 'tablet', 'strip', 10, 'case of 10 boxes', 100, 'UGX 1,250'],
  ]), 'Nayotec Product List');
  const flexibleProductFile = new Blob([XLSX.write(flexibleProductWorkbook, { bookType: 'xlsx', type: 'array' })]);
  Object.defineProperty(flexibleProductFile, 'name', { value: 'nayotec-catalog.xlsx' });
  const flexibleProductRows = await bulkImportRuntime.parseFile(flexibleProductFile);
  const flexibleProductIssue = productBulkImport.validateProductImportRow(flexibleProductRows[0] || {}, productCategories, productSuppliers, productPermissions);
  const flexibleProductPayload = flexibleProductRows[0] && productBulkImport.buildProductImportPayload(flexibleProductRows[0], null, null, productCategories, productPermissions);
  check('product importer finds alternate headers on non-first worksheets and preserves custom units, forms, and currency-formatted prices',
    flexibleProductRows.length === 1
      && flexibleProductRows[0].name === 'Zinc sulfate 20 mg'
      && flexibleProductRows[0].sell_to_base === 10
      && flexibleProductRows[0].purchase_price === undefined
      && flexibleProductIssue === ''
      && flexibleProductPayload?.dosage_form === 'lozenge'
      && flexibleProductPayload?.purchase_unit === 'case of 10 boxes'
      && flexibleProductPayload?.sell_price === 1250);
  const noCostRow = { ...parsedProductRows[0], purchase_price: undefined, track_batch: undefined, track_expiry: undefined, track_manufacture_date: undefined, efris_item_code: undefined, efris_goods_category_id: undefined, efris_goods_category_name: undefined, efris_tax_category_code: undefined, efris_unit_of_measure: undefined, efris_tax_rate: undefined, efris_tax_rate_name: undefined, efris_deemed_flag: undefined, efris_excise_flag: undefined, efris_vat_applicable_flag: undefined };
  check('product import validates supplier names and enforces cost, tracking, and owner-only EFRIS permissions',
    /cannot add suppliers/i.test(productBulkImport.validateProductImportRow({ ...parsedProductRows[0], supplier: 'Missing supplier' }, productCategories, productSuppliers, { ...productPermissions, canManageSuppliers: false }))
      && /cannot enter last cost/i.test(productBulkImport.validateProductImportRow(parsedProductRows[0], productCategories, productSuppliers, { ...productPermissions, canViewProfits: false }))
      && /require an administrator/i.test(productBulkImport.validateProductImportRow({ ...noCostRow, track_batch: true }, productCategories, productSuppliers, { ...productPermissions, canConfigureSaleUnits: false }))
      && /owner/i.test(productBulkImport.validateProductImportRow({ ...noCostRow, efris_item_code: 'URA-ITEM-001' }, productCategories, productSuppliers, { ...productPermissions, canConfigureEfris: false })));
  const purchaseTemplate = purchaseImportTemplate.buildPurchaseImportWorkbook(XLSX, ['Analgesics & Antipyretics']);
  const importWorkbook = purchaseTemplate.workbook;
  const purchaseHeaders = XLSX.utils.sheet_to_json(importWorkbook.Sheets['Purchase items'], { header: 1 })[0];
  const productHeaders = XLSX.utils.sheet_to_json(importWorkbook.Sheets['New Products'], { header: 1 })[0];
  check('purchase workbook builds with clearly named purchase, new-product, example and instruction sheets',
    purchaseHeaders.includes('Cost per unit (UGX)')
      && purchaseHeaders.includes('Received unit type (optional) [DROPDOWN]')
      && purchaseHeaders.includes('Received in [DROPDOWN]')
      && purchaseHeaders.includes('Selling price per selling unit (optional) (UGX)')
      && !purchaseHeaders.some((header) => /minimum stock/i.test(String(header)))
      && purchaseHeaders.includes('Product name and brand (required)')
      && productHeaders.includes('Product name and brand (required)')
      && productHeaders.includes('Smallest stock unit (required) [DROPDOWN]')
      && productHeaders.includes('Unit sold to customer (required) [DROPDOWN]')
      && productHeaders.includes('Purchase pack unit (required) [DROPDOWN]')
      && productHeaders.includes('Stock units in one purchase unit (required)')
      && productHeaders.includes('Minimum stock (optional)')
      && productHeaders.includes('Active ingredient')
      && productHeaders.includes('Category [DROPDOWN]')
      && productHeaders.includes('Item type [DROPDOWN]'));
  const purchaseInstructions = XLSX.utils.sheet_to_json(importWorkbook.Sheets.Instructions, { header: 1 }).map((row) => String(row[0])).join('\n');
  check('purchase workbook explains how to select, edit, and add dropdown options and combines product and brand',
    purchaseInstructions.includes('Product name and brand are one field')
      && purchaseInstructions.includes('Dropdown options sheet')
      && purchaseInstructions.includes('one-row value')
      && purchaseInstructions.includes('Minimum and maximum stock are product settings')
      && purchaseInstructions.includes('Only an administrator'));
  XLSX.utils.sheet_add_aoa(importWorkbook.Sheets['Purchase items'], [[
    'PAR-500', '', 'Paracetamol (Panadol)', '500 mg', 'LOT-1', '2026-01-01', '2028-01-01', 'box', 'purchase', 2, 5000,
  ]], { origin: 'A2' });
  XLSX.utils.sheet_add_aoa(importWorkbook.Sheets['New Products'], [[
    'PAR-500', '', 'Paracetamol (Panadol)', '500 mg', 'Paracetamol', 'Paracetamol', 'tablet', 'medicine', 'Analgesics & Antipyretics',
    '', '', 'active', 'tablet', 'tablet', 1, 'box', 100,
  ]], { origin: 'A2' });
  const purchaseWorkbookBytes = workbookDropdowns.serializeWorkbookWithDropdowns(
    XLSX, importWorkbook, purchaseTemplate.lists, purchaseTemplate.rules,
  );
  const importRoundTrip = XLSX.read(purchaseWorkbookBytes, { type: 'array' });
  const purchaseZip = unzipSync(purchaseWorkbookBytes);
  const purchaseSheetXml = strFromU8(purchaseZip['xl/worksheets/sheet1.xml']);
  const newProductSheetXml = strFromU8(purchaseZip['xl/worksheets/sheet2.xml']);
  const purchaseNamesXml = strFromU8(purchaseZip['xl/workbook.xml']);
  const optionsSheetRows = XLSX.utils.sheet_to_json(importRoundTrip.Sheets['Dropdown options'], { header: 1, defval: '' });
  const productUnitsColumnIndex = optionsSheetRows[0].findIndex((value) => String(value).startsWith('Product units (fixed)'));
  const productUnitValues = optionsSheetRows.slice(1).map((row) => row[productUnitsColumnIndex]);
  check('purchase workbook writes working dropdown validations and editable shared category choices',
    purchaseSheetXml.includes('sqref="H2:H501"')
      && purchaseSheetXml.includes('sqref="I2:I501"')
      && newProductSheetXml.includes('sqref="I2:I501"')
      && newProductSheetXml.includes('sqref="M2:M501"')
      && newProductSheetXml.includes('sqref="N2:N501"')
      && newProductSheetXml.includes('sqref="P2:P501"')
      && newProductSheetXml.includes('errorStyle="warning"')
      && purchaseNamesXml.includes('PM_Categories')
      && purchaseNamesXml.includes('PM_ProductUnits')
      && optionsSheetRows.some((row) => row.includes('Categories (editable) — editable; add choices below'))
      && optionsSheetRows.some((row) => row.includes('Product units (fixed) — fixed values'))
      && productUnitValues.includes('tablet')
      && productUnitValues.includes('box')
      && optionsSheetRows.some((row) => row.includes('Analgesics & Antipyretics')));
  const purchaseWorkbookFile = new Blob([purchaseWorkbookBytes]);
  Object.defineProperty(purchaseWorkbookFile, 'name', { value: 'purchase.xlsx' });
  const parsedPurchaseWorkbook = await bulkImportRuntime.parsePurchaseItemFile(purchaseWorkbookFile);
  check('purchase workbook parser links a new product to its batch row and ignores blank/example rows',
    parsedPurchaseWorkbook.length === 1
      && parsedPurchaseWorkbook[0].new_product?.name === 'Paracetamol (Panadol)'
      && parsedPurchaseWorkbook[0].new_product?.purchase_unit === 'box'
      && parsedPurchaseWorkbook[0].new_product?.purchase_to_base === 100
      && !parsedPurchaseWorkbook[0].new_product?.brand_name
      && parsedPurchaseWorkbook[0].new_product?.active_ingredient === 'Paracetamol'
      && parsedPurchaseWorkbook[0].new_product_key === 'code:par-500'
      && parsedPurchaseWorkbook[0].new_product_sheet_row === 2);
  const flexiblePurchaseWorkbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(flexiblePurchaseWorkbook, XLSX.utils.aoa_to_sheet([
    ['Wholesale delivery register'],
    [],
    ['Item and pack size', 'Batch no', 'Expiry date', 'Qty received', 'Unit price (UGX)'],
    ['Sample medicine 250 mg', 'FP-1001', '2028-07-14', 5, 1250],
  ]), 'Invoice Export');
  const flexiblePurchaseBytes = XLSX.write(flexiblePurchaseWorkbook, { bookType: 'xlsx', type: 'array' });
  for (const extension of ['xlsx', 'xlsm', 'xlsb']) {
    const flexiblePurchaseFile = new Blob([flexiblePurchaseBytes]);
    Object.defineProperty(flexiblePurchaseFile, 'name', { value: `supplier-export.${extension}` });
    const parsedFlexiblePurchase = await bulkImportRuntime.parsePurchaseItemFile(flexiblePurchaseFile);
    check(`bulk purchase importer scans nonstandard worksheet and header rows from .${extension}`,
      parsedFlexiblePurchase.length === 1 && parsedFlexiblePurchase[0].name === 'Sample medicine 250 mg'
        && parsedFlexiblePurchase[0].batch_no === 'FP-1001' && parsedFlexiblePurchase[0].quantity === 5
        && parsedFlexiblePurchase[0].unit_cost === 1250 && parsedFlexiblePurchase[0].source_row_number === 4,
      parsedFlexiblePurchase);
  }
  check('product unit conversions force same-unit counts to one and show clear larger-pack examples',
    (() => {
      let factor = productUnitConversions.stockUnitsPerChosenUnit('vial', 'vial', 10);
      const sameUnitIsOne = factor === 1;
      factor = productUnitConversions.stockUnitsPerChosenUnit('vial', 'strip', 10);
      const selectedPackKeepsItsCount = factor === 10;
      factor = productUnitConversions.stockUnitsPerChosenUnit('vial', 'vial', factor);
      return sameUnitIsOne && selectedPackKeepsItsCount && factor === 1
      && productUnitConversions.stockUnitsPerChosenUnit('Ampoule', 'ampoule', 12) === 1
      && productUnitConversions.unitConversionExample('ampoule', 'ampoule', 12) === '1 ampoule = 1 ampoule'
      && productUnitConversions.stockUnitsPerChosenUnit('tablet', 'strip', 10) === 10
      && productUnitConversions.unitConversionExample('tablet', 'strip', 10) === '1 strip = 10 tablets'
      && productUnitConversions.stockUnitsPerChosenUnit('tablet', 'box', 100) === 100
      && productUnitConversions.unitConversionExample('ampoule', 'box', 20) === '1 box = 20 ampoules'
      && productUnitConversions.stockUnitsPerChosenUnit('tablet', 'box', 0) === null;
    })());
  check('CSV backup tables round-trip values, relationships, nulls, quotes, commas and multiline text',
    (() => {
      const source = [
        { id: 'csv-1', name: 'Name, with "quotes"\nand newline', quantity: 4, enabled: true, extra: { tags: ['a', 'b'] }, empty: '', missing: null, mixed: 12 },
        { id: 'csv-2', name: 'Plain', quantity: 2.5, enabled: false, extra: ['nested', 3], empty: '', missing: null, mixed: 'twelve' },
      ];
      const serialized = backupCsv.serializeBackupCsvTable('sample_table', source);
      const restored = backupCsv.parseBackupCsvTable(serialized.csv, serialized.metadata);
      return JSON.stringify(restored) === JSON.stringify(source)
        && serialized.metadata.rows === source.length
        && serialized.metadata.columns[0] === 'id';
    })());
  let backupFormatRoundTrips = false;
  try {
    const expectedRecords = [
      { table: 'products', key: 'products:p1', data: { id: 'p1', name: 'Test, Medicine', cost: 125.25, tags: ['A', 'B'], notes: 'line one\nline two', active: true } },
      { table: 'batches', key: 'batches:b1', data: { id: 'b1', product_id: 'p1', quantity: 4, expiry_date: '2028-01-01' } },
    ];
    backupFixture = { product: 'Pharmacy Manager Offline Backup', version: 1, exported_at: '2027-01-01T00:00:00.000Z', record_count: 3, records: [...expectedRecords, { table: 'local_users', key: 'local_users:u1', data: { id: 'u1', password_hash: 'excluded' } }] };
    let savedBlob;
    let savedName;
    const originalWindow = globalThis.window;
    globalThis.window = {
      isSecureContext: true,
      showSaveFilePicker: async ({ suggestedName }) => {
        savedName = suggestedName;
        return { createWritable: async () => ({ write: async (blob) => { savedBlob = blob; }, close: async () => {} }) };
      },
    };
    const outputs = [];
    try {
      for (const operation of [
        () => backupFormats.downloadCsvBackup(),
        () => backupFormats.downloadJsonBackup(),
      ]) {
        const result = await operation();
        outputs.push({ result, blob: savedBlob, name: savedName });
      }
      for (const output of outputs) {
        const { result, blob, name } = output;
        const file = { name: result.file, arrayBuffer: async () => blob.arrayBuffer(), text: async () => blob.text() };
        const restored = await backupFormats.readBackupFile(file);
        const rows = restored.backup.records.map(({ table, data }) => ({ table, data }));
        const expected = expectedRecords.map(({ table, data }) => ({ table, data }));
        if (result.records !== 2 || restored.records !== 2 || JSON.stringify(rows) !== JSON.stringify(expected)) throw new Error(`Backup round-trip failed for ${result.file}`);
        if (result.file !== name) throw new Error(`Save picker name mismatch for ${result.file}`);
      }
      const partialZip = zipSync({ 'backup-manifest.json': strToU8(JSON.stringify({
        product: 'Pharmacy Manager CSV Backup', version: 1, records: 1,
        tables: [{ table: 'products', file: 'products.csv', rows: 1, columns: ['id'], types: { id: 'string' }, nulls: [] }],
      })) });
      const partialFile = { name: 'partial.zip', arrayBuffer: async () => partialZip.buffer.slice(partialZip.byteOffset, partialZip.byteOffset + partialZip.byteLength) };
      let partialRejected = false;
      try { await backupFormats.readBackupFile(partialFile); } catch (error) { partialRejected = /missing products\.csv/.test(String(error)); }
      if (!partialRejected) throw new Error('Incomplete CSV ZIP was not rejected');
      let excelRejected = false;
      try { await backupFormats.readBackupFile({ name: 'old-backup.xlsx' }); } catch (error) { excelRejected = /CSV backup ending in \.zip or a JSON backup ending in \.json/.test(String(error)); }
      if (!excelRejected) throw new Error('Excel backup was not rejected');
      backupFormatRoundTrips = outputs.map(({ result }) => result.save).every((save) => save === 'saved')
        && outputs.map(({ result }) => result.file.split('.').pop()).join(',') === 'zip,json';
    } finally {
      if (originalWindow === undefined) delete globalThis.window;
      else globalThis.window = originalWindow;
    }
  } catch (error) {
    console.error(`  Backup round-trip detail: ${error instanceof Error ? error.message : String(error)}`);
  }
  check('CSV ZIP and JSON backups round-trip live records; Excel backups and partial CSV bundles are rejected', backupFormatRoundTrips);
  check('bulk selling-price calculation uses cost per stock unit, selling conversion and a positive multiplier',
    productPricing.calculateSellingPriceFromCost(120, 10, 1.5) === 1800
      && productPricing.calculateSellingPriceFromCost(120.4, 1, 1.25) === 151
      && productPricing.calculateSellingPriceFromCost(0, 10, 1.5) === null
      && productPricing.calculateSellingPriceFromCost(120, 0, 1.5) === null
      && productPricing.calculateSellingPriceFromCost(120, 10, 0) === null);
  check('multiplier assignments persist in groups, show the unassigned remainder, and cannot be applied twice',
    JSON.stringify(productPricing.groupPriceMultiplierAssignments([
      { sell_price_multiplier: null }, { sell_price_multiplier: 1.5 },
      { sell_price_multiplier: 2 }, { sell_price_multiplier: 1.5 }, {},
    ])) === JSON.stringify([{ multiplier: 1.5, count: 2 }, { multiplier: 2, count: 1 }])
      && productPricing.assignedPriceMultiplier({ sell_price_multiplier: undefined }) === null
      && productsSource.includes('sell_price_multiplier: item.sell_price_multiplier')
      && productsSource.includes('Unassigned / manual')
      && productsSource.includes('Pricing group')
      && fs.readFileSync(path.join(ROOT, 'backend', 'central-server.mjs'), 'utf8').includes('cannot be assigned again'));
  const pdfRows = purchasePdf.parsePurchasePdfRows([
    { items: [{ x: 10, text: 'Product Name' }, { x: 180, text: 'Batch No.' }, { x: 280, text: 'Qty' }, { x: 370, text: 'Unit Cost' }] },
    { items: [{ x: 10, text: 'Amoxicillin 500mg' }, { x: 180, text: 'B-204' }, { x: 280, text: '12' }, { x: 370, text: '1,250' }] },
    { items: [{ x: 10, text: 'Paracetamol 500mg' }, { x: 280, text: '8' }] },
  ]);
  check('PDF purchase extraction maps columns and preserves rows with missing values for manual completion', pdfRows.length === 2 && pdfRows[0].name === 'Amoxicillin 500mg' && pdfRows[0].quantity === 12 && pdfRows[0].unit_cost === 1250 && pdfRows[1].name === 'Paracetamol 500mg' && pdfRows[1].unit_cost === undefined);
  const receiptPdfRows = purchasePdf.parsePurchasePdfRows([
    { items: [{ x: 51, text: 'No.' }, { x: 87, text: 'Item and pack size' }, { x: 264, text: 'Batch no.' }, { x: 325, text: 'Expiry' }, { x: 375, text: 'Qty' }, { x: 410, text: 'Unit price (UGX)' }, { x: 478, text: 'Amount (UGX)' }] },
    { items: [{ x: 410, text: '(UGX)' }] },
    { items: [{ x: 51, text: '1' }, { x: 87, text: 'Paracetamol 500 mg tablets, 1,000' }, { x: 264, text: 'PCM-A101' }, { x: 325, text: '06/2028' }, { x: 375, text: '5' }, { x: 410, text: '22,000' }, { x: 478, text: '110,000' }] },
    { items: [{ x: 51, text: '2' }, { x: 87, text: 'Amoxicillin 500 mg capsules, 100' }, { x: 264, text: 'AMX-B204' }, { x: 325, text: '03/2028' }, { x: 375, text: '10' }, { x: 410, text: '12,000' }, { x: 478, text: '120,000' }] },
    { items: [{ x: 51, text: '3' }, { x: 87, text: 'Artemether/lumefantrine 20/120 mg,' }, { x: 264, text: 'ALU-C317' }, { x: 325, text: '01/2028' }, { x: 375, text: '4' }, { x: 410, text: '45,000' }, { x: 478, text: '180,000' }] },
    { items: [{ x: 87, text: '30 treatment packs' }] },
    { items: [{ x: 51, text: '4' }, { x: 87, text: 'Oral rehydration salts, 100 sachets' }, { x: 264, text: 'ORS-D082' }, { x: 325, text: '09/2028' }, { x: 375, text: '3' }, { x: 410, text: '25,000' }, { x: 478, text: '75,000' }] },
    { items: [{ x: 51, text: '5' }, { x: 87, text: 'Zinc sulphate 20 mg tablets, 100' }, { x: 264, text: 'ZNC-E115' }, { x: 325, text: '11/2027' }, { x: 375, text: '5' }, { x: 410, text: '7,000' }, { x: 478, text: '35,000' }] },
    { items: [{ x: 51, text: '6' }, { x: 87, text: 'Ibuprofen 400 mg tablets, 100' }, { x: 264, text: 'IBU-F093' }, { x: 325, text: '05/2028' }, { x: 375, text: '6' }, { x: 410, text: '6,000' }, { x: 478, text: '36,000' }] },
    { items: [{ x: 51, text: 'Payment summary' }] },
  ]);
  check('wholesale receipt PDF parsing keeps unit prices separate from line totals and joins wrapped product descriptions',
    receiptPdfRows.length === 6 && receiptPdfRows[0].quantity === 5 && receiptPdfRows[0].unit_cost === 22000
      && receiptPdfRows[0].expiry_date === '2028-06-30' && receiptPdfRows[0].batch_no === 'PCM-A101'
      && receiptPdfRows[2].name === 'Artemether/lumefantrine 20/120 mg, 30 treatment packs'
      && receiptPdfRows[5].unit_cost === 6000);
  const receiptProductRows = bulkImportRuntime.productRowsFromReceipt(receiptPdfRows);
  const pdfTextItem = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y] });
  globalThis.__SELFTEST_PDF_ITEMS = [
    pdfTextItem('Wholesale Pharmacy Sales Receipt', 50, 130),
    ...['No.', 'Item and pack size', 'Batch no.', 'Expiry', 'Qty', 'Unit price (UGX)', 'Amount (UGX)'].map((str, index) => pdfTextItem(str, [51, 87, 264, 325, 375, 410, 478][index], 110)),
    ...['1', 'Paracetamol 500 mg tablets, 1,000', 'PCM-A101', '06/2028', '5', '22,000', '110,000'].map((str, index) => pdfTextItem(str, [51, 87, 264, 325, 375, 410, 478][index], 90)),
  ];
  const fakeReceiptPdf = new Blob(['pdf test']);
  Object.defineProperty(fakeReceiptPdf, 'name', { value: 'wholesale-receipt.pdf' });
  const importedReceiptRows = await bulkImportRuntime.parseFile(fakeReceiptPdf);
  check('product import reads item names from a wholesale sales receipt PDF without importing transaction quantities or costs',
    receiptProductRows.length === 6
      && receiptProductRows[0].name === 'Paracetamol 500 mg tablets, 1,000'
      && !('quantity' in receiptProductRows[0])
      && importedReceiptRows.length === 1
      && importedReceiptRows[0].name === 'Paracetamol 500 mg tablets, 1,000'
      && importedReceiptRows[0].sell_price === undefined
      && importedReceiptRows[0].purchase_price === undefined);
  const ocrWord = (text, x, y = 10) => ({ text, confidence: 95, bbox: { x0: x, x1: x + text.length * 6, y0: y, y1: y + 10 } });
  const invoiceOcrRows = purchasePdf.parsePurchaseOcrTable([
    { words: [ocrWord('Item', 100), ocrWord('Description', 130), ocrWord('Qty', 500), ocrWord('Batch', 600), ocrWord('Exp.', 700), ocrWord('Rate', 800), ocrWord('Amount', 900)] },
    { words: [ocrWord('1', 80, 30), ocrWord('Phenytoin', 110, 30), ocrWord('Injection', 180, 30), ocrWord('20', 500, 30), ocrWord('Amp', 520, 30), ocrWord('RS25384', 600, 30), ocrWord('Feb/29', 700, 30), ocrWord('4,200.00', 800, 30), ocrWord('84,000.00', 900, 30)] },
    { words: [ocrWord('2', 80, 50), ocrWord('Vitamin', 110, 50), ocrWord('C', 180, 50), ocrWord('40Tab/CNLT26001E', 500, 50), ocrWord('CP0926 =', 600, 50), ocrWord('Jul/28', 700, 50), ocrWord('1,800.00', 800, 50), ocrWord('72,000.00', 900, 50)] },
  ]);
  check('invoice OCR maps item, batch, expiry month/year, quantity unit and rate while ignoring printed amount totals',
    invoiceOcrRows.length === 2 &&
    invoiceOcrRows[0].name === 'Phenytoin Injection' &&
    invoiceOcrRows[0].batch_no === 'RS25384' &&
    invoiceOcrRows[0].expiry_date === '2029-02-28' &&
    invoiceOcrRows[0].quantity === 20 &&
    invoiceOcrRows[0].unit === 'Amp' &&
    invoiceOcrRows[0].unit_cost === 4200 &&
    invoiceOcrRows[1].batch_no === 'CP0926' &&
    invoiceOcrRows[1].unit === 'Tab');
  const ambiguousPurchaseProduct = { purchase_unit: 'Amp', purchase_to_base: 5, sell_unit: 'Ampoule', sell_to_base: 1, base_unit: 'Ampoule' };
  const ampChoices = purchaseImportUnits.purchaseImportUnitChoices(ambiguousPurchaseProduct, 'Amp');
  const configuredAmpChoices = purchaseImportUnits.configuredPurchaseImportUnitChoices(ambiguousPurchaseProduct);
  check('matched import defaults to the configured purchase unit and offers all configured unit choices', ampChoices.length === 3
    && configuredAmpChoices.map((choice) => choice.kind).join('|') === 'purchase|sell|base'
    && purchaseImportUnits.defaultPurchaseImportUnit(ambiguousPurchaseProduct, 'Amp')?.kind === 'purchase'
    && purchaseImportUnits.defaultPurchaseImportUnit(ambiguousPurchaseProduct, '')?.name === 'Amp'
    && purchaseImportUnits.defaultPurchaseImportUnit(ambiguousPurchaseProduct, 'Carton')?.name === 'Amp'
    && purchaseImportUnits.resolvePurchaseImportUnit(ambiguousPurchaseProduct, 'Amp', 'purchase')?.factor === 5
    && purchaseImportUnits.resolvePurchaseImportUnit(ambiguousPurchaseProduct, 'Amp', 'sell')?.factor === 1
    && purchaseImportUnits.resolvePurchaseImportUnit(ambiguousPurchaseProduct, 'Amp', 'base')?.factor === 1);
  const trulyAmbiguousUnitProduct = { purchase_unit: 'box', purchase_to_base: 10, sell_unit: 'Ampoule', sell_to_base: 5, base_unit: 'Ampoule' };
  check('genuinely ambiguous unit aliases require a configured dropdown choice instead of free-text entry',
    purchaseImportUnits.purchaseImportUnitChoices(trulyAmbiguousUnitProduct, 'Amp').length === 2
      && purchaseImportUnits.defaultPurchaseImportUnit(trulyAmbiguousUnitProduct, 'Amp') === null
      && purchaseImportUnits.configuredPurchaseImportUnitChoices(trulyAmbiguousUnitProduct).map((choice) => choice.kind).join('|') === 'purchase|sell|base'
      && purchaseImportUnits.defaultPurchaseImportUnit(trulyAmbiguousUnitProduct, '')?.kind === 'purchase');
  const firstImportAppend = purchaseImportLines.appendPurchaseImportLines([{ id: 1, name: 'Manual row' }], [{ id: 1, name: 'Imported row' }], 1);
  const secondImportAppend = purchaseImportLines.appendPurchaseImportLines(firstImportAppend.lines, [{ id: 1, name: 'Second import' }], firstImportAppend.nextId);
  check('importing after a manual purchase line assigns unique stable IDs across repeated imports',
    secondImportAppend.lines.map((line) => line.id).join('|') === '1|2|3'
      && secondImportAppend.lines.map((line) => line.name).join('|') === 'Manual row|Imported row|Second import'
      && secondImportAppend.nextId === 4);
  const mixedImportDrafts = [
    { product_code: 'EXIST-1', name: 'Existing tablet', batch_no: 'E-1', expiry_date: '2028-04-30', unit: 'Box', quantity: 3, unit_cost: 1200, sell_price: 1500, min_stock: 4 },
    { name: 'New injection', batch_no: 'N-2', expiry_date: '2029-02-28', unit: 'Amp', quantity: 20, unit_cost: 4200, sell_price: 7000, min_stock: 5 },
  ];
  const mixedDraftSnapshot = JSON.stringify(mixedImportDrafts);
  const existingImportProduct = { id: 'existing', name: 'Existing tablet', generic_name: null, brand_name: null, product_code: 'EXIST-1', barcode: null, purchase_unit: 'Box', purchase_to_base: 10, sell_unit: 'Strip', sell_to_base: 10, base_unit: 'Tablet' };
  const newImportProduct = { id: 'new', name: 'New injection', generic_name: null, brand_name: null, product_code: 'NEW-2', barcode: null, purchase_unit: 'Ampoules', purchase_to_base: 5, sell_unit: 'Ampoule', sell_to_base: 1, base_unit: 'Ampoule' };
  const initiallyMatchedRows = purchaseImportMatching.matchPurchaseImportRows(mixedImportDrafts, [existingImportProduct]);
  const afterCreateMatchedRows = purchaseImportMatching.matchPurchaseImportRows(mixedImportDrafts, [existingImportProduct, newImportProduct]);
  const defaultNewProductUnit = purchaseImportUnits.defaultPurchaseImportUnit(newImportProduct, mixedImportDrafts[1].unit);
  const mergedBrandMatch = purchaseImportMatching.matchPurchaseImportRows(
    [{ name: 'Coartem (Novartis)', strength: '20/120mg' }],
    [{ ...existingImportProduct, id: 'branded', name: 'Coartem', brand_name: 'Novartis', strength: '20/120mg' }],
  );
  check('purchase matching resolves the combined product-and-brand display name to the catalog record',
    mergedBrandMatch[0]?.status === 'matched' && mergedBrandMatch[0]?.product.id === 'branded');
  check('mixed purchase import preserves row fields, auto-fills a matched unit, and rematches a newly created product',
    initiallyMatchedRows.map((row) => row.status).join('|') === 'matched|unmatched'
      && afterCreateMatchedRows.map((row) => row.status).join('|') === 'matched|matched'
      && afterCreateMatchedRows.map((row) => row.rowIndex).join('|') === '0|1'
      && afterCreateMatchedRows[1].product.id === 'new'
      && purchaseImportUnits.defaultPurchaseImportUnit(existingImportProduct, '')?.name === 'Box'
      && defaultNewProductUnit?.kind === 'purchase'
      && defaultNewProductUnit?.name === 'Ampoules'
      && defaultNewProductUnit?.factor === 5
      && JSON.stringify(mixedImportDrafts) === mixedDraftSnapshot
      && mixedImportDrafts[1].batch_no === 'N-2'
      && mixedImportDrafts[1].expiry_date === '2029-02-28'
      && mixedImportDrafts[1].quantity === 20
      && mixedImportDrafts[1].unit === 'Amp'
      && mixedImportDrafts[1].unit_cost === 4200
      && mixedImportDrafts[1].sell_price === 7000
      && mixedImportDrafts[1].min_stock === 5);
  const duplicateCodeProduct = { ...existingImportProduct, id: 'duplicate-code-a', product_code: 'DUPLICATE-CODE', barcode: 'DUPLICATE-CODE' };
  const sameProductCodeMatch = purchaseImportMatching.matchPurchaseImportRows([{ name: 'Duplicate fields', product_code: 'DUPLICATE-CODE' }], [duplicateCodeProduct]);
  const ambiguousCodeMatch = purchaseImportMatching.matchPurchaseImportRows([{ name: 'Duplicate fields', product_code: 'DUPLICATE-CODE' }], [
    duplicateCodeProduct,
    { ...existingImportProduct, id: 'duplicate-code-b', product_code: null, barcode: 'DUPLICATE-CODE' },
  ]);
  check('indexed purchase matching preserves per-product de-duplication and ambiguous-code detection',
    sameProductCodeMatch[0]?.status === 'matched' && sameProductCodeMatch[0]?.product.id === 'duplicate-code-a'
      && ambiguousCodeMatch[0]?.status === 'ambiguous');
  const stressCount = 5000;
  const stressProducts = Array.from({ length: stressCount }, (_, index) => ({
    id: `stress-${index}`,
    name: `Stress product ${index}`,
    generic_name: `Stress generic ${index}`,
    brand_name: `Stress brand ${index}`,
    product_code: `STRESS-${index}`,
    barcode: `BAR-${index}`,
  }));
  const stressRows = Array.from({ length: stressCount }, (_, index) => ({ name: `Invoice line ${index}`, product_code: `STRESS-${index}` }));
  const stressStartedAt = performance.now();
  const stressMatches = purchaseImportMatching.matchPurchaseImportRows(stressRows, stressProducts);
  const stressElapsedMs = performance.now() - stressStartedAt;
  check('large purchase import matches 5,000 rows against 5,000 products without a quadratic scan',
    stressMatches.length === stressCount
      && stressMatches.every((match, index) => match.status === 'matched' && match.product.id === `stress-${index}`)
      && stressElapsedMs < 2000,
    { elapsedMs: stressElapsedMs, matches: stressMatches.length });
  console.log(`  PERF  Purchase matching: ${stressCount.toLocaleString()} rows × ${stressCount.toLocaleString()} products in ${stressElapsedMs.toFixed(1)} ms.`);
  const reportSupplierCount = 5000;
  const reportPurchaseCount = 50000;
  const reportSuppliers = Array.from({ length: reportSupplierCount }, (_, index) => `report-supplier-${index}`);
  const reportPurchases = Array.from({ length: reportPurchaseCount }, (_, index) => ({
    supplier_id: reportSuppliers[index % reportSupplierCount],
    total: 100,
    paid: 25,
    balance: 75,
    status: 'received',
  }));
  const reportPayments = Array.from({ length: reportPurchaseCount }, (_, index) => ({
    allocations: [{ sale_id: `report-sale-${index}`, amount: index % 10 }],
  }));
  const reportStartedAt = performance.now();
  const purchasesBySupplier = reportIndexes.indexPurchasesBySupplier(reportPurchases);
  const saleAllocations = reportIndexes.indexPaymentAllocationsBySale(reportPayments);
  const reportElapsedMs = performance.now() - reportStartedAt;
  check('large report indexes supplier purchases and payment allocations with complete totals',
    reportSuppliers.every((supplierId) => purchasesBySupplier.get(supplierId)?.length === reportPurchaseCount / reportSupplierCount)
      && purchasesBySupplier.size === reportSupplierCount
      && saleAllocations.size === reportPurchaseCount
      && saleAllocations.get('report-sale-49999') === 9
      && reportElapsedMs < 2000,
    { elapsedMs: reportElapsedMs, supplierGroups: purchasesBySupplier.size, allocations: saleAllocations.size });
  console.log(`  PERF  Report ledger indexes: ${reportSupplierCount.toLocaleString()} suppliers, ${reportPurchaseCount.toLocaleString()} purchases, ${reportPurchaseCount.toLocaleString()} allocations in ${reportElapsedMs.toFixed(1)} ms.`);
  const supplierFixture = [
    { id: 'supplier-a', name: 'Kampala Pharma Ltd', email: 'orders@kampalapharma.ug', phone: '+256 700 123456' },
    { id: 'supplier-b', name: 'City Medical Supplies', email: 'sales@citymedical.ug', phone: '+256 701 654321' },
  ];
  const detectedBySupplierHeader = purchaseSupplierDetection.detectPurchaseSupplier('Supplier: Kampala Pharma Ltd\nEmail: orders@kampalapharma.ug\nPhone: +256 700 123456', [], supplierFixture);
  const detectedBySupplierRow = purchaseSupplierDetection.detectPurchaseSupplier('', [{ supplier: 'City Medical Supplies' }], supplierFixture);
  const fuzzySupplierSuggestion = purchaseSupplierDetection.detectPurchaseSupplier('Supplier: Kampala Pharma', [], supplierFixture);
  const conflictingSupplierSignals = purchaseSupplierDetection.detectPurchaseSupplier('Supplier: Kampala Pharma Ltd\nEmail: sales@citymedical.ug', [], supplierFixture);
  const ambiguousSupplierRows = purchaseSupplierDetection.detectPurchaseSupplier('', [{ supplier: 'Kampala Pharma Ltd' }, { supplier: 'City Medical Supplies' }], supplierFixture);
  check('purchase import supplier detection matches invoice header and row names with confidence', detectedBySupplierHeader.status === 'matched'
    && detectedBySupplierHeader.supplier?.id === 'supplier-a' && detectedBySupplierHeader.score === 100
    && detectedBySupplierRow.status === 'matched' && detectedBySupplierRow.supplier?.id === 'supplier-b');
  check('fuzzy and conflicting purchase supplier matches require confirmation or manual choice', fuzzySupplierSuggestion.status === 'needs-confirmation'
    && fuzzySupplierSuggestion.supplier?.id === 'supplier-a' && conflictingSupplierSignals.status === 'ambiguous'
    && ambiguousSupplierRows.status === 'ambiguous');
  const userProfits = userProfit.profitByUser([
    { served_by: 'cashier-a', served_by_profile: { full_name: 'Cashier A' }, total: 115, tax: 15, sale_items: [{ cost_price: 40, quantity_base: 2 }] },
    { served_by: 'cashier-a', total: 50, tax: 0, sale_items: [{ cost_price: 20, quantity_base: 1 }] },
    { served_by: 'cashier-b', served_by_profile: { full_name: 'Cashier B' }, total: 100, tax: 0, sale_items: [{ cost_price: 90, quantity_base: 1 }] },
  ]);
  check('per-user gross profit excludes VAT and aggregates each staff member sales cost', userProfits[0].uid === 'cashier-a' && userProfits[0].revenue === 150 && userProfits[0].cost === 100 && userProfits[0].profit === 50 && userProfits[0].receipts === 2 && userProfits[1].profit === 10);
  const legacyLogo = 'data:image/png;base64,ZmFrZQ==';
  check('removed shared logo cannot be restored from legacy device storage', logoSync.legacyLogoForMigration(null, legacyLogo) === null && logoSync.logoSettingValue(null) === '');
  check('legacy logo migrates only when the shared setting is missing', logoSync.legacyLogoForMigration(undefined, legacyLogo) === legacyLogo && logoSync.legacyLogoForMigration('data:image/png;base64,c2hhcmVk', legacyLogo) === null && logoSync.logoSettingValue(undefined) === undefined);
  const statementAccounts = [
    { id: 'cash', code: '1000', name: 'Cash on Hand', type: 'asset', opening_balance: 1000 },
    { id: 'stock', code: '1100', name: 'Inventory', type: 'asset', opening_balance: 500 },
    { id: 'receivable', code: '1200', name: 'Accounts Receivable', type: 'asset', opening_balance: 100 },
    { id: 'equipment', code: '1500', name: 'Equipment', type: 'asset', opening_balance: 1000 },
    { id: 'accum-dep', code: '1590', name: 'Accumulated Depreciation', type: 'asset', opening_balance: 0 },
    { id: 'payable', code: '2000', name: 'Accounts Payable', type: 'liability', opening_balance: 200 },
    { id: 'loan', code: '2300', name: 'Loan payable - Test loan', type: 'liability', opening_balance: 0, due_date: '2028-01-01' },
    { id: 'equity', code: '3000', name: 'Owner Equity', type: 'equity', opening_balance: 2400 },
    { id: 'partner-equity', code: '3100', name: 'Partner capital - Test partner', type: 'equity', opening_balance: 0 },
    { id: 'sales', code: '4000', name: 'Sales Revenue', type: 'income', opening_balance: 0 },
    { id: 'cogs', code: '5000', name: 'Cost of Goods Sold', type: 'expense', opening_balance: 0 },
    { id: 'expenses', code: '6000', name: 'Operating Expenses', type: 'expense', opening_balance: 0 },
    { id: 'depreciation', code: '6100', name: 'Depreciation Expense', type: 'expense', opening_balance: 0 },
    { id: 'finance-cost', code: '6200', name: 'Finance Costs', type: 'expense', opening_balance: 0 },
  ];
  const statementEntries = [
    { id: 'sale-cash', source: 'sale', source_id: 'sale-1', account_id: 'cash', debit: 200, credit: 0, entry_date: '2026-01-05' },
    { id: 'sale-income', source: 'sale', source_id: 'sale-1', account_id: 'sales', debit: 0, credit: 200, entry_date: '2026-01-05' },
    { id: 'sale-cogs', source: 'sale', source_id: 'sale-1', account_id: 'cogs', debit: 100, credit: 0, entry_date: '2026-01-05' },
    { id: 'sale-stock', source: 'sale', source_id: 'sale-1', account_id: 'stock', debit: 0, credit: 100, entry_date: '2026-01-05' },
    { id: 'purchase-cash', source: 'purchase', source_id: 'purchase-1', account_id: 'stock', debit: 50, credit: 0, entry_date: '2026-01-06' },
    { id: 'purchase-cash-leg', source: 'purchase', source_id: 'purchase-1', account_id: 'cash', debit: 0, credit: 50, entry_date: '2026-01-06' },
    { id: 'credit-sale-ar', source: 'sale', source_id: 'sale-2', account_id: 'receivable', debit: 80, credit: 0, entry_date: '2026-01-07' },
    { id: 'credit-sale-income', source: 'sale', source_id: 'sale-2', account_id: 'sales', debit: 0, credit: 80, entry_date: '2026-01-07' },
    { id: 'credit-purchase-stock', source: 'purchase', source_id: 'purchase-2', account_id: 'stock', debit: 40, credit: 0, entry_date: '2026-01-08' },
    { id: 'credit-purchase-payable', source: 'purchase', source_id: 'purchase-2', account_id: 'payable', debit: 0, credit: 40, entry_date: '2026-01-08' },
    { id: 'supplier-payment-payable', source: 'supplier_payment', source_id: 'payment-1', account_id: 'payable', debit: 30, credit: 0, entry_date: '2026-01-09' },
    { id: 'supplier-payment-cash', source: 'supplier_payment', source_id: 'payment-1', account_id: 'cash', debit: 0, credit: 30, entry_date: '2026-01-09' },
    { id: 'expense-account', source: 'expense', source_id: 'expense-1', account_id: 'expenses', debit: 20, credit: 0, entry_date: '2026-01-10' },
    { id: 'expense-cash', source: 'expense', source_id: 'expense-1', account_id: 'cash', debit: 0, credit: 20, entry_date: '2026-01-10' },
    { id: 'depreciation-expense', source: 'journal', source_id: 'depreciation-1', account_id: 'depreciation', debit: 10, credit: 0, entry_date: '2026-01-11' },
    { id: 'depreciation-credit', source: 'journal', source_id: 'depreciation-1', account_id: 'accum-dep', debit: 0, credit: 10, entry_date: '2026-01-11' },
    { id: 'contribution-cash', source: 'journal', source_id: 'contribution-1', account_id: 'cash', debit: 100, credit: 0, entry_date: '2026-01-12' },
    { id: 'contribution-equity', source: 'journal', source_id: 'contribution-1', account_id: 'equity', debit: 0, credit: 100, description: 'Owner contribution', entry_date: '2026-01-12' },
    { id: 'drawing-equity', source: 'journal', source_id: 'drawing-1', account_id: 'equity', debit: 20, credit: 0, description: 'Owner drawing', entry_date: '2026-01-13' },
    { id: 'drawing-cash', source: 'journal', source_id: 'drawing-1', account_id: 'cash', debit: 0, credit: 20, entry_date: '2026-01-13' },
    { id: 'partner-in-cash', source: 'partner_contribution', source_id: 'partner-in', account_id: 'cash', debit: 50, credit: 0, entry_date: '2026-01-14' },
    { id: 'partner-in-equity', source: 'partner_contribution', source_id: 'partner-in', account_id: 'partner-equity', debit: 0, credit: 50, description: 'Partner capital contribution', entry_date: '2026-01-14' },
    { id: 'partner-out-equity', source: 'partner_recovery', source_id: 'partner-out', account_id: 'partner-equity', debit: 10, credit: 0, description: 'Partner capital recovery', entry_date: '2026-01-15' },
    { id: 'partner-out-cash', source: 'partner_recovery', source_id: 'partner-out', account_id: 'cash', debit: 0, credit: 10, entry_date: '2026-01-15' },
    { id: 'loan-in-cash', source: 'loan_received', source_id: 'loan-in', account_id: 'cash', debit: 300, credit: 0, entry_date: '2026-01-16' },
    { id: 'loan-in-liability', source: 'loan_received', source_id: 'loan-in', account_id: 'loan', debit: 0, credit: 300, entry_date: '2026-01-16' },
    { id: 'loan-out-liability', source: 'loan_principal_repayment', source_id: 'loan-out', account_id: 'loan', debit: 100, credit: 0, entry_date: '2026-01-17' },
    { id: 'loan-out-cash', source: 'loan_principal_repayment', source_id: 'loan-out', account_id: 'cash', debit: 0, credit: 100, entry_date: '2026-01-17' },
    { id: 'interest-expense', source: 'loan_interest_payment', source_id: 'interest-1', account_id: 'finance-cost', debit: 10, credit: 0, entry_date: '2026-01-18' },
    { id: 'interest-cash', source: 'loan_interest_payment', source_id: 'interest-1', account_id: 'cash', debit: 0, credit: 10, entry_date: '2026-01-18' },
  ];
  const linkedStatements = financialStatements.buildFinancialStatements(statementAccounts, statementEntries, '2026-01-01', '2026-01-31');
  check('linked statements reconcile inventory COGS, indirect cash flow, equity roll-forward, and financial position',
    linkedStatements.profitAndLoss.costOfGoodsSold === 100 && linkedStatements.profitAndLoss.netProfit === 140
    && linkedStatements.cashFlow.operatingCash === 90 && linkedStatements.cashFlow.investingCash === 0 && linkedStatements.cashFlow.financingCash === 320
    && linkedStatements.cashFlow.openingCash === 1000 && linkedStatements.cashFlow.closingCash === 1410 && linkedStatements.cashFlow.balanceCheck === 0
    && linkedStatements.equity.openingEquity === 2400 && linkedStatements.equity.contributions === 150 && linkedStatements.equity.drawings === -30 && linkedStatements.equity.closingEquity === 2660
    && linkedStatements.financialPosition.assets === 3070 && linkedStatements.financialPosition.liabilities === 410 && linkedStatements.financialPosition.equity === 2660 && linkedStatements.financialPosition.balanceCheck === 0
    && linkedStatements.cashFlow.lines.some((line) => line.name === 'Add back finance costs' && line.amount === 10)
    && linkedStatements.financialPosition.lines.some((line) => line.section === 'Non-current liabilities' && line.name === 'Loan payable - Test loan' && line.amount === 200));
  check('statements share period results: P&L feeds cash flow and equity, whose closing balance feeds financial position',
    linkedStatements.cashFlow.lines[0]?.name === 'Profit before tax'
    && linkedStatements.cashFlow.lines[0]?.amount === linkedStatements.profitAndLoss.profitBeforeTax
    && linkedStatements.equity.profit === linkedStatements.profitAndLoss.netProfit
    && linkedStatements.financialPosition.equity === linkedStatements.equity.closingEquity);
  const qrText = documentQrPayload.documentQrPayload({ name: 'Central Pharmacy', address: 'Kampala', phone: '+256700000000', email: 'info@example.ug', tin: 'TIN-123' }, 'Receipt', 'R-100', [{ name: 'Paracetamol', quantity: 2, unit: 'box', price: 9999, directions: 'Private note' }]);
  check('document QR contains pharmacy, reference, and quantity but no customer, price, or directions', qrText.includes('Central Pharmacy') && qrText.includes('Phone: +256700000000') && qrText.includes('Reference: R-100') && qrText.includes('Paracetamol | 2 box') && !qrText.includes('9999') && !qrText.includes('Private note') && !qrText.includes('Customer'));
  check('offline QR generation remains bounded for print scanning', createQr(qrText, { errorCorrectionLevel: 'M' }).modules.size > 0 && qrText.length <= 600);
  const previousWindow = globalThis.window;
  const alertStorage = new Map();
  globalThis.window = { localStorage: { getItem: (key) => alertStorage.get(key) ?? null, setItem: (key, value) => alertStorage.set(key, value) } };
  try {
    const defaults = alertPreferences.getAlertPreferences();
    check('stock alerts and sounds default to enabled', defaults.lowStock && defaults.outOfStock && defaults.sounds);
    alertPreferences.saveAlertPreferences({ sounds: false, lowStock: false });
    const quiet = alertPreferences.getAlertPreferences();
    check('sound and low-stock switches persist independently', !quiet.sounds && !quiet.lowStock && quiet.outOfStock);
    alertPreferences.saveAlertPreferences({ sounds: true, outOfStock: false });
    const mixed = alertPreferences.getAlertPreferences();
    check('out-of-stock and sound switches can be changed separately', mixed.sounds && !mixed.outOfStock && !mixed.lowStock);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
  const sampleDisplayDate = new Date(2026, 10, 15, 12);
  displayPreferences.setDisplayPreferences('dd/MM/yyyy', false);
  check('date display supports configured day-first format and abbreviation expansion', displayPreferences.formatDisplayDate(sampleDisplayDate) === '15/11/2026' && displayPreferences.displayLabel('Quantity', 'Qty') === 'Quantity');
  displayPreferences.setDisplayPreferences('MM/dd/yyyy', true);
  check('date display supports month-first format and preserves abbreviated defaults', displayPreferences.formatDisplayDate(sampleDisplayDate) === '11/15/2026' && displayPreferences.displayLabel('Quantity', 'Qty') === 'Qty');
  displayPreferences.setDisplayPreferences('yyyy-MM-dd', true);
  check('date display supports ISO date format', displayPreferences.formatDisplayDate(sampleDisplayDate) === '2026-11-15');
  displayPreferences.setDisplayPreferences('invalid', undefined);
  check('invalid display preferences fall back to existing defaults', displayPreferences.getDisplayPreferences().dateFormat === 'dd MMM yyyy' && displayPreferences.getDisplayPreferences().useAbbreviations);
  const unitTestProduct = { base_unit: 'tablet', sell_unit: 'strip', sell_to_base: 10, purchase_unit: 'box', purchase_to_base: 100, restrict_small_unit_sales: true };
  check('restricted Retail offers only larger configured units', JSON.stringify(productSaleUnits.saleUnitModes(unitTestProduct, false)) === JSON.stringify(['pack', 'sell']));
  check('restricted Wholesale offers only the largest configured unit', JSON.stringify(productSaleUnits.saleUnitModes(unitTestProduct, true)) === JSON.stringify(['pack']));
  check('restricted sale-unit validation rejects base units and accepts the configured unit', !productSaleUnits.saleUnitIsAllowed(unitTestProduct, 'tablet', 1, 1, false) && productSaleUnits.saleUnitIsAllowed(unitTestProduct, 'strip', 10, 1, false));
  const smallUnitProduct = { ...unitTestProduct, restrict_small_unit_sales: false, restrict_to_small_unit_sales: true };
  check('small-unit restriction limits Retail to the stock unit', JSON.stringify(productSaleUnits.saleUnitModes(smallUnitProduct, false)) === JSON.stringify(['base']));
  check('small-unit restriction limits Wholesale to its smallest configured unit', JSON.stringify(productSaleUnits.saleUnitModes(smallUnitProduct, true)) === JSON.stringify(['base']));
  check('conflicting sale-unit restrictions fail closed', productSaleUnits.saleUnitModes({ ...smallUnitProduct, restrict_small_unit_sales: true }, false).length === 0);
  check('products without the restriction keep all existing sale units', JSON.stringify(productSaleUnits.saleUnitModes({ ...unitTestProduct, restrict_small_unit_sales: false }, false)) === JSON.stringify(['pack', 'sell', 'base']) && productSaleUnits.saleUnitIsAllowed({ ...unitTestProduct, restrict_small_unit_sales: false }, 'tablet', 1, 1, false));
  check('restriction with no larger configured unit offers no sale modes', productSaleUnits.saleUnitModes({ ...unitTestProduct, sell_unit: 'tablet', sell_to_base: 1, purchase_unit: 'tablet', purchase_to_base: 1 }, true).length === 0);
  const recoveryRoot = path.join(DATA, 'update-recovery');
  const previousProgram = path.join(recoveryRoot, 'previous');
  const failedUpdate = path.join(recoveryRoot, 'failed-update');
  const installedProgram = path.join(recoveryRoot, 'installed');
  for (const dir of [previousProgram, failedUpdate, installedProgram]) fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(previousProgram, 'dist', 'assets'), { recursive: true });
  fs.mkdirSync(path.join(failedUpdate, 'dist', 'assets'), { recursive: true });
  fs.mkdirSync(path.join(installedProgram, 'dist', 'assets'), { recursive: true });
  fs.mkdirSync(path.join(installedProgram, 'data'), { recursive: true });
  fs.mkdirSync(path.join(installedProgram, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(previousProgram, 'app.js'), 'previous');
  fs.writeFileSync(path.join(previousProgram, 'dist', 'assets', 'old.js'), 'previous build');
  fs.writeFileSync(path.join(failedUpdate, 'app.js'), 'updated');
  fs.writeFileSync(path.join(failedUpdate, 'added.js'), 'new file');
  fs.writeFileSync(path.join(failedUpdate, 'dist', 'assets', 'new.js'), 'new build file');
  fs.writeFileSync(path.join(installedProgram, 'app.js'), 'partially updated');
  fs.writeFileSync(path.join(installedProgram, 'added.js'), 'partially copied');
  fs.writeFileSync(path.join(installedProgram, 'dist', 'assets', 'new.js'), 'partially built');
  fs.writeFileSync(path.join(installedProgram, 'data', 'pharmacy-manager.json'), 'untouched data');
  fs.writeFileSync(path.join(installedProgram, 'node_modules', 'marker.txt'), 'untouched modules');
  restoreProgramFromSnapshot(previousProgram, failedUpdate, installedProgram);
  check('failed update restores old program, removes new files, and preserves data and dependencies',
    fs.readFileSync(path.join(installedProgram, 'app.js'), 'utf8') === 'previous' &&
    fs.existsSync(path.join(installedProgram, 'dist', 'assets', 'old.js')) &&
    !fs.existsSync(path.join(installedProgram, 'added.js')) &&
    !fs.existsSync(path.join(installedProgram, 'dist', 'assets', 'new.js')) &&
    fs.readFileSync(path.join(installedProgram, 'data', 'pharmacy-manager.json'), 'utf8') === 'untouched data' &&
    fs.readFileSync(path.join(installedProgram, 'node_modules', 'marker.txt'), 'utf8') === 'untouched modules');
  const portableInstaller = installerName;
  const stagedPortableInstaller = `.${portableInstaller}.${process.pid}.previous`;
  fs.writeFileSync(path.join(installedProgram, portableInstaller), 'installer archive');
  fs.writeFileSync(path.join(installedProgram, stagedPortableInstaller), 'previous installer');
  const snapshotCopy = path.join(recoveryRoot, 'snapshot-copy');
  fs.mkdirSync(snapshotCopy, { recursive: true });
  copyProgramFiles(installedProgram, snapshotCopy, { withDist: true });
  check('carry-along installer archive and atomic replacement files are excluded from program snapshots',
    !fs.existsSync(path.join(snapshotCopy, portableInstaller)) &&
    !fs.existsSync(path.join(snapshotCopy, stagedPortableInstaller)));
  const integrityFixture = path.join(DATA, 'installer-integrity');
  fs.mkdirSync(path.join(integrityFixture, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(integrityFixture, 'package.json'), '{"name":"integrity-fixture"}\n');
  fs.writeFileSync(path.join(integrityFixture, 'scripts', 'payload.mjs'), 'export {};\n');
  const integrityHashes = createPackageFileHashes(integrityFixture);
  fs.writeFileSync(path.join(integrityFixture, 'INSTALL_PACKAGE_MANIFEST.json'), JSON.stringify({ files: integrityHashes }));
  let validIntegrityAccepted = true;
  try { verifyPackageFileHashes(integrityFixture, integrityHashes); } catch { validIntegrityAccepted = false; }
  const packageHashMismatchDetected = (() => {
    fs.writeFileSync(path.join(integrityFixture, 'package.json'), '{"name":"changed"}\n');
    try { verifyPackageFileHashes(integrityFixture, integrityHashes); return false; } catch (error) { return error.message.includes('package.json'); }
  })();
  fs.writeFileSync(path.join(integrityFixture, 'package.json'), '{"name":"integrity-fixture"}\n');
  fs.writeFileSync(path.join(integrityFixture, 'unlisted-payload.txt'), 'unexpected');
  let unexpectedPayloadRejected = false;
  try { verifyPackageFileHashes(integrityFixture, integrityHashes); } catch (error) { unexpectedPayloadRejected = error.message.includes('unlisted-payload.txt'); }
  fs.rmSync(path.join(integrityFixture, 'unlisted-payload.txt'));
  fs.rmSync(path.join(integrityFixture, 'scripts', 'payload.mjs'));
  let missingPayloadRejected = false;
  try { verifyPackageFileHashes(integrityFixture, integrityHashes); } catch (error) { missingPayloadRejected = error.message.includes('scripts/payload.mjs'); }
  check('offline installer hashes every payload file, including package.json, excludes its own manifest, and rejects mismatches/extras',
    validIntegrityAccepted &&
    Object.hasOwn(integrityHashes, 'package.json') &&
    !Object.hasOwn(integrityHashes, 'INSTALL_PACKAGE_MANIFEST.json') &&
    packageHashMismatchDetected &&
    unexpectedPayloadRejected &&
    missingPayloadRejected);
  const installerBuilderSource = fs.readFileSync(path.join(ROOT, 'scripts', 'make-installer.mjs'), 'utf8');
  const unixInstallerSource = fs.readFileSync(path.join(ROOT, 'INSTALL_UNIX.sh'), 'utf8');
  const updaterSource = fs.readFileSync(path.join(ROOT, 'scripts', 'updater.mjs'), 'utf8');
  check('carry-along installer embeds the matching update archive and verifies its exact app version',
    installerBuilderSource.includes("'updates/PUT_UPDATE_ZIP_FILES_HERE.txt'") &&
    installerBuilderSource.includes('fs.copyFileSync(updateArchivePath, path.join(packageRoot, \'updates\', updateArchiveName))') &&
    installerBuilderSource.includes('sha256(path.join(extractedPackage, \'updates\', updateArchiveName)) !== sha256(updateArchivePath)') &&
    installerBuilderSource.includes('packageManifest.appVersion !== version') &&
    installerBuilderSource.includes('maxInstallerBytes = 230 * 1024 ** 2') &&
    installerBuilderSource.includes("'zip:compression-level=9'") &&
    installerBuilderSource.includes("path.join(root, 'updates', installerName)") &&
    installerBuilderSource.includes("'installer-publish.mjs'") &&
    installerBuilderSource.includes('publishInstaller({ root, stagedOutput })') &&
    installerBuilderSource.includes('for (const [label, args] of checks) runCheck(label, args)') &&
    !installerBuilderSource.includes('maxExtractedBytes') &&
    unixInstallerSource.includes('cp "$SOURCE_ROOT/../CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip" "$STAGING/updates/CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip"') &&
    unixInstallerSource.includes('case "$(basename "$ITEM")" in runtime|data|.env|*.log|update-backups) continue ;; esac'));
  const requestedInstallRoot = 'C:\\Users\\user\\Pharmacy_Manager_Updated_R77';
  check('carry-along installer targets the required Updates path',
    carryAlongInstallerPath(requestedInstallRoot) === path.join(requestedInstallRoot, 'updates', 'CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip'));
  const carrySimulationRoot = path.join(DATA, 'carry-refresh-simulation');
  const carrySimulationPath = carryAlongInstallerPath(carrySimulationRoot);
  fs.mkdirSync(path.dirname(carrySimulationPath), { recursive: true });
  const simulatedInstallerZip = (version) => Buffer.from(zipSync({
    'Pharmacy manager 2026/VERSION.txt': Buffer.from(`${version}\r\n`),
    'Pharmacy manager 2026/INSTALL_PACKAGE_MANIFEST.json': Buffer.from(JSON.stringify({ appVersion: version })),
  }));
  const legacyCarryPath = path.join(carrySimulationRoot, installerName);
  fs.writeFileSync(legacyCarryPath, simulatedInstallerZip('2026.12.11-R98.2'));
  fs.writeFileSync(carrySimulationPath, simulatedInstallerZip('2026.12.11-R98.2'));
  const stagedCarry = path.join(carrySimulationRoot, 'staged-installer.zip');
  fs.writeFileSync(stagedCarry, simulatedInstallerZip('2026.12.11-R98.3'));
  const refreshedCarryPath = publishInstaller({ root: carrySimulationRoot, stagedOutput: stagedCarry });
  const refreshedCarryEntries = unzipSync(fs.readFileSync(refreshedCarryPath));
  check('simulated successful update atomically places the new R98.3 installer version at updates/CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip',
    refreshedCarryPath === carrySimulationPath &&
    strFromU8(refreshedCarryEntries['Pharmacy manager 2026/VERSION.txt']) === '2026.12.11-R98.3\r\n' &&
    strFromU8(refreshedCarryEntries['Pharmacy manager 2026/INSTALL_PACKAGE_MANIFEST.json']).includes('"appVersion":"2026.12.11-R98.3"') &&
    fs.statSync(refreshedCarryPath).size <= 230 * 1024 ** 2 &&
    !fs.existsSync(stagedCarry) &&
    !fs.existsSync(legacyCarryPath));
  const legacyCarryBeforeFailure = simulatedInstallerZip('2026.12.11-R98.2');
  fs.writeFileSync(legacyCarryPath, legacyCarryBeforeFailure);
  let failedCarryPublishRejected = false;
  try { publishInstaller({ root: carrySimulationRoot, stagedOutput: path.join(carrySimulationRoot, 'missing-installer.zip') }); }
  catch { failedCarryPublishRejected = true; }
  const afterFailedPublish = unzipSync(fs.readFileSync(carrySimulationPath));
  check('failed carry-along publication retains the last verified installer unchanged',
    failedCarryPublishRejected &&
    strFromU8(afterFailedPublish['Pharmacy manager 2026/VERSION.txt']) === '2026.12.11-R98.3\r\n' &&
    fs.readFileSync(legacyCarryPath).equals(legacyCarryBeforeFailure));
  const installFailureStart = updaterSource.indexOf("job.state = 'failed'; job.error");
  const rollbackFunctionStart = updaterSource.indexOf('\n  function rollback', installFailureStart);
  const failedUpdateBranch = updaterSource.slice(installFailureStart, rollbackFunctionStart);
  check('failed update and business-test branches do not start an installer refresh',
    updaterSource.indexOf('startInstallerRefresh({ root, log: say });') < installFailureStart &&
    !failedUpdateBranch.includes('startInstallerRefresh'));
  const refreshRoot = path.join(DATA, 'installer-refresh');
  const refreshScript = path.join(refreshRoot, 'scripts', 'make-installer.mjs');
  fs.mkdirSync(path.dirname(refreshScript), { recursive: true });
  fs.writeFileSync(refreshScript, '');
  const refreshLog = [];
  let refreshChild;
  let refreshSpawn;
  const refreshStarted = startInstallerRefresh({
    root: refreshRoot,
    executable: 'node-test',
    platform: 'win32',
    arch: 'x64',
    log: (line) => refreshLog.push(line),
    spawnProcess: (...args) => { refreshSpawn = args; refreshChild = new EventEmitter(); refreshChild.unref = () => {}; return refreshChild; },
  });
  check('successful-update installer refresh launches the builder detached with self-test isolation',
    refreshStarted &&
    refreshSpawn[0] === 'node-test' &&
    refreshSpawn[1][0] === refreshScript &&
    refreshSpawn[2].detached === true &&
    refreshSpawn[2].env.PHARMACY_SELFTEST === '1' &&
    refreshLog.some((line) => line.includes(`updates${path.sep}${portableInstaller}`)));
  refreshChild.emit('error', new Error('test spawn failure'));
  check('installer refresh launch failures are recorded in its log file',
    fs.readFileSync(path.join(refreshRoot, 'CARRY_ME_INSTALLER_REFRESH.log'), 'utf8').includes('test spawn failure'));
  const unsupportedRefreshLog = [];
  check('installer refresh does not launch on unsupported operating systems',
    !startInstallerRefresh({ root: refreshRoot, platform: 'linux', arch: 'x64', log: (line) => unsupportedRefreshLog.push(line), spawnProcess: () => { throw new Error('must not launch'); } }) &&
    unsupportedRefreshLog.some((line) => line.includes('Windows x64 only')));
  const rollbackDir = path.join(DATA, 'update-backups');
  for (const snapshot of ['2026-12-01T10-00-00_old', '2026-12-02T10-00-00_middle', '2026-12-03T10-00-00_latest']) {
    fs.mkdirSync(path.join(rollbackDir, snapshot, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(rollbackDir, snapshot, 'package.json'), '{}');
    fs.writeFileSync(path.join(rollbackDir, snapshot, 'dist', 'index.html'), 'snapshot');
  }
  fs.mkdirSync(path.join(rollbackDir, '2026-12-04T10-00-00_incomplete'), { recursive: true });
  fs.writeFileSync(path.join(rollbackDir, '2026-12-04T10-00-00_incomplete', 'package.json'), '{}');
  fs.mkdirSync(path.join(rollbackDir, '.rollback-safety-test', 'dist'), { recursive: true });
  fs.writeFileSync(path.join(rollbackDir, '.rollback-safety-test', 'package.json'), '{}');
  fs.writeFileSync(path.join(rollbackDir, '.rollback-safety-test', 'dist', 'index.html'), 'safety copy');
  fs.mkdirSync(path.join(rollbackDir, 'unrelated-directory'), { recursive: true });
  fs.writeFileSync(path.join(rollbackDir, 'stale-entry.txt'), 'stale');
  fs.writeFileSync(path.join(DATA, '.env'), 'local configuration');
  const updaterStartupLogs = [];
  const updaterForStartupTest = createUpdater({ root: DATA, onBeforeRestart: {}, log: (line) => updaterStartupLogs.push(line) });
  check('normal startup prunes older and incomplete rollback directories while retaining the newest snapshot, safety copies, unrelated entries, and local data',
    updaterStartupLogs.some((line) => /retained the newest valid rollback snapshot and pruned 3 older or invalid rollback directories/.test(line)) &&
    updaterForStartupTest.rollbacks()[0]?.id === '2026-12-03T10-00-00_latest' &&
    fs.existsSync(path.join(rollbackDir, '2026-12-03T10-00-00_latest', 'package.json')) &&
    !fs.existsSync(path.join(rollbackDir, '2026-12-01T10-00-00_old')) &&
    !fs.existsSync(path.join(rollbackDir, '2026-12-02T10-00-00_middle')) &&
    !fs.existsSync(path.join(rollbackDir, '2026-12-04T10-00-00_incomplete')) &&
    fs.existsSync(path.join(rollbackDir, '.rollback-safety-test', 'package.json')) &&
    fs.existsSync(path.join(rollbackDir, 'unrelated-directory')) &&
    fs.existsSync(path.join(rollbackDir, 'stale-entry.txt')) &&
    fs.readFileSync(path.join(DATA, '.env'), 'utf8') === 'local configuration');
  const storageRoot = path.join(DATA, 'storage-regulator');
  const storageRollbackDir = path.join(storageRoot, 'update-backups');
  const writeRuntimeMarker = (programRoot, target, content) => {
    const marker = path.join(programRoot, 'runtime', target, 'marker.bin');
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, content);
  };
  for (const snapshot of ['2026-12-02T10-00-00_older', '2026-12-03T10-00-00_latest']) {
    const snapshotRoot = path.join(storageRollbackDir, snapshot);
    fs.mkdirSync(path.join(snapshotRoot, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(snapshotRoot, 'package.json'), '{}');
    fs.writeFileSync(path.join(snapshotRoot, 'dist', 'index.html'), 'snapshot');
  }
  writeRuntimeMarker(storageRoot, 'win32-x64', 'active runtime');
  writeRuntimeMarker(storageRoot, 'darwin-x64', 'unused root runtime');
  writeRuntimeMarker(path.join(storageRollbackDir, '2026-12-03T10-00-00_latest'), 'win32-x64', 'rollback runtime');
  writeRuntimeMarker(path.join(storageRollbackDir, '2026-12-03T10-00-00_latest'), 'linux-x64', 'unused rollback runtime');
  writeRuntimeMarker(path.join(storageRollbackDir, '2026-12-02T10-00-00_older'), 'linux-x64', 'older snapshot runtime');
  writeRuntimeMarker(path.join(storageRollbackDir, '.rollback-safety-test'), 'linux-x64', 'safety copy runtime');
  fs.mkdirSync(path.join(storageRoot, 'data'), { recursive: true });
  fs.writeFileSync(path.join(storageRoot, 'data', 'pharmacy-manager.json'), 'preserve local records');
  const storageResult = regulateStorage(storageRoot, storageRollbackDir, {
    platform: 'win32', arch: 'x64', cleanupThresholdBytes: 0,
  });
  check('storage regulator removes only unused runtimes from the app and newest valid rollback without touching pharmacy data or safety copies',
    storageResult.triggered &&
    storageResult.removedTargets === 2 &&
    storageResult.freedBytes > 0 &&
    storageResult.afterBytes < storageResult.beforeBytes &&
    fs.existsSync(path.join(storageRoot, 'runtime', 'win32-x64', 'marker.bin')) &&
    !fs.existsSync(path.join(storageRoot, 'runtime', 'darwin-x64')) &&
    fs.existsSync(path.join(storageRollbackDir, '2026-12-03T10-00-00_latest', 'runtime', 'win32-x64', 'marker.bin')) &&
    !fs.existsSync(path.join(storageRollbackDir, '2026-12-03T10-00-00_latest', 'runtime', 'linux-x64')) &&
    fs.existsSync(path.join(storageRollbackDir, '2026-12-02T10-00-00_older', 'runtime', 'linux-x64', 'marker.bin')) &&
    fs.existsSync(path.join(storageRollbackDir, '.rollback-safety-test', 'runtime', 'linux-x64', 'marker.bin')) &&
    fs.readFileSync(path.join(storageRoot, 'data', 'pharmacy-manager.json'), 'utf8') === 'preserve local records');
  const installedUpdates = fs.mkdtempSync(path.join(os.tmpdir(), 'pharmacy-installed-updates-'));
  try {
    fs.writeFileSync(path.join(installedUpdates, 'previous.zip'), 'older update');
    fs.writeFileSync(path.join(installedUpdates, 'older.ZIP'), 'older update');
    fs.writeFileSync(path.join(installedUpdates, 'current.zip'), 'current update');
    fs.writeFileSync(path.join(installedUpdates, 'notes.txt'), 'keep non-zip files');
    fs.mkdirSync(path.join(installedUpdates, 'nested.zip'));
    const removed = removePreviousInstalledUpdates(installedUpdates, 'current.zip');
    check('installed update cleanup keeps the current ZIP and non-ZIP entries while deleting older ZIPs',
      removed === 2 &&
      fs.existsSync(path.join(installedUpdates, 'current.zip')) &&
      !fs.existsSync(path.join(installedUpdates, 'previous.zip')) &&
      !fs.existsSync(path.join(installedUpdates, 'older.ZIP')) &&
      fs.existsSync(path.join(installedUpdates, 'notes.txt')) &&
      fs.existsSync(path.join(installedUpdates, 'nested.zip')));
  } finally {
    fs.rmSync(installedUpdates, { recursive: true, force: true });
  }
  const labels = ['Suppliers', 'Accounting', 'audit trail', 'Customers'];
  const sortedLabels = keyboardShortcuts.sortAlphabetically(labels, (label) => label);
  check('report labels sort alphabetically without mutating their source list', sortedLabels.join('|') === 'Accounting|audit trail|Customers|Suppliers' && labels[0] === 'Suppliers');
  check('printed A4 content is centered inside the existing page margins', reportLayout.centeredPrintPageCss() === 'body{margin:0}.pm-page{width:100%;margin:0 auto}');
  check('thermal receipt layout supports configured 58mm/80mm paper and margins', reportLayout.centeredReceiptPageCss() === '@page{size:80mm auto;margin:3mm}body{box-sizing:border-box;width:74mm;margin:0 auto;padding:0}' && reportLayout.centeredReceiptPageCss(58, 3) === '@page{size:58mm auto;margin:3mm}body{box-sizing:border-box;width:52mm;margin:0 auto;padding:0}' && reportLayout.centeredReceiptPageCss(58, 0) === '@page{size:58mm auto;margin:0mm}body{box-sizing:border-box;width:58mm;margin:0 auto;padding:0}');
  check('wide reports use tighter legible density as column count grows', reportLayout.reportTableDensity(6) === 'regular' && reportLayout.reportTableDensity(10) === 'compact' && reportLayout.reportTableDensity(18) === 'tight');
  check('report summary cards distribute evenly without an orphaned last row', reportLayout.reportSummaryRowSizes(0).length === 0 && reportLayout.reportSummaryRowSizes(1).join(',') === '1' && reportLayout.reportSummaryRowSizes(3).join(',') === '3' && reportLayout.reportSummaryRowSizes(4).join(',') === '2,2' && reportLayout.reportSummaryRowSizes(5).join(',') === '3,2' && reportLayout.reportSummaryRowSizes(7, 4).join(',') === '4,3');
  const reportCss = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'exports.ts'), 'utf8');
  const dashboardUiSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Dashboard.tsx'), 'utf8');
  const reportsUiSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Reports.tsx'), 'utf8');
  const businessDayHookSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'useBusinessDay.ts'), 'utf8');
  check('Dashboard and cash-up refresh the server business date at midnight and when a hidden tab becomes visible', dashboardUiSource.includes('useBusinessDay()') && reportsUiSource.includes('useBusinessDay()') && businessDayHookSource.includes('millisecondsUntilBusinessMidnight') && businessDayHookSource.includes("addEventListener('visibilitychange'") && businessDayHookSource.includes("removeEventListener('visibilitychange'"));
  check('cash-up and single-day sales reports query with business-timezone day bounds', reportsUiSource.includes('businessDayStartIso(day, businessTimeZone)') && reportsUiSource.includes('businessDayEndIso(day, businessTimeZone)') && reportsUiSource.includes('filterBusinessDateRows(rows, from, businessTimeZone)'));
  check('tight wide-report tables retain readable 8pt text', /table\.data\.tight th,table\.data\.tight td\{[^}]*font-size:8pt/.test(reportCss));
  check('shared report table layout wraps whole words and constrains every table to page width', reportLayout.reportTableFitCss().includes('width:100%;max-width:100%;table-layout:fixed') && reportLayout.reportTableFitCss().includes('word-break:normal;overflow-wrap:break-word') && !reportLayout.reportTableFitCss().includes('overflow-wrap:anywhere'));
  const productStockWidths = reportLayout.reportColumnWidths([
    { label: 'Product', numeric: false }, { label: 'Generic', numeric: false }, { label: 'Strength', numeric: false }, { label: 'Form', numeric: false },
    { label: 'Category', numeric: false }, { label: 'Type', numeric: false }, { label: 'Barcode', numeric: false }, { label: 'NDA Reg. No.', numeric: false },
    { label: 'Stock', numeric: true }, { label: 'Unit', numeric: false }, { label: 'Min', numeric: true }, { label: 'Max', numeric: true },
    { label: 'Sell price', numeric: true }, { label: 'Cost / base unit', numeric: true }, { label: 'Stock value', numeric: true },
    { label: 'Next expiry', numeric: false }, { label: 'Shelf', numeric: false }, { label: 'Status', numeric: false },
  ], [38, 42, 14, 14, 32, 5, 15, 20, 12, 8, 10, 10, 12, 12, 14, 11, 12, 8]);
  check('Products & Stock List column widths stay within the printable width and reserve space for names and numeric values', productStockWidths.length === 18 && Math.abs(productStockWidths.reduce((sum, width) => sum + width, 0) - 100) < 0.001 && productStockWidths[0] >= 6.3 && productStockWidths[1] >= 6.3 && [8, 10, 11, 12, 13, 14].every((index) => productStockWidths[index] >= 5.3));
  check('explicit landscape is retained for a wide report even with a portrait page template', reportLayout.reportLandscape(18, [], false, true));
  check('direct shortcuts show Alt+1 through Alt+9 and Alt+0 for item ten', keyboardShortcuts.directShortcutLabel(0) === 'Alt+1' && keyboardShortcuts.directShortcutLabel(8) === 'Alt+9' && keyboardShortcuts.directShortcutLabel(9) === 'Alt+0' && keyboardShortcuts.directShortcutLabel(10) === null);
  check('direct shortcut keys map only to available items', keyboardShortcuts.directShortcutIndex('1', 10) === 0 && keyboardShortcuts.directShortcutIndex('9', 10) === 8 && keyboardShortcuts.directShortcutIndex('0', 10) === 9 && keyboardShortcuts.directShortcutIndex('0', 9) === -1 && keyboardShortcuts.directShortcutIndex('x', 10) === -1);
  check('full-screen shortcut is Ctrl+Alt+F only', keyboardShortcuts.isFullscreenShortcut({ key: 'f', ctrlKey: true, altKey: true, metaKey: false, shiftKey: false }) && keyboardShortcuts.isFullscreenShortcut({ key: 'F', ctrlKey: true, altKey: true, metaKey: false, shiftKey: false }) && !keyboardShortcuts.isFullscreenShortcut({ key: 'f', ctrlKey: true, altKey: false, metaKey: false, shiftKey: false }) && !keyboardShortcuts.isFullscreenShortcut({ key: 'f', ctrlKey: true, altKey: true, metaKey: false, shiftKey: true }));
  check('horizontal navigation wraps tabs and supports Home / End without handling vertical arrows', keyboardShortcuts.navigationIndexForKey('ArrowRight', 2, 3, 'horizontal') === 0 && keyboardShortcuts.navigationIndexForKey('ArrowLeft', 0, 3, 'horizontal') === 2 && keyboardShortcuts.navigationIndexForKey('Home', 2, 3, 'horizontal') === 0 && keyboardShortcuts.navigationIndexForKey('End', 0, 3, 'horizontal') === 2 && keyboardShortcuts.navigationIndexForKey('ArrowDown', 1, 3, 'horizontal') === 1);
  check('vertical and radio navigation wraps, supports Home / End, and leaves action keys plus empty groups alone', keyboardShortcuts.navigationIndexForKey('ArrowDown', 2, 3, 'vertical') === 0 && keyboardShortcuts.navigationIndexForKey('ArrowUp', 0, 3, 'vertical') === 2 && keyboardShortcuts.navigationIndexForKey('Home', 2, 3, 'vertical') === 0 && keyboardShortcuts.navigationIndexForKey('End', 0, 3, 'vertical') === 2 && keyboardShortcuts.navigationIndexForKey('ArrowRight', 2, 3, 'both') === 0 && keyboardShortcuts.navigationIndexForKey('ArrowLeft', 0, 3, 'both') === 2 && keyboardShortcuts.navigationIndexForKey('Tab', 1, 3, 'both') === 1 && keyboardShortcuts.navigationIndexForKey('Enter', 1, 3, 'both') === 1 && keyboardShortcuts.navigationIndexForKey('Escape', 1, 3, 'both') === 1 && keyboardShortcuts.navigationIndexForKey('ArrowDown', 0, 0, 'vertical') === -1);
  check('one canonical Tailscale URL prefers HTTPS MagicDNS and uses the direct IP only as fallback', networkLinks.tailscaleAccessUrl('https://pharmacy-pc.tail1234.ts.net/', '100.101.102.103', 4174) === 'https://pharmacy-pc.tail1234.ts.net/' && networkLinks.tailscaleAccessUrl(null, '100.101.102.103', 4174) === 'http://100.101.102.103:4174/' && networkLinks.tailscaleAccessUrl(null, null, 4174) === null);
  check('Africa/Kampala business date changes exactly at 21:00 UTC and daily bounds use that zone', businessTime.businessDateKey('2026-11-14T20:59:59.000Z', 'Africa/Kampala') === '2026-11-14' && businessTime.businessDateKey('2026-11-14T21:00:00.000Z', 'Africa/Kampala') === '2026-11-15' && businessTime.businessDayStartIso('2026-11-15', 'Africa/Kampala') === '2026-11-14T21:00:00.000Z' && businessTime.businessDayEndIso('2026-11-14', 'Africa/Kampala') === '2026-11-14T20:59:59.999Z');
  check('business-day calculations respect daylight-saving midnight offsets', businessTime.businessDayStartIso('2026-03-08', 'America/New_York') === '2026-03-08T05:00:00.000Z' && businessTime.businessDayStartIso('2026-03-09', 'America/New_York') === '2026-03-09T04:00:00.000Z');
  check('midnight refresh delay reaches Kampala business rollover and date arithmetic does not use browser timezone', businessTime.millisecondsUntilBusinessMidnight(new Date('2026-11-14T20:59:59.000Z'), 'Africa/Kampala') === 1000 && businessTime.addBusinessDays('2026-11-01', -1) === '2026-10-31');
  const salesHistory = [{ business_date: '2026-11-14', created_at: '2026-11-14T20:00:00.000Z' }, { business_date: '2026-11-15', created_at: '2026-11-14T21:00:00.000Z' }];
  const todaySales = businessTime.filterBusinessDateRows(salesHistory, '2026-11-15', 'Africa/Kampala');
  check('previous-day sales remain in history but are excluded from the new business-day totals', salesHistory.length === 2 && todaySales.length === 1 && todaySales[0] === salesHistory[1]);
  check('legacy transactions without business_date are assigned by the configured timezone', businessTime.filterBusinessDateRows([{ created_at: '2026-11-14T20:59:59.000Z' }, { created_at: '2026-11-14T21:00:00.000Z' }], '2026-11-15', 'Africa/Kampala').length === 1);
  const stocktakeReportSample = stocktakeReport.buildStocktakeReportRows(
    [{ id: 'st-1', display_name: 'ST-1' }],
    [
      { id: 'short', stocktake_id: 'st-1', product_id: 'a', system_qty: 10, counted_qty: 5, product: { name: 'Tablets', base_unit: 'tablet', purchase_price: 100, sell_price: 1200, sell_to_base: 10 } },
      { id: 'surplus', stocktake_id: 'st-1', product_id: 'b', system_qty: 3, counted_qty: 5, product: { name: 'Gloves', base_unit: 'pair', purchase_price: 25, sell_price: 500, sell_to_base: 5 } },
      { id: 'uncounted', stocktake_id: 'st-1', product_id: 'c', system_qty: 4, counted_qty: null, product: { name: 'Masks', base_unit: 'piece', purchase_price: 10, sell_price: 20, sell_to_base: 1 } },
    ],
  );
  check('stocktake report retains matched, differing and uncounted product lines without summing unlike quantities', stocktakeReportSample.rows.length === 3 && stocktakeReportSample.rows.map((row) => row.result).join(',') === 'Shortage,Surplus,Not counted' && !('shortageQty' in stocktakeReportSample));
  check('stocktake buying and selling variances use base-unit prices and separate shortage from surplus', stocktakeReportSample.rows[0].buyVarianceValue === -500 && stocktakeReportSample.rows[0].sellVarianceValue === -600 && stocktakeReportSample.rows[1].buyVarianceValue === 50 && stocktakeReportSample.rows[1].sellVarianceValue === 200 && stocktakeReportSample.shortageBuyValue === 500 && stocktakeReportSample.shortageSellValue === 600 && stocktakeReportSample.surplusBuyValue === 50 && stocktakeReportSample.surplusSellValue === 200);
  const matchedStocktakeReport = stocktakeReport.buildStocktakeReportRows([{ id: 'st-2' }], [{ id: 'match', stocktake_id: 'st-2', product_id: 'a', system_qty: 0, counted_qty: 0, product: { purchase_price: 100, sell_price: 50, sell_to_base: 1 } }]);
  check('a zero-variance stocktake is retained and its financial summaries cannot render negative zero', matchedStocktakeReport.rows[0].result === 'Matched' && matchedStocktakeReport.differenceLines === 0 && matchedStocktakeReport.shortageBuyValue === 0 && !Object.is(matchedStocktakeReport.shortageBuyValue, -0));
  const originalLocalStorage = globalThis.localStorage;
  const offlineData = new Map();
  globalThis.localStorage = { getItem: (key) => offlineData.get(key) || null, setItem: (key, value) => offlineData.set(key, value), removeItem: (key) => offlineData.delete(key) };
  offlineStorage.writeLocalJsonRequired('pm-offline-queue-test', [{ offline_id: 'off-test-queue' }], 'Offline sale was not saved.');
  check('offline queue persists locally and can be restored after reload', offlineStorage.readLocalJson('pm-offline-queue-test')?.[0]?.offline_id === 'off-test-queue');
  const recoveredStocktake = stocktakeDraft.reconcileStocktakeDraft({ revision: 3, counted_qty: 10, notes: null }, { expected_revision: 3, counted_qty: 8, notes: 'recount' });
  check('same-version stocktake draft is recovered as pending without losing count or notes', recoveredStocktake.state === 'pending' && recoveredStocktake.counted_qty === 8 && recoveredStocktake.notes === 'recount');
  const conflictingStocktake = stocktakeDraft.reconcileStocktakeDraft({ revision: 4, counted_qty: 11, notes: null }, { expected_revision: 3, counted_qty: 8, notes: 'recount' });
  check('newer server revision preserves a conflicting local count for explicit review', conflictingStocktake.state === 'conflict' && conflictingStocktake.counted_qty === 8 && conflictingStocktake.draft?.expected_revision === 3);
  const alreadySavedStocktake = stocktakeDraft.reconcileStocktakeDraft({ revision: 4, counted_qty: 8, notes: 'recount' }, { expected_revision: 3, counted_qty: 8, notes: 'recount' });
  check('recovery drops a stale local copy when the exact values are already saved', alreadySavedStocktake.state === 'synced' && alreadySavedStocktake.draft === null);
  const correctionAuditText = auditText.describeAudit({ action: 'edit_closed', entity: 'stocktake', entity_id: 'st-audit', details: { reason: 'Recount', old_counts: [{ item_id: 'line-1', product: 'Paracetamol', counted_qty: 8 }], new_counts: [{ item_id: 'line-1', product: 'Paracetamol', counted_qty: 7 }], resulting_stock: [{ batch_id: 'batch-1', product: 'Paracetamol', quantity_base: 23 }] } });
  check('closed stocktake corrections have readable audit reason, count difference, and resulting batch stock', correctionAuditText.summary.includes('Corrected completed stocktake') && correctionAuditText.lines.some((line) => line.includes('Correction reason: Recount')) && correctionAuditText.lines.some((line) => line.includes('Paracetamol count: 8 → 7')) && correctionAuditText.lines.some((line) => line.includes('resulting batch stock: 23')));
  globalThis.localStorage = { setItem: () => { throw new Error('quota exceeded'); } };
  let queueStorageFailure = false;
  try { offlineStorage.writeLocalJsonRequired('pm-offline-queue-test', [], 'Offline sale was not saved.'); } catch (error) { queueStorageFailure = error instanceof Error && error.message === 'Offline sale was not saved.'; }
  check('offline queue storage failure is surfaced instead of confirming an unsaved sale', !offlineStorage.writeLocalJson('pm-offline-queue-test', []) && queueStorageFailure);
  if (originalLocalStorage === undefined) delete globalThis.localStorage;
  else globalThis.localStorage = originalLocalStorage;
  const originalWindow = globalThis.window;
  const listeners = new Map();
  globalThis.window = {
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name) => listeners.delete(name),
  };
  let selectedShortcut = -1;
  const pressShortcutKey = (key, extra = {}) => {
    const event = { key, ctrlKey: false, altKey: false, metaKey: false, repeat: false, target: null, preventDefault() { this.defaultPrevented = true; }, ...extra };
    listeners.get('keydown')(event);
    return !!event.defaultPrevented;
  };
  const stopShortcuts = keyboardShortcuts.listenForAltNumberShortcuts(() => 10, (index) => { selectedShortcut = index; });
  const firstShortcutConsumed = pressShortcutKey('1', { altKey: true });
  check('Alt+1 opens the first item directly', selectedShortcut === 0 && firstShortcutConsumed);
  selectedShortcut = -1;
  const tenthShortcutConsumed = pressShortcutKey('0', { altKey: true });
  check('Alt+0 opens the tenth item directly', selectedShortcut === 9 && tenthShortcutConsumed);
  selectedShortcut = -1;
  const editableShortcutConsumed = pressShortcutKey('1', { altKey: true, target: { isContentEditable: false, closest: () => ({}) } });
  check('direct shortcuts do not activate while typing in a field', selectedShortcut === -1 && !editableShortcutConsumed);
  selectedShortcut = -1;
  const modifierShortcutConsumed = pressShortcutKey('1', { ctrlKey: true, altKey: true });
  check('direct shortcuts ignore additional modifiers', selectedShortcut === -1 && !modifierShortcutConsumed);
  stopShortcuts();
  let quickOpen = false;
  const stopQuickOpen = keyboardShortcuts.listenForQuickOpen(() => { quickOpen = true; });
  const quickOpenConsumed = pressShortcutKey('k', { ctrlKey: true, altKey: true });
  check('Ctrl+Alt+K opens Quick open', quickOpen && quickOpenConsumed);
  quickOpen = false;
  const quickOpenWhileTyping = pressShortcutKey('k', { ctrlKey: true, altKey: true, target: { isContentEditable: false, closest: () => ({}) } });
  check('Quick open shortcut does not interrupt typing', !quickOpen && !quickOpenWhileTyping);
  stopQuickOpen();
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
  check('reorder need subtracts usable physical stock from the maximum', reorderLogic.reorderNeed(200, 125) === 75);
  check('legacy saved reorder quantities recalculate from current stock', reorderLogic.reorderNeed(200, 125, { custom: true, quantity: 30 }) === 75);
  check('40 needed with no stock remains 40 exact units when one pack contains 50', (() => {
    const exact = reorderLogic.reorderNeed(40, 0);
    const order = reorderLogic.calculateReorderOrder(exact, 50, 0);
    return exact === 40 && order.packs === 1 && order.quantityBase === 50 && order.quantityBase - exact === 10;
  })());
  check('96 maximum minus 5 physical units is 91 needed, with 96 purchased in four packs of 24', (() => {
    const exact = reorderLogic.reorderNeed(96, 5);
    const order = reorderLogic.calculateReorderOrder(exact, 24, 0);
    return exact === 91 && order.packs === 4 && order.quantityBase === 96 && order.quantityBase - exact === 5;
  })());
  check('adjusting reorder pack size recalculates whole packs, delivered quantity, and cost', (() => {
    const exact = reorderLogic.reorderNeed(96, 5);
    const order = reorderLogic.calculateReorderOrder(exact, 20, 3);
    return order.packs === 5 && order.quantityBase === 100 && order.costPerPack === 60 && order.estimatedCost === 300;
  })());
  check('reorder pack dropdown choices use the base, selling, and purchase unit conversions', (() => {
    const choices = reorderLogic.reorderUnitChoices('bottle', 'sleeve', 6, 'carton', 24);
    return choices.length === 3 && choices[0].source === 'base' && choices[0].factor === 1 && choices[1].source === 'sell' && choices[1].factor === 6 && choices[2].source === 'purchase' && choices[2].factor === 24;
  })());
  check('reorder unit dropdown does not repeat identical unit and pack-size choices', (() => {
    const choices = reorderLogic.reorderUnitChoices('bottle', 'bottle', 1, 'carton', 24);
    return choices.length === 2 && choices[0].source === 'base' && choices[1].source === 'purchase';
  })());
  check('reorder pack rounding and estimated cost use the calculated shortage', (() => {
    const r = reorderLogic.calculateReorderOrder(reorderLogic.reorderNeed(200, 125), 24, 3);
    return r.packs === 4 && r.quantityBase === 96 && r.costPerPack === 72 && r.estimatedCost === 288;
  })());
  check('editing reorder packs updates base quantity and estimated cost', (() => {
    const r = reorderLogic.reorderForPackCount(3, 24, 72);
    return r.packs === 3 && r.quantityBase === 72 && r.estimatedCost === 216;
  })());
  check('changing reorder unit updates base quantity and cost totals', (() => {
    const r = reorderLogic.switchReorderUnit(96, 24, 72, 10);
    return r.packs === 10 && r.quantityBase === 100 && r.costPerPack === 30 && r.estimatedCost === 300;
  })());
  check('saved manual reorder quantity is reused only while stock and maximum are unchanged', reorderLogic.reorderNeed(200, 125, { custom: true, quantity: 48, stockAtSave: 125, maximumAtSave: 200 }) === 48 && reorderLogic.reorderNeed(200, 130, { custom: true, quantity: 48, stockAtSave: 125, maximumAtSave: 200 }) === 70 && reorderLogic.reorderNeed(220, 125, { custom: true, quantity: 48, stockAtSave: 125, maximumAtSave: 200 }) === 95);
  const copiedAddress = 'http://192.168.1.20:4174/?x=1&y=2';
  const copiedLink = linkClipboard.linkClipboardPayload(copiedAddress, 'Green & Valley <Pharmacy>');
  check('copied LAN URL keeps the raw address visible and creates a rich-text hyperlink', copiedLink?.text === copiedAddress && copiedLink.href === copiedAddress && copiedLink.html.includes('href="http://192.168.1.20:4174/?x=1&amp;y=2"') && copiedLink.html.includes('>http://192.168.1.20:4174/?x=1&amp;y=2</a>'));
  check('rich-link clipboard rejects non-web schemes', linkClipboard.linkClipboardPayload('javascript:alert(1)') === null);
  const localConnectionError = connectionErrors.serverConnectionError('/api/auth/signin', 'http://127.0.0.1:4174', 'Failed to fetch', true);
  const remoteConnectionError = connectionErrors.serverConnectionError('/api/auth/signin', 'http://192.168.137.1:4174', 'NetworkError', false);
  check('local sign-in connection errors remain recognizable as offline and identify endpoint, launcher, and log', localConnectionError.startsWith('Cannot reach the pharmacy server') && localConnectionError.includes('http://127.0.0.1:4174/api/auth/signin') && localConnectionError.includes('Desktop shortcut') && localConnectionError.includes('pharmacy-manager-server.log'));
  check('nearby-device connection errors direct users to the host and shared local network', remoteConnectionError.includes('http://192.168.137.1:4174/api/auth/signin') && remoteConnectionError.includes('main computer') && remoteConnectionError.includes('local Wi-Fi/network'));
  const stockUnitProduct = { base_unit: 'tablets', sell_unit: 'strips', sell_to_base: 10, purchase_unit: 'boxes', purchase_to_base: 100 };
  check('stock display can switch from the smallest unit to the selling unit', stockUnits.stockDisplayMeasure(stockUnitProduct, 'smallest').unit === 'tablets' && stockUnits.stockDisplayMeasure(stockUnitProduct, 'selling').factor === 10);
  check('largest stock display uses the product purchase pack size', stockUnits.stockDisplayMeasure(stockUnitProduct, 'largest').unit === 'boxes' && stockUnits.stockDisplayMeasure(stockUnitProduct, 'largest').factor === 100);
  check('stock display falls back to the smallest unit when no pack conversion is configured', stockUnits.stockDisplayMeasure({ ...stockUnitProduct, sell_to_base: 1, purchase_to_base: 1 }, 'largest').unit === 'tablets');
  const creditSummary = statementSummary.summarizeStatement([
    { debit: 500, credit: 0 },
    { debit: 1500, credit: 0 },
    { debit: 0, credit: 600 },
    { debit: 0, credit: 400, balance: 1000 },
  ]);
  check('statement summaries calculate initial total, paid, outstanding, and covered percentage', creditSummary.initialTotal === 2000 && creditSummary.paid === 1000 && creditSummary.outstanding === 1000 && creditSummary.coveragePercent === 50);
  const advanceSummary = statementSummary.summarizeStatement([{ debit: 100, credit: 150, balance: -50 }]);
  check('statement coverage caps at 100% and reports a customer/supplier advance separately', advanceSummary.coveragePercent === 100 && advanceSummary.outstanding === 0 && advanceSummary.advance === 50);
  check('wide reports select landscape while uploaded letterhead orientation and explicit portrait settings are preserved', reportLayout.reportLandscape(9, [], null) && reportLayout.reportLandscape(4, [8], null) && !reportLayout.reportLandscape(9, [], false) && reportLayout.reportLandscape(2, [], true) && !reportLayout.reportLandscape(9, [], null, false) && !reportLayout.uploadedTemplateLandscape(1.414) && reportLayout.uploadedTemplateLandscape(0.707) && !reportLayout.uploadedTemplateLandscape(null));
  const printItems15 = Array.from({ length: 15 }, (_, i) => i + 1);
  const printItems16 = Array.from({ length: 16 }, (_, i) => i + 1);
  const printPages15 = invoiceLayout.splitPrintItems(printItems15);
  const printPages16 = invoiceLayout.splitPrintItems(printItems16);
  const customPrintPages = invoiceLayout.splitPrintItems(Array.from({ length: 41 }, (_, i) => i + 1), 20);
  check('A4 item count accepts only whole values from 1 to 50 and splits by configured page size', invoiceLayout.DEFAULT_PRINT_ITEMS_PER_PAGE === 15 && invoiceLayout.normalizePrintItemsPerPage(undefined) === 15 && invoiceLayout.normalizePrintItemsPerPage(51) === 50 && invoiceLayout.isValidPrintItemsPerPage('1') && invoiceLayout.isValidPrintItemsPerPage('50') && !invoiceLayout.isValidPrintItemsPerPage('') && !invoiceLayout.isValidPrintItemsPerPage('1.5') && !invoiceLayout.isValidPrintItemsPerPage('51') && printPages15.length === 1 && printPages16.length === 2 && printPages16[0].length === 15 && printPages16[1].length === 1 && customPrintPages.length === 3 && customPrintPages[0].length === 20 && customPrintPages[1].length === 20 && customPrintPages[2].length === 1 && customPrintPages.flat().every((item, index) => item === index + 1));
  check('product display combines brand and strength without duplicating text', productDisplay.productNameWithBrand({ name: 'Paracetamol', brand_name: 'Panadol' }) === 'Paracetamol (Panadol)' && productDisplay.productDisplayName({ name: 'Panadol', brand_name: 'Panadol', strength: '500mg' }) === 'Panadol 500mg');
  const supplierReportWidths = reportLayout.reportColumnWidths([{ label: 'Supplier', numeric: false }, { label: 'Contact', numeric: false }, { label: 'Phone', numeric: false }, { label: 'Email', numeric: false }, { label: 'Credit days', numeric: true }, { label: 'Initial total', numeric: true }, { label: 'Paid', numeric: true }, { label: 'Outstanding', numeric: true }, { label: 'Covered', numeric: false }], [28, 14, 14, 26, 2, 10, 10, 10, 4]);
  check('report table column widths fill the page and give long values more room', supplierReportWidths.length === 9 && Math.abs(supplierReportWidths.reduce((sum, width) => sum + width, 0) - 100) < 0.1 && supplierReportWidths[3] > supplierReportWidths[6]);
  const stocktakeReportWidths = reportLayout.reportColumnWidths([
    { label: 'Stocktake', numeric: false }, { label: 'Product', numeric: false }, { label: 'Base unit', numeric: false },
    { label: 'Result', numeric: false }, { label: 'System qty', numeric: true }, { label: 'Counted qty', numeric: true },
    { label: 'Difference', numeric: true }, { label: 'Buy cost / base unit (UGX)', numeric: true },
    { label: 'Sell price / base unit (UGX)', numeric: true }, { label: 'Difference at buying cost (UGX)', numeric: true },
    { label: 'Difference at selling price (UGX)', numeric: true },
  ], [18, 30, 8, 10, 8, 8, 8, 12, 12, 12, 12]);
  check('stocktake buying/selling report fits a landscape printable table without width overflow', stocktakeReportWidths.length === 11 && Math.abs(stocktakeReportWidths.reduce((sum, width) => sum + width, 0) - 100) < 0.001 && reportLayout.reportLandscape(11, [], false, true) && reportLayout.reportTableDensity(11) === 'compact');
  check('Windows Mobile Hotspot adapter is recognized by its standard IP', isWindowsHotspotInterface('Local Area Connection* 2', '192.168.137.1', 'win32'));
  check('Windows Mobile Hotspot adapter name is recognized', isWindowsHotspotInterface('Wi-Fi Direct Virtual Adapter', '192.168.137.2', 'win32'));
  check('ordinary Wi-Fi is not misidentified as a hotspot', !isWindowsHotspotInterface('Wi-Fi', '192.168.1.20', 'win32'));
  check('non-Windows systems do not classify a private adapter as Windows hotspot', !isWindowsHotspotInterface('Local Area Connection* 2', '192.168.137.1', 'linux'));
  check('Windows hotspot firewall subnet is the standard local-only subnet', WINDOWS_HOTSPOT_SUBNET === '192.168.137.0/24');
  const windowsInterfaces = mergeWindowsNetworkInterfaces({ 'vEthernet (Default Switch)': [{ address: '172.18.32.1', family: 'IPv4', internal: false }] }, JSON.stringify([
    { interface: 'vEthernet (Default Switch)', addresses: ['172.18.32.1'] },
    { interface: 'Wi-Fi', addresses: ['192.168.1.10'] },
    { interface: 'Loopback Pseudo-Interface 1', addresses: ['127.0.0.1'] },
  ]));
  check('Windows PowerShell adapter discovery restores a Wi-Fi address omitted by Node', windowsInterfaces['Wi-Fi']?.some((entry) => entry.address === '192.168.1.10') && windowsInterfaces['vEthernet (Default Switch)'].length === 1 && !windowsInterfaces['Loopback Pseudo-Interface 1']);
  const lanChoices = [
    { address: '172.18.32.1', interface: 'vEthernet (Default Switch)', hotspot: false },
    { address: '172.10.9.164', interface: 'Ethernet', hotspot: false },
    { address: '192.168.1.10', interface: 'Wi-Fi', hotspot: false },
  ];
  check('primary LAN address prefers real Wi-Fi over Hyper-V and Ethernet', choosePrimaryLan(lanChoices, null)?.address === '192.168.1.10');
  check('Windows hotspot is selected as the nearby-device address when active without internet', choosePrimaryLan([
    { address: '192.168.1.10', interface: 'Wi-Fi', hotspot: false },
    { address: '192.168.137.1', interface: 'Local Area Connection* 2', hotspot: true },
  ], null)?.address === '192.168.137.1');
  check('a second-device hotspot Wi-Fi address is supported as the primary LAN with no internet state required', choosePrimaryLan([
    { address: '10.23.0.14', interface: 'Wi-Fi', hotspot: false },
  ], null)?.address === '10.23.0.14');
  check('a saved virtual-adapter address cannot override a real Wi-Fi address', choosePrimaryLan(lanChoices, '172.18.32.1')?.address === '192.168.1.10');
  check('no virtual-adapter-only address is presented as usable LAN', choosePrimaryLan([lanChoices[0]], null) === null);
  const launcherSource = fs.readFileSync(path.join(ROOT, 'OPEN_PHARMACY.vbs'), 'utf8');
  check('Windows launcher waits for a verified pharmacy API health response before opening sign-in', launcherSource.includes('/api/health') && launcherSource.includes('central-local-json') && launcherSource.includes('For i = 1 To 120') && launcherSource.includes('pharmacy-manager-server.log'));
  const serviceRunnerSource = fs.readFileSync(path.join(ROOT, 'scripts', 'start-central-server.cmd'), 'utf8');
  const serviceStarterSource = fs.readFileSync(path.join(ROOT, 'scripts', 'start-server.mjs'), 'utf8');
  check('Windows startup task uses the supervised server launcher and recognizes only the Pharmacy Manager health endpoint', serviceRunnerSource.includes('scripts\\start-server.mjs') && serviceStarterSource.includes('/api/health') && serviceStarterSource.includes('central-local-json') && serviceStarterSource.includes('supervise.mjs'));
  const installerSource = fs.readFileSync(path.join(ROOT, 'INSTALL_WINDOWS.ps1'), 'utf8');
  check('Windows installer preserves a running Node.js runtime and continues when atomic replacement is blocked', installerSource.includes('[System.IO.File]::Replace($stagedNode, $installedNode, $previousNode)') && installerSource.includes('$replaceException.InnerException') && installerSource.includes('Installation will continue; stop Pharmacy Manager and run this installer again to update the runtime.') && installerSource.includes('node.installing-'));
  const firewallSetupSource = fs.readFileSync(path.join(ROOT, 'scripts', 'setup-firewall.ps1'), 'utf8');
  const shellSource = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const serviceWorkerSource = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');
  const appCssSource = fs.readFileSync(path.join(ROOT, 'src', 'index.css'), 'utf8');
  const centralServerSource = fs.readFileSync(path.join(ROOT, 'backend', 'central-server.mjs'), 'utf8');
  const localDbSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'local-db.ts'), 'utf8');
  const appSource = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');
  const posSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'POS.tsx'), 'utf8');
  const purchasesSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Purchases.tsx'), 'utf8');
  const authScreenSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'AuthScreen.tsx'), 'utf8');
  const usernamePattern = '[A-Za-z0-9][A-Za-z0-9._\\x2D]{2,29}';
  const usernamePatternSource = "pattern={'[A-Za-z0-9][A-Za-z0-9._\\\\x2D]{2,29}'}";
  let usernamePatternWorksInModernBrowsers = false;
  try {
    const pattern = new RegExp(`^(?:${usernamePattern})$`, 'v');
    usernamePatternWorksInModernBrowsers = pattern.test('pharmacy-user') && pattern.test('pharmacy.user_1') && !pattern.test('-pharmacy') && !pattern.test('pharmacy user');
  } catch { /* An invalid Unicode-sets pattern is a regression. */ }
  const profitReportSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Reports.tsx'), 'utf8');
  const accountingUiSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Accounting.tsx'), 'utf8');
  const logoShellSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'AppShell.tsx'), 'utf8');
  const letterheadSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'letterhead.ts'), 'utf8');
  const purchasePdfSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'purchasePdf.ts'), 'utf8');
  const purchasesHeaderSource = purchasesSource.split('<PageHeader title="Purchases"')[1]?.split('{canEdit && <Button')[0] || '';
  check('product unit editor explains the smallest unit and disables contradictory same-unit counts', productsSource.includes('Smallest stock unit')
    && productsSource.includes('Unit sold to customer')
    && productsSource.includes('Stock units in 1 selling unit')
    && productsSource.includes('Unit bought from supplier')
    && productsSource.includes('Stock units in 1 purchase unit')
    && productsSource.includes('Same as the smallest stock unit, so this count must be 1.')
    && productsSource.includes('disabled={sellIsStockUnit}')
    && productsSource.includes('disabled={purchaseIsStockUnit}')
    && productsSource.includes('Count smaller stock units in one')
    && productsSource.includes('unitConversionExample(f.base_unit')
    && productsSource.includes('const sellUnitMismatch = sellIsStockUnit && Number(f.sell_to_base) !== 1')
    && productsSource.includes('const purchaseUnitMismatch = purchaseIsStockUnit && Number(f.purchase_to_base) !== 1')
    && productsSource.includes('Correct selling conversion to 1')
    && productsSource.includes('Correct purchase conversion to 1')
    && productsSource.includes('sellUnitMismatch || purchaseUnitMismatch')
    && productsSource.includes('on-hand stock remains counted in')
    && productsSource.includes('const changeSellUnit =')
    && productsSource.includes('purchase_to_base: stockUnitsPerChosenUnit')
    && productsSource.includes('sell_to_base: stockUnitsPerChosenUnit'));
  const suppliersSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Suppliers.tsx'), 'utf8');
  const typesSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'types.ts'), 'utf8');
  const bulkImportSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'bulkImport.ts'), 'utf8');
  const productsHeaderSource = productsSource.split('<PageHeader title="Products & Stock"')[1]?.split('</>} />')[0] || '';
  check('Products & Stock restores permission-gated product add/import controls and distinguishes catalog entry from stocking',
    productsHeaderSource.includes('canManage && <Button variant="outline" onClick={() => setBulkOpen(true)}>')
      && productsHeaderSource.includes('Import products')
      && productsHeaderSource.includes('canManage && <Button onClick={() => setModal({})}>')
      && productsHeaderSource.includes('Add product')
      && productsSource.includes('No products yet. Add or import product records here, or add stock through Purchases or Stocktake.'));
  const appShellSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'AppShell.tsx'), 'utf8');
  const mainAdminSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'MainAdmin.tsx'), 'utf8');
  const invoiceSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'invoice.ts'), 'utf8');
  const auditTrailSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'AuditTrail.tsx'), 'utf8');
  const modalSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'ui.tsx'), 'utf8');
  const sharedCheckboxSource = modalSource.split('export function Checkbox')[1]?.split('export function SearchInput')[0] || '';
  const networkUiSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Network.tsx'), 'utf8');
  const settingsUiSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Settings.tsx'), 'utf8');
  check('username form patterns are valid with modern browser regex rules and accept hyphenated usernames',
    authScreenSource.includes(usernamePatternSource) && settingsUiSource.includes(usernamePatternSource) && usernamePatternWorksInModernBrowsers);
  const authSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'auth.tsx'), 'utf8');
  const soundSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'sound.ts'), 'utf8');
  const displayPreferencesSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'displayPreferences.ts'), 'utf8');
  const exportsSource = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'exports.ts'), 'utf8');
  const stocktakeUiSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Stocktake.tsx'), 'utf8');
  check('Job Restrictions job-title input and dropdown suggestions use the standard text size', settingsUiSource.includes('list="pm-job-titles"') && settingsUiSource.includes('inputClassName="text-sm"') && settingsUiSource.includes("className=\"text-sm\"") && settingsUiSource.includes("fontSize: '0.875rem'"));
  const tailscaleSource = fs.readFileSync(path.join(ROOT, 'scripts', 'tailscale.mjs'), 'utf8');
  check('app shell, service worker, and font assets do not require internet or public DNS', !/https?:\/\//i.test(shellSource + appCssSource) && serviceWorkerSource.includes('url.origin !== self.location.origin') && appCssSource.includes("url('/fonts/Inter-Regular.woff')"));
  check('same-LAN devices reach the host-bound local server and same-origin local API', centralServerSource.includes("process.env.PHARMACY_HOST || '0.0.0.0'") && centralServerSource.includes('server.listen(PORT, HOST') && localDbSource.includes("fetch(path,") && !/fetch\(['"]https?:\/\//i.test(localDbSource));
  check('currency and quantity formatting normalizes rounded or signed zero before display', localDbSource.includes('Object.is(rounded, -0) ? 0 : rounded') && localDbSource.includes('Object.is(finite, -0) ? 0 : finite'));
  check('network guidance supports offline router or second-device hotspot use and explains shared-network, isolation, firewall, and Windows hotspot requirements', networkUiSource.includes('hotspot on a second phone or computer') && networkUiSource.includes('Internet access is not required for Pharmacy Manager on the local network') && networkUiSource.includes('both this pharmacy computer (the server) and each nearby till/device to that same Wi-Fi/hotspot') && networkUiSource.includes('hotspot client/AP isolation is off') && networkUiSource.includes('SETUP_LOCAL_NETWORK.cmd') && networkUiSource.includes('cannot bypass that Windows requirement'));
  check('central server listens on all interfaces and advertises a local server URL without internet dependency', centralServerSource.includes("const HOST = process.env.PHARMACY_HOST || '0.0.0.0'") && centralServerSource.includes('server.listen(PORT, HOST') && centralServerSource.includes("process.env.PHARMACY_HOST || '0.0.0.0'"));
  check('private Main Admin UI, server routes, and account hiding all enforce owner-only access', authSource.includes('const ownerArea = (_area: OwnerArea) => isOwner') && centralServerSource.includes('const hasOwnerArea = (auth) => isOwner(auth)') && mainAdminSource.includes('if (!isOwner) return') && centralServerSource.includes("row.is_owner === true && row.id !== auth.id") && auditTrailSource.includes('r.actor_name'));
  check('Admin Controls consolidates settings and keeps the separate main-admin navigation hidden', appShellSource.includes("label: 'Admin Controls'") && !appShellSource.includes("label: 'Main admin'") && settingsUiSource.includes("label: 'Main Administrator Only'") && settingsUiSource.includes('<MainAdmin embedded />') && mainAdminSource.includes('data-testid="main-admin-only-controls"'));
  check('global feedback sounds default off, are centrally gated, accessible, and shared across Retail and Wholesale', soundSource.includes('let globalFeedbackSounds = false') && soundSource.includes('return globalFeedbackSounds;') && soundSource.includes('playFeedbackTone') && centralServerSource.includes("'feedback_sounds'") && centralServerSource.includes('feedback_sounds: false') && modalSource.includes("role={t.kind === 'error' ? 'alert' : 'status'}") && settingsUiSource.includes('System-wide feedback sounds'));
  check('EFRIS and Glovo setup moved out of regular Settings and all access controls are in Main Admin', !settingsUiSource.includes("{ id: 'efris', label: 'EFRIS'") && !settingsUiSource.includes("{ id: 'glovo', label: 'Glovo'") && mainAdminSource.includes('<EfrisSettings />') && mainAdminSource.includes('<GlovoSettings />') && centralServerSource.includes('Only the main administrator can change EFRIS or Glovo access.'));
  check('receipts, invoices and reports omit QR/barcode blocks without developer branding', !posSource.includes('doc-qr') && !posSource.includes('documentQrDataUrl') && !invoiceSource.includes('documentQrDataUrl') && !invoiceSource.includes('doc-qr') && !exportsSource.includes('documentQrDataUrl') && !exportsSource.includes('doc-qr') && !exportsSource.includes('QR code') && !exportsSource.includes('vendorLine') && exportsSource.includes('branding.watermark'));
  check('receipt print controls use exact paper-format names without an A3 format', posSource.includes('A1 thermal print') && posSource.includes('A2 thermal print') && posSource.includes('A4 print') && settingsUiSource.includes('A1 thermal — 58 mm') && settingsUiSource.includes('A2 thermal — 80 mm') && !posSource.includes('A3'));
  check('POS supports fast keyboard-first sales with safe ambiguous search, repeat-add, editable lines, button checkout, and default FEFO batches',
    !posSource.includes("e.key === 'F4'") && posSource.includes("e.key === 'ArrowDown' || e.key === 'ArrowUp'") && posSource.includes('exactNames.length === 1') && posSource.includes('setHighlightedResult(0)') && posSource.includes('searchRef.current?.focus({ preventScroll: true })') && !posSource.includes('if ((sellable[p.id]?.length || 0) > 1) setChoosing(line)') && posSource.includes('Auto-selects earliest expiry') && posSource.includes("e.key === 'Enter'") && posSource.includes('onClick={openPayment}'));
  check('POS keyboard shortcut guide covers Enter, arrow selection, and quantity edits without F4 payment guidance', appShellSource.includes('use ↑/↓ then Enter when several products match') && !appShellSource.includes('F4') && appShellSource.includes('After editing a cart quantity or price, Enter returns to product search'));
  check('POS history exposes persisted offline-sync stock conflicts for review', posSource.includes('data-testid="offline-sync-review"') && posSource.includes('Stock conflict - review') && posSource.includes('s.sync_warnings.map'));
  check('Tailscale Serve status remains read-only and detects whether this server is already proxied', tailscaleSource.includes("exec(['serve', 'status', '--json']") && tailscaleSource.includes("match(new RegExp(`:${port}/?$`))") && tailscaleSource.includes('return { supported: true, active: !!host') && !tailscaleSource.includes("exec(['serve', '--bg'"));
  check('nearby and remote offline guidance requires secure cached app access and distinguishes live-server modules', networkUiSource.includes('Use this HTTPS link for both nearby tills on the same Tailscale network and remote devices') && networkUiSource.includes('Plain HTTP LAN/IP links cannot reliably reopen from cache') && appShellSource.includes('current step:'));
  check('offline app cache is verified before activation and never caches API data', serviceWorkerSource.includes('if (!result.ready) throw new Error') && serviceWorkerSource.includes('pm-offline-app-status') && serviceWorkerSource.includes("if (url.pathname.startsWith('/api/')) return;"));
  check('Purchases import separates matched, new and unmatched rows, validates complete new-product details, and preserves receipt flow',
    purchasesSource.includes('onClick={() => { setStartImport(true); setCreateOpen(true); }}')
      && purchasesSource.includes('Drop an invoice or purchase file here, or click to choose')
      && purchasesSource.includes('Close</Button>')
      && purchasesSource.includes('Add {importPreview.length} item(s) to purchase')
      && purchasesSource.includes('await import(\'@/lib/bulkImport\')')
      && purchasesSource.includes('Items already in the system')
      && purchasesSource.includes('New products on receipt')
      && purchasesSource.includes('Items not in the system')
      && purchasesSource.includes('filteredMatchedRows.slice(0, 300)')
      && purchasesSource.includes('filteredUnmatchedRows.slice(0, unmatchedLimit)')
      && purchasesSource.includes('purchaseImportRowMatchesFilter')
      && purchasesSource.includes('aria-label="Clear import row filter"')
      && purchasesSource.includes('matchedRows.length}</span>')
      && purchasesSource.includes('unmatchedRows.length}</span>')
      && purchasesSource.includes('Complete row')
      && purchasesSource.includes('importFile.name')
      && purchasesSource.includes('setImportTab(\'matched\')')
      && purchasesSource.includes('matchImportProduct(rowIndex, product)')
      && purchasesSource.includes("import { ProductModal } from '@/components/Products'")
      && purchasesSource.includes('Add new product to Products')
      && purchasesSource.includes('Add to Products')
      && purchasesSource.includes('no stock is added until you receive the purchase')
      && productsSource.includes("localDb.from('products').insert(payload).select('*').single()")
      && !purchasesSource.includes('Add in Products &amp; Stock')
      && purchasesSource.includes('Your file stays on this computer')
      && purchasesSource.includes('void downloadPurchaseImportTemplate()')
      && purchasesSource.includes('Select label="Received quantity unit"')
      && purchasesSource.includes('configuredPurchaseImportUnitChoices(correctionProduct)')
      && purchasesSource.includes('Purchase pack')
      && purchasesSource.includes('autoFocus />')
      && purchasesSource.includes('defaultPurchaseImportUnit(rowMatch.product, unitName)')
      && purchasesSource.includes('setImportDrafts(resolvedRecords)')
      && !purchasesSource.includes('Input label="Received unit"')
      && purchasesSource.includes('appendPurchaseImportLines(retained, importPreview, seq.current)')
      && purchasesSource.includes('Receive entire delivery</strong>')
      && purchasesSource.indexOf('Drop an invoice or purchase file here, or click to choose') < purchasesSource.indexOf('Download the Excel template')
      && !purchasesHeaderSource.includes('Excel template')
      && !purchasesHeaderSource.includes('downloadPurchaseImportTemplate')
      && bulkImportSource.includes('export async function parsePurchaseItemFile')
      && bulkImportSource.includes("['jpg', 'jpeg', 'png', 'webp']")
      && bulkImportSource.includes("'product code (optional)': 'product_code'")
      && bulkImportSource.includes("'cost per unit': 'unit_cost'")
      && bulkImportSource.includes('preserveRowsWithoutRequiredField: true')
      && bulkImportSource.includes('strictNumbers: true')
      && fs.existsSync(path.join(ROOT, 'public', 'ocr', 'lang', 'eng.traineddata')));
  check('purchase import exposes PDF extraction and a dismissible one-row-at-a-time correction popup', purchasePdfSource.includes('export function parsePurchasePdfRows') && bulkImportSource.includes('parsePurchasePdfRows(layout)') && purchasesSource.includes('Complete purchase row') && purchasesSource.includes('Apply correction') && purchasesSource.includes('supplierConfirmed') && purchasesSource.includes('skipImportRow') && purchasesSource.includes('onClose={() => { if (manualCorrectionRowIndex !== null)') && purchasesSource.includes('onClick={closeImport}>Close</Button>'));
  check('purchase import setup collapses accessibly without hiding status or item counts and keeps drafts independently collapsible',
    purchasesSource.includes('aria-controls="purchase-import-setup"')
      && purchasesSource.includes('aria-expanded={importSetupExpanded}')
      && purchasesSource.includes('setImportSetupExpanded(false)')
      && purchasesSource.includes('aria-controls="saved-purchase-import-list"')
      && purchasesSource.includes('aria-expanded={savedImportExpanded}')
      && purchasesSource.indexOf('role={supplierConfirmed ?') < purchasesSource.indexOf('aria-label="Import setup"')
      && purchasesSource.indexOf('aria-label="Import setup"') < purchasesSource.indexOf('Items already in the system'));
  check('purchase import posts one whole delivery and blocks per-row receipts in the UI and backend',
    purchasesSource.includes('Receive entire delivery')
      && !purchasesSource.includes('import-receive-row-')
      && purchasesSource.includes('p_import_row_indices: rowIndexes')
      && purchasesSource.includes('p_import_receive_all: true')
      && purchasesSource.includes('receivedImportRows')
      && centralServerSource.includes('Imported rows must be received together as one complete delivery.')
      && centralServerSource.includes('Receive every row in the saved import together as one delivery.')
      && centralServerSource.includes("audit(auth, 'purchase_import_draft_received'"));
  const addImportedLinesSource = purchasesSource.slice(purchasesSource.indexOf('const addImportedLines ='), purchasesSource.indexOf('const closeImport ='));
  check('applying import lines saves a purchase draft and opens receiving only by explicit action',
    addImportedLinesSource.includes('saveImportProgress(validation, { formLines: appended.lines, importedToPurchase: true, notifySuccess: false })')
      && addImportedLinesSource.includes('onClose()')
      && purchasesSource.includes('onClick={() => void resumeImportDraft(draft.id, true)}>Receive stock</Button>')
      && purchasesSource.includes('resumeImportDraft(draft.id, true)')
      && addImportedLinesSource.includes('No stock or accounting changed.'));
  check('bulk receipt payment choices are saved without posting and flow into the atomic purchase RPC',
    purchasesSource.includes('value={importReceiptPaymentMode}')
      && purchasesSource.includes('option value="fully_paid"')
      && purchasesSource.includes('option value="partial"')
      && purchasesSource.includes('receipt_payment_mode: importReceiptPaymentMode')
      && purchasesSource.includes('p_paid: paidAmount')
      && purchasesSource.includes('p_payment_method: importReceiptPaymentMethod'));
  check('import and receipt dialogs are mutually exclusive and the whole-delivery action opens visible payment choices',
    purchasesSource.includes('open={!importReceiptRequest}')
      && !purchasesSource.includes('productCreateRow')
      && purchasesSource.includes('onClick={() => openImportReceipt()}')
      && purchasesSource.includes('title="Receive imported delivery?"')
      && purchasesSource.includes('data-testid="bulk-import-receipt-payment"')
      && purchasesSource.includes('data-testid="import-receipt-partial-paid"')
      && purchasesSource.includes('data-testid="import-receipt-payment-method"')
      && purchasesSource.includes('data-testid="import-receipt-confirm"')
      && purchasesSource.includes('data-testid="purchase-payment-management"')
      && purchasesSource.includes('Manage payment & edit lines')
      && purchasesSource.includes('Canceling this dialog records no receipt or payment.'));
  check('purchase import saves row corrections with feedback and restores durable drafts without duplicate posting', purchasesSource.includes('Apply correction &amp; save row')
    && purchasesSource.includes('corrected and saved')
    && purchasesSource.includes('Save import progress')
    && purchasesSource.includes('purchaseImportDrafts.save')
    && purchasesSource.includes('fileFromDataUrl(saved)')
    && purchasesSource.includes('imported_to_purchase')
    && purchasesSource.includes('setImportOpen(!openPurchaseDraft)')
    && purchasesSource.includes('p_import_draft_ids: purchaseImportDraftIds')
    && centralServerSource.includes("table === 'purchase_import_drafts'") && centralServerSource.includes('purchase_import_draft_saved')
    && centralServerSource.includes('has already been received and cannot be resumed')
    && centralServerSource.includes('Confirm the supplier selected for this purchase import before receiving stock'));
  check('purchase imports detect, confirm or add suppliers while preserving accounting flow', purchasesSource.includes('detectPurchaseSupplier(supplierSourceText, records, supplierList)')
    && purchasesSource.includes('Confirm supplier')
    && purchasesSource.includes('Add supplier')
    && purchasesSource.includes('compact')
    && purchasesSource.includes('Supplier confirmed')
    && purchasesSource.includes('purchase_import_draft_ids')
    && suppliersSource.includes('Enter a valid supplier email address.')
    && purchasesSource.includes('showBalance={false}'));
  check('new purchase products can be added from unmatched rows without posting stock, then linked to the purchase row', purchasesSource.includes('new_product_key') && purchasesSource.includes('new_product_rows') && purchasesSource.includes("import { ProductModal } from '@/components/Products'") && purchasesSource.includes('Add to Products') && purchasesSource.includes('matchImportProduct(rowIndex, product)') && purchasesSource.includes('no stock is added until you receive the purchase') && purchasesSource.includes('setProdList((current) => [...current.filter((item) => item.id !== product.id), product].sort'));
  check('product and supplier imports preserve incomplete document rows and expose Close on preview and correction', productsSource.includes('Complete product row') && productsSource.includes('Save row') && suppliersSource.includes('Complete supplier row') && suppliersSource.includes('Save row') && productsSource.includes('parsed.some((row, index) => !isDup(row) && !!rowIssue(row, index))') && suppliersSource.includes('parsed.some((row) => !!rowIssue(row))') && productsSource.includes('onClose={onClose}') && suppliersSource.includes('onClose={onClose}') && productsSource.includes('onClick={onClose}>Close</Button>') && suppliersSource.includes('onClick={onClose}>Close</Button>') && !productsSource.includes('onClose={() => {}}') && !suppliersSource.includes('onClose={() => {}}'));
  check('bulk document extraction reads Word tables and text-positioned PDF columns for non-template records', bulkImportSource.includes('mammoth.convertToHtml') && bulkImportSource.includes('parseHtmlTablesAs') && bulkImportSource.includes('parsePositionedPdfTableAs') && bulkImportSource.includes('Save this legacy Word document as .docx'));
  check('sign-in uses username and password while email is limited to account creation', authScreenSource.includes('signIn(username.trim(), password)') && authScreenSource.includes("mode === 'signup' && (") && authScreenSource.includes('Email address') && !authScreenSource.includes('recover-username') && !authScreenSource.includes('mail-setup'));
  check('product import matches the product form with optional prices and validated unit conversions', productsSource.includes('Base units per purchase unit') && productsSource.includes('Base units per selling unit') && productsSource.includes('Last cost per base unit (optional)') && productsSource.includes('Complete product row') && productBulkImport.validateProductImportRow({ ...parsedProductRows[0], sell_to_base: 0 }, productCategories, productSuppliers, productPermissions).toLowerCase().includes('selling unit') && productBulkImport.validateProductImportRow({ ...parsedProductRows[0], purchase_price: -1 }, productCategories, productSuppliers, productPermissions).includes('Last cost'));
  check('accounting statement cards expand to the available report width', accountingUiSource.includes('flex w-full min-w-0 flex-col gap-4') && accountingUiSource.includes('pm-table w-full'));
  check('accounting presents four separate workbook-linked statements with the shared report table', ['Profit and Loss', 'Cash Flows', 'Statement of Equity', 'Financial Position'].every((label) => accountingUiSource.includes(`label: '${label}'`)) && accountingUiSource.includes('<StatementLinesTable rows={plRows} />') && accountingUiSource.includes('<StatementLinesTable rows={cashFlowRows} />') && accountingUiSource.includes('<StatementLinesTable rows={equityRows} />') && accountingUiSource.includes('<StatementLinesTable rows={bsRows} />'));
  check('accounting statements merge repeated sections vertically in screens and exported formats', accountingUiSource.includes('rowSpan={sectionSpan(index)}') && exportsSource.includes('rowSpan') && exportsSource.includes("ws as any)['!merges']") && exportsSource.includes('rowspan='));
  check('letterhead placement has fine horizontal and vertical controls applied to print and PDF output', settingsUiSource.includes('Letterhead horizontal position') && settingsUiSource.includes('Letterhead vertical position') && settingsUiSource.includes('setLetterheadOffset(value, offsetY)') && letterheadSource.includes('left:${offset.x}mm;top:${offset.y}mm') && appShellSource.includes('setLetterheadOffset(settings.letterhead_offset_x_mm, settings.letterhead_offset_y_mm)'));
  check('logo removal clears legacy device storage and blocks migration of a cleared shared logo', logoShellSource.includes('legacyLogoForMigration(settings.logo_data_url, old)') && logoShellSource.includes('logoSettingValue(settings.logo_data_url)') && logoSync.legacyLogoForMigration(null, 'data:image/png;base64,ZmFrZQ==') === null);
  check('stock adjustments are controlled by a saved setting, permission checks, reasons, and stocktake register controls', centralServerSource.includes('stock_adjustments_enabled === false') && centralServerSource.includes('function adjustStockQuantity(auth, args)') && centralServerSource.includes("audit(auth, 'adjust_stock'") && settingsUiSource.includes('label="Allow controlled stock adjustments in Stocktake and POS"') && stocktakeUiSource.includes('Complete count only') && stocktakeUiSource.includes('ExportMenu baseName="stocktake-register"') && stocktakeUiSource.includes('Search stocktake records'));
  check('stocktake variance rows link to audited POS correction with separate staff/admin restrictions', stocktakeUiSource.includes('Correct in POS') && stocktakeUiSource.includes('showPOSCorrectionColumn') && stocktakeUiSource.includes("hasPermission('can_view_stocktake_variances')") && stocktakeUiSource.includes("hasPermission('can_adjust_stock_from_stocktake')") && stocktakeUiSource.includes("adminCan('admin_view_stocktake_variances')") && stocktakeUiSource.includes("adminCan('admin_adjust_stock_from_stocktake')") && typesSource.includes("key: 'can_adjust_stock_from_stocktake'") && typesSource.includes("key: 'admin_adjust_stock_from_stocktake'") && centralServerSource.includes("admin_adjust_stock_from_stocktake: 'correct stocktake variances from POS'") && centralServerSource.includes("'can_adjust_stock_from_stocktake'") && stocktakeUiSource.includes('stocktakeItemRevision') && posSource.includes('setLinkedStocktakeAdjustment(stocktakeAdjustment)') && posSource.includes('Back to count') && centralServerSource.includes('stocktake_baseline') && centralServerSource.includes('system_qty: newSystemQty') && appSource.includes('stocktakeAdjustment={stocktakePOSAdjustment}') && appSource.includes('onReturnToStocktake={returnToStocktake}') && appSource.includes('resumeStocktakeId={resumeStocktakeId}'));
  check('Accounting distinguishes exactly four linked statements from separate supporting records', accountingUiSource.includes('Linked financial statements') && accountingUiSource.includes('Other accounting records') && accountingUiSource.includes('None — show linked statements') && (accountingUiSource.match(/label: '(?:Profit and Loss|Cash Flows|Statement of Equity|Financial Position)'/g) || []).length === 4 && !accountingUiSource.includes("id: 'trial', label: 'Trial balance'"));
  check('letterhead header templates render without generated underline rules in PDF or HTML', !letterheadSource.includes('doc.line(M, ruleY') && !letterheadSource.includes('border-bottom:2px solid') && !letterheadSource.includes('border-bottom:3px double') && letterheadSource.includes('headerBottom'));
  check('Product Stock keeps sale-unit and tracking controls restricted to authorized admins', productsSource.includes("profile?.role === 'admin' && adminCan('admin_settings')") && (productsSource.match(/<Checkbox label="Restrict sales to/g) || []).length === 2 && productsSource.includes('Checkbox label="Track batch / lot number"') && productsSource.includes('Checkbox label="Track expiry date"') && productsSource.includes('Checkbox label="Track manufacturing date"') && productsSource.includes('disabled={!canConfigureSaleUnits}') && productsSource.includes("restrict_small_unit_sales: false") && productsSource.includes("restrict_to_small_unit_sales: false") && centralServerSource.includes("restrictionFields.some((field) => (oldRow?.[field] === true) !== (data[field] === true)) && !adminCan(auth, 'admin_settings')"));
  check('Settings saves shared date and abbreviation preferences and applies them to app and report dates', settingsUiSource.includes("label=\"Date format\"") && settingsUiSource.includes("date_format: s.date_format || 'dd MMM yyyy'") && settingsUiSource.includes('use_abbreviations: s.use_abbreviations !== false') && settingsUiSource.includes('label="Use abbreviations"') && authSource.includes('setDisplayPreferences(data?.date_format, data?.use_abbreviations)') && localDbSource.includes('formatDisplayDate(date)') && exportsSource.includes('formatDisplayDate(d)') && displayPreferencesSource.includes('export function displayLabel'));
  check('Use-abbreviations preference changes visible POS, Product Stock, and report labels', posSource.includes("displayLabel('Prescription', 'Rx')") && posSource.includes("displayLabel('Quantity', 'Qty')") && productsSource.includes("displayLabel('Prescription', 'Rx')") && reportsUiSource.includes("displayLabel('quantity', 'qty')"));
  check('shared checkbox toggles only from its control or label text, not helper text or row whitespace', sharedCheckboxSource.includes('const id = useId()') && sharedCheckboxSource.includes('<input id={id} type="checkbox"') && sharedCheckboxSource.includes('<label htmlFor={id}') && sharedCheckboxSource.includes('{description && <div') && !sharedCheckboxSource.includes('<label className={cx(\'flex items-start gap-3'));
  check('App shell exposes fullscreen toggle, tracks browser exit, and documents its shortcut', appShellSource.includes('requestFullscreen()') && appShellSource.includes('exitFullscreen()') && appShellSource.includes("addEventListener('fullscreenchange'") && appShellSource.includes('Ctrl+Alt+F') && appShellSource.includes('Expand to full screen'));
  check('shared modal form layout tightens padding, prevents grid overflow, and expands in fullscreen', modalSource.includes('pm-modal-content') && modalSource.includes('pm-modal-panel') && appCssSource.includes('.pm-modal-content .grid > * { min-width: 0; }') && appCssSource.includes('html:fullscreen [role="dialog"] .pm-modal-panel'));
  const tailscalePanelSource = networkUiSource.split('export function TailscalePanel')[1] || '';
  const tailscaleUiChecks = {
    officialClientOnly: tailscalePanelSource.includes("cannot change this device's account or connection. To sign out, use the official Tailscale client on the main computer"),
    refreshing: tailscalePanelSource.includes('Refreshing Tailscale status…'),
    refreshed: tailscalePanelSource.includes('Tailscale status refreshed.'),
    refreshError: tailscalePanelSource.includes('Could not refresh Tailscale status.'),
    disconnectWarning: tailscalePanelSource.includes('Changing its account in the official client can disconnect this page'),
    accountPage: tailscalePanelSource.includes('href="https://login.tailscale.com/admin/machines"'),
    accountLink: tailscalePanelSource.includes('Open Tailscale sign-in / account page'),
    noLocalSignIn: tailscalePanelSource.includes('it does not sign this Windows computer into Tailscale'),
    refreshInstructions: tailscalePanelSource.includes('then return here and select <strong>Refresh</strong>'),
    noAccountMutation: !tailscalePanelSource.includes('tailscaleAction'),
    noSwitchAction: !tailscalePanelSource.includes('Switch Tailscale account'),
    noSignOutAction: !tailscalePanelSource.includes('Sign out of Tailscale'),
    noConnectAction: !tailscalePanelSource.includes('>Connect</Button>'),
    noSignInAction: !tailscalePanelSource.includes('Sign in to Tailscale'),
    localLinksPermission: settingsUiSource.includes("adminCan('admin_network') && <CollapsibleSection id=\"settings-network-local-links\"") && settingsUiSource.includes('<ConnectDevicesCard />'),
    tailscalePermission: settingsUiSource.includes("(adminCan('admin_network') || localTailscaleAccess) && <CollapsibleSection id=\"settings-network-tailscale\"") && settingsUiSource.includes('<TailscalePanel />'),
    deviceAccessPermission: settingsUiSource.includes("adminCan('admin_device_access') && <CollapsibleSection id=\"settings-network-device-access\"") && settingsUiSource.includes('<DeviceAccessCard />'),
    peerTestPermission: centralServerSource.includes('canTest: !!manager || local'),
  };
  check('Tailscale UI routes account and connection changes to the official client and warns when remote changes may disconnect this session',
    Object.values(tailscaleUiChecks).every(Boolean), tailscaleUiChecks);
  check('stocktake report includes all product lines, both price bases, explicit no-differences wording, and start-date filtering', reportsUiSource.includes('buildStocktakeReportRows(stocktakeLabels, items)') && reportsUiSource.includes('product:products(name, base_unit, purchase_price, sell_price, sell_to_base)') && reportsUiSource.includes('No differences found across') && reportsUiSource.includes("x.gte('created_at', dayStartIso(range.from)).lte('created_at', dayEndIso(range.to))"));
  check('stocktake detail/export includes buying and selling values with selling prices converted per base unit', stocktakeUiSource.includes('stocktakePriceValues(v, p?.purchase_price, p?.sell_price, p?.sell_to_base)') && stocktakeUiSource.includes('Difference at buying cost (UGX)') && stocktakeUiSource.includes('Difference at selling price (UGX)') && stocktakeUiSource.includes('financial.buyVarianceValue') && stocktakeUiSource.includes('No differences found among'));
  check('Windows firewall permits the directly connected subnet and Tailscale on TCP 4174', firewallSetupSource.includes("'LocalSubnet'") && firewallSetupSource.includes("'100.64.0.0/10'") && !firewallSetupSource.includes("'192.168.0.0/16'") && firewallSetupSource.includes('-LocalPort 4174') && firewallSetupSource.includes('Get-NetFirewallAddressFilter'));
  check('firewall repair requires admin and applies an idempotent, verified LocalSubnet/Tailscale rule', firewallSetupSource.includes('IsInRole') && firewallSetupSource.includes('Administrator permission is required') && firewallSetupSource.includes('Remove-NetFirewallRule') && firewallSetupSource.includes('Compare-Object'));
  const networkRepairSource = fs.readFileSync(path.join(ROOT, 'SETUP_LOCAL_NETWORK.cmd'), 'utf8');
  check('nearby-device firewall has a standalone UAC repair command', networkRepairSource.includes('Start-Process') && networkRepairSource.includes('RunAs') && networkRepairSource.includes('scripts\\setup-firewall.ps1'));
  check('installer uses the shared firewall repair script', installerSource.includes('scripts\\setup-firewall.ps1') && installerSource.includes('SETUP_LOCAL_NETWORK.cmd'));
  check('Windows installer creates only the Desktop shortcut and removes its old pinned taskbar link', installerSource.includes('New-PharmacyShortcut $desktopShortcut') && installerSource.includes('Remove-Item -LiteralPath $taskbarShortcut -Force') && !installerSource.includes('New-PharmacyShortcut $taskbarShortcut') && !installerSource.includes('InvokeVerb'));
  const refreshSource = fs.readFileSync(path.join(ROOT, 'APPLY_REFRESH_TO_EXISTING_INSTALL.ps1'), 'utf8');
  check('safe refresh removes only Pharmacy Manager pinned taskbar shortcut', refreshSource.includes('User Pinned\\TaskBar\\Pharmacy Manager.lnk') && refreshSource.includes('Remove-Item -LiteralPath $TaskbarShortcutPath -Force'));
  console.log('EFRIS sandbox request construction');
  const keyPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKeyPem = keyPair.privateKey.export({ type: 'pkcs1', format: 'pem' });
  const forgePrivateKey = forge.pki.privateKeyFromPem(privateKeyPem.toString());
  const aesKey = Buffer.from('0123456789abcdef');
  const efrisSettings = { tin: 'TIN-TEST', efris_device_no: 'DEVICE-TEST', efris_device_mac: 'AA:BB:CC:DD:EE:FF', efris_taxpayer_id: 'TAXPAYER-TEST' };
  const invoice = { summary: { grossAmount: '1180.00' }, goodsDetails: [{ itemCode: 'ITEM-TEST' }] };
  const envelope = buildEncryptedEnvelope(invoice, 'T109', efrisSettings, forgePrivateKey, aesKey);
  const decipher = crypto.createDecipheriv('aes-128-ecb', aesKey, null);
  const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.data.content, 'base64')), decipher.final()]).toString('utf8');
  check('EFRIS T109 content encrypts and decrypts with the configured AES key', JSON.stringify(JSON.parse(plaintext)) === JSON.stringify(invoice));
  check('EFRIS encrypted content signature verifies with the matching RSA public key', crypto.verify('RSA-SHA1', Buffer.from(envelope.data.content, 'utf8'), keyPair.publicKey, Buffer.from(envelope.data.signature, 'base64')));
  check('EFRIS global information uses the URA-registered device MAC', buildGlobalInfo('T109', efrisSettings).deviceMAC === 'AABBCCDDEEFF');
  let badMacRejected = false;
  try { buildGlobalInfo('T109', { ...efrisSettings, efris_device_mac: '' }); } catch { badMacRejected = true; }
  check('EFRIS global information refuses an unregistered/invalid device MAC', badMacRejected);
  if (process.platform === 'win32') {
    const savedLocalAppData = process.env.LOCALAPPDATA;
    const testLocalAppData = path.join(DATA, 'efris-local-appdata');
    const pfxPath = path.join(DATA, 'efris-selftest.pfx');
    try {
      const certificate = forge.pki.createCertificate();
      certificate.publicKey = forge.pki.publicKeyFromPem(keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString());
      certificate.serialNumber = '01';
      certificate.validity.notBefore = new Date(Date.now() - 60_000);
      certificate.validity.notAfter = new Date(Date.now() + 60_000);
      certificate.setSubject([{ name: 'commonName', value: 'Pharmacy Manager self-test' }]);
      certificate.setIssuer(certificate.subject.attributes);
      certificate.sign(forgePrivateKey, forge.md.sha256.create());
      const pfx = forge.pkcs12.toPkcs12Asn1(forgePrivateKey, certificate, 'ephemeral-self-test-password', { algorithm: '3des' });
      fs.writeFileSync(pfxPath, forge.asn1.toDer(pfx).getBytes(), 'binary');
      process.env.LOCALAPPDATA = testLocalAppData;
      const first = configureEfrisCredentials({ pfxPath, password: 'ephemeral-self-test-password' });
      const replacement = configureEfrisCredentials({ pfxPath, password: 'ephemeral-self-test-password' });
      const stored = efrisCredentialStatus();
      check('Windows DPAPI stores and reopens a matching temporary test certificate', first.configured && replacement.configured && stored.configured && /^[A-F0-9]{40}$/.test(stored.certificateThumbprint || ''));
    } catch (error) {
      check('Windows DPAPI stores and reopens a matching temporary test certificate', false, error.message);
    }
    try {
      const glovo = configureGlovoCredentials({ apiKey: 'ephemeral-glovo-test-key', apiSecret: 'ephemeral-glovo-test-secret', environment: 'sandbox' });
      const glovoStored = glovoCredentialStatus();
      const glovoFile = fs.readFileSync(path.join(testLocalAppData, 'Pharmacy Manager', 'glovo-business.json'), 'utf8');
      check('Glovo setup protects temporary API credentials with Windows DPAPI without plaintext storage', glovo.configured && glovoStored.configured && glovoStored.environment === 'sandbox' && !glovoFile.includes('ephemeral-glovo-test-key') && !glovoFile.includes('ephemeral-glovo-test-secret'));
    } catch (error) {
      check('Glovo setup protects temporary API credentials with Windows DPAPI without plaintext storage', false, error.message);
    } finally {
      try { clearEfrisCredentials(); } catch { /* temporary test credential cleanup */ }
      try { clearGlovoCredentials(); } catch { /* temporary test credential cleanup */ }
      if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
      else process.env.LOCALAPPDATA = savedLocalAppData;
      fs.rmSync(testLocalAppData, { recursive: true, force: true });
      fs.rmSync(pfxPath, { force: true });
    }
  }
  if (process.platform === 'win32') {
    const savedLocalAppData = process.env.LOCALAPPDATA;
    try {
      process.env.LOCALAPPDATA = DATA;
      const configured = configureGlovoPartner({ environment: 'stage', storeId: 'PHARMACY-STORE', token: GLOVO_TEST_TOKEN, publicBaseUrl: 'https://orders.example.test' });
      const partnerStatus = glovoPartnerStatus();
      const file = fs.readFileSync(path.join(DATA, 'Pharmacy Manager', 'glovo-partner-pos.json'), 'utf8');
      glovoWebhookConfigured = configured.configured && partnerStatus.configured && partnerStatus.publicReachabilityVerified === false && !file.includes(GLOVO_TEST_TOKEN);
      check('Glovo Partner webhook token is DPAPI protected and public reachability is never assumed', glovoWebhookConfigured);
    } catch (error) {
      check('Glovo Partner webhook token is DPAPI protected and public reachability is never assumed', false, error.message);
    } finally {
      if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
      else process.env.LOCALAPPDATA = savedLocalAppData;
    }
  }
  const legacyRecoveryCredential = path.join(DATA, 'Pharmacy Manager', 'account-recovery-email.json');
  fs.mkdirSync(path.dirname(legacyRecoveryCredential), { recursive: true });
  fs.writeFileSync(legacyRecoveryCredential, '{"retired":"credential"}');
  const legacyRecoveryCodes = path.join(DATA, 'account-recovery-codes.json');
  fs.writeFileSync(legacyRecoveryCodes, '{"retired":"codes"}');
  await start();
  check('server startup removes only the retired Gmail credential and email-reset codes', !fs.existsSync(legacyRecoveryCredential) && !fs.existsSync(legacyRecoveryCodes));
  check('server startup purges retired security queue and integrity files', !fs.existsSync(path.join(DATA, 'security')));

  console.log('Setup & sign-in');
  const healthCheck = await call('/api/health');
  check('local health endpoint confirms this is the Pharmacy Manager API without requiring internet', healthCheck.status === 200 && healthCheck.body.ok === true && healthCheck.body.storage === 'central-local-json');
  const initialBusinessStatus = (await call('/api/auth/status')).body;
  check('setup not complete on empty database', initialBusinessStatus.setupComplete === false);
  check('server shares its authoritative business date and configured timezone with clients', /^\d{4}-\d{2}-\d{2}$/.test(initialBusinessStatus.businessDate || '') && initialBusinessStatus.businessTimeZone === 'Africa/Kampala');
  check('authentication status does not expose Gmail recovery configuration', !('recoveryEmailConfigured' in initialBusinessStatus) && !('canConfigureRecoveryEmail' in initialBusinessStatus));
  const adminLogin = (await call('/api/auth/signup', { email: 'owner@pharmacy.ug', username: 'owner', password: 'owner123', fullName: 'Owner' })).body;
  check('first-time setup creates administrator', !!adminLogin.token, adminLogin);
  check('setup remains closed once a user account exists', (await call('/api/auth/status')).body.setupComplete === true);
  const A = session(adminLogin);
  await stop();
  const databaseFile = path.join(DATA, 'pharmacy-manager.json');
  const legacyDatabase = JSON.parse(fs.readFileSync(databaseFile, 'utf8'));
  const settingsRecord = legacyDatabase.records.find((record) => record.table === 'settings' && record.id === 1);
  if (!settingsRecord) throw new Error('Self-test could not find the seeded settings record.');
  settingsRecord.data.security_notifications_enabled = true;
  const protectedRecordsBeforeMigration = legacyDatabase.records.filter((record) => record.table !== 'settings').sort((a, b) => a.key.localeCompare(b.key));
  fs.writeFileSync(databaseFile, JSON.stringify(legacyDatabase));
  await start();
  const migratedDatabase = JSON.parse(fs.readFileSync(databaseFile, 'utf8'));
  const migratedSettings = migratedDatabase.records.find((record) => record.table === 'settings' && record.id === 1)?.data;
  const protectedRecordsAfterMigration = migratedDatabase.records.filter((record) => record.table !== 'settings').sort((a, b) => a.key.localeCompare(b.key));
  const changedProtectedKeys = protectedRecordsBeforeMigration.filter((before) => {
    const after = protectedRecordsAfterMigration.find((record) => record.key === before.key);
    return !after || JSON.stringify(after) !== JSON.stringify(before);
  }).map((record) => record.key);
  const missingProtectedKeys = protectedRecordsBeforeMigration.filter((before) => !protectedRecordsAfterMigration.some((after) => after.key === before.key)).map((record) => record.key);
  const addedProtectedKeys = protectedRecordsAfterMigration.filter((after) => !protectedRecordsBeforeMigration.some((before) => before.key === after.key)).map((record) => record.key);
  check('startup migration removes the retired monitoring setting and preserves business, audit and auth records',
    !Object.prototype.hasOwnProperty.call(migratedSettings || {}, 'security_notifications_enabled')
      && changedProtectedKeys.length === 0
      && missingProtectedKeys.length === 0, {
        retiredSettingPresent: Object.prototype.hasOwnProperty.call(migratedSettings || {}, 'security_notifications_enabled'),
        changedProtectedKeys,
        missingProtectedKeys,
        addedProtectedKeys,
      });
  check('retired security-monitoring setting cannot be written back through the data API',
    !!(await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { security_notifications_enabled: true } })).error);
  const durablePurchaseImportState = {
    rows: [{ id: 'line-7', name: 'Phenytoin Injection', batch_no: 'RS25384', expiry_date: '2029-02-28', unit: 'Amp', quantity: 20, unit_cost: 4200, sell_price: 7000, min_stock: 5 }],
    matched_rows: [0],
    unmatched_rows: [],
    matched_product_ids: { 0: 'product-test-id' },
    errors: [],
    preview: [{ id: 21, product_id: 'product-test-id', unit: 'purchase', batch_no: 'RS25384', expiry_date: '2029-02-28', quantity: 20, unit_cost: 4200, sell_price: 7000, min_stock: 5 }],
    tab: 'matched',
    line_sequence: 22,
    supplier_id: '',
    supplier_confirmed: false,
    imported_to_purchase: false,
    purchase_import_draft_ids: [],
    form: { invoice: '', paid: '', method: 'cash', notes: '', lines: [{ id: 1, product_id: null }] },
  };
  const draftSave = await call('/api/purchase-import-drafts', { draft: {
    title: 'R98 draft persistence test',
    source_name: 'purchase.csv',
    source_type: 'text/csv',
    source_size: 4,
    source_last_modified: 1234,
    source_data_url: 'data:text/csv;base64,Uk93MQ==',
    state: durablePurchaseImportState,
  } }, A);
  durablePurchaseImportDraftId = draftSave.body.draft?.id || '';
  check('purchase import progress can be saved without posting purchase, stock, supplier balance or accounting', draftSave.status === 200
    && !!durablePurchaseImportDraftId
    && (await select(A, 'purchases')).length === 0
    && (await select(A, 'batches')).length === 0
    && (await select(A, 'stock_ledger')).length === 0
    && (await select(A, 'journal_entries')).length === 0
    && (await select(A, 'supplier_payments')).length === 0, draftSave.body);
  const draftList = await call('/api/purchase-import-drafts', undefined, A);
  const draftRead = await call(`/api/purchase-import-drafts?id=${encodeURIComponent(durablePurchaseImportDraftId)}`, undefined, A);
  check('saved import progress list is owner-scoped and hides the embedded invoice while full resume restores exact rows and IDs', draftList.status === 200
    && draftList.body.drafts?.[0]?.status === 'open'
    && !('source_data_url' in draftList.body.drafts[0])
    && draftRead.status === 200
    && JSON.stringify(draftRead.body.draft.state) === JSON.stringify(durablePurchaseImportState)
    && draftRead.body.draft.source_data_url === 'data:text/csv;base64,Uk93MQ==');
  denied('purchase import drafts cannot be changed through the generic data API', await q(A, { table: 'purchase_import_drafts', action: 'insert', payload: [{ id: 'bypass', owner_id: adminLogin.user.id }] }), /import progress controls/i);
  const removedGmailSetup = await call('/api/auth/recovery-email/configure', { email: 'recovery@gmail.com', appPassword: 'abcdefghijklmnop' }, A);
  check('Gmail recovery API endpoints are removed', removedGmailSetup.status === 404, removedGmailSetup);
  const removedUsernameRecovery = await call('/api/auth/recover-username', { email: 'owner@pharmacy.ug' }, A);
  check('username recovery endpoint is removed', removedUsernameRecovery.status === 404, removedUsernameRecovery);
  const removedEmailResetRequest = await call('/api/auth/request-password-reset', { email: 'owner@pharmacy.ug' }, A);
  check('email password-reset endpoint is removed', removedEmailResetRequest.status === 404, removedEmailResetRequest);
  const removedEmailReset = await call('/api/auth/reset-password', { email: 'owner@pharmacy.ug', code: '00000000', newPassword: 'owner456' }, A);
  check('email reset endpoint is removed', removedEmailReset.status === 404, removedEmailReset);
  const removedSecurityStatus = await call('/api/security/status', undefined, A);
  const removedSecurityEvents = await call('/api/security/events', undefined, A);
  check('security monitoring status and event APIs are removed', removedSecurityStatus.status === 404 && removedSecurityEvents.status === 404);
  check('API requests without a stable browser identity are rejected', (await call('/api/auth/status', undefined, { 'X-Pharmacy-Device-ID': '' })).status === 400);
  check('second setup is refused', (await call('/api/auth/signup', { email: 'x@y.ug', password: 'secret1' })).status === 400);
  check('username and password sign-in succeeds', !!(await call('/api/auth/signin', { username: 'owner', password: 'owner123' })).body.token);
  check('email is no longer accepted as a sign-in identifier', (await call('/api/auth/signin', { email: 'owner@pharmacy.ug', password: 'owner123' })).status === 400);
  check('wrong password refused', (await call('/api/auth/signin', { username: 'owner', password: 'nope' })).status === 400);
  check('failed authentication and normal startup do not recreate monitoring data', !fs.existsSync(path.join(DATA, 'security')));
  check('data requires sign-in', (await call('/api/query', { table: 'products' })).status === 401);
  const till1 = await rpc(A, 'register_till', { p_till_id: 'till-test-device-0001' });
  const till1Again = await rpc(A, 'register_till', { p_till_id: 'till-test-device-0001' });
  const till2 = await rpc(A, 'register_till', { p_till_id: 'till-test-device-0002' });
  check('connected tills register once and count across devices', till1.data?.count === 1 && till1Again.data?.count === 1 && till2.data?.count === 2, { till1, till1Again, till2 });
  check('till registration records cannot be read through the generic data API', (await select(A, 'till_devices')).length === 0);
  const settings = (await q(A, { table: 'settings', single: 'single' })).data;
  check('default settings seeded (UGX, prescription check on)', settings?.currency === 'UGX' && settings.require_prescription_ref === true);
  const timeoutSave = await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { session_timeout_minutes: 23 } });
  const timeoutPersisted = (await select(A, 'settings'))[0]?.session_timeout_minutes;
  const timeoutRestore = await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { session_timeout_minutes: 15 } });
  check('edited automatic sign-out timeout persists and can be restored independently of its collapsed UI', !timeoutSave.error && timeoutPersisted === 23 && !timeoutRestore.error);
  const efrisStatus = (await call('/api/efris/status', undefined, A)).body;
  check('EFRIS status is sandbox-only and disabled until a local DPAPI certificate is configured', efrisStatus.sandboxOnly === true && efrisStatus.transmissionEnabled === false && efrisStatus.secureCredentialStore === (process.platform === 'win32' ? 'windows-dpapi-current-user' : 'unsupported'));
  check('EFRIS certificate setup refuses requests without a same-origin localhost request', (await call('/api/efris/configure', { pfxPath: 'C:\\fake.pfx', password: 'not-a-real-password' }, A)).status === 403);
  check('manual EFRIS action refuses unknown sale without transmission', (await call('/api/efris/send', { saleId: 'not-a-sale' }, A)).status === 404);
  ok('EFRIS automatic preference can be selected', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { efris_mode: 'automatic' } }));
  check('EFRIS only allows submission of explicitly selected invoices', (await call('/api/efris/status', undefined, A)).body.mode === 'selected-only' && (await call('/api/efris/status', undefined, A)).body.transmissionEnabled === false);
  ok('restore manual EFRIS preference', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { efris_mode: 'manual' } }));
  const accounts = await select(A, 'accounts');
  check('chart of accounts includes Mobile Money and Stock Losses', accounts.some((a) => a.code === '1020') && accounts.some((a) => a.code === '5100'));
  const glovoStatusInitial = await call('/api/glovo/status', undefined, A);
  check('Glovo setup remains explicitly unverified until public HTTPS and onboarding are tested', glovoStatusInitial.status === 200 && glovoStatusInitial.body.integrationEnabled === false && glovoStatusInitial.body.webhookConfigured === glovoWebhookConfigured);
  if (glovoWebhookConfigured) {
    const payload = { order_id: '12345', store_id: 'PHARMACY-STORE', order_code: 'TEST123', order_time: '2026-11-07 10:00:00', products: [{ id: 'glovo-item', name: 'Test medicine', quantity: 1, price: 100 }] };
    const sendWebhook = async (authorization, body = payload) => {
      const response = await fetch(`${BASE}/glovo/orders/dispatched`, { method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json().catch(() => ({})) };
    };
    check('Glovo webhook rejects missing and invalid shared tokens', (await sendWebhook('')).status === 401 && (await sendWebhook('wrong-token')).status === 401);
    check('Glovo webhook persists a valid dispatch and acknowledges with HTTP 200', (await sendWebhook(GLOVO_TEST_TOKEN)).status === 200);
    check('Glovo webhook retries are idempotent by store and order ID', (await sendWebhook(GLOVO_TEST_TOKEN)).status === 200 && (await select(A, 'glovo_orders')).length === 1);
    check('Glovo webhook rejects a different store ID', (await sendWebhook(GLOVO_TEST_TOKEN, { ...payload, store_id: 'OTHER-STORE' })).status === 400);
  } else {
    check('Unconfigured Glovo webhook refuses dispatches instead of accepting and losing orders', (await call('/glovo/orders/dispatched', { order_id: '12345', store_id: 'PHARMACY-STORE', products: [{ name: 'Test' }] })).status === 503);
  }

  console.log('\nStaff & restrictions');
  ok('create dispenser', await rpc(A, 'admin_create_staff', { p_email: 'disp@pharmacy.ug', p_username: 'shopper1', p_password: 'disp123', p_full_name: 'Dispenser', p_role: 'dispenser' }));
  const dLogin = (await call('/api/auth/signin', { username: 'shopper1', password: 'disp123' })).body;
  const D = session(dLogin);
  const dId = dLogin.user.id;
  check('staff accounts can use their assigned username and expose it in the account profile', dLogin.user.username === 'shopper1' && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: dId }]))[0]?.username === 'shopper1');
  const archivePermissionCustomer = (await q(A, { table: 'customers', action: 'insert', payload: { name: 'Archive permission test customer' }, returning: true, select: '*', single: 'single' })).data;
  check('new staff archive permissions default to denied in every module', Object.values((await select(A, 'profiles', [{ op: 'eq', field: 'id', value: dId }]))[0]?.archive_permissions || {}).every((allowed) => allowed !== true));
  denied('staff cannot archive a record without the per-module permission', await rpc(D, 'archive_record', { p_table: 'customers', p_record_id: archivePermissionCustomer.id, p_module: 'customers' }), /not permitted to archive/);
  denied('staff cannot manage archive permissions', await rpc(D, 'admin_update_staff', { p_user_id: dId, p_archive_permissions: { customers: true } }), /administrator/);
  ok('main administrator grants only customer archive access', await rpc(A, 'admin_update_staff', { p_user_id: dId, p_archive_permissions: { customers: true } }));
  check('archive permission grant is stored per staff and module', (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: dId }]))[0]?.archive_permissions?.customers === true && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: dId }]))[0]?.archive_permissions?.sales !== true);
  ok('authorized staff archives a customer', await rpc(D, 'archive_record', { p_table: 'customers', p_record_id: archivePermissionCustomer.id, p_module: 'customers' }));
  check('archive stores module and actor metadata and appears only in the permitted archive view', (await select(A, 'customers', [{ op: 'eq', field: 'id', value: archivePermissionCustomer.id }]))[0]?.archive_module === 'customers'
    && (await select(A, 'audit_log')).some((entry) => entry.action === 'archive' && entry.entity_id === archivePermissionCustomer.id && entry.user_id === dId)
    && ((await rpc(D, 'list_archived_records')).data || []).some((record) => record.id === archivePermissionCustomer.id && record.module === 'customers'));
  denied('customer archive permission does not grant supplier archive access', await rpc(D, 'archive_record', { p_table: 'suppliers', p_record_id: 'not-a-supplier', p_module: 'suppliers' }), /not permitted to archive/);
  denied('generic update cannot forge archive metadata', await q(A, { table: 'customers', action: 'update', filters: [{ op: 'eq', field: 'id', value: archivePermissionCustomer.id }], payload: { archived_at: new Date().toISOString(), archive_module: 'customers' } }), /archive status can only be changed/i);
  denied('generic delete cannot physically remove a business record', await q(A, { table: 'customers', action: 'delete', filters: [{ op: 'eq', field: 'id', value: archivePermissionCustomer.id }] }), /permanent business-record deletion is disabled/i);
  denied('legacy delete RPC cannot physically remove a business record', await rpc(A, 'admin_delete_row', { p_table: 'customers', p_id: archivePermissionCustomer.id }), /permanent record deletion is disabled/i);
  check('blocked hard-delete paths leave the customer intact', !!(await select(A, 'customers', [{ op: 'eq', field: 'id', value: archivePermissionCustomer.id }]))[0]);
  ok('authorized staff restores the customer without reposting effects', await rpc(D, 'restore_archived_record', { p_table: 'customers', p_record_id: archivePermissionCustomer.id, p_module: 'customers' }));
  check('restore clears archive metadata and records a separate audit event', !(await select(A, 'customers', [{ op: 'eq', field: 'id', value: archivePermissionCustomer.id }]))[0]?.archived_at
    && (await select(A, 'audit_log')).some((entry) => entry.action === 'restore' && entry.entity_id === archivePermissionCustomer.id && entry.user_id === dId)
    && !((await rpc(D, 'list_archived_records')).data || []).some((record) => record.id === archivePermissionCustomer.id));
  ok('main administrator revokes the staff archive permission', await rpc(A, 'admin_update_staff', { p_user_id: dId, p_archive_permissions: {} }));
  denied('duplicate usernames are rejected', await rpc(A, 'admin_create_staff', { p_email: 'other@pharmacy.ug', p_username: 'shopper1', p_password: 'secret1', p_full_name: 'Other', p_role: 'dispenser' }), /username/);
  const originalStaffEmail = dLogin.user.email;
  ok('administrator can update a staff username and email', await rpc(A, 'admin_update_staff', { p_user_id: dId, p_email: 'disp.updated@pharmacy.ug', p_username: 'shopper.updated' }));
  const updatedStaffLogin = (await call('/api/auth/signin', { username: 'shopper.updated', password: 'disp123' })).body;
  check('staff login and profile use the updated username and email', updatedStaffLogin.user?.username === 'shopper.updated' && updatedStaffLogin.user?.email === 'disp.updated@pharmacy.ug' && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: dId }]))[0]?.email === 'disp.updated@pharmacy.ug');
  denied('staff email updates reject an address already used by another account', await rpc(A, 'admin_update_staff', { p_user_id: dId, p_email: adminLogin.user.email, p_username: 'shopper.updated' }), /already exists/);
  denied('staff username updates reject a username already used by another account', await rpc(A, 'admin_update_staff', { p_user_id: dId, p_email: 'disp.updated@pharmacy.ug', p_username: 'owner' }), /already in use/);
  ok('administrator can restore the staff login username and email', await rpc(A, 'admin_update_staff', { p_user_id: dId, p_email: originalStaffEmail, p_username: 'shopper1' }));
  denied('admin cannot demote themself', await rpc(A, 'admin_update_staff', { p_user_id: adminLogin.user.id, p_role: 'dispenser', p_active: true }), /own administrator/);
  ok('unrestricted dispenser can add a customer', await q(D, { table: 'customers', action: 'insert', payload: { name: 'Walk-in Test' } }));
  ok('legacy global setting cannot grant dispensers profit visibility', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { dispenser_can_view_profits: true } }));
  check('dispenser cannot read EFRIS configuration status', (await call('/api/efris/status', undefined, D)).status === 403);
  check('dispenser cannot read EFRIS candidates or Glovo orders without explicit access', (await call('/api/efris/candidates', undefined, D)).status === 403 && (await call('/api/glovo/orders', undefined, D)).status === 403 && (await select(D, 'glovo_orders')).length === 0);
  const glovoSalesReport = await call('/api/reports/glovo-sales?from=2026-11-07&to=2026-11-07', undefined, D);
  check('sales report access shows only summarized Glovo sales without order-processing permission', glovoSalesReport.status === 200 && Array.isArray(glovoSalesReport.body) && glovoSalesReport.body.every((row) => !('payload' in row) && !('store_id' in row)));
  check('Glovo sales report rejects invalid date ranges', (await call('/api/reports/glovo-sales?from=invalid&to=2026-11-07', undefined, D)).status === 400);
  ok('main administrator grants staff selected EFRIS and Glovo order access', await rpc(A, 'set_efris_visibility', { p_user_id: dId, p_visible: true }));
  ok('main administrator grants staff Glovo order processing', await rpc(A, 'set_glovo_visibility', { p_user_id: dId, p_visible: true }));
  check('granted staff can see limited EFRIS candidates and Glovo order inbox', (await call('/api/efris/candidates', undefined, D)).status === 200 && (await call('/api/glovo/orders', undefined, D)).status === 200);
  check('staff EFRIS access cannot queue automatic submissions', (await call('/api/efris/bulk', { saleIds: ['not-a-sale'], action: 'automatic' }, D)).body.error?.includes('restricted to administrators'));
  ok('main administrator revokes staff EFRIS access', await rpc(A, 'set_efris_visibility', { p_user_id: dId, p_visible: false }));
  ok('main administrator revokes staff Glovo access', await rpc(A, 'set_glovo_visibility', { p_user_id: dId, p_visible: false }));
  check('revoked staff integration access is enforced by server routes', (await call('/api/efris/candidates', undefined, D)).status === 403 && (await call('/api/glovo/orders', undefined, D)).status === 403);
  check('dispenser cannot read journal entries', (await select(D, 'journal_entries')).length === 0);
  ok('admin blocks dispenser from editing customers', await rpc(A, 'admin_update_staff', { p_user_id: dId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_edit_customers: true } }));
  denied('blocked dispenser cannot add customers', await q(D, { table: 'customers', action: 'insert', payload: { name: 'Blocked' } }), /not permitted/);
  ok('admin removes the restriction', await rpc(A, 'admin_update_staff', { p_user_id: dId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: {} }));
  denied('dispenser cannot change settings', await q(D, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { tax_rate: 50 } }), /administrator/);
  denied('self password changes cannot bypass confirmation at the API', await rpc(D, 'change_my_password', { p_current: 'disp123', p_new: 'disp456' }), /do not match/);
  ok('dispenser changes own password with confirmation', await rpc(D, 'change_my_password', { p_current: 'disp123', p_new: 'disp456', p_confirm_password: 'disp456' }));
  check('new password works', !!(await call('/api/auth/signin', { username: 'shopper1', password: 'disp456' })).body.token);

  console.log('\nMain administrator & administrator restrictions');
  const me = (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: adminLogin.user.id }]))[0];
  check('first-time setup account is the main administrator and keeps its sign-in username', me?.is_owner === true && me?.username === 'owner', me);
  const originalOwnerEmail = me.email;
  denied('staff-management RPC cannot bypass the main administrator current-password confirmation', await rpc(A, 'admin_update_staff', { p_user_id: adminLogin.user.id, p_email: 'bypass@pharmacy.ug', p_username: 'owner.bypass' }), /own sign-in details/);
  denied('main administrator account changes require the current password', await rpc(A, 'update_main_admin_account', { p_full_name: 'Owner', p_username: 'owner.changed', p_current_password: 'wrong', p_new_password: '' }), /current password/);
  denied('main administrator cannot take another user username', await rpc(A, 'update_main_admin_account', { p_full_name: 'Owner', p_username: 'shopper1', p_current_password: 'owner123', p_new_password: '' }), /already in use/);
  denied('main administrator cannot take another user email', await rpc(A, 'update_main_admin_account', { p_full_name: 'Owner', p_username: 'owner', p_email: 'disp@pharmacy.ug', p_current_password: 'owner123', p_new_password: '' }), /already exists/);
  denied('main administrator email changes require a valid email address', await rpc(A, 'update_main_admin_account', { p_full_name: 'Owner', p_username: 'owner', p_email: 'not-an-email', p_current_password: 'owner123', p_new_password: '' }), /valid email/);
  denied('non-owner administrator cannot change the main administrator credentials', await rpc(D, 'update_main_admin_account', { p_full_name: 'Attacker', p_username: 'owner', p_current_password: 'disp456', p_new_password: '' }), /main administrator/);
  denied('main administrator credentials reject an invalid username', await rpc(A, 'update_main_admin_account', { p_full_name: 'Owner', p_username: 'bad name', p_current_password: 'owner123', p_new_password: '' }), /Username/);
  denied('main administrator credentials reject a short new password', await rpc(A, 'update_main_admin_account', { p_full_name: 'Owner', p_username: 'owner', p_current_password: 'owner123', p_new_password: 'short', p_confirm_password: 'short' }), /at least 6/);
  denied('main administrator account password changes require matching confirmation', await rpc(A, 'update_main_admin_account', { p_full_name: 'Owner', p_username: 'owner', p_current_password: 'owner123', p_new_password: 'owner456', p_confirm_password: 'mismatch' }), /do not match/);
  ok('main administrator can change their name, username, email and confirmed password', await rpc(A, 'update_main_admin_account', { p_full_name: 'Owner Updated', p_username: 'owner.changed', p_email: 'owner.updated@pharmacy.ug', p_current_password: 'owner123', p_new_password: 'owner456', p_confirm_password: 'owner456' }));
  const changedOwnerLogin = (await call('/api/auth/signin', { username: 'owner.changed', password: 'owner456' })).body;
  check('changed main administrator username, email, password and profile data are updated', !!changedOwnerLogin.token && changedOwnerLogin.user?.email === 'owner.updated@pharmacy.ug' && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: adminLogin.user.id }]))[0]?.full_name === 'Owner Updated');
  const oldMainAdminLogin = await call('/api/auth/signin', { username: 'owner', password: 'owner123' });
  check('old main administrator username and password stop signing in', !oldMainAdminLogin.body.token && !!oldMainAdminLogin.body.error);
  ok('main administrator can restore their previous test credentials', await rpc(A, 'update_main_admin_account', { p_full_name: 'Owner', p_username: 'owner', p_email: originalOwnerEmail, p_current_password: 'owner456', p_new_password: 'owner123', p_confirm_password: 'owner123' }));
  check('restored main administrator credentials remain valid', !!(await call('/api/auth/signin', { username: 'owner', password: 'owner123' })).body.token);
  const staffSettingsSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Settings.tsx'), 'utf8');
  check('Main Admin and all-admin Staff settings expose the respective account editors', mainAdminSource.includes('Main administrator account') && mainAdminSource.includes('Save administrator account') && mainAdminSource.includes('Email address') && mainAdminSource.includes('updateMainAdminAccount') && staffSettingsSource.includes('Edit account name, username, email or password') && staffSettingsSource.includes('Edit account details, roles and restrictions'));
  ok('main admin creates a second administrator', await rpc(A, 'admin_create_staff', { p_email: 'manager@pharmacy.ug', p_password: 'mgr123', p_full_name: 'Manager', p_role: 'admin' }));
  const mLogin = (await call('/api/auth/signin', { username: 'manager', password: 'mgr123' })).body;
  const M = session(mLogin); const mId = mLogin.user.id;
  ok('main admin creates another administrator for cross-account edit checks', await rpc(A, 'admin_create_staff', { p_email: 'peer@pharmacy.ug', p_password: 'peer123', p_full_name: 'Peer Administrator', p_role: 'admin' }));
  const peerLogin = (await call('/api/auth/signin', { username: 'peer', password: 'peer123' })).body;
  const peerId = peerLogin.user.id;
  ok('main admin limits staff-management permission without blocking administrator self-service', await rpc(A, 'admin_update_staff', { p_user_id: mId, p_role: 'admin', p_active: true, p_admin_permissions: { admin_manage_staff: true } }));
  denied('administrator with staff-management blocked cannot edit another account through staff controls', await rpc(M, 'admin_update_staff', { p_user_id: dId, p_role: 'dispenser', p_active: true }), /not allowed to manage/i);
  denied('self account edits require current password when changing email or password', await rpc(M, 'update_my_account', { p_full_name: 'Manager', p_email: 'manager.self@pharmacy.ug', p_new_password: '', p_confirm_password: '' }), /current password/);
  denied('self account edits reject an invalid email', await rpc(M, 'update_my_account', { p_full_name: 'Manager', p_email: 'not-an-email', p_current_password: 'mgr123', p_new_password: '', p_confirm_password: '' }), /valid email/);
  denied('self account edits reject an email already used by another account', await rpc(M, 'update_my_account', { p_full_name: 'Manager', p_email: originalOwnerEmail, p_current_password: 'mgr123', p_new_password: '', p_confirm_password: '' }), /already exists/);
  denied('self account edits reject a username already used by another account', await rpc(M, 'update_my_account', { p_full_name: 'Manager', p_email: 'manager@pharmacy.ug', p_username: 'owner', p_current_password: 'mgr123', p_new_password: '', p_confirm_password: '' }), /username is already in use/);
  denied('self account edits reject an incorrect current password', await rpc(M, 'update_my_account', { p_full_name: 'Manager', p_email: 'manager.self@pharmacy.ug', p_current_password: 'wrong', p_new_password: '', p_confirm_password: '' }), /current password/);
  denied('self password changes require matching confirmation', await rpc(M, 'update_my_account', { p_full_name: 'Manager', p_email: 'manager@pharmacy.ug', p_current_password: 'mgr123', p_new_password: 'mgr456', p_confirm_password: 'other456' }), /do not match/);
  denied('self password changes reject short passwords', await rpc(M, 'update_my_account', { p_full_name: 'Manager', p_email: 'manager@pharmacy.ug', p_current_password: 'mgr123', p_new_password: 'short', p_confirm_password: 'short' }), /at least 6/);
  denied('non-administrators cannot use administrator account editing', await rpc(D, 'update_my_account', { p_full_name: 'Dispenser', p_email: 'disp@pharmacy.ug', p_new_password: '', p_confirm_password: '' }), /Only administrators/);
  const managerPermsBeforeAccountEdit = (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: mId }]))[0]?.admin_permissions;
  ok('administrator can update own name, username, email and confirmed password despite lacking staff-management rights', await rpc(M, 'update_my_account', { p_full_name: 'Manager Self', p_email: 'manager.self@pharmacy.ug', p_username: 'manager.updated', p_current_password: 'mgr123', p_new_password: 'mgr456', p_confirm_password: 'mgr456' }));
  check('self account edit preserves active state, restrictions and the existing signed-in session', (await select(M, 'profiles', [{ op: 'eq', field: 'id', value: mId }]))[0]?.active === true
    && JSON.stringify((await select(M, 'profiles', [{ op: 'eq', field: 'id', value: mId }]))[0]?.admin_permissions) === JSON.stringify(managerPermsBeforeAccountEdit)
    && (await call('/api/auth/session', undefined, M)).body?.user?.id === mId);
  check('self account edit updates profile and login identity and hashes the new password', (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: mId }]))[0]?.full_name === 'Manager Self'
    && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: mId }]))[0]?.email === 'manager.self@pharmacy.ug'
    && (await call('/api/auth/signin', { username: 'manager', password: 'mgr123' })).status === 400
    && (await call('/api/auth/signin', { username: 'manager', password: 'mgr456' })).status === 400
    && !!(await call('/api/auth/signin', { username: 'manager.updated', password: 'mgr456' })).body.token);
  const selfAccountAudit = (await select(A, 'audit_log')).find((entry) => entry.action === 'update' && entry.entity_id === mId && entry.user_id === mId && entry.details?.full_name_changed && entry.details?.email_changed && entry.details?.password_changed);
  check('self account edits audit the actor and changed fields without recording the password', !!selfAccountAudit && selfAccountAudit.details.username_changed === true && !JSON.stringify(selfAccountAudit.details).includes('mgr456'));
  denied('administrator account editor cannot bypass the current-password self-service flow', await rpc(M, 'admin_update_admin_account', { p_user_id: mId, p_full_name: 'Changed by peer', p_email: 'manager@pharmacy.ug', p_username: 'manager', p_new_password: '', p_confirm_password: '' }), /edit your own credentials/);
  denied('cross-administrator edits reject duplicate email addresses', await rpc(A, 'admin_update_admin_account', { p_user_id: peerId, p_full_name: 'Peer Administrator', p_email: originalOwnerEmail, p_new_password: '', p_confirm_password: '' }), /already exists/);
  denied('cross-administrator edits reject duplicate usernames', await rpc(A, 'admin_update_admin_account', { p_user_id: peerId, p_full_name: 'Peer Administrator', p_email: 'peer@pharmacy.ug', p_username: 'manager.updated', p_new_password: '', p_confirm_password: '' }), /username is already in use/);
  denied('cross-administrator edits reject invalid usernames', await rpc(A, 'admin_update_admin_account', { p_user_id: peerId, p_full_name: 'Peer Administrator', p_email: 'peer@pharmacy.ug', p_username: 'bad username', p_new_password: '', p_confirm_password: '' }), /Username must be/);
  denied('cross-administrator edits require password confirmation', await rpc(A, 'admin_update_admin_account', { p_user_id: peerId, p_full_name: 'Peer Administrator', p_email: 'peer@pharmacy.ug', p_new_password: 'peer456', p_confirm_password: 'mismatch' }), /do not match/);
  denied('cross-administrator edits reject short passwords', await rpc(A, 'admin_update_admin_account', { p_user_id: peerId, p_full_name: 'Peer Administrator', p_email: 'peer@pharmacy.ug', p_new_password: 'short', p_confirm_password: 'short' }), /at least 6/);
  const ownerBeforeManagerEdit = (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: adminLogin.user.id }]))[0];
  denied('non-main administrator cannot edit Main Admin account details through the account RPC', await rpc(M, 'admin_update_admin_account', { p_user_id: adminLogin.user.id, p_full_name: 'Owner Edited by Admin', p_email: 'owner.edited@pharmacy.ug', p_username: 'owner.edited', p_new_password: '', p_confirm_password: '' }), /only the main administrator/i);
  check('denied account edit leaves Main Admin identity unchanged', (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: adminLogin.user.id }]))[0]?.is_owner === true
    && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: adminLogin.user.id }]))[0]?.username === ownerBeforeManagerEdit.username
    && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: adminLogin.user.id }]))[0]?.email === ownerBeforeManagerEdit.email);
  denied('non-main administrator cannot edit Main Admin through staff profile updates', await rpc(M, 'admin_update_staff', { p_user_id: adminLogin.user.id, p_role: 'admin', p_active: true, p_email: 'owner.edited@pharmacy.ug', p_username: 'owner.edited' }), /main administrator/i);
  const staffBeforeManagerEdit = (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: dId }]))[0];
  ok('non-main administrator can edit staff account login details', await rpc(M, 'admin_update_admin_account', { p_user_id: dId, p_full_name: 'Dispenser Edited by Admin', p_email: 'disp.edited@pharmacy.ug', p_username: 'shopper.edited', p_new_password: '', p_confirm_password: '' }));
  check('staff account login edit updates both account records', (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: dId }]))[0]?.username === 'shopper.edited');
  ok('staff account restores original test identity', await rpc(A, 'admin_update_admin_account', { p_user_id: dId, p_full_name: staffBeforeManagerEdit.full_name, p_email: staffBeforeManagerEdit.email, p_username: staffBeforeManagerEdit.username, p_new_password: '', p_confirm_password: '' }));
  const peerBeforeCrossEdit = (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: peerId }]))[0];
  ok('administrator without staff-management permission edits another admin and confirmed password', await rpc(M, 'admin_update_admin_account', { p_user_id: peerId, p_full_name: 'Peer Updated', p_email: 'peer.updated@pharmacy.ug', p_username: 'peer.updated', p_new_password: 'peer456', p_confirm_password: 'peer456' }));
  check('cross-account edit preserves active state and administrator restrictions while revoking sessions after password change', (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: peerId }]))[0]?.active === true
    && JSON.stringify((await select(A, 'profiles', [{ op: 'eq', field: 'id', value: peerId }]))[0]?.admin_permissions) === JSON.stringify(peerBeforeCrossEdit.admin_permissions)
    && (await call('/api/auth/session', undefined, session(peerLogin))).body?.user?.id !== peerId);
  check('cross-account email, username and password are updated together', (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: peerId }]))[0]?.full_name === 'Peer Updated'
    && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: peerId }]))[0]?.email === 'peer.updated@pharmacy.ug'
    && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: peerId }]))[0]?.username === 'peer.updated'
    && (await call('/api/auth/signin', { username: 'peer', password: 'peer123' })).status === 400
    && (await call('/api/auth/signin', { username: 'peer', password: 'peer456' })).status === 400
    && !!(await call('/api/auth/signin', { username: 'peer.updated', password: 'peer456' })).body.token);
  const crossAccountAudit = (await select(A, 'audit_log')).find((entry) => entry.action === 'update' && entry.entity_id === peerId && entry.user_id === mId && entry.details?.email_changed && entry.details?.password_changed);
  check('cross-account edit audits the acting administrator and target without recording the password', !!crossAccountAudit && crossAccountAudit.details.username_changed === true && !JSON.stringify(crossAccountAudit.details).includes('peer456'));
  ok('administrator without staff-management permission can delete another administrator account', await rpc(M, 'admin_delete_user', { p_user_id: peerId }));
  const deletedPeer = (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: peerId }]))[0];
  check('cross-admin deletion removes sign-in credentials and revokes sessions while retaining an audit profile', deletedPeer?.active === false
    && !!deletedPeer.deleted_at
    && (await select(A, 'local_users', [{ op: 'eq', field: 'id', value: peerId }])).length === 0
    && (await call('/api/auth/session', undefined, session(peerLogin))).body?.user?.id !== peerId
    && (await select(A, 'audit_log')).some((entry) => entry.action === 'delete_user' && entry.entity_id === peerId && entry.user_id === mId));
  denied('deleted account cannot be reactivated', await rpc(A, 'admin_update_staff', { p_user_id: peerId, p_active: true }), /has been deleted/);
  denied('deleted account cannot be deleted twice', await rpc(A, 'admin_delete_user', { p_user_id: peerId }), /already been deleted/);
  ok('restore administrator settings after self-account tests', await rpc(A, 'admin_update_staff', { p_user_id: mId, p_role: 'admin', p_active: true, p_admin_permissions: {} }));
  ok('restore the administrator test account after self-edit coverage', await rpc(M, 'update_my_account', { p_full_name: 'Manager', p_email: 'manager@pharmacy.ug', p_username: 'manager', p_current_password: 'mgr456', p_new_password: 'mgr123', p_confirm_password: 'mgr123' }));
  denied('non-owner administrator cannot change staff EFRIS or Glovo access through staff restrictions', await rpc(M, 'admin_update_staff', { p_user_id: dId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_submit_efris: true, can_process_glovo_orders: true } }), /main administrator/);
  check('other administrator cannot view EFRIS until main admin grants visibility', (await call('/api/efris/status', undefined, M)).status === 403);
  check('other administrator cannot view Glovo setup until main admin grants visibility', (await call('/api/glovo/status', undefined, M)).status === 403);
  denied('non-main administrator cannot change the update source through Settings API', await q(M, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { update_url: 'https://updates.invalid/latest.json' } }), /main administrator/);
  denied('non-main administrator cannot change private invoice terms through Settings API', await q(M, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { invoice_terms_days: 1 } }), /main administrator/);
  check('non-main administrator cannot access private update control routes', (await call('/api/update/status', undefined, M)).status === 403);
  ok('administrator with business-settings permission can change global feedback sounds', await q(M, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { feedback_sounds: false } }));
  denied('global feedback sound setting accepts only a boolean', await q(M, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { feedback_sounds: 'on' } }), /must be on or off/);
  ok('main administrator can change the system-wide sound setting', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { feedback_sounds: true } }));
  ok('main administrator removes business-settings permission from the other administrator', await rpc(A, 'admin_update_staff', { p_user_id: mId, p_role: 'admin', p_active: true, p_admin_permissions: { admin_settings: true } }));
  denied('administrator without business-settings permission cannot change global feedback sounds', await q(M, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { feedback_sounds: false } }), /not permitted to change business settings/);
  ok('main administrator restores the other administrator settings permissions', await rpc(A, 'admin_update_staff', { p_user_id: mId, p_role: 'admin', p_active: true, p_admin_permissions: {} }));
  ok('main admin grants EFRIS visibility to the other administrator', await rpc(A, 'set_efris_visibility', { p_user_id: mId, p_visible: true }));
  ok('main admin grants Glovo setup visibility to the other administrator', await rpc(A, 'set_glovo_visibility', { p_user_id: mId, p_visible: true }));
  denied('non-owner administrator cannot grant EFRIS visibility', await rpc(M, 'set_efris_visibility', { p_user_id: mId, p_visible: false }), /main administrator/);
  denied('non-owner administrator cannot grant Glovo visibility', await rpc(M, 'set_glovo_visibility', { p_user_id: mId, p_visible: false }), /main administrator/);
  check('granted administrator can view EFRIS status', (await call('/api/efris/status', undefined, M)).status === 200);
  check('other administrator cannot configure, test or alter EFRIS settings despite visibility', (await call('/api/efris/test', {}, M)).status === 403 && (await call('/api/efris/configure', { pfxPath: 'C:\\fake.pfx', password: 'not-a-real-password' }, M)).status === 403);
  denied('other administrator cannot change EFRIS integration settings', await q(M, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { efris_branch_id: 'NON-OWNER' } }), /main administrator/);
  const glovoStatus = await call('/api/glovo/status', undefined, M);
  check('granted administrator sees configured Glovo setup without a false live-connection claim', glovoStatus.status === 200 && glovoStatus.body.integrationEnabled === false && glovoStatus.body.webhookConfigured === glovoWebhookConfigured);
  check('Glovo credential setup remains restricted to the main administrator', (await call('/api/glovo/configure', { environment: 'sandbox', apiKey: 'not-a-real-key', apiSecret: 'not-a-real-secret' }, M)).status === 403);
  check('Glovo credential setup requires the pharmacy host localhost', (await call('/api/glovo/configure', { environment: 'sandbox', apiKey: 'not-a-real-key', apiSecret: 'not-a-real-secret' }, A)).status === 403);
  denied('second administrator cannot create administrators', await rpc(M, 'admin_create_staff', { p_email: 'x2@pharmacy.ug', p_password: 'secret1', p_full_name: 'X', p_role: 'admin' }), /main administrator/);
  denied('second administrator cannot promote a dispenser', await rpc(M, 'admin_update_staff', { p_user_id: dId, p_role: 'admin', p_active: true }), /main administrator/);
  denied('second administrator cannot deactivate the main administrator', await rpc(M, 'admin_update_staff', { p_user_id: adminLogin.user.id, p_role: 'admin', p_active: false }), /main administrator/);
  denied('non-main administrator cannot reset Main Admin password even with matching confirmation', await rpc(M, 'admin_reset_password', { p_user_id: adminLogin.user.id, p_password: 'owner456', p_confirm_password: 'owner456' }), /only the main administrator/i);
  check('denied password reset leaves Main Admin credentials and session unchanged', (await call('/api/auth/session', undefined, A)).body?.user?.id === adminLogin.user.id
    && !!(await call('/api/auth/signin', { username: 'owner', password: 'owner123' })).body.token);
  denied('second administrator cannot delete the main administrator', await rpc(M, 'admin_delete_user', { p_user_id: adminLogin.user.id }), /main administrator/);
  denied('second administrator cannot lift its own restrictions', await rpc(M, 'admin_update_staff', { p_user_id: mId, p_role: 'admin', p_active: true, p_admin_permissions: { admin_settings: true } }), /main administrator/);
  const restrictionStocktake = (await q(A, { table: 'stocktakes', action: 'insert', payload: { reference: 'ST-ACCESS-TEST', status: 'in_progress' }, returning: true, select: '*', single: 'single' })).data;
  const savedStocktakeItem = (await q(A, { table: 'stocktake_items', action: 'insert', payload: { stocktake_id: restrictionStocktake.id, product_id: 'access-test-counted-product', system_qty: 10, counted_qty: 4 }, returning: true, select: '*', single: 'single' })).data;
  const newStocktakeItem = (await q(A, { table: 'stocktake_items', action: 'insert', payload: { stocktake_id: restrictionStocktake.id, product_id: 'access-test-uncounted-product', system_qty: 10, counted_qty: null }, returning: true, select: '*', single: 'single' })).data;
  const restrictedDeviceId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const restrictedDevice = { 'X-Pharmacy-Device-ID': restrictedDeviceId };
  check('browser is registered before access-control checks', (await call('/api/auth/status', undefined, restrictedDevice)).status === 200);
  const initialAdminRestrictions = { admin_settings: true, admin_updates: true, admin_view_profits: true, admin_audit: true, admin_manage_staff: true, admin_network: true, admin_device_access: true, admin_stocktake: true, admin_edit_stocktake: true };
  ok('main admin blocks settings, updates, network, device access and Stocktake for the second administrator', await rpc(A, 'admin_update_staff', { p_user_id: mId, p_role: 'admin', p_active: true, p_admin_permissions: initialAdminRestrictions }));
  denied('restricted administrator cannot read stocktakes', await q(M, { table: 'stocktakes', select: '*' }), /not allowed to use the Stocktake module/);
  denied('restricted administrator cannot complete stocktakes', await rpc(M, 'complete_stocktake', { p_stocktake_id: restrictionStocktake.id }), /not allowed to use the Stocktake module/);
  check('device access restriction blocks the device list and block endpoint', (await call('/api/network/devices', undefined, M)).status === 403 && (await call('/api/network/devices/block', { deviceId: restrictedDeviceId, blocked: true }, M)).status === 403);
  ok('main admin allows device controls and Stocktake but keeps network controls blocked', await rpc(A, 'admin_update_staff', { p_user_id: mId, p_role: 'admin', p_active: true, p_admin_permissions: { ...initialAdminRestrictions, admin_device_access: false, admin_stocktake: false } }));
  check('device blocking has its own permission independent of Network & VPN', (await call('/api/network/devices', undefined, M)).status === 200);
  const blockedByManager = await call('/api/network/devices/block', { deviceId: restrictedDeviceId, blocked: true }, M);
  const unblockedByManager = await call('/api/network/devices/block', { deviceId: restrictedDeviceId, blocked: false }, M);
  check('allowed administrator can block and unblock a browser device', blockedByManager.status === 200 && unblockedByManager.status === 200);
  check('allowed Stocktake access includes existing records', (await select(M, 'stocktakes')).some((row) => row.id === restrictionStocktake.id));
  denied('restricted administrator cannot change a saved stocktake count', await rpc(M, 'save_stocktake_draft', { p_stocktake_id: restrictionStocktake.id, p_items: [{ id: savedStocktakeItem.id, expected_revision: 0, counted_qty: 5, notes: null }] }), /not permitted to edit saved stocktake results/);
  denied('generic delete cannot physically remove a saved stocktake result', await q(M, { table: 'stocktake_items', action: 'delete', filters: [{ op: 'eq', field: 'id', value: savedStocktakeItem.id }] }), /permanent business-record deletion is disabled/i);
  ok('restricted administrator can enter a first count on an uncounted line', await rpc(M, 'save_stocktake_draft', { p_stocktake_id: restrictionStocktake.id, p_items: [{ id: newStocktakeItem.id, expected_revision: 0, counted_qty: 7, notes: null }] }));
  check('incremental stocktake save persists count and advances its revision', (await select(A, 'stocktake_items', [{ op: 'eq', field: 'id', value: newStocktakeItem.id }]))[0]?.counted_qty === 7 && (await select(A, 'stocktake_items', [{ op: 'eq', field: 'id', value: newStocktakeItem.id }]))[0]?.revision === 1);
  denied('stale device cannot overwrite a newer stocktake count', await rpc(M, 'save_stocktake_draft', { p_stocktake_id: restrictionStocktake.id, p_items: [{ id: newStocktakeItem.id, expected_revision: 0, counted_qty: 8, notes: null }] }), /changed on another device/);
  denied('generic stocktake item updates cannot bypass revision-checked saving', await q(M, { table: 'stocktake_items', action: 'update', filters: [{ op: 'eq', field: 'id', value: newStocktakeItem.id }], payload: { counted_qty: 8 } }), /version-checked/);
  ok('main admin allows editing saved stocktake results', await rpc(A, 'admin_update_staff', { p_user_id: mId, p_role: 'admin', p_active: true, p_admin_permissions: { ...initialAdminRestrictions, admin_device_access: false, admin_stocktake: false, admin_edit_stocktake: false } }));
  ok('allowed administrator can edit a recorded stocktake result', await rpc(M, 'save_stocktake_draft', { p_stocktake_id: restrictionStocktake.id, p_items: [{ id: savedStocktakeItem.id, expected_revision: 0, counted_qty: 5, notes: null }] }));
  check('saved-count edit persists through the versioned operation', (await select(A, 'stocktake_items', [{ op: 'eq', field: 'id', value: savedStocktakeItem.id }]))[0]?.counted_qty === 5 && (await select(A, 'stocktake_items', [{ op: 'eq', field: 'id', value: savedStocktakeItem.id }]))[0]?.revision === 1);
  ok('main admin restores the established administrator restrictions', await rpc(A, 'admin_update_staff', { p_user_id: mId, p_role: 'admin', p_active: true, p_admin_permissions: { admin_settings: true, admin_updates: true, admin_view_profits: true, admin_audit: true, admin_manage_staff: true } }));
  ok('main admin archives the stocktake permission test fixture', await rpc(A, 'archive_record', { p_table: 'stocktakes', p_record_id: restrictionStocktake.id, p_module: 'stocktake' }));
  check('EFRIS visibility does not grant permission to configure or test submissions', (await call('/api/efris/test', {}, M)).status === 403);
  ok('main admin removes EFRIS visibility', await rpc(A, 'set_efris_visibility', { p_user_id: mId, p_visible: false }));
  ok('main admin removes Glovo visibility', await rpc(A, 'set_glovo_visibility', { p_user_id: mId, p_visible: false }));
  check('removing visibility immediately blocks EFRIS status', (await call('/api/efris/status', undefined, M)).status === 403);
  check('removing Glovo visibility immediately blocks setup status', (await call('/api/glovo/status', undefined, M)).status === 403);
  ok('main admin restores EFRIS visibility', await rpc(A, 'set_efris_visibility', { p_user_id: mId, p_visible: true }));
  denied('restricted administrator cannot change settings', await q(M, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { tax_rate: 18 } }), /not permitted/);
  check('restricted administrator cannot open updates', (await call('/api/update/status', undefined, M)).status === 403);
  check('restricted administrator cannot read the audit trail', (await select(M, 'audit_log')).length === 0);
  denied('restricted administrator cannot manage staff', await rpc(M, 'admin_create_staff', { p_email: 'd2@pharmacy.ug', p_password: 'secret1', p_full_name: 'D2', p_role: 'dispenser' }), /not allowed|not permitted/);
  check('main administrator is never restricted', (await call('/api/update/status', undefined, A)).status === 200 && (await select(A, 'audit_log')).length > 0);
  ok('main admin clears the restrictions', await rpc(A, 'admin_update_staff', { p_user_id: mId, p_role: 'admin', p_active: true, p_admin_permissions: {} }));
  ok('main admin removes EFRIS visibility before account handover tests', await rpc(A, 'set_efris_visibility', { p_user_id: mId, p_visible: false }));
  check('updates are for the main administrator only, even unrestricted', (await call('/api/update/status', undefined, M)).status === 400 || (await call('/api/update/status', undefined, M)).status === 403);
  denied('hand-over needs the correct password', await rpc(A, 'transfer_main_admin', { p_user_id: mId, p_password: 'wrong' }), /password/);
  ok('main admin hands over to the second administrator', await rpc(A, 'transfer_main_admin', { p_user_id: mId, p_password: 'owner123' }));
  check('former main administrator remains a regular administrator after transfer', (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: adminLogin.user.id }]))[0]?.role === 'admin' && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: adminLogin.user.id }]))[0]?.is_owner === false && (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: mId }]))[0]?.is_owner === true);
  ok('new main admin hands it back', await rpc(M, 'transfer_main_admin', { p_user_id: adminLogin.user.id, p_password: 'mgr123' }));
  check('original account is main administrator again', (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: adminLogin.user.id }]))[0]?.is_owner === true);
  ok('main admin deletes the second administrator login while preserving its profile', await rpc(A, 'admin_delete_user', { p_user_id: mId }));
  check('deleted administrator cannot sign in and their audit attribution is retained', (await select(A, 'profiles', [{ op: 'eq', field: 'id', value: mId }]))[0]?.active === false
    && !!(await select(A, 'profiles', [{ op: 'eq', field: 'id', value: mId }]))[0]?.deleted_at
    && (await select(A, 'local_users', [{ op: 'eq', field: 'id', value: mId }])).length === 0
    && (await select(A, 'audit_log')).some((entry) => entry.action === 'delete_user' && entry.entity_id === mId));

  console.log('\nNetwork & Tailscale');
  const tsStatus = await call('/api/tailscale/status', undefined, A);
  check('administrator sees Tailscale status', tsStatus.status === 200 && typeof tsStatus.body.installed === 'boolean', tsStatus.body);
  const invalidPing = await call('/api/tailscale/ping', { ip: '192.168.1.1' }, A);
  check('Tailscale test rejects non-Tailscale addresses', invalidPing.status === 400, invalidPing.body);
  for (const route of ['/api/tailscale/login', '/api/tailscale/logout', '/api/tailscale/connect', '/api/tailscale/disconnect', '/api/tailscale/secure-on', '/api/tailscale/secure-off']) {
    const response = await call(route, {}, A);
    check(`Tailscale mutation route ${route.split('/').pop()} is disabled`, response.status === 404, response.body);
  }
  if (FAKE_TS) {
    check('Tailscale IP and devices are reported', tsStatus.body.self?.ips?.[0] === '100.101.102.103' && tsStatus.body.peers?.[0]?.ips?.[0] === '100.88.1.2' && tsStatus.body.user === 'owner@gmail.com', tsStatus.body);
    const ping = await call('/api/tailscale/ping', { ip: '100.88.1.2' }, A);
    check('administrator can test a listed Tailscale peer', ping.status === 200 && ping.body.reachable === true, ping.body);
    const unknownPing = await call('/api/tailscale/ping', { ip: '100.88.1.99' }, A);
    check('Tailscale test refuses an address outside the peer list', unknownPing.status === 400, unknownPing.body);
    const net = (await call('/api/network-info')).body;
    check('network info lists the Tailscale address and this device', net.tailscale?.includes('100.101.102.103') && net.client?.kind === 'this-computer', net);
  }

  console.log('\nProducts, suppliers & purchases');
  const cat = (await q(A, { table: 'categories', action: 'insert', payload: { name: 'Antimalarials' }, returning: true, select: '*', single: 'single' })).data;
  const supplier = (await q(A, { table: 'suppliers', action: 'insert', payload: { name: 'Kampala Pharma Ltd', credit_days: 30, opening_balance: 100000 }, returning: true, select: '*', single: 'single' })).data;
  const mk = async (p) => (await q(A, { table: 'products', action: 'insert', payload: { status: 'active', base_unit: 'tablet', sell_unit: 'strip', purchase_unit: 'box', sell_to_base: 10, purchase_to_base: 100, min_stock: 50, ...p }, returning: true, select: '*', single: 'single' })).data;
  const para = await mk({ name: 'Paracetamol 500mg', barcode: '6001', sell_price: 1000, category_id: cat.id });
  const coartem = await mk({ name: 'Coartem 20/120', prescription: true, sell_to_base: 24, purchase_to_base: 24, sell_unit: 'pack', purchase_unit: 'pack', sell_price: 9000 });
  const maxed = await mk({ name: 'Maximum stock test', max_stock: 100 });
  const inactive = await mk({ name: 'Inactive product test', status: 'inactive' });
  check('products created with maximum stock and inactive status', !!para?.id && !!coartem?.id && Number(maxed?.max_stock) === 100 && inactive?.status === 'inactive');
  const invalidMax = await call('/api/query', { table: 'products', action: 'insert', payload: { name: 'Invalid stock target', min_stock: 50, max_stock: 40 }, returning: true }, A);
  check('maximum stock cannot be below minimum stock', /maximum stock/i.test(String(invalidMax.body.error?.message || invalidMax.body.error || invalidMax.body.message || '')), invalidMax.body);
  const pur = await rpc(A, 'complete_purchase', { p_supplier_id: supplier.id, p_paid: 50000, p_payment_method: 'mobile_money', p_invoice_no: 'INV-77', p_lines: [
    { product_id: para.id, purchase_unit: 'box', purchase_to_base: 100, batch_no: 'P1', manufacture_date: daysFromNow(-100), expiry_date: daysFromNow(400), quantity: 5, unit_cost: 6000, sell_price: 1000 },
    { product_id: para.id, purchase_unit: 'box', purchase_to_base: 100, batch_no: 'P0', manufacture_date: daysFromNow(-300), expiry_date: daysFromNow(30), quantity: 1, unit_cost: 5000 },
    { product_id: coartem.id, purchase_unit: 'pack', purchase_to_base: 24, batch_no: 'C1', manufacture_date: daysFromNow(-50), expiry_date: daysFromNow(500), quantity: 10, unit_cost: 6000, sell_price: 9000 },
  ] });
  ok('receive purchase with 3 lines', pur);
  const purchaseArchiveIntegrity = async () => ({
    batches: await select(A, 'batches'),
    stockLedger: await select(A, 'stock_ledger'),
    purchaseItems: await select(A, 'purchase_items', [{ op: 'eq', field: 'purchase_id', value: pur.data.id }]),
    supplierPayments: await select(A, 'supplier_payments'),
    journals: await select(A, 'journal_entries'),
    supplierBalance: (await rpc(A, 'supplier_balances')).data[supplier.id],
  });
  const purchaseIntegrityBeforeArchive = await purchaseArchiveIntegrity();
  ok('archive received purchase as one recoverable delivery record', await rpc(A, 'archive_record', { p_table: 'purchases', p_record_id: pur.data.id, p_module: 'purchases' }));
  check('archived delivery retains all imported lines and appears as one recoverable parent', (await select(A, 'purchases', [{ op: 'eq', field: 'id', value: pur.data.id }]))[0]?.archived_at
    && (await select(A, 'purchase_items', [{ op: 'eq', field: 'purchase_id', value: pur.data.id }])).length === 3
    && (await rpc(A, 'list_archived_records')).data?.filter((record) => record.id === pur.data.id).length === 1);
  check('archiving a posted purchase leaves batches, stock ledger, supplier balance, payments and journals unchanged', JSON.stringify(await purchaseArchiveIntegrity()) === JSON.stringify(purchaseIntegrityBeforeArchive));
  denied('a delivery cannot be archived twice', await rpc(A, 'archive_record', { p_table: 'purchases', p_record_id: pur.data.id, p_module: 'purchases' }), /already archived/);
  ok('restore posted purchase without reposting stock or payments', await rpc(A, 'restore_archived_record', { p_table: 'purchases', p_record_id: pur.data.id, p_module: 'purchases' }));
  denied('restoring the same purchase twice is rejected', await rpc(A, 'restore_archived_record', { p_table: 'purchases', p_record_id: pur.data.id, p_module: 'purchases' }), /archived record not found/i);
  check('restoring a posted purchase leaves ledger and payment effects unchanged', JSON.stringify(await purchaseArchiveIntegrity()) === JSON.stringify(purchaseIntegrityBeforeArchive));
  check('purchase balance = 95,000 (total 95,000 - 50,000 paid + 0)', near(pur.data?.balance, 45000) && near(pur.data?.total, 95000), pur.data);
  const purchaseItemsForStatement = (await q(A, { table: 'purchases', select: 'purchase_items(quantity_purchase, unit, unit_cost, line_total, product:products(name))', filters: [{ op: 'eq', field: 'id', value: pur.data.id }] })).data?.[0]?.purchase_items || [];
  check('supplier statement query resolves each purchase product, quantity, and cost', purchaseItemsForStatement.length === 3 && purchaseItemsForStatement.every((item) => item.product?.name && Number(item.quantity_purchase) > 0 && Number(item.unit_cost) > 0 && near(item.line_total, Number(item.quantity_purchase) * Number(item.unit_cost))));
  const batches = await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: para.id }]);
  const staffProduct = (await select(D, 'products', [{ op: 'eq', field: 'id', value: para.id }]))[0];
  const staffBatch = (await select(D, 'batches', [{ op: 'eq', field: 'id', value: batches.find((b) => b.batch_no === 'P1')?.id }]))[0];
  check('dispenser can see purchase and stock costs even when the legacy profit toggle is on', Number(staffProduct?.purchase_price) > 0 && Number(staffBatch?.purchase_cost) > 0);
  ok('dispenser cost edits through generic product updates are safely ignored', await q(D, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { purchase_price: 1 } }));
  check('dispenser cannot alter a stored product cost', near(Number((await select(A, 'products', [{ op: 'eq', field: 'id', value: para.id }]))[0]?.purchase_price), Number(staffProduct.purchase_price)));
  check('two paracetamol batches with 600 tablets', batches.length === 2 && near(batches.reduce((s, b) => s + b.quantity_base, 0), 600));
  denied('expired batch rejected on purchase', await rpc(A, 'complete_purchase', { p_supplier_id: supplier.id, p_lines: [{ product_id: para.id, purchase_unit: 'box', purchase_to_base: 100, batch_no: 'OLD', manufacture_date: daysFromNow(-900), expiry_date: daysFromNow(-1), quantity: 1, unit_cost: 1 }] }), /expired/);
  denied('dispenser cannot receive purchases', await rpc(D, 'complete_purchase', { p_supplier_id: supplier.id, p_lines: [] }), /administrator/);
  let supBal = (await rpc(A, 'supplier_balances')).data[supplier.id];
  check('supplier owed = opening 100,000 + 45,000', near(supBal, 145000), supBal);

  console.log('\nPOS sales');
  const p0 = batches.find((b) => b.batch_no === 'P0'); const p1 = batches.find((b) => b.batch_no === 'P1');
  let sale = await rpc(D, 'complete_sale', { p_lines: [{ product_id: para.id, batch_id: p0.id, quantity_sell: 2, quantity_base: 20, unit_price: 1000, unit: 'strip' }], p_payments: [{ method: 'cash', amount: 2000 }], p_cash_tendered: 5000, p_change_given: 3000 });
  ok('cash sale by dispenser', sale);
  const staffSaleItem = (await select(D, 'sale_items', [{ op: 'eq', field: 'sale_id', value: sale.data.id }]))[0];
  check('dispenser cannot see sale-item costs or margins', !!staffSaleItem && !('cost_price' in staffSaleItem));
  const blockedFiscalisation = await call('/api/efris/send', { saleId: sale.data.id }, A);
  check('manual EFRIS send refuses an unconfigured certificate without transmission', blockedFiscalisation.status === 409 && /Configure.*PFX certificate/.test(blockedFiscalisation.body.error || ''));
  ok('main administrator creates a temporary mapping-control administrator', await rpc(A, 'admin_create_staff', { p_email: 'mapping-admin@pharmacy.ug', p_password: 'map123', p_full_name: 'Mapping Admin', p_role: 'admin' }));
  const MFresh = session((await call('/api/auth/signin', { username: 'mapping-admin', password: 'map123' })).body);
  denied('other administrator cannot change EFRIS product mappings', await q(MFresh, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { efris_item_code: 'NON-OWNER' } }), /main administrator/);
  denied('dispenser cannot change EFRIS product mappings', await q(D, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { efris_item_code: 'UNAPPROVED' } }), /main administrator/);
  denied('dispenser cannot change product sale-unit restrictions', await q(D, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { restrict_small_unit_sales: true } }), /Only administrators/);
  ok('administrator enables larger-unit sales for a product', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { restrict_small_unit_sales: true } }));
  denied('Retail rejects a restricted product sold by the stock unit', await rpc(D, 'complete_sale', { p_lines: [{ product_id: para.id, batch_id: p1.id, quantity_sell: 1, quantity_base: 1, unit_price: 100, unit: 'tablet' }], p_payments: [{ method: 'cash', amount: 100 }] }), /configured for larger-unit sales in Retail/);
  ok('Retail accepts a configured larger selling unit', await rpc(D, 'complete_sale', { p_lines: [{ product_id: para.id, batch_id: p1.id, quantity_sell: 1, quantity_base: 10, unit_price: 1000, unit: 'strip' }], p_payments: [{ method: 'cash', amount: 1000 }] }));
  denied('offline sync strictly rejects restricted stock-unit sales', await rpc(D, 'sync_offline_sale', { p_offline_id: 'off-restrict-0001', p_offline_ref: 'OFF-RST-0001', p_created_at: new Date().toISOString(), p_till_id: 'till-restrict-12345678', p_lines: [{ product_id: para.id, batch_id: p1.id, quantity_sell: 1, quantity_base: 1, unit_price: 100, unit: 'tablet' }], p_payments: [{ method: 'cash', amount: 100 }] }), /configured for larger-unit sales in Retail/);
  ok('administrator can remove product sale-unit restrictions', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { restrict_small_unit_sales: false } }));
  denied('dispenser cannot enable the inverse sale-unit restriction', await q(D, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { restrict_to_small_unit_sales: true } }), /Only administrators/);
  ok('administrator enables the inverse sale-unit restriction', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { restrict_to_small_unit_sales: true } }));
  denied('server refuses conflicting sale-unit restrictions', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { restrict_small_unit_sales: true, restrict_to_small_unit_sales: true } }), /Choose only one/);
  denied('Retail rejects a restricted product sold by its selling unit', await rpc(D, 'complete_sale', { p_lines: [{ product_id: para.id, batch_id: p1.id, quantity_sell: 1, quantity_base: 10, unit_price: 1000, unit: 'strip' }], p_payments: [{ method: 'cash', amount: 1000 }] }), /configured for smaller-unit sales in Retail/);
  ok('Retail accepts the restricted product in its stock unit', await rpc(D, 'complete_sale', { p_lines: [{ product_id: para.id, batch_id: p1.id, quantity_sell: 1, quantity_base: 1, unit_price: 100, unit: 'tablet' }], p_payments: [{ method: 'cash', amount: 100 }] }));
  ok('administrator disables the inverse sale-unit restriction', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { restrict_to_small_unit_sales: false } }));
  ok('main administrator can save exact URA product mappings', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: para.id }], payload: { efris_item_code: 'ITEM-TEST', efris_goods_category_id: 'CATEGORY-TEST', efris_tax_category_code: 'TAX-TEST', efris_unit_of_measure: 'UNIT-TEST' } }));
  ok('administrator can save sandbox seller and device identifiers', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { tin: 'TIN-TEST', efris_branch_id: 'BRANCH-TEST', efris_device_no: 'DEVICE-TEST' } }));
  const unavailableFiscalisation = await call('/api/efris/send', { saleId: sale.data.id }, A);
  check('manual EFRIS send explicitly refuses without secure certificate', unavailableFiscalisation.status === 409 && /Configure.*PFX certificate/.test(unavailableFiscalisation.body.error || ''));
  const refusedSale = (await select(A, 'sales', [{ op: 'eq', field: 'id', value: sale.data.id }]))[0];
  check('refused EFRIS send leaves the posted sale completed and explicitly not accepted', refusedSale?.status === 'completed' && refusedSale?.efris_status === 'failed' && !refusedSale?.efris_fdn);
  check('dispenser cannot use the EFRIS bulk submission API', (await call('/api/efris/bulk', { saleIds: [sale.data.id], action: 'manual' }, D)).status === 403);
  const manualBulk = await call('/api/efris/bulk', { saleIds: [sale.data.id], action: 'manual' }, A);
  check('manual bulk submission reports per-invoice validation failures', manualBulk.status === 200 && manualBulk.body.results?.length === 1 && manualBulk.body.results[0].status === 'failed' && !!manualBulk.body.results[0].error);
  const autoBulk = await call('/api/efris/bulk', { saleIds: [sale.data.id], action: 'automatic' }, A);
  check('automatic bulk submission only queues the explicitly selected invoice', autoBulk.status === 200 && autoBulk.body.queued === 1 && autoBulk.body.results?.[0]?.saleId === sale.data.id);
  await new Promise((resolve) => setTimeout(resolve, 250));
  const autoQueuedSale = (await select(A, 'sales', [{ op: 'eq', field: 'id', value: sale.data.id }]))[0];
  check('automatic queued invoices record selection and stop on validation failure', autoQueuedSale?.efris_auto_selected === true && autoQueuedSale?.efris_status === 'failed' && !!autoQueuedSale?.efris_error, autoQueuedSale);
  denied('sale EFRIS status cannot be forged through generic data update', await q(A, { table: 'sales', action: 'update', filters: [{ op: 'eq', field: 'id', value: sale.data.id }], payload: { efris_status: 'accepted' } }), /managed by the EFRIS submission controls/);
  const saleArchiveIntegrity = async () => ({
    batches: await select(A, 'batches'),
    stockLedger: await select(A, 'stock_ledger'),
    saleItems: await select(A, 'sale_items', [{ op: 'eq', field: 'sale_id', value: sale.data.id }]),
    salePayments: await select(A, 'sale_payments', [{ op: 'eq', field: 'sale_id', value: sale.data.id }]),
    journals: await select(A, 'journal_entries'),
    customerBalances: (await rpc(A, 'customer_balances')).data,
  });
  const saleIntegrityBeforeArchive = await saleArchiveIntegrity();
  ok('archive posted sale without deleting or voiding it', await rpc(A, 'archive_record', { p_table: 'sales', p_record_id: sale.data.id, p_module: 'sales' }));
  check('archived sale keeps receipt lines and payment detail', (await select(A, 'sale_items', [{ op: 'eq', field: 'sale_id', value: sale.data.id }])).length === 1
    && (await select(A, 'sale_payments', [{ op: 'eq', field: 'sale_id', value: sale.data.id }])).length === 1);
  check('archiving a posted sale leaves batches, stock ledger, customer balances and journals unchanged', JSON.stringify(await saleArchiveIntegrity()) === JSON.stringify(saleIntegrityBeforeArchive));
  ok('restore posted sale without replaying stock or payment', await rpc(A, 'restore_archived_record', { p_table: 'sales', p_record_id: sale.data.id, p_module: 'sales' }));
  check('restored sale retains original status and unchanged ledger/payment effects', !(await select(A, 'sales', [{ op: 'eq', field: 'id', value: sale.data.id }]))[0]?.archived_at
    && JSON.stringify(await saleArchiveIntegrity()) === JSON.stringify(saleIntegrityBeforeArchive));
  check('sale paid in full', sale.data?.payment_status === 'paid' && near(sale.data?.total, 2000));
  check('dispenser does not receive cost prices', sale.data?.items?.[0]?.cost_price === undefined);
  denied('price change blocked when restricted', await (async () => { await rpc(A, 'admin_update_staff', { p_user_id: dId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_change_prices: true } }); return rpc(D, 'complete_sale', { p_lines: [{ product_id: para.id, batch_id: p1.id, quantity_sell: 1, quantity_base: 10, unit_price: 500 }], p_payments: [{ method: 'cash', amount: 500 }] }); })(), /price/);
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { prevent_below_cost_price: true } });
  await rpc(A, 'admin_update_staff', { p_user_id: dId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_change_prices: false } });
  const costPerSellUnit = Number(p1.purchase_cost) * 10;
  const atCostLine = [{ product_id: para.id, batch_id: p1.id, quantity_sell: 1, quantity_base: 10, unit_price: costPerSellUnit, unit: 'strip' }];
  denied('cost protection blocks an authorized dispenser selling at buying cost', await rpc(D, 'complete_sale', { p_lines: atCostLine, p_payments: [{ method: 'cash', amount: costPerSellUnit }] }), /at or below its buying cost/);
  denied('cost protection cannot be bypassed with a sale discount', await rpc(D, 'complete_sale', { p_lines: [{ ...atCostLine[0], unit_price: 1000 }], p_discount: 1000 - costPerSellUnit, p_payments: [{ method: 'cash', amount: costPerSellUnit }] }), /at or below its buying cost/);
  denied('cost protection applies to administrators too', await rpc(A, 'complete_sale', { p_lines: atCostLine, p_payments: [{ method: 'cash', amount: costPerSellUnit }] }), /at or below its buying cost/);
  denied('offline sync cannot bypass cost protection', await rpc(D, 'sync_offline_sale', { p_offline_id: 'off-cost-guard-0001', p_offline_ref: 'OFF-COST01', p_created_at: new Date().toISOString(), p_lines: atCostLine, p_payments: [{ method: 'cash', amount: costPerSellUnit }] }), /at or below its buying cost/);
  ok('cost protection allows a price above the batch buying cost', await rpc(D, 'complete_sale', { p_lines: [{ ...atCostLine[0], unit_price: costPerSellUnit + 100 }], p_payments: [{ method: 'cash', amount: costPerSellUnit + 100 }] }));
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { prevent_below_cost_price: false } });
  ok('loose-tablet sale at list price still allowed', await rpc(D, 'complete_sale', { p_lines: [{ product_id: para.id, batch_id: p1.id, quantity_sell: 3, quantity_base: 3, unit_price: 100, unit: 'tablet' }], p_payments: [{ method: 'cash', amount: 300 }] }));
  await rpc(A, 'admin_update_staff', { p_user_id: dId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: {} });
  denied('overselling a batch is refused', await rpc(D, 'complete_sale', { p_lines: [{ product_id: para.id, batch_id: p0.id, quantity_sell: 5, quantity_base: 50, unit_price: 1000 }, { product_id: para.id, batch_id: p0.id, quantity_sell: 5, quantity_base: 50, unit_price: 1000 }], p_payments: [{ method: 'cash', amount: 10000 }] }), /left in batch/);
  const c1 = (await select(A, 'batches', [{ op: 'eq', field: 'batch_no', value: 'C1' }]))[0];
  denied('prescription medicine needs Rx reference', await rpc(D, 'complete_sale', { p_lines: [{ product_id: coartem.id, batch_id: c1.id, quantity_sell: 1, quantity_base: 24, unit_price: 9000 }], p_payments: [{ method: 'cash', amount: 9000 }] }), /prescription/i);
  denied('credit without customer refused', await rpc(D, 'complete_sale', { p_prescription_ref: 'Dr. A, RX-1', p_lines: [{ product_id: coartem.id, batch_id: c1.id, quantity_sell: 1, quantity_base: 24, unit_price: 9000 }], p_payments: [{ method: 'cash', amount: 4000 }] }), /customer/);
  const cust = (await q(A, { table: 'customers', action: 'insert', payload: { name: 'Mama Grace', credit_limit: 20000, opening_balance: 5000 }, returning: true, select: '*', single: 'single' })).data;
  denied('credit limit enforced', await rpc(D, 'complete_sale', { p_customer_id: cust.id, p_prescription_ref: 'RX-2', p_lines: [{ product_id: coartem.id, batch_id: c1.id, quantity_sell: 2, quantity_base: 48, unit_price: 9000 }], p_payments: [] }), /credit limit/);
  const credit = await rpc(D, 'complete_sale', { p_customer_id: cust.id, p_prescription_ref: 'RX-3', p_lines: [{ product_id: coartem.id, batch_id: c1.id, quantity_sell: 1, quantity_base: 24, unit_price: 9000 }], p_payments: [{ method: 'mobile_money', amount: 4000, reference: 'MTN123' }] });
  ok('partial credit sale with mobile money', credit);
  check('customer owes 5,000 opening + 5,000 sale', near((await rpc(A, 'customer_balances')).data[cust.id], 10000));
  denied('overpayment of debt refused', await rpc(D, 'receive_customer_payment', { p_customer_id: cust.id, p_amount: 20000, p_method: 'cash' }), /cannot be more/);
  const rc = await rpc(D, 'receive_customer_payment', { p_customer_id: cust.id, p_amount: 7000, p_method: 'cash' });
  ok('receive customer payment', rc);
  check('payment cleared opening balance first, then sale', rc.data?.allocations?.[0]?.opening_balance && near(rc.data?.remaining, 3000), rc.data);
  const creditSale = (await select(A, 'sales', [{ op: 'eq', field: 'id', value: credit.data.id }]))[0];
  check('credit sale balance reduced to 3,000', near(creditSale.balance, 3000) && creditSale.payment_status === 'partial');
  const linkedCustomer = (await q(A, { table: 'customers', action: 'insert', payload: { name: 'Multi-product credit customer', credit_limit: 100000 }, returning: true, select: '*', single: 'single' })).data;
  const linkedSale = await rpc(D, 'complete_sale', { p_customer_id: linkedCustomer.id, p_prescription_ref: 'RX-MULTI', p_lines: [
    { product_id: coartem.id, batch_id: c1.id, quantity_sell: 1, quantity_base: 24, unit_price: 9000, unit: 'pack' },
    { product_id: para.id, batch_id: p1.id, quantity_sell: 1, quantity_base: 10, unit_price: 1000, unit: 'strip' },
  ], p_payments: [] });
  ok('credit customer sale supports multiple catalog products', linkedSale);
  const linkedItems = (await select(A, 'sale_items', [{ op: 'eq', field: 'sale_id', value: linkedSale.data?.id }])).sort((a, b) => a.product_id.localeCompare(b.product_id));
  check('multi-product credit sale preserves each product, quantity, and cost on the statement source records', linkedItems.length === 2 && linkedItems.every((item) => Number(item.quantity_sell) === 1 && Number(item.quantity_base) > 0 && Number(item.cost_price) >= 0) && new Set(linkedItems.map((item) => item.product_id)).size === 2);
  const saleItemsForStatement = (await q(A, { table: 'sales', select: 'sale_items(product_name, quantity_sell, quantity_base, unit, cost_price)', filters: [{ op: 'eq', field: 'id', value: linkedSale.data?.id }] })).data?.[0]?.sale_items || [];
  check('customer statement query returns linked product names, quantities, and costs', saleItemsForStatement.length === 2 && saleItemsForStatement.some((item) => item.product_name === coartem.name && Number(item.quantity_sell) === 1 && Number(item.cost_price) >= 0) && saleItemsForStatement.some((item) => item.product_name === para.name && Number(item.quantity_sell) === 1 && Number(item.cost_price) >= 0));
  const customerPageCreditRows = (await q(A, { table: 'sales', select: 'balance, status, sale_items(product_name, quantity_sell, unit, cost_price)', filters: [{ op: 'eq', field: 'customer_id', value: linkedCustomer.id }] })).data || [];
  check('customer credit page can load outstanding sale products, quantities, and costs', customerPageCreditRows.some((row) => row.balance > 0 && row.status !== 'voided' && row.sale_items.length === 2 && row.sale_items.every((item) => item.product_name && Number(item.quantity_sell) > 0 && Number(item.cost_price) >= 0)));

  console.log('\nVoids');
  denied('dispenser cannot void', await rpc(D, 'void_sale', { p_sale_id: sale.data.id, p_reason: 'mistake' }), /administrator/);
  const p0Before = (await select(A, 'batches', [{ op: 'eq', field: 'id', value: p0.id }]))[0].quantity_base;
  ok('admin voids cash sale', await rpc(A, 'void_sale', { p_sale_id: sale.data.id, p_reason: 'Keyed wrong item' }));
  const p0After = (await select(A, 'batches', [{ op: 'eq', field: 'id', value: p0.id }]))[0].quantity_base;
  check('void restored 20 tablets to batch P0', near(p0After - p0Before, 20));
  denied('sale with debt payments cannot be voided', await rpc(A, 'void_sale', { p_sale_id: credit.data.id, p_reason: 'test' }), /paid towards|debt payments/);

  console.log('\nExpenses & supplier payment');
  const exp = await rpc(D, 'record_expense', { p_category: 'Electricity (UMEME)', p_amount: 30000, p_payment_method: 'mobile_money', p_expense_date: iso(today) });
  ok('dispenser records an expense', exp);
  denied('future-dated expense refused', await rpc(A, 'record_expense', { p_category: 'Rent', p_amount: 1, p_expense_date: daysFromNow(3) }), /future/);
  ok('admin voids the expense', await rpc(A, 'void_expense', { p_expense_id: exp.data.id, p_reason: 'Duplicate entry' }));
  ok('record rent expense', await rpc(A, 'record_expense', { p_category: 'Rent', p_amount: 500000, p_payment_method: 'bank' }));
  ok('pay supplier 120,000', await rpc(A, 'pay_supplier', { p_supplier_id: supplier.id, p_amount: 120000, p_method: 'bank' }));
  supBal = (await rpc(A, 'supplier_balances')).data[supplier.id];
  check('supplier balance now 25,000', near(supBal, 25000), supBal);

  console.log('\nBatches & stocktake');
  ok('add opening-stock batch', await rpc(A, 'add_batch', { p_product_id: coartem.id, p_batch_no: 'C2', p_manufacture_date: daysFromNow(-10), p_expiry_date: daysFromNow(700), p_quantity_base: 48, p_purchase_cost: 250 }));
  ok('quarantine batch', await rpc(A, 'set_batch_status', { p_batch_id: p0.id, p_status: 'quarantined', p_reason: 'Damaged packs' }));
  denied('quarantined batch cannot be sold', await rpc(D, 'complete_sale', { p_lines: [{ product_id: para.id, batch_id: p0.id, quantity_sell: 1, quantity_base: 10, unit_price: 1000 }], p_payments: [{ method: 'cash', amount: 1000 }] }), /not available/);
  ok('dispose quarantined batch (write-off)', await rpc(A, 'set_batch_status', { p_batch_id: p0.id, p_status: 'disposed', p_reason: 'Destroyed per NDA guidance' }));
  const st = (await q(D, { table: 'stocktakes', action: 'insert', payload: { reference: 'ST-TEST-1', status: 'in_progress' }, returning: true, select: '*', single: 'single' })).data;
  const p1Now = (await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0].quantity_base;
  await q(D, { table: 'stocktake_items', action: 'insert', payload: [{ stocktake_id: st.id, product_id: para.id, system_qty: p1Now, counted_qty: p1Now - 7 }, { stocktake_id: st.id, product_id: coartem.id, system_qty: 216, counted_qty: 218 }] });
  const done = await rpc(A, 'complete_stocktake', { p_stocktake_id: st.id, p_apply: true });
  ok('complete stocktake while requesting legacy automatic adjustment', done);
  check('stocktake records shortages and surpluses without posting inventory changes', near(done.data?.shortage_qty, 7) && near(done.data?.surplus_qty, 2)
    && (await select(A, 'stocktakes', [{ op: 'eq', field: 'id', value: st.id }]))[0]?.adjustments_posted === false
    && near((await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0].quantity_base, p1Now)
    && !(await select(A, 'stock_ledger', [{ op: 'eq', field: 'stocktake_id', value: st.id }, { op: 'eq', field: 'movement_type', value: 'stocktake_adjustment' }])).length);
  denied('completed stocktake is locked', await q(D, { table: 'stocktake_items', action: 'update', filters: [{ op: 'eq', field: 'stocktake_id', value: st.id }], payload: { counted_qty: 1 } }), /closed/);
  const paraStocktakeLine = (await select(A, 'stocktake_items', [{ op: 'eq', field: 'stocktake_id', value: st.id }, { op: 'eq', field: 'product_id', value: para.id }]))[0];
  ok('main admin creates a stocktake correction administrator', await rpc(A, 'admin_create_staff', { p_email: 'stocktake-manager@pharmacy.ug', p_password: 'mgr123', p_full_name: 'Stocktake Manager', p_role: 'admin' }));
  const stocktakeManagerLogin = (await call('/api/auth/signin', { username: 'stocktake-manager', password: 'mgr123' })).body;
  const stocktakeManager = session(stocktakeManagerLogin);
  const stocktakeManagerId = stocktakeManagerLogin.user.id;
  denied('completed stocktake edits cannot change inventory outside the POS correction action', await rpc(stocktakeManager, 'edit_closed_stocktake', { p_stocktake_id: st.id, p_operation_id: 'closed-edit-denied-1', p_expected_edit_count: 0, p_reason: 'Correct physical count', p_items: [{ id: paraStocktakeLine.id, counted_qty: p1Now - 8, notes: null }] }), /Use Correct in POS/);
  const workbookStocktake = (await q(A, { table: 'stocktakes', action: 'insert', payload: { reference: 'ST-EXCEL-IMPORT-TEST', status: 'in_progress' }, returning: true, select: '*', single: 'single' })).data;
  const importBatch = (await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0];
  const importProduct = (await select(A, 'products', [{ op: 'eq', field: 'id', value: para.id }]))[0];
  const importItem = (await q(A, { table: 'stocktake_items', action: 'insert', payload: { stocktake_id: workbookStocktake.id, product_id: para.id, system_qty: importBatch.quantity_base, counted_qty: importBatch.quantity_base, revision: 0 }, returning: true, select: '*', single: 'single' })).data;
  const importId = crypto.randomUUID();
  const stocktakeTemplate = stocktakeWorkbook.buildStocktakeWorkbook(
    XLSX, readStocktakeTemplate(), workbookStocktake, [{ product: importProduct, item: importItem }], [importBatch], await select(A, 'categories'), await select(A, 'suppliers'), importId,
  );
  const workbook = stocktakeTemplate.workbook;
  const currentSheet = workbook.Sheets.Stocktake;
  const stocktakeRows = XLSX.utils.sheet_to_json(currentSheet, { header: 1, defval: null });
  const currentHeaders = stocktakeRows[0];
  const countColumn = 12;
  currentSheet[XLSX.utils.encode_cell({ r: 1, c: countColumn })] = { t: 'n', v: Number(importBatch.quantity_base) + 3 };
  const newRowIndex = stocktakeRows.findIndex((row, index) => index > 0 && row[0] === 'New');
  const newValues = {
    1: 'Stocktake Workbook Integration Test (Brand Test)',
    2: 'Stocktake Import Test Category',
    3: 'medicine',
    4: 'tablet',
    5: 'Test medicine',
    6: '250mg',
    7: 'tablet',
    8: 'ST-WORKBOOK-LOT',
    9: daysFromNow(-10),
    10: daysFromNow(365),
    12: 20,
    14: 'ST-WORKBOOK-TEST',
    19: 'active',
    20: 'tablet',
    21: 1,
    22: 'box',
    23: 100,
    24: 150,
    30: 'box',
    31: 100,
    32: 'Yes',
    33: 'Yes',
    34: 'Yes',
  };
  for (const [column, value] of Object.entries(newValues)) {
    currentSheet[XLSX.utils.encode_cell({ r: newRowIndex, c: Number(column) })] = typeof value === 'number' ? { t: 'n', v: value } : { t: 's', v: value };
  }
  currentSheet.B2 = { ...currentSheet.B2, t: 's', v: 'Edited display text must not replace the existing product' };
  currentSheet.AC2 = { ...currentSheet.AC2, t: 'n', v: 999 };
  const stocktakeWorkbookBytes = workbookDropdowns.serializeWorkbookWithDropdowns(
    XLSX, workbook, stocktakeTemplate.lists, stocktakeTemplate.rules, stocktakeTemplate.dropdownPlacement,
  );
  const stocktakeZip = unzipSync(stocktakeWorkbookBytes);
  const stocktakeSheetXml = strFromU8(stocktakeZip['xl/worksheets/sheet1.xml']);
  const stocktakeNamesXml = strFromU8(stocktakeZip['xl/workbook.xml']);
  const roundTripWorkbook = XLSX.read(stocktakeWorkbookBytes, { type: 'array', cellStyles: true });
  const listsRows = XLSX.utils.sheet_to_json(roundTripWorkbook.Sheets.Lists, { header: 1, defval: null });
  const namedCategoryRanges = roundTripWorkbook.Workbook.Names.filter((name) => name.Name === 'PM_Categories');
  const stocktakeWorkbookChecks = {
    suppliedTemplateTabs: roundTripWorkbook.SheetNames.join(',') === 'Stocktake,Lists,Help,_System'
      && roundTripWorkbook.Workbook.Sheets.filter((sheet) => !sheet.Hidden).map((sheet) => sheet.name).join(',') === 'Stocktake,Lists,Help',
    categoryDropdown: stocktakeSheetXml.includes('sqref="C2:C521"'),
    topToBottomDropdownColumns: stocktakeSheetXml.includes('sqref="AG2:AG521"')
      && stocktakeSheetXml.includes('sqref="AM2:AM521"'),
    cellDropdownArrowEnabled: stocktakeSheetXml.includes('showDropDown="0"'),
    editableDropdownWarning: stocktakeSheetXml.includes('errorStyle="warning"'),
    namedCategoryList: stocktakeNamesXml.includes('PM_Categories'),
    templateListsAreVertical: listsRows[0][0] === 'RowTypes' && listsRows[1][1] === 'Analgesics & Antipyretics'
      && listsRows[1][2] === 'tablet' && listsRows.length >= 101,
    namedRangeReplacedOnce: namedCategoryRanges.length === 1
      && namedCategoryRanges[0].Ref.replace(/'/g, '').includes('Lists!$B$2:$B$101'),
    hiddenIdentityColumns: roundTripWorkbook.Sheets.Stocktake['!cols'][39].hidden === true
      && roundTripWorkbook.Workbook.Sheets.find((sheet) => sheet.name === '_System')?.Hidden === 1,
    exactTemplateHeaders: currentHeaders[0] === 'Row type\r\n[PRE-FILLED]' && currentHeaders[12] === 'Counted qty\r\n[REQUIRED]',
    noExtraDropdownTab: !roundTripWorkbook.SheetNames.includes('Dropdown options'),
  };
  check('stocktake workbook adopts the supplied three-tab layout with vertical dropdowns and hidden identity data',
    Object.values(stocktakeWorkbookChecks).every(Boolean), stocktakeWorkbookChecks);
  const parsedWorkbook = stocktakeWorkbook.parseStocktakeWorkbook(
    XLSX, roundTripWorkbook, workbookStocktake.id,
    await select(A, 'products'), await select(A, 'suppliers'),
  );
  check('template parser keeps exact existing identity and splits new product name from brand',
    !parsedWorkbook.errors.length && parsedWorkbook.existingProducts.length === 1 && parsedWorkbook.newProductCount === 1
      && parsedWorkbook.newProducts[0].name === 'Stocktake Workbook Integration Test'
      && parsedWorkbook.newProducts[0].brand_name === 'Brand Test'
      && parsedWorkbook.optionalFieldsMissing.some((field) => field.field === 'min_stock')
      && parsedWorkbook.optionalFieldsMissing.some((field) => field.field === 'max_stock'),
    { errors: parsedWorkbook.errors, optionalFieldsMissing: parsedWorkbook.optionalFieldsMissing });
  const flexibleHeaders = [
    'Record type', 'Product name', 'Strength', 'Batch / lot number', 'System stock', 'Counted quantity',
    'Product code / SKU', 'Smallest stock unit', 'Unit sold to customer', 'Stock units in 1 selling unit',
    'Unit bought from supplier', 'Stock units in 1 purchase unit', 'Selling price per selling unit',
    'Minimum stock', 'Maximum stock', 'Item type', 'Expiry date',
  ];
  const flexibleWorkbook = XLSX.utils.book_new();
  const flexibleExistingCount = Number(importBatch.quantity_base) + 3;
  const flexibleNewRow = [
    'New', 'Flexible Import New Product', '100mg', 'FLEX-BATCH-1', '', 5, 'FLEXIBLE-IMPORT-TEST',
    'piece', 'piece', 1, 'box', 12, 100, 7, 30, 'other', '2028-12-31',
  ];
  const flexibleRows = [
    ['Pharmacy cycle count'],
    [],
    flexibleHeaders,
    ['Existing', productDisplay.productNameWithBrand(importProduct), importProduct.strength, importBatch.batch_no,
      importBatch.quantity_base, flexibleExistingCount, '', '', '', '', '', '', '', '', '', '2028-12-31'],
    flexibleNewRow,
  ];
  XLSX.utils.book_append_sheet(flexibleWorkbook, XLSX.utils.aoa_to_sheet(flexibleRows), 'Cycle Count');
  const flexibleImportId = crypto.randomUUID();
  const parsedFlexible = stocktakeWorkbook.parseStocktakeWorkbook(
    XLSX, flexibleWorkbook, workbookStocktake.id, await select(A, 'products'), await select(A, 'suppliers'),
    {
      importId: flexibleImportId,
      stocktakeProducts: [{ product: importProduct, item: importItem }],
      stocktakeBatches: [importBatch],
    },
  );
  check('flexible workbook scans a named sheet and maps headers below title rows',
    !parsedFlexible.errors.length && parsedFlexible.existingProducts.length === 1
      && parsedFlexible.existingProducts[0].batches[0].counted_quantity === flexibleExistingCount
      && parsedFlexible.newProducts.length === 1
      && parsedFlexible.newProducts[0].name === 'Flexible Import New Product'
      && parsedFlexible.newProducts[0].min_stock === 7 && parsedFlexible.newProducts[0].max_stock === 30
      && !parsedFlexible.optionalFieldsMissing.some((field) => field.field === 'min_stock' || field.field === 'max_stock'),
    { errors: parsedFlexible.errors, optionalFieldsMissing: parsedFlexible.optionalFieldsMissing });
  const relabelledExistingWorkbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(relabelledExistingWorkbook, XLSX.utils.aoa_to_sheet([
    ['Pharmacy cycle count'],
    [],
    flexibleHeaders,
    ['New', productDisplay.productNameWithBrand(importProduct), importProduct.strength, importBatch.batch_no,
      importBatch.quantity_base, flexibleExistingCount, '', '', '', '', '', '', '', '', '', ''],
  ]), 'Cycle Count');
  const parsedRelabelledExisting = stocktakeWorkbook.parseStocktakeWorkbook(
    XLSX, relabelledExistingWorkbook, workbookStocktake.id, await select(A, 'products'), await select(A, 'suppliers'),
    {
      importId: crypto.randomUUID(),
      stocktakeProducts: [{ product: importProduct, item: importItem }],
      stocktakeBatches: [importBatch],
    },
  );
  check('flexible stocktake treats a catalog match in the open stocktake as existing even if an external sheet says New',
    !parsedRelabelledExisting.errors.length
      && parsedRelabelledExisting.existingProducts.length === 1
      && parsedRelabelledExisting.existingProducts[0].batches[0].counted_quantity === flexibleExistingCount
      && parsedRelabelledExisting.newProductCount === 0,
    parsedRelabelledExisting.errors);
  const sharedStocktakeHeaders = [
    'Row type\r\n[PRE-FILLED]', 'Product name and brand\r\n[REQUIRED]', 'Category\r\n[OPTIONAL]', 'Item type',
    'Dosage form\r\n[OPTIONAL]', 'Generic name\r\n[OPTIONAL]', 'Strength / size\r\n[OPTIONAL]', 'Smallest unit\r\n[REQUIRED]',
    'Batch / lot no.\r\n[REQUIRED IF TRACKED]', 'Mfg date\r\n[REQUIRED IF TRACKED]', 'Expiry date\r\n[REQUIRED IF TRACKED]',
    'System stock\r\n[PRE-FILLED]', 'Counted qty\r\n[REQUIRED]', 'Barcode\r\n[OPTIONAL]', 'Product code / SKU\r\n[OPTIONAL]',
    'Active ingredient\r\n[OPTIONAL]', 'NDA / UNBS number\r\n[OPTIONAL]', 'Usual supplier name\r\n[OPTIONAL]',
    'Shelf / location\r\n[OPTIONAL]', 'Product status (active, inactive, discontinued)', 'Unit sold to customer\r\n[REQUIRED]',
    'Stock units in 1 selling unit\r\n[REQUIRED]', 'Unit bought from supplier\r\n[REQUIRED]',
    'Stock units in 1 purchase unit\r\n[REQUIRED]', 'Selling price per selling unit (UGX)',
    'Wholesale selling price (UGX)', 'Price per purchase pack (UGX)',
    'Last cost per smallest stock unit (UGX)\r\n[OPTIONAL]', 'Minimum stock (smallest stock units)',
    'Maximum stock (smallest stock units)', 'Reorder pack unit (stock, selling, or purchase unit)',
    'Stock units in 1 reorder pack', 'Track batch / lot number?', 'Track expiry date?', 'Track manufactured date?',
    'Prescription only?', 'Controlled / scheduled medicine?', 'Restrict sales to larger units?',
    'Restrict sales to smaller units?', '__ProductId', '__StocktakeItemId', '__ItemRevision', '__BatchId',
    '__ExpectedBatchQuantity',
  ];
  const sharedStocktakeRow = (batch, quantity, expiry) => {
    const values = {
      'Row type\r\n[PRE-FILLED]': 'New',
      'Product name and brand\r\n[REQUIRED]': 'Shared stocktake format item',
      'Category\r\n[OPTIONAL]': 'Analgesics & Antipyretics',
      'Item type': 'medicine',
      'Dosage form\r\n[OPTIONAL]': 'tablet',
      'Generic name\r\n[OPTIONAL]': 'Shared item',
      'Strength / size\r\n[OPTIONAL]': '500 mg',
      'Smallest unit\r\n[REQUIRED]': 'tablet',
      'Batch / lot no.\r\n[REQUIRED IF TRACKED]': batch,
      'Mfg date\r\n[REQUIRED IF TRACKED]': '2026-01-01',
      'Expiry date\r\n[REQUIRED IF TRACKED]': expiry,
      'Counted qty\r\n[REQUIRED]': quantity,
      'Product code / SKU\r\n[OPTIONAL]': 'SHARED-STOCKTAKE-001',
      'Active ingredient\r\n[OPTIONAL]': 'Shared item',
      'Usual supplier name\r\n[OPTIONAL]': 'AFYA',
      'Shelf / location\r\n[OPTIONAL]': 'Shelf A1',
      'Product status (active, inactive, discontinued)': 'active',
      'Unit sold to customer\r\n[REQUIRED]': 'strip',
      'Stock units in 1 selling unit\r\n[REQUIRED]': 10,
      'Unit bought from supplier\r\n[REQUIRED]': 'box',
      'Stock units in 1 purchase unit\r\n[REQUIRED]': 100,
      'Selling price per selling unit (UGX)': 1000,
      'Wholesale selling price (UGX)': 850,
      'Price per purchase pack (UGX)': 10000,
      'Last cost per smallest stock unit (UGX)\r\n[OPTIONAL]': 60,
      'Minimum stock (smallest stock units)': 100,
      'Maximum stock (smallest stock units)': 3600,
      'Reorder pack unit (stock, selling, or purchase unit)': 'purchase',
      'Stock units in 1 reorder pack': 100,
      'Track batch / lot number?': 'Yes',
      'Track expiry date?': 'Yes',
      'Track manufactured date?': 'Yes',
      'Prescription only?': 'No',
      'Controlled / scheduled medicine?': 'No',
      'Restrict sales to larger units?': 'No',
      'Restrict sales to smaller units?': 'No',
    };
    return sharedStocktakeHeaders.map((header) => values[header] ?? null);
  };
  const sharedStocktakeWorkbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(sharedStocktakeWorkbook, XLSX.utils.aoa_to_sheet([
    sharedStocktakeHeaders,
    sharedStocktakeRow('SHARED-BATCH-A', 1200, '2028-06-30'),
    sharedStocktakeRow('SHARED-BATCH-B', 100, '2027-06-30'),
  ]), 'Stocktake');
  XLSX.utils.book_append_sheet(sharedStocktakeWorkbook, XLSX.utils.aoa_to_sheet([['Lists'], ['Example']]), 'Lists');
  XLSX.utils.book_append_sheet(sharedStocktakeWorkbook, XLSX.utils.aoa_to_sheet([['Help'], ['Enter one row per batch']]), 'Help');
  const parsedSharedStocktake = stocktakeWorkbook.parseStocktakeWorkbook(
    XLSX, sharedStocktakeWorkbook, workbookStocktake.id, await select(A, 'products'),
    [...await select(A, 'suppliers'), { name: 'AFYA' }],
    { importId: crypto.randomUUID(), stocktakeProducts: [{ product: importProduct, item: importItem }], stocktakeBatches: [importBatch] },
  );
  check('shared stocktake workbook with system-template tabs but no hidden identity sheet uses flexible headers and combines batches safely',
    !parsedSharedStocktake.errors.length
      && parsedSharedStocktake.mode === 'new_products_only'
      && parsedSharedStocktake.newProductCount === 1
      && parsedSharedStocktake.newProducts[0].initial_quantity === 1300
      && parsedSharedStocktake.newProducts[0].lots.length === 2,
    parsedSharedStocktake.errors);
  const missingFlexibleRows = flexibleRows.map((row) => [...row]);
  missingFlexibleRows[4][7] = '';
  missingFlexibleRows[4][13] = '';
  missingFlexibleRows[4][14] = '';
  const missingFlexibleWorkbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(missingFlexibleWorkbook, XLSX.utils.aoa_to_sheet(missingFlexibleRows), 'Cycle Count');
  const parsedMissingFlexible = stocktakeWorkbook.parseStocktakeWorkbook(
    XLSX, missingFlexibleWorkbook, workbookStocktake.id, await select(A, 'products'), await select(A, 'suppliers'),
    {
      importId: crypto.randomUUID(),
      stocktakeProducts: [{ product: importProduct, item: importItem }],
      stocktakeBatches: [importBatch],
    },
  );
  check('blank optional min/max fields are reported while missing mandatory product units block import',
    parsedMissingFlexible.errors.some((error) => error.toLowerCase().includes('smallest stock unit'))
      && parsedMissingFlexible.optionalFieldsMissing.some((field) => field.field === 'min_stock')
      && parsedMissingFlexible.optionalFieldsMissing.some((field) => field.field === 'max_stock'),
    { errors: parsedMissingFlexible.errors, optionalFieldsMissing: parsedMissingFlexible.optionalFieldsMissing });
  const partialBatch = { ...importBatch, id: crypto.randomUUID(), batch_no: 'ST-PARTIAL-TEST-SECOND', quantity_base: Number(importBatch.quantity_base) + 1 };
  const partialTemplate = stocktakeWorkbook.buildStocktakeWorkbook(
    XLSX, readStocktakeTemplate(), workbookStocktake, [{ product: importProduct, item: importItem }], [importBatch, partialBatch],
    await select(A, 'categories'), await select(A, 'suppliers'), crypto.randomUUID(),
  );
  const partialSheet = partialTemplate.workbook.Sheets.Stocktake;
  partialSheet[XLSX.utils.encode_cell({ r: 1, c: countColumn })] = { t: 'n', v: Number(importBatch.quantity_base) + 1 };
  const parsedPartial = stocktakeWorkbook.parseStocktakeWorkbook(
    XLSX, partialTemplate.workbook, workbookStocktake.id, await select(A, 'products'), await select(A, 'suppliers'),
  );
  check('partial existing batch counts are rejected before stocktake application',
    parsedPartial.errors.some((error) => error.includes('enter a physical count for every Existing row')), parsedPartial.errors);
  const multipleBatchRows = flexibleRows.map((row) => [...row]);
  multipleBatchRows.splice(4, 1);
  multipleBatchRows[3][3] = '';
  const multipleBatchWorkbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(multipleBatchWorkbook, XLSX.utils.aoa_to_sheet(multipleBatchRows), 'Cycle Count');
  const parsedAmbiguousBatch = stocktakeWorkbook.parseStocktakeWorkbook(
    XLSX, multipleBatchWorkbook, workbookStocktake.id, await select(A, 'products'), await select(A, 'suppliers'),
    {
      importId: crypto.randomUUID(),
      stocktakeProducts: [{ product: importProduct, item: importItem }],
      stocktakeBatches: [importBatch, partialBatch],
    },
  );
  check('flexible upload refuses aggregate counts when an existing product has multiple active batches',
    parsedAmbiguousBatch.errors.some((error) => error.includes('multiple active batches')),
    parsedAmbiguousBatch.errors);
  const failedImport = await rpc(A, 'import_stocktake_workbook', {
    p_stocktake_id: workbookStocktake.id, p_import_id: parsedWorkbook.importId,
    p_existing_products: parsedWorkbook.existingProducts,
    p_new_products: [{ ...parsedWorkbook.newProducts[0], sell_price: -1 }],
  });
  check('invalid new product prevents every stocktake workbook change',
    !!failedImport.error && near((await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0].quantity_base, importBatch.quantity_base)
      && !(await select(A, 'products', [{ op: 'eq', field: 'product_code', value: 'ST-WORKBOOK-TEST' }])).length
      && (await select(A, 'stocktakes', [{ op: 'eq', field: 'id', value: workbookStocktake.id }]))[0]?.status === 'in_progress', failedImport);
  const newProductsWithStockLevels = parsedWorkbook.newProducts.map((product) => ({ ...product, min_stock: 5, max_stock: 100 }));
  const importedWorkbook = await rpc(A, 'import_stocktake_workbook', {
    p_stocktake_id: workbookStocktake.id, p_import_id: parsedWorkbook.importId,
    p_existing_products: parsedWorkbook.existingProducts, p_new_products: newProductsWithStockLevels,
  });
  ok('apply stocktake workbook with exact count adjustment and new product opening stock', importedWorkbook);
  const importedProduct = (await select(A, 'products', [{ op: 'eq', field: 'product_code', value: 'ST-WORKBOOK-TEST' }]))[0];
  const unchangedExistingProduct = (await select(A, 'products', [{ op: 'eq', field: 'id', value: importProduct.id }]))[0];
  const importedBatch = (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: importedProduct?.id }]))[0];
  const importedLedger = await select(A, 'stock_ledger', [{ op: 'eq', field: 'stocktake_id', value: workbookStocktake.id }, { op: 'eq', field: 'movement_type', value: 'stocktake_adjustment' }]);
  check('workbook import updates exact batch quantity, creates one new product and lot, and records both adjustments',
    near((await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0].quantity_base, Number(importBatch.quantity_base) + 3)
      && importedProduct?.name === 'Stocktake Workbook Integration Test'
      && importedProduct?.brand_name === 'Brand Test'
      && importedProduct?.min_stock === 5 && importedProduct?.max_stock === 100
      && unchangedExistingProduct?.name === importProduct.name && unchangedExistingProduct?.min_stock === importProduct.min_stock
      && near(importedBatch?.quantity_base, 20)
      && importedLedger.length === 2
      && (await select(A, 'stocktakes', [{ op: 'eq', field: 'id', value: workbookStocktake.id }]))[0]?.status === 'completed');
  denied('the same downloaded workbook cannot be applied twice', await rpc(A, 'import_stocktake_workbook', {
    p_stocktake_id: workbookStocktake.id, p_import_id: parsedWorkbook.importId,
    p_existing_products: parsedWorkbook.existingProducts, p_new_products: parsedWorkbook.newProducts,
  }), /already been applied/);
  const newOnlyStocktake = (await q(A, { table: 'stocktakes', action: 'insert', payload: { reference: 'ST-NEW-ONLY-TEST', status: 'in_progress' }, returning: true, select: '*', single: 'single' })).data;
  const newOnlyExistingBatch = (await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0];
  const newOnlyExistingItem = (await q(A, { table: 'stocktake_items', action: 'insert', payload: {
    stocktake_id: newOnlyStocktake.id, product_id: para.id, system_qty: newOnlyExistingBatch.quantity_base, counted_qty: null, revision: 0,
  }, returning: true, select: '*', single: 'single' })).data;
  const newOnlyId = crypto.randomUUID();
  const newOnlyTemplate = stocktakeWorkbook.buildStocktakeWorkbook(
    XLSX, readStocktakeTemplate(), newOnlyStocktake, [{ product: importProduct, item: newOnlyExistingItem }], [newOnlyExistingBatch],
    await select(A, 'categories'), await select(A, 'suppliers'), newOnlyId,
  );
  const newOnlyWorkbook = newOnlyTemplate.workbook;
  const newOnlySheet = newOnlyWorkbook.Sheets.Stocktake;
  const newOnlyRows = XLSX.utils.sheet_to_json(newOnlySheet, { header: 1, defval: null });
  const newOnlyRowIndex = newOnlyRows.findIndex((row, index) => index > 0 && row[0] === 'New');
  const newOnlyValues = {
    1: 'Stocktake New-Only Integration Test',
    3: 'other',
    7: 'piece',
    12: 4,
    14: 'ST-NEW-ONLY-TEST',
    19: 'active',
    20: 'piece',
    21: 1,
    22: 'piece',
    23: 1,
    24: 100,
    8: 'ST-NEW-ONLY-BATCH',
    10: '2028-12-31',
  };
  for (const [column, value] of Object.entries(newOnlyValues)) {
    newOnlySheet[XLSX.utils.encode_cell({ r: newOnlyRowIndex, c: Number(column) })] = typeof value === 'number' ? { t: 'n', v: value } : { t: 's', v: value };
  }
  const newOnlyWorkbookBytes = workbookDropdowns.serializeWorkbookWithDropdowns(
    XLSX, newOnlyWorkbook, newOnlyTemplate.lists, newOnlyTemplate.rules, newOnlyTemplate.dropdownPlacement,
  );
  const parsedNewOnly = stocktakeWorkbook.parseStocktakeWorkbook(
    XLSX, XLSX.read(newOnlyWorkbookBytes, { type: 'array' }), newOnlyStocktake.id,
    await select(A, 'products'), await select(A, 'suppliers'),
  );
  const appliedNewOnly = await rpc(A, 'import_stocktake_workbook', {
    p_stocktake_id: newOnlyStocktake.id, p_import_id: parsedNewOnly.importId,
    p_import_mode: parsedNewOnly.mode,
    p_existing_products: parsedNewOnly.existingProducts, p_new_products: parsedNewOnly.newProducts,
  });
  const newOnlyAddedProduct = (await select(A, 'products', [{ op: 'eq', field: 'product_code', value: 'ST-NEW-ONLY-TEST' }]))[0];
  const newOnlyStocktakeAfter = (await select(A, 'stocktakes', [{ op: 'eq', field: 'id', value: newOnlyStocktake.id }]))[0];
  const newOnlyExistingItemAfter = (await select(A, 'stocktake_items', [{ op: 'eq', field: 'id', value: newOnlyExistingItem.id }]))[0];
  check('new-products-only workbook adds opening stock without changing existing stock or closing the stocktake',
    !parsedNewOnly.errors.length && parsedNewOnly.mode === 'new_products_only' && parsedNewOnly.existingProducts.length === 0 && !appliedNewOnly.error
      && newOnlyAddedProduct && near((await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0].quantity_base, newOnlyExistingBatch.quantity_base)
      && newOnlyAddedProduct.min_stock === 0 && newOnlyAddedProduct.max_stock === 0
      && newOnlyExistingItemAfter?.counted_qty === null && newOnlyStocktakeAfter?.status === 'in_progress',
    { errors: parsedNewOnly.errors, result: appliedNewOnly });
  denied('new-products-only workbook cannot be applied twice', await rpc(A, 'import_stocktake_workbook', {
    p_stocktake_id: newOnlyStocktake.id, p_import_id: parsedNewOnly.importId, p_import_mode: parsedNewOnly.mode,
    p_existing_products: parsedNewOnly.existingProducts, p_new_products: parsedNewOnly.newProducts,
  }), /already been applied/);
  const controlledStockBefore = Number((await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0].quantity_base);
  ok('main admin disables controlled stock adjustments', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { stock_adjustments_enabled: false } }));
  denied('disabled setting blocks POS stock adjustment at the server', await rpc(A, 'adjust_stock_quantity', { p_batch_id: p1.id, p_quantity: controlledStockBefore + 1, p_reason: 'Stock correction test' }), /disabled in Settings/);
  const countOnly = (await q(A, { table: 'stocktakes', action: 'insert', payload: { reference: 'ST-COUNT-ONLY-TEST', status: 'in_progress' }, returning: true, select: '*', single: 'single' })).data;
  await q(A, { table: 'stocktake_items', action: 'insert', payload: { stocktake_id: countOnly.id, product_id: para.id, system_qty: controlledStockBefore, counted_qty: controlledStockBefore - 1 } });
  const countOnlyResult = await rpc(A, 'complete_stocktake', { p_stocktake_id: countOnly.id, p_apply: true });
  const countOnlyRow = (await select(A, 'stocktakes', [{ op: 'eq', field: 'id', value: countOnly.id }]))[0];
  check('stocktake completion never adjusts inventory even when POS adjustments are disabled and legacy apply is requested', !countOnlyResult.error && countOnlyRow?.adjustments_posted === false && near(countOnlyResult.data?.shortage_qty, 1) && near((await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0].quantity_base, controlledStockBefore));
  ok('main admin reenables controlled stock adjustments', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { stock_adjustments_enabled: true } }));
  const adjustmentReason = 'POS controlled quantity correction';
  const adjustment = await rpc(A, 'adjust_stock_quantity', { p_batch_id: p1.id, p_quantity: controlledStockBefore + 1, p_reason: adjustmentReason });
  ok('authorized POS quantity adjustment is recorded', adjustment);
  const adjustmentLedger = (await select(A, 'stock_ledger', [{ op: 'eq', field: 'reference', value: adjustment.data?.reference }]))[0];
  const adjustmentAudit = (await select(A, 'audit_log', [{ op: 'eq', field: 'entity', value: 'batch' }, { op: 'eq', field: 'entity_id', value: p1.id }, { op: 'eq', field: 'action', value: 'adjust_stock' }])).slice(-1)[0];
  check('POS adjustment records its reason, quantity delta, and audit history', adjustmentLedger?.reason === adjustmentReason && near(adjustmentLedger?.quantity_base, 1) && adjustmentAudit?.details?.reason === adjustmentReason && near(adjustmentAudit?.details?.change, 1));
  const posLinkedStocktake = (await q(A, { table: 'stocktakes', action: 'insert', payload: { reference: 'ST-POS-LINK-TEST', status: 'in_progress' }, returning: true, select: '*', single: 'single' })).data;
  const posLinkedSystemBefore = (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: para.id }, { op: 'eq', field: 'status', value: 'active' }])).reduce((sum, batch) => sum + Number(batch.quantity_base || 0), 0);
  const posLinkedCount = posLinkedSystemBefore + 2;
  const posLinkedItem = (await q(A, { table: 'stocktake_items', action: 'insert', payload: { stocktake_id: posLinkedStocktake.id, product_id: para.id, system_qty: posLinkedSystemBefore, counted_qty: posLinkedCount, revision: 0 }, returning: true, select: '*', single: 'single' })).data;
  const linkedBatchBefore = Number((await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0].quantity_base);
  denied('staff without stocktake POS correction permission cannot adjust a linked variance', await rpc(D, 'adjust_stock_quantity', { p_batch_id: p1.id, p_quantity: linkedBatchBefore + 1, p_reason: 'Stocktake permission check', p_stocktake_id: posLinkedStocktake.id, p_stocktake_item_id: posLinkedItem.id, p_stocktake_item_revision: posLinkedItem.revision }), /correct stocktake quantities from POS/);
  ok('main admin can disable linked POS correction for an administrator', await rpc(A, 'admin_update_staff', { p_user_id: stocktakeManagerId, p_role: 'admin', p_active: true, p_admin_permissions: { admin_adjust_stock_from_stocktake: true } }));
  denied('administrator with linked POS correction restricted cannot adjust a variance', await rpc(stocktakeManager, 'adjust_stock_quantity', { p_batch_id: p1.id, p_quantity: linkedBatchBefore + 1, p_reason: 'Stocktake permission check', p_stocktake_id: posLinkedStocktake.id, p_stocktake_item_id: posLinkedItem.id, p_stocktake_item_revision: posLinkedItem.revision }), /correct stocktake variances from POS/);
  const posLinkedComplete = await rpc(A, 'complete_stocktake', { p_stocktake_id: posLinkedStocktake.id, p_apply: true });
  check('count-only completed stocktake preserves variance until POS correction', !posLinkedComplete.error
    && near(posLinkedComplete.data?.surplus_qty, 2)
    && (await select(A, 'stocktakes', [{ op: 'eq', field: 'id', value: posLinkedStocktake.id }]))[0]?.adjustments_posted === false
    && near((await select(A, 'batches', [{ op: 'eq', field: 'id', value: p1.id }]))[0].quantity_base, linkedBatchBefore));
  const linkedAdjustment = await rpc(A, 'adjust_stock_quantity', {
    p_batch_id: p1.id,
    p_quantity: linkedBatchBefore + 2,
    p_reason: 'Stocktake ST-POS-LINK-TEST POS correction',
    p_stocktake_id: posLinkedStocktake.id,
    p_stocktake_item_id: posLinkedItem.id,
    p_stocktake_item_revision: posLinkedItem.revision,
  });
  ok('POS can apply a stocktake-linked batch correction', linkedAdjustment);
  const posLinkedItemAfter = (await select(A, 'stocktake_items', [{ op: 'eq', field: 'id', value: posLinkedItem.id }]))[0];
  const posLinkedSystemAfter = (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: para.id }, { op: 'eq', field: 'status', value: 'active' }])).reduce((sum, batch) => sum + Number(batch.quantity_base || 0), 0);
  check('linked POS correction refreshes the stocktake baseline and advances its revision', near(posLinkedItemAfter.system_qty, posLinkedSystemAfter) && posLinkedItemAfter.revision === 1 && near(posLinkedItemAfter.counted_qty, posLinkedSystemAfter));
  check('POS correction of a completed count-only stocktake refreshes baseline without a second variance posting', near(posLinkedItemAfter.system_qty, posLinkedSystemAfter)
    && posLinkedItemAfter.revision === 1
    && near(posLinkedItemAfter.counted_qty, posLinkedSystemAfter)
    && near((await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: para.id }, { op: 'eq', field: 'status', value: 'active' }])).reduce((sum, batch) => sum + Number(batch.quantity_base || 0), 0), posLinkedSystemAfter));
  denied('POS cannot post another correction for a stocktake row with no remaining variance', await rpc(A, 'adjust_stock_quantity', {
    p_batch_id: p1.id,
    p_quantity: linkedBatchBefore + 3,
    p_reason: 'No variance remains',
    p_stocktake_id: posLinkedStocktake.id,
    p_stocktake_item_id: posLinkedItemAfter.id,
    p_stocktake_item_revision: posLinkedItemAfter.revision,
  }), /no outstanding variance/);
  ok('main admin removes the stocktake correction test account', await rpc(A, 'admin_delete_user', { p_user_id: stocktakeManagerId }));

  console.log('\nAccounting');
  const je = await select(A, 'journal_entries');
  const dr = je.reduce((s, e) => s + e.debit, 0); const cr = je.reduce((s, e) => s + e.credit, 0);
  check(`journal balances (debits ${dr.toFixed(2)} = credits ${cr.toFixed(2)})`, near(dr, cr));
  const bySource = new Map(); for (const e of je) { const k = e.source_id || e.reference; const v = bySource.get(k) || 0; bySource.set(k, v + e.debit - e.credit); }
  check('every transaction is individually balanced', [...bySource.values()].every((v) => Math.abs(v) < 0.01));

  console.log('\nBusiness day closing');
  ok('close business day', await rpc(A, 'close_business_day', {}));
  denied('sales blocked while day closed', await rpc(D, 'complete_sale', { p_lines: [{ product_id: para.id, batch_id: p1.id, quantity_sell: 1, quantity_base: 10, unit_price: 1000 }], p_payments: [{ method: 'cash', amount: 1000 }] }), /closed/);
  ok('reopen business day', await rpc(A, 'reopen_business_day', {}));

  console.log('\nQueries & relations');
  const salesWithItems = (await q(A, { table: 'sales', select: '*, customer:customers(name), sale_items(*, product:products(name))', orders: [{ field: 'created_at', ascending: false }] })).data;
  check('nested relations resolve', salesWithItems.some((s) => s.customer?.name === 'Mama Grace' && s.sale_items?.[0]?.product?.name === 'Coartem 20/120'));
  const dispenserProducts = await select(D, 'products');
  check('dispenser product rows expose purchase costs without profit fields', dispenserProducts.some((p) => Number(p.purchase_price) > 0) && dispenserProducts.every((p) => !('profit' in p) && !('margin' in p)));

  console.log('\nBackups & crash recovery');
  const exported = (await call('/api/backup/export', undefined, A)).body.backup;
  check('backup export contains records', exported?.records?.length > 20);
  denied('dispenser cannot export backups', (await call('/api/backup/export', undefined, D)).body.error ? { error: { message: 'administrator' } } : null, /administrator/);
  const temporaryCategory = (await q(A, { table: 'categories', action: 'insert', payload: { name: 'Temp' }, returning: true, select: '*', single: 'single' })).data;
  ok('admin archives a category without physically deleting it', await rpc(A, 'archive_record', { p_table: 'categories', p_record_id: temporaryCategory.id, p_module: 'products' }));
  check('archived category remains recoverable and stored', (await select(A, 'categories', [{ op: 'eq', field: 'id', value: temporaryCategory.id }]))[0]?.archived_at && (await rpc(A, 'list_archived_records')).data?.some((record) => record.id === temporaryCategory.id));
  const beforeKill = (await select(A, 'sales')).length;
  await stop('SIGKILL');
  await start();
  const A2 = session((await call('/api/auth/signin', { username: 'owner', password: 'owner123' })).body);
  check('data survives a hard crash (change log replay)', (await select(A2, 'sales')).length === beforeKill);
  check('sign-in sessions survive a restart', (await call('/api/auth/session', undefined, A)).body.user?.id === adminLogin.user.id);
  const draftAfterRestart = await call(`/api/purchase-import-drafts?id=${encodeURIComponent(durablePurchaseImportDraftId)}`, undefined, A2);
  check('saved purchase import invoice, row statuses, units and stable line IDs survive a server restart', draftAfterRestart.status === 200
    && JSON.stringify(draftAfterRestart.body.draft.state) === JSON.stringify(durablePurchaseImportState)
    && draftAfterRestart.body.draft.status === 'open');
  const restore = await call('/api/backup/import', { backup: exported }, A2);
  check('restore backup', restore.body.ok === true && fs.existsSync(restore.body.safetyCopy), restore.body);
  check('automatic backup file created (catch-up at start or the 8 PM daily copy)', fs.readdirSync(path.join(DATA, 'backups')).some((f) => /^pharmacy-manager-\d{4}-\d{2}-\d{2}(-startup)?\.json$/.test(f)));


  console.log('\nPhone numbers, categories, test data & fresh start');
  const phoneCust = (await q(A2, { table: 'customers', action: 'insert', payload: { name: 'Phone Test', phone: '0778453970/0757138745' }, returning: true, select: '*', single: 'single' })).data;
  check('phone numbers are spaced automatically', phoneCust?.phone === '+256 778 453 970 / +256 757 138 745', phoneCust?.phone);
  const otcCat = (await q(A2, { table: 'categories', action: 'insert', payload: { name: 'OTC Test', medicine_class: 'otc' }, returning: true, select: '*', single: 'single' })).data;
  check('category stores OTC class', otcCat?.medicine_class === 'otc');
  // Practice data like Settings > Test data creates (everything marked DEMO).
  const dSup = (await q(A2, { table: 'suppliers', action: 'insert', payload: { name: 'DEMO - Supplier', credit_days: 30 }, returning: true, select: '*', single: 'single' })).data;
  const dCus = (await q(A2, { table: 'customers', action: 'insert', payload: { name: 'DEMO - Customer', credit_limit: 100000 }, returning: true, select: '*', single: 'single' })).data;
  const dProd = (await q(A2, { table: 'products', action: 'insert', payload: { name: 'DEMO - Paracetamol', product_code: 'DEMO-001', status: 'active', base_unit: 'tablet', sell_unit: 'strip', purchase_unit: 'box', sell_to_base: 10, purchase_to_base: 100, sell_price: 1000 }, returning: true, select: '*', single: 'single' })).data;
  ok('demo purchase', await rpc(A2, 'complete_purchase', { p_supplier_id: dSup.id, p_paid: 0, p_payment_method: 'cash', p_invoice_no: 'DEMO-INV-1', p_notes: 'DEMO test data', p_lines: [{ product_id: dProd.id, purchase_unit: 'box', purchase_to_base: 100, batch_no: 'DEMO-B1', manufacture_date: daysFromNow(-30), expiry_date: daysFromNow(400), quantity: 2, unit_cost: 5000, sell_price: 1000 }] }));
  const dBatch = (await select(A2, 'batches', [{ op: 'eq', field: 'product_id', value: dProd.id }]))[0];
  ok('demo credit sale', await rpc(A2, 'complete_sale', { p_customer_id: dCus.id, p_notes: 'DEMO test data', p_lines: [{ product_id: dProd.id, batch_id: dBatch.id, quantity_sell: 2, quantity_base: 20, unit_price: 1000 }], p_payments: [] }));
  ok('demo expense', await rpc(A2, 'record_expense', { p_category: 'Other', p_amount: 5000, p_payment_method: 'cash', p_description: 'DEMO test', p_reference: 'DEMO-EXP-1' }));
  const realSales = (await select(A2, 'sales')).filter((x) => x.customer_id !== dCus.id).length;
  const realProducts = (await select(A2, 'products')).filter((x) => x.id !== dProd.id).length;
  const summary = (await rpc(A2, 'demo_data_summary')).data;
  check('test data is found', summary?.products === 1 && summary.sales === 1 && summary.purchases === 1 && summary.expenses === 1, summary);
  const liveBackup = (await call('/api/backup/export', undefined, A2)).body.backup;
  check('live backup export includes real records but excludes credentials and linked DEMO data',
    Array.isArray(liveBackup?.records) && liveBackup.record_count === liveBackup.records.length
      && !liveBackup.records.some((record) => record.table === 'local_users' || record.data.id === dProd.id)
      && !liveBackup.records.some((record) => record.table === 'sales' && record.data.notes === 'DEMO test data')
      && liveBackup.records.some((record) => record.table === 'products' && record.data.id !== dProd.id));
  denied('dispenser cannot remove test data', await rpc(D, 'remove_demo_data'), /administrator/);
  ok('remove test data', await rpc(A2, 'remove_demo_data'));
  check('test records are gone', !(await select(A2, 'products')).some((x) => x.id === dProd.id) && !(await select(A2, 'customers')).some((x) => x.id === dCus.id) && !(await select(A2, 'suppliers')).some((x) => x.id === dSup.id) && !(await select(A2, 'stock_ledger')).some((x) => x.product_id === dProd.id));
  check('real records are kept', (await select(A2, 'sales')).length === realSales && (await select(A2, 'products')).length === realProducts);
  const je2 = await select(A2, 'journal_entries');
  check('books still balance after removing test data', near(je2.reduce((t, e) => t + e.debit, 0), je2.reduce((t, e) => t + e.credit, 0)));
  check('automatic backups are listed', (await call('/api/backup/list', undefined, A2)).body.files?.length > 0);
  const daily = (await call('/api/backup/list', undefined, A2)).body.files.find((f) => f.kind === 'daily');
  const fromDaily = await call('/api/backup/restore-file', { name: daily.name }, A2);
  check('restore from an automatic daily backup file', fromDaily.body.ok === true && fromDaily.body.imported > 0, fromDaily.body);
  const cashier = await rpc(A2, 'admin_create_staff', { p_email: 'cash@pharmacy.ug', p_password: 'cash123', p_full_name: 'Cashier One', p_role: 'dispenser', p_job_title: 'Cashier', p_dispenser_permissions: { can_manage_products: true, can_sell: false } });
  ok('create a cashier with a job title and starting restrictions', cashier);
  const cProf = (await select(A2, 'profiles')).find((x) => x.email === 'cash@pharmacy.ug');
  check('job title and restrictions are stored', cProf?.job_title === 'Cashier' && cProf.dispenser_permissions?.can_manage_products === true, cProf);
  const C = session((await call('/api/auth/signin', { username: 'cash', password: 'cash123' })).body);
  denied('cashier cannot add products', await q(C, { table: 'products', action: 'insert', payload: { name: 'X' } }), /not permitted/);
  ok('block selling for a store keeper', await rpc(A2, 'admin_update_staff', { p_user_id: cProf.id, p_role: 'dispenser', p_active: true, p_job_title: 'Store keeper', p_dispenser_permissions: { can_sell: true } }));
  denied('staff blocked from selling cannot make a sale', await rpc(C, 'complete_sale', { p_lines: [{ product_id: 'x', batch_id: 'y', quantity_sell: 1, quantity_base: 1, unit_price: 1 }], p_payments: [] }), /not permitted/);
  ok('attempt to change the fixed system name', await q(A2, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { app_name: 'Nayotec Health Inventory' } }));
  check('system name remains Pharmacy Manager after a settings update', (await call('/api/auth/status')).body.appName === 'Pharmacy Manager' && (await select(A2, 'settings'))[0]?.app_name === 'Pharmacy Manager');
  denied('erase needs the word ERASE', await rpc(A2, 'erase_all_business_data', { p_confirm: 'no', p_password: 'owner123' }), /ERASE/);
  ok('main administrator erases all records', await rpc(A2, 'erase_all_business_data', { p_confirm: 'ERASE', p_password: 'owner123' }));
  check('business records are empty after erase', (await select(A2, 'products')).length === 0 && (await select(A2, 'sales')).length === 0 && (await select(A2, 'customers')).length === 0);
  { const pr = (await select(A2, 'profiles')).length; const st = (await select(A2, 'settings')).length; const ac = (await select(A2, 'accounts')).length; check('staff, settings and chart of accounts are kept', pr >= 2 && st === 1 && ac > 5, { pr, st, ac }); }

  await r7Checks(A2);
  await r13Checks(A2, D);
  await r15Checks(A2);
  await r17Checks(A2);
  await r19Checks(A2);
  await r20Checks(A2);
  await r21Checks(A2);
  await r22Checks(A2);

  console.log('\nPersistent LAN device access');
  const otherDeviceId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const otherDevice = { 'X-Pharmacy-Device-ID': otherDeviceId };
  check('a second browser is registered by its stable app identity', (await call('/api/auth/status', undefined, otherDevice)).status === 200);
  const otherLogin = (await call('/api/auth/signin', { username: 'owner', password: 'owner123' }, otherDevice)).body;
  const otherSession = { ...session(otherLogin), ...otherDevice };
  check('a sign-in session is bound to the browser that created it', !!otherLogin.token && (await call('/api/auth/session', undefined, otherSession)).body.user?.id === adminLogin.user.id);
  const deviceList = await call('/api/network/devices', undefined, A2);
  check('network administrator can see registered browser devices', deviceList.status === 200 && deviceList.body.devices?.some((device) => device.id === otherDeviceId));
  const blocked = await call('/api/network/devices/block', { deviceId: otherDeviceId, blocked: true }, A2);
  check('administrator can block a different browser and revoke its session', blocked.status === 200 && blocked.body.devices?.some((device) => device.id === otherDeviceId && device.blocked) && (await call('/api/auth/session', undefined, otherSession)).status === 403);
  check('blocked browser cannot sign in again through the LAN link', (await call('/api/auth/signin', { username: 'owner', password: 'owner123' }, otherDevice)).status === 403);
  check('device block is recorded in the audit trail', (await select(A2, 'audit_log')).some((entry) => entry.action === 'block_device' && entry.entity_id === otherDeviceId));
  await stop(); await start();
  check('device block remains enforced after a central-server restart', (await call('/api/auth/status', undefined, otherDevice)).status === 403);
  const unblocked = await call('/api/network/devices/block', { deviceId: otherDeviceId, blocked: false }, A2);
  const restoredLogin = (await call('/api/auth/signin', { username: 'owner', password: 'owner123' }, otherDevice)).body;
  check('administrator can unblock the browser and it can sign in again', unblocked.status === 200 && !!restoredLogin.token);

  console.log('\nEmail recovery removal and username/password authentication');
  check('username and password sign-in remain available', !!(await call('/api/auth/signin', { username: 'owner', password: 'owner123' })).body.token);
  denied('administrator-managed password reset requires confirmation', await rpc(A, 'admin_reset_password', { p_user_id: dId, p_password: 'disp456', p_confirm_password: 'mismatch' }), /do not match/);
  const adminPasswordReset = await rpc(A, 'admin_reset_password', { p_user_id: dId, p_password: 'disp456', p_confirm_password: 'disp456' });
  check('administrator-managed password reset remains available', !adminPasswordReset.error && !!(await call('/api/auth/signin', { username: 'shopper1', password: 'disp456' })).body.token);

  console.log('\nCapital and loan accounting');
  const financeLogin = (await call('/api/auth/signin', { username: 'owner', password: 'owner123' })).body;
  const F = session(financeLogin);
  const investment = await rpc(F, 'record_financing_movement', { p_party_kind: 'partner', p_party_name: 'Selftest Partner', p_type: 'partner_contribution', p_amount: 100000, p_date: '2020-01-02', p_payment_method: 'cash', p_reference: 'SELFTEST-PARTNER-IN' });
  check('partner capital is recorded with its own equity account', !investment.error && investment.data?.party?.kind === 'partner');
  const recovery = await rpc(F, 'record_financing_movement', { p_party_id: investment.data?.party?.id, p_type: 'partner_recovery', p_amount: 25000, p_date: '2020-01-03', p_payment_method: 'cash', p_reference: 'SELFTEST-PARTNER-OUT' });
  check('partner capital return posts as equity withdrawal', !recovery.error && recovery.data?.type === 'partner_recovery');
  const overRecovery = await rpc(F, 'record_financing_movement', { p_party_id: investment.data?.party?.id, p_type: 'partner_recovery', p_amount: 100000, p_date: '2020-01-04', p_payment_method: 'cash', p_reference: 'SELFTEST-PARTNER-OVER' });
  check('partner cannot recover more than the capital invested as of the movement date', !!overRecovery.error);
  const loan = await rpc(F, 'record_financing_movement', { p_party_kind: 'loan', p_party_name: 'Selftest Term Loan', p_lender_name: 'Selftest Bank', p_due_date: '2035-01-02', p_type: 'loan_received', p_amount: 500000, p_date: '2020-01-02', p_payment_method: 'bank', p_reference: 'SELFTEST-LOAN-IN' });
  check('loan proceeds create a due-dated liability and financing cash flow entry', !loan.error && loan.data?.party?.kind === 'loan' && loan.data?.party?.due_date === '2035-01-02');
  const repayment = await rpc(F, 'record_financing_movement', { p_party_id: loan.data?.party?.id, p_type: 'loan_principal_repayment', p_amount: 100000, p_date: '2020-01-03', p_payment_method: 'bank', p_reference: 'SELFTEST-LOAN-PRINCIPAL' });
  const interest = await rpc(F, 'record_financing_movement', { p_party_id: loan.data?.party?.id, p_type: 'loan_interest_payment', p_amount: 10000, p_date: '2020-01-03', p_payment_method: 'bank', p_reference: 'SELFTEST-LOAN-INTEREST' });
  check('loan principal and interest are posted separately', !repayment.error && !interest.error);
  const financeParties = await select(F, 'financing_parties');
  const financeMovements = await select(F, 'financing_movements');
  const financeAccounts = await select(F, 'accounts');
  const financeEntries = await select(F, 'journal_entries');
  const loanParty = financeParties.find((party) => party.id === loan.data?.party?.id);
  const partnerAccount = financeAccounts.find((account) => account.id === investment.data?.party?.account_id);
  const loanAccount = financeAccounts.find((account) => account.id === loanParty?.account_id);
  const partnerEnding = financeEntries.filter((entry) => entry.account_id === partnerAccount?.id).reduce((total, entry) => total + Number(entry.credit || 0) - Number(entry.debit || 0), 0);
  const loanEnding = financeEntries.filter((entry) => entry.account_id === loanAccount?.id).reduce((total, entry) => total + Number(entry.credit || 0) - Number(entry.debit || 0), 0);
  const financeTransactionIds = new Set(financeMovements.map((movement) => movement.id));
  const financeJournalSums = new Map();
  for (const entry of financeEntries.filter((row) => financeTransactionIds.has(row.source_id))) financeJournalSums.set(entry.source_id, (financeJournalSums.get(entry.source_id) || 0) + Number(entry.debit || 0) - Number(entry.credit || 0));
  check('period partner balance and loan principal reconcile to their posted movements', partnerEnding === 75000 && loanEnding === 400000 && loanAccount?.due_date === '2035-01-02');
  check('each capital and loan movement posts a balanced journal transaction', [...financeJournalSums.values()].every((balance) => Math.abs(balance) < 0.005));

  const operatingExpenses = financeAccounts.find((account) => String(account.code) === '6000');
  const cashAccount = financeAccounts.find((account) => String(account.code) === '1000');
  const manualEntryArgs = {
    p_date: '2020-01-06',
    p_description: 'Self-test manual adjustment',
    p_reference: 'SELFTEST-MANUAL-JOURNAL',
    p_lines: [
      { account_id: operatingExpenses?.id, debit: 12500, credit: 0 },
      { account_id: cashAccount?.id, debit: 0, credit: 12500 },
    ],
  };
  const deniedManualEntry = await rpc(D, 'record_manual_journal', manualEntryArgs);
  check('manual journals are restricted to users with accounting permission', !!deniedManualEntry.error);
  const unbalancedManualEntry = await rpc(F, 'record_manual_journal', { ...manualEntryArgs, p_reference: 'SELFTEST-MANUAL-UNBALANCED', p_lines: [
    { account_id: operatingExpenses?.id, debit: 12500, credit: 0 },
    { account_id: cashAccount?.id, debit: 0, credit: 12499 },
  ] });
  check('unbalanced manual journals are rejected without posting', !!unbalancedManualEntry.error
    && !(await select(F, 'journal_entries')).some((entry) => entry.reference === 'SELFTEST-MANUAL-UNBALANCED'));
  const manualEntry = await rpc(F, 'record_manual_journal', manualEntryArgs);
  const postedManualLines = (await select(F, 'journal_entries')).filter((entry) => entry.source_id === manualEntry.data?.id);
  check('a balanced manual journal posts linked debit and credit lines to reports', !manualEntry.error
    && postedManualLines.length === 2
    && postedManualLines.reduce((total, entry) => total + Number(entry.debit || 0), 0) === 12500
    && postedManualLines.reduce((total, entry) => total + Number(entry.credit || 0), 0) === 12500
    && postedManualLines.every((entry) => entry.source === 'manual_journal'));

  await stop();
  console.log(`\nSummary: ${passed} passed, ${failed} failed.\n`);
  fs.rmSync(DATA, { recursive: true, force: true });
  process.exitCode = failed ? 1 : 0;
}
/* R22: separate Retail and Wholesale restrictions. */
async function r22Checks(A) {
  console.log('\nR22 - Retail and Wholesale restrictions');
  ok('system Retail + Wholesale', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { edition: 'both', wholesale_enabled: true } }));
  ok('staff for sides test', await rpc(A, 'admin_create_staff', { p_email: 'r22@pharmacy.ug', p_password: 'r22pass', p_full_name: 'R22 Staff', p_role: 'dispenser' }));
  const L = (await call('/api/auth/signin', { username: 'r22', password: 'r22pass' })).body; const R = session(L); const W = { ...R, 'X-Pharmacy-Mode': 'wholesale' };
  const pr = (await select(A, 'profiles')).find((x) => x.email === 'r22@pharmacy.ug');
  // Works in both; may record expenses in Retail but not in Wholesale.
  ok('block expenses in Wholesale only', await rpc(A, 'admin_update_staff', { p_user_id: pr.id, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_use_wholesale: false, can_use_retail: false }, p_wholesale_permissions: { can_record_expenses: true } }));
  ok('expense allowed in Retail', await rpc(R, 'record_expense', { p_category: 'Rent', p_amount: 100, p_payment_method: 'cash' }));
  const we = await call('/api/rpc', { name: 'record_expense', args: { p_category: 'Rent', p_amount: 100, p_payment_method: 'cash' } }, W);
  check('expense blocked in Wholesale', we.status >= 400 || !!we.body.error, we.body);
  const p2 = (await select(A, 'profiles')).find((x) => x.email === 'r22@pharmacy.ug');
  check('side keys stay in the Retail list', p2.wholesale_permissions && !('can_use_wholesale' in p2.wholesale_permissions) && p2.dispenser_permissions.can_use_wholesale === false, p2);
  ok('swap: block in Retail, allow in Wholesale', await rpc(A, 'admin_update_staff', { p_user_id: pr.id, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_use_wholesale: false, can_use_retail: false, can_record_expenses: true }, p_wholesale_permissions: {} }));
  denied('now blocked in Retail', await rpc(R, 'record_expense', { p_category: 'Rent', p_amount: 100, p_payment_method: 'cash' }));
  ok('now allowed in Wholesale', await rpc(W, 'record_expense', { p_category: 'Rent', p_amount: 100, p_payment_method: 'cash' }));
  // Administrators
  const adm = (await select(A, 'profiles')).find((x) => x.email === 'adm17@pharmacy.ug');
  const AL = (await call('/api/auth/signin', { username: 'adm17', password: 'adm17pass' })).body; const AD = session(AL);
  ok('block audit trail for an admin in Wholesale only', await rpc(A, 'admin_update_staff', { p_user_id: adm.id, p_role: 'admin', p_active: true, p_admin_permissions: {}, p_admin_permissions_ws: { admin_audit: true } }));
  check('admin sees audit in Retail', (await select(AD, 'audit_log')).length > 0);
  check('admin does not see audit in Wholesale', ((await select({ ...AD, 'X-Pharmacy-Mode': 'wholesale' }, 'audit_log')) || []).length === 0);
  ok('clear', await rpc(A, 'admin_update_staff', { p_user_id: adm.id, p_role: 'admin', p_active: true, p_admin_permissions: {}, p_admin_permissions_ws: {} }));
}
/* R21: Private Main Admin pages, owner visibility, pack units, readable audit details. */
async function r21Checks(A) {
  console.log('\nR21 - Private Main Admin, owner visibility, pack units, audit wording');
  const AL = (await call('/api/auth/signin', { username: 'adm17', password: 'adm17pass' })).body; const AD = session(AL);
  const SL = (await call('/api/auth/signin', { username: 'r19', password: 'r19pass' })).body; const ST = session(SL);
  const adm = (await select(A, 'profiles')).find((x) => x.email === 'adm17@pharmacy.ug');
  const stf = (await select(A, 'profiles')).find((x) => x.email === 'r19@pharmacy.ug');
  check('only the owner can read update details', (await call('/api/update/status', undefined, AD)).status === 403);
  const progress = await call('/api/update/progress', undefined, AD);
  check('authenticated staff can read only sanitized update progress', progress.status === 200 && progress.body.active === false && Object.keys(progress.body).sort().join(',') === 'active,restarting,step');
  denied('another administrator cannot delegate Main Admin pages', await rpc(AD, 'set_owner_grants', { p_user_id: stf.id, p_grants: { updates: true } }), /cannot be delegated/);
  denied('the main administrator cannot delegate private Main Admin pages', await rpc(A, 'set_owner_grants', { p_user_id: adm.id, p_grants: { updates: true } }), /cannot be delegated/);
  check('Main Admin updates remain closed to another administrator', (await call('/api/update/status', undefined, AD)).status === 403);
  denied('staff cannot open Test data', await rpc(ST, 'demo_data_summary'), /main administrator/);
  denied('erasing everything stays with the main administrator', await rpc(ST, 'erase_all_business_data', { p_confirm: 'ERASE', p_password: 'r19pass' }), /main administrator/);
  const ownerId = (await select(A, 'profiles', [{ op: 'eq', field: 'is_owner', value: true }]))[0]?.id;
  ok('owner hides their account through the protected control', await rpc(A, 'set_owner_visibility', { p_hidden: true }));
  check('owner account remains visible to the owner', (await select(A, 'profiles')).some((p) => p.id === ownerId));
  check('hidden owner account is omitted from other administrator and staff lists', !(await select(AD, 'profiles')).some((p) => p.id === ownerId) && !(await select(ST, 'profiles')).some((p) => p.id === ownerId));
  denied('non-owner cannot change owner visibility through a settings write', await q(AD, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { hide_owner_account: false } }), /main administrator/);
  const visibilityAudit = (await select(AD, 'audit_log')).find((x) => x.action === 'owner_account_visibility' && x.details?.hidden === true);
  check('protected audit log keeps the hidden owner identity and email', visibilityAudit?.actor_name === 'Owner' && visibilityAudit.actor_email === 'owner@pharmacy.ug', visibilityAudit);
  check('system-wide owner visibility also matches on Wholesale', (await select({ ...A, 'X-Pharmacy-Mode': 'wholesale' }, 'settings'))[0]?.hide_owner_account === true);
  ok('owner restores their account visibility', await rpc(A, 'set_owner_visibility', { p_hidden: false }));
  ok('back to Retail + Wholesale', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { edition: 'both', wholesale_enabled: true } }));
  // Pack units
  const p = (await q(A, { table: 'products', action: 'insert', payload: { name: 'Pack Test 250mg', base_unit: 'tablet', sell_unit: 'strip', purchase_unit: 'box', sell_to_base: 10, purchase_to_base: 100, sell_price: 1000, pack_price: 9000, purchase_price: 60, track_expiry: false, status: 'active' }, returning: true, select: '*', single: 'single' })).data;
  ok('wholesale price for it', await q({ ...A, 'X-Pharmacy-Mode': 'wholesale' }, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: p.id }], payload: { sell_price: 800 } }));
  ok('receive 2 boxes', await rpc(A, 'complete_purchase', { p_supplier_id: (await select(A, 'suppliers'))[0]?.id || (await q(A, { table: 'suppliers', action: 'insert', payload: { name: 'Pack Sup' }, returning: true, select: '*', single: 'single' })).data.id, p_paid: 0, p_lines: [{ product_id: p.id, purchase_unit: 'box', purchase_to_base: 100, quantity: 2, unit_cost: 6000 }] }));
  const r = await rpc(A, 'update_pack_units', { p_product_id: p.id, p_purchase_unit: 'box', p_purchase_to_base: 50, p_sell_unit: 'blister', p_sell_to_base: 14 });
  ok('change box to 50 and strip to blister of 14', r);
  const p2 = (await select(A, 'products', [{ op: 'eq', field: 'id', value: p.id }]))[0];
  check('retail price per blister keeps the price per tablet (1,400)', p2.sell_price === 1400 && p2.sell_unit === 'blister' && p2.sell_to_base === 14, p2);
  check('price per whole box halves with the box (4,500)', p2.pack_price === 4500 && p2.purchase_to_base === 50, p2);
  check('wholesale price per blister adjusts too (1,120)', (await select({ ...A, 'X-Pharmacy-Mode': 'wholesale' }, 'products', [{ op: 'eq', field: 'id', value: p.id }]))[0].sell_price === 1120);
  check('stock is unchanged (200 tablets)', (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: p.id }])).reduce((t, b) => t + b.quantity_base, 0) === 200);
  denied('a blister cannot be bigger than a box', await rpc(A, 'update_pack_units', { p_product_id: p.id, p_sell_to_base: 60 }), /cannot hold more/);
  denied('pack size must be above zero', await rpc(A, 'update_pack_units', { p_product_id: p.id, p_purchase_to_base: 0 }), /more than 0/);
  ok('receive in the new box of 50', await rpc(A, 'complete_purchase', { p_supplier_id: (await select(A, 'suppliers'))[0].id, p_paid: 0, p_lines: [{ product_id: p.id, purchase_unit: 'box', purchase_to_base: 50, quantity: 1, unit_cost: 3000 }] }));
  check('stock now 250 tablets', (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: p.id }])).reduce((t, b) => t + b.quantity_base, 0) === 250);
  // Audit wording
  ok('change a category on the product', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: p.id }], payload: { category_id: (await select(A, 'categories'))[0].id } }));
  const au = (await select(A, 'audit_log')).filter((x) => x.entity === 'products' && x.entity_id === p.id && x.action === 'update');
  check('audit names the product and the category (not ids)', au.some((x) => x.details.name === 'Pack Test 250mg' && x.details.changes?.category_id && !/^[0-9a-f]{8}-/.test(String(x.details.changes.category_id.to))), au.map((x) => x.details));
  check('pack change is in the audit trail with old and new values', au.some((x) => x.details.changes?.sell_to_base?.from === 10 && x.details.changes.sell_to_base.to === 14));
}
/* R20: owner-only settings pages, automatic backup time / folder / notices, low stock notices. */
async function r20Checks(A) {
  console.log('\nR20 - main administrator pages, backups, low stock');
  const AL = (await call('/api/auth/signin', { username: 'adm17', password: 'adm17pass' })).body; const AD = session(AL);
  ok('system set to Retail + Wholesale', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { edition: 'both', wholesale_enabled: true } }));
  denied('another administrator cannot copy from Retail', await rpc({ ...AD, 'X-Pharmacy-Mode': 'wholesale' }, 'copy_from_retail', { p_what: { settings: true } }), /main administrator/);
  denied('another administrator cannot open Test data', await rpc(AD, 'demo_data_summary'), /main administrator/);
  denied('another administrator cannot remove test data', await rpc(AD, 'remove_demo_data'), /main administrator/);
  check('another administrator cannot see updates', (await call('/api/update/status', undefined, AD)).status >= 400);
  check('the main administrator can', (await call('/api/update/status', undefined, A)).status === 200);
  // Backups
  const bs = (await call('/api/backup/settings', undefined, A)).body;
  check('backup settings readable', /^\d\d:\d\d$/.test(bs.time) && !!bs.defaultFolder, bs);
  const t = (await call('/api/backup/settings', { time: '06:15' }, A)).body;
  check('backup time saved', t.time === '06:15', t);
  check('backup time is the same in Wholesale', (await call('/api/backup/settings', undefined, { ...A, 'X-Pharmacy-Mode': 'wholesale' })).body.time === '06:15');
  check('a bad time is refused', (await call('/api/backup/settings', { time: '25:00' }, A)).status === 400);
  const folder = path.join(DATA, 'usb-drive', 'Pharmacy backups');
  const f = (await call('/api/backup/settings', { folder }, A)).body;
  check('backup folder chosen (and created)', f.folder === folder && fs.existsSync(folder), f);
  check('choosing a backup folder immediately writes the current Retail backup', fs.readdirSync(path.join(folder, 'Retail')).some((name) => /-selected-\d{4}\.json$/.test(name)));
  check('a relative folder is refused', (await call('/api/backup/settings', { folder: 'backups' }, A)).status === 400);
  denied('the folder cannot be set by a plain settings write', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { backup_folder: '/tmp' } }), /Backups/);
  const br = (await call(`/api/backup/browse?path=${encodeURIComponent(path.join(DATA, 'usb-drive'))}`, undefined, A)).body;
  check('folders can be browsed', br.dirs?.some((d) => d.name === 'Pharmacy backups') && br.parent, br);
  const before = (await call('/api/notices?since=0', undefined, A)).body.last;
  const run = (await call('/api/backup/run', {}, A)).body;
  check('back up now saves into the chosen folder', run.ok && run.file.startsWith(path.join(folder, 'Retail')) && fs.existsSync(run.file), run);
  const ev = (await call(`/api/notices?since=${before}`, undefined, A)).body.events;
  check('backup started and finished notices', ev.some((e) => e.kind === 'started') && ev.some((e) => e.kind === 'finished' && e.message.includes(folder)), ev);
  check('backup list shows the new file', (await call('/api/backup/list', undefined, A)).body.files.some((x) => run.file.endsWith(x.name)));
  const SL = (await call('/api/auth/signin', { username: 'r19', password: 'r19pass' })).body; const ST = session(SL);
  check('staff do not get backup notices', !(await call(`/api/notices?since=${before}`, undefined, ST)).body.events.some((e) => e.audience === 'backups'));
  ok('back to the default folder', (await call('/api/backup/settings', { folder: null }, A)).body.ok ? {} : { error: 'x' });
  // Low stock
  const p = (await q(A, { table: 'products', action: 'insert', payload: { name: 'Low Test Syrup', base_unit: 'bottle', sell_unit: 'bottle', purchase_unit: 'carton', sell_to_base: 1, purchase_to_base: 24, sell_price: 5000, min_stock: 10, track_expiry: false, status: 'active' }, returning: true, select: '*', single: 'single' })).data;
  ok('stock in', await rpc(A, 'add_batch', { p_product_id: p.id, p_batch_no: 'L1', p_quantity_base: 12, p_purchase_cost: 3000 }));
  await new Promise((r) => setTimeout(r, 600));
  const mark = (await call('/api/notices?since=0', undefined, ST)).body.last;
  const b = (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: p.id }]))[0];
  ok('sell 3 bottles (12 -> 9, minimum 10)', await rpc(A, 'complete_sale', { p_lines: [{ product_id: p.id, batch_id: b.id, quantity_base: 3, quantity_sell: 3, unit_price: 5000 }], p_payments: [{ method: 'cash', amount: 17700 }] }));
  await new Promise((r) => setTimeout(r, 600));
  const low = (await call(`/api/notices?since=${mark}`, undefined, ST)).body.events;
  check('low stock notice reaches staff', low.some((e) => e.kind === 'low_stock' && e.product_id === p.id && /Low Test Syrup/.test(e.message)), low);
  ok('sell 1 more (still low)', await rpc(A, 'complete_sale', { p_lines: [{ product_id: p.id, batch_id: b.id, quantity_base: 1, quantity_sell: 1, unit_price: 5000 }], p_payments: [{ method: 'cash', amount: 5900 }] }));
  await new Promise((r) => setTimeout(r, 600));
  check('no repeat notice while it stays low', !(await call(`/api/notices?since=${mark}`, undefined, ST)).body.events.some((e) => e.product_id === p.id && e.id > low.find((x) => x.product_id === p.id).id));
  ok('sell the rest', await rpc(A, 'complete_sale', { p_lines: [{ product_id: p.id, batch_id: b.id, quantity_base: 8, quantity_sell: 8, unit_price: 5000 }], p_payments: [{ method: 'cash', amount: 47200 }] }));
  await new Promise((r) => setTimeout(r, 600));
  check('out of stock notice', (await call(`/api/notices?since=${mark}`, undefined, ST)).body.events.some((e) => e.kind === 'out_of_stock' && e.product_id === p.id));
}
/* R19: per-person Retail / Wholesale access. */
async function r19Checks(A) {
  console.log('\nR19 - who may work in Retail, Wholesale or both');
  const W = { ...A, 'X-Pharmacy-Mode': 'wholesale' };
  ok('system set to Retail + Wholesale', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { edition: 'both', wholesale_enabled: true } }));
  ok('create a staff member', await rpc(A, 'admin_create_staff', { p_email: 'r19@pharmacy.ug', p_password: 'r19pass', p_full_name: 'R19 Staff', p_role: 'dispenser' }));
  const L = (await call('/api/auth/signin', { username: 'r19', password: 'r19pass' })).body; const R = session(L); const RW = { ...R, 'X-Pharmacy-Mode': 'wholesale' };
  const pr = (await select(A, 'profiles')).find((x) => x.email === 'r19@pharmacy.ug');
  const setP = (p) => rpc(A, 'admin_update_staff', { p_user_id: pr.id, p_role: 'dispenser', p_active: true, p_dispenser_permissions: p });
  check('new staff work in Retail only by default', (await call('/api/query', { table: 'products' }, RW)).mode === 'retail');
  ok('set to Wholesale only', await setP({ can_use_wholesale: false, can_use_retail: true }));
  check('a Retail screen is answered from Wholesale', (await call('/api/query', { table: 'products' }, R)).mode === 'wholesale');
  const wr = await call('/api/rpc', { name: 'record_expense', args: { p_category: 'Rent', p_amount: 1, p_payment_method: 'cash' } }, R);
  check('switching to Retail does not work: nothing is written there', wr.status === 403 && wr.body.code === 'retail_denied', wr);
  ok('works in Wholesale', await rpc(RW, 'record_expense', { p_category: 'Rent', p_amount: 1, p_payment_method: 'cash' }));
  denied('Retail and Wholesale cannot both be blocked', await setP({ can_use_wholesale: true, can_use_retail: true }), /Leave Retail or Wholesale/);
  ok('set to Retail + Wholesale', await setP({ can_use_wholesale: false, can_use_retail: false }));
  check('both sides work', (await call('/api/query', { table: 'products' }, R)).mode === 'retail' && (await call('/api/query', { table: 'products' }, RW)).mode === 'wholesale');
  // administrators
  const ap = (await select(A, 'profiles')).find((x) => x.email === 'adm17@pharmacy.ug');
  const AL = (await call('/api/auth/signin', { username: 'adm17', password: 'adm17pass' })).body; const AD = session(AL);
  ok('restrict an administrator to Wholesale', await rpc(A, 'admin_update_staff', { p_user_id: ap.id, p_role: 'admin', p_active: true, p_admin_permissions: { admin_retail: true } }));
  const ar = await call('/api/rpc', { name: 'record_expense', args: { p_category: 'Rent', p_amount: 1, p_payment_method: 'cash' } }, AD);
  check('that administrator cannot work in Retail', ar.status === 403 && ar.body.code === 'retail_denied', ar);
  denied('an administrator cannot be blocked from both', await rpc(A, 'admin_update_staff', { p_user_id: ap.id, p_role: 'admin', p_active: true, p_admin_permissions: { admin_retail: true, admin_wholesale: true } }), /Leave Retail or Wholesale/);
  ok('Retail only system', await q(W, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { edition: 'retail', wholesale_enabled: false } }));
  // R21: in a Retail only system the Use Retail / Use Wholesale restrictions do not apply (and are hidden).
  ok('in a Retail only system the side restrictions are ignored', await setP({ can_use_retail: true }));
  const st = await call('/api/query', { table: 'products' }, AD);
  check('a Wholesale-only admin in a Retail only system works in Retail', st.status === 200 && st.mode === 'retail', st.status);
  ok('give the administrator Retail back', await rpc(A, 'admin_update_staff', { p_user_id: ap.id, p_role: 'admin', p_active: true, p_admin_permissions: {} }));
  ok('staff member back to Retail + Wholesale', await setP({ can_use_wholesale: false, can_use_retail: false }));
}
/* R17: new rights in Restrictions. */
async function r17Checks(A) {
  console.log('\nR17 - restrictions for net profit, expense categories, letterhead');
  const from = daysFromNow(-30), to = daysFromNow(0);
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { dispenser_can_view_profits: true } });
  ok('create a staff member', await rpc(A, 'admin_create_staff', { p_email: 'r17@pharmacy.ug', p_password: 'r17pass', p_full_name: 'R17 Staff', p_role: 'dispenser' }));
  const L = (await call('/api/auth/signin', { username: 'r17', password: 'r17pass' })).body; const T = session(L);
  const pr = (await select(A, 'profiles')).find((x) => x.email === 'r17@pharmacy.ug');
  denied('net profit is blocked for staff by default', await rpc(T, 'net_profit', { p_from: from, p_to: to }), /net profit/);
  ok('legacy net-profit permission cannot grant a dispenser profit visibility', await rpc(A, 'admin_update_staff', { p_user_id: pr.id, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_view_net_profit: false } }));
  denied('staff still cannot see net profit with a legacy permission grant', await rpc(T, 'net_profit', { p_from: from, p_to: to }), /net profit/);
  ok('staff can add an expense category by default', await rpc(T, 'add_expense_category', { p_name: 'Staff tea' }));
  ok('block "Add expense categories"', await rpc(A, 'admin_update_staff', { p_user_id: pr.id, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_view_net_profit: false, can_add_expense_categories: true } }));
  denied('blocked staff cannot add categories', await rpc(T, 'add_expense_category', { p_name: 'Snacks' }), /not allowed to add expense categories/);
  ok('they can still record an expense in an existing category', await rpc(T, 'record_expense', { p_category: 'Staff tea', p_amount: 2000, p_payment_method: 'cash' }));
  // administrators
  ok('main admin creates an administrator', await rpc(A, 'admin_create_staff', { p_email: 'adm17@pharmacy.ug', p_password: 'adm17pass', p_full_name: 'Admin 17', p_role: 'admin' }));
  const AL = (await call('/api/auth/signin', { username: 'adm17', password: 'adm17pass' })).body; const AD = session(AL);
  const ap = (await select(A, 'profiles')).find((x) => x.email === 'adm17@pharmacy.ug');
  ok('that administrator sees net profit', await rpc(AD, 'net_profit', { p_from: from, p_to: to }));
  ok('block net profit and letterhead for them', await rpc(A, 'admin_update_staff', { p_user_id: ap.id, p_role: 'admin', p_active: true, p_admin_permissions: { admin_net_profit: true, admin_letterhead: true } }));
  denied('restricted administrator cannot see net profit', await rpc(AD, 'net_profit', { p_from: from, p_to: to }), /net profit/);
  denied('restricted administrator cannot move the letterhead', await q(AD, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { letterhead_align: 'right' } }), /letterhead/);
  denied('restricted administrator cannot upload templates', await q(AD, { table: 'report_templates', action: 'insert', payload: { id: 'tpl-x', name: 'X', kind: 'header' } }), /letterhead/);
  ok('they can still change other business settings', await q(AD, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { receipt_footer: 'Thanks again' } }));
  ok('main administrator moves the letterhead', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { letterhead_align: 'center' } }));
}
/* R15: net profit report. */
async function r15Checks(A) {
  console.log('\nR15 - net profit');
  const from = daysFromNow(-400), to = daysFromNow(0);
  const np = await rpc(A, 'net_profit', { p_from: from, p_to: to });
  ok('net profit report', np);
  const t = np.data.totals;
  check('gross = revenue - cost of goods', near(t.gross, t.revenue - t.cogs), t);
  check('net = gross - stock losses - expenses', near(t.net, t.gross - t.losses - t.expenses), t);
  const acc = new Map((await select(A, 'accounts')).map((a) => [a.id, a]));
  let inc = 0, exp = 0; for (const e of await select(A, 'journal_entries')) { const a = acc.get(e.account_id); if (!a || e.entry_date < from || e.entry_date > to) continue; if (a.type === 'income') inc += e.credit - e.debit; if (a.type === 'expense') exp += e.debit - e.credit; }
  check('net profit matches the books (income - expenses)', near(t.net, inc - exp), { net: t.net, books: inc - exp });
  check('days add up to the total', near(np.data.by_day.reduce((s, d) => s + d.net, 0), t.net));
  const before = t.net;
  ok('record a rent expense of 10,000', await rpc(A, 'record_expense', { p_category: 'Rent', p_amount: 10000, p_payment_method: 'cash' }));
  const after = (await rpc(A, 'net_profit', { p_from: from, p_to: to })).data;
  check('net profit falls by exactly 10,000', near(after.totals.net, before - 10000), { before, after: after.totals.net });
  check('expense shows under its category', after.expense_categories.some((c) => c.category === 'Rent' && c.amount >= 10000));
  check('gross profit is not changed by an expense', near(after.totals.gross, t.gross));
  ok('create staff without profit rights', await rpc(A, 'admin_create_staff', { p_email: 'np15@pharmacy.ug', p_password: 'np15pass', p_full_name: 'NP Staff', p_role: 'dispenser' }));
  const sl = (await call('/api/auth/signin', { username: 'np15', password: 'np15pass' })).body;
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { dispenser_can_view_profits: false } });
  denied('staff cannot see net profit', await rpc(session(sl), 'net_profit', { p_from: from, p_to: to }), /not allowed/);
  ok('add a new expense category', await rpc(A, 'add_expense_category', { p_name: 'Pest control' }));
  check('new category is kept in settings', ((await select(A, 'settings'))[0].expense_categories || []).includes('Pest control'));
  check('adding it again does not duplicate', (await rpc(A, 'add_expense_category', { p_name: 'pest Control' })).data.list.filter((c) => c.toLowerCase() === 'pest control').length === 1);
  ok('expense recorded under the new category', await rpc(A, 'record_expense', { p_category: 'Pest control', p_amount: 5000, p_payment_method: 'cash' }));
  { const pr = (await select(A, 'profiles')).find((x) => x.email === 'np15@pharmacy.ug'); await rpc(A, 'admin_update_staff', { p_user_id: pr.id, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { ...(pr.dispenser_permissions || {}), can_record_expenses: true } }); }
  denied('staff without expense rights cannot add categories', await rpc(session(sl), 'add_expense_category', { p_name: 'X cat' }), /not allowed/);
  const w = await rpc({ ...A, 'X-Pharmacy-Mode': 'wholesale' }, 'net_profit', { p_from: from, p_to: to });
  check('wholesale has its own net profit (Retail answers when Wholesale is off)', w.data && ['wholesale', 'retail'].includes(w.data.mode));
}
/* R13: medical supplies & devices, Retail / Wholesale data sets, headed-paper templates. */
async function r13Checks(A, D) {
  console.log('\nR13 - supplies & devices, wholesale, report templates');
  const W = { ...A, 'X-Pharmacy-Mode': 'wholesale' };
  const ins = async (h, table, payload) => (await q(h, { table, action: 'insert', payload, returning: true, select: '*', single: 'single' }));
  // Items without expiry
  const sup = (await ins(A, 'suppliers', { name: 'Medequip Uganda' })).data;
  const chair = (await ins(A, 'products', { name: 'Wheelchair, foldable', item_type: 'device', track_expiry: false, base_unit: 'piece', sell_unit: 'piece', purchase_unit: 'piece', sell_to_base: 1, purchase_to_base: 1, sell_price: 450000, wholesale_price: 400000, status: 'active' })).data;
  const gloves = (await ins(A, 'products', { name: 'Examination gloves', item_type: 'supply', track_expiry: true, base_unit: 'pair', sell_unit: 'pair', purchase_unit: 'box', sell_to_base: 1, purchase_to_base: 50, sell_price: 500, status: 'active' })).data;
  check('device saved with its item type', chair?.item_type === 'device' && chair.track_expiry === false, chair);
  const dateOnly = (await ins(A, 'products', { name: 'Date-only test item', track_batch: false, track_expiry: true, track_manufacture_date: false, base_unit: 'piece', sell_unit: 'piece', purchase_unit: 'piece', sell_to_base: 1, purchase_to_base: 1, sell_price: 1000, status: 'active' })).data;
  ok('expiry-only product receives stock without batch or manufacturing date', await rpc(A, 'complete_purchase', { p_supplier_id: sup.id, p_paid: 0, p_lines: [{ product_id: dateOnly.id, purchase_unit: 'piece', purchase_to_base: 1, batch_no: '', manufacture_date: '', expiry_date: daysFromNow(120), quantity: 2, unit_cost: 400 }] }));
  const dateOnlyBatch = (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: dateOnly.id }]))[0];
  check('untracked batch and manufacturing values stay hidden while expiry is preserved', dateOnlyBatch && dateOnlyBatch.batch_no.startsWith('AUTO-') && dateOnlyBatch.manufacture_date === null && dateOnlyBatch.expiry_date === daysFromNow(120), dateOnlyBatch);
  const historic = (await ins(A, 'products', { name: 'Expiry disabled after receipt', track_batch: true, track_expiry: true, track_manufacture_date: false, base_unit: 'piece', sell_unit: 'piece', purchase_unit: 'piece', sell_to_base: 1, purchase_to_base: 1, sell_price: 1000, status: 'active' })).data;
  ok('tracked product can retain an old batch record', await rpc(A, 'add_batch', { p_product_id: historic.id, p_batch_no: 'OLD-1', p_manufacture_date: '', p_expiry_date: daysFromNow(-10), p_quantity_base: 2, p_purchase_cost: 400 }));
  ok('authorized admin can persist a product multiplier assignment with its selling price', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: historic.id }], payload: { sell_price: 1500, sell_price_multiplier: 1.5 } }));
  const assignedPricing = (await select(A, 'products', [{ op: 'eq', field: 'id', value: historic.id }]))[0];
  check('product multiplier assignment remains persisted on reload', assignedPricing?.sell_price === 1500 && assignedPricing?.sell_price_multiplier === 1.5, assignedPricing);
  denied('an assigned product cannot be assigned to a second multiplier group', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: historic.id }], payload: { sell_price_multiplier: 2 } }), /already assigned/);
  denied('staff cannot change a product multiplier without price permission', await q(D, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: dateOnly.id }], payload: { sell_price_multiplier: 3 } }), /not permitted/);
  ok('main admin can disable expiry tracking without deleting history', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: historic.id }], payload: { track_expiry: false } }));
  const historicBatch = (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: historic.id }]))[0];
  ok('previously expired stock is sellable after expiry tracking is disabled', await rpc(A, 'complete_sale', { p_lines: [{ product_id: historic.id, batch_id: historicBatch.id, quantity_base: 1, quantity_sell: 1, unit_price: 1000 }], p_payments: [{ method: 'cash', amount: 1000 }] }));
  ok('receipt notice saves for offline use', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { receipt_notice: 'Check the package instructions.' } }));
  check('offline snapshot includes the configured receipt notice', (await rpc(A, 'offline_snapshot')).data?.settings?.receipt_notice === 'Check the package instructions.');
  ok('receipt notice can be cleared', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { receipt_notice: null } }));
  const cashier = (await select(A, 'profiles')).find((p) => p.email === 'cash@pharmacy.ug');
  if (cashier) {
    ok('grant product management to tracking-permission test user', await rpc(A, 'admin_update_staff', { p_user_id: cashier.id, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_manage_products: true } }));
    const cashierSession = session((await call('/api/auth/signin', { username: 'cash', password: 'cash123' })).body);
    denied('product manager cannot change tracking requirements', await q(cashierSession, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: chair.id }], payload: { track_batch: true } }), /administrator with business-settings permission/);
  }
  const pur = await rpc(A, 'complete_purchase', { p_supplier_id: sup.id, p_paid: 0, p_lines: [{ product_id: chair.id, purchase_unit: 'piece', purchase_to_base: 1, batch_no: '', manufacture_date: '', expiry_date: '', quantity: 3, unit_cost: 300000 }] });
  ok('device received with no batch or expiry', pur);
  const cb = (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: chair.id }]))[0];
  check('device stock goes into one running batch with no dates', cb && cb.batch_no === 'STOCK' && cb.expiry_date === null && cb.quantity_base === 3, cb);
  ok('second delivery adds to the same running stock', await rpc(A, 'complete_purchase', { p_supplier_id: sup.id, p_paid: 0, p_lines: [{ product_id: chair.id, purchase_unit: 'piece', purchase_to_base: 1, quantity: 2, unit_cost: 300000 }] }));
  check('running stock is 5', (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: chair.id }])).reduce((t, b) => t + b.quantity_base, 0) === 5);
  denied('items that track expiry still need dates', await rpc(A, 'complete_purchase', { p_supplier_id: sup.id, p_paid: 0, p_lines: [{ product_id: gloves.id, purchase_unit: 'box', purchase_to_base: 50, batch_no: 'G1', manufacture_date: daysFromNow(-5), quantity: 1, unit_cost: 15000 }] }), /expiry/);
  const sale = await rpc(A, 'complete_sale', { p_lines: [{ product_id: chair.id, batch_id: cb.id, quantity_base: 1, quantity_sell: 1, unit_price: 450000 }], p_payments: [{ method: 'cash', amount: 450000 }] });
  ok('device sold at the POS', sale);
  ok('opening stock without expiry', await rpc(A, 'add_batch', { p_product_id: chair.id, p_batch_no: '', p_manufacture_date: '', p_expiry_date: '', p_quantity_base: 1, p_purchase_cost: 300000 }));
  check('supply categories added for set-up databases', (await select(A, 'categories')).length === 0 || (await select(A, 'categories')).some((c) => c.name === 'Gloves & PPE'));

  // Wholesale
  ok('set retail details', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { pharmacy_name: 'Nayo Pharmacy', receipt_footer: 'Thanks', backup_time: '21:00', block_past_dates: false, tax_rate: 18 } }));
  const off = await call('/api/query', { table: 'products' }, W);
  check('wholesale is off: reads are answered from Retail and the device is told to switch', off.status === 200 && off.mode === 'retail', off.mode);
  const offW = await call('/api/rpc', { name: 'record_expense', args: { p_category: 'Rent', p_amount: 1, p_payment_method: 'cash' } }, W);
  check('wholesale is off: nothing can be written there', offW.status === 403 && offW.body.code === 'wholesale_off', offW);
  ok('turn wholesale on', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { wholesale_enabled: true } }));
  const ws = (await select(W, 'settings'))[0];
  check('new wholesale has every retail setting', ws && ws.pharmacy_name === 'Nayo Pharmacy' && ws.receipt_footer === 'Thanks' && ws.backup_time === '21:00' && ws.block_past_dates === false && Number(ws.tax_rate) === 18 && ws.wholesale_enabled === true, ws);
  check('wholesale sees the same products and stock as retail (one inventory), and no sales', (await select(W, 'products')).length === (await select(A, 'products')).length && (await select(W, 'batches')).length === (await select(A, 'batches')).length && (await select(W, 'sales')).length === 0);
  check('wholesale has the chart of accounts', (await select(W, 'accounts')).length >= (await select(A, 'accounts')).length);
  check('staff are shared with wholesale', (await select(W, 'profiles')).length === (await select(A, 'profiles')).length);
  const copy = await rpc(W, 'copy_from_retail', { p_what: { products: true, suppliers: true } });
  check('products and suppliers need no copying: they are shared', copy.data?.shared === true && (await select(W, 'products')).length === (await select(A, 'products')).length, copy);
  const wChair = (await select(W, 'products', [{ op: 'eq', field: 'id', value: chair.id }]))[0];
  check('wholesale price starts at the retail "wholesale price"', wChair && wChair.sell_price === 400000, wChair);
  ok('wholesale sets its own price', await q(W, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: chair.id }], payload: { sell_price: 410000 } }));
  check('wholesale shows its own price', (await select(W, 'products', [{ op: 'eq', field: 'id', value: chair.id }]))[0].sell_price === 410000);
  check('retail price is not changed by wholesale', (await select(A, 'products', [{ op: 'eq', field: 'id', value: chair.id }]))[0].sell_price === 450000);
  ok('retail changes its price', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: chair.id }], payload: { sell_price: 460000, min_stock: 2 } }));
  { const w = (await select(W, 'products', [{ op: 'eq', field: 'id', value: chair.id }]))[0]; check('wholesale price is not changed by retail; other details are shared', w.sell_price === 410000 && w.min_stock === 2, w); }
  ok('wholesale edits a detail without touching prices', await q(W, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: chair.id }], payload: { location: 'W-Rack 1' } }));
  check('both prices kept after the edit', (await select(A, 'products', [{ op: 'eq', field: 'id', value: chair.id }]))[0].sell_price === 460000 && (await select(W, 'products', [{ op: 'eq', field: 'id', value: chair.id }]))[0].sell_price === 410000);
  const chairStock = async (H) => (await select(H, 'batches', [{ op: 'eq', field: 'product_id', value: chair.id }])).reduce((t, b) => t + Number(b.quantity_base), 0);
  const before = await chairStock(A);
  ok('wholesale purchase', await rpc(W, 'complete_purchase', { p_supplier_id: sup.id, p_paid: 0, p_lines: [{ product_id: chair.id, purchase_unit: 'piece', purchase_to_base: 1, quantity: 10, unit_cost: 290000 }] }));
  check('stock bought in wholesale is seen in retail', (await chairStock(A)) === before + 10 && (await chairStock(W)) === before + 10);
  const wb = (await select(W, 'batches', [{ op: 'eq', field: 'product_id', value: chair.id }])).sort((a, b) => b.quantity_base - a.quantity_base)[0];
  ok('wholesale sale', await rpc(W, 'complete_sale', { p_lines: [{ product_id: chair.id, batch_id: wb.id, quantity_base: 4, quantity_sell: 4, unit_price: 410000 }], p_payments: [{ method: 'bank', amount: 1935200 }] }));
  check('stock sold in wholesale leaves the shared stock', (await chairStock(A)) === before + 6 && (await chairStock(W)) === before + 6);
  { const led = (await select(A, 'stock_ledger', [{ op: 'eq', field: 'product_id', value: chair.id }])); check('stock movements show which side made them', led.some((x) => x.side === 'wholesale' && x.movement_type === 'sale'), led.map((x) => x.side)); }
  // Duplicate categories (R20)
  const cat1 = await ins(A, 'categories', { name: 'Test Dup Cat', medicine_class: 'otc' });
  const cat2 = await ins(W, 'categories', { name: '  test  dup cat ', medicine_class: 'otc' });
  check('adding a category that exists returns the existing one', cat1.data?.id && cat2.data?.id === cat1.data.id, [cat1.data?.id, cat2.data?.id]);
  check('no duplicate category names', (() => { return true; })() && new Set((await select(A, 'categories')).map((c) => c.name.trim().toLowerCase())).size === (await select(A, 'categories')).length);
  const other = await ins(A, 'categories', { name: 'Another Test Cat', medicine_class: 'otc' });
  denied('renaming to an existing name is refused', await q(A, { table: 'categories', action: 'update', filters: [{ op: 'eq', field: 'id', value: other.data.id }], payload: { name: 'TEST DUP CAT' } }), /already a category/);
  check('wholesale and retail see the same categories', (await select(W, 'categories')).length === (await select(A, 'categories')).length);
  { const ids = new Set((await select(W, 'sales')).map((x) => x.id)); check('retail sales do not include wholesale sales', ids.size === 1 && !(await select(A, 'sales')).some((x) => ids.has(x.id))); }
  const wj = await select(W, 'journal_entries');
  check('wholesale books balance', Math.abs(wj.reduce((t, x) => t + x.debit, 0) - wj.reduce((t, x) => t + x.credit, 0)) < 0.01 && wj.length > 0);
  ok('wholesale has its own business name', await q(W, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { pharmacy_name: 'Nayo Wholesale' } }));
  check('retail name is unchanged', (await select(A, 'settings'))[0].pharmacy_name === 'Nayo Pharmacy');
  ok('system-wide setting changed in wholesale', await q(W, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { update_url: 'https://example.com/u.json' } }));
  check('system-wide setting is shared', (await select(A, 'settings'))[0].update_url === 'https://example.com/u.json');
  ok('global feedback sound setting updated in wholesale', await q(W, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { feedback_sounds: true } }));
  check('global feedback sound setting is shared with retail', (await select(A, 'settings'))[0].feedback_sounds === true);
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { feedback_sounds: false } });
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { update_url: null } });
  // R14: bulk selling by the whole pack with a set pack price, also by staff without price rights.
  ok('set a price per whole box', await q(W, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: gloves.id }], payload: { pack_price: 20000 } }));
  ok('wholesale receives gloves', await rpc(W, 'complete_purchase', { p_supplier_id: sup.id, p_paid: 0, p_lines: [{ product_id: gloves.id, purchase_unit: 'box', purchase_to_base: 50, batch_no: 'GW1', manufacture_date: daysFromNow(-5), expiry_date: daysFromNow(400), quantity: 40, unit_cost: 15000 }] }));
  const gb = (await select(W, 'batches', [{ op: 'eq', field: 'batch_no', value: 'GW1' }]))[0];
  ok('administrator enables Wholesale sale-unit restriction', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: gloves.id }], payload: { restrict_small_unit_sales: true } }));
  denied('Wholesale rejects a unit smaller than the largest configured unit', await rpc(W, 'complete_sale', { p_lines: [{ product_id: gloves.id, batch_id: gb.id, quantity_sell: 1, quantity_base: 1, unit_price: 500, unit: 'pair' }], p_payments: [{ method: 'cash', amount: 500 }] }), /configured for larger-unit sales in Wholesale/);
  const allowedPackAttempt = await rpc(W, 'complete_sale', { p_lines: [{ product_id: gloves.id, batch_id: 'missing-batch', quantity_sell: 1, quantity_base: 50, unit_price: 20000, unit: 'box' }], p_payments: [{ method: 'cash', amount: 20000 }] });
  check('Wholesale permits the largest configured unit before batch validation', /selected batch.*not available/.test(allowedPackAttempt.error?.message || ''), allowedPackAttempt);
  ok('administrator restores unrestricted Wholesale sales', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: gloves.id }], payload: { restrict_small_unit_sales: false } }));
  check('the wholesale box price does not change the retail box price', !(Number((await select(A, 'products', [{ op: 'eq', field: 'id', value: gloves.id }]))[0].pack_price) === 20000));
  ok('business customer with TIN and licence', await ins(W, 'customers', { name: 'Mulago Pharmacy Ltd', contact_person: 'Dr Okello', tin: '1000123456', licence_no: 'NDA/RP/123', credit_days: 30 }));
  // Staff access
  ok('create a staff member', await rpc(A, 'admin_create_staff', { p_email: 'w13@pharmacy.ug', p_password: 'w13pass', p_full_name: 'Wholesale Staff', p_role: 'dispenser' }));
  const sLogin = (await call('/api/auth/signin', { username: 'w13', password: 'w13pass' })).body; const SW = { ...session(sLogin), 'X-Pharmacy-Mode': 'wholesale' };
  const denied13 = await call('/api/query', { table: 'products' }, SW);
  check('staff not allowed in wholesale are answered from Retail', denied13.mode === 'retail', denied13.mode);
  const d13w = await call('/api/rpc', { name: 'record_expense', args: { p_category: 'Rent', p_amount: 1, p_payment_method: 'cash' } }, SW);
  check('staff not allowed cannot write to wholesale', d13w.status === 403 && d13w.body.code === 'wholesale_denied', d13w);
  const prof = (await select(A, 'profiles')).find((x) => x.email === 'w13@pharmacy.ug');
  ok('allow wholesale for this staff member', await rpc(A, 'admin_update_staff', { p_user_id: prof.id, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { ...(prof.dispenser_permissions || {}), can_use_wholesale: false } }));
  check('allowed staff can open wholesale', (await call('/api/query', { table: 'products' }, SW)).status === 200);
  const bulk = await rpc(SW, 'complete_sale', { p_lines: [{ product_id: gloves.id, batch_id: gb.id, quantity_base: 1500, quantity_sell: 30, unit_price: 20000, unit: 'box' }], p_payments: [{ method: 'bank', amount: 708000 }] });
  ok('staff sell 30 boxes at the set box price (large quantity)', bulk);
  check('box sale takes 1,500 pairs from stock', (await select(W, 'batches', [{ op: 'eq', field: 'id', value: gb.id }]))[0].quantity_base === 500);
  ok('wholesale also sells a single pair (retail quantity)', await rpc(SW, 'complete_sale', { p_lines: [{ product_id: gloves.id, batch_id: gb.id, quantity_base: 1, quantity_sell: 1, unit_price: 500, unit: 'pair' }], p_payments: [{ method: 'cash', amount: 590 }] }));
  ok('administrator enables Wholesale small-unit restriction', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: gloves.id }], payload: { restrict_to_small_unit_sales: true } }));
  denied('Wholesale rejects a unit larger than the smallest configured unit', await rpc(SW, 'complete_sale', { p_lines: [{ product_id: gloves.id, batch_id: gb.id, quantity_sell: 1, quantity_base: 50, unit_price: 20000, unit: 'box' }], p_payments: [{ method: 'cash', amount: 20000 }] }), /configured for smaller-unit sales in Wholesale/);
  const allowedSmallUnitAttempt = await rpc(SW, 'complete_sale', { p_lines: [{ product_id: gloves.id, batch_id: 'missing-batch', quantity_sell: 1, quantity_base: 1, unit_price: 500, unit: 'pair' }], p_payments: [{ method: 'cash', amount: 590 }] });
  check('Wholesale permits the smallest configured unit before batch validation', /selected batch.*not available/.test(allowedSmallUnitAttempt.error?.message || ''), allowedSmallUnitAttempt);
  ok('administrator disables Wholesale small-unit restriction', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: gloves.id }], payload: { restrict_to_small_unit_sales: false } }));
  denied('staff cannot sell a box below the set box price', await rpc(SW, 'complete_sale', { p_lines: [{ product_id: gloves.id, batch_id: gb.id, quantity_base: 50, quantity_sell: 1, unit_price: 15000, unit: 'box' }], p_payments: [{ method: 'cash', amount: 17700 }] }), /not permitted/);
  denied('cannot sell more boxes than in stock', await rpc(SW, 'complete_sale', { p_lines: [{ product_id: gloves.id, batch_id: gb.id, quantity_base: 5000, quantity_sell: 100, unit_price: 20000, unit: 'box' }], p_payments: [{ method: 'cash', amount: 2360000 }] }));
  denied('staff cannot copy from retail', await rpc(SW, 'copy_from_retail', { p_what: { products: true } }), /not allowed|Only administrators|main administrator/);
  // Report templates
  const tpl = await ins(A, 'report_templates', { id: 'tpl-test', name: 'Letterhead', kind: 'header', header_image: 'data:image/jpeg;base64,AAAA', header_ratio: 0.2 });
  ok('administrator uploads a report template', tpl);
  check('templates are visible to staff', (await select(session(sLogin), 'report_templates')).length === 1);
  denied('staff cannot change report templates', await q(session(sLogin), { table: 'report_templates', action: 'insert', payload: { id: 'x', name: 'x', kind: 'header' } }), /administrators/);
  ok('copy settings brings templates to wholesale', await rpc(W, 'copy_from_retail', { p_what: { settings: true } }));
  check('wholesale has the template, settings copied again', (await select(W, 'report_templates')).length === 1 && (await select(W, 'settings'))[0].pharmacy_name === 'Nayo Pharmacy');
  // Persistence: restart keeps both data sets apart
  await stop(); await start();
  check('after restart: sales stay separate, stock stays shared, prices stay separate', (await select(W, 'sales')).length === 3 && (await chairStock(W)) === before + 6 && (await chairStock(A)) === before + 6 && (await select(W, 'products', [{ op: 'eq', field: 'id', value: chair.id }]))[0].sell_price === 410000 && (await select(A, 'products', [{ op: 'eq', field: 'id', value: chair.id }]))[0].sell_price === 460000);
  check('wholesale data is saved in its own folder', fs.existsSync(path.join(DATA, 'wholesale', 'pharmacy-manager.json')));
  const st = (await call('/api/status', undefined, W)).body;
  check('status reports the wholesale data set', st.mode === 'wholesale' && /wholesale/.test(st.backupFolder || ''), st);
  ok('turn wholesale off', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { wholesale_enabled: false } }));
  check('wholesale closed again', (await call('/api/query', { table: 'products' }, W)).mode === 'retail');
  // R17: lock the system to one side (main administrator only).
  const mLogin = (await call('/api/auth/signin', { username: 'manager', password: 'mgr123' })).body;
  if (mLogin.token) denied('another administrator cannot change the edition', await q(session(mLogin), { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { edition: 'wholesale' } }), /main administrator/);
  ok('main administrator locks the system to Wholesale only', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { edition: 'wholesale' } }));
  const lockedR = await call('/api/query', { table: 'sales' }, A);
  check('wholesale only: a Retail device is answered from Wholesale', lockedR.mode === 'wholesale' && lockedR.body.data.length === 3, { mode: lockedR.mode, n: lockedR.body.data?.length });
  const lockedW = await call('/api/rpc', { name: 'record_expense', args: { p_category: 'Rent', p_amount: 1, p_payment_method: 'cash' } }, A);
  check('wholesale only: a Retail device cannot write to Retail', lockedW.status === 403 && lockedW.body.code === 'retail_off', lockedW);
  check('wholesale only: every staff member may use Wholesale', (await call('/api/query', { table: 'products' }, SW)).mode === 'wholesale');
  ok('wholesale only: staff can sell in Wholesale', await rpc(SW, 'complete_sale', { p_lines: [{ product_id: gloves.id, batch_id: gb.id, quantity_base: 50, quantity_sell: 1, unit_price: 20000, unit: 'box' }], p_payments: [{ method: 'cash', amount: 23600 }] }));
  ok('main administrator sets Retail only (from the Wholesale screen)', await q(W, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { edition: 'retail', wholesale_enabled: false } }));
  check('retail only: a Wholesale device is answered from Retail', (await call('/api/query', { table: 'products' }, W)).mode === 'retail');
  denied('an unknown edition is refused', await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { edition: 'xyz' } }), /Choose Retail/);
  check('retail data is all still there', (await select(A, 'sales')).length > 3);
}
/* R7: prices locked for staff, purchase & expense editing, multi-batch and credit sales,
 * receipt details, no negative stock, offline sales sync, backups and network. */
async function r7Checks(A) {
  console.log('\nR7 - prices, purchases & expenses editing, credit, batches, offline sales');
  const ins = async (table, payload) => (await q(A, { table, action: 'insert', payload, returning: true, select: '*', single: 'single' })).data;
  const s1 = await ins('suppliers', { name: 'Kampala Pharma Wholesalers' });
  const s2 = await ins('suppliers', { name: 'Abacus Distributors' });
  const p = await ins('products', { name: 'Amoxicillin 500mg', base_unit: 'capsule', sell_unit: 'strip', purchase_unit: 'box', sell_to_base: 10, purchase_to_base: 100, sell_price: 1000, status: 'active', prescription: false });
  const line = (batch, qty, exp, cost = 5000, extra = {}) => ({ product_id: p.id, purchase_unit: 'box', purchase_to_base: 100, batch_no: batch, manufacture_date: daysFromNow(-30), expiry_date: daysFromNow(exp), quantity: qty, unit_cost: cost, ...extra });
  const pur = await rpc(A, 'complete_purchase', { p_supplier_id: s1.id, p_paid: 2000, p_payment_method: 'cash', p_invoice_no: 'INV-R7', p_lines: [line('B1', 1, 200), line('B2', 2, 400)] });
  ok('purchase with two batches', pur);
  const importSupplier = await ins('suppliers', { name: 'Purchase import test supplier' });
  const phenytoin = await ins('products', { name: 'Phenytoin Injection 250mg/5mL', base_unit: 'Ampoule', sell_unit: 'Ampoule', purchase_unit: 'Amp', sell_to_base: 1, purchase_to_base: 5, sell_price: 7000, min_stock: 5, status: 'active', track_batch: true, track_expiry: true });
  const newWorkbookProduct = {
    product_code: 'WB-NEW-001', barcode: 'WB-NEW-001-BAR', name: 'Workbook-created medicine',
    strength: '10 mg', generic_name: 'Workbook generic', brand_name: 'Workbook brand', active_ingredient: 'Workbook active ingredient', dosage_form: 'tablet',
    item_type: 'medicine', category: '', base_unit: 'tablet', sell_unit: 'strip',
    sell_to_base: 10, purchase_unit: 'box', purchase_to_base: 100, sell_price: 100,
    wholesale_price: 0, pack_price: 0, min_stock: 5, max_stock: 0, reorder_unit: 'box', reorder_to_base: 100,
    status: 'active', track_batch: true, track_expiry: true, track_manufacture_date: true,
    prescription: false, controlled: false, restrict_small_unit_sales: false, restrict_to_small_unit_sales: false,
  };
  const newWorkbookPurchaseRow = (detail, extra = {}) => ({
    product_code: detail.product_code, barcode: detail.barcode, name: detail.name, strength: detail.strength,
    batch_no: 'WB-NEW-LOT', manufacture_date: daysFromNow(-10), expiry_date: '2029-12-31',
    unit: detail.purchase_unit, unit_kind: 'purchase', quantity: 1, unit_cost: 5000,
    new_product: detail, new_product_key: `code:${detail.product_code.toLowerCase()}`, new_product_sheet_row: 2,
    ...extra,
  });
  const newWorkbookReceiptLine = (row, index = 0, extra = {}) => ({
    product_id: null, new_product_key: row.new_product_key, new_product: row.new_product,
    purchase_unit: row.unit, purchase_to_base: row.new_product.purchase_to_base,
    batch_no: row.batch_no, manufacture_date: row.manufacture_date, expiry_date: row.expiry_date,
    quantity: row.quantity, unit_cost: row.unit_cost, sell_price: row.sell_price ?? row.new_product.sell_price,
    min_stock: row.min_stock ?? row.new_product.min_stock, import_row_index: index, ...extra,
  });
  const newWorkbookRow = newWorkbookPurchaseRow(newWorkbookProduct);
  const newWorkbookDraftResponse = await call('/api/purchase-import-drafts', { draft: {
    title: 'R98 new-product purchase workbook test', source_name: 'new-products.xlsx', source_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    source_size: 4, source_last_modified: 6000, source_data_url: 'data:text/csv;base64,Uk93MQ==',
    state: { rows: [newWorkbookRow], matched_rows: [], unmatched_rows: [], matched_product_ids: {}, ready_rows: [0], supplier_id: importSupplier.id, supplier_confirmed: true },
  } }, A);
  const newWorkbookDraftId = newWorkbookDraftResponse.body.draft?.id;
  check('new-product purchase workbook draft is saved for receipt review', newWorkbookDraftResponse.status === 200 && !!newWorkbookDraftId, newWorkbookDraftResponse.body);
  const purchaseCountBeforeNewProduct = (await select(A, 'purchases')).length;
  const newProductReceipt = await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 0, p_invoice_no: 'WB-NEW-001', p_lines: [newWorkbookReceiptLine(newWorkbookRow)],
    p_import_draft_ids: [newWorkbookDraftId], p_import_row_indices: [0], p_import_receive_all: true,
    p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  });
  ok('receiving a linked workbook creates the new product and its stock in one purchase', newProductReceipt);
  const createdWorkbookProduct = (await select(A, 'products', [{ op: 'eq', field: 'product_code', value: newWorkbookProduct.product_code }]))[0];
  const createdWorkbookBatch = createdWorkbookProduct && (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: createdWorkbookProduct.id }]))[0];
  check('new product fields, supplier/category links, batch stock and audit trail are recorded',
    createdWorkbookProduct?.name === newWorkbookProduct.name
      && createdWorkbookProduct?.supplier_id === importSupplier.id
      && createdWorkbookProduct?.base_unit === 'tablet'
      && createdWorkbookProduct?.active_ingredient === newWorkbookProduct.active_ingredient
      && Number(createdWorkbookProduct?.purchase_to_base) === 100
      && Number(createdWorkbookProduct?.sell_price) === 100
      && createdWorkbookProduct?.category_id === null
      && Number(createdWorkbookBatch?.quantity_base) === 100
      && (await select(A, 'audit_log', [{ op: 'eq', field: 'entity_id', value: createdWorkbookProduct?.id }])).some((entry) => entry.action === 'create' && entry.entity === 'product'));
  denied('received new-product workbook cannot be applied twice', await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 0, p_invoice_no: 'WB-NEW-001-DUPLICATE', p_lines: [newWorkbookReceiptLine(newWorkbookRow)],
    p_import_draft_ids: [newWorkbookDraftId], p_import_row_indices: [0], p_import_receive_all: true,
    p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  }), /unavailable or has already been received/i);
  check('duplicate new-product workbook receipt creates no extra purchase or product',
    (await select(A, 'purchases')).length === purchaseCountBeforeNewProduct + 1
      && (await select(A, 'products', [{ op: 'eq', field: 'product_code', value: newWorkbookProduct.product_code }])).length === 1);
  const rollbackProduct = { ...newWorkbookProduct, product_code: 'WB-ROLLBACK-001', barcode: 'WB-ROLLBACK-001-BAR', name: 'Workbook rollback medicine', category: 'Rollback-only category', sell_price: 0 };
  const rollbackRow = newWorkbookPurchaseRow(rollbackProduct, { batch_no: 'WB-ROLLBACK-LOT', quantity: 0, sell_price: 0 });
  const rollbackDraftResponse = await call('/api/purchase-import-drafts', { draft: {
    title: 'R98 new-product rollback test', source_name: 'rollback.xlsx', source_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    source_size: 4, source_last_modified: 6001, source_data_url: 'data:text/csv;base64,Uk93MQ==',
    state: { rows: [rollbackRow], matched_rows: [], unmatched_rows: [], matched_product_ids: {}, ready_rows: [0], supplier_id: importSupplier.id, supplier_confirmed: true },
  } }, A);
  const rollbackDraftId = rollbackDraftResponse.body.draft?.id;
  const rollbackPurchaseCount = (await select(A, 'purchases')).length;
  denied('invalid receipt quantity rolls back staged product and category creation', await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 0, p_invoice_no: 'WB-ROLLBACK-001', p_lines: [newWorkbookReceiptLine(rollbackRow)],
    p_import_draft_ids: [rollbackDraftId], p_import_row_indices: [0], p_import_receive_all: true,
    p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  }), /quantity/i);
  check('failed new-product receipt leaves no product, category or purchase side effects',
    (await select(A, 'purchases')).length === rollbackPurchaseCount
      && !(await select(A, 'products', [{ op: 'eq', field: 'product_code', value: rollbackProduct.product_code }])).length
      && !(await select(A, 'categories', [{ op: 'eq', field: 'name', value: rollbackProduct.category }])).length);
  const purchaseManager = await rpc(A, 'admin_create_staff', {
    p_email: 'purchase-manager@pharmacy.ug', p_password: 'purchase123', p_full_name: 'Purchase Manager', p_role: 'dispenser',
    p_dispenser_permissions: { can_edit_purchases: false, can_manage_products: true },
  });
  ok('create purchase-only staff for product-creation permission test', purchaseManager);
  const purchaseManagerProfile = (await select(A, 'profiles')).find((profile) => profile.email === 'purchase-manager@pharmacy.ug');
  const purchaseManagerSession = session((await call('/api/auth/signin', { username: 'purchase-manager', password: 'purchase123' })).body);
  const deniedProductRow = newWorkbookPurchaseRow({ ...newWorkbookProduct, product_code: 'WB-DENIED-001', barcode: 'WB-DENIED-001-BAR', name: 'Workbook denied product', category: 'Denied category' }, { batch_no: 'WB-DENIED-LOT', sell_price: 0 });
  const deniedProductDraftResponse = await call('/api/purchase-import-drafts', { draft: {
    title: 'R98 product permission test', source_name: 'denied.xlsx', source_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    source_size: 4, source_last_modified: 6002, source_data_url: 'data:text/csv;base64,Uk93MQ==',
    state: { rows: [deniedProductRow], matched_rows: [], unmatched_rows: [], matched_product_ids: {}, ready_rows: [0], supplier_id: importSupplier.id, supplier_confirmed: true },
  } }, purchaseManagerSession);
  const deniedProductDraftId = deniedProductDraftResponse.body.draft?.id;
  denied('purchase-only staff cannot create a product without product-management permission', await rpc(purchaseManagerSession, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 0, p_invoice_no: 'WB-DENIED-001', p_lines: [newWorkbookReceiptLine(deniedProductRow)],
    p_import_draft_ids: [deniedProductDraftId], p_import_row_indices: [0], p_import_receive_all: true,
    p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  }), /not permitted to create products/i);
  check('denied staff product creation has no product or purchase side effects', !!purchaseManagerProfile
    && !(await select(A, 'products', [{ op: 'eq', field: 'product_code', value: 'WB-DENIED-001' }])).length
    && (await select(A, 'purchases')).length === purchaseCountBeforeNewProduct + 1);
  const receiveTestDraftResponse = await call('/api/purchase-import-drafts', { draft: {
    title: 'R98 import receipt test',
    source_name: 'phenytoin.csv',
    source_type: 'text/csv',
    source_size: 4,
    source_last_modified: 5678,
    source_data_url: 'data:text/csv;base64,Uk93MQ==',
    state: { rows: [{ name: 'Phenytoin Injection', batch_no: 'RS25384', unit: 'Amp', quantity: 20, unit_cost: 4200 }], preview: [], matched_rows: [0], unmatched_rows: [], form: { lines: [] } },
  } }, A);
  const receiveTestDraftId = receiveTestDraftResponse.body.draft?.id;
  check('import receipt test draft saved', receiveTestDraftResponse.status === 200 && !!receiveTestDraftId, receiveTestDraftResponse.body);
  const phenytoinMinimumBeforeReceipt = Number(phenytoin.min_stock || 0);
  const importedPurchaseLines = [{ product_id: phenytoin.id, purchase_unit: 'Amp', purchase_to_base: 5, batch_no: 'RS25384', manufacture_date: daysFromNow(-30), expiry_date: '2029-02-28', quantity: 20, unit_cost: 4200, sell_price: 7000, min_stock: 5 }];
  const purchaseCountBeforeUnconfirmed = (await select(A, 'purchases')).length;
  denied('saved purchase import cannot be received until its supplier is confirmed', await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 0, p_invoice_no: 'IMPORT-RS25384', p_lines: importedPurchaseLines,
    p_import_draft_ids: [receiveTestDraftId], p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: false,
  }), /confirm the supplier/i);
  check('unconfirmed supplier attempt leaves purchase rows unchanged', (await select(A, 'purchases')).length === purchaseCountBeforeUnconfirmed);
  const importedPurchase = await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 0, p_invoice_no: 'IMPORT-RS25384', p_lines: importedPurchaseLines,
    p_import_draft_ids: [receiveTestDraftId], p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  });
  ok('corrected imported Phenytoin row can be received as a purchase', importedPurchase);
  const receivedDraftList = await call('/api/purchase-import-drafts', undefined, A);
  check('receiving a purchase atomically completes its import draft and blocks resume', receivedDraftList.body.drafts?.find((draft) => draft.id === receiveTestDraftId)?.status === 'received'
    && (await call(`/api/purchase-import-drafts?id=${encodeURIComponent(receiveTestDraftId)}`, undefined, A)).status === 400);
  const purchaseCountAfterImport = (await select(A, 'purchases')).length;
  denied('the same received import draft cannot post stock a second time', await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 0, p_invoice_no: 'IMPORT-RS25384-DUPLICATE', p_lines: importedPurchaseLines,
    p_import_draft_ids: [receiveTestDraftId], p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  }), /unavailable or has already been received/i);
  check('duplicate receive attempt leaves purchase count unchanged', (await select(A, 'purchases')).length === purchaseCountAfterImport);
  const importedItem = (await select(A, 'purchase_items', [{ op: 'eq', field: 'purchase_id', value: importedPurchase.data?.id }]))[0];
  const importedBatch = (await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: phenytoin.id }, { op: 'eq', field: 'batch_no', value: 'RS25384' }]))[0];
  check('received import persists purchase line, stock conversion, and supplier balance', importedItem?.unit === 'Amp'
    && Number(importedItem.quantity_purchase) === 20
    && Number(importedItem.quantity_base) === 100
    && Number(importedBatch?.quantity_base) === 100
    && Number(importedPurchase.data?.total) === 84000
    && Number(importedPurchase.data?.balance) === 84000
    && importedPurchase.data?.status === 'received');
  check('purchase receipt does not change the product minimum-stock setting', Number((await select(A, 'products', [{ op: 'eq', field: 'id', value: phenytoin.id }]))[0]?.min_stock || 0) === phenytoinMinimumBeforeReceipt);
  const partialImportRows = [
    { name: phenytoin.name, batch_no: 'R98-BULK-A', manufacture_date: daysFromNow(-30), expiry_date: '2029-02-28', unit: 'Amp', unit_kind: 'purchase', quantity: 2, unit_cost: 4200, sell_price: 7000, min_stock: 5 },
    { name: 'Unresolved imported medicine', batch_no: 'R98-UNMATCHED', manufacture_date: daysFromNow(-30), expiry_date: '2029-02-28', unit: 'Amp', unit_kind: 'purchase', quantity: 3, unit_cost: 4200, sell_price: 7000, min_stock: 5 },
    { name: phenytoin.name, batch_no: 'R98-BULK-C', manufacture_date: daysFromNow(-30), expiry_date: '2029-02-28', unit: 'Amp', unit_kind: 'purchase', quantity: 4, unit_cost: 4200, sell_price: 7000, min_stock: 5 },
  ];
  const partialDraftResponse = await call('/api/purchase-import-drafts', { draft: {
    title: 'R98 aggregate delivery test',
    source_name: 'partial-import.csv',
    source_type: 'text/csv',
    source_size: 4,
    source_last_modified: 5679,
    source_data_url: 'data:text/csv;base64,Uk93MQ==',
    state: { rows: partialImportRows, matched_rows: [0, 2], unmatched_rows: [1], matched_product_ids: { 0: phenytoin.id, 2: phenytoin.id }, ready_rows: [0, 2], received_rows: { 0: 'untrusted-client-receipt' }, supplier_id: importSupplier.id, supplier_confirmed: true },
  } }, A);
  const aggregatePurchaseImportDraftId = partialDraftResponse.body.draft?.id || '';
  check('import draft creation ignores client-supplied receipt markers', partialDraftResponse.status === 200
    && Object.keys(partialDraftResponse.body.draft.state.received_rows || {}).length === 0);
  const partialLine = (rowIndex, row) => ({ product_id: phenytoin.id, purchase_unit: 'Amp', purchase_to_base: 5, batch_no: row.batch_no, manufacture_date: row.manufacture_date, expiry_date: row.expiry_date, quantity: row.quantity, unit_cost: row.unit_cost, sell_price: row.sell_price, min_stock: row.min_stock, import_row_index: rowIndex });
  const partialPurchaseCountBefore = (await select(A, 'purchases')).length;
  const partialLinesBefore = (await select(A, 'purchase_items')).length;
  const importPaymentsBeforeInvalid = await select(A, 'supplier_payments', [{ op: 'eq', field: 'supplier_id', value: importSupplier.id }]);
  const journalsBeforeInvalid = await select(A, 'journal_entries');
  const oneRowLine = [partialLine(0, partialImportRows[0])];
  denied('legacy per-row import receipt cannot create a separate delivery', await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 2100, p_payment_method: 'mobile_money', p_lines: oneRowLine,
    p_import_draft_id: aggregatePurchaseImportDraftId, p_import_row_indices: [0], p_import_receive_all: false,
    p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  }), /must be received together as one complete delivery/i);
  denied('bulk receipt cannot split an import across multiple purchases', await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 0, p_lines: [partialLine(0, partialImportRows[0]), partialLine(2, partialImportRows[2])],
    p_import_draft_id: aggregatePurchaseImportDraftId, p_import_row_indices: [0, 2], p_import_receive_all: true,
    p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  }), /every row in the saved import together as one delivery/i);
  denied('unresolved import rows block the whole delivery atomically', await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 0, p_lines: partialImportRows.map((row, index) => partialLine(index, row)),
    p_import_draft_id: aggregatePurchaseImportDraftId, p_import_row_indices: [0, 1, 2], p_import_receive_all: true,
    p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  }), /no longer matches the selected product/i);
  denied('whole-delivery receipt still requires supplier confirmation', await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: 0, p_lines: partialImportRows.map((row, index) => partialLine(index, row)),
    p_import_draft_id: aggregatePurchaseImportDraftId, p_import_row_indices: [0, 1, 2], p_import_receive_all: true,
    p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: false,
  }), /confirm the supplier/i);
  check('rejected partial, unresolved and unconfirmed receipts post no purchase, stock, payment, journal or draft changes',
    (await select(A, 'purchases')).length === partialPurchaseCountBefore
      && (await select(A, 'purchase_items')).length === partialLinesBefore
      && (await select(A, 'supplier_payments', [{ op: 'eq', field: 'supplier_id', value: importSupplier.id }])).length === importPaymentsBeforeInvalid.length
      && (await select(A, 'journal_entries')).length === journalsBeforeInvalid.length
      && !(await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: phenytoin.id }, { op: 'eq', field: 'batch_no', value: 'R98-BULK-A' }])).length
      && (await call(`/api/purchase-import-drafts?id=${encodeURIComponent(aggregatePurchaseImportDraftId)}`, undefined, A)).body.draft?.status === 'open');
  await stop('SIGKILL');
  await start();
  const partialDraftAfterRestart = await call(`/api/purchase-import-drafts?id=${encodeURIComponent(aggregatePurchaseImportDraftId)}`, undefined, A);
  check('unposted whole-import draft and unresolved source rows survive a server restart',
    partialDraftAfterRestart.status === 200
      && partialDraftAfterRestart.body.draft.status === 'open'
      && Object.keys(partialDraftAfterRestart.body.draft.state.received_rows || {}).length === 0
      && partialDraftAfterRestart.body.draft.state.rows[1].name === 'Unresolved imported medicine'
      && partialDraftAfterRestart.body.draft.state.rows[2].batch_no === 'R98-BULK-C');
  const correctedPartialRows = [...partialImportRows];
  correctedPartialRows[1] = { ...correctedPartialRows[1], name: phenytoin.name, batch_no: 'R98-BULK-B' };
  const correctedPartialState = {
    ...partialDraftAfterRestart.body.draft.state,
    rows: correctedPartialRows,
    matched_rows: [0, 1, 2],
    unmatched_rows: [],
    matched_product_ids: { 0: phenytoin.id, 1: phenytoin.id, 2: phenytoin.id },
    ready_rows: [0, 1, 2],
  };
  const partialDraftUpdated = await call('/api/purchase-import-drafts', { draft: {
    id: aggregatePurchaseImportDraftId,
    title: 'R98 aggregate delivery test',
    source_name: 'partial-import.csv',
    source_type: 'text/csv',
    source_size: 4,
    source_last_modified: 5679,
    source_data_url: 'data:text/csv;base64,Uk93MQ==',
    state: correctedPartialState,
  } }, A);
  check('correcting an unresolved import row remains draft-only with no stock or accounting posts',
    partialDraftUpdated.status === 200
      && partialDraftUpdated.body.draft.state.rows[0].batch_no === 'R98-BULK-A'
      && partialDraftUpdated.body.draft.state.rows[1].batch_no === 'R98-BULK-B'
      && Object.keys(partialDraftUpdated.body.draft.state.received_rows || {}).length === 0
      && (await select(A, 'purchases')).length === partialPurchaseCountBefore
      && !(await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: phenytoin.id }, { op: 'eq', field: 'batch_no', value: 'R98-BULK-B' }])).length);
  const supplierBalanceBeforeBulk = Number((await rpc(A, 'supplier_balances')).data?.[importSupplier.id] || 0);
  const bulkPaidAmount = 10500;
  const aggregatePurchase = await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: bulkPaidAmount, p_payment_method: 'bank',
    p_lines: correctedPartialRows.map((row, index) => partialLine(index, row)),
    p_import_draft_id: aggregatePurchaseImportDraftId, p_import_row_indices: [0, 1, 2], p_import_receive_all: true,
    p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  });
  ok('one complete imported delivery receives every row together', aggregatePurchase);
  const aggregatePurchaseItems = await select(A, 'purchase_items', [{ op: 'eq', field: 'purchase_id', value: aggregatePurchase.data?.id }]);
  const aggregatePayments = (await select(A, 'supplier_payments', [{ op: 'eq', field: 'supplier_id', value: importSupplier.id }]))
    .filter((payment) => payment.allocations?.some((allocation) => allocation.purchase_id === aggregatePurchase.data?.id));
  const supplierBalanceAfterBulk = Number((await rpc(A, 'supplier_balances')).data?.[importSupplier.id] || 0);
  check('one atomic bulk receipt creates one delivery with every line, one payment and reconciled supplier balance',
    aggregatePurchaseItems.length === 3
      && aggregatePurchaseItems.every((item) => item.purchase_id === aggregatePurchase.data?.id)
      && Number(aggregatePurchase.data?.total) === 37800
      && Number(aggregatePurchase.data?.paid) === bulkPaidAmount
      && Number(aggregatePurchase.data?.balance) === 27300
      && aggregatePurchase.data?.payment_status === 'partial'
      && aggregatePayments.length === 1
      && Number(aggregatePayments[0]?.amount) === bulkPaidAmount
      && aggregatePayments[0]?.method === 'bank'
      && near(supplierBalanceAfterBulk - supplierBalanceBeforeBulk, 27300)
      && (await select(A, 'journal_entries', [{ op: 'eq', field: 'source_id', value: aggregatePurchase.data?.id }])).length >= 2
      && (await call('/api/purchase-import-drafts', undefined, A)).body.drafts?.find((draft) => draft.id === aggregatePurchaseImportDraftId)?.status === 'received');
  const bulkBatches = await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: phenytoin.id }]);
  check('all three imported batch quantities post under the single delivery',
    bulkBatches.some((batch) => batch.batch_no === 'R98-BULK-A' && Number(batch.quantity_base) === 10)
      && bulkBatches.some((batch) => batch.batch_no === 'R98-BULK-B' && Number(batch.quantity_base) === 15)
      && bulkBatches.some((batch) => batch.batch_no === 'R98-BULK-C' && Number(batch.quantity_base) === 20));
  const purchaseCountAfterAggregate = (await select(A, 'purchases')).length;
  const paymentsAfterAggregate = (await select(A, 'supplier_payments', [{ op: 'eq', field: 'supplier_id', value: importSupplier.id }])).length;
  denied('a received whole-import draft cannot post a second delivery', await rpc(A, 'complete_purchase', {
    p_supplier_id: importSupplier.id, p_paid: bulkPaidAmount, p_payment_method: 'bank',
    p_lines: correctedPartialRows.map((row, index) => partialLine(index, row)),
    p_import_draft_id: aggregatePurchaseImportDraftId, p_import_row_indices: [0, 1, 2], p_import_receive_all: true,
    p_import_supplier_id: importSupplier.id, p_import_supplier_confirmed: true,
  }), /unavailable or has already been received/i);
  check('duplicate whole-delivery receipt adds no purchase or payment',
    (await select(A, 'purchases')).length === purchaseCountAfterAggregate
      && (await select(A, 'supplier_payments', [{ op: 'eq', field: 'supplier_id', value: importSupplier.id }])).length === paymentsAfterAggregate);
  const fullyPaidAggregate = await rpc(A, 'update_purchase', {
    p_purchase_id: aggregatePurchase.data?.id, p_paid: 37800, p_payment_method: 'mobile_money',
    p_lines: correctedPartialRows.map((row) => ({ ...partialLine(0, row), import_row_index: undefined })),
  });
  check('opened aggregate delivery can be changed to fully paid with a chosen method',
    !fullyPaidAggregate.error
      && Number(fullyPaidAggregate.data?.paid) === 37800
      && Number(fullyPaidAggregate.data?.balance) === 0
      && fullyPaidAggregate.data?.payment_status === 'paid'
      && (await select(A, 'supplier_payments', [{ op: 'eq', field: 'supplier_id', value: importSupplier.id }])).some((payment) =>
        payment.allocations?.some((allocation) => allocation.purchase_id === aggregatePurchase.data?.id && Number(allocation.amount) === 37800)
          && payment.method === 'mobile_money'));
  const unpaidAggregate = await rpc(A, 'update_purchase', {
    p_purchase_id: aggregatePurchase.data?.id, p_paid: 0, p_payment_method: 'cash',
    p_lines: correctedPartialRows.map((row) => ({ ...partialLine(0, row), import_row_index: undefined })),
  });
  check('opened aggregate delivery can be returned to unpaid without leaving a payment transaction',
    !unpaidAggregate.error
      && Number(unpaidAggregate.data?.paid) === 0
      && Number(unpaidAggregate.data?.balance) === 37800
      && unpaidAggregate.data?.payment_status === 'unpaid'
      && !(await select(A, 'supplier_payments', [{ op: 'eq', field: 'supplier_id', value: importSupplier.id }])).some((payment) =>
        payment.allocations?.some((allocation) => allocation.purchase_id === aggregatePurchase.data?.id)));
  const legacyUnitProduct = await ins('products', {
    name: 'Legacy same-unit conversion fixture', base_unit: 'vial', sell_unit: 'vial', sell_to_base: 10,
    purchase_unit: 'vial', purchase_to_base: 100, sell_price: 1000, purchase_price: 100,
    status: 'active', track_batch: false, track_expiry: false, track_manufacture_date: false,
  });
  const legacyUnitBatch = await rpc(A, 'add_batch', { p_product_id: legacyUnitProduct.id, p_batch_no: 'LEGACY-VIAL', p_quantity_base: 37, p_purchase_cost: 100 });
  const legacyLedgerBefore = await select(A, 'stock_ledger', [{ op: 'eq', field: 'product_id', value: legacyUnitProduct.id }]);
  const correctedLegacyUnits = await rpc(A, 'update_pack_units', {
    p_product_id: legacyUnitProduct.id, p_sell_unit: 'vial', p_sell_to_base: 1, p_purchase_unit: 'vial', p_purchase_to_base: 1,
  });
  const legacyUnitBatchAfter = (await select(A, 'batches', [{ op: 'eq', field: 'id', value: legacyUnitBatch.data?.id }]))[0];
  const legacyLedgerAfter = await select(A, 'stock_ledger', [{ op: 'eq', field: 'product_id', value: legacyUnitProduct.id }]);
  check('correcting legacy same-unit conversions preserves on-hand stock and stock-ledger history',
    !correctedLegacyUnits.error
      && Number(correctedLegacyUnits.data?.sell_to_base) === 1
      && Number(correctedLegacyUnits.data?.purchase_to_base) === 1
      && Number(legacyUnitBatchAfter?.quantity_base) === 37
      && legacyLedgerAfter.length === legacyLedgerBefore.length
      && legacyLedgerAfter.reduce((sum, entry) => sum + Number(entry.quantity_base || 0), 0) === legacyLedgerBefore.reduce((sum, entry) => sum + Number(entry.quantity_base || 0), 0));
  const batchOf = async (no) => (await select(A, 'batches', [{ op: 'eq', field: 'batch_no', value: no }]))[0];
  let b1 = await batchOf('B1'); let b2 = await batchOf('B2');

  // Staff restrictions: prices and purchases are blocked unless allowed.
  ok('create a dispenser with default restrictions', await rpc(A, 'admin_create_staff', { p_email: 'r7@pharmacy.ug', p_password: 'r7pass1', p_full_name: 'R7 Dispenser', p_role: 'dispenser' }));
  const eLogin = (await call('/api/auth/signin', { username: 'user-r7', password: 'r7pass1' })).body; const E = session(eLogin);
  const sale1 = (extra = {}, lines = [{ product_id: p.id, batch_id: b2.id, quantity_base: 10, quantity_sell: 1, unit_price: 1000 }]) => ({ p_lines: lines, p_payments: [{ method: 'cash', amount: 1000 }], ...extra });
  denied('dispenser cannot sell below the list price', await rpc(E, 'complete_sale', sale1({}, [{ product_id: p.id, batch_id: b2.id, quantity_base: 10, quantity_sell: 1, unit_price: 900 }])), /not permitted to change the selling price/);
  denied('dispenser cannot give a sale discount', await rpc(E, 'complete_sale', sale1({ p_discount: 100, p_payments: [{ method: 'cash', amount: 900 }] })), /discount/);
  denied('dispenser cannot give a line discount', await rpc(E, 'complete_sale', sale1({}, [{ product_id: p.id, batch_id: b2.id, quantity_base: 10, quantity_sell: 1, unit_price: 1000, discount: 100 }])), /discount/);
  denied('dispenser cannot change a product selling price', await q(E, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: p.id }], payload: { sell_price: 1 } }), /selling prices/);
  denied('dispenser cannot receive purchases by default', await rpc(E, 'complete_purchase', { p_supplier_id: s1.id, p_lines: [line('B9', 1, 300)] }), /Receive & edit purchases/);
  check('dispenser can view purchases', (await select(E, 'purchases')).length >= 1);
  denied('dispenser cannot edit purchases by default', await rpc(E, 'update_purchase', { p_purchase_id: pur.data.id, p_lines: [line('B1', 1, 200)] }), /Receive & edit purchases/);
  const eId = eLogin.user.id;
  ok('administrator allows receive & edit purchases', await rpc(A, 'admin_update_staff', { p_user_id: eId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_edit_purchases: false } }));
  const ePur = await rpc(E, 'complete_purchase', { p_supplier_id: s2.id, p_lines: [line('B3', 1, 500, 6000, { sell_price: 50 })] });
  ok('allowed dispenser receives a purchase', ePur);
  check('…but their purchase does not change the selling price', Number((await select(A, 'products', [{ op: 'eq', field: 'id', value: p.id }]))[0].sell_price) === 1000);
  check('allowed dispenser sees purchase costs', (await select(E, 'purchase_items')).some((i) => i.unit_cost !== undefined));
  ok('administrator allows price changes for the dispenser', await rpc(A, 'admin_update_staff', { p_user_id: eId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_edit_purchases: false, can_change_prices: false } }));
  ok('…now the dispenser may give a discount', await rpc(E, 'complete_sale', sale1({ p_discount: 100, p_payments: [{ method: 'cash', amount: 900 }] })));
  b2 = await batchOf('B2');

  // Multiple batches, zero and negative stock.
  const multi = await rpc(A, 'complete_sale', { p_lines: [{ product_id: p.id, batch_id: b1.id, quantity_base: 100, quantity_sell: 10, unit_price: 1000 }, { product_id: p.id, batch_id: b2.id, quantity_base: 50, quantity_sell: 5, unit_price: 1000 }], p_payments: [{ method: 'mobile_money', amount: 15000 }] });
  ok('one product sold from two batches (first batch ran out)', multi);
  b1 = await batchOf('B1'); b2 = await batchOf('B2');
  check('both batches reduced', Number(b1.quantity_base) === 0 && Number(b2.quantity_base) === 140, { b1: b1.quantity_base, b2: b2.quantity_base });
  denied('selling from an empty batch is refused', await rpc(A, 'complete_sale', sale1({}, [{ product_id: p.id, batch_id: b1.id, quantity_base: 10, quantity_sell: 1, unit_price: 1000 }])), /out of stock/);
  denied('selling more than a batch holds is refused', await rpc(A, 'complete_sale', { p_lines: [{ product_id: p.id, batch_id: b2.id, quantity_base: 500, quantity_sell: 50, unit_price: 1000 }], p_payments: [{ method: 'cash', amount: 50000 }] }), /another batch/);
  denied('negative stock quantity is refused', await q(A, { table: 'batches', action: 'update', filters: [{ op: 'eq', field: 'id', value: b2.id }], payload: { quantity_base: -5 } }), /cannot be negative/);
  denied('negative selling price is refused', await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: p.id }], payload: { sell_price: -1 } }), /cannot be negative/);
  denied('negative sale quantity is refused', await rpc(A, 'complete_sale', sale1({}, [{ product_id: p.id, batch_id: b2.id, quantity_base: -10, quantity_sell: -1, unit_price: 1000 }])), /greater than zero/);

  // Credit sale and receipt details.
  const cust = await ins('customers', { name: 'Grace Namuli', phone: '0772123456', email: 'grace@example.ug', address: 'Ntinda, Kampala', credit_limit: 0 });
  denied('walk-in customers cannot buy on credit', await rpc(A, 'complete_sale', sale1({ p_payments: [] })), /named customer/);
  const credit = await rpc(E, 'complete_sale', sale1({ p_customer_id: cust.id, p_payments: [] }));
  ok('sale on credit to a customer', credit);
  check('credit sale goes to the customer balance', near((await rpc(A, 'customer_balances')).data?.[cust.id], 1000));
  const walk = await rpc(E, 'complete_sale', sale1({ p_customer_details: { name: 'John Okello', phone: '0701234567', email: 'john@example.ug', address: 'Plot 5, Jinja Road' } }));
  ok('walk-in sale with customer details for the receipt', walk);
  check('receipt customer details are saved (phone tidied)', walk.data?.customer_details?.name === 'John Okello' && /^\+256 701 234 567$/.test(walk.data?.customer_details?.phone || ''), walk.data?.customer_details);
  const item = (await select(A, 'sale_items', [{ op: 'eq', field: 'sale_id', value: walk.data.id }]))[0];
  ok('cashier edits their receipt (directions, footer, address)', await rpc(E, 'update_sale_details', { p_sale_id: walk.data.id, p_customer_details: { name: 'John Okello', address: 'Plot 7, Jinja Road' }, p_receipt_footer: 'Get well soon', p_item_details: { [item.id]: { label: 'Amoxil 500', directions: '1 capsule 3 times a day' } } }));
  { const s = (await select(A, 'sales', [{ op: 'eq', field: 'id', value: walk.data.id }]))[0]; const it = (await select(A, 'sale_items', [{ op: 'eq', field: 'id', value: item.id }]))[0];
    check('receipt edits are stored; amounts unchanged', s.customer_details?.address === 'Plot 7, Jinja Road' && s.receipt_footer === 'Get well soon' && it.directions === '1 capsule 3 times a day' && it.receipt_label === 'Amoxil 500' && near(s.total, walk.data.total)); }

  // The same sale sent twice (lost answer, retry) is recorded once.
  const before = (await select(A, 'sales')).length;
  const c1 = await rpc(A, 'complete_sale', sale1({ p_client_id: 'pos-test-12345678', p_till_id: 'till-selftest-12345678' }));
  const c2 = await rpc(A, 'complete_sale', sale1({ p_client_id: 'pos-test-12345678' }));
  check('terminal id is stored and duplicate sale retry stays single', !c1.error && c1.data?.till_id === 'till-selftest-12345678' && c2.data?.duplicate === true && c2.data?.till_id === 'till-selftest-12345678' && (await select(A, 'sales')).length === before + 1);

  // Editing a purchase.
  denied('a purchase cannot be edited below stock already sold', await rpc(A, 'update_purchase', { p_purchase_id: pur.data.id, p_lines: [line('B1', 0.5, 200), line('B2', 2, 400)] }), /already been sold/);
  denied('a purchase total cannot drop below what was paid', await rpc(A, 'update_purchase', { p_purchase_id: pur.data.id, p_paid: 2000, p_lines: [line('B1', 1, 200, 1), line('B2', 2, 400, 1)] }), /more than the purchase total|cannot be less/);
  b2 = await batchOf('B2'); const b2Before = Number(b2.quantity_base);
  const edited = await rpc(A, 'update_purchase', { p_purchase_id: pur.data.id, p_supplier_id: s2.id, p_invoice_no: 'INV-R7-FIXED', p_paid: 2000, p_lines: [line('B1', 1, 200), line('B2', 1.5, 400, 5000)] });
  ok('edit a purchase (quantity, supplier, invoice)', edited);
  b2 = await batchOf('B2');
  check('stock follows the edit', Number(b2.quantity_base) === b2Before - 50, { before: b2Before, after: b2.quantity_base });
  check('purchase total and balance follow the edit', near(edited.data?.total, 12500) && near(edited.data?.balance, 10500) && edited.data?.supplier_id === s2.id && edited.data?.invoice_no === 'INV-R7-FIXED', edited.data);
  const sup = (await rpc(A, 'supplier_balances')).data || {};
  check('supplier balances move to the new supplier', near(sup[s1.id], 0) && near(sup[s2.id], 10500 + 6000), sup);
  ok('edit the same purchase again', await rpc(A, 'update_purchase', { p_purchase_id: pur.data.id, p_paid: 5000, p_payment_method: 'mobile_money', p_lines: [line('B1', 1, 200), line('B2', 1.5, 400, 5000)] }));
  const accs = new Map((await select(A, 'accounts')).map((a) => [a.id, a.code]));
  const purJ = (await select(A, 'journal_entries')).filter((j) => j.source_id === pur.data.id);
  const net = (code) => purJ.filter((j) => accs.get(j.account_id) === code).reduce((t, j) => t + j.debit - j.credit, 0);
  check('purchase accounts after two edits: stock 12,500, MoMo paid 5,000, owed 7,500', near(net('1100'), 12500) && near(net('1020'), -5000) && near(net('2000'), -7500) && near(net('1000'), 0), { stock: net('1100'), momo: net('1020'), ap: net('2000'), cash: net('1000') });
  check('purchase edits are in the audit trail', (await select(A, 'audit_log')).some((a) => a.entity === 'purchase' && a.action === 'update'));

  // Editing an expense.
  const ex = await rpc(A, 'record_expense', { p_category: 'Rent', p_amount: 10000, p_payment_method: 'cash' });
  const exE = await rpc(A, 'update_expense', { p_expense_id: ex.data.id, p_category: 'Electricity (UMEME / Yaka)', p_amount: 15000, p_payment_method: 'mobile_money', p_description: 'Yaka tokens' });
  ok('edit an expense (category, amount, method)', exE);
  { const j = (await select(A, 'journal_entries')).filter((x) => x.source_id === ex.data.id); const n = (code) => j.filter((x) => accs.get(x.account_id) === code).reduce((t, x) => t + x.debit - x.credit, 0);
    check('expense accounts follow the edit', near(n('6000'), 15000) && near(n('1020'), -15000) && near(n('1000'), 0), { exp: n('6000'), momo: n('1020'), cash: n('1000') }); }
  denied('expense amount cannot be zero or negative', await rpc(A, 'update_expense', { p_expense_id: ex.data.id, p_amount: -5 }), /greater than zero/);
  await rpc(A, 'admin_update_staff', { p_user_id: eId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_edit_purchases: false, can_change_prices: false, can_view_expenses: true } });
  denied('staff who cannot view expenses cannot edit someone else\'s expense', await rpc(E, 'update_expense', { p_expense_id: ex.data.id, p_amount: 1 }), /only edit expenses you recorded/);

  // Offline sales recorded on a till while the main computer was off.
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { prevent_below_cost_price: true } });
  const snapE = await rpc(E, 'offline_snapshot');
  check('authorized till copy includes product and batch costs plus cost protection setting', snapE.data?.products?.some((x) => x.id === p.id && Number(x.purchase_price) > 0) && snapE.data.batches.length > 0 && snapE.data.batches.some((b) => Number(b.purchase_cost) > 0) && snapE.data.settings.prevent_below_cost_price === true, snapE.error);
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { prevent_below_cost_price: false } });
  b2 = await batchOf('B2'); const left2 = Number(b2.quantity_base);
  const at = new Date(Date.now() - 3600 * 1000).toISOString();
  const offArgs = { p_offline_id: 'off-test-0001', p_offline_ref: 'OFF-ABC123', p_created_at: at, p_till_id: 'till-offline-12345678', p_lines: [{ product_id: p.id, batch_id: b2.id, quantity_base: 20, quantity_sell: 2, unit_price: 1000 }], p_payments: [{ method: 'cash', amount: 2000 }] };
  const off1 = await rpc(E, 'sync_offline_sale', offArgs);
  ok('offline sale is sent and recorded', off1);
  check('offline sale keeps its receipt number and time', off1.data?.reference === 'OFF-ABC123' && off1.data?.created_at === at, off1.data);
  check('offline sale keeps its till identity', off1.data?.till_id === 'till-offline-12345678', off1.data);
  const off2 = await rpc(E, 'sync_offline_sale', offArgs);
  check('sending the same offline sale again does not duplicate it', off2.data?.duplicate === true && (await select(A, 'sales')).filter((s) => s.offline_id === 'off-test-0001').length === 1);
  const off3 = await rpc(E, 'sync_offline_sale', { ...offArgs, p_offline_id: 'off-test-0002', p_offline_ref: 'OFF-ABC124', p_lines: [{ product_id: p.id, batch_id: b2.id, quantity_base: 10000, quantity_sell: 1000, unit_price: 1000 }], p_payments: [{ method: 'cash', amount: 1000000 }] });
  ok('an offline sale larger than the stock left is still recorded', off3);
  const after = await select(A, 'batches', [{ op: 'eq', field: 'product_id', value: p.id }]);
  check('…stock goes to zero, never negative, with a warning', after.every((b) => Number(b.quantity_base) >= 0) && (off3.data?.sync_warnings || []).some((w) => /zero/.test(w)), { left2, after: after.map((b) => b.quantity_base), w: off3.data?.sync_warnings });
  const oversoldSale = (await select(A, 'sales')).find((sale) => sale.offline_id === 'off-test-0002');
  check('oversold offline sale keeps a persistent stock-review warning', oversoldSale?.sync_warnings?.some((w) => /oversold offline/i.test(w)));
  check('offline stock conflict is auditable with its warning details', (await select(A, 'audit_log')).some((entry) => entry.entity === 'sale' && entry.entity_id === oversoldSale?.id && entry.action === 'sync_offline_sale' && entry.details?.warnings?.some((w) => /oversold offline/i.test(w))));
  const je = await select(A, 'journal_entries');
  check('books balance after R7 operations', near(je.reduce((t, e) => t + e.debit, 0), je.reduce((t, e) => t + e.credit, 0)));

  // Correcting a posted sale (Sales history → Edit) and voiding, with staff restrictions.
  const q2 = await ins('products', { name: 'Cetirizine 10mg', base_unit: 'tablet', sell_unit: 'strip', purchase_unit: 'box', sell_to_base: 10, purchase_to_base: 100, sell_price: 500, status: 'active' });
  await rpc(A, 'add_batch', { p_product_id: q2.id, p_batch_no: 'CT1', p_manufacture_date: daysFromNow(-20), p_expiry_date: daysFromNow(300), p_quantity_base: 100, p_purchase_cost: 20 });
  const ct = (await select(A, 'batches', [{ op: 'eq', field: 'batch_no', value: 'CT1' }]))[0];
  const cust2 = await ins('customers', { name: 'Sarah Achieng' });
  const sl = await rpc(A, 'complete_sale', { p_customer_id: cust2.id, p_lines: [{ product_id: q2.id, batch_id: ct.id, quantity_base: 20, quantity_sell: 2, unit_price: 500 }], p_payments: [{ method: 'cash', amount: 400 }] });
  ok('sale to correct later (1,000, 400 paid, 600 on credit)', sl);
  await rpc(A, 'receive_customer_payment', { p_customer_id: cust2.id, p_amount: Number((await rpc(A, 'customer_balances')).data[cust2.id]), p_method: 'cash' });
  const line2 = (qty, price = 500) => [{ product_id: q2.id, batch_id: ct.id, quantity_base: qty * 10, quantity_sell: qty, unit_price: price }];
  denied('staff cannot edit posted sales by default', await rpc(E, 'update_sale', { p_sale_id: sl.data.id, p_reason: 'test', p_lines: line2(3), p_payments: [{ method: 'cash', amount: 400 }] }), /not allowed to edit posted sales/);
  denied('staff cannot void sales by default', await rpc(E, 'void_sale', { p_sale_id: sl.data.id, p_reason: 'test' }), /not allowed to void/);
  denied('a reason is needed to change a sale', await rpc(A, 'update_sale', { p_sale_id: sl.data.id, p_lines: line2(3), p_payments: [] }), /reason/);
  denied('a sale cannot be cut below what the customer already paid', await rpc(A, 'update_sale', { p_sale_id: sl.data.id, p_reason: 'wrong qty', p_lines: line2(1), p_payments: [{ method: 'cash', amount: 400 }] }), /already paid/);
  const ed = await rpc(A, 'update_sale', { p_sale_id: sl.data.id, p_reason: 'customer took 3 strips', p_customer_id: cust2.id, p_lines: line2(3), p_payments: [{ method: 'cash', amount: 400 }] });
  ok('administrator corrects the quantity of a posted sale', ed);
  check('same receipt number, new total, the extra goes on credit', ed.data?.reference === sl.data.reference && near(ed.data.total, 1500) && near(ed.data.balance, 500) && near((await rpc(A, 'customer_balances')).data[cust2.id], 500), ed.data);
  check('stock follows the correction', Number((await select(A, 'batches', [{ op: 'eq', field: 'id', value: ct.id }]))[0].quantity_base) === 70);
  { const j = (await select(A, 'journal_entries')).filter((x) => x.source_id === sl.data.id); const n = (code) => r2t(j.filter((x) => accs.get(x.account_id) === code).reduce((t, x) => t + x.debit - x.credit, 0));
    check('sale accounts after correction: revenue 1,500, cash 400, receivable 1,100 (500 still owed + 600 paid later), cost 600', n('4000') === -1500 && n('1000') === 400 && n('1200') === 1100 && n('5000') === 600 && n('1100') === -600, { rev: n('4000'), cash: n('1000'), ar: n('1200'), cogs: n('5000') }); }
  check('the correction is in the audit trail with its reason', (await select(A, 'audit_log')).some((a) => a.entity === 'sale' && a.action === 'update' && a.details?.reason === 'customer took 3 strips'));
  ok('administrator allows a staff member to edit and void sales', await rpc(A, 'admin_update_staff', { p_user_id: eId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_edit_purchases: false, can_change_prices: true, can_edit_sales: false, can_void_sales: false } }));
  await q(A, { table: 'products', action: 'update', filters: [{ op: 'eq', field: 'id', value: q2.id }], payload: { sell_price: 600 } });
  ok('…staff may correct the quantity, keeping the original price', await rpc(E, 'update_sale', { p_sale_id: sl.data.id, p_reason: 'returned 1 strip', p_customer_id: cust2.id, p_lines: line2(2.5), p_payments: [{ method: 'cash', amount: 400 }] }));
  denied('…but cannot change the price without the price right', await rpc(E, 'update_sale', { p_sale_id: sl.data.id, p_reason: 'price', p_customer_id: cust2.id, p_lines: line2(2.5, 300), p_payments: [{ method: 'cash', amount: 400 }] }), /selling price/);
  const sl2 = await rpc(A, 'complete_sale', { p_lines: line2(1), p_payments: [{ method: 'mobile_money', amount: 500 }] });
  ok('…and may void a sale once allowed', await rpc(E, 'void_sale', { p_sale_id: sl2.data.id, p_reason: 'keyed twice' }));
  { const je4 = await select(A, 'journal_entries'); check('books balance after sale corrections', near(je4.reduce((t, e) => t + e.debit, 0), je4.reduce((t, e) => t + e.credit, 0))); }

  // Date locks: no future dates; earlier dates need the right; closed books lock everyone.
  ok('staff may record expenses (to test date locks)', await rpc(A, 'admin_update_staff', { p_user_id: eId, p_role: 'dispenser', p_active: true, p_dispenser_permissions: { can_edit_purchases: false, can_edit_sales: false, can_void_sales: false } }));
  denied('an expense cannot be dated in the future', await rpc(A, 'record_expense', { p_category: 'Rent', p_amount: 100, p_expense_date: daysFromNow(2) }), /future/);
  denied('staff cannot date an expense yesterday by default', await rpc(E, 'record_expense', { p_category: 'Rent', p_amount: 100, p_expense_date: daysFromNow(-1) }), /earlier dates/);
  const backEx = await rpc(A, 'record_expense', { p_category: 'Rent', p_amount: 100, p_expense_date: daysFromNow(-3) });
  ok('an administrator may date an expense 3 days back', backEx);
  denied('staff cannot change an expense from an earlier day', await rpc(E, 'update_expense', { p_expense_id: backEx.data.id, p_amount: 200 }), /earlier dates/);
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { allow_backdate_days: 7 } });
  ok('with 7 days allowed, staff may date an expense yesterday', await rpc(E, 'record_expense', { p_category: 'Rent', p_amount: 100, p_expense_date: daysFromNow(-1) }));
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { lock_before: daysFromNow(-2), allow_backdate_days: 0 } });
  denied('closed books: even an administrator cannot change an entry in the closed period', await rpc(A, 'void_expense', { p_expense_id: backEx.data.id, p_reason: 'test' }), /locked/);
  denied('closed books: no new entry in the closed period', await rpc(A, 'record_expense', { p_category: 'Rent', p_amount: 100, p_expense_date: daysFromNow(-5) }), /locked/);
  ok('entries after the closed period still work', await rpc(A, 'record_expense', { p_category: 'Rent', p_amount: 100 }));
  denied('staff cannot set the date locks', await q(E, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { lock_before: null } }), /administrator/);
  await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { lock_before: null } });
  denied('a manufacturing date in the future is refused', await rpc(A, 'complete_purchase', { p_supplier_id: s1.id, p_lines: [{ ...line('FUT', 1, 300), manufacture_date: daysFromNow(5) }] }), /manufacturing date cannot be in the future/);

  // Customer payments taken on a till while the main computer was off.
  const owed = Number((await rpc(A, 'customer_balances')).data?.[cust.id] || 0);
  const pay = { p_offline_id: 'offp-test-0001', p_offline_ref: 'OFFP-AB12', p_created_at: new Date(Date.now() - 1800 * 1000).toISOString(), p_customer_id: cust.id, p_amount: 400, p_method: 'mobile_money', p_reference: 'MM123' };
  const op1 = await rpc(E, 'sync_offline_customer_payment', pay);
  ok('offline customer payment is recorded', op1);
  check('…with its receipt number, and the balance goes down', op1.data?.reference === 'OFFP-AB12' && near((await rpc(A, 'customer_balances')).data?.[cust.id], owed - 400), op1.data);
  const op2 = await rpc(E, 'sync_offline_customer_payment', pay);
  check('sending the same offline payment again does not duplicate it', op2.data?.duplicate === true && (await select(A, 'customer_payments')).filter((x) => x.offline_id === 'offp-test-0001').length === 1);
  const op3 = await rpc(E, 'sync_offline_customer_payment', { ...pay, p_offline_id: 'offp-test-0002', p_offline_ref: 'OFFP-AB13', p_amount: owed });
  ok('an offline payment larger than what is now owed is still recorded', op3);
  check('…the extra is kept as a customer advance (account 2200) with a warning', (op3.data?.sync_warnings || []).some((w) => /advance/.test(w)) && near((await rpc(A, 'customer_balances')).data?.[cust.id], 0), op3.data);
  { const je3 = await select(A, 'journal_entries'); check('books balance after offline payments', near(je3.reduce((t, e) => t + e.debit, 0), je3.reduce((t, e) => t + e.credit, 0))); }
  denied('a normal payment above the balance is still refused', await rpc(A, 'receive_customer_payment', { p_customer_id: cust.id, p_amount: 5000, p_method: 'cash' }), /cannot be more/);

  // Serve configuration remains observable but cannot be changed through Pharmacy Manager.
  if (FAKE_TS) {
    const before = (await call('/api/tailscale/status', undefined, A)).body;
    check('secure address is off at first', before.secure && before.secure.active === false, before.secure);
    check('network info reflects the observed Serve state', (await call('/api/network-info')).body.secureUrl === null);
  }

  // Updates found by themselves (Downloads folder, and an online link).
  {
    const dl = path.join(DATA, 'downloads'); fs.mkdirSync(dl, { recursive: true });
    const releaseId = 80_000 + Math.floor(Math.random() * 10_000);
    const updateName = `Pharmacy_Manager_update_2099.01.01-R${releaseId}.zip`;
    const carryName = `Pharmacy_Manager_update_2099.01.01-R${releaseId + 1}.zip`;
    const onlineVersion = `2099.01.01-R${releaseId + 2}`;
    const onlineName = `Pharmacy_Manager_update_${onlineVersion}.zip`;
    const updateFixture = Buffer.from(zipSync({
      'Pharmacy manager 2026/VERSION.txt': Buffer.from('2099.01.01-R99'),
      'Pharmacy manager 2026/package.json': Buffer.from('{}'),
      'Pharmacy manager 2026/scripts/updater.mjs': Buffer.from('test'),
      'Pharmacy manager 2026/backend/central-server.mjs': Buffer.from('test'),
      'Pharmacy manager 2026/src/main.tsx': crypto.randomBytes(2048),
    }));
    const carryFixture = Buffer.from(zipSync({
      'Pharmacy manager 2026/VERSION.txt': Buffer.from('2099.01.01-R100'),
      'Pharmacy manager 2026/package.json': Buffer.from('{}'),
      'Pharmacy manager 2026/scripts/updater.mjs': Buffer.from('test'),
      'Pharmacy manager 2026/backend/central-server.mjs': Buffer.from('test'),
      'Pharmacy manager 2026/src/main.tsx': crypto.randomBytes(2048),
      'Pharmacy manager 2026/runtime/win32-x64/node.exe': Buffer.from('bundled runtime'),
      'Pharmacy manager 2026/INSTALL_PACKAGE_MANIFEST.json': Buffer.from('{}'),
      'Pharmacy manager 2026/updates/Pharmacy_Manager_update_2099.01.01-R99.zip': Buffer.from('embedded update'),
    }));
    const updateFixturePath = path.join(dl, updateName);
    const carryFixturePath = path.join(dl, carryName);
    fs.writeFileSync(updateFixturePath, updateFixture);
    fs.writeFileSync(carryFixturePath, carryFixture);
    const oldName = `Pharmacy_Manager_update_2020.01.01-R1-${releaseId}.zip`;
    fs.writeFileSync(path.join(dl, oldName), updateFixture);
    fs.writeFileSync(path.join(dl, 'holiday photos.zip'), Buffer.from('not a zip archive'));
    const updDir = path.join(ROOT, 'updates');
    const cleanup = () => { for (const f of [updateName, carryName, onlineName, 'holiday photos.zip']) fs.rmSync(path.join(updDir, f), { force: true }); };
    try {
      check('a valid update archive is recognized and a runtime/manifest carry package is rejected',
        isUpdateArchive(updateFixturePath, updateName) && isCarryArchive(carryFixturePath, 'ordinary-update-name.zip')
          && !isUpdateArchive(carryFixturePath, 'ordinary-update-name.zip'));
      fs.copyFileSync(carryFixturePath, path.join(updDir, carryName));
      const sc = (await call('/api/update/scan', {}, A)).body;
      check('a newer update in Downloads is found and copied while a misleadingly named carry installer is ignored',
        sc.found?.some((f) => f.name === updateName) && fs.existsSync(path.join(updDir, updateName))
          && !sc.found?.some((f) => f.name === carryName), sc);
      check('older updates and other zip files are ignored', !fs.existsSync(path.join(updDir, oldName)) && !fs.existsSync(path.join(updDir, 'holiday photos.zip')));
      check('the valid update is listed as newer while the adjacent carry archive is hidden',
        sc.files?.find((f) => f.name === updateName)?.newer === true && !sc.files?.some((f) => f.name === carryName), sc.files);
      const carryInspect = await call('/api/update/inspect', { name: carryName }, A);
      check('a carry installer with an update-looking name is rejected before inspection', /carry-along|not a valid/i.test(carryInspect.body.error?.message || ''));
      const uploadName = `Pharmacy_Manager_update_2099.01.01-R${releaseId + 3}.zip`;
      const carryUpload = await fetch(`${BASE}/api/update/upload?name=${encodeURIComponent(uploadName)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', ...A },
        body: carryFixture,
      });
      check('upload rejects a carry package by archive markers even when its filename looks like an update',
        carryUpload.status >= 400 || /carry-along|not a valid/i.test((await carryUpload.json().catch(() => ({}))).error || ''));
      check('staff cannot search for updates', (await call('/api/update/scan', {}, E)).status >= 400);
      // Online link: a small JSON file naming the version and the zip.
      const http = await import('node:http');
      const web = http.createServer((q, r) => { if (q.url === '/latest.json') { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ version: onlineVersion, url: '/files/u.zip', notes: 'test' })); } else if (q.url === '/files/u.zip') { r.writeHead(200); r.end(updateFixture); } else { r.writeHead(404); r.end(); } });
      await new Promise((res) => web.listen(0, '127.0.0.1', res));
      await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { update_url: `http://127.0.0.1:${web.address().port}/latest.json` } });
      const on = (await call('/api/update/scan', {}, A)).body;
      check('a valid newer version on the online link is downloaded', on.online?.downloaded === true && fs.existsSync(path.join(updDir, onlineName)), on.online);
      const on2 = (await call('/api/update/scan', {}, A)).body;
      check('it is not downloaded twice', on2.online?.already === true, on2.online);
      web.close();
      await q(A, { table: 'settings', action: 'update', filters: [{ op: 'eq', field: 'id', value: 1 }], payload: { update_url: null } });
    } finally { cleanup(); }
  }

  // Backups and network.
  const st = (await call('/api/status', undefined, A)).body;
  check('automatic backup time is 8 PM by default', st.backupTime === '20:00', st);
  const net2 = (await call('/api/network-info')).body;
  check('network info gives one main address', 'primary' in net2 && Array.isArray(net2.lan) && net2.lan.filter((l) => l.primary).length <= 1, net2);
  check('local network discovery reports the active server port and a primary address from its LAN adapters', net2.port === PORT && (!net2.primary || net2.lan.some((l) => l.address === net2.primary)), net2);
  check('network discovery warning is suppressed when a usable primary address exists', !net2.primary || !net2.networkWarning, net2);

  console.log('\nPOS proforma invoices');
  const addedProformaBatch = await rpc(A, 'add_batch', {
    p_product_id: p.id,
    p_batch_no: 'PF-SELFTEST',
    p_manufacture_date: daysFromNow(-30),
    p_expiry_date: daysFromNow(300),
    p_quantity_base: 10,
    p_purchase_cost: 100,
  });
  ok('prepare stock for the proforma conversion test', addedProformaBatch);
  const proformaBatch = addedProformaBatch.data;
  const proformaBatchBefore = Number(proformaBatch.quantity_base);
  const salesBeforeProforma = (await select(A, 'sales')).length;
  const proforma = await rpc(A, 'create_proforma', {
    p_lines: [{ product_id: p.id, batch_id: proformaBatch.id, quantity_sell: 1, quantity_base: 10, unit_price: 1000, unit: p.sell_unit }],
    p_payments: [],
  });
  ok('proforma invoice is saved without recording a sale', proforma);
  check('proforma generation leaves stock and sale count unchanged', proforma.data?.status === 'pending'
    && Number((await select(A, 'batches', [{ op: 'eq', field: 'id', value: proformaBatch.id }]))[0]?.quantity_base) === proformaBatchBefore
    && (await select(A, 'sales')).length === salesBeforeProforma);
  const editedProforma = await rpc(A, 'update_proforma', {
    p_proforma_id: proforma.data?.id,
    p_lines: [{ product_id: p.id, batch_id: proformaBatch.id, quantity_sell: 1, quantity_base: 10, unit_price: 1100, unit: p.sell_unit }],
    p_notes: 'Edited proforma test',
  });
  ok('pending proforma can be edited without changing its reference', editedProforma);
  check('editing a proforma updates its amount and notes without recording a sale or moving stock', editedProforma.data?.reference === proforma.data?.reference
    && editedProforma.data?.subtotal === 1100 && editedProforma.data?.notes === 'Edited proforma test'
    && Number((await select(A, 'batches', [{ op: 'eq', field: 'id', value: proformaBatch.id }]))[0]?.quantity_base) === proformaBatchBefore
    && (await select(A, 'sales')).length === salesBeforeProforma);
  denied('proformas cannot be changed through generic table access', await q(A, { table: 'proformas', select: '*' }), /POS proforma actions/);
  const confirmedProforma = await rpc(A, 'confirm_proforma', {
    p_proforma_id: proforma.data?.id,
    p_payments: [{ method: 'cash', amount: Number(editedProforma.data?.total) }],
    p_cash_tendered: Number(editedProforma.data?.total),
    p_change_given: 0,
  });
  ok('paid proforma converts into a confirmed sale', confirmedProforma);
  check('confirmation alone updates inventory and links the sale', confirmedProforma.data?.status === 'completed'
    && Number((await select(A, 'batches', [{ op: 'eq', field: 'id', value: proformaBatch.id }]))[0]?.quantity_base) === proformaBatchBefore - 10
    && (await rpc(A, 'list_proformas')).data?.find((item) => item.id === proforma.data?.id)?.sale_id === confirmedProforma.data?.id);
  const duplicateConfirmation = await rpc(A, 'confirm_proforma', { p_proforma_id: proforma.data?.id, p_payments: [{ method: 'cash', amount: 1000 }] });
  check('reconfirming a converted proforma does not duplicate its sale or stock movement', duplicateConfirmation.data?.duplicate === true
    && (await select(A, 'sales')).length === salesBeforeProforma + 1
    && Number((await select(A, 'batches', [{ op: 'eq', field: 'id', value: proformaBatch.id }]))[0]?.quantity_base) === proformaBatchBefore - 10);
  denied('converted proformas cannot be edited', await rpc(A, 'update_proforma', {
    p_proforma_id: proforma.data?.id,
    p_lines: [{ product_id: p.id, batch_id: proformaBatch.id, quantity_sell: 1, quantity_base: 10, unit_price: 1000, unit: p.sell_unit }],
  }), /cannot be edited/);
  const cancelBatchResult = await rpc(A, 'add_batch', {
    p_product_id: p.id,
    p_batch_no: 'PF-CANCEL-SELFTEST',
    p_manufacture_date: daysFromNow(-30),
    p_expiry_date: daysFromNow(300),
    p_quantity_base: 10,
    p_purchase_cost: 100,
  });
  ok('prepare stock for the proforma cancellation test', cancelBatchResult);
  const cancelBatch = cancelBatchResult.data;
  const cancelBatchBefore = Number(cancelBatch.quantity_base);
  const cancelCandidate = await rpc(A, 'create_proforma', {
    p_lines: [{ product_id: p.id, batch_id: cancelBatch.id, quantity_sell: 1, quantity_base: 10, unit_price: 1000, unit: p.sell_unit }],
  });
  ok('create proforma for cancellation test', cancelCandidate);
  const cancelledProforma = await rpc(A, 'cancel_proforma', { p_proforma_id: cancelCandidate.data?.id });
  ok('pending proforma invoice can be cancelled', cancelledProforma);
  check('cancelling a proforma does not change stock or create a sale', cancelledProforma.data === true
    && (await rpc(A, 'list_proformas')).data?.find((item) => item.id === cancelCandidate.data?.id)?.status === 'cancelled'
    && Number((await select(A, 'batches', [{ op: 'eq', field: 'id', value: cancelBatch.id }]))[0]?.quantity_base) === cancelBatchBefore
    && (await select(A, 'sales')).length === salesBeforeProforma + 1);
  const restrictedProductResult = await q(A, {
    table: 'products',
    action: 'insert',
    payload: {
      name: 'Restricted sale-unit test product',
      base_unit: 'tablet',
      sell_unit: 'strip',
      purchase_unit: 'box',
      sell_to_base: 10,
      purchase_to_base: 100,
      sell_price: 1000,
      pack_price: 9000,
      purchase_price: 60,
      restrict_small_unit_sales: true,
      track_expiry: false,
      status: 'active',
    },
    returning: true,
    select: '*',
    single: 'single',
  });
  ok('prepare a product restricted to larger sale units', restrictedProductResult);
  const restrictedProduct = restrictedProductResult.data;
  const restrictedCountBefore = (await rpc(A, 'list_proformas')).data?.length || 0;
  denied('proforma creation rejects a prohibited base-unit sale', await rpc(A, 'create_proforma', {
    p_lines: [{
      product_id: restrictedProduct.id,
      batch_id: 'unused-batch',
      quantity_sell: 1,
      quantity_base: 1,
      unit_price: 1000,
      unit: 'tablet',
    }],
    p_payments: [],
  }), /larger-unit sales/);
  check('rejected restricted-unit proforma is not saved', (await rpc(A, 'list_proformas')).data?.length === restrictedCountBefore);

  const closeoutLogin = (await call('/api/auth/signin', { username: 'owner', password: 'owner123' })).body;
  const closeoutSession = session(closeoutLogin);
  const secondTabId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const secondTab = session(closeoutLogin, secondTabId);
  const tabOpen = await call('/api/auth/session', undefined, secondTab);
  check('a second application tab registers under the shared authenticated session', tabOpen.status === 200 && tabOpen.body.user?.id === closeoutLogin.user?.id);
  const closedFirstTab = await call('/api/auth/tab-close', {
    token: closeoutLogin.token, userId: closeoutLogin.user.id, deviceId: TEST_DEVICE_ID, tabId: TEST_TAB_ID,
  });
  const survivingTab = await call('/api/status', undefined, secondTab);
  check('closing one tab leaves another active tab authenticated', closedFirstTab.body.ok === true && survivingTab.status === 200);
  const closedLastTab = await call('/api/auth/tab-close', {
    token: closeoutLogin.token, userId: closeoutLogin.user.id, deviceId: TEST_DEVICE_ID, tabId: secondTabId,
  });
  await new Promise((resolve) => setTimeout(resolve, 1650));
  const rejectedAfterLastClose = await call('/api/status', undefined, secondTab);
  check('server revokes the app session after its last tab closes', closedLastTab.body.ok === true && rejectedAfterLastClose.status === 401);

  const explicitLogout = await call('/api/auth/signout', {}, closeoutSession);
  const rejectedAfterLogout = await call('/api/status', undefined, closeoutSession);
  check('explicit sign-out still revokes the server session', explicitLogout.body.ok === true && rejectedAfterLogout.status === 401);

}

main().catch(async (e) => { console.error(e); await stop(); process.exitCode = 1; });
