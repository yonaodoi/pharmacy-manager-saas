import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pharmacy-import-ui-'));
const DEVICE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TAB_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let backend;
let preview;
let browser;
let backendLog = '';
let previewLog = '';

async function unusedPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not allocate a local test port.');
  const { port } = address;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitFor(url, description, child, getLog) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null) throw new Error(`${description} exited early:\n${getLog()}`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch { /* Wait for the process to finish starting. */ }
    await delay(150);
  }
  throw new Error(`${description} did not become ready:\n${getLog()}`);
}

function track(child, append) {
  child.stdout.on('data', (data) => append(data.toString()));
  child.stderr.on('data', (data) => append(data.toString()));
  child.on('error', (error) => append(`${error.stack || error}\n`));
  return child;
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await Promise.race([exited, delay(4000)]);
  if (child.exitCode === null) {
    child.kill('SIGKILL');
    await Promise.race([exited, delay(1000)]);
  }
}

async function api(base, endpoint, body, headers = {}) {
  const response = await fetch(`${base}${endpoint}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Pharmacy-Device-ID': DEVICE_ID,
      'X-Pharmacy-Tab-ID': TAB_ID,
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${endpoint} returned ${response.status}: ${JSON.stringify(result)}`);
  return result;
}

async function exerciseSection(section, testId) {
  await section.waitFor();
  const toggle = section.locator('button').first();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', `${testId} defaults open`);
  await toggle.press('Space');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false', `${testId} collapses by keyboard`);
  await toggle.press('Space');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', `${testId} can be reopened by keyboard`);
}

async function exerciseCollapsible(page, testId) {
  await exerciseSection(page.getByTestId(testId), testId);
}

