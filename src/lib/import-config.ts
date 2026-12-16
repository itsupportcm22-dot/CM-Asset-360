import type { Field, Row, Value } from '../types/domain';
import { fieldLabel, localizeExportRows, t } from './locale';

export const IMPORTABLE_MODULES = [
  'assets',
  'departments',
  'asset_categories',
  'asset_subcategories',
  'companies',
  'sites',
  'buildings',
  'locations',
  'brands',
  'asset_models',
  'manufacturers',
  'employees',
  'vendors',
  'software',
  'software_licenses',
  'software_installations',
  'license_allocations',
  'spare_parts',
  'pm_plans',
] as const;

export type ImportableModuleKey = (typeof IMPORTABLE_MODULES)[number];

export function isImportableModule(key: string): key is ImportableModuleKey {
  return (IMPORTABLE_MODULES as readonly string[]).includes(key);
}

export const MODULE_IMPORT_HINTS: Partial<Record<ImportableModuleKey, string>> = {
  departments:
    'นำเข้าข้อมูลแผนกทีละหลายรายการจาก Excel / CSV ใช้เฉพาะคอลัมน์ "รหัสแผนก" และ "ชื่อแผนก" (เลือกอัปเดตชื่อแผนกเดิมอัตโนมัติได้เมื่อรหัสแผนกซ้ำในระบบ)',
  asset_categories:
    'นำเข้าหมวดหมู่ทรัพย์สินทีละหลายรายการ (เช่น คอมพิวเตอร์, ปริ้นเตอร์, อุปกรณ์เครือข่าย, เครื่องจักร) เพื่อใช้อ้างอิงตอนจัดกลุ่มทรัพย์สิน',
  asset_subcategories:
    'นำเข้าหมวดหมู่ย่อยโดยระบุชื่อหรือรหัสหมวดหมู่หลักในคอลัมน์ "หมวดหมู่"',
  companies: 'นำเข้ารายชื่อบริษัทในเครือทีละหลายรายการ',
  sites: 'นำเข้ารายชื่อสาขา/โรงงาน พร้อมระบุชื่อหรือรหัสบริษัทในคอลัมน์ "บริษัท" (ไม่บังคับ)',
  buildings: 'นำเข้ารายชื่ออาคาร พร้อมระบุชื่อหรือรหัสสาขาในคอลัมน์ "สาขา" (ไม่บังคับ)',
  brands: 'นำเข้ารายชื่อยี่ห้ออุปกรณ์ทีละหลายรายการ (เช่น Dell, HP, Lenovo, Cisco)',
  asset_models: 'นำเข้ารายชื่อรุ่นอุปกรณ์ พร้อมระบุชื่อยี่ห้อในคอลัมน์ "ยี่ห้อ"',
  manufacturers: 'นำเข้ารายชื่อผู้ผลิตอุปกรณ์ทีละหลายรายการ',
  software:
    'นำเข้าทะเบียนซอฟต์แวร์ทีละหลายรายการ เช่น Microsoft 365, Windows, Adobe หรือโปรแกรมใช้งานภายใน เพื่อใช้อ้างอิงตอนบันทึกสิทธิ์ใช้งานและการติดตั้ง',
  software_licenses:
    'นำเข้าไลเซนส์/สิทธิ์ใช้งานซอฟต์แวร์ทีละจำนวนมาก พร้อมคีย์อ้างอิง จำนวนที่ซื้อ วันหมดอายุ ผู้ขาย และค่าใช้จ่าย — สามารถเลือกให้ระบบสร้างรายการซอฟต์แวร์ใหม่อัตโนมัติได้หากยังไม่มีในทะเบียน',
  software_installations:
    'บันทึกว่าเครื่องคอมพิวเตอร์หรือทรัพย์สินใดติดตั้งซอฟต์แวร์ใดอยู่ โดยใส่ชื่อซอฟต์แวร์และรหัสทรัพย์สิน (หรือ Hostname / Serial) ได้โดยตรง',
  license_allocations:
    'จัดสรรไลเซนส์ให้พนักงานหรือทรัพย์สินทีละหลายรายการ (แต่ละแถวระบุ "ทรัพย์สิน" หรือ "พนักงาน" อย่างใดอย่างหนึ่งเท่านั้น และระบบจะตรวจสอบโควตาคงเหลือให้อัตโนมัติ)',
};

