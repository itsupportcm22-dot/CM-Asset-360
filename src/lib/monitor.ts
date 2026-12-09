import type { Row } from '../types/domain';

export const COMPUTER_IT_TYPES = new Set(['Desktop', 'Laptop', 'Server']);

const IPV4_RE = /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

export function isValidIpv4(ip: unknown): ip is string {
  return typeof ip === 'string' && IPV4_RE.test(ip.trim());
}

/**
 * Returns true if the asset is an active computer (Desktop / Laptop / Server)
 * — strictly excludes printers, switches, routers, vehicles, pumps, disposed/retired assets.
 */
export function isComputerAsset(row: Row): boolean {
  if (['disposed', 'retired'].includes(String(row.status ?? ''))) return false;
  if (row.it_type) return COMPUTER_IT_TYPES.has(String(row.it_type));
  return false;
}

/**
 * Extracts the /24 subnet prefix from an IPv4 address.
 * Example: '192.168.0.98' -> '192.168.0'
 */
export function subnetPrefixOf(ip: string): string | null {
  const clean = ip.trim();
  if (!IPV4_RE.test(clean)) return null;
  const parts = clean.split('.');
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

/**
 * Normalizes user input such as '192.168.0.1', '192.168.0.0/24', '192.168.0.x', or '192.168.0'
 * into a canonical /24 prefix like '192.168.0'. Returns null if invalid.
 */
export function normalizeSubnetPrefix(input: string): string | null {
  const clean = input.trim().replace(/\/.*$/, '').replace(/\.x$/i, '').replace(/\.+$/, '');
  const parts = clean.split('.');
  if (parts.length === 4 && IPV4_RE.test(clean)) {
    return `${parts[0]}.${parts[1]}.${parts[2]}`;
  }
  if (parts.length === 3 && IPV4_RE.test(`${clean}.1`)) {
    return clean;
  }
  return null;
}

export function compareIpv4(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function compareSubnetPrefix(a: string, b: string): number {
  return compareIpv4(`${a}.0`, `${b}.0`);
}

export type SubnetGroup = {
  prefix: string; // e.g. '192.168.0'
  label: string; // e.g. '192.168.0.x'
  cidr: string; // e.g. '192.168.0.0/24'
  computers: Row[];
};

export function groupComputersBySubnet(
  assets: Row[],
  pinnedSubnets: string[] = [],
): {
  groups: SubnetGroup[];
  withoutIp: Row[];
} {
  const computers = assets.filter(isComputerAsset);
  const byPrefix = new Map<string, Row[]>();
  const withoutIp: Row[] = [];

  for (const pinned of pinnedSubnets) {
    const norm = normalizeSubnetPrefix(pinned);
    if (norm && !byPrefix.has(norm)) byPrefix.set(norm, []);
  }

  for (const comp of computers) {
    const ip = typeof comp.ip_address === 'string' ? comp.ip_address.trim() : '';
    const prefix = ip ? subnetPrefixOf(ip) : null;
    if (!prefix) {
      withoutIp.push(comp);
      continue;
    }
    const list = byPrefix.get(prefix) ?? [];
    list.push(comp);
    byPrefix.set(prefix, list);
  }

  const groups: SubnetGroup[] = [...byPrefix.entries()]
    .sort(([a], [b]) => compareSubnetPrefix(a, b))
    .map(([prefix, list]) => ({
      prefix,
      label: `${prefix}.x`,
      cidr: `${prefix}.0/24`,
      computers: [...list].sort((a, b) =>
        compareIpv4(String(a.ip_address ?? ''), String(b.ip_address ?? '')),
      ),
    }));

  return { groups, withoutIp };
}
