import type { Row, Value } from '../types/domain';
import { compareIpv4, isValidIpv4 } from './monitor';

export type DiscoveryCategory = 'computer' | 'printer' | 'network' | 'other';
export type DiscoveryCategoryFilter = 'all' | DiscoveryCategory;

export const DISCOVERY_CATEGORY_ORDER: Record<DiscoveryCategory, number> = {
  computer: 0,
  printer: 1,
  network: 2,
  other: 3,
};

export const DISCOVERY_CATEGORY_META: ReadonlyArray<{
  key: DiscoveryCategory;
  label: string;
  subtitle: string;
}> = [
  { key: 'computer', label: 'คอมพิวเตอร์', subtitle: 'Desktop / Laptop / Server' },
  { key: 'printer', label: 'เครื่องพิมพ์', subtitle: 'เครื่องพิมพ์ / Print Server' },
  { key: 'network', label: 'อุปกรณ์เครือข่าย', subtitle: 'Switch / Router / Access Point' },
  { key: 'other', label: 'อุปกรณ์ต่อพ่วงอื่น', subtitle: 'UPS / อุปกรณ์ต่อพ่วงและอื่น ๆ' },
];

const COMPUTER_TYPE_SET = new Set(['desktop', 'laptop', 'server']);
const PRINTER_TYPE_SET = new Set(['printer']);
const NETWORK_TYPE_SET = new Set(['switch', 'router', 'access point', 'network device']);

export function classifyDiscoveryCategory(itType: string | null | undefined): DiscoveryCategory {
  const normalized = typeof itType === 'string' ? itType.trim().toLowerCase() : '';
  if (COMPUTER_TYPE_SET.has(normalized)) return 'computer';
  if (PRINTER_TYPE_SET.has(normalized)) return 'printer';
  if (NETWORK_TYPE_SET.has(normalized)) return 'network';
  return 'other';
}

export function compareDiscoveredDevices(
  a: Pick<DiscoveredDevice, 'it_type' | 'ip_address' | 'hostname' | 'mac_address'>,
  b: Pick<DiscoveredDevice, 'it_type' | 'ip_address' | 'hostname' | 'mac_address'>,
): number {
  const catDiff =
    DISCOVERY_CATEGORY_ORDER[classifyDiscoveryCategory(a.it_type)] -
    DISCOVERY_CATEGORY_ORDER[classifyDiscoveryCategory(b.it_type)];
  if (catDiff !== 0) return catDiff;

  const ipA = a.ip_address?.trim() ?? '';
  const ipB = b.ip_address?.trim() ?? '';
  const validA = isValidIpv4(ipA);
  const validB = isValidIpv4(ipB);
  if (validA && validB) {
    const ipDiff = compareIpv4(ipA, ipB);
    if (ipDiff !== 0) return ipDiff;
  } else if (validA !== validB) {
    return validA ? -1 : 1;
  }

  const nameA = (a.hostname || a.mac_address || '').toLowerCase();
  const nameB = (b.hostname || b.mac_address || '').toLowerCase();
  return nameA.localeCompare(nameB);
}

export type SoftwareEntry = {
  name: string;
  version?: string | null;
  publisher?: string | null;
};

export type DiscoveredDevice = {
  id?: string;
  source: 'lan_scan' | 'windows_agent' | 'json_upload';
  fingerprint: string;
  hostname?: string | null;
  ip_address?: string | null;
  mac_address?: string | null;
  serial_number?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  it_type?: string | null;
  operating_system?: string | null;
  os_version?: string | null;
  cpu?: string | null;
  ram?: string | null;
  storage?: string | null;
  gpu?: string | null;
  domain?: string | null;
  antivirus?: string | null;
  logged_in_user?: string | null;
  open_ports?: string | null;
  installed_software?: SoftwareEntry[];
  status?: 'Pending' | 'Imported' | 'Updated' | 'Ignored';
  matched_asset_id?: string | null;
  last_seen_at?: string;
};

export type FieldChange = {
  field: string;
  before: string;
  after: string;
};

const norm = (v: unknown) =>
  typeof v === 'string' ? v.trim().toLowerCase() : '';

export function normalizeMacAddress(v: unknown): string {
  return norm(v).replace(/-/g, ':');
}

export function buildDeviceFingerprint(device: Partial<DiscoveredDevice>): string {
  const sn = norm(device.serial_number);
  if (sn && !/^(to be filled|default|none|0+|n\/a)/i.test(sn)) return `sn:${sn.toUpperCase()}`;
  const mac = normalizeMacAddress(device.mac_address);
  if (mac) return `mac:${mac.toUpperCase()}`;
  const host = norm(device.hostname);
  if (host) return `host:${host.toUpperCase()}`;
  return `ip:${norm(device.ip_address)}`;
}

/**
 * Matches a discovered network/agent device against registered assets.
 * Priority: Serial Number -> MAC Address -> Hostname (never IP alone to prevent DHCP duplicates).
 */
export function matchDiscoveredAsset(
  device: Partial<DiscoveredDevice>,
  assets: Row[],
): { asset: Row; matchedBy: 'serial_number' | 'mac_address' | 'hostname' } | null {
  const sn = norm(device.serial_number);
  if (sn && !/^(to be filled|default|none|0+|n\/a)/i.test(sn)) {
    const found = assets.find((a) => norm(a.serial_number) === sn);
    if (found) return { asset: found, matchedBy: 'serial_number' };
  }
  const mac = normalizeMacAddress(device.mac_address);
  if (mac) {
    const found = assets.find((a) => normalizeMacAddress(a.mac_address) === mac);
    if (found) return { asset: found, matchedBy: 'mac_address' };
  }
  const host = norm(device.hostname);
  if (host) {
    const shortHost = host.split('.')[0];
    const found = assets.find((a) => {
      const ah = norm(a.hostname);
      return ah === host || (ah && ah.split('.')[0] === shortHost);
    });
    if (found) return { asset: found, matchedBy: 'hostname' };
  }
  return null;
}

const syncableItFields = [
  'hostname',
  'ip_address',
  'mac_address',
  'serial_number',
  'it_type',
  'operating_system',
  'os_version',
  'cpu',
  'ram',
  'storage',
  'gpu',
  'domain',
  'antivirus',
] as const;

export function diffDiscoveredWithAsset(
  device: Partial<DiscoveredDevice>,
  asset: Row,
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const field of syncableItFields) {
    const incoming = device[field];
    if (incoming === null || incoming === undefined || String(incoming).trim() === '') continue;
    const afterStr = String(incoming).trim();
    const beforeStr = asset[field] ? String(asset[field]).trim() : '';
    const same =
      field === 'mac_address'
        ? normalizeMacAddress(beforeStr) === normalizeMacAddress(afterStr)
        : beforeStr.toLowerCase() === afterStr.toLowerCase();
    if (!same) {
      changes.push({ field, before: beforeStr || '—', after: afterStr });
    }
  }
  return changes;
}

export function buildAssetPatchFromDevice(
  device: Partial<DiscoveredDevice>,
): Record<string, Value | undefined> {
  const patch: Record<string, Value | undefined> = {
    last_seen_at: device.last_seen_at || new Date().toISOString(),
  };
  for (const field of syncableItFields) {
    const val = device[field];
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      patch[field] = String(val).trim();
    }
  }
  return patch;
}
