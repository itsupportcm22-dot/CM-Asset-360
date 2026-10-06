import { useQueries } from '@tanstack/react-query';
import type { Module, Row } from '../types/domain';
import { get, list } from './data';
export function useLabels(module: Module, rows: Row[], includeOptions = true) {
  const fields = module.fields.filter((f) => f.ref);
  const results = useQueries({
    queries: fields.map((field) => ({
      queryKey: ['labels', field.ref, includeOptions, rows.map((r) => r[field.key]).join(',')],
      queryFn: async () => {
        const initial = includeOptions ? await list(field.ref!, { size: 100 }) : { rows: [] };
        const map = Object.fromEntries(
          initial.rows.map((r) => [r.id, String(r.name ?? r.code ?? r.id)]),
        );
        for (const id of new Set(rows.map((r) => r[field.key]).filter(Boolean)))
          if (!map[String(id)]) {
            const row = await get(field.ref!, String(id));
            if (row) map[row.id] = String(row.name ?? row.code ?? row.id);
          }
        return map;
      },
      staleTime: 60000,
    })),
  });
  return Object.fromEntries(fields.map((field, i) => [field.key, results[i].data ?? {}]));
}