export const TEMPLATE_EXAMPLES: Record<ImportableModuleKey, Record<string, Value>[]> = {
  assets: [
    {
      code: 'AST-EXAMPLE-001',
      name: 'โน้ตบุ๊กตัวอย่าง',
      status: 'received',
      serial_number: 'SN-001',
      purchase_date: '2026-01-01',
      purchase_price: 35000,
      category_id: 'คอมพิวเตอร์',
      department_id: 'เทคโนโลยีสารสนเทศ',
    },
  ],
  departments: [
    { code: 'IT', name: 'เทคโนโลยีสารสนเทศ' },
    { code: 'ACC', name: 'บัญชีและการเงิน' },
    { code: 'HR', name: 'ทรัพยากรบุคคล' },
  ],
  asset_categories: [
    { code: 'CAT-PC', name: 'คอมพิวเตอร์และโน้ตบุ๊ก', notes: 'เครื่องคอมพิวเตอร์ตั้งโต๊ะและโน้ตบุ๊ก' },
    { code: 'CAT-PRT', name: 'เครื่องพิมพ์และสแกนเนอร์', notes: '' },
    { code: 'CAT-NET', name: 'อุปกรณ์เครือข่าย', notes: 'Switch, Router, Access Point' },
  ],
  asset_subcategories: [
    { code: 'SUB-NB', name: 'โน้ตบุ๊ก (Laptop)', category_id: 'คอมพิวเตอร์และโน้ตบุ๊ก', notes: '' },
    { code: 'SUB-DT', name: 'คอมพิวเตอร์ตั้งโต๊ะ (Desktop)', category_id: 'คอมพิวเตอร์และโน้ตบุ๊ก', notes: '' },
  ],
  companies: [
    { code: 'CMF', name: 'บริษัท เชียงใหม่โฟรเซ่นฟู้ดส์ จำกัด (มหาชน)', notes: '' },
  ],
  sites: [
    { code: 'SITE-HQ', name: 'สำนักงานใหญ่', company_id: 'CMF', notes: '' },
    { code: 'SITE-CM', name: 'โรงงานเชียงใหม่', company_id: 'CMF', notes: '' },
  ],
  buildings: [
    { code: 'BLD-01', name: 'อาคารสำนักงานหลัก', site_id: 'สำนักงานใหญ่', notes: '' },
    { code: 'BLD-02', name: 'อาคารผลิต 1', site_id: 'โรงงานเชียงใหม่', notes: '' },
  ],
  brands: [
    { code: 'DELL', name: 'Dell', notes: '' },
    { code: 'HP', name: 'HP', notes: '' },
    { code: 'LENOVO', name: 'Lenovo', notes: '' },
  ],
  asset_models: [
    { code: 'LAT-5450', name: 'Latitude 5450', brand_id: 'Dell', notes: '' },
    { code: 'TP-T14', name: 'ThinkPad T14 Gen 5', brand_id: 'Lenovo', notes: '' },
  ],
  manufacturers: [
    { code: 'MFG-DELL', name: 'Dell Technologies', notes: '' },
    { code: 'MFG-HP', name: 'HP Inc.', notes: '' },
  ],
  software: [
    {
      name: 'Microsoft 365 Business Standard',
      publisher: 'Microsoft',
      version: 'Subscription',
      license_model: 'SaaS',
      purchase_type: 'ปีต่อปี',
      category: 'Office & Productivity',
      description: 'ชุดโปรแกรมสำนักงาน Word, Excel, PowerPoint, Outlook และ Teams',
    },
    {
      name: 'Windows 11 Pro',
      publisher: 'Microsoft',
      version: '24H2',
      license_model: 'Commercial',
      purchase_type: 'ซื้อขาด',
      category: 'Operating System',
      description: 'ระบบปฏิบัติการสำหรับเครื่องคอมพิวเตอร์สำนักงาน',
    },
    {
      name: '7-Zip',
      publisher: 'Igor Pavlov',
      version: '24.09',
      license_model: 'Open source',
      purchase_type: 'อื่น ๆ',
      category: 'Utility',
      description: 'โปรแกรมบีบอัดและแตกไฟล์มาตรฐาน',
    },
  ],
  software_licenses: [
    {
      name: 'Microsoft 365 Business Standard (รายปี 2026)',
      software_id: 'Microsoft 365 Business Standard',
      license_reference: 'M365-ENT-2026-001',
      license_type: 'Subscription',
      purchase_type: 'ปีต่อปี',
      purchased_quantity: 50,
      purchase_date: '2026-01-15',
      expiration_date: '2027-01-14',
      vendor_id: '',
      cost: 225000,
      notes: 'ต่ออายุรายปีผ่านพาร์ทเนอร์',
    },
    {
      name: 'Windows 11 Pro Volume License',
      software_id: 'Windows 11 Pro',
      license_reference: 'VLK-WIN11-002',
      license_type: 'Volume',
      purchase_type: 'ซื้อขาด',
      purchased_quantity: 30,
      purchase_date: '2026-02-01',
      expiration_date: '',
      vendor_id: '',
      cost: 165000,
      notes: 'สิทธิ์แบบถาวรสำหรับเครื่องใหม่ฝ่ายสำนักงาน',
    },
    {
      name: 'AutoCAD LT 2026 (ฝ่ายวิศวกรรม)',
      software_id: 'AutoCAD LT',
      license_reference: 'ACAD-LT-2026-003',
      license_type: 'Per User',
      purchase_type: 'ปีต่อปี',
      purchased_quantity: 5,
      purchase_date: '2026-03-01',
      expiration_date: '2027-02-28',
      vendor_id: '',
      cost: 89000,
      notes: 'ใช้งานแผนกวิศวกรรมและซ่อมบำรุง',
    },
  ],
  software_installations: [
    {
      software_id: 'Microsoft 365 Business Standard',
      asset_id: 'AST-000001',
      installed_date: '2026-01-20',
      notes: 'ติดตั้งพร้อมตั้งค่าอีเมลองค์กรแล้ว',
    },
    {
      software_id: 'Windows 11 Pro',
      asset_id: 'AST-000001',
      installed_date: '2026-01-15',
      notes: 'ติดตั้งจากอิมเมจมาตรฐานไอที',
    },
  ],
  license_allocations: [
    {
      license_id: 'Microsoft 365 Business Standard (รายปี 2026)',
      asset_id: '',
      employee_id: 'EMP-001',
      notes: 'จัดสรรสิทธิ์แบบต่อผู้ใช้ (Per User)',
    },
    {
      license_id: 'Windows 11 Pro Volume License',
      asset_id: 'AST-000001',
      employee_id: '',
      notes: 'จัดสรรสิทธิ์แบบต่อเครื่อง (Per Device)',
    },
  ],
  spare_parts: [
    {
      code: 'SP-EXAMPLE-001',
      name: 'สายพานสำรองตัวอย่าง',
      minimum_quantity: 5,
      reorder_quantity: 10,
      average_cost: 450,
    },
  ],
  employees: [
    {
      code: 'EMP-100',
      name: 'สมชาย ตัวอย่าง',
      email: 'somchai@example.com',
      department_id: 'ผลิต',
    },
  ],
  vendors: [
    {
      code: 'VEN-100',
      name: 'บริษัท ตัวอย่าง ซัพพลาย จำกัด',
      contact_person: 'คุณมานะ',
      phone: '02-555-0199',
      email: 'sales@example.com',
    },
  ],
  locations: [
    {
      code: 'LOC-100',
      name: 'ห้องเย็น 2',
      floor: '1',
      kind: 'Room',
    },
  ],
  pm_plans: [
    {
      name: 'ตรวจเช็กระบบปรับอากาศห้องเซิร์ฟเวอร์',
      asset_id: 'AST-000001',
      maintenance_type: 'Preventive',
      checklist: 'ตรวจความสะอาดฟิลเตอร์\nเช็กอุณหภูมิและความชื้น',
      recurrence: 'monthly',
      next_maintenance: '2026-12-15',
      active: true,
    },
  ],
};

