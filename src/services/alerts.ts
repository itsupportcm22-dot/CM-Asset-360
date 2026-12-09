import { useQuery } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { list, localToday, rpc, save } from './data';
import { demoUser } from './demo';
import { isDemo } from '../lib/supabase';
import { loadLocal } from './local-store';
import type { Row } from '../types/domain';

export async function readAlert(id: string) {
  if (!isDemo) return rpc('read_alert', { p_key: id });
  const existing = (await list('notifications', { filters: { dedupe_key: id }, size: 1 })).rows[0];
  if (!existing) await save('notifications', { name: 'อ่านแล้ว', dedupe_key: id, is_read: true });
}

export async function readAllAlerts(ids: string[]) {
  for (const id of ids) {
    await readAlert(id);
  }
}

function settingInt(settings: Row[], name: string, fallback: number): number {
  const raw = settings.find((s) => s.name === name)?.value;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function useAlerts() {
  return useQuery({
    queryKey: ['alerts'],
    refetchInterval: 60000,
    queryFn: async (): Promise<Row[]> => {
      if (!isDemo) return (await rpc('alerts')) as Row[];
      // Single IndexedDB read instead of 7 parallel full-snapshot reads!
      const tables = (await loadLocal()).tables;
      const settings = tables.system_settings ?? [];
      const warrantyDays = settingInt(settings, 'warranty_warning_days', 30);
      const licenseDays = settingInt(settings, 'license_warning_days', 30);

      const today = localToday();
      const pmSoon = format(addDays(new Date(), 7), 'yyyy-MM-dd');
      const warrantySoon = format(addDays(new Date(), warrantyDays), 'yyyy-MM-dd');
      const licenseSoon = format(addDays(new Date(), licenseDays), 'yyyy-MM-dd');
      const receipts = tables.notifications ?? [];

      const warrantyAlerts: Row[] = [
        ...(tables.assets ?? [])
          .filter(
            (r) =>
              r.warranty_end &&
              String(r.warranty_end) >= today &&
              String(r.warranty_end) <= warrantySoon,
          )
          .map((r) => ({
            ...r,
            id: 'warranty:assets:' + r.id,
            kind: 'Warranty expiring',
            link: '/assets/' + r.id,
          })),
        ...(tables.warranties ?? [])
          .filter(
            (w) =>
              w.end_date && String(w.end_date) >= today && String(w.end_date) <= warrantySoon,
          )
          .map((w) => {
            const asset = (tables.assets ?? []).find((a) => a.id === w.asset_id);
            return {
              ...w,
              id: 'warranty:warranties:' + w.id,
              name: asset?.name ?? asset?.code ?? w.provider ?? 'การรับประกันเพิ่มเติม',
              kind: 'Warranty expiring',
              link: '/warranty/' + w.id,
            };
          }),
      ];

      const nowMs = Date.now();
      return [
        ...(tables.spare_parts ?? [])
          .filter((r) => Number(r.quantity) <= Number(r.minimum_quantity))
          .map((r) => ({
            ...r,
            id: 'stock:' + r.id,
            kind: 'Low stock',
            link: '/inventory/' + r.id,
          })),
        ...(tables.pm_plans ?? [])
          .filter((r) => r.active && String(r.next_maintenance) <= pmSoon)
          .map((r) => ({
            ...r,
            id: 'pm:' + r.id,
            kind: String(r.next_maintenance) < today ? 'PM overdue' : 'PM due',
            link: '/maintenance/preventive/' + r.id,
          })),
        ...warrantyAlerts,
        ...(tables.software_licenses ?? [])
          .filter(
            (r) =>
              r.expiration_date &&
              String(r.expiration_date) >= today &&
              String(r.expiration_date) <= licenseSoon,
          )
          .map((r) => ({
            ...r,
            id: 'license:' + r.id,
            kind: 'License expiring',
            link: '/licenses/' + r.id,
          })),
        ...(tables.contracts ?? [])
          .filter((r) => {
            if (!r.end_date) return false;
            const warnDays = Number(r.warning_days) > 0 ? Number(r.warning_days) : 30;
            const contractSoon = format(addDays(new Date(), warnDays), 'yyyy-MM-dd');
            return String(r.end_date) >= today && String(r.end_date) <= contractSoon;
          })
          .map((r) => ({
            ...r,
            id: 'contract:' + r.id,
            kind: 'Contract expiring',
            link: '/contracts/' + r.id,
          })),
        ...(tables.work_orders ?? [])
          .filter((r) => {
            if (['Completed', 'Verified', 'Closed', 'Cancelled'].includes(String(r.status)))
              return false;
            const res = Number(r.resolution_hours ?? 48);
            const resp = Number(r.response_hours ?? 24);
            const target = r.started_at ? res : Math.min(resp, res);
            return nowMs - new Date(String(r.created_at)).getTime() > target * 3600000 * 0.8;
          })
          .map((r) => {
            const res = Number(r.resolution_hours ?? 48);
            const resp = Number(r.response_hours ?? 24);
            const target = r.started_at ? res : Math.min(resp, res);
            const breached = nowMs - new Date(String(r.created_at)).getTime() > target * 3600000;
            return {
              ...r,
              id: 'sla:' + r.id,
              name: r.code,
              kind: breached ? 'SLA breached' : 'SLA near breach',
              link: '/maintenance/work-orders/' + r.id,
            };
          }),
        ...(tables.work_orders ?? [])
          .filter(
            (r) =>
              r.technician_id === demoUser &&
              !['Closed', 'Cancelled'].includes(String(r.status)),
          )
          .map((r) => ({
            ...r,
            id: 'assigned:' + r.id,
            name: r.code,
            kind: 'Work Order assigned',
            link: '/maintenance/work-orders/' + r.id,
          })),
      ].map((r) => ({
        ...r,
        is_read: receipts.some((n) => n.dedupe_key === r.id && n.is_read),
      }));
    },
  });
}
