import { useMemo } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import type { Module, Row } from '../types/domain';
import { all, getMany, list } from './data';

const FULL_LOAD_REFS = new Set([
  'companies',
  'sites',
  'buildings',
  'locations',
  'departments',
  'asset_categories',
  'asset_subcategories',
  'brands',
  'asset_models',
  'manufacturers',
  'maintenance_categories',
  'units',
  'vendors',
  'roles',
]);

const SLIM_REF_SELECT: Record<string, string> = {
  assets: 'id,code,name',
  employees: 'id,code,name',
  vendors: 'id,code,name',
  departments: 'id,code,name',
  sites: 'id,code,name',
  companies: 'id,code,name',
  buildings: 'id,code,name',
  locations: 'id,code,name',
  asset_categories: 'id,code,name',
  asset_subcategories: 'id,code,name',
  brands: 'id,code,name',
  asset_models: 'id,code,name',
  manufacturers: 'id,code,name',
  maintenance_categories: 'id,code,name',
  units: 'id,code,name',
  software: 'id,name',
  software_licenses: 'id,name',
  spare_parts: 'id,code,name',
  maintenance_requests: 'id,code,description',
  work_orders: 'id,code',
  profiles: 'id,name,email',
  roles: 'id,name',
};

export function labelOf(row: Row): string {
  const code = row.code ? String(row.code).trim() : '';
  const name = row.name ? String(row.name).trim() : '';
  if (code && name && code.toLowerCase() !== name.toLowerCase()) {
    return `${code} · ${name}`;
  }
  return String(name || code || row.description || row.email || row.id);
}

export function useLabels(
  module: Module,
  rows: Row[],
  includeOptions = true,
  extraIdsByField?: Record<string, string[]>,
) {
  const qc = useQueryClient();
  const refFields = useMemo(() => module.fields.filter((f) => f.ref), [module.fields]);

  const uniqueRefs = useMemo(() => [...new Set(refFields.map((f) => f.ref!))], [refFields]);

  // 1) Cacheable dropdown options query (full load for master tables, top 100 slim for large operational tables).
  const optionState = useQueries({
    queries: uniqueRefs.map((ref) => ({
      queryKey: ['ref-options', ref],
      queryFn: async () => {
        const select = SLIM_REF_SELECT[ref] ?? '*';
        const fetched = FULL_LOAD_REFS.has(ref)
          ? await all(ref, { select, sort: 'name', ascending: true })
          : (await list(ref, { size: 100, select })).rows;
        return Object.fromEntries(fetched.map((r) => [r.id, labelOf(r)]));
      },
      enabled: includeOptions,
      staleTime: FULL_LOAD_REFS.has(ref) ? 300000 : 120000,
    })),
    combine: (results) => ({
      maps: results.map((r) => r.data ?? {}),
      fetched: results.map((r) => r.isFetched),
      stamp: results.map((r) => r.dataUpdatedAt).join(','),
    }),
  });

  const optionMapByRef = useMemo(() => {
    const map: Record<string, Record<string, string>> = {};
    uniqueRefs.forEach((ref, idx) => {
      if (includeOptions) {
        map[ref] = optionState.maps[idx] ?? {};
      } else {
        // Reuse already-warm option cache even when includeOptions=false to skip redundant getMany calls!
        const cached = qc.getQueryData<Record<string, string>>(['ref-options', ref]);
        map[ref] = cached ?? {};
      }
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uniqueRefs, includeOptions, optionState.stamp, qc]);

  // 2) Batch-fetch ONLY missing IDs not already present in the option cache (gated until option query settles).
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
        for (const extraId of extraIdsByField?.[field.key] ?? []) {
          if (extraId && !known[extraId]) ids.add(extraId);
        }
      }
      out[ref] = [...ids].sort();
    }
    return out;
  }, [uniqueRefs, refFields, rows, extraIdsByField, optionMapByRef]);

  const missingState = useQueries({
    queries: uniqueRefs.map((ref, idx) => {
      const ids = missingByRef[ref] ?? [];
      const optionSettled = !includeOptions || Boolean(optionState.fetched[idx]);
      return {
        queryKey: ['ref-batch', ref, ids.join(',')],
        queryFn: async () => {
          const select = SLIM_REF_SELECT[ref] ?? '*';
          const fetched = await getMany(ref, ids, select);
          return Object.fromEntries(fetched.map((r) => [r.id, labelOf(r)]));
        },
        enabled: ids.length > 0 && optionSettled,
        staleTime: 120000,
      };
    }),
    combine: (results) => ({
      maps: results.map((r) => r.data ?? {}),
      stamp: results.map((r) => r.dataUpdatedAt).join(','),
    }),
  });

  return useMemo(() => {
    const mergedByRef: Record<string, Record<string, string>> = {};
    uniqueRefs.forEach((ref, idx) => {
      mergedByRef[ref] = {
        ...(optionMapByRef[ref] ?? {}),
        ...(missingState.maps[idx] ?? {}),
      };
    });
    return Object.fromEntries(refFields.map((field) => [field.key, mergedByRef[field.ref!] ?? {}]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refFields, uniqueRefs, optionMapByRef, missingState.stamp]);
}
