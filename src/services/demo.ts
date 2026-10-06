import { addDays, format } from 'date-fns';
import { modules } from '../lib/modules';
import type { Row } from '../types/domain';
const date = (days: number) => format(addDays(new Date(), days), 'yyyy-MM-dd');
export const demoUser = '00000000-0000-4000-8000-000000000001';
const row = (id: string, values: Omit<Row, 'id'>): Row => ({
  id,
  created_at: new Date().toISOString(),
  ...values,
});
export function createDemo(): Record<string, Row[]> {
  const db: Record<string, Row[]> = Object.fromEntries(modules.map((m) => [m.key, []]));
  db.companies = [row('company-1', { code: 'CM', name: 'Cedar Manufacturing Co.' })];
  db.sites = [
    row('site-1', { name: 'Bangkok Operations', company_id: 'company-1' }),
    row('site-2', { name: 'Eastern Distribution Centre', company_id: 'company-1' }),
  ];
  db.buildings = [row('building-1', { name: 'Main Office', site_id: 'site-1' })];
  db.departments = [
    'IT',
    'HR',
    'Accounting',
    'Production',
    'QA',
    'Engineering',
    'Warehouse',
    'Purchasing',
    'Administration',
  ].map((name, i) => row('dept-' + i, { name, site_id: 'site-1' }));
  db.locations = [
    'IT Office · Floor 2',
    'Production Line A',
    'Server Room',
    'Warehouse A',
    'Quality Lab',
  ].map((name, i) => row('loc-' + i, { name, building_id: 'building-1' }));
  db.asset_categories = [
    'Computers',
    'Production Equipment',
    'Network & Infrastructure',
    'Office Equipment',
    'Vehicles',
  ].map((name, i) => row('cat-' + i, { name }));
  db.brands = ['Lenovo', 'Dell', 'Zebra', 'Grundfos'].map((name, i) => row('brand-' + i, { name }));
  db.employees = ['Narin S.', 'Anong P.', 'Krit T.'].map((name, i) =>
    row('emp-' + i, { name, code: 'EMP-00' + (i + 1), department_id: 'dept-' + i }),
  );
  db.profiles = [
    row(demoUser, { name: 'Demo Administrator', email: 'demo@example.test' }),
    row('tech-1', { name: 'Krit T.', email: 'krit@example.test' }),
  ];
  db.vendors = [
    row('vendor-1', {
      code: 'VEN-00001',
      name: 'Northstar Technology',
      contact_person: 'Mali W.',
      email: 'service@example.test',
      phone: '02-555-0140',
    }),
    row('vendor-2', { code: 'VEN-00002', name: 'Precision Industrial Supply' }),
  ];
  const names = [
    'ThinkPad T14 Gen 5',
    'Production Conveyor A1',
    'Core Network Switch',
    'Warehouse Label Printer',
    'Cold Storage Pump',
    'Dell Latitude 5450',
    'Quality Lab Workstation',
    'Application Server R450',
    'Office Laser Printer',
    'Electric Pallet Truck',
    'Packing Line Controller',
    'Conference Display',
  ];
  db.assets = names.map((name, i) =>
    row('asset-' + i, {
      code: 'AST-' + String(i + 1).padStart(6, '0'),
      name,
      category_id: 'cat-' + [0, 1, 2, 3, 1, 0, 0, 2, 3, 4, 1, 3][i],
      department_id: 'dept-' + [0, 3, 0, 6, 5, 1, 4, 0, 8, 6, 3, 8][i],
      location_id: 'loc-' + (i % 5),
      site_id: 'site-1',
      building_id: 'building-1',
      company_id: 'company-1',
      brand_id: 'brand-' + (i % 4),
      status: [
        'assigned',
        'active',
        'active',
        'under maintenance',
        'active',
        'assigned',
        'active',
        'active',
        'in stock',
        'active',
        'under maintenance',
        'active',
      ][i],
      employee_id: i % 3 === 0 ? 'emp-0' : null,
      purchase_date: date(-300 - i * 83),
      purchase_price: 18000 + i * 12000,
      vendor_id: 'vendor-' + ((i % 2) + 1),
      serial_number: 'SN2026-' + String(i + 101),
      warranty_end: date(i % 3 === 0 ? 20 : 180 + i * 20),
      it_type: [0, 2, 3, 5, 6, 7, 8].includes(i)
        ? i === 7
          ? 'Server'
          : i === 3
            ? 'Printer'
            : 'Laptop'
        : null,
      hostname: 'CM-DEVICE-' + (i + 1),
      ip_address: '192.168.10.' + (10 + i),
    }),
  );
  db.maintenance_requests = [
    row('request-1', {
      code: 'MR-2026-000001',
      asset_id: 'asset-3',
      description: 'Printer feed jams during label runs',
      priority: 'High',
      status: 'In Progress',
      created_by: demoUser,
      created_at: addDays(new Date(), -2).toISOString(),
    }),
    row('request-2', {
      code: 'MR-2026-000002',
      asset_id: 'asset-10',
      description: 'Controller display intermittently disconnects',
      priority: 'Medium',
      status: 'New',
      created_by: demoUser,
    }),
  ];
  db.work_orders = [
    row('wo-1', {
      code: 'WO-2026-000001',
      asset_id: 'asset-3',
      request_id: 'request-1',
      technician_id: 'tech-1',
      priority: 'High',
      status: 'In Progress',
      scheduled_date: date(0),
      created_at: addDays(new Date(), -2).toISOString(),
      resolution_hours: 24,
      labor_cost: 500,
      repair_cost: 0,
    }),
    row('wo-2', {
      code: 'WO-2026-000002',
      asset_id: 'asset-4',
      priority: 'Medium',
      status: 'Open',
      scheduled_date: date(3),
      resolution_hours: 72,
    }),
  ];
  db.pm_plans = [
    row('pm-1', {
      name: 'Monthly pump inspection',
      asset_id: 'asset-4',
      recurrence: 'monthly',
      next_maintenance: date(3),
      active: true,
      checklist: 'Inspect seals\nCheck vibration\nRecord pressure',
      estimated_hours: 2,
    }),
    row('pm-2', {
      name: 'Server health check',
      asset_id: 'asset-7',
      recurrence: 'weekly',
      next_maintenance: date(-2),
      active: true,
      checklist: 'Review event logs\nVerify backup\nCheck cooling',
      estimated_hours: 1,
    }),
  ];
  db.spare_parts = [
    row('part-1', {
      code: 'SP-000001',
      name: 'Printer feed roller kit',
      quantity: 2,
      minimum_quantity: 3,
      reorder_quantity: 8,
      average_cost: 650,
      location_id: 'loc-0',
    }),
    row('part-2', {
      code: 'SP-000002',
      name: 'Pump mechanical seal',
      quantity: 12,
      minimum_quantity: 4,
      reorder_quantity: 10,
      average_cost: 1250,
      location_id: 'loc-3',
    }),
  ];
  db.software = [
    row('soft-1', {
      name: 'Microsoft 365 Business',
      publisher: 'Microsoft',
      version: 'Subscription',
      license_model: 'SaaS',
    }),
  ];
  db.software_licenses = [
    row('license-1', {
      name: 'Office productivity seats',
      software_id: 'soft-1',
      purchased_quantity: 25,
      license_type: 'Per User',
      expiration_date: date(24),
      cost: 95000,
    }),
  ];
  db.software_installations = [
    row('install-1', { software_id: 'soft-1', asset_id: 'asset-0', installed_date: date(-40) }),
  ];
  db.contracts = [
    row('contract-1', {
      code: 'CTR-2026-001',
      name: 'Infrastructure support',
      vendor_id: 'vendor-1',
      start_date: date(-330),
      end_date: date(35),
      value: 120000,
      warning_days: 60,
    }),
  ];
  db.depreciation_records = [
    row('dep-1', {
      asset_id: 'asset-0',
      acquisition_cost: 18000,
      salvage_value: 1800,
      useful_life: 5,
      start_date: date(-300),
    }),
  ];
  db.roles = [
    'Super Admin',
    'Admin',
    'Asset Manager',
    'IT Support',
    'Technician',
    'Supervisor',
    'Requester',
    'Viewer',
  ].map((name, i) => row('role-' + i, { name }));
  db.system_settings = [
    row('setting-1', { name: 'warranty_warning_days', value: '30' }),
    row('setting-2', { name: 'license_warning_days', value: '30' }),
  ];
  db.notifications = [];
  db.attachments = [];
  db.role_permissions = [];
  db.user_roles = [];
  return db;
}
