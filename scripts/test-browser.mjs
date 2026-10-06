import { chromium } from '@playwright/test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});
await page.goto('http://127.0.0.1:5173');
await page.getByRole('button', { name: 'Enter demo workspace' }).click();
await page.getByRole('heading', { name: 'Operations overview' }).waitFor();
await page.locator('.recharts-pie-sector').first().waitFor();
await page.screenshot({ path: 'tests/dashboard-desktop.png', animations: 'disabled' });
for (const [path, title] of [
  ['/assets', 'Assets'],
  ['/maintenance/requests', 'Maintenance Requests'],
  ['/maintenance/work-orders', 'Work Orders'],
  ['/inventory', 'Spare Parts'],
  ['/software', 'Software'],
  ['/licenses', 'Licenses'],
  ['/contracts', 'Contracts'],
  ['/depreciation', 'Depreciation'],
  ['/reports', 'Report center'],
  ['/admin/roles', 'Roles & Permissions'],
  ['/maintenance/calendar', 'Maintenance calendar'],
  ['/notifications', 'Notification center'],
  ['/warranty', 'Warranty overview'],
  ['/it-assets', 'IT Assets'],
  ['/inventory/low-stock', 'Low Stock'],
  ['/maintenance/history', 'Maintenance History'],
]) {
  await page.evaluate((path) => window.history.pushState({}, '', path), path);
  await page.evaluate(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
  console.log('PASS route', path);
}
await page.evaluate(() => {
  window.history.pushState({}, '', '/assets');
  window.dispatchEvent(new PopStateEvent('popstate'));
});
await page.getByRole('button', { name: 'New asset', exact: true }).click();
const dialog = page.getByRole('dialog');
await dialog.getByLabel('Asset name', { exact: false }).fill('Browser test laptop');
await dialog.getByRole('button', { name: 'Save asset', exact: true }).click();
await dialog.waitFor({ state: 'hidden' });
await page.getByRole('textbox', { name: 'Search records' }).fill('Browser test laptop');
await page.getByRole('link', { name: /AST-/ }).first().click();
await page.getByRole('heading', { name: 'Browser test laptop' }).waitFor();
console.log('PASS create and asset detail');
await page.getByRole('button', { name: 'Assign / return' }).click();
await page
  .getByRole('dialog')
  .getByRole('combobox', { name: 'Employee', exact: true })
  .selectOption('emp-0');
await page
  .getByRole('dialog')
  .getByRole('button', { name: /Save asset assignment/ })
  .click();
await page
  .getByRole('dialog', { name: 'Confirm workflow action' })
  .getByRole('button', { name: 'Confirm', exact: true })
  .click();
await page.getByText('Record saved', { exact: true }).last().waitFor();
console.log('PASS assignment workflow');
const assetPath = new URL(page.url()).pathname;
async function navigate(path) {
  await page.evaluate((path) => {
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}
await page.locator('.qr-label img').waitFor();
assert.match(await page.locator('.qr-label img').getAttribute('src'), /^data:image\/png/);
console.log('PASS QR generation');
await navigate('/asset-import');
await page.locator('input[type=file]').setInputFiles({
  name: 'assets.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from('code,name,status\nIMPORT-001,Imported camera,active\nIMPORT-002,,active\n'),
});
await page.getByRole('button', { name: 'Validate 2 rows' }).click();
await page.getByRole('button', { name: 'Import valid rows', exact: true }).click();
await page.getByText(/1 imported · 0 failed · 1 skipped/).waitFor();
console.log('PASS import valid row and retain invalid row errors');
await navigate('/assets');
await page.getByRole('textbox', { name: 'Search records' }).fill('Imported camera');
await page.getByRole('link', { name: 'IMPORT-001', exact: true }).waitFor();
const downloadPromise = page.waitForEvent('download');
await page.getByRole('button', { name: 'Export', exact: true }).click();
const download = await downloadPromise;
const workbook = XLSX.read(await fs.promises.readFile(await download.path()), { type: 'buffer' });
const exported = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]]);
assert.equal(exported.length, 1);
assert.equal(exported[0].name, 'Imported camera');
console.log('PASS filtered Excel export contains the expected data');
await navigate('/maintenance/requests/new');
await page
  .getByRole('dialog')
  .getByRole('combobox', { name: 'Asset', exact: true })
  .selectOption('asset-1');
await page
  .getByRole('dialog')
  .getByLabel('Problem description')
  .fill('Browser workflow: conveyor inspection');
await page
  .getByRole('dialog')
  .getByRole('button', { name: 'Save maintenance request', exact: true })
  .click();
await page.getByRole('dialog').waitFor({ state: 'hidden' });
await page
  .locator('tbody tr')
  .filter({ hasText: 'Browser workflow: conveyor inspection' })
  .getByRole('link')
  .first()
  .click();
await page.getByRole('button', { name: 'Create work order' }).click();
await page
  .getByRole('dialog')
  .getByRole('combobox', { name: 'Technician', exact: true })
  .selectOption('tech-1');
await page
  .getByRole('dialog')
  .getByRole('button', { name: 'Save work order', exact: true })
  .click();
