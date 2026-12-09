import { chromium } from '@playwright/test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const labels = {
  'In Progress': 'กำลังดำเนินการ',
  Completed: 'ซ่อมเสร็จ',
  Verified: 'ตรวจรับแล้ว',
  Closed: 'ปิดงาน',
};
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});
await page.goto(process.env.LOCAL_TEST_URL ?? 'http://127.0.0.1:5173');
await page.getByRole('button', { name: 'เข้าสู่ระบบทดลอง' }).click();
await page.getByRole('heading', { name: 'ภาพรวมการดำเนินงาน' }).waitFor();
await page.locator('.recharts-pie-sector').first().waitFor();
await page.screenshot({ path: 'tests/dashboard-desktop.png', animations: 'disabled' });
for (const [path, title] of [
  ['/assets', 'ทรัพย์สิน'],
  ['/maintenance/requests', 'รายการแจ้งซ่อม'],
  ['/maintenance/work-orders', 'ใบงานซ่อม'],
  ['/inventory', 'อะไหล่'],
  ['/software', 'ซอฟต์แวร์'],
  ['/licenses', 'สิทธิ์ใช้งานซอฟต์แวร์'],
  ['/contracts', 'สัญญา'],
  ['/depreciation', 'ค่าเสื่อมราคา'],
  ['/reports', 'ศูนย์รายงาน'],
  ['/admin/roles', 'บทบาทและสิทธิ์'],
  ['/maintenance/calendar', 'ปฏิทินซ่อมบำรุง'],
  ['/notifications', 'ศูนย์แจ้งเตือน'],
  ['/warranty', 'ภาพรวมการรับประกัน'],
  ['/it-assets', 'ทรัพย์สินไอที'],
  ['/inventory/low-stock', 'สต็อกต่ำ'],
  ['/maintenance/history', 'ประวัติซ่อมบำรุง'],
  ['/stocktake', 'ตรวจนับทรัพย์สิน (Stocktake)'],
  ['/lan-discovery', 'สแกนเครือข่าย LAN & รับข้อมูลเครื่อง'],
  ['/monitor', 'มอนิเตอร์คอมพิวเตอร์ออนไลน์'],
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
await page.getByRole('button', { name: 'เพิ่มทรัพย์สิน', exact: true }).click();
const dialog = page.getByRole('dialog');
await dialog.getByLabel('ชื่อทรัพย์สิน', { exact: false }).fill('Browser test laptop');
await dialog.getByRole('button', { name: 'บันทึกทรัพย์สิน', exact: true }).click();
await dialog.waitFor({ state: 'hidden' });
await page.getByRole('textbox', { name: 'ค้นหารายการ' }).fill('Browser test laptop');
await page.getByRole('link', { name: /AST-/ }).first().click();
await page.getByRole('heading', { name: 'Browser test laptop' }).waitFor();
console.log('PASS create and asset detail');
await page.getByRole('button', { name: 'มอบหมาย / คืน' }).click();
await page
  .getByRole('dialog')
  .getByRole('combobox', { name: 'พนักงาน', exact: true })
  .selectOption('emp-0');
await page
  .getByRole('dialog')
  .getByRole('button', { name: /บันทึกการมอบหมายทรัพย์สิน/ })
  .click();
await page
  .getByRole('dialog', { name: 'ยืนยันการดำเนินงาน' })
  .getByRole('button', { name: 'ยืนยัน', exact: true })
  .click();
await page.getByText('บันทึกข้อมูลแล้ว', { exact: true }).last().waitFor();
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
await page.getByRole('button', { name: 'ตรวจสอบ 2 แถว' }).click();
await page.getByRole('button', { name: 'นำเข้าแถวที่ถูกต้อง', exact: true }).click();
await page.getByText(/นำเข้าสำเร็จ 1 แถว · ไม่สำเร็จ 0 แถว · ข้าม 1 แถว/).waitFor();
console.log('PASS import valid row and retain invalid row errors');
await navigate('/assets');
await page.getByRole('textbox', { name: 'ค้นหารายการ' }).fill('Imported camera');
await page.getByRole('link', { name: 'IMPORT-001', exact: true }).waitFor();
const downloadPromise = page.waitForEvent('download');
await page.getByRole('button', { name: 'ส่งออก', exact: true }).click();
const download = await downloadPromise;
const workbook = XLSX.read(await fs.promises.readFile(await download.path()), { type: 'buffer' });
const exported = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]]);
assert.equal(exported.length, 1);
assert.equal(exported[0]['ชื่อทรัพย์สิน'], 'Imported camera');
assert.equal(exported[0]['สถานะ'], 'ใช้งานอยู่');
console.log('PASS filtered Excel export contains the expected data');
await navigate('/asset-import');
await page.locator('input[type=file]').setInputFiles({
  name: 'ทรัพย์สิน.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(
    'รหัสทรัพย์สิน,ชื่อทรัพย์สิน,สถานะ\nTH-IMPORT-001,กล้องตัวอย่างภาษาไทย,ใช้งานอยู่\n',
  ),
});
await page.getByRole('button', { name: 'ตรวจสอบ 1 แถว' }).click();
await page.getByRole('button', { name: 'นำเข้าแถวที่ถูกต้อง', exact: true }).click();
await page.getByText(/นำเข้าสำเร็จ 1 แถว · ไม่สำเร็จ 0 แถว · ข้าม 0 แถว/).waitFor();
await navigate('/assets');
await page.getByRole('textbox', { name: 'ค้นหารายการ' }).fill('TH-IMPORT-001');
await page.getByRole('link', { name: 'TH-IMPORT-001', exact: true }).click();
await page
  .locator('.page-header')
  .getByRole('button', { name: 'แก้ไขรายการ', exact: true })
  .click();
