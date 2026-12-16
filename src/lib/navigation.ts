import { can } from './permissions';
import { byKey } from './modules';
import { IMPORTABLE_MODULES } from './import-config';
import type { Action, Grant } from '../types/domain';

export type NavIconName =
  | 'dashboard'
  | 'monitor'
  | 'radar'
  | 'it-assets'
  | 'software'
  | 'assets'
  | 'transfer'
  | 'stocktake'
  | 'qr'
  | 'import'
  | 'requests'
  | 'work-orders'
  | 'pm'
  | 'inventory'
  | 'vendors'
  | 'contracts'
  | 'depreciation'
  | 'disposals'
  | 'reports'
  | 'notifications'
  | 'users'
  | 'roles'
  | 'master-data'
  | 'settings'
  | 'local-data';

export type NavSubRoute = {
  path: string;
  label: string;
  permModule?: string;
  permAction?: Action;
  keywords?: string;
};

export type NavItemDef = {
  id: string;
  label: string;
  path: string;
  icon: NavIconName;
  permModule?: string;
  anyPermModules?: readonly string[];
  permAction?: Action;
  demoOnly?: boolean;
  keywords?: string;
  /** Related sub-pages grouped under this primary sidebar entry. */
  subRoutes?: NavSubRoute[];
};

export type NavGroupDef = {
  id: string;
  label: string;
  items: NavItemDef[];
};

export type SectionTabGroupDef = {
  id: string;
  title: string;
  tabs: NavSubRoute[];
};

export const masterDataSections: {
  id: string;
  title: string;
  description: string;
  keys: string[];
}[] = [
  {
    id: 'org',
    title: 'โครงสร้างองค์กรและสถานที่',
    description: 'บริษัท สาขา อาคาร สถานที่ตั้ง แผนก และรายชื่อพนักงาน',
    keys: ['companies', 'sites', 'buildings', 'locations', 'departments', 'employees'],
  },
  {
    id: 'catalog',
    title: 'หมวดหมู่และข้อมูลทรัพย์สิน',
    description: 'หมวดหมู่ ยี่ห้อ รุ่น ผู้ผลิต และหน่วยนับสำหรับทะเบียนและคลังอะไหล่',
    keys: [
      'asset_categories',
      'asset_subcategories',
      'brands',
      'asset_models',
      'manufacturers',
      'units',
    ],
  },
  {
    id: 'operations',
    title: 'การตั้งค่างานซ่อมและระบบ',
    description: 'หมวดหมู่งานซ่อม ระดับความสำคัญ (SLA) และค่าสถานะ',
    keys: ['maintenance_categories', 'priorities', 'status_values'],
  },
];

export const reportGroupOrder: { label: string; keys: string[] }[] = [
  {
    label: 'จัดการทรัพย์สิน',
    keys: ['assets', 'asset_assignments', 'asset_movements', 'asset_disposals'],
  },
  {
    label: 'ไอทีและซอฟต์แวร์',
    keys: ['software', 'software_installations', 'software_licenses', 'license_allocations'],
  },
  {
    label: 'ซ่อมบำรุงและคลังอะไหล่',
    keys: [
      'maintenance_requests',
      'work_orders',
      'pm_plans',
      'spare_parts',
      'inventory_transactions',
    ],
  },
  {
    label: 'จัดซื้อ สัญญา และการเงิน',
    keys: ['vendors', 'purchase_records', 'contracts', 'warranties', 'depreciation_records'],
  },
];

const MASTER_DATA_KEYS = masterDataSections.flatMap((s) => s.keys);
const REPORT_MODULE_KEYS = reportGroupOrder.flatMap((g) => g.keys);

