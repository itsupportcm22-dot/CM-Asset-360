import { useQuery } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { list, localToday, rpc, save, saveMany } from './data';
import { demoUser } from './demo';
import { isDemo } from '../lib/supabase';
import { loadLocal } from './local-store';
import type { Row, Value } from '../types/domain';

const ALERT_PRIO: Record<string, number> = {
  'SLA breached': 1,
  'PM overdue': 2,
  'SLA near breach': 3,
  'Low stock': 4,
  'Work Order assigned': 5,
  'PM due': 6,
  'Contract expiring': 7,
  'License expiring': 8,
  'Warranty expiring': 9,
};

export async function readAlert(id: string) {
  if (!isDemo) return rpc('read_alert', { p_key: id });
  const existing = (await list('notifications', { filters: { dedupe_key: id }, size: 1 })).rows[0];
  if (!existing) await save('notifications', { name: 'อ่านแล้ว', dedupe_key: id, is_read: true });
}

export async function readAllAlerts(ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return;
  if (!isDemo) {
    // Single bulk RPC call (chunks of 500 if ever larger) instead of N+1 sequential calls!
    for (let i = 0; i < unique.length; i += 500) {
      await rpc('read_alerts', { p_keys: unique.slice(i, i + 500) as unknown as Value });
    }
    return;
  }
  const tables = (await loadLocal()).tables;
  const existing = new Set((tables.notifications ?? []).map((n) => String(n.dedupe_key ?? '')));
  const toInsert = unique
    .filter((id) => !existing.has(id))
    .map((id) => ({ name: 'อ่านแล้ว', dedupe_key: id, is_read: true }));
  if (toInsert.length) await saveMany('notifications', toInsert);
}

function settingInt(settings: Row[], name: string, fallback: number): number {
  const raw = settings.find((s) => s.name === name)?.value;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function useAlerts() {
  return useQuery({
    queryKey: ['alerts'],
    staleTime: 60000,
    refetchInterval: 60000,
    queryFn: async (): Promise<Row[]> => {
      if (!isDemo) return (await rpc('alerts')) as Row[];
      const tables = (await loadLocal()).tables;
      const settings = tables.system_settings ?? [];
      const warrantyDays = settingInt(settings, 'warranty_warning_days', 30);
      const licenseDays = settingInt(settings, 'license_warning_days', 30);

      const today = localToday();
      const pmSoon = format(addDays(new Date(), 7), 'yyyy-MM-dd');
      const warrantySoon = format(addDays(new Date(), warrantyDays), 'yyyy-MM-dd');
      const licenseSoon = format(addDays(new Date(), licenseDays), 'yyyy-MM-dd');
      const readSet = new Set(
        (tables.notifications ?? [])
          .filter((n) => Boolean(n.is_read) && n.dedupe_key)
          .map((n) => String(n.dedupe_key)),
      );
      const assetById = new Map((tables.assets ?? []).map((a) => [a.id, a]));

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
            name: r.code && r.name ? `${r.code} · ${r.name}` : (r.name ?? r.code),
            kind: 'Warranty expiring',
            link: '/assets/' + r.id,
          })),
        ...(tables.warranties ?? [])
          .filter(
            (w) =>
              w.end_date && String(w.end_date) >= today && String(w.end_date) <= warrantySoon,
          )
          .map((w) => {
            const asset = assetById.get(String(w.asset_id ?? ''));
            return {
              ...w,
              id: 'warranty:warranties:' + w.id,
              name:
                asset?.code && asset?.name
                  ? `${asset.code} · ${asset.name}`
                  : (asset?.name ?? asset?.code ?? w.provider ?? 'การรับประกันเพิ่มเติม'),
              kind: 'Warranty expiring',
              link: '/warranty/' + w.id,
            };
          }),
      ];

      const nowMs = Date.now();
      const combined: Row[] = [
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
      ];

      combined.sort(
        (a, b) =>
          (ALERT_PRIO[String(a.kind)] ?? 99) - (ALERT_PRIO[String(b.kind)] ?? 99) ||
          a.id.localeCompare(b.id),
      );

      return combined.slice(0, 500).map((r) => ({
        ...r,
        is_read: readSet.has(r.id),
      }));
    },
  });
}