await page.getByRole('dialog').waitFor({ state: 'hidden' });
await navigate('/maintenance/work-orders');
await page.locator('tbody tr').first().getByRole('link').first().click();
for (const status of ['In Progress', 'Completed', 'Verified', 'Closed']) {
  await page
    .locator('.page-header')
    .getByRole('button', { name: 'Edit record', exact: true })
    .click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Status').selectOption(status);
  if (status === 'Completed') {
    assert.notEqual(await form.getByLabel('Start time', { exact: true }).inputValue(), '');
    await form
      .getByLabel('Repair details', { exact: true })
      .fill('Inspected and repaired the conveyor belt');
  }
  await form.getByRole('button', { name: 'Save work order', exact: true }).click();
  if (status === 'Closed')
    await page
      .getByRole('dialog', { name: 'Confirm workflow action' })
      .getByRole('button', { name: 'Confirm', exact: true })
      .click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.locator('.section-heading .badge').filter({ hasText: status }).waitFor();
}
console.log('PASS maintenance request through work-order completion, verification, and closure');
await navigate('/inventory/transactions/new');
await page
  .getByRole('dialog')
  .getByRole('combobox', { name: 'Spare part', exact: true })
  .selectOption('part-1');
await page.getByRole('dialog').getByLabel('Transaction').selectOption('Issue');
await page.getByRole('dialog').getByLabel('Quantity (adjustment may be negative)').fill('99');
await page.getByRole('dialog').getByLabel('Reason').fill('Browser stock validation');
await page
  .getByRole('dialog')
  .getByRole('button', { name: 'Save stock transaction', exact: true })
  .click();
await page
  .getByRole('dialog', { name: 'Confirm operational change' })
  .getByRole('button', { name: 'Confirm', exact: true })
  .click();
await page
  .getByText('Insufficient stock. Receive stock before issuing parts.', { exact: true })
  .waitFor();
await page
  .getByRole('dialog', { name: 'Confirm operational change' })
  .getByRole('button', { name: 'Cancel', exact: true })
  .click();
await page.getByRole('dialog').getByLabel('Quantity (adjustment may be negative)').fill('1');
await page
  .getByRole('dialog')
  .getByRole('button', { name: 'Save stock transaction', exact: true })
  .click();
await page
  .getByRole('dialog', { name: 'Confirm operational change' })
  .getByRole('button', { name: 'Confirm', exact: true })
  .click();
await page.getByRole('dialog').waitFor({ state: 'hidden' });
await navigate('/inventory/part-1');
await page.getByRole('heading', { name: 'Printer feed roller kit', exact: true }).waitFor();
assert.equal(
  await page.getByText('Current quantity', { exact: true }).locator('..').locator('dd').innerText(),
  '1',
);
console.log('PASS stock overdraw rejection and valid issue');
await navigate('/disposals/new');
await page
  .getByRole('dialog')
  .getByRole('combobox', { name: 'Asset', exact: true })
  .selectOption(assetPath.split('/').pop());
await page
  .getByRole('dialog')
  .getByLabel('Disposal date')
  .fill(new Date().toISOString().slice(0, 10));
await page.getByRole('dialog').getByLabel('Method').selectOption('scrap');
await page.getByRole('dialog').getByLabel('Reason').fill('Browser approval verification');
await page
  .getByRole('dialog')
  .getByRole('button', { name: 'Save asset disposal', exact: true })
  .click();
await page
  .getByRole('dialog', { name: 'Confirm operational change' })
  .getByRole('button', { name: 'Confirm', exact: true })
  .click();
await page.getByRole('dialog').waitFor({ state: 'hidden' });
await page
  .locator('tbody tr')
  .filter({ hasText: 'Browser approval verification' })
  .getByRole('link')
  .first()
  .click();
await page.getByRole('button', { name: 'Approve disposal', exact: true }).click();
await page
  .getByRole('dialog', { name: 'Approve asset disposal?' })
  .getByRole('button', { name: 'Confirm', exact: true })
  .click();
await page.getByRole('dialog').waitFor({ state: 'hidden' });
await page.getByText('Disposal approved', { exact: true }).waitFor();
console.log('PASS disposal request and approval');
await navigate(assetPath);
await page.getByRole('heading', { name: 'Browser test laptop', exact: true }).waitFor();
await page.setViewportSize({ width: 390, height: 844 });
await page.locator('[data-sonner-toast]').last().waitFor({ state: 'hidden' });
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
await page.screenshot({ path: 'tests/asset-mobile.png', animations: 'disabled' });
await page.getByRole('button', { name: 'Open navigation' }).click();
await page.getByRole('link', { name: 'Overview dashboard' }).click();
await page.getByRole('heading', { name: 'Operations overview' }).waitFor();
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
await page.screenshot({ path: 'tests/dashboard-mobile.png', animations: 'disabled' });
console.log('PASS mobile navigation');
fs.writeFileSync('tests/browser-errors.json', JSON.stringify(errors, null, 2));
if (errors.length) throw new Error(errors.join('\n'));
await browser.close();
console.log('Browser smoke checks passed');