export const navGroups: NavGroupDef[] = [
  {
    id: 'it',
    label: 'ไอทีและเครือข่าย',
    items: [
      {
        id: 'monitor',
        label: 'มอนิเตอร์คอมพิวเตอร์',
        path: '/monitor',
        icon: 'monitor',
        permModule: 'assets',
        keywords: 'monitor ping online offline ip subnet คอมพิวเตอร์ ออนไลน์ วงแลน',
      },
      {
        id: 'lan-discovery',
        label: 'สแกนเครือข่าย LAN',
        path: '/lan-discovery',
        icon: 'radar',
        permModule: 'assets',
        keywords: 'lan scan discovery network agent powershell สแกน วงแลน',
      },
      {
        id: 'it-assets',
        label: 'ทรัพย์สินไอที',
        path: '/it-assets',
        icon: 'it-assets',
        permModule: 'assets',
        keywords: 'it computer laptop desktop server printer เครื่องคอม',
      },
      {
        id: 'software-suite',
        label: 'ซอฟต์แวร์และไลเซนส์',
        path: '/software',
        icon: 'software',
        permModule: 'software',
        keywords: 'software license โปรแกรม ลิขสิทธิ์ ติดตั้ง จัดสรร',
        subRoutes: [
          {
            path: '/software',
            label: 'ซอฟต์แวร์',
            permModule: 'software',
            keywords: 'software app โปรแกรม',
          },
          {
            path: '/software-installations',
            label: 'การติดตั้งซอฟต์แวร์',
            permModule: 'software_installations',
            keywords: 'installations ติดตั้ง',
          },
          {
            path: '/licenses',
            label: 'สิทธิ์ใช้งานซอฟต์แวร์',
            permModule: 'software_licenses',
            keywords: 'license key ลิขสิทธิ์ สิทธิ์ใช้งาน',
          },
          {
            path: '/license-allocations',
            label: 'การจัดสรรสิทธิ์ใช้งาน',
            permModule: 'license_allocations',
            keywords: 'allocation จัดสรรสิทธิ์',
          },
        ],
      },
    ],
  },
  {
    id: 'assets',
    label: 'จัดการทรัพย์สิน',
    items: [
      {
        id: 'assets',
        label: 'ทะเบียนทรัพย์สิน',
        path: '/assets',
        icon: 'assets',
        permModule: 'assets',
        keywords: 'asset register ทะเบียน ทรัพย์สินทั้งหมด',
      },
      {
        id: 'assignments',
        label: 'มอบหมาย / โอนย้าย',
        path: '/asset-assignments',
        icon: 'transfer',
        permModule: 'asset_assignments',
        keywords: 'assign transfer move return loan มอบหมาย คืน ยืม โอนย้าย เคลื่อนย้าย',
        subRoutes: [
          {
            path: '/asset-assignments',
            label: 'การมอบหมาย / ยืม-คืน',
            permModule: 'asset_assignments',
            keywords: 'assign return loan มอบหมาย ยืม คืน',
          },
          {
            path: '/asset-movements',
            label: 'การเคลื่อนย้ายทรัพย์สิน',
            permModule: 'asset_movements',
            keywords: 'movement transfer relocate โอนย้าย เคลื่อนย้าย',
          },
        ],
      },
      {
        id: 'stocktake',
        label: 'ตรวจนับทรัพย์สิน',
        path: '/stocktake',
        icon: 'stocktake',
        permModule: 'assets',
        keywords: 'stocktake audit count ตรวจนับ สแกน',
      },
      {
        id: 'qr',
        label: 'ป้าย QR / บาร์โค้ด',
        path: '/qr',
        icon: 'qr',
        permModule: 'assets',
        keywords: 'qr barcode label sticker พิมพ์ป้าย คิวอาร์โค้ด บาร์โค้ด',
      },
      {
        id: 'asset-import',
        label: 'นำเข้าข้อมูล (Excel)',
        path: '/asset-import',
        icon: 'import',
        anyPermModules: IMPORTABLE_MODULES,
        permAction: 'create',
        keywords:
          'import csv excel template นำเข้า เทมเพลต ทรัพย์สิน ซอฟต์แวร์ ไลเซนส์ สิทธิ์ใช้งาน software license',
      },
    ],
  },
  {
    id: 'maintenance',
    label: 'ซ่อมบำรุงและคลังอะไหล่',
    items: [
      {
        id: 'maintenance-requests',
        label: 'รายการแจ้งซ่อม',
        path: '/maintenance/requests',
        icon: 'requests',
        permModule: 'maintenance_requests',
        keywords: 'request ticket แจ้งซ่อม เสีย',
      },
      {
        id: 'work-orders',
        label: 'ใบงานซ่อม',
        path: '/maintenance/work-orders',
        icon: 'work-orders',
        permModule: 'work_orders',
        keywords: 'work order wo repair ช่าง ซ่อม',
      },
      {
        id: 'preventive',
        label: 'แผนบำรุงรักษา (PM)',
        path: '/maintenance/preventive',
        icon: 'pm',
        permModule: 'pm_plans',
        keywords: 'pm preventive calendar history ปฏิทิน ประวัติ บำรุงรักษา',
        subRoutes: [
          {
            path: '/maintenance/preventive',
            label: 'แผนบำรุงรักษา (PM)',
            permModule: 'pm_plans',
            keywords: 'pm plan checklist แผนบำรุงรักษา',
          },
          {
            path: '/maintenance/calendar',
            label: 'ปฏิทินบำรุงรักษา',
            permModule: 'pm_plans',
            keywords: 'calendar schedule ปฏิทิน',
          },
          {
            path: '/maintenance/history',
            label: 'ประวัติซ่อมบำรุง',
            permModule: 'pm_plans',
            keywords: 'history log ประวัติซ่อม',
          },
        ],
      },
      {
        id: 'inventory',
        label: 'คลังอะไหล่',
        path: '/inventory',
        icon: 'inventory',
        permModule: 'spare_parts',
        keywords: 'spare parts inventory stock low เบิก รับ อะไหล่ สต็อกต่ำ',
        subRoutes: [
          {
            path: '/inventory',
            label: 'อะไหล่ทั้งหมด',
            permModule: 'spare_parts',
            keywords: 'spare parts อะไหล่',
          },
          {
            path: '/inventory/low-stock',
            label: 'สต็อกต่ำ',
            permModule: 'spare_parts',
            keywords: 'low stock ใกล้หมด สต็อกต่ำ',
          },
          {
            path: '/inventory/transactions',
            label: 'รายการเคลื่อนไหวสต็อก',
            permModule: 'inventory_transactions',
            keywords: 'stock transaction receive issue เบิก รับ ปรับยอด',
          },
        ],
      },
    ],
  },
  {
    id: 'commercial',
    label: 'จัดซื้อ สัญญา และการเงิน',
    items: [
      {
        id: 'vendors',
        label: 'ผู้ขายและจัดซื้อ',
        path: '/vendors',
        icon: 'vendors',
        permModule: 'vendors',
        keywords: 'vendor supplier purchase po ผู้ขาย จัดซื้อ ใบสั่งซื้อ',
        subRoutes: [
          {
            path: '/vendors',
            label: 'ผู้ขายและผู้ให้บริการ',
            permModule: 'vendors',
            keywords: 'vendor supplier ผู้ขาย',
          },
          {
            path: '/purchases',
            label: 'ข้อมูลการจัดซื้อ',
            permModule: 'purchase_records',
            keywords: 'purchase po invoice จัดซื้อ',
          },
        ],
      },
      {
        id: 'contracts',
        label: 'สัญญาและการรับประกัน',
        path: '/contracts',
        icon: 'contracts',
        permModule: 'contracts',
        keywords: 'contract warranty ma สัญญา รับประกัน หมดอายุ',
        subRoutes: [
          {
            path: '/contracts',
            label: 'สัญญา',
            permModule: 'contracts',
            keywords: 'contract ma สัญญา',
          },
          {
            path: '/warranty',
            label: 'การรับประกัน',
            permModule: 'warranties',
            keywords: 'warranty รับประกัน',
          },
        ],
      },
      {
        id: 'depreciation',
        label: 'ค่าเสื่อมราคา',
        path: '/depreciation',
        icon: 'depreciation',
        permModule: 'depreciation_records',
        keywords: 'depreciation finance บัญชี ค่าเสื่อม',
      },
      {
        id: 'disposals',
        label: 'การจำหน่ายทรัพย์สิน',
        path: '/disposals',
        icon: 'disposals',
        permModule: 'asset_disposals',
        keywords: 'disposal retire scrap จำหน่าย ปลดระวาง',
      },
    ],
  },
  {
    id: 'insights',
    label: 'รายงานและแจ้งเตือน',
    items: [
      {
        id: 'reports',
        label: 'รายงาน',
        path: '/reports',
        icon: 'reports',
        anyPermModules: REPORT_MODULE_KEYS,
        keywords: 'report export excel รายงาน ส่งออก',
      },
      {
        id: 'notifications',
        label: 'การแจ้งเตือน',
        path: '/notifications',
        icon: 'notifications',
        keywords: 'alert notification แจ้งเตือน',
      },
    ],
  },
  {
    id: 'admin',
    label: 'ตั้งค่าและผู้ดูแลระบบ',
    items: [
      {
        id: 'users',
        label: 'ผู้ใช้งาน',
        path: '/admin/users',
        icon: 'users',
        permModule: 'profiles',
        keywords: 'user profile account ผู้ใช้งาน บัญชี',
      },
      {
        id: 'roles',
        label: 'บทบาทและสิทธิ์',
        path: '/admin/roles',
        icon: 'roles',
        permModule: 'roles',
        keywords: 'role permission rbac บทบาท สิทธิ์',
      },
      {
        id: 'master-data',
        label: 'ข้อมูลหลัก',
        path: '/admin/master-data',
        icon: 'master-data',
        anyPermModules: MASTER_DATA_KEYS,
        keywords: 'master data company site building location department employee category brand model ข้อมูลหลัก',
      },
      {
        id: 'settings',
        label: 'ตั้งค่าและบันทึกใช้งาน',
        path: '/admin/settings',
        icon: 'settings',
        permModule: 'system_settings',
        keywords: 'setting config audit log ตั้งค่า บันทึกการใช้งาน',
        subRoutes: [
          {
            path: '/admin/settings',
            label: 'ตั้งค่าระบบ',
            permModule: 'system_settings',
            keywords: 'setting config ตั้งค่าระบบ',
          },
          {
            path: '/admin/audit-logs',
            label: 'บันทึกการใช้งาน',
            permModule: 'audit_logs',
            keywords: 'audit log history บันทึกการใช้งาน',
          },
        ],
      },
      {
        id: 'local-data',
        label: 'ข้อมูลบนเครื่อง / สำรองข้อมูล',
        path: '/local-data',
        icon: 'local-data',
        demoOnly: true,
        keywords: 'local backup restore สำรองข้อมูล กู้คืน',
      },
    ],
  },
];

