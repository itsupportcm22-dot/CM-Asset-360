import { describe, it, expect } from 'vitest';
import { depreciation, sla, schemaFor } from '../src/lib/validation';
import { byKey } from '../src/lib/modules';
import { can } from '../src/lib/permissions';
const defaults = (key: string) =>
  Object.fromEntries(
    byKey[key].fields
      .filter((f) => !f.readonly)
      .map((f) => [f.key, f.type === 'boolean' ? true : (f.options?.[0] ?? '')]),
  );
describe('financial and operational calculations', () => {
  it('clamps depreciation at salvage and before start', () => {
    const row = {
      id: '1',
      acquisition_cost: 1000,
      salvage_value: 100,
      useful_life: 5,
      start_date: '2020-01-01',
    };
    expect(depreciation(row, new Date('2030-01-01')).book).toBe(100);
    expect(depreciation(row, new Date('2019-01-01')).book).toBe(1000);
  });
  it('computes SLA from actual elapsed hours', () => {
    const row = {
      id: '1',
      status: 'Open',
      created_at: '2026-01-01T00:00:00Z',
      resolution_hours: 10,
    };
    expect(sla(row, new Date('2026-01-01T09:00:00Z'))).toBe('At Risk');
    expect(sla(row, new Date('2026-01-01T11:00:00Z'))).toBe('Breached');
  });
  it('rejects negative issue quantities and accepts signed adjustments', () => {
    const base = {
      ...defaults('inventory_transactions'),
      part_id: 'part',
      reason: 'Count correction',
    };
    expect(
      schemaFor(byKey.inventory_transactions).safeParse({ ...base, kind: 'Issue', quantity: -1 })
        .success,
    ).toBe(false);
    expect(
      schemaFor(byKey.inventory_transactions).safeParse({ ...base, kind: 'Adjust', quantity: -1 })
        .success,
    ).toBe(true);
  });
  it('requires exactly one license allocation target', () => {
    const base = { ...defaults('license_allocations'), license_id: 'license' };
    expect(schemaFor(byKey.license_allocations).safeParse(base).success).toBe(false);
    expect(
      schemaFor(byKey.license_allocations).safeParse({ ...base, asset_id: 'a', employee_id: 'b' })
        .success,
    ).toBe(false);
  });
  it('rejects salvage greater than cost', () => {
    expect(
      schemaFor(byKey.depreciation_records).safeParse({
        asset_id: 'a',
        acquisition_cost: 10,
        salvage_value: 20,
        useful_life: 2,
        start_date: '2026-01-01',
      }).success,
    ).toBe(false);
  });
  it('centralizes permission defaults', () => {
    expect(can([], 'assets', 'view')).toBe(false);
    expect(can([{ module: 'assets', action: 'view' }], 'assets', 'update')).toBe(false);
    expect(can([{ module: '*', action: 'manage' }], 'assets', 'delete')).toBe(true);
  });
});
