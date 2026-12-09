import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { Module, Row } from '../types/domain';
import { getMany, list } from './data';

const labelOf = (row: Row) => String(row.name ?? row.code ?? row.description ?? row.id);

export function useLabels(module: Module, rows: Row[], includeOptions = true) {
  const refFields = useMemo(() => module.fields.filter((f) => f.ref), [module.fields]);

  // Deduplicate by target ref table so e.g. employee_id + custodian_id only query `employees` once.
  const uniqueRefs = useMemo(
    () => [...new Set(refFields.map((f) => f.ref!))],
    [refFields],
  );

  // 1) Cacheable dropdown options query (independent of current table page/rows).
  const optionQueries = useQueries({
    queries: uniqueRefs.map((ref) => ({
      queryKey: ['ref-options', ref],
      queryFn: async () => {
        const res = await list(ref, { size: 100 });
        return Object.fromEntries(res.rows.map((r) => [r.id, labelOf(r)]));
      },
      enabled: includeOptions,
      staleTime: 120000,
    })),
  });

  const optionMapByRef = useMemo(() => {
    const map: Record<string, Record<string, string>> = {};
    uniqueRefs.forEach((ref, idx) => {
      map[ref] = optionQueries[idx]?.data ?? {};
    });
    return map;
  }, [uniqueRefs, optionQueries]);

  // 2) Batch-fetch ONLY missing IDs not already present in the option cache using one .in() query per ref!
  const missingByRef = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const ref of uniqueRefs) {
      const known = optionMapByRef[ref] ?? {};
      const ids = new Set<string>();
      for (const field of refFields) {
        if (field.ref !== ref) continue;
        for (const row of rows) {
          const val = row[field.key];
          if (val && typeof val === 'string' && !known[val]) ids.add(val);
        }
      }
      out[ref] = [...ids].sort();
    }
    return out;
  }, [uniqueRefs, refFields, rows, optionMapByRef]);

  const missingQueries = useQueries({
    queries: uniqueRefs.map((ref) => {
      const ids = missingByRef[ref] ?? [];
      return {
        queryKey: ['ref-batch', ref, ids.join(',')],
        queryFn: async () => {
          const fetched = await getMany(ref, ids);
          return Object.fromEntries(fetched.map((r) => [r.id, labelOf(r)]));
        },
        enabled: ids.length > 0,
        staleTime: 120000,
      };
    }),
  });

  return useMemo(() => {
    const mergedByRef: Record<string, Record<string, string>> = {};
    uniqueRefs.forEach((ref, idx) => {
      mergedByRef[ref] = {
        ...(optionMapByRef[ref] ?? {}),
        ...(missingQueries[idx]?.data ?? {}),
      };
    });
    return Object.fromEntries(refFields.map((field) => [field.key, mergedByRef[field.ref!] ?? {}]));
  }, [refFields, uniqueRefs, optionMapByRef, missingQueries]);
}