const masterDataKeySet = new Set(MASTER_DATA_KEYS);

export function breadcrumbsForModule(
  moduleKey: string,
  title: string,
  pathname?: string,
): { label: string; to?: string }[] {
  if (masterDataKeySet.has(moduleKey)) {
    return [
      { label: 'ตั้งค่าและผู้ดูแลระบบ' },
      { label: 'ข้อมูลหลัก', to: '/admin/master-data' },
      { label: title },
    ];
  }
  const modPath = pathname || byKey[moduleKey]?.path || '';
  for (const group of navGroups) {
    for (const item of group.items) {
      if (item.path === modPath || item.permModule === moduleKey) {
        return [{ label: group.label }, { label: title }];
      }
      if (item.subRoutes?.some((sr) => sr.path === modPath || sr.permModule === moduleKey)) {
        return [{ label: group.label }, { label: title }];
      }
    }
  }
  return [{ label: title }];
}

function isSubRoutePermitted(route: NavSubRoute, grants: Grant[]): boolean {
  if (!route.permModule) return true;
  return can(grants, route.permModule, route.permAction ?? 'view');
}

export function pathMatchesRoute(pathname: string, routePath: string): boolean {
  if (pathname === routePath) return true;
  // Exact boundary check so '/assets' does not match '/asset-import'.
  return pathname.startsWith(routePath + '/');
}