const HEADER_ALIASES: Record<string, string[]> = {
  code: [
    'code',
    'dept_code',
    'dept code',
    'department_code',
    'department code',
    'รหัส',
    'รหัสแผนก',
    'รหัสทรัพย์สิน',
    'รหัสพนักงาน',
    'รหัสผู้ขาย',
    'รหัสอะไหล่',
  ],
  name: [
    'name',
    'title',
    'dept_name',
    'dept name',
    'department_name',
    'department name',
    'software name',
    'license name',
    'ชื่อ',
    'ชื่อแผนก',
    'แผนก',
    'ชื่อซอฟต์แวร์',
    'ชื่อสิทธิ์ใช้งาน',
    'ชื่อไลเซนส์',
    'ชื่อรายการ',
  ],
  publisher: ['publisher', 'vendor name', 'manufacturer', 'ผู้พัฒนา', 'ผู้ผลิต', 'ค่ายซอฟต์แวร์'],
  version: ['version', 'ver', 'รุ่น', 'เวอร์ชัน'],
  license_model: ['license_model', 'license model', 'model', 'รูปแบบสิทธิ์ใช้งาน', 'รูปแบบลิขสิทธิ์', 'รูปแบบไลเซนส์'],
  category: ['category', 'หมวดหมู่', 'ประเภทซอฟต์แวร์'],
  description: ['description', 'detail', 'รายละเอียด', 'คำอธิบาย'],
  software_id: ['software_id', 'software', 'software name', 'ซอฟต์แวร์', 'ชื่อซอฟต์แวร์', 'โปรแกรม'],
  license_id: ['license_id', 'license', 'license name', 'สิทธิ์ใช้งาน', 'ชื่อสิทธิ์ใช้งาน', 'ไลเซนส์'],
  license_reference: [
    'license_reference',
    'license reference',
    'license key',
    'product key',
    'key',
    'serial',
    'reference',
    'เลขอ้างอิงสิทธิ์ใช้งาน',
    'เลขอ้างอิง',
    'คีย์ไลเซนส์',
    'รหัสไลเซนส์',
    'product key / reference',
  ],
  license_type: ['license_type', 'license type', 'type', 'ประเภทสิทธิ์ใช้งาน', 'ประเภทไลเซนส์', 'ประเภทลิขสิทธิ์'],
  purchase_type: [
    'purchase_type',
    'purchase type',
    'ประเภทการเช่าซื้อ',
    'การเช่าซื้อ',
    'รูปแบบการเช่าซื้อ',
    'รูปแบบการซื้อ',
  ],
  purchased_quantity: [
    'purchased_quantity',
    'purchased quantity',
    'quantity',
    'qty',
    'seats',
    'seat',
    'จำนวนที่ซื้อ',
    'จำนวนสิทธิ์',
    'จำนวนไลเซนส์',
    'จำนวน',
  ],
  purchase_date: ['purchase_date', 'purchase date', 'วันที่ซื้อ', 'วันสั่งซื้อ'],
  expiration_date: [
    'expiration_date',
    'expiration date',
    'expire_date',
    'expiry_date',
    'expiry',
    'end_date',
    'วันหมดอายุ',
    'วันที่หมดอายุ',
  ],
  installed_date: ['installed_date', 'installed date', 'install date', 'วันที่ติดตั้ง'],
  vendor_id: ['vendor_id', 'vendor', 'supplier', 'ผู้ขาย', 'ผู้จำหน่าย', 'ตัวแทนจำหน่าย'],
  asset_id: ['asset_id', 'asset', 'asset code', 'hostname', 'computer', 'ทรัพย์สิน', 'รหัสทรัพย์สิน', 'เครื่องคอมพิวเตอร์'],
  employee_id: ['employee_id', 'employee', 'user', 'staff', 'พนักงาน', 'รหัสพนักงาน', 'ผู้ใช้งาน'],
  company_id: ['company_id', 'company', 'บริษัท', 'ชื่อบริษัท'],
  site_id: ['site_id', 'site', 'branch', 'สาขา', 'ชื่อสาขา', 'ที่ตั้งสาขา'],
  building_id: ['building_id', 'building', 'อาคาร', 'ชื่ออาคาร'],
  location_id: ['location_id', 'location', 'room', 'สถานที่', 'ห้อง'],
  department_id: ['department_id', 'department', 'dept', 'แผนก', 'ชื่อแผนก', 'ฝ่าย'],
  category_id: ['category_id', 'category', 'asset category', 'หมวดหมู่', 'หมวดหมู่ทรัพย์สิน', 'ประเภท'],
  subcategory_id: ['subcategory_id', 'subcategory', 'หมวดหมู่ย่อย'],
  brand_id: ['brand_id', 'brand', 'ยี่ห้อ'],
  model_id: ['model_id', 'model', 'รุ่น'],
  manufacturer_id: ['manufacturer_id', 'manufacturer', 'ผู้ผลิต'],
  serial_number: ['serial_number', 'serial number', 'serial', 's/n', 'sn', 'หมายเลขเครื่อง'],
  hostname: ['hostname', 'host', 'computer name', 'ชื่อเครื่อง'],
  ip_address: ['ip_address', 'ip', 'ip address', 'ที่อยู่ ip'],
  mac_address: ['mac_address', 'mac', 'mac address', 'ที่อยู่ mac'],
  purchase_price: ['purchase_price', 'purchase price', 'price', 'ราคาซื้อ', 'มูลค่าซื้อ'],
  warranty_end: ['warranty_end', 'warranty end', 'วันที่สิ้นสุดรับประกัน', 'หมดประกัน'],
  status: ['status', 'สถานะ'],
  cost: ['cost', 'price', 'amount', 'ค่าใช้จ่าย', 'ราคา', 'มูลค่า'],
  notes: ['notes', 'note', 'remark', 'remarks', 'หมายเหตุ'],
};

