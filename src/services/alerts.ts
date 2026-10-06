import { useQuery } from '@tanstack/react-query';
import { list, rpc } from './data';
import { isDemo } from '../lib/supabase';
import type { Row } from '../types/domain';
export const read = new Set<string>();
export function useAlerts() {
  return useQuery({
    queryKey: ['alerts'],
    refetchInterval: 60000,
    queryFn: async (): Promise<Row[]> => {
      if (!isDemo) return (await rpc('alerts')) as Row[];
      const [parts, pm, assets, licenses, contracts, orders] = await Promise.all(
        ['spare_parts', 'pm_plans', 'assets', 'software_licenses', 'contracts', 'work_orders'].map(
          (k) => list(k, { size: 500 }),
        ),
      );
      const today = new Date().toISOString().slice(0, 10),
        soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
      return [
        ...parts.rows
          .filter((r) => Number(r.quantity) <= Number(r.minimum_quantity))
          .map((r) => ({
            ...r,
            id: 'stock:' + r.id,
            kind: 'Low stock',
            link: '/inventory/' + r.id,
          })),
        ...pm.rows
          .filter((r) => r.active && String(r.next_maintenance) <= soon)
          .map((r) => ({
            ...r,
            id: 'pm:' + r.id,
            kind: String(r.next_maintenance) < today ? 'PM overdue' : 'PM due',
            link: '/maintenance/preventive/' + r.id,
          })),
        ...assets.rows
          .filter(
            (r) =>
              r.warranty_end && String(r.warranty_end) >= today && String(r.warranty_end) <= soon,
          )
          .map((r) => ({
            ...r,
            id: 'warranty:' + r.id,
            kind: 'Warranty expiring',
            link: '/assets/' + r.id,
          })),
        ...licenses.rows
          .filter(
            (r) =>
              r.expiration_date &&
              String(r.expiration_date) >= today &&
              String(r.expiration_date) <= soon,
          )
          .map((r) => ({
            ...r,
            id: 'license:' + r.id,
            kind: 'License expiring',
            link: '/licenses/' + r.id,
          })),
        ...contracts.rows
          .filter((r) => r.end_date && String(r.end_date) >= today && String(r.end_date) <= soon)
          .map((r) => ({
            ...r,
            id: 'contract:' + r.id,
            kind: 'Contract expiring',
            link: '/contracts/' + r.id,
          })),
        ...orders.rows
          .filter(
            (r) =>
              !['Completed', 'Verified', 'Closed', 'Cancelled'].includes(String(r.status)) &&
              Date.now() - new Date(String(r.created_at)).getTime() >
                Number(r.resolution_hours ?? 48) * 3600000 * 0.8,
          )
          .map((r) => ({
            ...r,
            id: 'sla:' + r.id,
            name: r.code,
            kind: 'SLA near breach / breached',
            link: '/maintenance/work-orders/' + r.id,
          })),
      ].map((r) => ({ ...r, is_read: read.has(r.id) }));
    },
  });
}
