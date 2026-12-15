import { useQuery } from '@tanstack/react-query';
import { list } from './data';
import { theme } from '../lib/theme';

const fallbackSla: Record<string, { response_hours: number; resolution_hours: number }> = {
  Critical: { response_hours: 2, resolution_hours: 8 },
  High: { response_hours: 4, resolution_hours: 24 },
  Medium: { response_hours: 8, resolution_hours: 48 },
  Low: { response_hours: 24, resolution_hours: 72 },
};

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function usePriorities(enabled = true) {
  return useQuery({
    queryKey: ['priorities-map'],
    enabled,
    staleTime: 300000,
    placeholderData: fallbackSla,
    queryFn: async () => {
      const res = await list('priorities', { size: 50, select: 'id,code,name,response_hours,resolution_hours' });
      const map: Record<string, { response_hours: number; resolution_hours: number }> = {
        ...fallbackSla,
      };
      for (const row of res.rows) {
        const name = String(row.name ?? '').trim();
        const code = String(row.code ?? '').trim();
        const entry = {
          response_hours: Number(row.response_hours ?? 24),
          resolution_hours: Number(row.resolution_hours ?? 48),
        };
        if (name) map[name] = entry;
        if (code) map[code] = entry;
      }
      return map;
    },
  });
}

const fallbackSettings = {
  companyName: theme.name,
  warrantyWarningDays: 30,
  licenseWarningDays: 30,
  raw: {} as Record<string, string>,
};

export function useSystemSettings() {
  return useQuery({
    queryKey: ['system-settings-map'],
    staleTime: 300000,
    placeholderData: fallbackSettings,
    queryFn: async () => {
      const res = await list('system_settings', { size: 100, select: 'id,name,value' });
      const map: Record<string, string> = {};
      for (const row of res.rows) {
        if (row.name) map[String(row.name)] = String(row.value ?? '');
      }
      return {
        companyName: map.company_name || theme.name,
        warrantyWarningDays: positiveInt(map.warranty_warning_days, 30),
        licenseWarningDays: positiveInt(map.license_warning_days, 30),
        raw: map,
      };
    },
  });
}
