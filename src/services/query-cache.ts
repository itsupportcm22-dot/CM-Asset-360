import type { QueryClient } from '@tanstack/react-query';

const OPERATIONAL_MODULES = new Set([
  'assets',
  'asset_assignments',
  'asset_movements',
  'asset_disposals',
  'maintenance_requests',
  'work_orders',
  'pm_plans',
  'spare_parts',
  'inventory_transactions',
  'software',
  'software_installations',
  'software_licenses',
  'license_allocations',
  'contracts',
  'warranties',
  'purchase_records',
  'depreciation_records',
  'stocktake_sessions',
  'stocktake_items',
  'discovered_devices',
]);

/**
 * Targeted React Query cache invalidation replacing blanket `qc.invalidateQueries()`.
 * Refreshes only queries affected by the mutated module instead of wiping unrelated caches.
 */
export async function invalidateModule(
  qc: QueryClient,
  moduleKey: string,
  entityId?: string,
): Promise<void> {
  const keys: unknown[][] = [
    ['รายการ', moduleKey],
    ['ref-options', moduleKey],
    ['ref-batch', moduleKey],
    ['ref', moduleKey],
    ['report', moduleKey],
  ];

  if (entityId) {
    keys.push(['record', moduleKey, entityId]);
    keys.push(['history', moduleKey, entityId]);
    keys.push(['attachments', moduleKey, entityId]);
  } else {
    keys.push(['record', moduleKey]);
  }

  // Module-specific secondary views & lookups
  if (moduleKey === 'assets') {
    keys.push(
      ['monitor-computers'],
      ['depreciation-dashboard'],
      ['lan-discovery-data'],
      ['stocktake-assets-lookup'],
      ['qr'],
      ['warranty'],
      ['employee-clearance'],
      ['dashboard-pending-discovered'],
    );
  } else if (moduleKey === 'asset_assignments' || moduleKey === 'asset_movements' || moduleKey === 'asset_disposals') {
    keys.push(['รายการ', 'assets'], ['record', 'assets'], ['monitor-computers'], ['employee-clearance']);
  } else if (moduleKey === 'work_orders') {
    keys.push(['รายการ', 'assets'], ['รายการ', 'maintenance_requests'], ['calendar-pm'], ['print-wo-parts']);
  } else if (moduleKey === 'maintenance_requests') {
    keys.push(['รายการ', 'work_orders']);
  } else if (moduleKey === 'pm_plans') {
    keys.push(['calendar-pm']);
  } else if (moduleKey === 'inventory_transactions') {
    keys.push(['รายการ', 'spare_parts'], ['record', 'spare_parts'], ['รายการ', 'work_orders'], ['print-wo-parts']);
  } else if (moduleKey === 'depreciation_records') {
    keys.push(['depreciation-dashboard']);
  } else if (moduleKey === 'discovered_devices') {
    keys.push(['lan-discovery-data'], ['dashboard-pending-discovered']);
  } else if (moduleKey === 'stocktake_sessions' || moduleKey === 'stocktake_items') {
    keys.push(['stocktake-sessions'], ['stocktake-items']);
  } else if (moduleKey === 'departments' || moduleKey === 'sites' || moduleKey === 'asset_categories' || moduleKey === 'buildings' || moduleKey === 'locations') {
    keys.push(
      ['departments-by-site'],
      ['dashboard-sites'],
      ['report-filter-refs'],
      ['qr-filter-refs'],
      ['bulk-edit-asset-lookups'],
      ['asset-autofill-lookups'],
      ['stocktake-master-lookups'],
      ['depreciation-dashboard'],
      ['lan-discovery-data'],
    );
  } else if (moduleKey === 'brands' || moduleKey === 'asset_models') {
    keys.push(['asset-autofill-lookups'], ['lan-discovery-data']);
  } else if (moduleKey === 'profiles' || moduleKey === 'roles' || moduleKey === 'user_roles' || moduleKey === 'role_permissions') {
    keys.push(['user-role-summary'], ['admin-users-auth-status'], ['role-permissions']);
  } else if (moduleKey === 'priorities') {
    keys.push(['priorities-map']);
  } else if (moduleKey === 'system_settings') {
    keys.push(['system-settings-map']);
  } else if (moduleKey === 'software' || moduleKey === 'software_licenses' || moduleKey === 'license_allocations') {
    keys.push(['รายการ', 'software_licenses'], ['employee-clearance']);
  }

  if (OPERATIONAL_MODULES.has(moduleKey)) {
    keys.push(['dashboard'], ['analytics'], ['alerts']);
  }

  await Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey })));
}