export type ResolvedNavItem = NavItemDef & {
  resolvedPath: string;
  permittedSubRoutes: NavSubRoute[];
};

export function resolveNavGroup(
  group: NavGroupDef,
  grants: Grant[],
  demoMode: boolean,
): ResolvedNavItem[] {
  const result: ResolvedNavItem[] = [];
  for (const item of group.items) {
    if (item.demoOnly && !demoMode) continue;
    if (item.subRoutes?.length) {
      const permittedSubRoutes = item.subRoutes.filter((sr) => isSubRoutePermitted(sr, grants));
      if (!permittedSubRoutes.length) continue;
      result.push({
        ...item,
        resolvedPath: permittedSubRoutes[0].path,
        permittedSubRoutes,
      });
    } else {
      if (item.anyPermModules?.length) {
        const action = item.permAction ?? 'view';
        if (!item.anyPermModules.some((m) => can(grants, m, action))) continue;
      } else if (item.permModule && !can(grants, item.permModule, item.permAction ?? 'view')) {
        continue;
      }
      result.push({
        ...item,
        resolvedPath: item.path,
        permittedSubRoutes: [],
      });
    }
  }
  return result;
}

const masterDataPaths: string[] = masterDataSections
  .flatMap((s) => s.keys)
  .map((k) => byKey[k]?.path)
  .filter((p): p is string => Boolean(p));

