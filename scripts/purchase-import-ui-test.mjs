import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import * as XLSX from 'xlsx';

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
  const fallbackProduct = await insert('products', {
    name: 'UI Batch Cost Fallback Capsule',
    product_code: 'UI-BATCH-COST-001',
    status: 'active',
    base_unit: 'capsule',
    sell_unit: 'capsule',
    purchase_unit: 'bottle',
    sell_to_base: 1,
    purchase_to_base: 30,
    sell_price: 120,
    purchase_price: null,
    track_batch: false,
    track_expiry: false,
    track_manufacture_date: false,
  });
  const unitProduct = await insert('products', {
    name: 'UI POS Unit Conversion Capsule',
    product_code: 'UI-POS-UNIT-001',
    status: 'active',
    base_unit: 'capsule',
    sell_unit: 'strip',
    purchase_unit: 'box',
    sell_to_base: 10,
    purchase_to_base: 30,
    sell_price: 100,
    purchase_price: 18,
    track_batch: false,
    track_expiry: false,
    track_manufacture_date: false,
  });
  await api(apiBase, '/api/query', {
    table: 'settings',
    action: 'upsert',
    payload: { id: 1, pharmacy_name: 'UI Test Pharmacy' },
    returning: true,
    select: '*',
    single: 'single',
  }, authHeaders);
  assert.ok(supplier?.id && product?.id && fallbackProduct?.id && unitProduct?.id, 'temporary supplier and product fixtures were seeded');
  await api(apiBase, '/api/rpc', {
    name: 'add_batch',
    args: { p_product_id: product.id, p_batch_no: 'UI-POS-SHORTCUT', p_quantity_base: 20, p_purchase_cost: 25 },
  }, authHeaders);
  await api(apiBase, '/api/rpc', {
    name: 'add_batch',
    args: { p_product_id: fallbackProduct.id, p_batch_no: 'UI-BATCH-COST-FALLBACK', p_quantity_base: 30, p_purchase_cost: 42 },
  }, authHeaders);
  await api(apiBase, '/api/rpc', {
    name: 'add_batch',
    args: { p_product_id: unitProduct.id, p_batch_no: 'UI-POS-UNIT-BATCH', p_quantity_base: 90, p_purchase_cost: 37 },
  }, authHeaders);
  const unitBatch = (await query('batches', 'id,product_id,batch_no,purchase_cost', [{ op: 'eq', field: 'product_id', value: unitProduct.id }]))[0];
  assert.ok(unitBatch?.id, 'unit-conversion product has a selected batch fixture');
  const ownerBatchPrice = await api(apiBase, '/api/rpc', {
    name: 'pos_buying_price',
    args: { p_product_id: unitProduct.id, p_batch_id: unitBatch.id },
  }, authHeaders);
  assert.equal(ownerBatchPrice.data?.cost, 37, 'Main Admin receives the selected batch cost per base unit');
  assert.equal(ownerBatchPrice.data?.source, 'batch', 'selected batch cost takes precedence over the different product-level cost');
  const ownerProductFallback = await api(apiBase, '/api/rpc', {
    name: 'pos_buying_price',
    args: { p_product_id: unitProduct.id },
  }, authHeaders);
  assert.equal(ownerProductFallback.data?.cost, 18, 'the authorized price RPC falls back to product purchase price when no batch is selected');
  assert.equal(ownerProductFallback.data?.source, 'product', 'fallback source is identified as the product-level cost');
  await insert('stocktakes', { reference: 'UI-COLLAPSE-STOCKTAKE', status: 'in_progress' });

  browser = await chromium.launch({ headless: true });
  const authContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await authContext.newPage();
  const pageErrors = [];
  let firstApiRequestHeaders;
  page.on('pageerror', (error) => { pageErrors.push(error); console.error(`[page error] ${error.stack || error}`); });
  page.on('request', (request) => {
    if (!firstApiRequestHeaders && new URL(request.url()).pathname.startsWith('/api/')) firstApiRequestHeaders = request.headers();
  });
  page.on('console', (message) => { if (message.type() === 'error') console.error(`[page console] ${message.text()}`); });
  await page.addInitScript(() => {
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: undefined });
    window.__pmRandomUuidUnavailable = typeof globalThis.crypto.randomUUID !== 'function';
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
  assert.equal(await page.evaluate(() => window.__pmRandomUuidUnavailable), true, 'the browser test simulates the missing crypto.randomUUID API on an HTTP LAN origin');
  await page.getByPlaceholder('3-30 letters, numbers, . _ -').fill('ui-test-owner');
  await page.getByPlaceholder('Enter your account password').fill('ui-test-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const purchasesNavigation = page.getByRole('button', { name: 'Purchases', exact: true });
  await purchasesNavigation.waitFor();
  await page.waitForFunction(() => document.title.startsWith('UI Test Pharmacy - '));
  assert.match(await page.title(), /^UI Test Pharmacy - /, 'the app title uses the pharmacy name from business settings');
  assert.equal(pageErrors.length, 0, 'the app boots and mounts without crypto.randomUUID');
  assert.match(firstApiRequestHeaders?.['x-pharmacy-device-id'] || '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, 'the first API request has a valid device UUID');
  assert.match(firstApiRequestHeaders?.['x-pharmacy-tab-id'] || '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, 'the first API request has a valid tab UUID');
  console.log('PASS production UI: app boots and authenticates with crypto.randomUUID unavailable, as on a non-secure HTTP LAN origin.');
  const dashboardAction = page.getByRole('button', { name: 'Open POS' }).first();
  await dashboardAction.focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('nav[aria-label="Main"]')), true, 'left arrow moves focus from the active work area into the sidebar');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('nav[aria-label="Main"]')), false, 'right arrow moves focus from the sidebar back into the active work area');
  await page.getByRole('button', { name: 'Quick open modules' }).focus();
  await page.keyboard.press('Enter');
  const quickOpenDialog = page.getByRole('dialog', { name: 'Quick open' });
  await quickOpenDialog.waitFor();
  const quickOpenInput = quickOpenDialog.getByRole('textbox', { name: 'Search modules' });
  await quickOpenInput.fill('Stock');
  await quickOpenInput.press('ArrowDown');
  await quickOpenInput.press('Enter');
  await quickOpenDialog.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Stocktake', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Stocktake', exact: true }).getAttribute('aria-current'), 'page', 'arrow selection and Enter open the selected quick-open module');
  console.log('PASS production UI: arrow keys move focus between sidebar and work area; Enter and arrows operate Quick open.');
  await page.waitForTimeout(1000);
  const updatePrompt = page.getByRole('dialog', { name: 'New version ready' });
  if (await updatePrompt.isVisible()) {
    await updatePrompt.getByRole('button', { name: 'Later', exact: true }).click();
    await updatePrompt.waitFor({ state: 'detached' });
  }
  await page.getByRole('button', { name: 'Products & Stock', exact: true }).click();
  await page.getByRole('button', { name: 'Add product', exact: true }).click();
  const addProductDialog = page.getByRole('dialog', { name: 'Add product' });
  await addProductDialog.waitFor();
  await addProductDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await addProductDialog.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Import products', exact: true }).click();
  const catalogImportDialog = page.getByRole('dialog', { name: 'Import products' });
  await catalogImportDialog.waitFor();
  await catalogImportDialog.getByRole('button', { name: /Download the Excel template/ }).waitFor();
  await catalogImportDialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await catalogImportDialog.waitFor({ state: 'detached' });
  console.log('PASS production UI: Products & Stock Add product and Import products actions open their catalog-only workflows.');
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
  const stocktakeDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Excel sheet', exact: true }).click();
  const downloadedStocktake = await stocktakeDownload;
  assert.match(downloadedStocktake.suggestedFilename(), /^pharmacy-stocktake-UI-COLLAPSE-STOCKTAKE\.xlsx$/i, 'one download creates the supplied stocktake workbook');
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'Stocktake workbook downloaded using the supplied Stocktake, Lists, and Help template' }).waitFor();
  console.log('PASS production UI: one download uses the supplied three-tab stocktake template with confirmation feedback.');
  const downloadedPath = await downloadedStocktake.path();
  assert.ok(downloadedPath, 'downloaded stocktake workbook is available for the upload test');
  const uploadWorkbook = XLSX.read(fs.readFileSync(downloadedPath), { type: 'buffer', cellStyles: true });
  const uploadSheet = uploadWorkbook.Sheets.Stocktake;
  const uploadRows = XLSX.utils.sheet_to_json(uploadSheet, { header: 1, defval: null });
  const newProductRow = uploadRows.findIndex((row, index) => index > 0 && row[0] === 'New');
  assert.ok(newProductRow > 0, 'download includes blank New rows');
  const productName = 'Stocktake UI Minimum Maximum Test';
  const newProductValues = {
    1: productName,
    3: 'other',
    7: 'piece',
    12: 5,
    14: 'UI-STOCKTAKE-MINMAX-001',
    19: 'active',
    20: 'piece',
    21: 1,
    22: 'piece',
    23: 1,
    24: 100,
    28: 2,
    29: 20,
  };
  for (const [column, value] of Object.entries(newProductValues)) {
    uploadSheet[XLSX.utils.encode_cell({ r: newProductRow, c: Number(column) })] = typeof value === 'number'
      ? { t: 'n', v: value }
      : { t: 's', v: value };
  }
  const uploadBytes = XLSX.write(uploadWorkbook, { bookType: 'xlsx', type: 'buffer', compression: true });
  await page.locator('input[type="file"]').last().setInputFiles({
    name: 'stocktake-ui-new-product.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: uploadBytes,
  });
  const stocktakeReview = page.getByRole('dialog', { name: 'Review stocktake workbook' });
  await stocktakeReview.getByRole('heading', { name: 'Blank optional fields found' }).waitFor();
  await stocktakeReview.getByRole('button', { name: 'Skip blank optional fields', exact: true }).click();
  await stocktakeReview.getByText(/Blank optional fields will be skipped/).waitFor();
  const addNewProduct = stocktakeReview.getByRole('button', { name: 'Add new products', exact: true });
  assert.equal(await addNewProduct.isDisabled(), false, 'stocktake review enables import only after optional-field skip is confirmed');
  await addNewProduct.click();
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'Added 1 new product(s) with opening stock' }).waitFor();
  const importedStockLevelProduct = (await query('products')).find((entry) => entry.product_code === 'UI-STOCKTAKE-MINMAX-001');
  assert.equal(importedStockLevelProduct?.min_stock, 2, 'upload preserves the minimum stock value read from Excel');
  assert.equal(importedStockLevelProduct?.max_stock, 20, 'upload preserves the maximum stock value read from Excel');
  const secondDownloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Excel sheet', exact: true }).click();
  const secondDownload = await secondDownloadPromise;
  const secondPath = await secondDownload.path();
  assert.ok(secondPath, 'a fresh stocktake template is available for a second import');
  const skippedWorkbook = XLSX.read(fs.readFileSync(secondPath), { type: 'buffer', cellStyles: true });
  const skippedSheet = skippedWorkbook.Sheets.Stocktake;
  const skippedRows = XLSX.utils.sheet_to_json(skippedSheet, { header: 1, defval: null });
  const skippedProductRow = skippedRows.findIndex((row, index) => index > 0 && row[0] === 'New');
  const skippedProductName = 'Stocktake UI Skipped Levels Test';
  const skippedProductValues = {
    1: skippedProductName,
    3: 'other',
    7: 'piece',
    12: 3,
    14: 'UI-STOCKTAKE-MINMAX-SKIP-001',
    19: 'active',
    20: 'piece',
    21: 1,
    22: 'piece',
    23: 1,
    24: 100,
  };
  for (const [column, value] of Object.entries(skippedProductValues)) {
    skippedSheet[XLSX.utils.encode_cell({ r: skippedProductRow, c: Number(column) })] = typeof value === 'number'
      ? { t: 'n', v: value }
      : { t: 's', v: value };
  }
  await page.locator('input[type="file"]').last().setInputFiles({
    name: 'stocktake-ui-skipped-levels.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: XLSX.write(skippedWorkbook, { bookType: 'xlsx', type: 'buffer', compression: true }),
  });
  const skippedReview = page.getByRole('dialog', { name: 'Review stocktake workbook' });
  await skippedReview.getByRole('heading', { name: 'Blank optional fields found' }).waitFor();
  await skippedReview.getByText(/Minimum stock — blank for 1 new product/).waitFor();
  await skippedReview.getByText(/Maximum stock — blank for 1 new product/).waitFor();
  await skippedReview.getByRole('button', { name: 'Skip blank optional fields', exact: true }).click();
  await skippedReview.getByText(/Blank optional fields will be skipped/).waitFor();
  await skippedReview.getByRole('button', { name: 'Add new products', exact: true }).click();
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'Blank optional fields were skipped' }).waitFor();
  const skippedStockLevelProduct = (await query('products')).find((entry) => entry.product_code === 'UI-STOCKTAKE-MINMAX-SKIP-001');
  assert.equal(skippedStockLevelProduct?.min_stock, 0, 'skipping saves an unset minimum as zero');
  assert.equal(skippedStockLevelProduct?.max_stock, 0, 'skipping saves an unset maximum as zero');
  console.log('PASS production UI: upload preserves supplied min/max and confirms blank optional fields before import.');
  const thirdDownloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Excel sheet', exact: true }).click();
  const thirdDownload = await thirdDownloadPromise;
  const thirdPath = await thirdDownload.path();
  assert.ok(thirdPath, 'a fresh stocktake template is available for mandatory-field validation');
  const invalidWorkbook = XLSX.read(fs.readFileSync(thirdPath), { type: 'buffer', cellStyles: true });
  const invalidSheet = invalidWorkbook.Sheets.Stocktake;
  const invalidRows = XLSX.utils.sheet_to_json(invalidSheet, { header: 1, defval: null });
  const invalidRow = invalidRows.findIndex((row, index) => index > 0 && row[0] === 'New');
  const invalidProductName = 'Stocktake UI Mandatory Block Test';
  const invalidProductValues = {
    1: invalidProductName,
    3: 'other',
    12: 2,
    14: 'UI-STOCKTAKE-MANDATORY-001',
    19: 'active',
    20: 'piece',
    21: 1,
    22: 'piece',
    23: 1,
    24: 100,
  };
  for (const [column, value] of Object.entries(invalidProductValues)) {
    invalidSheet[XLSX.utils.encode_cell({ r: invalidRow, c: Number(column) })] = typeof value === 'number'
      ? { t: 'n', v: value }
      : { t: 's', v: value };
  }
  await page.locator('input[type="file"]').last().setInputFiles({
    name: 'stocktake-ui-missing-required-field.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: XLSX.write(invalidWorkbook, { bookType: 'xlsx', type: 'buffer', compression: true }),
  });
  const invalidReview = page.getByRole('dialog', { name: 'Review stocktake workbook' });
  await invalidReview.getByRole('heading', { name: 'Blank optional fields found' }).waitFor();
  await invalidReview.getByRole('button', { name: 'Skip blank optional fields', exact: true }).click();
  assert.ok((await invalidReview.locator('[role="alert"]').allTextContents()).some((text) => /smallest stock unit/i.test(text)), 'missing required unit is shown as a row error');
  assert.equal(await invalidReview.getByRole('button', { name: 'Add new products', exact: true }).isDisabled(), true, 'skipping optional blanks cannot bypass required-field errors');
  await invalidReview.getByRole('button', { name: 'Cancel', exact: true }).click();
  console.log('PASS production UI: skipping optional blanks never bypasses mandatory stocktake field validation.');
  await page.getByLabel('Stocktake notes').fill('UI feedback notes');
  await page.getByRole('button', { name: 'Save Notes', exact: true }).click();
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'Stocktake notes saved.' }).waitFor();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Expenses', exact: true }).click();
  await exerciseCollapsible(page, 'collapsible-expenses-category-summary');
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await exerciseSection(page.locator('[data-testid^="collapsible-report-filters-"]').first(), 'report filters');
  await page.getByRole('button', { name: 'Keyboard shortcuts', exact: true }).click();
  const shortcutDialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await shortcutDialog.waitFor();
  assert.equal(await shortcutDialog.getByText('F4', { exact: true }).count(), 0, 'shortcut reference no longer lists F4');
  await shortcutDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await shortcutDialog.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Point of Sale', exact: true }).click();
  const searchInput = page.getByPlaceholder('Scan or search…');
  await searchInput.waitFor();
  const paymentButton = page.getByRole('button', { name: 'Take payment', exact: true });
  assert.equal(await paymentButton.count(), 1, 'Take payment button remains available after POS renders');
  assert.equal(await paymentButton.getByText('F4', { exact: true }).count(), 0, 'Take payment has no visible F4 badge');
  await searchInput.fill('UI Bulk Import Test Tablet');
  const ownerProductCosts = await api(apiBase, '/api/query', {
    table: 'products',
    select: 'id,name,purchase_price',
    filters: [{ op: 'eq', field: 'id', value: product.id }],
  }, authHeaders);
  assert.equal(ownerProductCosts.data?.[0]?.purchase_price, 25, 'Main Admin receives the product buying cost from the server');
  const ownerBuyingCostLabel = page.getByText('Buying cost:', { exact: true }).locator('..');
  await ownerBuyingCostLabel.waitFor();
  assert.match(await ownerBuyingCostLabel.first().textContent(), /UGX.*25.*\/ tablet/, 'Main Admin sees the formatted per-base-unit buying cost in POS');
  await searchInput.fill('UI Batch Cost Fallback Capsule');
  const ownerBatchFallback = await api(apiBase, '/api/query', {
    table: 'products',
    select: 'id,name,purchase_price',
    filters: [{ op: 'eq', field: 'id', value: fallbackProduct.id }],
  }, authHeaders);
  assert.equal(fallbackProduct.purchase_price, null, 'fallback fixture has no product-level buying price');
  assert.equal(ownerBatchFallback.data?.[0]?.purchase_price, 42, 'Main Admin product response falls back to the latest active batch cost');
  const ownerFallbackLabel = page.getByText('Buying cost:', { exact: true }).locator('..');
  await ownerFallbackLabel.waitFor();
  assert.match(await ownerFallbackLabel.first().textContent(), /UGX.*42.*\/ capsule/, 'Main Admin POS card shows a real batch-cost fallback when product cost is null');
  await searchInput.fill('UI POS Unit Conversion Capsule');
  await page.getByRole('button', { name: /UI POS Unit Conversion Capsule/ }).first().waitFor();
  await page.getByRole('button', { name: /UI POS Unit Conversion Capsule/ }).first().click();
  const ownerSaleLine = page.locator('[data-line]').filter({ hasText: 'UI POS Unit Conversion Capsule' }).first();
  const totalBeforeDisclosure = await ownerSaleLine.locator('div.text-right').textContent();
  const ownerBuyingPriceButton = ownerSaleLine.getByRole('button', { name: 'Buying price for UI POS Unit Conversion Capsule', exact: true });
  await ownerBuyingPriceButton.click();
  const ownerBuyingPrice = ownerSaleLine.getByTestId('pos-buying-price-value');
  await ownerBuyingPrice.waitFor();
  assert.match(await ownerBuyingPrice.first().textContent(), /UGX 370 \/ strip/, 'Main Admin sees selected batch cost converted to the configured selling unit');
  const buyingPriceUnit = ownerSaleLine.getByLabel('Buying price unit for UI POS Unit Conversion Capsule');
  await buyingPriceUnit.selectOption({ label: 'box (30 capsule)' });
  assert.match(await ownerBuyingPrice.first().textContent(), /UGX 1,110 \/ box/, 'buying cost converts from base unit to the configured purchase pack');
  await buyingPriceUnit.selectOption({ label: 'capsule (1 capsule)' });
  assert.match(await ownerBuyingPrice.first().textContent(), /UGX 37 \/ capsule/, 'buying cost converts to the smallest configured unit');
  assert.equal(await ownerSaleLine.locator('div.text-right').textContent(), totalBeforeDisclosure, 'opening the buying-price selector and changing its unit leaves the sale-line total unchanged');
  await searchInput.fill('UI Bulk Import Test Tablet');
  await page.getByRole('button', { name: /UI Bulk Import Test Tablet/ }).first().click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some((button) =>
    button.textContent?.includes('Take payment') && !button.disabled));
  await searchInput.focus();
  await page.keyboard.press('F4');
  const paymentDialog = page.getByRole('dialog', { name: 'Take payment' });
  assert.equal(await paymentDialog.count(), 0, 'F4 does not open payment from POS product search');
  await paymentButton.click();
  await paymentDialog.waitFor();
  await paymentDialog.getByRole('button', { name: 'Back to sale', exact: true }).click();
  await paymentDialog.waitFor({ state: 'detached' });
  console.log('PASS production UI: Take payment button opens payment; F4 badge, shortcut, and help entry are absent.');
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
  assert.equal(await page.getByRole('tab', { name: 'Product tracking', exact: true }).count(), 0, 'redundant product tracking tab is removed from Admin Controls');
  await page.getByRole('tab', { name: 'Business', exact: true }).click();
  await page.getByRole('tab', { name: 'Reports & letterhead', exact: true }).click();
  await exerciseCollapsible(page, 'collapsible-settings-report-design');
  await page.getByRole('tab', { name: 'Staff & access', exact: true }).click();
  await exerciseCollapsible(page, 'collapsible-settings-staff-access');
  await page.getByTestId('collapsible-settings-staff-add-user').locator('button').first().click();
  await page.getByLabel('Full name', { exact: true }).fill('UI Archive Staff');
  await page.getByLabel('Username (used to sign in)', { exact: true }).fill('ui-archive-staff');
  await page.getByLabel('Email (for account creation)', { exact: true }).fill('ui-archive-staff@example.test');
  await page.getByLabel('Starting password', { exact: true }).fill('ui-archive-password');
  await page.getByLabel('Job title', { exact: true }).selectOption({ label: 'Cashier' });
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
  const costPermissionStaffRow = page.getByRole('row').filter({ hasText: 'UI Archive Staff' });
  await costPermissionStaffRow.getByRole('button').filter({ hasText: /None|blocked/ }).click();
  const costRestrictionDialog = page.getByRole('dialog', { name: 'Job & restrictions - UI Archive Staff' });
  const posCostBlock = costRestrictionDialog.getByRole('checkbox', { name: /^Block: View buying costs at POS/ }).first();
  await posCostBlock.waitFor();
  assert.equal(await posCostBlock.isChecked(), true, 'POS buying-cost visibility is blocked by default');
  const broadCostBlock = costRestrictionDialog.getByRole('checkbox', { name: /^Block: View purchase and stock costs/ }).first();
  if (!await broadCostBlock.isChecked()) await broadCostBlock.check();
  await costRestrictionDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await costRestrictionDialog.waitFor({ state: 'detached' });
  const costStaffLogin = await api(apiBase, '/api/auth/signin', { username: 'ui-archive-staff', password: 'ui-archive-password' });
  const costStaffHeaders = {
    'X-Pharmacy-User-ID': costStaffLogin.user.id,
    'X-Pharmacy-Session': costStaffLogin.token,
    'X-Pharmacy-Tab-ID': 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  };
  const deniedUnitBatchPrice = await api(apiBase, '/api/rpc', {
    name: 'pos_buying_price',
    args: { p_product_id: unitProduct.id, p_batch_id: unitBatch.id },
  }, costStaffHeaders);
  assert.match(deniedUnitBatchPrice.error?.message || '', /permitted|administrator/i, 'server denies the selected cost RPC to staff without POS-cost permission');
  const staffProducts = async (headers, productId = product.id) => (await api(apiBase, '/api/query', {
    table: 'products',
    select: 'id,name,purchase_price',
    filters: [{ op: 'eq', field: 'id', value: productId }],
  }, headers)).data || [];
  assert.equal((await staffProducts(costStaffHeaders))[0]?.purchase_price, undefined, 'the server omits purchase cost for staff without the dedicated permission');
  assert.equal((await staffProducts(costStaffHeaders, fallbackProduct.id))[0]?.purchase_price, undefined, 'the server does not expose a batch-cost fallback to unauthorized staff');
  assert.equal((await staffProducts(costStaffHeaders, unitProduct.id))[0]?.purchase_price, undefined, 'the server omits unit-conversion product cost from unauthorized staff');
  const openStaffPOS = async (searchTerm = 'UI Bulk Import Test Tablet') => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const staffPage = await context.newPage();
    await staffPage.goto(uiBase);
    await staffPage.getByPlaceholder('3-30 letters, numbers, . _ -').fill('ui-archive-staff');
    await staffPage.getByPlaceholder('Enter your account password').fill('ui-archive-password');
    await staffPage.getByRole('button', { name: 'Sign in' }).click();
    await staffPage.getByRole('button', { name: 'Point of Sale', exact: true }).click();
    const search = staffPage.getByPlaceholder('Scan or search…');
    await search.waitFor();
    await search.fill(searchTerm);
    await staffPage.getByRole('button', { name: new RegExp(searchTerm) }).first().waitFor();
    return { context, page: staffPage };
  };
  const deniedPOS = await openStaffPOS();
  assert.equal(await deniedPOS.page.getByText('Buying cost:', { exact: false }).count(), 0, 'POS product selection does not display cost to a denied staff member');
  await deniedPOS.context.close();
  const deniedUnitPOS = await openStaffPOS('UI POS Unit Conversion Capsule');
  await deniedUnitPOS.page.getByRole('button', { name: /UI POS Unit Conversion Capsule/ }).first().click();
  const deniedUnitSaleLine = deniedUnitPOS.page.locator('[data-line]').filter({ hasText: 'UI POS Unit Conversion Capsule' }).first();
  assert.equal(await deniedUnitSaleLine.getByRole('button', { name: /Buying price/ }).count(), 0, 'unauthorized staff do not see a per-line buying-price disclosure');
  await deniedUnitPOS.context.close();
  const deniedFallbackPOS = await openStaffPOS('UI Batch Cost Fallback Capsule');
  assert.equal(await deniedFallbackPOS.page.getByText('Buying cost:', { exact: false }).count(), 0, 'POS does not display batch-cost fallback to a denied staff member');
  await deniedFallbackPOS.context.close();
  await page.getByRole('row').filter({ hasText: 'UI Archive Staff' }).getByRole('button').filter({ hasText: /None|blocked/ }).click();
  const grantCostDialog = page.getByRole('dialog', { name: 'Job & restrictions - UI Archive Staff' });
  const grantPosCostBlock = grantCostDialog.getByRole('checkbox', { name: /^Block: View buying costs at POS/ }).first();
  assert.equal(await grantPosCostBlock.isChecked(), true, 'the dedicated permission remains blocked after unrelated cost access is disabled');
  await grantPosCostBlock.uncheck();
  await grantCostDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await grantCostDialog.waitFor({ state: 'detached' });
  assert.equal((await staffProducts(costStaffHeaders))[0]?.purchase_price, 25, 'the admin-granted POS cost permission authorizes only the cost field in product responses');
  assert.equal((await staffProducts(costStaffHeaders, fallbackProduct.id))[0]?.purchase_price, 42, 'the POS-only permission authorizes latest batch-cost fallback on the product response');
  assert.equal((await staffProducts(costStaffHeaders, unitProduct.id))[0]?.purchase_price, 18, 'authorized staff receive configured product cost metadata');
  const grantedBatchPrice = await api(apiBase, '/api/rpc', {
    name: 'pos_buying_price',
    args: { p_product_id: unitProduct.id, p_batch_id: unitBatch.id },
  }, costStaffHeaders);
  assert.equal(grantedBatchPrice.data?.cost, 37, 'staff with the dedicated permission can read the selected batch cost');
  assert.equal(grantedBatchPrice.data?.source, 'batch', 'authorized staff receive the selected batch cost in preference to product cost');
  const staffBatches = (await api(apiBase, '/api/query', {
    table: 'batches',
    select: 'id,purchase_cost',
    filters: [{ op: 'eq', field: 'product_id', value: product.id }],
  }, costStaffHeaders)).data || [];
  assert.equal(staffBatches.length, 1, 'the restricted staff account can query the fixture batch');
  assert.ok(staffBatches.every((batch) => batch.purchase_cost === undefined), 'POS cost access does not expose batch purchase costs');
  const staffFallbackBatches = (await api(apiBase, '/api/query', {
    table: 'batches',
    select: 'id,purchase_cost',
    filters: [{ op: 'eq', field: 'product_id', value: fallbackProduct.id }],
  }, costStaffHeaders)).data || [];
  assert.ok(staffFallbackBatches.length > 0 && staffFallbackBatches.every((batch) => batch.purchase_cost === undefined), 'authorized POS fallback still does not expose batch costs through batch queries');
  const staffUnitBatches = (await api(apiBase, '/api/query', {
    table: 'batches',
    select: 'id,purchase_cost',
    filters: [{ op: 'eq', field: 'product_id', value: unitProduct.id }],
  }, costStaffHeaders)).data || [];
  assert.ok(staffUnitBatches.length > 0 && staffUnitBatches.every((batch) => batch.purchase_cost === undefined), 'per-line cost access does not expose selected batch costs through general batch queries');
  const grantedCostProfile = (await query('profiles')).find((candidate) => candidate.username === 'ui-archive-staff');
  assert.equal(grantedCostProfile?.dispenser_permissions?.can_view_pos_costs, false, 'admin grant persists in existing restriction storage');
  const grantedPOS = await openStaffPOS();
  const buyingCostLabel = grantedPOS.page.getByText('Buying cost:', { exact: true }).locator('..');
  await buyingCostLabel.waitFor();
  assert.match(await buyingCostLabel.first().textContent(), /UGX.*25.*\/ tablet/, 'the POS card shows a formatted per-base-unit buying cost');
  await grantedPOS.page.getByPlaceholder('Scan or search…').fill('UI POS Unit Conversion Capsule');
  await grantedPOS.page.getByRole('button', { name: /UI POS Unit Conversion Capsule/ }).first().waitFor();
  await grantedPOS.page.getByRole('button', { name: /UI POS Unit Conversion Capsule/ }).first().click();
  const grantedUnitSaleLine = grantedPOS.page.locator('[data-line]').filter({ hasText: 'UI POS Unit Conversion Capsule' }).first();
  const staffLineTotalBefore = await grantedUnitSaleLine.locator('div.text-right').textContent();
  await grantedUnitSaleLine.getByRole('button', { name: 'Buying price for UI POS Unit Conversion Capsule', exact: true }).click();
  const grantedUnitPrice = grantedUnitSaleLine.getByTestId('pos-buying-price-value');
  await grantedUnitPrice.waitFor();
  assert.match(await grantedUnitPrice.first().textContent(), /UGX 370 \/ strip/, 'staff with permission sees selected batch cost in the configured selling unit');
  await grantedUnitSaleLine.getByLabel('Buying price unit for UI POS Unit Conversion Capsule').selectOption({ label: 'box (30 capsule)' });
  assert.match(await grantedUnitPrice.first().textContent(), /UGX 1,110 \/ box/, 'authorized staff can select the configured purchase pack unit');
  assert.equal(await grantedUnitSaleLine.locator('div.text-right').textContent(), staffLineTotalBefore, 'staff unit conversion leaves the sale-line total unchanged');
  await grantedPOS.page.getByPlaceholder('Scan or search…').fill('UI Batch Cost Fallback Capsule');
  await grantedPOS.page.getByRole('button', { name: /UI Batch Cost Fallback Capsule/ }).first().waitFor();
  const grantedFallbackLabel = grantedPOS.page.getByText('Buying cost:', { exact: true }).locator('..');
  await grantedFallbackLabel.waitFor();
  assert.match(await grantedFallbackLabel.first().textContent(), /UGX.*42.*\/ capsule/, 'staff with the POS-only permission sees batch-cost fallback on the POS card');
  await grantedPOS.page.getByPlaceholder('Scan or search…').fill('UI Bulk Import Test Tablet');
  await grantedPOS.page.getByRole('button', { name: /UI Bulk Import Test Tablet/ }).first().waitFor();
  await grantedPOS.page.getByRole('button', { name: /UI Bulk Import Test Tablet/ }).first().click();
  const staffPaymentButton = grantedPOS.page.getByRole('button', { name: 'Take payment', exact: true });
  await staffPaymentButton.waitFor();
  await staffPaymentButton.click();
  const staffPaymentDialog = grantedPOS.page.getByRole('dialog', { name: 'Take payment' });
  await staffPaymentDialog.waitFor();
  await staffPaymentDialog.getByRole('button', { name: 'Back to sale', exact: true }).click();
  await staffPaymentDialog.waitFor({ state: 'detached' });
  await grantedPOS.context.close();
  await page.getByRole('row').filter({ hasText: 'UI Archive Staff' }).getByRole('button').filter({ hasText: /None|blocked/ }).click();
  const revokeCostDialog = page.getByRole('dialog', { name: 'Job & restrictions - UI Archive Staff' });
  const revokePosCostBlock = revokeCostDialog.getByRole('checkbox', { name: /^Block: View buying costs at POS/ }).first();
  await revokePosCostBlock.check();
  await revokeCostDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await revokeCostDialog.waitFor({ state: 'detached' });
  assert.equal((await staffProducts(costStaffHeaders))[0]?.purchase_price, undefined, 'revoking the permission removes product cost from the next server response');
  const revokedPOS = await openStaffPOS();
  assert.equal(await revokedPOS.page.getByText('Buying cost:', { exact: false }).count(), 0, 'a newly signed-in staff session no longer sees buying cost after revocation');
  await revokedPOS.context.close();
  console.log('PASS production UI/API: POS buying-cost access is default-denied, admin-grantable/revocable, selected batch costs are permission-scoped, unit conversions leave sale totals unchanged, general batch queries redact costs, and checkout remains functional.');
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
  await page.getByRole('button', { name: 'Products & Stock', exact: true }).click();
  const productRowForTracking = page.getByRole('row').filter({ hasText: 'UI Bulk Import Test Tablet' });
  await productRowForTracking.locator('button[title="Edit"]').click();
  const productEditDialog = page.getByRole('dialog', { name: 'Edit UI Bulk Import Test Tablet' });
  await productEditDialog.waitFor();
  for (const label of ['Track batch / lot number', 'Track expiry date', 'Track manufacturing date']) {
    const trackingControl = productEditDialog.getByRole('checkbox', { name: label, exact: true });
    assert.equal(await trackingControl.isChecked(), false, `${label} starts from the product's saved value`);
    await trackingControl.check();
  }
  await productEditDialog.getByRole('button', { name: 'Save product', exact: true }).click();
  await productEditDialog.waitFor({ state: 'detached' });
  await page.locator('.pm-toast[role="status"]').filter({ hasText: 'Product updated.' }).waitFor();
  assert.equal((await query('products', 'track_batch,track_expiry,track_manufacture_date', [{ op: 'eq', field: 'id', value: product.id }])).every((item) => item.track_batch && item.track_expiry && item.track_manufacture_date), true, 'Products module saves batch, expiry and manufacturing tracking on the product');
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
    'UI-BULK-001,UI Bulk Import Test Tablet,BATCH-UNPAID,2026-01-01,2031-12-31,box,2,50,100,44',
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
  await importDialog.getByRole('note').filter({ hasText: 'Values in Purchase items rows are not applied' }).waitFor();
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
  await importDialog.getByRole('button', { name: 'Edit details', exact: true }).first().click();
  const importCorrection = page.getByRole('dialog', { name: 'Complete purchase row 2' });
  await importCorrection.waitFor();
  assert.equal(await importCorrection.getByLabel('Selling price per tablet (UGX)', { exact: true }).count(), 1, 'purchase correction identifies the POS selling-price unit');
  assert.equal(await importCorrection.getByLabel('Minimum stock (optional)', { exact: true }).count(), 0, 'purchase correction does not expose product minimum stock');
  await importCorrection.getByRole('button', { name: 'Close', exact: true }).last().click();
  await importCorrection.waitFor({ state: 'detached' });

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
  const productAfterReceipt = (await query('products', '*', [{ op: 'eq', field: 'id', value: product.id }]))[0];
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
  assert.equal(Number(productAfterReceipt.min_stock || 0), Number(product.min_stock || 0), 'purchase-row minimum stock does not overwrite the catalog setting');
  assert.ok(batches.filter((batch) => ['BATCH-UNPAID', 'BATCH-PARTIAL', 'BATCH-ALL-A', 'BATCH-ALL-B'].includes(batch.batch_no)).every((batch) => batch.manufacture_date === '2026-01-01' && batch.expiry_date === '2031-12-31'), 'Stock Entry persists the manufacturing and expiry dates for each tracked batch');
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
  const unmatchedUnitCsv = [
    'Product name,Batch / lot no.,Received in,Quantity,Cost per unit',
    'Unknown catalog label,UNIT-PICKER-01,box,2,50',
  ].join('\n');
  await importDialog.getByLabel('Choose purchase items file').setInputFiles({
    name: 'unmatched-unit-picker-ui-test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(unmatchedUnitCsv),
  });
  await importDialog.getByRole('tab', { name: /Items not in the system/ }).click();
  await importDialog.getByRole('tabpanel', { name: 'Items not in the system' }).getByRole('button', { name: /Complete row/ }).click();
  const correctionDialog = page.getByRole('dialog', { name: 'Complete purchase row 2' });
  await correctionDialog.waitFor();
  await correctionDialog.getByPlaceholder('Search or scan product…').fill('UI-BULK-001');
  await correctionDialog.getByRole('button', { name: /UI Bulk Import Test Tablet/ }).click();
  const quantityUnitSelect = correctionDialog.getByLabel('Received quantity unit');
  await quantityUnitSelect.waitFor();
  const unitOptions = await quantityUnitSelect.locator('option').allTextContents();
  assert.ok(unitOptions.some((option) => option.includes('Purchase pack') && option.includes('box (10 tablet)')), 'matching a product offers its configured purchase pack and conversion');
  await quantityUnitSelect.selectOption('purchase');
  assert.equal(await correctionDialog.getByLabel('Quantity (box)').inputValue(), '2', 'choosing the purchase pack keeps the entered quantity in that unit');
  await correctionDialog.getByText(/1 box = 10 tablet; received stock is recorded in tablet\./).waitFor();
  await correctionDialog.getByRole('button', { name: 'Skip row', exact: true }).click();
  await correctionDialog.waitFor({ state: 'detached' });
  console.log('PASS production UI: matching an unmatched row exposes the configured purchase-pack quantity unit and conversion.');

  const inlineProductCsv = [
    'Product name,Batch / lot no.,Received in,Quantity,Cost per unit',
    'Inline product label,INLINE-PRODUCT-BATCH,box,2,50',
  ].join('\n');
  await importDialog.getByLabel('Choose purchase items file').setInputFiles({
    name: 'inline-product-ui-test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(inlineProductCsv),
  });
  const unmatchedProductTab = importDialog.getByRole('tab', { name: /Items not in the system/ });
  await unmatchedProductTab.click();
  const unmatchedProductName = importDialog.getByLabel('Imported product name, row 2');
  await unmatchedProductName.waitFor();
  assert.equal(await unmatchedProductName.inputValue(), 'Inline product label', 'the second uploaded invoice is parsed into the unmatched-products list');
  await importDialog.getByRole('tabpanel', { name: 'Items not in the system' }).getByRole('button', { name: 'Add to Products', exact: true }).click();
  const inlineProductDialog = page.getByRole('dialog', { name: 'Add product' });
  await inlineProductDialog.waitFor();
  const inlineProductName = 'UI Inline Added Product';
  await inlineProductDialog.getByLabel('Product name and brand').fill(inlineProductName);
  await inlineProductDialog.getByLabel('Smallest stock unit').selectOption('tablet');
  await inlineProductDialog.getByLabel('Unit sold to customer').selectOption('tablet');
  await inlineProductDialog.getByLabel('Stock units in 1 selling unit').waitFor();
  assert.equal(await inlineProductDialog.getByLabel('Unit bought from supplier').inputValue(), 'box', 'the recognized imported unit is suggested as the purchase pack');
  assert.equal(await inlineProductDialog.getByLabel('Stock units in 1 purchase unit').inputValue(), '', 'the application does not guess a purchase pack conversion');
  await inlineProductDialog.getByLabel('Stock units in 1 purchase unit').fill('24');
  await inlineProductDialog.getByRole('button', { name: 'Save product', exact: true }).click();
  await inlineProductDialog.waitFor({ state: 'detached' });
  const createdInlineProduct = (await query('products')).find((item) => item.name === inlineProductName);
  assert.ok(createdInlineProduct?.id, 'the Add to Products action creates a product catalog record');
  assert.equal((await query('batches')).some((batch) => batch.product_id === createdInlineProduct.id), false, 'creating the catalog product does not post stock before purchase receipt');
  const inlineCorrectionDialog = page.getByRole('dialog', { name: 'Complete purchase row 2' });
  await inlineCorrectionDialog.waitFor();
  const inlineQuantityUnit = inlineCorrectionDialog.getByLabel('Received quantity unit');
  await inlineQuantityUnit.waitFor();
  const inlineUnitOptions = await inlineQuantityUnit.locator('option').allTextContents();
  assert.ok(inlineUnitOptions.some((option) => option.includes('Purchase pack') && option.includes('box (24 tablet)')), 'inline-added product is linked to the purchase row with its explicitly configured pack conversion');
  assert.equal(await inlineCorrectionDialog.getByLabel('Quantity (box)').inputValue(), '2', 'the imported quantity remains expressed in the selected purchase pack');
  await inlineCorrectionDialog.getByRole('button', { name: 'Skip row', exact: true }).click();
  await inlineCorrectionDialog.waitFor({ state: 'detached' });
  console.log('PASS production UI: a missing purchase item can be added to Products, linked to its row, and left unstocked until receipt.');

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
  let tailscaleStatusDelayMs = 0;
  let failNextTailscaleStatus = false;
  await page.route('**/api/tailscale/status', async (route) => {
    if (tailscaleStatusDelayMs) {
      const wait = tailscaleStatusDelayMs;
      tailscaleStatusDelayMs = 0;
      await delay(wait);
    }
    if (failNextTailscaleStatus) {
      failNextTailscaleStatus = false;
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Test status failure' }) });
      return;
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(mockTailscaleStatus()) });
  });
  const copyLinkTargets = ['http://192.168.10.20:4174/', 'https://pharmacy-pc.example.ts.net/'];
  await page.route('**/api/network-info', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      lan: [{ address: '192.168.10.20', interface: 'Wi-Fi', primary: true }],
      primary: '192.168.10.20',
      secureUrl: copyLinkTargets[1],
      tailscale: ['100.101.102.103'],
      port: 4174,
      client: { kind: 'this-computer', address: '127.0.0.1' },
    }),
  }));
  page.on('request', (request) => {
    if (/\/api\/tailscale\/(login|logout|connect|disconnect|secure-on|secure-off)$/.test(new URL(request.url()).pathname)) tailscaleMutationRequests.push(request.url());
  });
  await page.getByRole('button', { name: 'Admin Controls', exact: true }).click();
  await page.getByRole('tab', { name: 'Network & VPN', exact: true }).click();
  const copyButtons = page.getByTestId('copy-clickable-link');
  await copyButtons.first().waitFor();
  assert.equal(await copyButtons.count(), 2, 'the local and Tailscale addresses each have one direct copy action');
  assert.equal(await page.getByText('Share options', { exact: true }).count(), 0, 'the Share options dropdown is removed');
  const copyButtonTargets = await copyButtons.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-copy-url')));
  assert.deepEqual(new Set(copyButtonTargets), new Set(copyLinkTargets), 'each direct action is scoped to its own local or Tailscale URL');
  await page.evaluate(() => {
    window.__pmClipboardPayload = null;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: async (items) => {
          const item = items[0];
          window.__pmClipboardPayload = {
            plain: await (await item.getType('text/plain')).text(),
            html: await (await item.getType('text/html')).text(),
          };
        },
      },
    });
  });
  for (const target of copyLinkTargets) {
    const button = page.locator(`[data-testid="copy-clickable-link"][data-copy-url="${target}"]`);
    const title = await button.getAttribute('data-copy-title');
    assert.ok(title, 'copy action includes the configured pharmacy title');
    await button.click();
    await page.waitForFunction(() => window.__pmClipboardPayload !== null);
    const payload = await page.evaluate(() => {
      const clipboard = window.__pmClipboardPayload;
      const anchor = new DOMParser().parseFromString(clipboard.html, 'text/html').querySelector('a');
      return { plain: clipboard.plain, href: anchor?.href, title: anchor?.textContent };
    });
    assert.equal(payload.plain, target, 'clipboard plain-text value is the complete address for the clicked action');
    assert.equal(payload.href, new URL(target).href, 'clipboard rich content links to the clicked address');
    assert.equal(payload.title, title, 'clipboard rich link uses the configured pharmacy title');
    await page.evaluate(() => { window.__pmClipboardPayload = null; });
  }
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => { window.__pmClipboardPayload = text; } },
    });
  });
  for (const target of copyLinkTargets) {
    await page.locator(`[data-testid="copy-clickable-link"][data-copy-url="${target}"]`).click();
    await page.waitForFunction(() => window.__pmClipboardPayload !== null);
    assert.equal(await page.evaluate(() => window.__pmClipboardPayload), target, 'plain-text-only fallback copies the clicked address');
    await page.evaluate(() => { window.__pmClipboardPayload = null; });
  }
  console.log('PASS production UI: Network has direct rich-copy actions for local and Tailscale URLs with matching plain-text fallbacks.');
  const tailscaleRefresh = page.getByRole('heading', { name: 'Tailscale VPN' }).locator('xpath=../../..').getByRole('button', { name: 'Refresh Tailscale status', exact: true });
  await page.getByText('Connected', { exact: true }).waitFor();
  await page.getByText(/To sign out, use the official Tailscale client on the main computer, then return here and select Refresh/).waitFor();
  const tailscaleAccountLink = page.getByRole('link', { name: 'Open Tailscale sign-in / account page' });
  assert.equal(await tailscaleAccountLink.getAttribute('href'), 'https://login.tailscale.com/admin/machines');
  await page.getByText(/it does not sign this Windows computer into Tailscale/).waitFor();
  await page.getByRole('button', { name: 'Test VPN link', exact: true }).waitFor();
  for (const label of ['Switch Tailscale account', 'Sign out of Tailscale', 'Connect', 'Sign in to Tailscale']) {
    assert.equal(await page.getByRole('button', { name: label, exact: true }).count(), 0, `${label} is not offered by Pharmacy Manager`);
  }
  tailscaleStatusDelayMs = 400;
  await tailscaleRefresh.click();
  const refreshingButton = page.getByRole('button', { name: 'Refreshing Tailscale status', exact: true });
  await refreshingButton.waitFor();
  assert.equal(await refreshingButton.isDisabled(), true, 'manual refresh shows progress and prevents duplicate requests');
  await page.getByRole('status').filter({ hasText: 'Refreshing Tailscale status…' }).waitFor();
  await page.getByRole('status').filter({ hasText: 'Tailscale status refreshed.' }).waitFor();
  assert.deepEqual(tailscaleMutationRequests, [], 'status refresh does not invoke Tailscale account/configuration mutation endpoints');
  tailscaleUiState = 'NeedsLogin';
  await page.getByRole('button', { name: 'Refresh Tailscale status', exact: true }).click();
  await page.getByText('This computer (PHARMACY-PC) is not signed in to Tailscale. Use the official Tailscale client on the main computer to sign in, then click Refresh.', { exact: true }).waitFor();
  await page.getByRole('status').filter({ hasText: 'Tailscale status refreshed.' }).waitFor();
  tailscaleUiState = 'Running';
  await page.getByRole('button', { name: 'Refresh Tailscale status', exact: true }).click();
  await page.getByText('Connected', { exact: true }).waitFor();
  failNextTailscaleStatus = true;
  await page.getByRole('button', { name: 'Refresh Tailscale status', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await page.getByRole('status').filter({ hasText: 'Could not refresh Tailscale status.' }).waitFor();
  await page.getByRole('button', { name: 'Refresh Tailscale status', exact: true }).waitFor();
  console.log('PASS production UI: status and peer diagnostics remain available while all account/configuration mutations are delegated to the official client.');

  tailscaleClientKind = 'tailscale';
  await page.getByRole('button', { name: 'Refresh Tailscale status', exact: true }).click();
  await page.getByText(/Changing its account in the official client can disconnect this page/).waitFor();
  tailscaleClientKind = 'this-computer';
  tailscaleUiState = 'DetectionFailed';
  await page.getByRole('button', { name: 'Refresh Tailscale status', exact: true }).click();
  await page.getByText(/Do not reinstall based only on this check/).waitFor();
  assert.equal(await page.getByText('Tailscale is not installed on this computer (PHARMACY-PC).', { exact: true }).count(), 0, 'an inconclusive probe never presents the uninstalled message');
  await page.getByText('Diagnostic details', { exact: true }).waitFor();
  tailscaleUiState = 'CliUnavailable';
  await page.getByRole('button', { name: 'Refresh Tailscale status', exact: true }).click();
  await page.getByText(/This status probe cannot confirm the tailnet while the CLI is unavailable/).waitFor();
  tailscaleUiState = 'NotInstalled';
  await page.getByRole('button', { name: 'Refresh Tailscale status', exact: true }).click();
  await page.getByRole('link', { name: 'Download Tailscale' }).waitFor();
  assert.deepEqual(tailscaleMutationRequests, [], 'uncertain, unavailable, and absent status states never trigger an account mutation');
  console.log('PASS production UI: status states are differentiated, remote-session risk is explained, and no UI route mutates Tailscale.');

  await api(apiBase, '/api/rpc', {
    name: 'admin_create_staff',
    args: { p_email: 'ui-limited-admin@example.test', p_password: 'ui-limited-password', p_full_name: 'UI Limited Admin', p_role: 'admin' },
  }, authHeaders);
  const limitedAdmin = (await query('profiles')).find((candidate) => candidate.username === 'ui-limited-admin');
  assert.ok(limitedAdmin?.id, 'a non-main administrator was created for access testing');
  const limitedBeforeEditLogin = await api(apiBase, '/api/auth/signin', { username: 'ui-limited-admin', password: 'ui-limited-password' });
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
  await page.getByRole('button', { name: 'Admin Controls', exact: true }).click();
  await page.getByRole('tab', { name: 'Staff & access', exact: true }).click();
  const limitedAdminRow = page.getByRole('row').filter({ hasText: 'ui-limited-admin@example.test' });
  await limitedAdminRow.getByRole('button', { name: 'Edit account for UI Limited Admin' }).waitFor();
  assert.equal(await limitedAdminRow.getByRole('button', { name: 'Edit account for UI Limited Admin' }).count(), 1, 'administrator row has one account edit action');
  assert.equal(await limitedAdminRow.getByRole('button', { name: 'Edit login details for UI Limited Admin' }).count(), 0, 'administrator row does not show a duplicate login edit action');
  assert.equal(await limitedAdminRow.getByTitle('Reset password').count(), 1, 'separate password reset action remains');
  assert.equal(await limitedAdminRow.getByRole('button', { name: 'Delete account for UI Limited Admin' }).count(), 1, 'separate permanent account-delete action is available');
  await limitedAdminRow.getByRole('button', { name: 'Edit account for UI Limited Admin' }).click();
  const adminAccountDialog = page.getByRole('dialog', { name: 'Edit account - UI Limited Admin' });
  await adminAccountDialog.getByLabel('Full name').fill('UI Limited Admin Updated');
  await adminAccountDialog.getByLabel('Sign-in username').fill('ui-limited-updated');
  await adminAccountDialog.getByLabel('Email address').fill('ui-limited-updated@example.test');
  await adminAccountDialog.getByLabel('New password (optional)').fill('ui-limited-password-2');
  await adminAccountDialog.getByLabel('Confirm new password').fill('mismatch');
  await adminAccountDialog.getByRole('button', { name: 'Save account', exact: true }).click();
  await page.locator('.pm-toast').filter({ hasText: 'The two new passwords do not match.' }).waitFor();
  await adminAccountDialog.getByLabel('Confirm new password').fill('ui-limited-password-2');
  await adminAccountDialog.getByRole('button', { name: 'Save account', exact: true }).click();
  await page.locator('.pm-toast').filter({ hasText: 'Account updated for UI Limited Admin Updated; existing sessions were signed out.' }).waitFor();
  const revokedLimitedResponse = await fetch(`${apiBase}/api/auth/session`, { headers: {
    'X-Pharmacy-Device-ID': DEVICE_ID,
    'X-Pharmacy-User-ID': limitedBeforeEditLogin.user.id,
    'X-Pharmacy-Session': limitedBeforeEditLogin.token,
    'X-Pharmacy-Tab-ID': TAB_ID,
  } });
  const revokedLimitedSession = await revokedLimitedResponse.json().catch(() => ({}));
  assert.notEqual(revokedLimitedSession.user?.id, limitedAdmin.id, 'editing a password revokes the target’s earlier session');
  const updatedLimitedAdmin = (await query('profiles')).find((candidate) => candidate.id === limitedAdmin.id);
  assert.equal(updatedLimitedAdmin.full_name, 'UI Limited Admin Updated', 'main administrator can change another administrator name');
  assert.equal(updatedLimitedAdmin.username, 'ui-limited-updated', 'combined edit action can change the administrator username');
  assert.equal(updatedLimitedAdmin.email, 'ui-limited-updated@example.test', 'main administrator can change another administrator email');
  assert.equal(updatedLimitedAdmin.active, true, 'cross-account editing preserves active status');
  const limitedLogin = await api(apiBase, '/api/auth/signin', { username: 'ui-limited-updated', password: 'ui-limited-password-2' });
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
  await adminPage.getByPlaceholder('3-30 letters, numbers, . _ -').fill('ui-limited-updated');
  await adminPage.getByPlaceholder('Enter your account password').fill('ui-limited-password-2');
  await adminPage.getByRole('button', { name: 'Sign in' }).click();
  await adminPage.getByRole('button', { name: 'Admin Controls', exact: true }).waitFor();
  await adminPage.locator('[data-account-menu] > button').click();
  await adminPage.getByRole('button', { name: 'Edit my account', exact: true }).click();
  const selfAccountDialog = adminPage.getByRole('dialog', { name: 'Edit my administrator account' });
  await selfAccountDialog.getByLabel('Full name').fill('UI Limited Self');
  await selfAccountDialog.getByLabel('Sign-in username').fill('ui-limited-self');
  await selfAccountDialog.getByLabel('Email address').fill('ui-limited-self@example.test');
  await selfAccountDialog.getByLabel('Current password (required for username/email/password changes)').fill('ui-limited-password-2');
  await selfAccountDialog.getByLabel('New password (optional)').fill('ui-limited-self-password');
  await selfAccountDialog.getByLabel('Confirm new password').fill('mismatch');
  await selfAccountDialog.getByRole('button', { name: 'Save account', exact: true }).click();
  await selfAccountDialog.getByRole('alert').filter({ hasText: 'The two new passwords do not match.' }).waitFor();
  await selfAccountDialog.getByLabel('Confirm new password').fill('ui-limited-self-password');
  await selfAccountDialog.getByRole('button', { name: 'Save account', exact: true }).click();
  await adminPage.locator('.pm-toast').filter({ hasText: 'Your administrator account was updated.' }).waitFor();
  const selfUpdatedAdmin = (await query('profiles')).find((candidate) => candidate.id === limitedLogin.user.id);
  assert.equal(selfUpdatedAdmin.full_name, 'UI Limited Self', 'administrator can edit own name through account menu');
  assert.equal(selfUpdatedAdmin.username, 'ui-limited-self', 'administrator can edit own username with current-password confirmation');
  assert.equal(selfUpdatedAdmin.email, 'ui-limited-self@example.test', 'administrator can edit own email through account menu');
  assert.equal(selfUpdatedAdmin.active, true, 'self account editing preserves active status');
  const survivingSelfSession = await api(apiBase, '/api/auth/session', undefined, limitedHeaders);
  assert.equal(survivingSelfSession.user?.id, limitedLogin.user.id, 'self password change preserves the current session');
  assert.ok((await api(apiBase, '/api/auth/signin', { username: 'ui-limited-self', password: 'ui-limited-self-password' })).token, 'new self-updated username and password are accepted');
  await api(apiBase, '/api/rpc', {
    name: 'admin_create_staff',
    args: { p_email: 'ui-samuel-admin@example.test', p_username: 'ui-samuel-admin', p_password: 'ui-samuel-password', p_full_name: 'Samuel', p_role: 'admin' },
  }, authHeaders);
  await api(apiBase, '/api/rpc', {
    name: 'admin_create_staff',
    args: { p_email: 'ui-keyboard-status@example.test', p_username: 'ui-keyboard-status', p_password: 'ui-keyboard-password', p_full_name: 'Keyboard Status User', p_role: 'dispenser' },
  }, authHeaders);
  console.log('PASS production UI/API: admins can edit their own username, name, email and confirmed password; cross-account password changes revoke target sessions.');
  await adminPage.getByRole('button', { name: 'Admin Controls', exact: true }).click();
  await adminPage.getByRole('tab', { name: 'Staff & access', exact: true }).click();
  await adminPage.getByText(/Click an unlocked status to activate or deactivate that account/).waitFor();
  const selfAdminRow = adminPage.getByRole('row').filter({ hasText: 'ui-limited-self@example.test' });
  assert.equal(await selfAdminRow.getByRole('button', { name: 'Edit account for UI Limited Self' }).count(), 1, 'Sam’s own account row shows the self-edit action');
  assert.equal(await selfAdminRow.getByRole('button', { name: 'Change password for UI Limited Self' }).count(), 1, 'Sam’s own account row shows the self-password action');
  assert.equal(await selfAdminRow.getByRole('button', { name: 'Delete account for UI Limited Self' }).count(), 1, 'self account can still be deleted from its sign-in credentials');
  await selfAdminRow.getByRole('button', { name: 'Edit account for UI Limited Self' }).click();
  const selfRowEditor = adminPage.getByRole('dialog', { name: 'Edit my administrator account' });
  await selfRowEditor.getByLabel('Full name').fill('UI Limited Self Row');
  await selfRowEditor.getByRole('button', { name: 'Save account', exact: true }).click();
  await adminPage.locator('.pm-toast').filter({ hasText: 'Your administrator account was updated.' }).waitFor();
  assert.equal((await query('profiles')).find((candidate) => candidate.id === limitedLogin.user.id)?.full_name, 'UI Limited Self Row', 'self pencil uses the re-authenticated own-account flow');
  await selfAdminRow.getByRole('button', { name: 'Change password for UI Limited Self Row' }).click();
  await adminPage.getByRole('dialog', { name: 'Change my password' }).getByLabel('Current password').fill('ui-limited-self-password');
  await adminPage.getByRole('dialog', { name: 'Change my password' }).getByRole('button', { name: 'Continue', exact: true }).click();
  await adminPage.getByRole('dialog', { name: 'New password' }).getByLabel('New password').fill('ui-limited-row-password');
  await adminPage.getByRole('dialog', { name: 'New password' }).getByRole('button', { name: 'Continue', exact: true }).click();
  await adminPage.getByRole('dialog', { name: 'Confirm new password' }).getByLabel('Confirm new password').fill('ui-limited-row-password');
  await adminPage.getByRole('dialog', { name: 'Confirm new password' }).getByRole('button', { name: 'Change password', exact: true }).click();
  await adminPage.locator('.pm-toast').filter({ hasText: 'Your password has been changed.' }).waitFor();
  assert.ok((await api(apiBase, '/api/auth/signin', { username: 'ui-limited-self', password: 'ui-limited-row-password' })).token, 'self key action changes the password through the current-password flow');
  const samuelRow = adminPage.getByRole('row').filter({ hasText: 'Samuel' });
  await samuelRow.getByRole('button', { name: 'Edit account for Samuel' }).waitFor();
  assert.equal(await samuelRow.getByRole('button', { name: 'Edit account for Samuel' }).count(), 1, 'Samuel’s existing edit action is unchanged');
  assert.equal(await samuelRow.getByRole('button', { name: 'Reset password for Samuel' }).count(), 1, 'Samuel’s existing password action is unchanged');
  assert.equal(await samuelRow.getByRole('button', { name: 'Delete account for Samuel' }).count(), 1, 'Samuel has a permanent account-delete action');
  await page.getByRole('button', { name: 'Admin Controls', exact: true }).click();
  await page.getByRole('tab', { name: 'Staff & access', exact: true }).click();
  const statusRow = page.getByRole('row').filter({ hasText: 'ui-keyboard-status@example.test' });
  await statusRow.getByRole('button', { name: 'Active. Click to deactivate Keyboard Status User' }).click();
  await statusRow.getByRole('button', { name: 'Deactivated. Click to activate Keyboard Status User' }).waitFor();
  await statusRow.getByRole('button', { name: 'Deactivated. Click to activate Keyboard Status User' }).click();
  await statusRow.getByRole('button', { name: 'Active. Click to deactivate Keyboard Status User' }).waitFor();
  await samuelRow.getByRole('button', { name: 'Delete account for Samuel' }).click();
  const deleteSamuelDialog = adminPage.getByRole('dialog', { name: "Delete Samuel's account?" });
  await deleteSamuelDialog.waitFor();
  await deleteSamuelDialog.getByRole('button', { name: 'Delete account', exact: true }).click();
  await samuelRow.waitFor({ state: 'detached' });
  const deletedSamuel = (await query('profiles')).find((candidate) => candidate.id !== undefined && candidate.email === 'ui-samuel-admin@example.test');
  assert.ok(deletedSamuel?.deleted_at && deletedSamuel.active === false, 'deleted account disappears from the staff list while its inactive audit profile is retained');
  await assert.rejects(
    api(apiBase, '/api/auth/signin', { username: 'ui-samuel-admin', password: 'ui-samuel-password' }),
    /Username or password is incorrect/,
    'deleted credentials can no longer sign in',
  );
  const mainAdminRow = adminPage.getByRole('row').filter({ hasText: 'ui-test-owner@example.test' });
  assert.equal(await mainAdminRow.locator('td').last().getByRole('button').count(), 0, 'Main Admin row has no account actions for Sam');
  assert.equal(await mainAdminRow.getByRole('button', { name: 'Edit account for UI Test Owner' }).count(), 0, 'Sam cannot edit Main Admin account details');
  assert.equal(await mainAdminRow.getByRole('button', { name: 'Delete account for UI Test Owner' }).count(), 0, 'Main Admin has no delete action');
  assert.equal(await mainAdminRow.getByRole('button', { name: /Reset password for/ }).count(), 0, 'Sam cannot reset Main Admin password');
  const blockedMainEdit = await api(apiBase, '/api/rpc', {
    name: 'admin_update_admin_account',
    args: { p_user_id: login.user.id, p_full_name: 'UI Test Owner Changed', p_email: 'ui-test-owner-changed@example.test', p_username: 'ui-test-owner-changed', p_new_password: 'ui-test-new-password', p_confirm_password: 'ui-test-new-password' },
  }, limitedHeaders);
  assert.match(blockedMainEdit.error?.message || '', /only the main administrator/i, 'backend rejects direct non-owner Main Admin credential edits');
  const blockedMainReset = await api(apiBase, '/api/rpc', {
    name: 'admin_reset_password',
    args: { p_user_id: login.user.id, p_password: 'ui-test-new-password', p_confirm_password: 'ui-test-new-password' },
  }, limitedHeaders);
  assert.match(blockedMainReset.error?.message || '', /only the main administrator/i, 'backend rejects direct non-owner Main Admin password resets');
  const mainDeleteResponse = await fetch(`${apiBase}/api/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Pharmacy-Device-ID': DEVICE_ID, ...limitedHeaders },
    body: JSON.stringify({ name: 'admin_delete_user', args: { p_user_id: login.user.id } }),
  });
  const mainDeleteResult = await mainDeleteResponse.json().catch(() => ({}));
  assert.equal(mainDeleteResponse.status, 200, 'RPC responds with a structured result for a rejected Main Admin deactivation');
  const mainDeleteError = typeof mainDeleteResult.error === 'string' ? mainDeleteResult.error : mainDeleteResult.error?.message || '';
  assert.match(mainDeleteError, /main administrator account cannot be deleted/i, 'backend rejects Main Admin deactivation regardless of administrator caller');
  const mainProfileAfterDeniedActions = (await query('profiles')).find((candidate) => candidate.id === login.user.id);
  assert.equal(mainProfileAfterDeniedActions.full_name, 'UI Test Owner', 'denied non-owner actions leave Main Admin name unchanged');
  assert.equal(mainProfileAfterDeniedActions.username, 'ui-test-owner', 'denied non-owner actions leave Main Admin username unchanged');
  assert.equal(mainProfileAfterDeniedActions.email, 'ui-test-owner@example.test', 'denied non-owner actions leave Main Admin email unchanged');
  await adminPage.getByRole('tab', { name: 'Network & VPN', exact: true }).click();
  assert.equal(await adminPage.getByRole('tab', { name: 'Main Administrator Only', exact: true }).count(), 0, 'non-main administrator cannot see the main-administrator controls tab');
  assert.equal(await adminPage.getByRole('tab', { name: 'Business', exact: true }).count(), 0, 'business settings remain hidden when the administrator lacks that permission');
  await adminPage.getByText(/To sign out, use the official Tailscale client on the main computer, then return here and select Refresh/).waitFor();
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
