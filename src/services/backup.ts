import { all, audit, localToday } from './data';
import { isDemo } from '../lib/supabase';
import type { Row } from '../types/domain';

export const BACKUP_TABLES = [
  'companies',
  'sites',
  'buildings',
  'locations',
  'departments',
  'employees',
  'asset_categories',
  'asset_subcategories',
  'brands',
  'asset_models',
  'manufacturers',
  'vendors',
  'maintenance_categories',
  'units',
  'priorities',
  'status_values',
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
  'profiles',
  'roles',
  'role_permissions',
  'user_roles',
  'system_settings',
] as const;

export type BackupSnapshotResult = {
  filename: string;
  tableCount: number;
  totalRows: number;
  skippedTables: string[];
};

export async function exportFullDatabaseSnapshot(): Promise<BackupSnapshotResult> {
  const tables: Record<string, Row[]> = {};
  const counts: Record<string, number> = {};
  const skippedTables: string[] = [];

  // Fetch 4 tables concurrently so backup stays fast without saturating connections.
  const CONCURRENCY = 4;
  for (let i = 0; i < BACKUP_TABLES.length; i += CONCURRENCY) {
    const batch = BACKUP_TABLES.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (table) => {
        try {
          const rows = await all(table);
          tables[table] = rows;
          counts[table] = rows.length;
        } catch {
          skippedTables.push(table);
        }
      }),
    );
  }

  await audit('system_settings', 'EXPORT').catch(() => undefined);

  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const filename = `cm-asset-360-backup-${localToday()}-${hh}${mm}.json`;

  const payload = {
    version: 1,
    app: 'CM Asset 360',
    mode: isDemo ? 'demo' : 'supabase',
    exported_at: now.toISOString(),
    table_count: Object.keys(tables).length,
    total_rows: Object.values(counts).reduce((sum, n) => sum + n, 0),
    counts,
    skipped_tables: skippedTables,
    tables,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return {
    filename,
    tableCount: payload.table_count,
    totalRows: payload.total_rows,
    skippedTables,
  };
}