export function buildSmartMapping(headers: string[], fields: Field[]): Record<string, string> {
  const normalizedHeaders = headers.map((h) => ({
    raw: h,
    norm: h.trim().toLowerCase(),
  }));

  return Object.fromEntries(
    fields.map((f) => {
      const exact = normalizedHeaders.find(
        (h) => h.norm === f.key.toLowerCase() || h.norm === f.label.trim().toLowerCase(),
      );
      if (exact) return [f.key, exact.raw];

      const aliases = HEADER_ALIASES[f.key];
      if (aliases) {
        const aliasHit = normalizedHeaders.find((h) => aliases.includes(h.norm));
        if (aliasHit) return [f.key, aliasHit.raw];
      }
      return [f.key, ''];
    }),
  );
}

/**
 * Normalizes common Excel / Thai date formats to YYYY-MM-DD (Gregorian).
 * Supports YYYY-MM-DD, YYYY/MM/DD, DD/MM/YYYY, DD-MM-YYYY, and Thai Buddhist years (>= 2400).
 */
export function normalizeDateInput(raw: Value | Date | undefined): string {
  if (raw === null || raw === undefined) return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const text = String(raw).trim();
  if (!text) return '';

  // ISO / slash YYYY-MM-DD or YYYY/MM/DD (with optional time suffix)
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(text);
  if (isoMatch) {
    let year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (year >= 2400) year -= 543;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY (common Thai Excel format, supports พ.ศ. >= 2400)
  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(text);
  if (dmyMatch) {
    const first = Number(dmyMatch[1]);
    const second = Number(dmyMatch[2]);
    let year = Number(dmyMatch[3]);
    if (year >= 2400) year -= 543;
    // Prefer DD/MM/YYYY (standard in Thailand); swap only if second > 12 (clearly MM/DD/YYYY).
    const day = second > 12 ? second : first;
    const month = second > 12 ? first : second;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // SheetJS default 2-digit year export (e.g. 1/15/26 -> 2026-01-15)
  const shortMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(text);
  if (shortMatch) {
    const first = Number(shortMatch[1]);
    const second = Number(shortMatch[2]);
    const year = 2000 + Number(shortMatch[3]);
    const month = first > 12 ? second : first;
    const day = first > 12 ? first : second;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return text;
}

/** Strips thousands separators, spaces, and currency symbols so Excel numbers parse cleanly. */
export function normalizeNumberInput(raw: Value | undefined): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') return Number.isFinite(raw) ? String(raw) : '';
  const text = String(raw).trim();
  if (!text) return '';
  return text.replace(/[฿,\s]/g, '');
}

/** Parses Thai/English boolean strings cleanly for Excel imports. */
export function normalizeBooleanInput(raw: Value | undefined): boolean | string {
  if (typeof raw === 'boolean') return raw;
  const text = String(raw ?? '').trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'ใช่', 'เปิด', 'ใช้งาน'].includes(text)) return true;
  if (['false', '0', 'no', 'n', 'ไม่ใช่', 'ปิด', 'ไม่ใช้งาน', ''].includes(text)) return false;
  return text;
}

