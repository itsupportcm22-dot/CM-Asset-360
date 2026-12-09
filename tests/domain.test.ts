import { describe, it, expect } from 'vitest';
import { depreciation, sla, schemaFor } from '../src/lib/validation';
import { byKey } from '../src/lib/modules';
import { can, friendlyError } from '../src/lib/permissions';
import { code128SvgBars } from '../src/lib/barcode';
import { parseAssetPathFromScan } from '../src/components/Scanner';
import { parseChecklistEntries } from '../src/components/PMChecklist';
import {
  buildDeviceFingerprint,
  classifyDiscoveryCategory,
  compareDiscoveredDevices,
  diffDiscoveredWithAsset,
  matchDiscoveredAsset,
} from '../src/lib/discovery';
import {
  groupComputersBySubnet,
  isComputerAsset,
  normalizeSubnetPrefix,
} from '../src/lib/monitor';
import {
  findSectionTabs,
  isNavItemActive,
  navGroups,
  resolveNavGroup,
  searchNavDestinations,
} from '../src/lib/navigation';
import { buildFormValuesFromSpec, parseSpecJsonInput } from '../src/lib/asset-autofill';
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
  it('handles zero useful_life and missing start_date in depreciation safely', () => {
    const res = depreciation({ id: '2', acquisition_cost: 5000, salvage_value: 0, useful_life: 0 });
    expect(Number.isFinite(res.annual)).toBe(true);
    expect(Number.isFinite(res.book)).toBe(true);
    expect(res.book).toBe(5000);
  });
  it('enforces required email fields without allowing empty string bypass', () => {
    const reqEmailModule = {
      ...byKey.employees,
      fields: [{ key: 'email', label: 'อีเมล', type: 'email' as const, required: true }],
    };
    expect(schemaFor(reqEmailModule).safeParse({ email: '' }).success).toBe(false);
    expect(schemaFor(reqEmailModule).safeParse({ email: 'not-an-email' }).success).toBe(false);
    expect(schemaFor(reqEmailModule).safeParse({ email: 'ok@example.com' }).success).toBe(true);
  });
  it('maps PostgREST plain-object database errors into clear Thai messages', () => {
    expect(friendlyError({ code: '23514', message: 'INSUFFICIENT_STOCK' })).toContain('สต็อกไม่เพียงพอ');
    expect(friendlyError({ code: '42501', message: 'WO_APPROVAL_REQUIRED' })).toContain('สิทธิ์อนุมัติ');
    expect(friendlyError({ code: '23505', message: 'duplicate key value violates unique constraint "one_pending_disposal_per_asset"' })).toContain('คำขอจำหน่ายที่รออนุมัติอยู่แล้ว');
  });
  it('generates valid Code 128B SVG bar widths and parses asset paths across origins', () => {
    const bars = code128SvgBars('AST-000001');
    expect(bars).not.toBeNull();
    expect(bars!.rects.length).toBeGreaterThan(20);
    expect(bars!.width).toBeGreaterThan(100);
    expect(parseAssetPathFromScan('https://old-server.internal/assets/asset-9')).toBe('/assets/asset-9');
    expect(parseAssetPathFromScan('http://192.168.1.50:5173/assets/abc-123')).toBe('/assets/abc-123');
    expect(parseAssetPathFromScan('AST-000001')).toBeNull();
  });
  it('parses and merges interactive PM checklist entries cleanly', () => {
    const entries = parseChecklistEntries(
      'ตรวจซีล\nวัดอุณหภูมิห้องเย็น\nตรวจสายไฟ',
      JSON.stringify([{ item: 'วัดอุณหภูมิห้องเย็น', status: 'pass', reading: '-18.5 C', note: 'ปกติ' }]),
    );
    expect(entries).toHaveLength(3);
    expect(entries[0].status).toBe('pending');
    expect(entries[1].status).toBe('pass');
    expect(entries[1].reading).toBe('-18.5 C');
  });
  it('matches discovered LAN devices by Serial -> MAC -> Hostname without DHCP IP collision', () => {
    const assets = [
      {
        id: 'a1',
        code: 'AST-000001',
        name: 'Office PC',
        serial_number: 'SN-DELL-99',
        mac_address: '14:FE:B5:11:22:33',
        hostname: 'PC-ACC-01',
        ip_address: '192.168.10.20',
        ram: '8 GB',
      },
    ];
    // Matched by serial even if IP changed via DHCP
    const bySn = matchDiscoveredAsset(
      { serial_number: 'sn-dell-99', ip_address: '192.168.10.99', ram: '16 GB' },
      assets,
    );
    expect(bySn?.matchedBy).toBe('serial_number');
    const diffs = diffDiscoveredWithAsset(
      { serial_number: 'SN-DELL-99', ip_address: '192.168.10.99', ram: '16 GB' },
      assets[0],
    );
    expect(diffs.map((d) => d.field)).toEqual(['ip_address', 'ram']);

    // Different device getting the same old DHCP IP does NOT falsely match
    expect(
      matchDiscoveredAsset(
        { mac_address: 'AA:BB:CC:DD:EE:FF', hostname: 'GUEST-PHONE', ip_address: '192.168.10.20' },
        assets,
      ),
    ).toBeNull();

    // Fingerprint prefers Serial > MAC > Hostname
    expect(buildDeviceFingerprint({ serial_number: 'SN-1', mac_address: 'AA:BB:CC:DD:EE:FF' })).toBe(
      'sn:SN-1',
    );
    expect(buildDeviceFingerprint({ mac_address: 'aa-bb-cc-dd-ee-ff' })).toBe(
      'mac:AA:BB:CC:DD:EE:FF',
    );
  });
  it('filters computers only and groups them cleanly by /24 IP subnet in numeric order', () => {
    expect(normalizeSubnetPrefix('192.168.0.1')).toBe('192.168.0');
    expect(normalizeSubnetPrefix('192.168.1.0/24')).toBe('192.168.1');
    expect(normalizeSubnetPrefix('192.168.10.x')).toBe('192.168.10');
    expect(normalizeSubnetPrefix('invalid')).toBeNull();

    const assets = [
      { id: 'c1', name: 'PC-100', it_type: 'Desktop', status: 'active', ip_address: '192.168.0.100' },
      { id: 'c2', name: 'PC-20', it_type: 'Laptop', status: 'assigned', ip_address: '192.168.0.20' },
      { id: 'c3', name: 'SRV-1', it_type: 'Server', status: 'active', ip_address: '192.168.1.5' },
      { id: 'p1', name: 'Printer', it_type: 'Printer', status: 'active', ip_address: '192.168.0.50' },
      { id: 'sw1', name: 'Core Switch', it_type: 'Switch', status: 'active', ip_address: '192.168.0.1' },
      { id: 'd1', name: 'Old PC', it_type: 'Desktop', status: 'disposed', ip_address: '192.168.0.99' },
      { id: 'noip', name: 'Spare Laptop', it_type: 'Laptop', status: 'in stock', ip_address: null },
    ];
    expect(isComputerAsset(assets[3])).toBe(false);
    expect(isComputerAsset(assets[4])).toBe(false);
    expect(isComputerAsset(assets[5])).toBe(false);

    const { groups, withoutIp } = groupComputersBySubnet(assets, ['192.168.2.1']);
    expect(groups.map((g) => g.prefix)).toEqual(['192.168.0', '192.168.1', '192.168.2']);
    // Numeric IP order inside 192.168.0.x: .20 comes before .100!
    expect(groups[0].computers.map((c) => c.ip_address)).toEqual(['192.168.0.20', '192.168.0.100']);
    expect(groups[1].computers.map((c) => c.id)).toEqual(['c3']);
    expect(groups[2].computers).toHaveLength(0);
    expect(withoutIp.map((c) => c.id)).toEqual(['noip']);
  });
  it('groups navigation cleanly, enforces RBAC fallback, and resolves contextual sub-tabs', () => {
    const adminGrants = [{ module: '*', action: 'manage' as const }];
    const itGroup = navGroups.find((g) => g.id === 'it')!;
    const resolvedIt = resolveNavGroup(itGroup, adminGrants, true);
    expect(resolvedIt.map((i) => i.id)).toEqual([
      'monitor',
      'lan-discovery',
      'it-assets',
      'software-suite',
    ]);
    const softwareItem = resolvedIt.find((i) => i.id === 'software-suite')!;
    expect(isNavItemActive(softwareItem, '/licenses')).toBe(true);
    expect(isNavItemActive(softwareItem, '/software-installations')).toBe(true);
    expect(isNavItemActive(softwareItem, '/monitor')).toBe(false);

    // Boundary check: '/assets' does not falsely match '/asset-import'
    const assetsGroup = navGroups.find((g) => g.id === 'assets')!;
    const resolvedAssets = resolveNavGroup(assetsGroup, adminGrants, true);
    const assetsItem = resolvedAssets.find((i) => i.id === 'assets')!;
    expect(isNavItemActive(assetsItem, '/assets')).toBe(true);
    expect(isNavItemActive(assetsItem, '/assets/asset-1')).toBe(true);
    expect(isNavItemActive(assetsItem, '/asset-import')).toBe(false);

    // RBAC fallback: user with only software_licenses:view gets routed directly to /licenses
    const licenseOnly = resolveNavGroup(
      itGroup,
      [{ module: 'software_licenses', action: 'view' }],
      false,
    );
    expect(licenseOnly.map((i) => i.resolvedPath)).toEqual(['/licenses']);

    // Contextual sub-tabs appear on multi-view sections and hide on standalone/detail pages
    expect(findSectionTabs('/licenses', adminGrants)?.map((tab) => tab.path)).toEqual([
      '/software',
      '/software-installations',
      '/licenses',
      '/license-allocations',
    ]);
    expect(findSectionTabs('/inventory/low-stock', adminGrants)?.map((tab) => tab.path)).toEqual([
      '/inventory',
      '/inventory/low-stock',
      '/inventory/transactions',
    ]);
    expect(findSectionTabs('/assets/asset-1', adminGrants)).toBeNull();

    // Sidebar filter reaches sub-pages directly (e.g. สต็อกต่ำ, ปฏิทิน, รับประกัน)
    expect(searchNavDestinations('สต็อกต่ำ', adminGrants, true).map((h) => h.path)).toContain(
      '/inventory/low-stock',
    );
    expect(searchNavDestinations('รับประกัน', adminGrants, true).map((h) => h.path)).toContain(
      '/warranty',
    );
    expect(searchNavDestinations('พนักงาน', adminGrants, true).map((h) => h.path)).toContain(
      '/employees',
    );

    // Master Data sidebar item highlights when visiting any nested master data page
    const adminItems = resolveNavGroup(
      navGroups.find((g) => g.id === 'admin')!,
      adminGrants,
      true,
    );
    const masterItem = adminItems.find((i) => i.id === 'master-data')!;
    expect(isNavItemActive(masterItem, '/employees')).toBe(true);
    expect(isNavItemActive(masterItem, '/departments/dept-1')).toBe(true);
    expect(isNavItemActive(masterItem, '/assets')).toBe(false);
  });
  it('parses BOM-prefixed PowerShell JSON and autofills asset specs with category/brand/model match', () => {
    const bomJson =
      '\uFEFF' +
      JSON.stringify({
        hostname: 'PC-ACC-05',
        ip_address: '192.168.0.55',
        mac_address: '14-fe-b5-aa-bb-cc',
        serial_number: 'SN-DELL-55',
        manufacturer: 'Dell Inc.',
        model: 'OptiPlex 7010',
        it_type: 'Desktop',
        operating_system: 'Microsoft Windows 11 Pro',
        cpu: 'Intel Core i5-13500',
        ram: '16 GB',
        storage: '512 GB NVMe',
        domain: 'CM.LOCAL',
        logged_in_user: 'CM\\suda',
      });
    const parsed = parseSpecJsonInput(bomJson);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].hostname).toBe('PC-ACC-05');

    const { values, filledCount } = buildFormValuesFromSpec(parsed[0], {
      categories: [
        { id: 'cat-0', name: 'คอมพิวเตอร์' },
        { id: 'cat-1', name: 'อุปกรณ์การผลิต' },
      ],
      brands: [
        { id: 'brand-dell', name: 'Dell' },
        { id: 'brand-lenovo', name: 'Lenovo' },
      ],
      models: [{ id: 'model-7010', brand_id: 'brand-dell', name: 'OptiPlex 7010' }],
    });
    expect(filledCount).toBeGreaterThanOrEqual(12);
    expect(values.name).toBe('PC-ACC-05');
    expect(values.category_id).toBe('cat-0');
    expect(values.brand_id).toBe('brand-dell');
    expect(values.model_id).toBe('model-7010');
    expect(values.mac_address).toBe('14:FE:B5:AA:BB:CC');
    expect(values.cpu).toBe('Intel Core i5-13500');

    // Preserves already-typed asset name when editing
    const preserved = buildFormValuesFromSpec(parsed[0], {}, { preserveExistingName: 'เครื่องบัญชีหลัก' });
    expect(preserved.values.name).toBeUndefined();

    // Rejects invalid JSON cleanly
    expect(() => parseSpecJsonInput('{bad json')).toThrow();
  });
  it('classifies discovered LAN devices into computer/printer/network/other and sorts by category then numeric IP', () => {
    expect(classifyDiscoveryCategory('Desktop')).toBe('computer');
    expect(classifyDiscoveryCategory('Laptop')).toBe('computer');
    expect(classifyDiscoveryCategory('server')).toBe('computer');
    expect(classifyDiscoveryCategory('Printer')).toBe('printer');
    expect(classifyDiscoveryCategory('Switch')).toBe('network');
    expect(classifyDiscoveryCategory('Router')).toBe('network');
    expect(classifyDiscoveryCategory('Access Point')).toBe('network');
    expect(classifyDiscoveryCategory('Network Device')).toBe('network');
    expect(classifyDiscoveryCategory('UPS')).toBe('other');
    expect(classifyDiscoveryCategory('Other')).toBe('other');
    expect(classifyDiscoveryCategory(null)).toBe('other');

    const sorted = [
      { it_type: 'Other', ip_address: '192.168.0.2', hostname: 'IOT-1' },
      { it_type: 'Switch', ip_address: '192.168.0.1', hostname: 'SW-CORE' },
      { it_type: 'Desktop', ip_address: '192.168.0.100', hostname: 'PC-100' },
      { it_type: 'Printer', ip_address: '192.168.0.50', hostname: 'HP-PRN' },
      { it_type: 'Server', ip_address: '192.168.0.10', hostname: 'SRV-10' },
      { it_type: 'Desktop', ip_address: '192.168.0.20', hostname: 'PC-20' },
    ].sort(compareDiscoveredDevices);

    expect(sorted.map((d) => d.hostname)).toEqual([
      'SRV-10',
      'PC-20',
      'PC-100',
      'HP-PRN',
      'SW-CORE',
      'IOT-1',
    ]);
  });
});
