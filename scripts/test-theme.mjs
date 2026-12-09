import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';

const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
const context = await browser.newContext({
  colorScheme: 'light',
  viewport: { width: 1440, height: 1000 },
});
try {
  const errors = [];
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const base = process.env.LOCAL_TEST_URL ?? 'http://127.0.0.1:5173';
  const root = page.locator('html');
  await page.goto(base);
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'เปลี่ยนเป็นธีมมืด', exact: true }).click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'เข้าสู่ระบบทดลอง' }).click();
  await page.getByRole('heading', { name: 'ภาพรวมการดำเนินงาน' }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('.panel').first().evaluate((el) =>
    getComputedStyle(el).backgroundColor), 'rgb(23, 37, 54)');
  await page.screenshot({ path: 'tests/theme-dark-dashboard.png', animations: 'disabled' });
  console.log('PASS system theme, explicit choice, reload persistence and dark dashboard');

  const other = await context.newPage();
  await other.goto(base);
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'เปลี่ยนเป็นธีมสว่าง', exact: true }).click();
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.screenshot({ path: 'tests/theme-light-dashboard.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'เปลี่ยนเป็นธีมมืด', exact: true }).click();
  await other.close();
  console.log('PASS theme selection synchronizes across tabs');

  await page.getByRole('navigation').getByRole('link', { name: 'ผู้ใช้งาน', exact: true }).click();
  await page.getByRole('heading', { name: 'ผู้ใช้งาน', exact: true }).waitFor();
  await page.screenshot({ path: 'tests/theme-dark-users.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'เพิ่มผู้ใช้งาน', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  assert.equal(await dialog.evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgb(23, 37, 54)');
  await page.screenshot({ path: 'tests/theme-dark-form.png', animations: 'disabled' });
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button', { name: 'เปลี่ยนเป็นธีมสว่าง', exact: true }).click();
  await page.getByRole('button', { name: 'เปลี่ยนเป็นธีมมืด', exact: true }).click();
  await page.screenshot({ path: 'tests/theme-dark-mobile.png', animations: 'disabled' });
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'light');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).zoom), '1');
  assert.deepEqual(errors, []);
  console.log('PASS dark tables, forms, mobile toggle and light printing');
} finally {
  await context.close();
  await browser.close();
}