/** Pre-indexes reference candidates into an O(1) lowercase lookup Map for fast Excel validation. */
export function buildRefIndex(candidates: Row[]): Map<string, string> {
  const index = new Map<string, string>();
  const add = (key: unknown, id: string) => {
    if (key === null || key === undefined) return;
    const norm = String(key).trim().toLowerCase();
    if (norm && !index.has(norm)) index.set(norm, id);
  };
  for (const c of candidates) {
    add(c.id, c.id);
    add(c.code, c.id);
    add(c.name, c.id);
    if (c.code && c.name) add(`${c.code} · ${c.name}`, c.id);
    add(c.license_reference, c.id);
    add(c.email, c.id);
    add(c.serial_number, c.id);
    add(c.hostname, c.id);
  }
  return index;
}

export function resolveRefIdFromIndex(
  raw: Value | undefined,
  index: Map<string, string>,
): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  return index.get(text.toLowerCase()) ?? null;
}

export function resolveRefId(raw: Value | undefined, candidates: Row[]): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  return buildRefIndex(candidates).get(text.toLowerCase()) ?? null;
}

function refGuideHint(ref: string): string {
  switch (ref) {
    case 'software':
      return 'ใส่ชื่อซอฟต์แวร์ (หรือ UUID) — หากเปิดสร้างอัตโนมัติ ระบบจะเพิ่มซอฟต์แวร์ใหม่ให้เอง';
    case 'software_licenses':
      return 'ใส่ชื่อสิทธิ์ใช้งาน หรือเลขอ้างอิงสิทธิ์ใช้งาน (License Reference)';
    case 'assets':
      return 'ใส่รหัสทรัพย์สิน (เช่น AST-000001), ชื่อทรัพย์สิน, Hostname หรือ Serial Number';
    case 'employees':
      return 'ใส่รหัสพนักงาน (เช่น EMP-001), ชื่อพนักงาน หรืออีเมล';
    case 'vendors':
      return 'ใส่รหัสผู้ขาย (เช่น VEN-00001) หรือชื่อผู้ขายที่มีในระบบ';
    default:
      return 'ใส่ชื่อ รหัส หรือ UUID ของข้อมูลอ้างอิงที่มีอยู่ในระบบ';
  }
}

