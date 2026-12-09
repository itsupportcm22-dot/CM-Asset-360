import { buildAssetPatchFromDevice, type DiscoveredDevice } from './discovery';
import type { Row, Value } from '../types/domain';

export type SpecAutofillLookups = {
  categories?: Row[];
  brands?: Row[];
  models?: Row[];
};

const ALLOWED_IT_TYPES = new Set([
  'Desktop',
  'Laptop',
  'Server',
  'Printer',
  'Monitor',
  'Network Device',
  'Access Point',
  'Switch',
  'Router',
  'UPS',
  'Mobile Device',
  'Tablet',
  'Other',
]);

function str(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed || null;
}

function normalizeMacAddress(val: unknown): string | null {
  const s = str(val);
  if (!s) return null;
  const cleaned = s.replace(/-/g, ':').toUpperCase();
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleaned) ? cleaned : s;
}

/**
 * Parses JSON text produced by `collect-windows-asset.ps1 -JsonOnly`,
 * `collect-windows-asset.ps1 -OutFile`, or `/api/lan/scan`.
 * Safely strips Windows PowerShell 5.1 UTF-8 BOM (`\uFEFF`).
 */
export function parseSpecJsonInput(rawText: string): Partial<DiscoveredDevice>[] {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    throw new Error('กรุณาวางข้อความ JSON หรือเลือกไฟล์ .json ก่อน');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('รูปแบบ JSON ไม่ถูกต้อง กรุณาตรวจสอบข้อมูลที่วางหรือไฟล์ที่เลือก');
  }

  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { devices?: unknown }).devices)
      ? (parsed as { devices: unknown[] }).devices
      : parsed && typeof parsed === 'object'
        ? [parsed]
        : [];

  const devices: Partial<DiscoveredDevice>[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const rawType = str(obj.it_type);
    const device: Partial<DiscoveredDevice> = {
      source: 'json_upload',
      hostname: str(obj.hostname),
      ip_address: str(obj.ip_address),
      mac_address: normalizeMacAddress(obj.mac_address),
      serial_number: str(obj.serial_number),
      manufacturer: str(obj.manufacturer),
      model: str(obj.model),
      it_type: rawType && ALLOWED_IT_TYPES.has(rawType) ? rawType : 'Desktop',
      operating_system: str(obj.operating_system),
      os_version: str(obj.os_version),
      cpu: str(obj.cpu),
      ram: str(obj.ram),
      storage: str(obj.storage),
      gpu: str(obj.gpu),
      domain: str(obj.domain),
      antivirus: str(obj.antivirus),
      logged_in_user: str(obj.logged_in_user),
    };
    const hasIdentityOrSpec = Boolean(
      device.hostname ||
        device.ip_address ||
        device.mac_address ||
        device.serial_number ||
        device.cpu ||
        device.operating_system ||
        device.model,
    );
    if (hasIdentityOrSpec) devices.push(device);
  }

  if (!devices.length) {
    throw new Error('ไม่พบข้อมูลสเปกคอมพิวเตอร์ใน JSON นี้');
  }
  return devices;
}

/**
 * Maps a discovered/collected Windows device payload into `assets` form field
 * values, automatically matching master Category, Brand, and Model when present.
 */
export function buildFormValuesFromSpec(
  spec: Partial<DiscoveredDevice>,
  lookups: SpecAutofillLookups = {},
  options: { preserveExistingName?: string; preserveExistingDescription?: string } = {},
): {
  values: Record<string, Value>;
  filledCount: number;
  label: string;
} {
  const patch = buildAssetPatchFromDevice(spec);
  const values: Record<string, Value> = {};

  for (const [k, v] of Object.entries(patch)) {
    // `last_seen_at` is not an editable field in the form schema.
    if (k === 'last_seen_at') continue;
    if (v !== null && v !== undefined && String(v).trim() !== '') {
      values[k] = v;
    }
  }

  const displayName =
    spec.hostname ||
    [spec.manufacturer, spec.model].filter(Boolean).join(' ') ||
    spec.ip_address ||
    spec.serial_number ||
    'คอมพิวเตอร์';

  if (!options.preserveExistingName?.trim()) {
    values.name = displayName;
  }

  const descSummary = [
    spec.manufacturer,
    spec.model,
    spec.logged_in_user ? `ผู้ใช้ล่าสุด: ${spec.logged_in_user}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (descSummary && !options.preserveExistingDescription?.trim()) {
    values.description = descSummary;
  }

  // Auto-match Category (คอมพิวเตอร์ / เครือข่าย)
  const categories = lookups.categories ?? [];
  const isNetwork = ['Switch', 'Router', 'Access Point', 'Network Device'].includes(
    String(spec.it_type ?? ''),
  );
  const matchedCat = categories.find((c) => {
    const name = String(c.name ?? '').toLowerCase();
    return isNetwork
      ? /เครือข่าย|network/.test(name)
      : /คอมพิวเตอร์|ไอที|computer|it/.test(name);
  });
  if (matchedCat) values.category_id = matchedCat.id;

  // Auto-match Brand (Dell, Lenovo, HP, Apple, ASUS, Acer, etc.)
  const brands = lookups.brands ?? [];
  const mfgLower = String(spec.manufacturer ?? '').toLowerCase();
  const matchedBrand = mfgLower
    ? brands.find((b) => {
        const bName = String(b.name ?? '').trim().toLowerCase();
        return bName.length >= 2 && (mfgLower.includes(bName) || bName.includes(mfgLower));
      })
    : undefined;
  if (matchedBrand) {
    values.brand_id = matchedBrand.id;
    // Auto-match Model within matched Brand when available
    const modelLower = String(spec.model ?? '').trim().toLowerCase();
    const matchedModel = modelLower
      ? (lookups.models ?? []).find(
          (m) =>
            m.brand_id === matchedBrand.id &&
            String(m.name ?? '').trim().toLowerCase() === modelLower,
        )
      : undefined;
    if (matchedModel) values.model_id = matchedModel.id;
  }

  return {
    values,
    filledCount: Object.keys(values).length,
    label: displayName,
  };
}