assert.equal(await page.getByRole('dialog').getByLabel('สถานะ').inputValue(), 'active');
await page.getByRole('dialog').getByRole('button', { name: 'ยกเลิก', exact: true }).click();
console.log('PASS Thai import headings and statuses preserve stored enum codes');
await navigate('/maintenance/requests/new');
await page
  .getByRole('dialog')
  .getByRole('combobox', { name: 'ทรัพย์สิน', exact: true })
  .selectOption('asset-1');
await page
  .getByRole('dialog')
  .getByLabel('รายละเอียดปัญหา')
  .fill('Browser workflow: conveyor inspection');
await page
  .getByRole('dialog')
  .getByRole('button', { name: 'บันทึกรายการแจ้งซ่อม', exact: true })
  .click();
await page.getByRole('dialog').first().waitFor({ state: 'hidden' });
await page
  .locator('tbody tr')
  .filter({ hasText: 'Browser workflow: conveyor inspection' })
  .getByRole('link')
  .first()
  .click();
await page.getByRole('button', { name: 'สร้างใบงานซ่อม' }).click();
await page
  .getByRole('dialog')
  .getByRole('combobox', { name: 'ช่างซ่อม', exact: true })
  .selectOption('tech-1');
await page
  .getByRole('dialog')
  .getByRole('button', { name: 'บันทึกใบงานซ่อม', exact: true })
  .click();
await page.getByRole('dialog').first().waitFor({ state: 'hidden' });
await navigate('/maintenance/work-orders');
await page.locator('tbody tr').first().getByRole('link').first().click();
for (const status of ['In Progress', 'Completed', 'Verified', 'Closed']) {
  await page
    .locator('.page-header')
    .getByRole('button', { name: 'แก้ไขรายการ', exact: true })
    .click();
  const form = page.getByRole('dialog');
  await form.getByLabel('สถานะ').selectOption(status);
  if (status === 'Completed') {
    assert.notEqual(await form.getByLabel('เวลาเริ่มงาน', { exact: true }).inputValue(), '');
    await form
      .getByLabel('รายละเอียดการซ่อม', { exact: true })
      .fill('Inspected and repaired the conveyor belt');
  }
  await form.getByRole('button', { name: 'บันทึกใบงานซ่อม', exact: true }).click();
  if (status === 'Closed')
    await page
      .getByRole('dialog', { name: 'ยืนยันการดำเนินงาน' })
      .getByRole('button', { name: 'ยืนยัน', exact: true })
      .click();
  await page.getByRole('dialog').first().waitFor({ state: 'hidden' });
  await page.locator('.section-heading .badge').filter({ hasText: labels[status] }).waitFor();
}
console.log('PASS maintenance request through work-order completion, verification, and closure');
await navigate('/inventory/transactions/new');
await page
  .getByRole('dialog')
  .getByRole('combobox', { name: 'อะไหล่', exact: true })
  .selectOption('part-1');