function fieldTypeDescription(f: Field): string {
  if (f.ref) return refGuideHint(f.ref);
  if (f.options?.length) {
    return `เลือกได้ (ไทยหรืออังกฤษ): ${f.options.map((o) => `${t(o)} (${o})`).join(' / ')}`;
  }
  if (f.type === 'date') return 'วันที่รูปแบบ YYYY-MM-DD (หรือ DD/MM/YYYY เช่น 31/12/2026 หรือ 31/12/2569)';
  if (f.type === 'number') {
    return f.min !== undefined ? `ตัวเลข (ขั้นต่ำ ${f.min})` : 'ตัวเลข';
  }
  if (f.type === 'boolean') return 'ใช่ / ไม่ใช่ (หรือ true / false)';
  if (f.type === 'email') return 'รูปแบบอีเมล เช่น name@company.com';
  return 'ข้อความ';
}

export type TemplateSheetData = {
  dataSheetName: string;
  dataRows: Record<string, unknown>[];
  dataColWidths: { wch: number }[];
  guideSheetName: string;
  guideRows: Record<string, string>[];
  guideColWidths: { wch: number }[];
};

/**
 * Builds both the ready-to-fill data sheet (all editable fields in order, realistic examples)
 * and the companion instruction sheet ("คำแนะนำและตัวเลือก") for Excel template downloads.
 */
