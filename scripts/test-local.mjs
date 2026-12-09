import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const tempRoot = path.resolve(os.tmpdir());
const profile = await fs.promises.mkdtemp(path.join(tempRoot, 'cm-asset-360-local-test-'));
const options = {
  headless: true,
  channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined),
  viewport: { width: 1440, height: 1000 },
};
let context;
const errors = [];
const base = process.env.LOCAL_TEST_URL ?? 'http://127.0.0.1:5173';
async function disableSecureApis(context) {
  if (process.env.LOCAL_TEST_NO_LOCKS === '1')
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined });
      Object.defineProperty(Crypto.prototype, 'randomUUID', { value: undefined });
    });
}
function monitor(page) {
  page.on('pageerror', (e) => errors.push(e.message));
}
async function enter(page) {
  await page.goto(base);
  await page.getByRole('button', { name: 'เข้าสู่ระบบทดลอง' }).click();
  await page.getByRole('heading', { name: 'ภาพรวมการดำเนินงาน' }).waitFor();
}
async function navigate(page, pathname) {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, pathname);
}
async function addAsset(page, name) {
  await navigate(page, '/assets/new');
  const form = page.getByRole('dialog');
  await form.getByLabel('ชื่อทรัพย์สิน').fill(name);
  await form.getByRole('button', { name: 'บันทึกทรัพย์สิน', exact: true }).click();
  await form.waitFor({ state: 'hidden' });
}
async function backup(page) {
  await navigate(page, '/local-data');
  await page.getByRole('heading', { name: 'ข้อมูลบนเครื่องและการสำรอง' }).waitFor();
  const promise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'สำรองข้อมูลทั้งหมด' }).click();
  return JSON.parse(await fs.promises.readFile(await (await promise).path(), 'utf8'));
}
try {
  context = await chromium.launchPersistentContext(profile, options);
  await disableSecureApis(context);
  let page = context.pages()[0];
  monitor(page);
  await enter(page);
  await addAsset(page, 'ทรัพย์สินทดสอบเปิดใหม่');
  await page.getByRole('textbox', { name: 'ค้นหารายการ' }).fill('ทรัพย์สินทดสอบเปิดใหม่');
  await page.getByRole('link', { name: /AST-/ }).first().click();
  const assetPath = new URL(page.url()).pathname;
  await page.getByRole('tab', { name: 'ไฟล์แนบ', exact: true }).click();
  await page.getByLabel('แนบไฟล์', { exact: true }).setInputFiles({
    name: 'บันทึกทดสอบ.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('ไฟล์แนบภาษาไทยที่ต้องอยู่หลังเปิดใหม่'),
  });
  await page.getByRole('button', { name: 'บันทึกทดสอบ.txt', exact: true }).waitFor();
  await context.close();
  context = await chromium.launchPersistentContext(profile, options);
  await disableSecureApis(context);
  page = context.pages()[0];
  monitor(page);
  await enter(page);
  await navigate(page, assetPath);
  await page.getByRole('heading', { name: 'ทรัพย์สินทดสอบเปิดใหม่', exact: true }).waitFor();
  await page.getByRole('tab', { name: 'ไฟล์แนบ', exact: true }).click();
  await page.getByRole('button', { name: 'บันทึกทดสอบ.txt', exact: true }).waitFor();
  console.log('PASS data and attachments survive a full browser restart');
  const other = await context.newPage();
  monitor(other);
  await enter(other);
  await Promise.all([
    addAsset(page, 'สร้างพร้อมกันแท็บ A'),
    addAsset(other, 'สร้างพร้อมกันแท็บ B'),
  ]);
  let snapshot = await backup(page);
  const parallel = snapshot.tables.assets.filter((r) =>
    String(r.name).startsWith('สร้างพร้อมกันแท็บ'),
  );
  assert.equal(parallel.length, 2);
  assert.notEqual(parallel[0].code, parallel[1].code);
  const file = snapshot.tables.attachments[0];
  assert.match(file.path, /^data:text\/plain;base64,/);
  assert.equal(
    Buffer.from(file.path.split(',')[1], 'base64').toString(),
    'ไฟล์แนบภาษาไทยที่ต้องอยู่หลังเปิดใหม่',
  );
  console.log('PASS concurrent tab writes retain both records and durable attachment bytes');
  await other.close();
  await page.getByLabel('ไฟล์สำรองข้อมูล').setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"format":"cm-asset-360-local","version":1,"tables":{}}'),
  });
  await page
    .getByText('ไฟล์สำรองไม่ถูกต้องหรือเป็นเวอร์ชันที่ไม่รองรับ', { exact: true })
    .waitFor();
  assert.equal((await backup(page)).tables.assets.length, snapshot.tables.assets.length);
  console.log('PASS invalid backups do not replace existing data');
  await addAsset(page, 'หลังสำรองข้อมูล');
  await navigate(page, '/local-data');
  await page.getByLabel('ไฟล์สำรองข้อมูล').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(snapshot)),
  });
  const automaticBackup = page.waitForEvent('download');
  await page
    .getByRole('dialog', { name: 'ยืนยันกู้คืนข้อมูล?' })
    .getByRole('button', { name: 'ยืนยัน', exact: true })
    .click();
  await automaticBackup;
  await page.getByText('กู้คืนข้อมูลแล้ว', { exact: true }).waitFor();
  snapshot = await backup(page);
  assert.equal(
    snapshot.tables.assets.some((r) => r.name === 'หลังสำรองข้อมูล'),
    false,
  );
  assert.equal(snapshot.tables.attachments[0].path, file.path);
  console.log('PASS backup restore includes files and automatically backs up prior data');
  await navigate(page, '/assets/new');
  await page.getByRole('dialog').getByLabel('ชื่อทรัพย์สิน').fill('ต้องไม่บันทึกเมื่อพื้นที่เต็ม');
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      IDBObjectStore.prototype.put = put;
      throw new DOMException('Simulated full disk', 'QuotaExceededError');
    };
  });
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'บันทึกทรัพย์สิน', exact: true })
    .click();
  await page
    .getByText('บันทึกข้อมูลไม่สำเร็จ พื้นที่เก็บข้อมูลอาจเต็ม ข้อมูลเดิมยังคงอยู่ กรุณาสำรองข้อมูลแล้วตรวจสอบพื้นที่ว่าง', {
      exact: true,
    })
    .waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'ยกเลิก', exact: true }).click();
  const unchanged = await backup(page);
  assert.equal(unchanged.tables.assets.length, snapshot.tables.assets.length);
  assert.equal(unchanged.tables.audit_logs.length, snapshot.tables.audit_logs.length);
  console.log('PASS failed durable writes leave both records and audit history unchanged');
  await page.getByRole('button', { name: 'รีเซ็ตข้อมูลทดลอง', exact: true }).click();
  const resetBackup = page.waitForEvent('download');
  await page
    .getByRole('dialog', { name: 'ยืนยันรีเซ็ตข้อมูลทดลอง?' })
    .getByRole('button', { name: 'ยืนยัน', exact: true })
    .click();
  await resetBackup;
  await page.getByText('รีเซ็ตข้อมูลทดลองแล้ว', { exact: true }).waitFor();
  const reset = await backup(page);
  assert.equal(reset.tables.assets.length, 12);
  assert.equal(reset.tables.attachments.length, 0);
  console.log('PASS reset is explicit and returns to sample data');
  // Check cached URLs also load directly through the standalone local server and return after login.
  await page.goto(base + '/local-data');
  await page.getByRole('button', { name: 'เข้าสู่ระบบทดลอง' }).click();
  await page.getByRole('heading', { name: 'ข้อมูลบนเครื่องและการสำรอง' }).waitFor();
  await page.screenshot({ path: 'tests/local-data-desktop.png', animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({ path: 'tests/local-data-mobile.png', animations: 'disabled' });
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('Local persistence checks passed');
} finally {
  await context?.close();
  const resolved = path.resolve(profile);
  if (resolved.startsWith(tempRoot + path.sep + 'cm-asset-360-local-test-'))
    await fs.promises.rm(resolved, { recursive: true, force: true });
}
