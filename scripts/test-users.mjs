import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';

const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const enter = async () => {
    await page.getByRole('button', { name: 'เข้าสู่ระบบทดลอง' }).click();
    await page.getByRole('heading', { name: 'ภาพรวมการดำเนินงาน' }).waitFor();
  };
  const users = async () => {
    await page.getByRole('navigation').getByRole('link', { name: 'ผู้ใช้งาน', exact: true }).click();
    await page.getByRole('heading', { name: 'ผู้ใช้งาน', exact: true }).waitFor();
  };
  const userRow = (name) => page.getByRole('row').filter({
    has: page.getByRole('link', { name, exact: true }),
  });
  const snapshot = () => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('cm-asset-360-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const saved = await new Promise((resolve, reject) => {
      const request = db.transaction('workspace').objectStore('workspace').get('snapshot');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return saved;
  });
  await page.goto(process.env.LOCAL_TEST_URL ?? 'http://127.0.0.1:5173');
  await enter();
  await users();
  await page.getByRole('button', { name: 'เพิ่มผู้ใช้งาน', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('ชื่อ-นามสกุล').fill('ผู้ใช้หลายบทบาท');
  await form.getByLabel('อีเมล', { exact: true }).fill('roles@example.test');
  await form.getByRole('checkbox', { name: 'ช่างซ่อม', exact: true }).check();
  await form.getByRole('checkbox', { name: 'ผู้ดูข้อมูล', exact: true }).check();
  await form.getByRole('button', { name: 'บันทึกผู้ใช้งาน', exact: true }).click();
  await form.waitFor({ state: 'hidden' });
  await expect(userRow('ผู้ใช้หลายบทบาท')).toContainText('ช่างซ่อม');
  await expect(userRow('ผู้ใช้หลายบทบาท')).toContainText('ผู้ดูข้อมูล');
  console.log('PASS create user and multiple roles in one save; roles appear in list');

  await userRow('ผู้ใช้หลายบทบาท').getByRole('button', { name: 'แก้ไขรายการ' }).click();
  await expect(form.getByRole('checkbox', { name: 'ช่างซ่อม', exact: true })).toBeChecked();
  await form.getByRole('checkbox', { name: 'ช่างซ่อม', exact: true }).uncheck();
  await form.getByRole('checkbox', { name: 'ผู้แจ้งซ่อม', exact: true }).check();
  await form.getByRole('button', { name: 'บันทึกผู้ใช้งาน', exact: true }).click();
  await form.waitFor({ state: 'hidden' });
  await expect(userRow('ผู้ใช้หลายบทบาท')).not.toContainText('ช่างซ่อม');
  await expect(userRow('ผู้ใช้หลายบทบาท')).toContainText('ผู้แจ้งซ่อม');

  await userRow('Krit T.').getByRole('button', { name: 'แก้ไขบทบาท', exact: true }).click();
  await form.getByRole('checkbox', { name: 'ช่างซ่อม', exact: true }).click();
  await expect(form.getByRole('checkbox', { name: 'ช่างซ่อม', exact: true })).toBeChecked();
  await expect(form.getByRole('checkbox', { name: 'ช่างซ่อม', exact: true })).toBeEnabled();
  await form.getByRole('button', { name: 'ปิด', exact: true }).click();
  await expect(userRow('Krit T.')).toContainText('ช่างซ่อม');
  await page.reload();
  await page.getByRole('button', { name: 'เข้าสู่ระบบทดลอง' }).click();
  await page.getByRole('heading', { name: 'ผู้ใช้งาน', exact: true }).waitFor();
  await expect(userRow('ผู้ใช้หลายบทบาท')).toContainText('ผู้แจ้งซ่อม');
  await expect(userRow('ผู้ใช้หลายบทบาท')).toContainText('ผู้ดูข้อมูล');
  await expect(userRow('Krit T.')).toContainText('ช่างซ่อม');
  console.log('PASS editing existing users and roles survives reload');

  const before = await snapshot();
  await page.getByRole('button', { name: 'เพิ่มผู้ใช้งาน', exact: true }).click();
  await form.getByLabel('ชื่อ-นามสกุล').fill('บันทึกต้องไม่สำเร็จ');
  await form.getByRole('checkbox', { name: 'ช่างซ่อม', exact: true }).check();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      IDBObjectStore.prototype.put = put;
      throw new DOMException('Simulated full disk', 'QuotaExceededError');
    };
  });
  await form.getByRole('button', { name: 'บันทึกผู้ใช้งาน', exact: true }).click();
  await page.getByText(/บันทึกข้อมูลไม่สำเร็จ พื้นที่เก็บข้อมูลอาจเต็ม/).waitFor();
  const after = await snapshot();
  assert.deepEqual(after.tables.profiles, before.tables.profiles);
  assert.deepEqual(after.tables.user_roles, before.tables.user_roles);
  assert.deepEqual(after.tables.audit_logs, before.tables.audit_logs);
  await form.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
  await page.screenshot({ path: 'tests/users-roles-desktop.png', animations: 'disabled' });
  assert.deepEqual(errors, []);
  console.log('PASS failed save leaves users, roles, and audit history unchanged');
} finally {
  await browser.close();
}

