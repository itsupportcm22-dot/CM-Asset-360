import { describe, expect, it } from 'vitest';
import { byKey } from '../src/lib/modules';
import { schemaFor } from '../src/lib/validation';
import { storedOption } from '../src/lib/locale';
import { navGroups, resolveNavGroup } from '../src/lib/navigation';
import {
  IMPORTABLE_MODULES,
  buildRefIndex,
  buildSmartMapping,
  buildTemplateSheets,
  isImportableModule,
  normalizeBooleanInput,
  normalizeDateInput,
  normalizeNumberInput,
  resolveRefId,
  resolveRefIdFromIndex,
  type ImportableModuleKey,
} from '../src/lib/import-config';
import { BACKUP_TABLES } from '../src/services/backup';
import type { Row } from '../src/types/domain';

describe('Software & License bulk import config', () => {
  it('includes all four software & license modules', () => {
    expect(IMPORTABLE_MODULES).toContain('software');
    expect(IMPORTABLE_MODULES).toContain('software_licenses');
    expect(IMPORTABLE_MODULES).toContain('software_installations');
    expect(IMPORTABLE_MODULES).toContain('license_allocations');
    expect(isImportableModule('software_licenses')).toBe(true);
    expect(isImportableModule('unknown_module')).toBe(false);
  });

  it('normalizes Gregorian, Thai DD/MM/YYYY, and Buddhist Era dates', () => {
    expect(normalizeDateInput('2026-01-15')).toBe('2026-01-15');
    expect(normalizeDateInput('2026/1/5')).toBe('2026-01-05');
    expect(normalizeDateInput('31/12/2026')).toBe('2026-12-31');
    expect(normalizeDateInput('31/12/2569')).toBe('2026-12-31');
    expect(normalizeDateInput('2569-01-15')).toBe('2026-01-15');
    expect(normalizeDateInput('1/15/26')).toBe('2026-01-15');
    expect(normalizeDateInput('')).toBe('');
  });

  it('normalizes formatted numbers and Thai/English booleans', () => {
    expect(normalizeNumberInput('225,000')).toBe('225000');
    expect(normalizeNumberInput('฿ 1,250.50')).toBe('1250.50');
    expect(normalizeNumberInput(50)).toBe('50');
    expect(normalizeBooleanInput('ใช่')).toBe(true);
    expect(normalizeBooleanInput('ไม่ใช่')).toBe(false);
    expect(normalizeBooleanInput('true')).toBe(true);
  });

  it('matches license options case-insensitively in Thai and English', () => {
    const swModel = byKey.software.fields.find((f) => f.key === 'license_model')?.options;
    const licType = byKey.software_licenses.fields.find((f) => f.key === 'license_type')?.options;
    expect(storedOption('เชิงพาณิชย์', swModel)).toBe('Commercial');
    expect(storedOption('commercial', swModel)).toBe('Commercial');
    expect(storedOption('saas', swModel)).toBe('SaaS');
    expect(storedOption('บริการคลาวด์ (SaaS)', swModel)).toBe('SaaS');
    expect(storedOption('สมัครสมาชิก', licType)).toBe('Subscription');
    expect(storedOption('per user', licType)).toBe('Per User');
    expect(storedOption('จำนวนมาก', licType)).toBe('Volume');
  });

  it('resolves references by ID, code, name, license_reference, email, hostname, or serial', () => {
    const candidates: Row[] = [
      {
        id: '10000000-0000-4000-8000-000000000001',
        code: 'AST-000001',
        name: 'ThinkPad T14',
        hostname: 'PC-IT-01',
        serial_number: 'SN-9999',
      },
      {
        id: '10000000-0000-4000-8000-000000000002',
        name: 'Microsoft 365 Business',
        license_reference: 'M365-ENT-2026',
      },
      {
        id: '10000000-0000-4000-8000-000000000003',
        code: 'EMP-001',
        name: 'สมชาย ใจดี',
        email: 'somchai@company.co.th',
      },
    ];
    expect(resolveRefId('AST-000001', candidates)).toBe(candidates[0].id);
    expect(resolveRefId('pc-it-01', candidates)).toBe(candidates[0].id);
    expect(resolveRefId('SN-9999', candidates)).toBe(candidates[0].id);
    expect(resolveRefId('M365-ENT-2026', candidates)).toBe(candidates[1].id);
    expect(resolveRefId('somchai@company.co.th', candidates)).toBe(candidates[2].id);
    expect(resolveRefId('EMP-001 · สมชาย ใจดี', candidates)).toBe(candidates[2].id);
    expect(resolveRefId('not-found', candidates)).toBeNull();
    expect(resolveRefId('', candidates)).toBe('');
  });

  it('auto-maps both Thai template headers and common English aliases', () => {
    const licFields = byKey.software_licenses.fields.filter((f) => !f.readonly);
    const englishMap = buildSmartMapping(
      ['License Name', 'Software', 'Product Key', 'Type', 'Qty', 'Expiry', 'Cost', 'Vendor'],
      licFields,
    );
    expect(englishMap.name).toBe('License Name');
    expect(englishMap.software_id).toBe('Software');
    expect(englishMap.license_reference).toBe('Product Key');
    expect(englishMap.license_type).toBe('Type');
    expect(englishMap.purchased_quantity).toBe('Qty');
    expect(englishMap.expiration_date).toBe('Expiry');
    expect(englishMap.cost).toBe('Cost');
    expect(englishMap.vendor_id).toBe('Vendor');
  });

  it('builds valid 2-sheet Excel templates whose example rows pass schema validation', () => {
    const targets: ImportableModuleKey[] = [
      'software',
      'software_licenses',
      'software_installations',
      'license_allocations',
    ];
    for (const key of targets) {
      const mod = byKey[key];
      const fields = mod.fields.filter((f) => !f.readonly);
      const tpl = buildTemplateSheets(key, mod.title, fields);

      expect(tpl.dataRows.length).toBeGreaterThanOrEqual(2);
      expect(tpl.guideRows.length).toBeGreaterThanOrEqual(fields.length);
      expect(tpl.guideSheetName).toBe('คำแนะนำและตัวเลือก');

      const headers = Object.keys(tpl.dataRows[0]);
      const mapping = buildSmartMapping(headers, fields);
      const schema = schemaFor(mod);

      for (const f of fields) {
        expect(mapping[f.key], `${key}.${f.key} should auto-map from its template`).toBeTruthy();
      }

      for (const row of tpl.dataRows) {
        const normalized: Record<string, unknown> = {};
        for (const f of fields) {
          const raw = row[mapping[f.key]] as string | number | boolean | null;
          if (f.type === 'date') normalized[f.key] = normalizeDateInput(raw);
          else if (f.type === 'number') normalized[f.key] = normalizeNumberInput(raw);
          else if (f.type === 'boolean') normalized[f.key] = normalizeBooleanInput(raw);
          else normalized[f.key] = storedOption(String(raw ?? ''), f.options);
        }
        const parsed = schema.safeParse(normalized);
        expect(parsed.success, `${key} template row failed validation: ${JSON.stringify(parsed)}`).toBe(
          true,
        );
      }
    }
  });

  it('shows import nav entry for roles with software/license create permission even without assets:create', () => {
    const assetsGroup = navGroups.find((g) => g.id === 'assets')!;
    const resolved = resolveNavGroup(
      assetsGroup,
      [{ module: 'software_licenses', action: 'create' }],
      false,
    );
    expect(resolved.some((i) => i.id === 'asset-import')).toBe(true);
  });

  it('keeps departments strictly to code and name and builds a valid import template', () => {
    const deptMod = byKey.departments;
    expect(deptMod.fields.map((f) => f.key)).toEqual(['code', 'name']);
    expect(deptMod.columns).toEqual(['code', 'name']);
    expect(deptMod.fields.map((f) => f.label)).toEqual(['รหัสแผนก', 'ชื่อแผนก']);
    expect(isImportableModule('departments')).toBe(true);

    const tpl = buildTemplateSheets('departments', deptMod.title, deptMod.fields);
    expect(tpl.dataRows.length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(tpl.dataRows[0])).toEqual(['รหัสแผนก', 'ชื่อแผนก']);

    const thaiMap = buildSmartMapping(['รหัสแผนก', 'ชื่อแผนก'], deptMod.fields);
    expect(thaiMap).toEqual({ code: 'รหัสแผนก', name: 'ชื่อแผนก' });
    const engMap = buildSmartMapping(['dept_code', 'dept_name'], deptMod.fields);
    expect(engMap).toEqual({ code: 'dept_code', name: 'dept_name' });

    const schema = schemaFor(deptMod);
    for (const row of tpl.dataRows) {
      const parsed = schema.safeParse({
        code: String(row['รหัสแผนก'] ?? ''),
        name: String(row['ชื่อแผนก'] ?? ''),
      });
      expect(parsed.success).toBe(true);
    }
  });

  it('supports bulk import templates for all newly added master catalog modules and O(1) ref index', () => {
    const newMasters: ImportableModuleKey[] = [
      'asset_categories',
      'asset_subcategories',
      'companies',
      'sites',
      'buildings',
      'brands',
      'asset_models',
      'manufacturers',
    ];
    for (const key of newMasters) {
      expect(isImportableModule(key)).toBe(true);
      const mod = byKey[key];
      const fields = mod.fields.filter((f) => !f.readonly);
      const tpl = buildTemplateSheets(key, mod.title, fields);
      expect(tpl.dataRows.length).toBeGreaterThanOrEqual(1);
      const headers = Object.keys(tpl.dataRows[0]);
      const mapping = buildSmartMapping(headers, fields);
      for (const f of fields) {
        expect(mapping[f.key], `${key}.${f.key} should auto-map`).toBeTruthy();
      }
    }

    const idx = buildRefIndex([
      { id: 'u1', code: 'CAT-PC', name: 'คอมพิวเตอร์' },
      { id: 'u2', code: 'DELL', name: 'Dell' },
    ]);
    expect(resolveRefIdFromIndex('cat-pc', idx)).toBe('u1');
    expect(resolveRefIdFromIndex('CAT-PC · คอมพิวเตอร์', idx)).toBe('u1');
    expect(resolveRefIdFromIndex('dell', idx)).toBe('u2');
    expect(resolveRefIdFromIndex('missing', idx)).toBeNull();
  });

  it('trims pasted whitespace in validation, checks movement target, and lists valid backup tables', () => {
    const empSchema = schemaFor(byKey.employees);
    expect(empSchema.safeParse({ code: 'E1', name: '  สมชาย  ', email: ' a@b.co ', department_id: '', notes: '' }).success).toBe(true);
    expect(empSchema.safeParse({ code: 'E1', name: '   ', email: '', department_id: '', notes: '' }).success).toBe(false);

    const moveSchema = schemaFor(byKey.asset_movements);
    const noDest = moveSchema.safeParse({
      asset_id: 'a1',
      kind: 'relocation',
      to_location_id: '',
      to_employee_id: '',
      to_department_id: '',
      to_site_id: '',
      to_building_id: '',
      reason: 'ย้ายเครื่อง',
      notes: '',
    });
    expect(noDest.success).toBe(false);

    expect(BACKUP_TABLES).toContain('asset_models');
    expect(BACKUP_TABLES).not.toContain('floors');
    expect(BACKUP_TABLES).not.toContain('models');
  });
});
