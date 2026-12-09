import { describe, it, expect } from 'vitest';
import { createDemo } from '../src/services/demo';
import { validateBackup } from '../src/services/local-store';
const fixture = () => ({
  format: 'cm-asset-360-local',
  version: 1,
  revision: 1,
  updatedAt: new Date().toISOString(),
  tables: createDemo(),
});
describe('local backup validation', () => {
  it('accepts a complete JSON backup with durable files', () => {
    const backup = fixture();
    backup.tables.attachments.push({
      id: 'file-1',
      path: 'data:text/plain;base64,SGVsbG8=',
      name: 'notes.txt',
    });
    expect(validateBackup(JSON.parse(JSON.stringify(backup))).tables.assets).toHaveLength(12);
  });
  it('rejects incomplete, duplicate-ID and unsupported-version backups', () => {
    expect(() => validateBackup({ ...fixture(), tables: {} })).toThrow();
    expect(() => validateBackup({ ...fixture(), version: 99 })).toThrow();
    const backup = fixture();
    backup.tables.assets.push(backup.tables.assets[0]);
    expect(() => validateBackup(backup)).toThrow();
  });
  it('rejects executable or temporary attachment URLs and nested row values', () => {
    const backup = fixture();
    backup.tables.attachments.push({ id: 'file-1', path: 'blob:temporary' });
    expect(() => validateBackup(backup)).toThrow();
    const nested = fixture();
    Object.assign(nested.tables.assets[0], { name: { bad: true } });
    expect(() => validateBackup(nested)).toThrow();
  });
  it('accepts structured JSONB columns (PM checklists and discovered software) cleanly', () => {
    const backup = fixture();
    Object.assign(backup.tables.work_orders[0], {
      checklist_results: [{ item: 'ตรวจสอบสายพาน', checked: true }],
    });
    backup.tables.discovered_devices.push({
      id: 'disc-1',
      fingerprint: 'sn:TEST-01',
      installed_software: [{ name: 'Google Chrome', version: '130.0', publisher: 'Google' }],
    } as never);
    const validated = validateBackup(JSON.parse(JSON.stringify(backup)));
    expect(validated.tables.discovered_devices).toHaveLength(1);
    expect(validated.tables.work_orders[0].checklist_results).toBeTruthy();
  });
});