await page.getByRole('dialog').getByLabel('ประเภทรายการ').selectOption('Issue');
await page.getByRole('dialog').getByLabel('จำนวน (ปรับยอดใช้ค่าติดลบได้)').fill('99');
await page.getByRole('dialog').getByLabel('เหตุผล').fill('Browser stock validation');
await page
  .getByRole('dialog')
  .getByRole('button', { name: 'บันทึกรายการเคลื่อนไหวสต็อก', exact: true })
  .click();
await page
  .getByRole('dialog', { name: 'ยืนยันการเปลี่ยนแปลง' })
  .getByRole('button', { name: 'ยืนยัน', exact: true })
  .click();
await page.getByText('สต็อกไม่เพียงพอ กรุณารับอะไหล่เข้าคลังก่อนเบิก', { exact: true }).waitFor();
await page
  .getByRole('dialog', { name: 'ยืนยันการเปลี่ยนแปลง' })
  .getByRole('button', { name: 'ยกเลิก', exact: true })
  .click();
await page.getByRole('dialog').getByLabel('จำนวน (ปรับยอดใช้ค่าติดลบได้)').fill('1');
await page
  .getByRole('dialog')
  .getByRole('button', { name: 'บันทึกรายการเคลื่อนไหวสต็อก', exact: true })
  .click();
await page
  .getByRole('dialog', { name: 'ยืนยันการเปลี่ยนแปลง' })
  .getByRole('button', { name: 'ยืนยัน', exact: true })
  .click();
await page.getByRole('dialog').first().waitFor({ state: 'hidden' });
await navigate('/inventory/part-1');
await page
  .getByRole('heading', { name: 'ชุดลูกกลิ้งป้อนกระดาษเครื่องพิมพ์', exact: true })
  .waitFor();
assert.equal(
  await page.getByText('จำนวนคงเหลือ', { exact: true }).locator('..').locator('dd').innerText(),
  '1',
);
console.log('PASS stock overdraw rejection and valid issue');
await navigate('/disposals/new');
await page
  .getByRole('dialog')
  .getByRole('combobox', { name: 'ทรัพย์สิน', exact: true })
  .selectOption(assetPath.split('/').pop());
await page
  .getByRole('dialog')
  .getByLabel('วันที่จำหน่าย')
  .fill(new Date().toISOString().slice(0, 10));
await page.getByRole('dialog').getByLabel('วิธีจำหน่าย').selectOption('scrap');
await page.getByRole('dialog').getByLabel('เหตุผล').fill('Browser approval verification');
await page
  .getByRole('dialog')
  .getByRole('button', { name: 'บันทึกการจำหน่ายทรัพย์สิน', exact: true })
  .click();
await page
  .getByRole('dialog', { name: 'ยืนยันการเปลี่ยนแปลง' })
  .getByRole('button', { name: 'ยืนยัน', exact: true })
  .click();
await page.getByRole('dialog').first().waitFor({ state: 'hidden' });
await page
  .locator('tbody tr')
  .filter({ hasText: 'Browser approval verification' })
  .getByRole('link')
  .first()
  .click();
await page.getByRole('button', { name: 'อนุมัติจำหน่าย', exact: true }).click();
await page
  .getByRole('dialog', { name: 'ยืนยันอนุมัติจำหน่ายทรัพย์สิน?' })
  .getByRole('button', { name: 'ยืนยัน', exact: true })
  .click();
await page.getByRole('dialog').first().waitFor({ state: 'hidden' });
await page.getByText('อนุมัติจำหน่ายแล้ว', { exact: true }).waitFor();
console.log('PASS disposal request and approval');
await navigate(assetPath);
await page.getByRole('heading', { name: 'Browser test laptop', exact: true }).waitFor();
await page.setViewportSize({ width: 390, height: 844 });
await page.locator('[data-sonner-toast]').last().waitFor({ state: 'hidden' });
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
await page.screenshot({ path: 'tests/asset-mobile.png', animations: 'disabled' });
await page.getByRole('button', { name: 'เปิดเมนู' }).click();
await page.getByRole('link', { name: 'แดชบอร์ดภาพรวม' }).click();
await page.getByRole('heading', { name: 'ภาพรวมการดำเนินงาน' }).waitFor();
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
await page.screenshot({ path: 'tests/dashboard-mobile.png', animations: 'disabled' });
console.log('PASS mobile navigation');
fs.writeFileSync('tests/browser-errors.json', JSON.stringify(errors, null, 2));
if (errors.length) throw new Error(errors.join('\n'));
await browser.close();
console.log('Browser smoke checks passed');