export function buildTemplateSheets(
  moduleKey: ImportableModuleKey,
  moduleTitle: string,
  fields: Field[],
): TemplateSheetData {
  const examples = TEMPLATE_EXAMPLES[moduleKey] ?? [{}];

  // Ensure every editable field appears as a column in the template, in schema order.
  const fullExampleRows = examples.map((ex) =>
    Object.fromEntries(fields.map((f) => [f.key, ex[f.key] ?? ''])),
  );
  const dataRows = localizeExportRows(fullExampleRows, fields, moduleKey);
  const dataColWidths = fields.map((f) => {
    const headerLen = fieldLabel(f.key, fields).length;
    const maxValLen = Math.max(
      ...dataRows.map((row) => String(row[fieldLabel(f.key, fields)] ?? '').length),
      0,
    );
    return { wch: Math.min(Math.max(headerLen + 6, maxValLen + 4, 16), 44) };
  });

  const guideRows = fields.map((f) => ({
    ชื่อคอลัมน์ในไฟล์: fieldLabel(f.key, fields),
    'คีย์ภาษาอังกฤษ (ใช้แทนได้)': f.key,
    ความจำเป็น: f.required ? 'จำเป็น (*)' : 'ไม่บังคับ',
    'รูปแบบข้อมูล / ตัวเลือกที่รองรับ': fieldTypeDescription(f),
  }));

  if (moduleKey === 'license_allocations') {
    guideRows.push({
      ชื่อคอลัมน์ในไฟล์: 'หมายเหตุสำคัญ',
      'คีย์ภาษาอังกฤษ (ใช้แทนได้)': 'XOR Rule',
      ความจำเป็น: 'กฎระบบ',
      'รูปแบบข้อมูล / ตัวเลือกที่รองรับ':
        'แต่ละแถวต้องระบุ "ทรัพย์สิน" หรือ "พนักงาน" อย่างใดอย่างหนึ่งเท่านั้น (ห้ามใส่ทั้งคู่และห้ามว่างทั้งคู่)',
    });
  }

  // Excel sheet names are limited to 31 characters and cannot contain : \ / ? * [ ]
  const safeSheetName = moduleTitle.replace(/[:\\/?*[\]]/g, '').slice(0, 31) || 'Template';

  return {
    dataSheetName: safeSheetName,
    dataRows,
    dataColWidths,
    guideSheetName: 'คำแนะนำและตัวเลือก',
    guideRows,
    guideColWidths: [{ wch: 28 }, { wch: 24 }, { wch: 14 }, { wch: 68 }],
  };
}
