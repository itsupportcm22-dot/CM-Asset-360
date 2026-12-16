import { describe, expect, it } from 'vitest';
import { modules, byKey, assetStatuses } from '../src/lib/modules';
import { displayValue, formatDate, localizeExportRows, storedOption, t } from '../src/lib/locale';
import { schemaFor } from '../src/lib/validation';

describe('Thai interface and import compatibility', () => {
  it('covers every module name and field label', () => {
    for (const module of modules) {
      expect(module.title).toMatch(/[\u0e00-\u0e7f]/);
      expect(module.singular).toMatch(/[\u0e00-\u0e7f]/);
      for (const field of module.fields) expect(field.label).toMatch(/[\u0e00-\u0e7f]/);
    }
  });
  it('preserves stored codes and user-entered names', () => {
    expect(assetStatuses).toContain('assigned');
    expect(t('assigned')).toBe('มอบหมายแล้ว');
    expect(t('SLA breached')).toBe('เกินกำหนด SLA');
    expect(t('SLA near breach')).toBe('ใกล้เกินกำหนด SLA');
    expect(displayValue('name', 'New')).toBe('New');
    expect(displayValue('name', 'Office Printer')).toBe('Office Printer');
    expect(storedOption('ใช้งานอยู่', assetStatuses)).toBe('active');
    expect(storedOption('active', assetStatuses)).toBe('active');
  });
  it('round-trips Thai export headings and statuses into valid asset inputs', () => {
    const [exported] = localizeExportRows(
      [{ name: 'เครื่องพิมพ์', status: 'active', purchase_date: '2026-01-01' }],
      byKey.assets.fields,
    );
    const input = Object.fromEntries(
      byKey.assets.fields
        .filter((f) => !f.readonly)
        .map((f) => [f.key, storedOption((exported[f.label] ?? '') as string, f.options)]),
    );
    expect(exported['สถานะ']).toBe('ใช้งานอยู่');
    expect(exported['วันที่ซื้อ']).toBe('2026-01-01');
    expect(schemaFor(byKey.assets).safeParse(input).success).toBe(true);
  });
  it('displays Buddhist years without changing ISO input dates', () => {
    expect(formatDate('2026-10-07')).toContain('2569');
    expect(displayValue('purchase_date', '2026-10-07')).toContain('2569');
    expect(formatDate(null)).toBe('—');
  });
  it('shows enum validation errors in Thai without exposing English option codes', () => {
    const schema = schemaFor({
      ...byKey.assets,
      fields: byKey.assets.fields.filter((f) => f.key === 'status'),
    });
    const parsed = schema.safeParse({ status: 'invalid' });
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(parsed.error.issues[0].message).toBe('กรุณาเลือกสถานะจากตัวเลือกที่กำหนด');
  });
  it('formats context-aware stocktake statuses, audit modules, and JSON objects cleanly', () => {
    expect(displayValue('status', 'Completed', 'stocktake_sessions')).toBe('ปิดรอบแล้ว');
    expect(displayValue('status', 'Open', 'stocktake_sessions')).toBe('กำลังตรวจนับ');
    expect(displayValue('status', 'Completed', 'work_orders')).toBe('ซ่อมเสร็จ');
    expect(displayValue('module', 'work_orders', 'audit_logs')).toBe('ใบงานซ่อม');
    expect(displayValue('new_value', { status: 'active' }, 'audit_logs')).toContain('"active"');
    expect(displayValue('new_value', { status: 'active' }, 'audit_logs')).not.toBe('[object Object]');
  });
  it('supports software & license purchase_type Thai labels and Excel import options', () => {
    const opts = ['One-time', 'Annual', 'Other'];
    expect(displayValue('purchase_type', 'One-time', 'software')).toBe('ซื้อขาด');
    expect(displayValue('purchase_type', 'Annual', 'software_licenses')).toBe('ปีต่อปี');
    expect(displayValue('purchase_type', 'Other', 'software_licenses')).toBe('อื่น ๆ');
    expect(storedOption('ซื้อขาด', opts)).toBe('One-time');
    expect(storedOption('ปีต่อปี', opts)).toBe('Annual');
    expect(storedOption('อื่นๆ', opts)).toBe('Other');
    expect(storedOption('อื่น ๆ', opts)).toBe('Other');
  });
});