async function main() {
  const apiPort = await unusedPort();
  let uiPort = await unusedPort();
  while (uiPort === apiPort) uiPort = await unusedPort();
  const apiBase = `http://127.0.0.1:${apiPort}`;
  const uiBase = `http://127.0.0.1:${uiPort}`;
  const env = {
    ...process.env,
    LOCALAPPDATA: DATA,
    PHARMACY_DATA_DIR: DATA,
    PHARMACY_PORT: String(apiPort),
    PHARMACY_HOST: '0.0.0.0',
    PHARMACY_API_TARGET: apiBase,
    PHARMACY_UPDATE_SCAN: '0',
    PHARMACY_UPDATE_SEARCH_DIRS: path.join(DATA, 'downloads'),
    PHARMACY_EFRIS_DISABLE_NETWORK: '1',
    PHARMACY_SELFTEST: '1',
  };
  backend = track(spawn(process.execPath, [path.join(ROOT, 'backend', 'central-server.mjs')], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  }), (text) => { backendLog += text; });
  await waitFor(`${apiBase}/api/health`, 'Test API', backend, () => backendLog);
  const lanAddresses = Object.values(os.networkInterfaces()).flatMap((entries) => entries || [])
    .filter((entry) => (entry.family === 'IPv4' || entry.family === 4) && !entry.internal &&
      !entry.address.startsWith('169.254.') && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address));
  let localInterfaceReady = false;
  for (const address of lanAddresses) {
    try {
      const lanHealth = await fetch(`http://${address.address}:${apiPort}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (lanHealth.status === 200 && (await lanHealth.json()).host === '0.0.0.0') {
        localInterfaceReady = true;
        break;
      }
    } catch { /* Try another local interface; virtual adapters may not route back to the host. */ }
  }
  assert.ok(localInterfaceReady, 'the production API accepts a local-interface request without internet and is bound to all interfaces');
  console.log('PASS production API: a local Wi-Fi/network interface reaches the service without internet.');

  const viteEntry = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  preview = track(spawn(process.execPath, [viteEntry, 'preview', '--host', '127.0.0.1', '--port', String(uiPort), '--strictPort'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  }), (text) => { previewLog += text; });
  await waitFor(uiBase, 'Production UI preview', preview, () => previewLog);

  const login = await api(apiBase, '/api/auth/signup', {
    email: 'ui-test-owner@example.test',
    username: 'ui-test-owner',
    password: 'ui-test-password',
    fullName: 'UI Test Owner',
  });
  const pharmacyId = (await api(apiBase, '/api/auth/status')).pharmacyId;
  assert.ok(login.token && login.user?.id, 'temporary UI test owner was created');
  const authHeaders = {
    'X-Pharmacy-User-ID': login.user.id,
    'X-Pharmacy-Session': login.token,
    'X-Pharmacy-Tab-ID': TAB_ID,
  };
  const insert = async (table, payload) => (await api(apiBase, '/api/query', {
    table,
    action: 'insert',
    payload,
    returning: true,
    select: '*',
    single: 'single',
  }, authHeaders)).data;
  const query = async (table, select = '*', filters = []) => (await api(apiBase, '/api/query', {
    table,
    select,
    filters,
  }, authHeaders)).data || [];

  const supplier = await insert('suppliers', { name: 'UI Import Supplier', credit_days: 30 });
  const product = await insert('products', {
    name: 'UI Bulk Import Test Tablet',
    product_code: 'UI-BULK-001',
    status: 'active',
    base_unit: 'tablet',
    sell_unit: 'tablet',
    purchase_unit: 'box',
    sell_to_base: 1,
    purchase_to_base: 10,
    sell_price: 100,
    purchase_price: 25,
    track_batch: false,
    track_expiry: false,
    track_manufacture_date: false,
  });
  assert.ok(supplier?.id && product?.id, 'temporary supplier and product were seeded');
  await insert('stocktakes', { reference: 'UI-COLLAPSE-STOCKTAKE', status: 'in_progress' });

  browser = await chromium.launch({ headless: true });
  const authContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await authContext.newPage();
  page.on('pageerror', (error) => console.error(`[page error] ${error.stack || error}`));
  page.on('console', (message) => { if (message.type() === 'error') console.error(`[page console] ${message.text()}`); });
  await page.addInitScript(() => {
    window.__pmToneFrequencies = [];
    window.__pmAudioBlocked = false;
    window.localStorage.setItem('pm-alert-sounds', 'on');
    class TestAudioContext {
      currentTime = 1;
      destination = {};
      get state() { return window.__pmAudioBlocked ? 'suspended' : 'running'; }
      resume() { return window.__pmAudioBlocked ? Promise.reject(new Error('Audio is blocked')) : Promise.resolve(); }
      createGain() {
        const node = { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return node; } };
        return node;
      }
      createOscillator() {
        const oscillator = {
          frequency: { value: 0 },
          type: 'sine',
          connect(target) { return target; },
          start() { window.__pmToneFrequencies.push(this.frequency.value); },
          stop() {},
        };
        return oscillator;
      }
    }
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: TestAudioContext });
  });
  const toneFrequencies = () => page.evaluate(() => window.__pmToneFrequencies);
  await page.goto(uiBase);
  await page.getByPlaceholder('PH-XXXXXXXXXXXXXXXX').fill(pharmacyId);
  await page.getByPlaceholder('3-30 letters, numbers, . _ -').fill('ui-test-owner');
  await page.getByPlaceholder('Enter your account password').fill('ui-test-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const purchasesNavigation = page.getByRole('button', { name: 'Purchases', exact: true });
  await purchasesNavigation.waitFor();
  await page.waitForTimeout(1000);
  const updatePrompt = page.getByRole('dialog', { name: 'New version ready' });
  if (await updatePrompt.isVisible()) {
    await updatePrompt.getByRole('button', { name: 'Later', exact: true }).click();
    await updatePrompt.waitFor({ state: 'detached' });
  }
  await page.getByRole('button', { name: 'Products & Stock', exact: true }).click();
  const productRow = page.getByRole('row').filter({ hasText: 'UI Bulk Import Test Tablet' });
  await productRow.waitFor();
  await productRow.getByRole('button', { name: 'Archive UI Bulk Import Test Tablet', exact: true }).click();
  const archiveConfirmation = page.getByRole('dialog', { name: 'Archive UI Bulk Import Test Tablet?' });
  await archiveConfirmation.waitFor();
  await archiveConfirmation.getByRole('button', { name: 'Archive record', exact: true }).click();
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'UI Bulk Import Test Tablet archived.' }).waitFor();
  await archiveConfirmation.waitFor({ state: 'detached' });
  await productRow.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Archived records', exact: true }).click();
  const archivedProductRow = page.getByRole('row').filter({ hasText: 'UI Bulk Import Test Tablet' });
  await archivedProductRow.waitFor();
  await exerciseCollapsible(page, 'collapsible-archive-record-list');
  await archivedProductRow.getByRole('button', { name: 'Restore UI Bulk Import Test Tablet', exact: true }).click();
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'UI Bulk Import Test Tablet restored.' }).waitFor();
  await archivedProductRow.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Products & Stock', exact: true }).click();
  await page.getByRole('row').filter({ hasText: 'UI Bulk Import Test Tablet' }).waitFor();

  await page.getByRole('button', { name: 'Customers', exact: true }).click();
  await page.getByRole('button', { name: 'Add customer', exact: true }).click();
  const customerDialog = page.getByRole('dialog', { name: 'Add customer' });
  await customerDialog.getByLabel('Name').fill('UI Feedback Customer');
  await customerDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'Customer saved.' }).waitFor();
  assert.equal((await query('customers', '*', [{ op: 'eq', field: 'name', value: 'UI Feedback Customer' }])).length, 1, 'customer save persists after feedback');

  await page.getByRole('button', { name: 'Suppliers', exact: true }).click();
  await page.getByRole('button', { name: 'Add supplier', exact: true }).click();
  const supplierDialog = page.getByRole('dialog', { name: 'Add supplier' });
  await supplierDialog.getByLabel('Name').fill('UI Feedback Supplier');
  await supplierDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'Supplier saved.' }).waitFor();
  assert.equal((await query('suppliers', '*', [{ op: 'eq', field: 'name', value: 'UI Feedback Supplier' }])).length, 1, 'supplier save persists after feedback');

  await page.getByRole('button', { name: 'Expenses', exact: true }).click();
  await page.getByRole('button', { name: 'Record expense', exact: true }).click();
  const expenseDialog = page.getByRole('dialog', { name: 'Record expense' });
  await expenseDialog.getByLabel('Amount (UGX)').fill('12500');
  await expenseDialog.getByLabel('Description').fill('UI feedback expense');
  await expenseDialog.getByRole('button', { name: 'Save expense', exact: true }).click();
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'Expense recorded.' }).waitFor();
  assert.equal((await query('expenses', '*', [{ op: 'eq', field: 'description', value: 'UI feedback expense' }])).length, 1, 'expense save persists after feedback');
  console.log('PASS production UI: product archive/restore, customer create, supplier create, and expense record each show visible success feedback.');

  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  const dashboardActivity = page.getByTestId('collapsible-dashboard-sales-activity');
  await dashboardActivity.waitFor();
  const dashboardToggle = dashboardActivity.locator('button').first();
  assert.equal(await dashboardToggle.getAttribute('aria-label'), 'Collapse Sales activity');
  await dashboardToggle.focus();
  await page.keyboard.press('Enter');
  assert.equal(await dashboardToggle.getAttribute('aria-expanded'), 'false', 'dashboard chart group collapses by keyboard');
  await page.getByRole('button', { name: 'New sale', exact: true }).waitFor();
  const dashboardActivityBody = dashboardActivity.locator('[id]').last();
  assert.equal(await dashboardActivityBody.isVisible(), false, 'collapsed chart content is hidden');
  await dashboardToggle.press('Enter');
  assert.equal(await dashboardToggle.getAttribute('aria-expanded'), 'true', 'dashboard chart group can be reopened by keyboard');
  await page.getByRole('button', { name: 'Purchases', exact: true }).click();
  const purchaseFilters = page.getByTestId('collapsible-purchases-filters');
  const collapsePurchaseFilters = purchaseFilters.locator('button').first();
  assert.equal(await collapsePurchaseFilters.getAttribute('aria-label'), 'Collapse Date & supplier filters');
  await collapsePurchaseFilters.focus();
  await page.keyboard.press('Enter');
  assert.equal(await collapsePurchaseFilters.getAttribute('aria-expanded'), 'false', 'purchase filters collapse by keyboard');
  assert.equal(await page.evaluate(() => localStorage.getItem('pharmacy-section:purchases-filters')), 'false', 'collapsed section state persists locally');
  await page.reload();
  await page.getByRole('button', { name: 'Purchases', exact: true }).click();
  const persistedPurchaseToggle = page.getByTestId('collapsible-purchases-filters').locator('button').first();
  await persistedPurchaseToggle.waitFor();
  assert.equal(await persistedPurchaseToggle.getAttribute('aria-expanded'), 'false', 'purchase filter remains collapsed after reloading');
  assert.equal(await persistedPurchaseToggle.getAttribute('aria-label'), 'Expand Date & supplier filters');
  await persistedPurchaseToggle.press('Enter');
  assert.equal(await persistedPurchaseToggle.getAttribute('aria-expanded'), 'true', 'purchase filter remains reopenable after reload');
  await purchasesNavigation.click();
  for (const [navigation, testId] of [
    ['Products & Stock', 'collapsible-products-filters'],
    ['Stocktake', 'collapsible-stocktake-list-filters'],
    ['Customers', 'collapsible-customers-filters'],
    ['Suppliers', 'collapsible-suppliers-filters'],
    ['Expenses', 'collapsible-expenses-filters'],
    ['Accounting', 'collapsible-accounting-period-filters'],
    ['Audit Trail', 'collapsible-audit-filters'],
  ]) {
    await page.getByRole('button', { name: navigation, exact: true }).click();
    await exerciseCollapsible(page, testId);
  }
  await page.getByRole('button', { name: 'Accounting', exact: true }).click();
  await page.getByLabel('Other accounting records').selectOption('manual');
  const journalAccounts = await query('accounts');
  assert.ok(journalAccounts.length >= 2, 'accounting UI test has accounts for a balanced journal');
  const journalDebitAccount = journalAccounts.find((account) => account.type === 'expense') || journalAccounts[0];
  const journalCreditAccount = journalAccounts.find((account) => account.type === 'asset' && account.id !== journalDebitAccount.id) || journalAccounts.find((account) => account.id !== journalDebitAccount.id);
  assert.ok(journalCreditAccount, 'accounting UI test selects distinct debit and credit accounts');
  await page.getByLabel('Account · line 1').selectOption(String(journalDebitAccount.id));
  await page.getByLabel('Account · line 2').selectOption(String(journalCreditAccount.id));
  await page.getByLabel('Debit (UGX)').nth(0).fill('1');
  await page.getByLabel('Credit (UGX)').nth(1).fill('1');
  await page.getByLabel('Description').first().fill('UI feedback journal');
  await page.getByRole('button', { name: 'Post journal entry', exact: true }).click();
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'Journal entry' }).waitFor();
  console.log('PASS production UI: manual journal posting shows visible success feedback.');
  await page.getByRole('button', { name: 'Stocktake', exact: true }).click();
  const stocktakeRow = page.getByRole('row').filter({ hasText: 'UI-COLLAPSE-STOCKTAKE' });
  await stocktakeRow.click();
  await exerciseCollapsible(page, 'collapsible-stocktake-product-filters');
  await page.getByLabel('Stocktake notes').fill('UI feedback notes');
  await page.getByRole('button', { name: 'Save Notes', exact: true }).click();
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'Stocktake notes saved.' }).waitFor();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Expenses', exact: true }).click();
  await exerciseCollapsible(page, 'collapsible-expenses-category-summary');
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await exerciseSection(page.locator('[data-testid^="collapsible-report-filters-"]').first(), 'report filters');
  await page.getByRole('button', { name: 'Point of Sale', exact: true }).click();
  await page.getByRole('tab', { name: 'Stock & prices', exact: true }).click();
  await exerciseCollapsible(page, 'collapsible-pos-stock-filters');
  await page.getByRole('tab', { name: 'Sales history', exact: true }).click();
  await exerciseCollapsible(page, 'collapsible-sales-history-filters');
  await page.getByRole('tab', { name: 'Proforma invoices', exact: true }).click();
  await exerciseCollapsible(page, 'collapsible-pos-proforma-register');
  await page.getByRole('button', { name: 'Admin Controls', exact: true }).click();
  await page.getByRole('tab', { name: 'Business', exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  const soundCard = page.getByTestId('global-feedback-sounds');
  const soundToggle = soundCard.getByRole('checkbox', { name: 'Play notification sounds' });
  const toneCount = async () => (await toneFrequencies()).length;
  const waitForSoundState = async (enabled) => page.waitForFunction((expected) => {
    const input = document.querySelector('[data-testid="global-feedback-sounds"] input[type="checkbox"]');
    return input instanceof HTMLInputElement && input.checked === expected;
  }, enabled);
  const initialToneCount = await toneCount();
  assert.equal(await soundToggle.isChecked(), false, 'global sounds default off even when the legacy device preference is on');
  assert.equal(initialToneCount, 0, 'legacy device preference cannot play global feedback tones');
  await soundToggle.click();
  await page.locator('.pm-toast').filter({ hasText: 'System-wide notification sounds enabled.' }).last().waitFor();
  await waitForSoundState(true);
  assert.equal(await soundToggle.isChecked(), true, 'authorized administrator enables the persisted global setting');
  assert.ok(await toneCount() >= initialToneCount + 2, 'enabling global feedback sounds plays the brief success tone');
  await soundToggle.click();
  await page.locator('.pm-toast').filter({ hasText: 'System-wide notification sounds disabled.' }).last().waitFor();
  await waitForSoundState(false);
  assert.equal(await soundToggle.isChecked(), false, 'global mute updates the persisted setting');
  const mutedToneCount = await toneCount();
  const lowStockToggle = page.getByRole('checkbox', { name: 'Low-stock alerts' });
  const lowStockWasEnabled = await lowStockToggle.isChecked();
  if (lowStockWasEnabled) await lowStockToggle.uncheck();
  else await lowStockToggle.check();
  await page.locator('.pm-toast').filter({ hasText: 'Alert preferences saved on this device.' }).first().waitFor();
  assert.equal(await toneCount(), mutedToneCount, 'global mute suppresses success sounds while local alert preferences still save');
  if (lowStockWasEnabled) await lowStockToggle.check();
  else await lowStockToggle.uncheck();
  await page.locator('.pm-toast').filter({ hasText: 'Alert preferences saved on this device.' }).first().waitFor();
  await soundToggle.click();
  await page.locator('.pm-toast').filter({ hasText: 'System-wide notification sounds enabled.' }).last().waitFor();
  await waitForSoundState(true);
  assert.equal(await soundToggle.isChecked(), true, 'global enable updates the persisted setting');
  const lowStockToggleForBlockedAudio = page.getByRole('checkbox', { name: 'Low-stock alerts' });
  const lowStockBeforeBlockedAudio = await lowStockToggleForBlockedAudio.isChecked();
  await page.waitForTimeout(250);
  const tonesBeforeBlockedAudio = await toneCount();
  await page.evaluate(() => { window.__pmAudioBlocked = true; });
  if (lowStockBeforeBlockedAudio) await lowStockToggleForBlockedAudio.uncheck();
  else await lowStockToggleForBlockedAudio.check();
  await page.locator('.pm-toast').filter({ hasText: 'Alert preferences saved on this device.' }).last().waitFor();
  assert.equal(await toneCount(), tonesBeforeBlockedAudio, 'blocked browser audio does not play a tone');
  await page.evaluate(() => { window.__pmAudioBlocked = false; });
  if (lowStockBeforeBlockedAudio) await lowStockToggleForBlockedAudio.check();
  else await lowStockToggleForBlockedAudio.uncheck();
  await page.locator('.pm-toast').filter({ hasText: 'Alert preferences saved on this device.' }).last().waitFor();
  assert.equal(await lowStockToggleForBlockedAudio.isChecked(), lowStockBeforeBlockedAudio, 'stock alert preference is restored after audio fallback check');
  await page.reload();
  await page.getByRole('tab', { name: 'Appearance', exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  assert.equal(await page.getByTestId('global-feedback-sounds').getByRole('checkbox', { name: 'Play notification sounds' }).isChecked(), true, 'global sound setting persists after reload');
  const beforeNavigationTones = await toneCount();
  await page.getByRole('tab', { name: 'Business', exact: true }).click();
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  assert.equal(await toneCount(), beforeNavigationTones, 'settings navigation does not dispatch feedback sounds');
  await page.getByRole('tab', { name: 'Business', exact: true }).click();
  for (const testId of [
    'collapsible-settings-business-pharmacy-details',
    'collapsible-settings-business-rules',
    'collapsible-settings-business-thermal-receipts',
    'collapsible-settings-business-a4-receipt',
    'collapsible-settings-business-date-locks',
  ]) await exerciseCollapsible(page, testId);
  await page.getByRole('tab', { name: 'Product tracking', exact: true }).click();
  await exerciseCollapsible(page, 'collapsible-settings-product-tracking');
  await page.getByRole('tab', { name: 'Business', exact: true }).click();
  await page.getByRole('tab', { name: 'Reports & letterhead', exact: true }).click();
  await exerciseCollapsible(page, 'collapsible-settings-report-design');
  await page.getByRole('tab', { name: 'Staff & access', exact: true }).click();
  await exerciseCollapsible(page, 'collapsible-settings-staff-access');
  await page.getByLabel('Full name', { exact: true }).fill('UI Archive Staff');
  await page.getByLabel('Username (used to sign in)', { exact: true }).fill('ui-archive-staff');
  await page.getByLabel('Email (for account creation)', { exact: true }).fill('ui-archive-staff@example.test');
  await page.getByLabel('Starting password', { exact: true }).fill('ui-archive-password');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  const archivePermissionStaffRow = page.getByRole('row').filter({ hasText: 'UI Archive Staff' });
  await archivePermissionStaffRow.waitFor();
  await archivePermissionStaffRow.getByRole('button', { name: 'Manage archive permissions for UI Archive Staff', exact: true }).click();
  const archivePermissionDialog = page.getByRole('dialog', { name: 'Archive permissions for UI Archive Staff' });
  await archivePermissionDialog.waitFor();
  assert.equal(await archivePermissionDialog.getByRole('checkbox').count(), 9, 'the UI exposes per-module controls for all supported archive modules');
  for (const moduleName of ['Products & stock', 'Purchases', 'Point of Sale', 'Customers', 'Suppliers', 'Expenses', 'Stocktake', 'Capital & loans', 'Glovo orders']) {
    assert.equal(await archivePermissionDialog.getByRole('checkbox', { name: moduleName, exact: true }).isChecked(), false, `${moduleName} archive permission defaults off`);
  }
  await archivePermissionDialog.getByRole('checkbox', { name: 'Customers', exact: true }).check();
  await archivePermissionDialog.getByRole('checkbox', { name: 'Glovo orders', exact: true }).check();
  await archivePermissionDialog.getByRole('button', { name: 'Save permissions', exact: true }).click();
  await archivePermissionDialog.waitFor({ state: 'detached' });
  const archivePermissionProfile = (await query('profiles')).find((candidate) => candidate.username === 'ui-archive-staff');
  assert.ok(archivePermissionProfile?.archive_permissions?.customers === true && archivePermissionProfile?.archive_permissions?.glovo === true, 'module permissions persist independently for the selected staff account');
  await page.getByRole('tab', { name: 'Main Administrator Only', exact: true }).click();
  const mainAdminAccountSection = page.locator('details').filter({ hasText: 'Main administrator account' });
  await mainAdminAccountSection.waitFor();
  const mainAdminAccountSummary = mainAdminAccountSection.locator('summary');
  assert.equal(await mainAdminAccountSection.getAttribute('open'), null, 'main administrator account details start collapsed');
  await mainAdminAccountSummary.focus();
  await page.keyboard.press('Enter');
  assert.notEqual(await mainAdminAccountSection.getAttribute('open'), null, 'native Main admin details can be expanded by keyboard');
  await page.keyboard.press('Enter');
  assert.equal(await mainAdminAccountSection.getAttribute('open'), null, 'native Main admin details can be collapsed by keyboard');
  await page.getByRole('button', { name: 'Purchases', exact: true }).click();
  console.log('PASS production UI: keyboard collapse/reopen smoke checks cover Dashboard, Products, Purchases/import setup, Stocktake register/detail, Customers, Suppliers, Expenses/summary, Accounting, Audit Trail, POS stock/history/proformas, Admin Controls panels, Archives, and owner-only controls.');
  await page.getByRole('button', { name: 'Receive stock', exact: true }).click();
  let receiveDialog = page.getByRole('dialog', { name: 'Receive stock' });
  await receiveDialog.waitFor();
  await receiveDialog.getByRole('button', { name: 'Import items', exact: true }).click();
  let importDialog = page.getByRole('dialog', { name: 'Import purchase items' });
  await importDialog.waitFor();
  assert.equal(await page.getByRole('dialog', { name: 'Receive stock' }).count(), 0, 'Import items replaces the Receive stock dialog');
  assert.equal(await page.getByRole('dialog').count(), 1, 'only the import dialog is open after switching');
  await importDialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('dialog').count(), 0, 'closing import does not reopen Receive stock');
  console.log('PASS production UI: Import items switches from Receive stock to import only; closing import leaves both closed.');

  await page.getByRole('button', { name: 'Import items', exact: true }).click();
  importDialog = page.getByRole('dialog', { name: 'Import purchase items' });
  await importDialog.waitFor();
  assert.equal(await page.getByRole('dialog', { name: 'Receive stock' }).count(), 0, 'toolbar Import items never opens the empty Receive stock form');
  const importSetup = importDialog.locator('section[aria-label="Import setup"]');
  const importSetupToggle = importSetup.locator('button[aria-controls="purchase-import-setup"]');
  assert.equal(await importSetupToggle.getAttribute('aria-expanded'), 'true', 'purchase import setup starts expanded');
  await importSetupToggle.press('Space');
  await page.waitForFunction(() => document.querySelector('section[aria-label="Import setup"] button[aria-controls="purchase-import-setup"]')?.getAttribute('aria-expanded') === 'false');
  assert.equal(await importSetupToggle.getAttribute('aria-expanded'), 'false', 'purchase import setup collapses by keyboard');
  assert.equal(await importDialog.locator('#purchase-import-setup').isVisible(), false, 'collapsed import setup hides its upload controls');
  await importSetupToggle.press('Space');
  await page.waitForFunction(() => document.querySelector('section[aria-label="Import setup"] button[aria-controls="purchase-import-setup"]')?.getAttribute('aria-expanded') === 'true');
  assert.equal(await importSetupToggle.getAttribute('aria-expanded'), 'true', 'purchase import setup can be reopened by keyboard');
  await importDialog.getByLabel('Supplier').selectOption({ label: 'UI Import Supplier' });
  const cancelRows = Array.from({ length: 10000 }, (_, index) => `Cancel row ${index + 1},1,1`);
  await importDialog.getByLabel('Choose purchase items file').setInputFiles({
    name: 'cancel-import-ui-test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['Product name,Quantity,Cost per unit', ...cancelRows].join('\n')),
  });
  await importDialog.getByTestId('purchase-import-progress').filter({ hasText: 'Parsing rows' }).waitFor();
  await importDialog.getByRole('button', { name: 'Cancel import', exact: true }).click();
  await importDialog.getByRole('alert').filter({ hasText: 'Import cancelled.' }).waitFor();
  await delay(100);
  assert.equal(await importDialog.getByTestId('import-receive-whole-delivery').count(), 0, 'canceling asynchronous parsing cannot open or post a receipt');
  assert.equal(await page.getByRole('dialog', { name: 'Receive stock' }).count(), 0, 'canceling import parsing never reopens Receive stock');
  console.log('PASS production UI: canceling a delayed import parser discards its late result and leaves receiving closed.');
  const csv = [
    'Product code (optional),Product name,Batch / lot no.,Manufactured (YYYY-MM-DD),Expiry date,Received in,Quantity,Cost per unit,Selling price,Minimum stock',
    'UI-BULK-001,UI Bulk Import Test Tablet,BATCH-UNPAID,2026-01-01,2031-12-31,box,2,50,100,0',
    'UI-BULK-001,UI Bulk Import Test Tablet,BATCH-PARTIAL,2026-01-01,2031-12-31,box,1,50,100,0',
    'UI-BULK-001,UI Bulk Import Test Tablet,BATCH-ALL-A,2026-01-01,2031-12-31,box,1,25,100,0',
    'UI-BULK-001,UI Bulk Import Test Tablet,BATCH-ALL-B,2026-01-01,2031-12-31,box,2,15,100,0',
  ].join('\n');
  await importDialog.getByLabel('Choose purchase items file').setInputFiles({
    name: 'bulk-receipt-ui-test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await importDialog.getByTestId('import-receive-whole-delivery').waitFor();
  const matchedTab = importDialog.getByRole('tab', { name: /Items already in the system/ });
  const rowSearch = importDialog.getByLabel("Search this tab's rows");
  const matchedCountBeforeFilter = await matchedTab.textContent();
  assert.match(matchedCountBeforeFilter, /4/, 'matched tab count reflects every underlying import row');
  await rowSearch.fill('BATCH-PARTIAL');
  assert.equal(await importDialog.getByRole('tabpanel', { name: 'Items already in the system' }).locator('tbody tr').count(), 1, 'matched-tab search finds a batch identifier');
  assert.match(await importDialog.getByTestId('import-row-filter-summary').textContent(), /Showing 1 of 4 rows/, 'matched filter summary leaves the underlying tab count unchanged');
  await importDialog.getByRole('tab', { name: /Items not in the system/ }).click();
  await importDialog.getByText(/No rows in this tab match/).waitFor();
  assert.match(await importDialog.getByTestId('import-row-filter-summary').textContent(), /Showing 0 of 0 rows/, 'search applies only to the active tab');
  await matchedTab.click();
  assert.equal(await importDialog.getByRole('tabpanel', { name: 'Items already in the system' }).locator('tbody tr').count(), 1, 'switching back restores the matched-tab search result');
  await rowSearch.fill('not-a-product-or-batch');
  await importDialog.getByText(/No rows in this tab match/).waitFor();
  assert.equal(await importDialog.getByTestId('import-receive-whole-delivery').count(), 1, 'filtering matched rows does not alter the whole-delivery receipt action');
  assert.equal(await matchedTab.textContent(), matchedCountBeforeFilter, 'no-results filter leaves matched tab totals unchanged');
  await importDialog.getByRole('button', { name: 'Clear import row filter', exact: true }).click();
  assert.equal(await importDialog.getByRole('tabpanel', { name: 'Items already in the system' }).locator('tbody tr').count(), 4, 'clearing matched search restores every matched row');
  await rowSearch.fill('BATCH-UNPAID');
  assert.equal(await importDialog.getByRole('tabpanel', { name: 'Items already in the system' }).locator('tbody tr').count(), 1, 'matched search can isolate a single row before receipt');
  await importDialog.getByTestId('import-receive-whole-delivery').click();
  let filteredReceiptDialog = page.getByRole('dialog', { name: 'Receive imported delivery?' });
  await filteredReceiptDialog.waitFor();
  assert.match(await filteredReceiptDialog.getByTestId('import-receipt-total').textContent(), /205/, 'receipt total includes the complete batch, not the filtered row');
  await filteredReceiptDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await importDialog.waitFor();
  assert.equal(await rowSearch.inputValue(), 'BATCH-UNPAID', 'opening and canceling receipt preserves the view filter only');
  assert.equal((await query('purchases')).length, 0, 'filtered view and canceled receipt have not posted a purchase');
  await importDialog.getByRole('button', { name: 'Clear import row filter', exact: true }).click();
  assert.equal(await importDialog.getByRole('tabpanel', { name: 'Items already in the system' }).locator('tbody tr').count(), 4, 'all source rows remain available after canceling filtered receipt');
  assert.equal(await importDialog.locator('[data-testid^="import-receive-row-"]').count(), 0, 'imported rows have no individual stock-post actions');
  assert.equal(await importDialog.getByRole('button', { name: 'Receive item', exact: true }).count(), 0, 'all rows must be received as one delivery');
  assert.equal(await importDialog.getByRole('button', { name: 'Edit details', exact: true }).count(), 4, 'each import line remains individually correctable without posting stock');

  await importDialog.getByTestId('import-receive-whole-delivery').click();
  let receiptDialog = page.getByRole('dialog', { name: 'Receive imported delivery?' });
  await receiptDialog.waitFor();
  assert.match(await receiptDialog.getByTestId('import-receipt-total').textContent(), /205/);
  assert.equal(await receiptDialog.getByTestId('import-receipt-payment-mode').inputValue(), 'unpaid', 'delivery receipt defaults to unpaid');
  assert.equal(await receiptDialog.getByLabel('Paid by', { exact: true }).count(), 0, 'unpaid delivery does not ask for a payment method');
  await receiptDialog.getByLabel('Payment state', { exact: true }).selectOption('partial');
  await receiptDialog.getByLabel('Partial amount paid (UGX)').fill('40');
  await receiptDialog.getByLabel('Paid by', { exact: true }).selectOption('bank');
  await receiptDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('dialog', { name: 'Import purchase items' }).waitFor();
  assert.equal((await query('purchases')).length, 0, 'canceling a payment choice posts no purchase');
  assert.equal((await query('supplier_payments')).length, 0, 'canceling a payment choice posts no supplier payment');
  console.log('PASS production UI: one whole-delivery payment dialog exposes unpaid/partial/method choices; cancel posts nothing.');

  importDialog = page.getByRole('dialog', { name: 'Import purchase items' });
  await importDialog.getByTestId('import-receive-whole-delivery').click();
  receiptDialog = page.getByRole('dialog', { name: 'Receive imported delivery?' });
  await receiptDialog.waitFor();
  assert.match(await receiptDialog.getByTestId('import-receipt-total').textContent(), /205/);
  await receiptDialog.getByLabel('Payment state', { exact: true }).selectOption('partial');
  await receiptDialog.getByLabel('Partial amount paid (UGX)').fill('20');
  await receiptDialog.getByLabel('Paid by', { exact: true }).selectOption('bank');
  assert.match(await receiptDialog.getByTestId('import-receipt-paid').textContent(), /20/);
  await receiptDialog.getByRole('button', { name: 'Receive delivery', exact: true }).click();
  await receiptDialog.waitFor({ state: 'detached' });
  await page.getByRole('dialog', { name: 'Import purchase items' }).waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('dialog', { name: 'Receive stock' }).count(), 0, 'successful bulk receipt returns to Purchases without opening another receive form');

  const purchases = await query('purchases');
  const purchaseItems = await query('purchase_items');
  const payments = await query('supplier_payments');
  const journalEntries = await query('journal_entries');
  const batches = await query('batches', '*', [{ op: 'eq', field: 'product_id', value: product.id }]);
  const paymentFor = async (purchase) => (await query('supplier_payments')).find((payment) => payment.allocations?.some((allocation) => allocation.purchase_id === purchase?.id));
  assert.equal(purchases.length, 1, 'one bulk import creates exactly one purchase/delivery row');
  const delivery = purchases[0];
  const deliveryItems = purchaseItems.filter((row) => row.purchase_id === delivery.id);
  assert.equal(deliveryItems.length, 4, 'the single delivery contains every imported line');
  assert.ok(deliveryItems.every((item) => item.purchase_id === delivery.id), 'all imported lines point to the same delivery');
  assert.ok(Number(delivery.total) === 205 && Number(delivery.paid) === 20 && Number(delivery.balance) === 185 && delivery.payment_status === 'partial', 'delivery total, paid amount, balance and status reconcile');
  assert.equal((await paymentFor(delivery))?.amount, 20);
  assert.equal((await paymentFor(delivery))?.method, 'bank');
  assert.equal(payments.filter((payment) => payment.allocations?.some((allocation) => allocation.purchase_id === delivery.id)).length, 1, 'one delivery receipt creates one payment transaction');
  assert.ok(journalEntries.filter((entry) => entry.source_id === delivery.id).length >= 2, 'the aggregate receipt posts its purchase accounting');
  assert.ok(['BATCH-UNPAID', 'BATCH-PARTIAL', 'BATCH-ALL-A', 'BATCH-ALL-B'].every((batchNo) => batches.some((batch) => batch.batch_no === batchNo)), 'all four imported batches post to stock');
  console.log('PASS production UI and API: one receipt creates one delivery with all four lines, one supplier payment, and reconciled stock/accounting.');

  await page.setViewportSize({ width: 1800, height: 1000 });
  await page.getByRole('button', { name: 'View', exact: true }).click();
  let viewDialog = page.getByRole('dialog', { name: `Purchase ${delivery.reference}` });
  await viewDialog.waitFor();
  await viewDialog.getByText('BATCH-UNPAID', { exact: true }).waitFor();
  const exportButton = viewDialog.getByRole('button', { name: 'Download / print', exact: true });
  const exportPopover = viewDialog.getByTestId('export-menu-popover');
  await exportButton.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="export-menu-popover"]')?.getAttribute('data-placement') === 'side-right');
  const widePanelBounds = await viewDialog.locator('.pm-modal-panel').boundingBox();
  const wideMenuBounds = await exportPopover.boundingBox();
  assert.ok(widePanelBounds && wideMenuBounds && wideMenuBounds.x >= widePanelBounds.x + widePanelBounds.width, 'wide-screen export popover opens beside, not over, the purchase detail dialog');
  for (const option of ['PDF report (print-ready)', 'Print on headed paper', 'Excel workbook (.xlsx)', 'Word document (.doc)', 'CSV (plain data)']) {
    assert.equal(await exportPopover.getByRole('menuitem', { name: option, exact: true }).count(), 1, `${option} remains available in the side menu`);
  }
  await exportButton.click();
  await exportPopover.waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 900, height: 700 });
  await exportButton.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="export-menu-popover"]')?.getAttribute('data-placement') === 'anchored');
  const narrowMenuBounds = await exportPopover.boundingBox();
  const narrowFooterBounds = await viewDialog.getByRole('button', { name: 'Close', exact: true }).last().boundingBox();
  assert.ok(narrowMenuBounds && narrowMenuBounds.x >= 8 && narrowMenuBounds.x + narrowMenuBounds.width <= 892 && narrowMenuBounds.y >= 8, 'narrow-screen fallback stays inside the viewport');
  assert.ok(narrowMenuBounds && narrowFooterBounds && narrowMenuBounds.y + narrowMenuBounds.height < narrowFooterBounds.y, 'narrow-screen export menu does not cover the dialog footer controls');
  await exportButton.click();
  await exportPopover.waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  console.log('PASS production UI: purchase download menu opens beside the detail dialog on wide screens and stays anchored/within viewport on narrow screens.');
  for (const batchNo of ['BATCH-UNPAID', 'BATCH-PARTIAL', 'BATCH-ALL-A', 'BATCH-ALL-B']) {
    assert.equal(await viewDialog.getByText(batchNo, { exact: true }).count(), 1, `delivery detail shows ${batchNo}`);
  }
  await viewDialog.getByRole('button', { name: 'Manage payment & edit lines', exact: true }).click();
  let editDialog = page.getByRole('dialog', { name: `Edit purchase ${delivery.reference}` });
  await editDialog.waitFor();
  await editDialog.getByLabel('Payment state').selectOption('partial');
  await editDialog.getByLabel('Partial amount paid (UGX)').fill('40');
  await editDialog.getByLabel('Paid by').selectOption('bank');
  assert.match(await editDialog.getByTestId('purchase-payment-summary').textContent(), /Paid UGX 40/);
  await editDialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  let saveConfirmation = page.getByRole('dialog', { name: `Save changes to ${delivery.reference}?` });
  await saveConfirmation.waitFor();
  await saveConfirmation.getByRole('button', { name: 'Save changes', exact: true }).click();
  await saveConfirmation.waitFor({ state: 'detached' });
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  const partialDelivery = (await query('purchases'))[0];
  assert.ok(Number(partialDelivery.paid) === 40 && Number(partialDelivery.balance) === 165 && partialDelivery.payment_status === 'partial', 'delivery payment can be changed to partial from its detail view');

  await page.getByRole('button', { name: 'View', exact: true }).click();
  viewDialog = page.getByRole('dialog', { name: `Purchase ${delivery.reference}` });
  await viewDialog.waitFor();
  await viewDialog.getByRole('button', { name: 'Manage payment & edit lines', exact: true }).click();
  editDialog = page.getByRole('dialog', { name: `Edit purchase ${delivery.reference}` });
  await editDialog.waitFor();
  await editDialog.getByLabel('Payment state').selectOption('fully_paid');
  await editDialog.getByLabel('Paid by').selectOption('mobile_money');
  assert.match(await editDialog.getByTestId('purchase-payment-summary').textContent(), /Balance due UGX 0/);
  await editDialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  saveConfirmation = page.getByRole('dialog', { name: `Save changes to ${delivery.reference}?` });
  await saveConfirmation.waitFor();
  await saveConfirmation.getByRole('button', { name: 'Save changes', exact: true }).click();
  await saveConfirmation.waitFor({ state: 'detached' });
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  const paidDelivery = (await query('purchases'))[0];
  assert.ok(Number(paidDelivery.paid) === Number(paidDelivery.total) && Number(paidDelivery.balance) === 0 && paidDelivery.payment_status === 'paid', 'delivery detail supports changing the complete balance to fully paid');
  assert.equal((await paymentFor(paidDelivery))?.amount, 205);
  assert.equal((await paymentFor(paidDelivery))?.method, 'mobile_money');

  await page.getByRole('button', { name: 'View', exact: true }).click();
  viewDialog = page.getByRole('dialog', { name: `Purchase ${delivery.reference}` });
  await viewDialog.waitFor();
  await viewDialog.getByRole('button', { name: 'Manage payment & edit lines', exact: true }).click();
  editDialog = page.getByRole('dialog', { name: `Edit purchase ${delivery.reference}` });
  await editDialog.waitFor();
  await editDialog.getByLabel('Payment state').selectOption('unpaid');
  assert.match(await editDialog.getByTestId('purchase-payment-summary').textContent(), /Paid UGX 0/);
  await editDialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  saveConfirmation = page.getByRole('dialog', { name: `Save changes to ${delivery.reference}?` });
  await saveConfirmation.waitFor();
  await saveConfirmation.getByRole('button', { name: 'Save changes', exact: true }).click();
  await saveConfirmation.waitFor({ state: 'detached' });
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  const unpaidDelivery = (await query('purchases'))[0];
  assert.ok(Number(unpaidDelivery.paid) === 0 && Number(unpaidDelivery.balance) === 205 && unpaidDelivery.payment_status === 'unpaid', 'delivery detail supports resetting the whole delivery to unpaid');
  assert.equal(await paymentFor(unpaidDelivery), undefined, 'unpaid delivery has no supplier payment transaction');
  console.log('PASS production UI: one Purchases row opens all delivery lines and manages partial, fully paid, and unpaid states.');

  await page.getByRole('button', { name: 'Import items', exact: true }).click();
  importDialog = page.getByRole('dialog', { name: 'Import purchase items' });
  await importDialog.waitFor();
  await importDialog.getByLabel('Supplier').selectOption({ label: 'UI Import Supplier' });
  const draftCsv = [
    'Product code (optional),Product name,Batch / lot no.,Manufactured (YYYY-MM-DD),Expiry date,Received in,Quantity,Cost per unit,Selling price,Minimum stock',
    'UI-BULK-001,UI Bulk Import Test Tablet,DRAFT-ONLY,2026-01-01,2031-12-31,box,3,25,100,0',
  ].join('\n');
  await page.waitForTimeout(250);
  const tonesBeforeDraftImport = await toneCount();
  await importDialog.getByLabel('Choose purchase items file').setInputFiles({
    name: 'draft-only-ui-test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(draftCsv),
  });
  await importDialog.getByRole('button', { name: 'Add 1 item(s) to purchase', exact: true }).waitFor();
  assert.ok(await toneCount() >= tonesBeforeDraftImport + 2, 'successful import parsing dispatches an enabled success tone');
  const failImportDraftSave = async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'simulated import progress failure' }) });
      return;
    }
    await route.continue();
  };
  await page.route(`${uiBase}/api/purchase-import-drafts`, failImportDraftSave);
  await page.waitForTimeout(250);
  const tonesBeforeFailedSave = await toneFrequencies();
  await importDialog.getByRole('button', { name: 'Save import progress', exact: true }).click();
  const failedSaveToast = page.locator('.pm-toast[role="alert"]').last();
  await failedSaveToast.filter({ hasText: 'Could not save import progress' }).waitFor();
  assert.ok((await toneFrequencies()).slice(tonesBeforeFailedSave.length).some((frequency) => frequency < 600), 'failed import-progress save dispatches the distinct error tone');
  assert.doesNotMatch(await failedSaveToast.textContent(), /Import progress saved|Import progress updated/, 'failed save never reports success');
  await page.unroute(`${uiBase}/api/purchase-import-drafts`, failImportDraftSave);
  await importDialog.getByRole('button', { name: 'Save import progress', exact: true }).click();
  await page.locator('.pm-toast').filter({ hasText: 'Import progress saved.' }).waitFor();
  await importDialog.getByRole('button', { name: 'Update saved progress', exact: true }).waitFor();
  await page.route(`${uiBase}/api/purchase-import-drafts`, failImportDraftSave);
  await importDialog.getByRole('button', { name: 'Update saved progress', exact: true }).click();
  const failedUpdateToast = page.locator('.pm-toast[role="alert"]').last();
  await failedUpdateToast.filter({ hasText: 'Could not save import progress' }).waitFor();
  assert.doesNotMatch(await failedUpdateToast.textContent(), /Import progress updated/, 'failed update never reports success');
  await page.unroute(`${uiBase}/api/purchase-import-drafts`, failImportDraftSave);
  await importDialog.getByRole('button', { name: 'Update saved progress', exact: true }).click();
  await page.locator('.pm-toast').filter({ hasText: 'Import progress updated.' }).waitFor();
  await importDialog.getByRole('button', { name: 'Add 1 item(s) to purchase', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('dialog', { name: 'Receive stock' }).count(), 0, 'applying import lines does not reopen Receive stock');
  assert.equal((await query('purchases')).length, 1, 'adding imported rows to a purchase draft posts no additional purchase');
  assert.equal((await query('batches', '*', [{ op: 'eq', field: 'product_id', value: product.id }, { op: 'eq', field: 'batch_no', value: 'DRAFT-ONLY' }])).length, 0, 'draft-only application posts no stock');
  const savedDrafts = await api(apiBase, '/api/purchase-import-drafts', undefined, authHeaders);
  const draftOnly = (savedDrafts.drafts || []).find((draft) => draft.state?.imported_to_purchase && draft.state?.rows?.some((row) => row.batch_no === 'DRAFT-ONLY'));
  assert.ok(draftOnly, 'applying import rows leaves a durable purchase draft');
  console.log('PASS production UI: applying imported rows closes the import flow without reopening Receive stock or posting stock/accounting.');

  await page.getByRole('button', { name: 'Import items', exact: true }).click();
  importDialog = page.getByRole('dialog', { name: 'Import purchase items' });
  await importDialog.waitFor();
  await importDialog.getByText('Saved import progress').waitFor();
  const resumeButton = importDialog.getByRole('button', { name: 'Resume', exact: true });
  await resumeButton.waitFor();
  assert.equal(await resumeButton.count(), 1, 'the draft-only import is available to resume');
  await resumeButton.click();
  const resumeConfirmation = page.getByRole('dialog', { name: 'Resume saved import progress?' });
  await resumeConfirmation.waitFor();
  await resumeConfirmation.getByRole('button', { name: 'Resume draft', exact: true }).click();
  await resumeConfirmation.waitFor({ state: 'detached' });
  importDialog = page.getByRole('dialog', { name: 'Import purchase items' });
  await importDialog.waitFor();
  assert.equal(await page.getByRole('dialog', { name: 'Receive stock' }).count(), 0, 'resuming an import draft stays in import mode');
  assert.equal(await page.getByRole('dialog').count(), 1, 'resume leaves only the import dialog open');
  await importDialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });

  await page.getByRole('button', { name: 'Import items', exact: true }).click();
  importDialog = page.getByRole('dialog', { name: 'Import purchase items' });
  await importDialog.waitFor();
  await importDialog.getByRole('button', { name: 'Receive stock', exact: true }).click();
  const openDraftConfirmation = page.getByRole('dialog', { name: 'Open saved purchase draft?' });
  await openDraftConfirmation.waitFor();
  await openDraftConfirmation.getByRole('button', { name: 'Open draft', exact: true }).click();
  await openDraftConfirmation.waitFor({ state: 'detached' });
  receiveDialog = page.getByRole('dialog', { name: 'Receive stock' });
  await receiveDialog.waitFor();
  assert.equal(await page.getByRole('dialog', { name: 'Import purchase items' }).count(), 0, 'only the explicit saved-draft Receive stock action opens receiving');
  await receiveDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  console.log('PASS production UI: resuming stays in import mode; only explicit Receive stock opens the saved purchase draft.');

  await page.getByRole('button', { name: 'Import items', exact: true }).click();
  importDialog = page.getByRole('dialog', { name: 'Import purchase items' });
  await importDialog.waitFor();
  await importDialog.getByLabel('Supplier').selectOption({ label: 'UI Import Supplier' });
  const unmatchedRows = Array.from({ length: 450 }, (_, index) => `Unmatched item ${index + 1},UNMATCHED-BATCH-${index + 1},1,1`);
  await importDialog.getByLabel('Choose purchase items file').setInputFiles({
    name: 'large-unmatched-import-ui-test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['Product name,Batch / lot no.,Quantity,Cost per unit', ...unmatchedRows].join('\n')),
  });
  await importDialog.getByRole('tab', { name: /Items not in the system/ }).click();
  await importDialog.getByText('Showing 200 of 450 unmatched rows.').waitFor();
  assert.equal(await importDialog.locator('input[aria-label^="Imported product name, row"]').count(), 200, 'large unmatched imports render only the first 200 correction cards');
  const unmatchedSearch = importDialog.getByLabel("Search this tab's rows");
  await unmatchedSearch.fill('UNMATCHED-BATCH-445');
  await importDialog.getByText(/Batch UNMATCHED-BATCH-445/).waitFor();
  await importDialog.getByLabel('Imported product name, row 446').waitFor();
  assert.equal(await importDialog.locator('input[aria-label^="Imported product name, row"]').count(), 1, 'unmatched-tab search finds a batch outside the first page');
  assert.match(await importDialog.getByTestId('import-row-filter-summary').textContent(), /Showing 1 of 450 rows/, 'unmatched search does not change the underlying 450-row total');
  await unmatchedSearch.fill('no-such-batch');
  await importDialog.getByText(/No rows in this tab match/).waitFor();
  await importDialog.getByRole('button', { name: 'Clear import row filter', exact: true }).click();
  await importDialog.getByText('Showing 200 of 450 unmatched rows.').waitFor();
  assert.equal(await importDialog.locator('input[aria-label^="Imported product name, row"]').count(), 200, 'clearing unmatched search restores the first 200 rows without changing the draft');
  await importDialog.getByRole('button', { name: 'Show 200 more unmatched rows', exact: true }).click();
  assert.equal(await importDialog.locator('input[aria-label^="Imported product name, row"]').count(), 400, 'unmatched import rows can be revealed incrementally');
  await importDialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal((await query('purchases')).length, 1, 'large draft-only import preview posts no purchase');

  await page.getByRole('button', { name: 'Import items', exact: true }).click();
  importDialog = page.getByRole('dialog', { name: 'Import purchase items' });
  await importDialog.waitFor();
  await importDialog.getByLabel('Supplier').selectOption({ label: 'UI Import Supplier' });
  const oversizedRows = Array.from({ length: 10001 }, (_, index) => `Over-limit item ${index + 1},1,1`);
  await importDialog.getByLabel('Choose purchase items file').setInputFiles({
    name: 'over-limit-import-ui-test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['Product name,Quantity,Cost per unit', ...oversizedRows].join('\n')),
  });
  await importDialog.getByRole('alert').filter({ hasText: 'more than 10,000 rows' }).waitFor();
  assert.equal(await importDialog.getByTestId('import-receive-whole-delivery').count(), 0, 'over-limit imports are rejected before exposing a receipt action');
  assert.equal(await page.getByRole('dialog', { name: 'Receive stock' }).count(), 0, 'an over-limit import never opens Receive stock');
  await importDialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal((await query('purchases')).length, 1, 'rejecting an oversized row count leaves posted business records unchanged');
  console.log('PASS production UI: unmatched rows reveal in 200-row pages and imports above 10,000 rows are rejected without posting.');

  let tailscaleUiState = 'Running';
  let tailscaleClientKind = 'this-computer';
  const tailscaleMutationRequests = [];
  const mockTailscaleStatus = () => ({
    installed: !['NotInstalled', 'DetectionFailed'].includes(tailscaleUiState),
    state: tailscaleUiState,
    platform: 'win32',
    downloadUrl: 'https://tailscale.com/download/windows',
    message: tailscaleUiState === 'CliUnavailable'
      ? 'The Tailscale service is installed, but its command-line tool could not be found.'
      : tailscaleUiState === 'DetectionFailed'
        ? 'Pharmacy Manager could not verify the Tailscale installation. Do not reinstall based only on this message.'
        : undefined,
    diagnostics: { processArchitecture: 'x64', candidatesChecked: 14, executableSource: null, serviceCheck: tailscaleUiState === 'CliUnavailable' ? 'found' : 'unavailable' },
    version: tailscaleUiState === 'Running' ? '1.80.0' : null,
    user: tailscaleUiState === 'Running' ? 'old-account@example.test' : null,
    tailnet: tailscaleUiState === 'Running' ? 'old-account@example.test' : null,
    self: { name: 'PHARMACY-PC', dnsName: null, ips: ['100.101.102.103'], online: true },
    peers: [{ name: 'TILL-2', dnsName: 'till-2.example.test', os: 'windows', ips: ['100.88.1.2'], online: true, lastSeen: null, user: 'owner@example.test' }],
    health: [],
    canTest: true,
    local: tailscaleClientKind !== 'tailscale',
    port: apiPort,
    hostname: 'PHARMACY-PC',
    client: { kind: tailscaleClientKind, address: tailscaleClientKind === 'tailscale' ? '100.88.1.2' : '127.0.0.1' },
    secure: null,
  });
  await page.route('**/api/tailscale/status', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(mockTailscaleStatus()) }));
  page.on('request', (request) => {
    if (/\/api\/tailscale\/(login|logout|connect|disconnect|secure-on|secure-off)$/.test(new URL(request.url()).pathname)) tailscaleMutationRequests.push(request.url());
  });
  await page.getByRole('button', { name: 'Admin Controls', exact: true }).click();
  await page.getByRole('tab', { name: 'Network & VPN', exact: true }).click();
  const tailscaleRefresh = page.getByRole('heading', { name: 'Tailscale VPN' }).locator('xpath=../../..').getByRole('button', { name: 'Refresh', exact: true });
  await page.getByText('Connected', { exact: true }).waitFor();
  await page.getByText(/does not sign in, sign out, switch accounts, connect\/disconnect, or change Serve settings/).waitFor();
  const tailscaleAccountLink = page.getByRole('link', { name: 'Open Tailscale sign-in / account page' });
  assert.equal(await tailscaleAccountLink.getAttribute('href'), 'https://login.tailscale.com/admin/machines');
  await page.getByText(/it does not sign this Windows computer into Tailscale/).waitFor();
  await page.getByRole('button', { name: 'Test VPN link', exact: true }).waitFor();
  for (const label of ['Switch Tailscale account', 'Sign out of Tailscale', 'Connect', 'Sign in to Tailscale']) {
    assert.equal(await page.getByRole('button', { name: label, exact: true }).count(), 0, `${label} is not offered by Pharmacy Manager`);
  }
  await tailscaleRefresh.click();
  assert.deepEqual(tailscaleMutationRequests, [], 'status refresh does not invoke Tailscale account/configuration mutation endpoints');
  console.log('PASS production UI: status and peer diagnostics remain available while all account/configuration mutations are delegated to the official client.');

  tailscaleClientKind = 'tailscale';
  await tailscaleRefresh.click();
  await page.getByText(/Changing its account in the official client can disconnect this page/).waitFor();
  tailscaleClientKind = 'this-computer';
  tailscaleUiState = 'DetectionFailed';
  await tailscaleRefresh.click();
  await page.getByText(/Do not reinstall based only on this check/).waitFor();
  assert.equal(await page.getByText('Tailscale is not installed on this computer (PHARMACY-PC).', { exact: true }).count(), 0, 'an inconclusive probe never presents the uninstalled message');
  await page.getByText('Diagnostic details', { exact: true }).waitFor();
  tailscaleUiState = 'CliUnavailable';
  await tailscaleRefresh.click();
  await page.getByText(/This status probe cannot confirm the tailnet while the CLI is unavailable/).waitFor();
  tailscaleUiState = 'NotInstalled';
  await tailscaleRefresh.click();
  await page.getByRole('link', { name: 'Download Tailscale' }).waitFor();
  assert.deepEqual(tailscaleMutationRequests, [], 'uncertain, unavailable, and absent status states never trigger an account mutation');
  console.log('PASS production UI: status states are differentiated, remote-session risk is explained, and no UI route mutates Tailscale.');

  await api(apiBase, '/api/rpc', {
    name: 'admin_create_staff',
    args: { p_email: 'ui-limited-admin@example.test', p_password: 'ui-limited-password', p_full_name: 'UI Limited Admin', p_role: 'admin' },
  }, authHeaders);
  const limitedAdmin = (await query('profiles')).find((candidate) => candidate.username === 'ui-limited-admin');
  assert.ok(limitedAdmin?.id, 'a non-main administrator was created for access testing');
  await api(apiBase, '/api/rpc', {
    name: 'admin_update_staff',
    args: {
      p_user_id: limitedAdmin.id,
      p_role: 'admin',
      p_active: true,
      p_admin_permissions: {
        admin_settings: true,
        admin_letterhead: true,
        admin_manage_staff: true,
        admin_backups: true,
        admin_network: true,
        admin_device_access: true,
      },
    },
  }, authHeaders);
  const limitedLogin = await api(apiBase, '/api/auth/signin', { pharmacyId, username: 'ui-limited-admin', password: 'ui-limited-password' });
  const limitedHeaders = {
    'X-Pharmacy-User-ID': limitedLogin.user.id,
    'X-Pharmacy-Session': limitedLogin.token,
    'X-Pharmacy-Tab-ID': TAB_ID,
  };
  const localTailscaleStatus = await api(apiBase, '/api/tailscale/status', undefined, limitedHeaders);
  assert.equal(localTailscaleStatus.local, true, 'the test browser is using the main computer loopback connection');
  assert.equal(localTailscaleStatus.canTest, true, 'local diagnostic access remains available without granting account-control capabilities');
  for (const route of ['/api/tailscale/login', '/api/tailscale/logout', '/api/tailscale/connect', '/api/tailscale/disconnect', '/api/tailscale/secure-on', '/api/tailscale/secure-off']) {
    const disabledResponse = await fetch(`${apiBase}${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Pharmacy-Device-ID': DEVICE_ID, ...limitedHeaders },
      body: '{}',
    });
    const disabledMutation = { status: disabledResponse.status, body: await disabledResponse.json().catch(() => ({})) };
    assert.equal(disabledMutation.status, 404, `${route} is not exposed, even to a network administrator`);
  }
  for (const spoofHeaders of [
    { 'X-Forwarded-For': '192.168.1.20' },
    { Forwarded: 'for=192.168.1.20;proto=https' },
    { 'X-Real-IP': '192.168.1.20' },
    { 'Tailscale-User-Login': 'owner@example.test' },
  ]) {
    const forwardedResponse = await fetch(`${apiBase}/api/tailscale/status`, { headers: { 'X-Pharmacy-Device-ID': DEVICE_ID, ...limitedHeaders, ...spoofHeaders } });
    const forwardedTailscaleStatus = await forwardedResponse.json().catch(() => ({}));
    assert.equal(forwardedResponse.status, 403, `${Object.keys(spoofHeaders)[0]} cannot grant the loopback exception`);
    assert.match(forwardedTailscaleStatus.error || '', /not permitted to manage the network and Tailscale VPN/i);
  }
  console.log('PASS production API: local diagnostics remain available, all Tailscale mutation routes are absent, and forwarded requests cannot use the loopback exception.');
  let deviceListAttempts = 0;
  let deviceListFailureMode = 'restart';
  let fetchFailureTriggered = false;
  let firstDeviceListHeaders;
  await page.route('**/api/network/devices', async (route) => {
    deviceListAttempts += 1;
    if (!firstDeviceListHeaders) firstDeviceListHeaders = await route.request().allHeaders();
    if (deviceListFailureMode === 'restart' && deviceListAttempts === 1) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Server is restarting.' }) });
      return;
    }
    if (deviceListFailureMode === 'fetch-error' && !fetchFailureTriggered) {
      fetchFailureTriggered = true;
      await route.abort('failed');
      return;
    }
    if (deviceListFailureMode === 'stale-device') {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'This browser needs to refresh to use the current Pharmacy Manager version.', code: 'device_id_required' }) });
      return;
    }
    await route.continue();
  });
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  await page.getByRole('tab', { name: 'Network & VPN', exact: true }).click();
  await page.getByRole('heading', { name: 'Tailscale VPN' }).waitFor();
  await page.getByRole('heading', { name: 'Device access' }).waitFor();
  await page.getByText(/Browser · [0-9a-f]{8}/i).first().waitFor();
  assert.equal(deviceListAttempts, 2, 'idempotent device-list GET retries once after a transient server-restart response');
  assert.match(firstDeviceListHeaders?.['x-pharmacy-device-id'] || '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, 'device identity is attached before the first network/devices request');
  assert.match(firstDeviceListHeaders?.['x-pharmacy-tab-id'] || '', /^[0-9a-f-]{36}$/i, 'tab identity is attached before the first network/devices request');
  deviceListFailureMode = 'fetch-error';
  const recoveredDeviceResponse = page.waitForResponse((response) => response.url().includes('/api/network/devices') && response.status() === 200);
  const deviceAccessRefresh = page.getByRole('heading', { name: 'Device access' }).locator('xpath=../../..').getByRole('button', { name: 'Refresh', exact: true });
  await deviceAccessRefresh.click();
  await recoveredDeviceResponse;
  assert.equal(fetchFailureTriggered, true, 'the test reproduced a browser fetch transport failure');
  assert.equal(deviceListAttempts, 4, 'idempotent device-list GET recovers after a failed fetch without repeating a mutation');
  deviceListFailureMode = 'stale-device';
  const staleDeviceResponse = page.waitForResponse((response) => response.url().includes('/api/network/devices') && response.status() === 400);
  await deviceAccessRefresh.click();
  await staleDeviceResponse;
  const staleBrowserMessage = page.getByRole('alert').filter({ hasText: 'This browser needs to refresh' });
  await staleBrowserMessage.waitFor();
  assert.match(await staleBrowserMessage.innerText(), /outdated app tab, not a server outage/i);
  assert.doesNotMatch(await staleBrowserMessage.innerText(), /Cannot reach the pharmacy server|Failed to fetch/i);
  assert.equal(deviceListAttempts, 5, 'a stale-device 400 is surfaced directly instead of being retried or mislabeled as unreachable');
  deviceListFailureMode = 'normal';
  const normalDeviceResponse = page.waitForResponse((response) => response.url().includes('/api/network/devices') && response.status() === 200);
  await deviceAccessRefresh.click();
  await normalDeviceResponse;
  await staleBrowserMessage.waitFor({ state: 'detached' });
  await page.getByText(/Browser · [0-9a-f]{8}/i).first().waitFor();
  assert.equal(await page.getByRole('alert').filter({ hasText: 'This browser needs to refresh' }).count(), 0, 'manual refresh clears the stale-app notice');
  console.log('PASS production UI: device identity headers precede the first request, idempotent GET recovers after restart, and stale-device errors request a refresh rather than claiming the server is down.');
  const adminPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await adminPage.addInitScript(() => {
    window.__pmToneFrequencies = [];
    class TestAudioContext { state = 'running'; currentTime = 1; destination = {}; resume() { return Promise.resolve(); } createGain() { const n = { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return n; } }; return n; } createOscillator() { const o = { frequency: { value: 0 }, connect(target) { return target; }, start() { window.__pmToneFrequencies.push(this.frequency.value); }, stop() {} }; return o; } }
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: TestAudioContext });
  });
  await adminPage.goto(uiBase);
  await adminPage.getByPlaceholder('3-30 letters, numbers, . _ -').fill('ui-limited-admin');
  await adminPage.getByPlaceholder('Enter your account password').fill('ui-limited-password');
  await adminPage.getByRole('button', { name: 'Sign in' }).click();
  await adminPage.getByRole('button', { name: 'Admin Controls', exact: true }).waitFor();
  await adminPage.getByRole('button', { name: 'Admin Controls', exact: true }).click();
  assert.equal(await adminPage.getByRole('tab', { name: 'Main Administrator Only', exact: true }).count(), 0, 'non-main administrator cannot see the main-administrator controls tab');
  assert.equal(await adminPage.getByRole('tab', { name: 'Business', exact: true }).count(), 0, 'business settings remain hidden when the administrator lacks that permission');
  await adminPage.getByText(/does not sign in, sign out, switch accounts, connect\/disconnect, or change Serve settings/).waitFor();
  for (const label of ['Switch Tailscale account', 'Sign out of Tailscale', 'Connect', 'Sign in to Tailscale']) {
    assert.equal(await adminPage.getByRole('button', { name: label, exact: true }).count(), 0, `local admin UI does not offer ${label}`);
  }
  console.log('PASS production UI: local admins can view diagnostics but cannot initiate Tailscale account or connection changes.');
  await adminPage.getByRole('tab', { name: 'Appearance', exact: true }).click();
  assert.equal(await adminPage.getByTestId('main-admin-only-controls').count(), 0, 'the private controls component is not rendered for a non-owner');
  assert.equal(await adminPage.getByTestId('global-feedback-sounds').count(), 0, 'administrator without settings permission cannot see the global sound control');
  const blockedSoundUpdate = await api(apiBase, '/api/query', {
    table: 'settings',
    action: 'update',
    filters: [{ op: 'eq', field: 'id', value: 1 }],
    payload: { feedback_sounds: false },
  }, limitedHeaders);
  assert.match(blockedSoundUpdate.error?.message || '', /not permitted to change business settings/i, 'backend rejects a global sound update without settings permission');
  const invalidSoundUpdate = await api(apiBase, '/api/query', {
    table: 'settings',
    action: 'update',
    filters: [{ op: 'eq', field: 'id', value: 1 }],
    payload: { feedback_sounds: 'on' },
  }, authHeaders);
  assert.match(invalidSoundUpdate.error?.message || '', /must be on or off/i, 'backend rejects a non-boolean global sound setting');
  const blockedUpdateUrl = await api(apiBase, '/api/query', {
    table: 'settings',
    action: 'update',
    filters: [{ op: 'eq', field: 'id', value: 1 }],
    payload: { update_url: 'https://updates.invalid/latest.json' },
  }, limitedHeaders);
  assert.match(blockedUpdateUrl.error?.message || '', /main administrator/i, 'backend rejects changes to the main-admin-only update source');
  const blockedUpdateRoute = await fetch(`${apiBase}/api/update/status`, { headers: { 'X-Pharmacy-Device-ID': DEVICE_ID, ...limitedHeaders } });
  assert.equal(blockedUpdateRoute.status, 403, 'backend rejects access to the private update controls');
  await adminPage.close();
  console.log('PASS production UI/API: non-main administrators see only authorized settings; main-admin controls and update APIs remain denied.');

  const closeoutContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const closeoutPage = await closeoutContext.newPage();
  await closeoutPage.goto(uiBase);
  await closeoutPage.getByPlaceholder('3-30 letters, numbers, . _ -').fill('ui-test-owner');
  await closeoutPage.getByPlaceholder('Enter your account password').fill('ui-test-password');
  await closeoutPage.getByRole('button', { name: 'Sign in' }).click();
  await closeoutPage.getByRole('button', { name: 'Dashboard', exact: true }).waitFor();
  const siblingTab = await closeoutContext.newPage();
  await siblingTab.goto(uiBase);
  await siblingTab.getByRole('button', { name: 'Dashboard', exact: true }).waitFor();
  const closeoutSessionState = await siblingTab.evaluate(() => ({
    userId: sessionStorage.getItem('pharmacy-manager-local-session') || '',
    token: sessionStorage.getItem('pharmacy-manager-central-session-token') || '',
    deviceId: localStorage.getItem('pharmacy-manager-client-device-id') || '',
  }));
  assert.ok(closeoutSessionState.userId && closeoutSessionState.token, 'the second app tab receives the active session through BroadcastChannel');
  assert.equal(await siblingTab.evaluate(() => localStorage.getItem('pharmacy-manager-central-session-token')), null, 'authentication is not stored persistently in localStorage');
  await closeoutPage.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
  await closeoutPage.close();
  await siblingTab.getByRole('button', { name: 'Products & Stock', exact: true }).click();
  await siblingTab.getByRole('heading', { name: /Products & Stock/ }).waitFor();
  const persistedBrowserState = await closeoutContext.storageState();
  console.log('PASS production UI: closing one app tab leaves the shared browser tab signed in.');
  let pagehideCloseRequests = 0;
  const pagehideCloseResults = [];
  siblingTab.on('request', (request) => { if (request.url().endsWith('/api/auth/tab-close')) pagehideCloseRequests += 1; });
  siblingTab.on('response', async (response) => { if (response.url().endsWith('/api/auth/tab-close')) pagehideCloseResults.push(`${response.status()}:${await response.text().catch(() => '')}`); });
  assert.equal(await siblingTab.evaluate(() => Boolean(sessionStorage.getItem('pharmacy-manager-central-session-token'))), true, 'the final app tab still has its session-scoped auth token before closing');
  await siblingTab.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
  await delay(100);
  assert.ok(pagehideCloseRequests > 0, 'pagehide attempts the best-effort server close notification');
  await siblingTab.goto('about:blank');
  await delay(1900);
  assert.ok(pagehideCloseResults.some((result) => result.includes('"ok":true')), 'the server accepts the last-tab close notification');
  const revokedSessionProbe = await fetch(`${apiBase}/api/status`, {
    headers: {
      'X-Pharmacy-Device-ID': closeoutSessionState.deviceId,
      'X-Pharmacy-Tab-ID': 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      'X-Pharmacy-User-ID': closeoutSessionState.userId,
      'X-Pharmacy-Session': closeoutSessionState.token,
    },
  });
  assert.equal(revokedSessionProbe.status, 401, 'server rejects authentication after the last app tab closes');
  await siblingTab.close();
  const restartedContext = await browser.newContext({ storageState: persistedBrowserState });
  const restartedTab = await restartedContext.newPage();
  await restartedTab.addInitScript((auth) => {
    sessionStorage.setItem('pharmacy-manager-local-session', auth.userId);
    sessionStorage.setItem('pharmacy-manager-central-session-token', auth.token);
  }, closeoutSessionState);
  await restartedTab.goto(uiBase);
  await restartedTab.getByPlaceholder('3-30 letters, numbers, . _ -').waitFor();
  assert.equal(await restartedTab.evaluate(() => sessionStorage.getItem('pharmacy-manager-central-session-token')), null, 'server revocation clears a browser-restored sessionStorage token');
  console.log('PASS production UI: last-tab close revokes the app session; a browser-restored sessionStorage token is rejected and cleared.');
  await restartedContext.close();
  await closeoutContext.close();

  const logoutContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const logoutPage = await logoutContext.newPage();
  await logoutPage.goto(uiBase);
  await logoutPage.getByPlaceholder('3-30 letters, numbers, . _ -').fill('ui-test-owner');
  await logoutPage.getByPlaceholder('Enter your account password').fill('ui-test-password');
  await logoutPage.getByRole('button', { name: 'Sign in' }).click();
  await logoutPage.getByRole('button', { name: 'Dashboard', exact: true }).waitFor();
  const logoutObserver = await logoutContext.newPage();
  await logoutObserver.goto(uiBase);
  await logoutObserver.getByRole('button', { name: 'Dashboard', exact: true }).waitFor();
  await logoutPage.locator('[data-account-menu] > button').click();
  await logoutPage.getByRole('button', { name: 'Sign out / switch user', exact: true }).click();
  await logoutPage.getByPlaceholder('3-30 letters, numbers, . _ -').waitFor();
  await logoutObserver.getByPlaceholder('3-30 letters, numbers, . _ -').waitFor();
  assert.equal(await logoutObserver.evaluate(() => sessionStorage.getItem('pharmacy-manager-central-session-token')), null, 'explicit sign-out broadcasts credential clearing to other active app tabs');
  console.log('PASS production UI: explicit app sign-out revokes the session and returns every open app tab to sign-in.');
  await logoutContext.close();
}

try {
  await main();
} finally {
  if (browser) await browser.close();
  await stop(preview);
  await stop(backend);
  fs.rmSync(DATA, { recursive: true, force: true });
}
