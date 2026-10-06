import { addDays, format } from 'date-fns';
import { supabase, isDemo } from '../lib/supabase';
import { byKey } from '../lib/modules';
import { createDemo, demoUser } from './demo';
import type { Row, Value } from '../types/domain';
let db = createDemo();
export type ListOptions = {
  search?: string;
  filters?: Record<string, string>;
  page?: number;
  size?: number;
  sort?: string;
  ascending?: boolean;
  from?: string;
  to?: string;
};
export async function list(key: string, options: ListOptions = {}) {
  const {
    search = '',
    filters = {},
    page = 0,
    size = 20,
    sort = 'created_at',
    ascending = false,
    from,
    to,
  } = options;
  const warrantyField = key === 'warranty_overview' ? 'end_date' : 'warranty_end';
  const today = format(new Date(), 'yyyy-MM-dd');
  const warrantyThrough = format(
    addDays(new Date(), Number(filters.__warranty) || 30),
    'yyyy-MM-dd',
  );
  if (isDemo) {
    let rows = [...(db[key] ?? [])];
    if (key === 'warranty_overview')
      rows = [
        ...db.assets
          .filter((a) => a.warranty_end)
          .map((a) => ({
            ...a,
            asset_id: a.id,
            asset_code: a.code,
            start_date: a.warranty_start,
            end_date: a.warranty_end,
            provider: a.warranty_provider,
            source: 'assets',
          })),
        ...db.warranties.map((w) => ({
          ...w,
          name: db.assets.find((a) => a.id === w.asset_id)?.name,
          asset_code: db.assets.find((a) => a.id === w.asset_id)?.code,
          department_id: db.assets.find((a) => a.id === w.asset_id)?.department_id,
          source: 'warranties',
        })),
      ];
    if (key === 'software_licenses')
      rows = rows.map((r) => ({
        ...r,
        allocated_quantity: db.license_allocations.filter((a) => a.license_id === r.id).length,
        available_quantity:
          Number(r.purchased_quantity) -
          db.license_allocations.filter((a) => a.license_id === r.id).length,
      }));
    if (filters.__warranty)
      rows = rows.filter(
        (r) =>
          r[warrantyField] &&
          (filters.__warranty === 'expired'
            ? String(r[warrantyField]) < today
            : filters.__warranty === 'active'
              ? String(r[warrantyField]) >= today
              : String(r[warrantyField]) >= today && String(r[warrantyField]) <= warrantyThrough),
      );
    if (filters.__it) rows = rows.filter((r) => r.it_type);
    if (filters.__low_stock)
      rows = rows.filter((r) => Number(r.quantity) <= Number(r.minimum_quantity));
    if (search)
      rows = rows.filter((row) =>
        Object.values(row).some((v) =>
          String(v ?? '')
            .toLowerCase()
            .includes(search.toLowerCase()),
        ),
      );
    for (const [k, v] of Object.entries(filters))
      if (v && !k.startsWith('__')) rows = rows.filter((r) => String(r[k]) === v);
    if (from) rows = rows.filter((r) => String(r.created_at) >= from);
    if (to) rows = rows.filter((r) => String(r.created_at) <= to + 'T23:59:59.999Z');
    rows.sort(
      (a, b) =>
        String(a[sort] ?? '').localeCompare(String(b[sort] ?? ''), undefined, { numeric: true }) *
        (ascending ? 1 : -1),
    );
    return { rows: rows.slice(page * size, (page + 1) * size), count: rows.length };
  }
  if (!supabase) throw new Error('Supabase is not configured.');
  let q = supabase
    .from(
      filters.__it
        ? 'it_asset_register'
        : filters.__low_stock
          ? 'low_stock_parts'
          : key === 'software_licenses'
            ? 'license_balances'
            : key,
    )
    .select('*', { count: 'exact' });
  const clean = search.replace(/[,%().\\]/g, ' ').trim();
  const searchFields =
    key === 'warranty_overview' ? ['name', 'asset_code', 'provider'] : byKey[key]?.search;
  if (clean && searchFields?.length)
    q = q.or(searchFields.map((k) => `${k}.ilike.%${clean}%`).join(','));
  for (const [k, v] of Object.entries(filters)) if (v && !k.startsWith('__')) q = q.eq(k, v);
  if (filters.__warranty === 'expired') q = q.lt(warrantyField, today);
  else if (filters.__warranty) {
    q = q.gte(warrantyField, today);
    if (filters.__warranty !== 'active') q = q.lte(warrantyField, warrantyThrough);
  }
  if (from) q = q.gte('created_at', from);
  if (to) q = q.lte('created_at', to + 'T23:59:59.999Z');
  const { data, error, count } = await q
    .order(sort, { ascending })
    .range(page * size, (page + 1) * size - 1);
  if (error) throw error;
  return { rows: (data ?? []) as Row[], count: count ?? 0 };
}
export async function get(key: string, id: string) {
  if (isDemo) return db[key]?.find((r) => r.id === id) ?? null;
  const { data, error } = await supabase!.from(key).select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data as Row | null;
}
export async function save(
  key: string,
  values: Record<string, Value | undefined>,
  id?: string,
): Promise<Row> {
  const data = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v === '' ? null : v]));
  if (isDemo) {
    const backup = structuredClone(db);
    try {
      const old = id ? db[key].find((r) => r.id === id) : null;
      const record = {
        ...old,
        ...data,
        id: id ?? crypto.randomUUID(),
        created_at: old?.created_at ?? new Date().toISOString(),
        created_by: old?.created_by ?? demoUser,
        updated_at: new Date().toISOString(),
      } as Row;
      if (byKey[key]?.prefix && !record.code)
        record.code =
          byKey[key].prefix +
          '-' +
          (['MR', 'WO'].includes(byKey[key].prefix!) ? new Date().getFullYear() + '-' : '') +
          String(db[key].length + 1).padStart(6, '0');
      if (record.code && db[key].some((r) => r.code === record.code && r.id !== id))
        throw new Error('This code already exists.');
      if (key === 'spare_parts' && !id) record.quantity = 0;
      if (key === 'maintenance_requests' && !id && record.status !== 'New')
        throw new Error('New maintenance requests must start with New status.');
      if (key === 'work_orders') {
        if (!id && !['Open', 'Assigned'].includes(String(record.status)))
          throw new Error('Start a work order as Open or Assigned.');
        if (record.request_id) {
          const request = db.maintenance_requests.find((r) => r.id === record.request_id);
          if (request?.asset_id !== record.asset_id)
            throw new Error('The request and work order must reference the same asset.');
          if (db.work_orders.some((w) => w.request_id === record.request_id && w.id !== id))
            throw new Error('This request already has a work order.');
        }
        if (old && record.status !== old.status) {
          if (['Closed', 'Cancelled'].includes(String(old.status)))
            throw new Error('Closed or cancelled orders cannot be reopened.');
          if (
            (record.status === 'Verified' && old.status !== 'Completed') ||
            (record.status === 'Closed' && old.status !== 'Verified')
          )
            throw new Error('Complete, verify, then close the work order.');
          if (record.status === 'Completed' && (!record.repair_details || !record.started_at))
            throw new Error('Record a start time and repair details before completing.');
          if (record.status === 'In Progress')
            record.started_at = record.started_at || new Date().toISOString();
          if (record.status === 'Completed')
            record.finished_at = record.finished_at || new Date().toISOString();
        }
        if (record.request_id) {
          const request = db.maintenance_requests.find((r) => r.id === record.request_id);
          if (request) {
            request.status =
              record.status === 'Completed'
                ? 'Resolved'
                : record.status === 'Closed'
                  ? 'Closed'
                  : record.status === 'In Progress'
                    ? 'In Progress'
                    : 'Assigned';
            request.responded_at = request.responded_at || new Date().toISOString();
          }
        }
      }
      if (key === 'assets' && old) {
        for (const field of [
          'employee_id',
          'custodian_id',
          'location_id',
          'department_id',
          'site_id',
          'building_id',
        ])
          if (record[field] !== old[field] && record[field] !== null)
            throw new Error('Use assignment or movement to change ownership and location.');
        if (
          record.status !== old.status &&
          ['retired', 'disposed', 'assigned', 'loaned'].includes(String(record.status))
        )
          throw new Error('Use the assignment or disposal workflow for this status.');
      }

      if (key === 'inventory_transactions') {
        const part = db.spare_parts.find((p) => p.id === record.part_id);
        if (!part) throw new Error('Select a valid spare part.');
        const qty = Number(record.quantity),
          delta = record.kind === 'Issue' ? -qty : qty;
        if (qty === 0 || (record.kind !== 'Adjust' && qty < 0))
          throw new Error('Enter a positive quantity.');
        if (Number(part.quantity) + delta < 0)
          throw new Error('Insufficient stock. Receive stock before issuing parts.');
        record.unit_cost =
          record.kind === 'Issue'
            ? (part.average_cost ?? 0)
            : (record.unit_cost ?? part.average_cost ?? 0);
        if (record.work_order_id) {
          const order = db.work_orders.find((w) => w.id === record.work_order_id);
          if (
            !order ||
            ['Completed', 'Verified', 'Closed', 'Cancelled'].includes(String(order.status))
          )
            throw new Error('Select an open work order.');
          if (record.kind === 'Return') {
            const previous = db.inventory_transactions.filter(
              (t) => t.part_id === record.part_id && t.work_order_id === record.work_order_id,
            );
            const remaining = previous.reduce(
              (n, t) =>
                n +
                (t.kind === 'Issue'
                  ? Number(t.quantity)
                  : t.kind === 'Return'
                    ? -Number(t.quantity)
                    : 0),
              0,
            );
            if (qty > remaining)
              throw new Error('Cannot return more parts than were issued to this work order.');
            const remainingCost = previous.reduce(
              (n, t) =>
                n +
                (t.kind === 'Issue' ? 1 : t.kind === 'Return' ? -1 : 0) *
                  Number(t.quantity) *
                  Number(t.unit_cost ?? 0),
              0,
            );
            record.unit_cost = remainingCost / remaining;
          }
          order.parts_cost =
            Number(order.parts_cost ?? 0) +
            (record.kind === 'Issue' ? qty : record.kind === 'Return' ? -qty : 0) *
              Number(record.unit_cost ?? 0);
          order.total_cost =
            Number(order.parts_cost ?? 0) +
            Number(order.labor_cost ?? 0) +
            Number(order.repair_cost ?? 0);
        }
        part.quantity = Number(part.quantity) + delta;
      }
      if (['asset_assignments', 'asset_movements', 'asset_disposals'].includes(key)) {
        const asset = db.assets.find((a) => a.id === record.asset_id);
        if (!asset) throw new Error('Select an asset.');
        if (asset.status === 'disposed') throw new Error('This asset has already been disposed.');
        if (key === 'asset_assignments') {
          asset.employee_id = record.kind === 'return' ? null : record.employee_id;
          asset.department_id = record.department_id || asset.department_id;
          asset.custodian_id = record.custodian_id || asset.custodian_id;
          asset.status =
            record.kind === 'return' ? 'in stock' : record.kind === 'loan' ? 'loaned' : 'assigned';
        }
        if (key === 'asset_movements') {
          record.from_location_id = asset.location_id;
          record.from_employee_id = asset.employee_id;
          for (const field of ['location', 'employee', 'department', 'site', 'building'])
            if (record['to_' + field + '_id']) asset[field + '_id'] = record['to_' + field + '_id'];
        }
        if (key === 'asset_disposals') {
          record.approval_status = 'Pending';
          record.approved_by = null;
        }
      }
      if (key === 'license_allocations') {
        const license = db.software_licenses.find((l) => l.id === record.license_id);
        const allocated = db.license_allocations.filter(
          (l) => l.license_id === record.license_id && l.id !== id,
        ).length;
        if (!license || allocated >= Number(license.purchased_quantity))
          throw new Error('No license seats are available.');
      }
      db[key] = id ? db[key].map((r) => (r.id === id ? record : r)) : [record, ...db[key]];
      await audit(key, id ? 'UPDATE' : 'CREATE', record.id, old, record);
      return record;
    } catch (error) {
      db = backup;
      throw error;
    }
  }
  const q = id ? supabase!.from(key).update(data).eq('id', id) : supabase!.from(key).insert(data);
  const { data: result, error } = await q.select().single();
  if (error) throw error;
  return result as Row;
}
export async function remove(key: string, id: string) {
  if (isDemo) {
    const row = db[key].find((r) => r.id === id);
    db[key] = db[key].filter((r) => r.id !== id);
    await audit(key, 'DELETE', id, row, null);
    return;
  }
  const { error } = await supabase!.from(key).delete().eq('id', id);
  if (error) throw error;
}
export async function audit(
  module: string,
  action: string,
  entityId: string | null = null,
  oldValue: unknown = null,
  newValue: unknown = null,
) {
  if (isDemo) {
    db.audit_logs.unshift({
      id: crypto.randomUUID(),
      module,
      action,
      entity_id: entityId,
      actor_id: demoUser,
      created_at: new Date().toISOString(),
      old_value: JSON.stringify(oldValue),
      new_value: JSON.stringify(newValue),
    });
    return;
  }
  const { error } = await supabase!.rpc('record_client_event', {
    p_module: module,
    p_action: action,
    p_entity: entityId,
  });
  if (error) throw error;
}
export async function all(key: string, options: ListOptions = {}) {
  const result: Row[] = [];
  for (let page = 0; ; page++) {
    const batch = await list(key, { ...options, page, size: 500 });
    result.push(...batch.rows);
    if (result.length >= batch.count || !batch.rows.length) break;
    if (result.length > 50000) throw new Error('Narrow the filters to fewer than 50,000 records.');
  }
  return result;
}
export async function rpc(name: string, args: Record<string, Value> = {}) {
  if (isDemo) {
    if (name === 'approve_disposal') {
      const record = db.asset_disposals.find((r) => r.id === args.p_id);
      if (!record || record.approval_status === 'Approved')
        throw new Error('This disposal is not pending approval.');
      const asset = db.assets.find((a) => a.id === record.asset_id);
      if (!asset || asset.status === 'disposed') throw new Error('This asset is already disposed.');
      record.approval_status = 'Approved';
      record.approved_by = demoUser;
      asset.status = record.method === 'retire' ? 'retired' : 'disposed';
      asset.employee_id = null;
      await audit('asset_disposals', 'APPROVE', record.id, null, record);
      return null;
    }
    if (name === 'generate_pm_orders') {
      let count = 0;
      for (const plan of db.pm_plans.filter(
        (p) => p.active && String(p.next_maintenance) <= new Date().toISOString().slice(0, 10),
      )) {
        await save('work_orders', {
          asset_id: plan.asset_id,
          technician_id: plan.technician_id,
          priority: 'Medium',
          status: 'Open',
          scheduled_date: plan.next_maintenance,
          repair_details: plan.checklist,
        });
        const next = new Date(String(plan.next_maintenance));
        const months: Record<string, number> = {
          monthly: 1,
          quarterly: 3,
          'six-monthly': 6,
          yearly: 12,
        };
        if (months[String(plan.recurrence)])
          next.setMonth(next.getMonth() + months[String(plan.recurrence)]);
        else
          next.setDate(
            next.getDate() +
              (plan.recurrence === 'weekly'
                ? 7
                : plan.recurrence === 'custom'
                  ? Number(plan.interval_days)
                  : 1),
          );
        plan.next_maintenance = next.toISOString().slice(0, 10);
        count++;
      }
      return count;
    }
    return null;
  }
  const { data, error } = await supabase!.rpc(name, args);
  if (error) throw error;
  return data;
}