export function isNavItemActive(item: ResolvedNavItem, pathname: string): boolean {
  if (item.id === 'master-data') {
    if (pathMatchesRoute(pathname, item.resolvedPath)) return true;
    return masterDataPaths.some((p) => pathMatchesRoute(pathname, p));
  }
  if (item.permittedSubRoutes.length > 0) {
    return item.permittedSubRoutes.some((sr) => pathMatchesRoute(pathname, sr.path));
  }
  return pathMatchesRoute(pathname, item.resolvedPath);
}

/**
 * Returns the contextual sub-navigation tab bar for the active pathname when
 * the current page belongs to a multi-view grouped section (e.g. Software &
 * Licenses, Maintenance PM / Calendar / History, Inventory / Low Stock / Stock
 * Transactions, etc.). Only displays on list/landing views, not item details.
 */
export function findSectionTabs(pathname: string, grants: Grant[]): NavSubRoute[] | null {
  for (const group of navGroups) {
    for (const item of group.items) {
      if (!item.subRoutes || item.subRoutes.length < 2) continue;
      const permitted = item.subRoutes.filter((sr) => isSubRoutePermitted(sr, grants));
      if (permitted.length < 2) continue;
      if (permitted.some((sr) => sr.path === pathname)) {
        return permitted;
      }
    }
  }
  return null;
}

export type NavSearchHit = {
  path: string;
  label: string;
  groupLabel: string;
  icon: NavIconName;
};

/**
 * Searches across every primary menu item AND every grouped sub-page so users
 * can jump straight to any screen (including sub-tabs like "สต็อกต่ำ" or
 * "ปฏิทินบำรุงรักษา") from the sidebar filter input.
 */
export function searchNavDestinations(
  rawQuery: string,
  grants: Grant[],
  demoMode: boolean,
): NavSearchHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const hits: NavSearchHit[] = [];
  const seen = new Set<string>();

  if ('แดชบอร์ดภาพรวม dashboard overview home'.includes(q)) {
    hits.push({
      path: '/dashboard',
      label: 'แดชบอร์ดภาพรวม',
      groupLabel: 'หน้าหลัก',
      icon: 'dashboard',
    });
    seen.add('/dashboard');
  }

  for (const group of navGroups) {
    const items = resolveNavGroup(group, grants, demoMode);
    for (const item of items) {
      if (item.permittedSubRoutes.length > 0) {
        for (const sr of item.permittedSubRoutes) {
          const hay = `${sr.label} ${sr.keywords ?? ''} ${item.label} ${group.label}`.toLowerCase();
          if (hay.includes(q) && !seen.has(sr.path)) {
            seen.add(sr.path);
            hits.push({
              path: sr.path,
              label: sr.label,
              groupLabel: group.label,
              icon: item.icon,
            });
          }
        }
      } else {
        const hay = `${item.label} ${item.keywords ?? ''} ${group.label}`.toLowerCase();
        if (hay.includes(q) && !seen.has(item.resolvedPath)) {
          seen.add(item.resolvedPath);
          hits.push({
            path: item.resolvedPath,
            label: item.label,
            groupLabel: group.label,
            icon: item.icon,
          });
        }
      }
    }
  }

  for (const section of masterDataSections) {
    for (const key of section.keys) {
      const mod = byKey[key];
      if (!mod || seen.has(mod.path) || !can(grants, mod.key, 'view')) continue;
      const hay = `${mod.title} ${mod.singular} ${mod.key} ${section.title} ข้อมูลหลัก master data`.toLowerCase();
      if (hay.includes(q)) {
        seen.add(mod.path);
        hits.push({
          path: mod.path,
          label: mod.title,
          groupLabel: 'ข้อมูลหลัก · ' + section.title,
          icon: 'master-data',
        });
      }
    }
  }
  return hits;
}
