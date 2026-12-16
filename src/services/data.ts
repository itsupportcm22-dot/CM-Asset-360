import { addDays, addMonths, format } from 'date-fns';
import { supabase, isDemo } from '../lib/supabase';
import { byKey } from '../lib/modules';
import { createDemo, demoUser } from './demo';
import type { Row, Value } from '../types/domain';
import { loadLocal, localTransaction } from './local-store';
import { uuid } from '../lib/uuid';

let db: Record<string, Row[]> = isDemo ? createDemo() : {};

export type ListOptions = {
  search?: string;
  filters?: Record<string, string>;
  page?: number;
  size?: number;
  sort?: string;
  ascending?: boolean;
  from?: string;
  to?: string;
  select?: string;
  skipCount?: boolean;
};

function dateBoundaryIso(raw: string, endOfDay: boolean): string {
  if (raw.includes('T')) return raw;
  const parsed = new Date(`${raw}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}`);
  return Number.isNaN(parsed.getTime())
    ? raw + (endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z')
    : parsed.toISOString();
}

export function localToday() {
  return format(new Date(), 'yyyy-MM-dd');
}

function sanitizePostgrestSearch(input: string): string {
  // Keep dots (.) so IP addresses (192.168.1.10) and emails remain searchable.
  // Strip PostgREST logic operators/wildcards that could break .or() filter syntax.
  return input.replace(/[,()%*\\"]/g, ' ').replace(/\s+/g, ' ').trim();
}

function localDateOffset(days: number) {
  return format(addDays(new Date(), days), 'yyyy-MM-dd');
}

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
  const today = localToday();
  const warrantyThrough = format(
    addDays(new Date(), Number(filters.__warranty) || 30),
    'yyyy-MM-dd',
  );
  if (isDemo) {
    const tables = (await loadLocal()).tables;
    let rows = [...(tables[key] ?? [])];
    if (key === 'warranty_overview')
      rows = [
        ...tables.assets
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
        ...tables.warranties.map((w) => {
          const asset = tables.assets.find((a) => a.id === w.asset_id);
          return {
            ...w,
            name: asset?.name,
            asset_code: asset?.code,
            department_id: asset?.department_id,
            source: 'warranties',
          };
        }),
      ];
    if (key === 'software_licenses')
      rows = rows.map((r) => {
        const allocated = tables.license_allocations.filter((a) => a.license_id === r.id).length;
        return {
          ...r,
          allocated_quantity: allocated,
          available_quantity: Number(r.purchased_quantity) - allocated,
        };
      });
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
    if (filters.__open === 'true') {
      if (key === 'maintenance_requests')
        rows = rows.filter((r) => !['Resolved', 'Closed', 'Cancelled'].includes(String(r.status)));
      else if (key === 'work_orders')
        rows = rows.filter(
          (r) => !['Completed', 'Verified', 'Closed', 'Cancelled'].includes(String(r.status)),
        );
    }
    if (filters.__overdue === 'true' && key === 'pm_plans') {
      rows = rows.filter((r) => Boolean(r.active) && Boolean(r.next_maintenance) && String(r.next_maintenance) < today);
    }
    if (filters.__expiring && key === 'software_licenses') {
      const days = Math.max(1, Number(filters.__expiring) || 30);
      const through = localDateOffset(days);
      rows = rows.filter((r) => {
        const exp = String(r.expiration_date ?? '');
        return Boolean(exp) && exp >= today && exp <= through;
      });
    }
    if (search) {
      const needle = search.toLowerCase();
      rows = rows.filter((row) =>
        Object.values(row).some((v) => String(v ?? '').toLowerCase().includes(needle)),
      );
    }
    for (const [k, v] of Object.entries(filters))
      if (v && !k.startsWith('__')) rows = rows.filter((r) => String(r[k]) === v);
    if (from) rows = rows.filter((r) => String(r.created_at) >= dateBoundaryIso(from, false));
    if (to) rows = rows.filter((r) => String(r.created_at) <= dateBoundaryIso(to, true));
    rows.sort((a, b) => {
      const cmp =
        String(a[sort] ?? '').localeCompare(String(b[sort] ?? ''), undefined, { numeric: true }) *
        (ascending ? 1 : -1);
      return cmp !== 0 ? cmp : String(a.id ?? '').localeCompare(String(b.id ?? ''));
    });
    return { rows: rows.slice(page * size, (page + 1) * size), count: rows.length };
  }
  if (!supabase) throw new Error('ยังไม่ได้ตั้งค่า Supabase');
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
    .select(options.select ?? '*', options.skipCount ? undefined : { count: 'exact' });
  const clean = sanitizePostgrestSearch(search);
  const searchFields =
    key === 'warranty_overview' ? ['name', 'asset_code', 'provider'] : byKey[key]?.search;
  if (clean && searchFields?.length)
    q = q.or(searchFields.map((k) => `${k}.ilike."%${clean}%"`).join(','));
  for (const [k, v] of Object.entries(filters)) if (v && !k.startsWith('__')) q = q.eq(k, v);
  if (filters.__warranty === 'expired') q = q.lt(warrantyField, today);
  else if (filters.__warranty) {
    q = q.gte(warrantyField, today);
    if (filters.__warranty !== 'active') q = q.lte(warrantyField, warrantyThrough);
  }
  if (filters.__open === 'true') {
    if (key === 'maintenance_requests') q = q.not('status', 'in', '("Resolved","Closed","Cancelled")');
    else if (key === 'work_orders')
      q = q.not('status', 'in', '("Completed","Verified","Closed","Cancelled")');
  }
  if (filters.__overdue === 'true' && key === 'pm_plans') {
    q = q.eq('active', true).lt('next_maintenance', today);
  }
  if (filters.__expiring && key === 'software_licenses') {
    const days = Math.max(1, Number(filters.__expiring) || 30);
    q = q.gte('expiration_date', today).lte('expiration_date', localDateOffset(days));
  }
  if (from) q = q.gte('created_at', dateBoundaryIso(from, false));
  if (to) q = q.lte('created_at', dateBoundaryIso(to, true));
  q = q.order(sort, { ascending });
  if (sort !== 'id') q = q.order('id', { ascending: true });
  const { data, error, count } = await q.range(page * size, (page + 1) * size - 1);
  if (error) throw error;
  return { rows: (data ?? []) as unknown as Row[], count: count ?? (data?.length ?? 0) };
}

export async function get(key: string, id: string) {
  if (isDemo) return (await loadLocal()).tables[key]?.find((r) => r.id === id) ?? null;
  const { data, error } = await supabase!.from(key).select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data as Row | null;
}

export async function getMany(key: string, ids: string[], select = '*'): Promise<Row[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return [];
  if (isDemo) {
    const idSet = new Set(unique);
    return ((await loadLocal()).tables[key] ?? []).filter((r) => idSet.has(r.id));
  }
  // Batch large ID lists so PostgREST query URLs stay well below HTTP 414 URI limits.
  const CHUNK_SIZE = 100;
  const CONCURRENCY = 4;
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
    chunks.push(unique.slice(i, i + CHUNK_SIZE));
  }
  const out: Row[] = [];
  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    const batch = chunks.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (chunk) => {
        const { data, error } = await supabase!.from(key).select(select).in('id', chunk);
        if (error) throw error;
        return (data ?? []) as unknown as Row[];
      }),
    );
    for (const rows of results) out.push(...rows);
  }
  return out;
}

export async function save(
  key: string,
  values: Record<string, Value | undefined>,
  id?: string,
): Promise<Row> {
  return isDemo ? mutateLocal(() => saveInside(key, values, id)) : saveInside(key, values, id);
}

async function mutateLocal<T>(action: () => Promise<T>): Promise<T> {
  return localTransaction(async (tables) => {
    db = tables;
    return action();
  });
}

export async function saveLocalUser(
  values: Record<string, Value | undefined>,
  id?: string,
  roleIds?: string[],
): Promise<Row> {
  if (!isDemo) throw new Error('การเพิ่มข้อมูลผู้ใช้บนเครื่องใช้ได้เฉพาะโหมดทดลอง');
  return mutateLocal(async () => {
    const selected = roleIds === undefined ? undefined : [...new Set(roleIds)];
    if (selected?.some((roleId) => !db.roles.some((role) => role.id === roleId)))
      throw new Error('ไม่พบบทบาทที่เลือก กรุณาโหลดรายการบทบาทใหม่');
    const user = await saveInside('profiles', values, id);
    if (selected !== undefined) {
      const existing = db.user_roles.filter((assignment) => assignment.user_id === user.id);
      for (const assignment of existing)
        if (!selected.includes(String(assignment.role_id)))
          await removeInside('user_roles', assignment.id);
      for (const roleId of selected)
        if (!existing.some((assignment) => assignment.role_id === roleId))
          await saveInside('user_roles', { user_id: user.id, role_id: roleId });
    }
    return user;
  });
}

function syncAssetMaintenanceStatus(assetId: string, workOrderId: string, status: string) {
  const asset = db.assets.find((a) => a.id === assetId);
  if (!asset || ['disposed', 'retired'].includes(String(asset.status))) return;
  if (['In Progress', 'Waiting Parts', 'Waiting Vendor'].includes(status)) {
    asset.status = 'under maintenance';
  } else if (
    ['Completed', 'Verified', 'Closed', 'Cancelled'].includes(status) &&
    asset.status === 'under maintenance'
  ) {
    const otherActive = db.work_orders.some(
      (w) =>
        w.asset_id === assetId &&
        w.id !== workOrderId &&
        ['In Progress', 'Waiting Parts', 'Waiting Vendor'].includes(String(w.status)),
    );
    if (!otherActive) {
      asset.status = asset.employee_id ? 'assigned' : 'active';
    }
  }
}

async function saveInside(
  key: string,
  values: Record<string, Value | undefined>,
  id?: string,
): Promise<Row> {
  const data = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v === '' ? null : v]));
  if (isDemo) {
    const backup = structuredClone(db);
    try {
      const table = db[key] ?? [];
      const old = id ? table.find((r) => r.id === id) : null;
      const record = {
        ...old,
        ...data,
        id: id ?? uuid(),
        created_at: old?.created_at ?? new Date().toISOString(),
        created_by: old?.created_by ?? demoUser,
        updated_at: new Date().toISOString(),
      } as Row;
      if (key === 'profiles') {
        record.name = String(record.name ?? '').trim();
        if (!record.name) throw new Error('กรุณาระบุชื่อผู้ใช้งาน');
        record.email = record.email ? String(record.email).trim().toLowerCase() : null;
        if (
          record.email &&
          db.profiles.some(
            (profile) =>
              profile.id !== id &&
              String(profile.email ?? '').trim().toLowerCase() === record.email,
          )
        )
          throw new Error('มีอีเมลผู้ใช้งานนี้ในระบบแล้ว');
      }
      for (const field of byKey[key]?.fields ?? []) {
        if (
          field.ref &&
          record[field.key] &&
          !db[field.ref]?.some((r) => r.id === record[field.key])
        )
          throw new Error(`ไม่พบ${field.label}ที่อ้างอิง กรุณาเลือกข้อมูลที่มีอยู่ในระบบ`);
      }
      if (byKey[key]?.prefix && !record.code) {
        let sequence = db[key].length + 1;
        const prefix =
          byKey[key].prefix +
          '-' +
          (['MR', 'WO'].includes(byKey[key].prefix!) ? new Date().getFullYear() + '-' : '');
        while (db[key].some((r) => r.code === prefix + String(sequence).padStart(6, '0')))
          sequence++;
        record.code = prefix + String(sequence).padStart(6, '0');
      }
      if (key === 'stocktake_sessions' && !record.code) {
        const listRows = db.stocktake_sessions ?? [];
        let sequence = listRows.length + 1;
        const prefix = `AUD-${new Date().getFullYear()}-`;
        while (listRows.some((r) => r.code === prefix + String(sequence).padStart(6, '0')))
          sequence++;
        record.code = prefix + String(sequence).padStart(6, '0');
      }
      if (record.code && (db[key] ?? []).some((r) => r.code === record.code && r.id !== id))
        throw new Error('มีรหัสนี้ในระบบแล้ว');
      if (
        (key === 'roles' || key === 'system_settings') &&
        record.name &&
        (db[key] ?? []).some(
          (r) =>
            r.id !== id &&
            String(r.name ?? '').trim().toLowerCase() === String(record.name).trim().toLowerCase(),
        )
      )
        throw new Error('มีชื่อรายการนี้ในระบบแล้ว');
      if (key === 'depreciation_records') {
        if (
          record.asset_id &&
          (db.depreciation_records ?? []).some((r) => r.asset_id === record.asset_id && r.id !== id)
        )
          throw new Error('ทรัพย์สินนี้มีข้อมูลค่าเสื่อมราคาอยู่แล้ว');
        if (
          record.salvage_value != null &&
          record.acquisition_cost != null &&
          Number(record.salvage_value) > Number(record.acquisition_cost)
        )
          throw new Error('มูลค่าซากต้องไม่เกินต้นทุนการได้มา');
      }
      if (
        key === 'software_installations' &&
        (db.software_installations ?? []).some(
          (r) =>
            r.id !== id &&
            r.software_id === record.software_id &&
            r.asset_id === record.asset_id,
        )
      )
        throw new Error('ซอฟต์แวร์นี้ถูกบันทึกติดตั้งบนทรัพย์สินดังกล่าวแล้ว');
      if (
        key === 'stocktake_items' &&
        (db.stocktake_items ?? []).some(
          (r) =>
            r.id !== id &&
            r.session_id === record.session_id &&
            r.asset_id === record.asset_id,
        )
      )
        throw new Error('ทรัพย์สินนี้อยู่ในรอบตรวจนับนี้แล้ว');
      if (key === 'software_licenses' && id) {
        const usedSeats = (db.license_allocations ?? []).filter((l) => l.license_id === id).length;
        if (Number(record.purchased_quantity) < usedSeats)
          throw new Error(`ไม่สามารถลดจำนวนสิทธิ์ต่ำกว่าจำนวนที่จัดสรรแล้ว (${usedSeats} สิทธิ์)`);
      }
      if (key === 'spare_parts' && !id) record.quantity = 0;
      if (key === 'maintenance_requests' && !id && record.status !== 'New')
        throw new Error('รายการแจ้งซ่อมใหม่ต้องเริ่มด้วยสถานะแจ้งใหม่');
      if (key === 'work_orders') {
        record.total_cost =
          Number(record.parts_cost ?? 0) +
          Number(record.repair_cost ?? 0) +
          Number(record.labor_cost ?? 0);
        if (!id && !['Open', 'Assigned'].includes(String(record.status)))
          throw new Error('ใบงานซ่อมใหม่ต้องเริ่มด้วยสถานะเปิดงานหรือมอบหมายแล้ว');
        if (record.request_id) {
          const request = db.maintenance_requests.find((r) => r.id === record.request_id);
          if (request?.asset_id !== record.asset_id)
            throw new Error('รายการแจ้งซ่อมและใบงานต้องอ้างอิงทรัพย์สินเดียวกัน');
          if (
            db.work_orders.some(
              (w) => w.request_id === record.request_id && w.id !== id && w.status !== 'Cancelled',
            )
          )
            throw new Error('รายการแจ้งซ่อมนี้มีใบงานที่เปิดอยู่แล้ว');
        }
        if (old && record.status !== old.status) {
          if (['Closed', 'Cancelled'].includes(String(old.status)))
            throw new Error('ไม่สามารถเปิดใบงานที่ปิดหรือยกเลิกแล้วได้');
          if (
            (record.status === 'Verified' && old.status !== 'Completed') ||
            (record.status === 'Closed' && old.status !== 'Verified')
          )
            throw new Error('กรุณาซ่อมเสร็จและตรวจรับก่อนปิดใบงาน');
          if (
            record.status === 'Completed' &&
            (!String(record.repair_details ?? '').trim() || !record.started_at)
          )
            throw new Error('กรุณาบันทึกเวลาเริ่มและรายละเอียดการซ่อมก่อนระบุว่าซ่อมเสร็จ');
          if (record.status === 'In Progress')
            record.started_at = record.started_at || new Date().toISOString();
          if (record.status === 'Completed')
            record.finished_at = record.finished_at || new Date().toISOString();
          if (record.status === 'Verified') {
            record.verified_by = demoUser;
            record.verified_at = new Date().toISOString();
          }
          if (record.status === 'Closed') {
            record.closed_by = demoUser;
            record.closed_at = new Date().toISOString();
          }
        }
        if (record.request_id) {
          const request = db.maintenance_requests.find((r) => r.id === record.request_id);
          if (request) {
            const st = String(record.status);
            request.status =
              st === 'Closed'
                ? 'Closed'
                : st === 'Completed' || st === 'Verified'
                  ? 'Resolved'
                  : st === 'Cancelled'
                    ? ['Closed', 'Cancelled'].includes(String(request.status))
                      ? request.status
                      : 'New'
                    : ['In Progress', 'Waiting Parts', 'Waiting Vendor'].includes(st)
                      ? st
                      : 'Assigned';
            request.responded_at = request.responded_at || new Date().toISOString();
            if (['Completed', 'Verified', 'Closed'].includes(st)) {
              request.resolved_at = request.resolved_at || new Date().toISOString();
            }
          }
        }
        if (record.asset_id) {
          syncAssetMaintenanceStatus(String(record.asset_id), record.id, String(record.status));
        }
        if (record.status === 'Completed' && record.pm_plan_id) {
          const plan = db.pm_plans.find((p) => p.id === record.pm_plan_id);
          if (plan) plan.last_maintenance = format(new Date(String(record.finished_at)), 'yyyy-MM-dd');
        }
      }
      if (key === 'assets') {
        if (old) {
          if (old.status === 'disposed') throw new Error('ทรัพย์สินนี้จำหน่ายแล้ว ไม่สามารถแก้ไขได้');
          if (
            record.status !== old.status &&
            ['retired', 'disposed', 'assigned', 'loaned'].includes(String(record.status))
          )
            throw new Error('กรุณาเปลี่ยนสถานะนี้ผ่านขั้นตอนมอบหมายหรือจำหน่ายทรัพย์สิน');
        }
        // Mirror DB hierarchy auto-derivation: location -> building -> site -> company, or department -> site.
        if (!record.building_id && record.location_id) {
          const loc = db.locations.find((l) => l.id === record.location_id);
          if (loc?.building_id) record.building_id = loc.building_id;
        }
        if (!record.site_id && record.building_id) {
          const bldg = db.buildings.find((b) => b.id === record.building_id);
          if (bldg?.site_id) record.site_id = bldg.site_id;
        }
        if (!record.site_id && record.department_id) {
          const dept = db.departments.find((d) => d.id === record.department_id);
          if (dept?.site_id) record.site_id = dept.site_id;
        }
        if (!record.company_id && record.site_id) {
          const site = db.sites.find((s) => s.id === record.site_id);
          if (site?.company_id) record.company_id = site.company_id;
        }
      }

      if (key === 'inventory_transactions') {
        const part = db.spare_parts.find((p) => p.id === record.part_id);
        if (!part) throw new Error('กรุณาเลือกอะไหล่ที่มีอยู่ในระบบ');
        const qty = Number(record.quantity);
        const delta = record.kind === 'Issue' ? -qty : qty;
        if (qty === 0 || (record.kind !== 'Adjust' && qty < 0))
          throw new Error('กรุณาระบุจำนวนมากกว่าศูนย์');
        if (Number(part.quantity) + delta < 0)
          throw new Error('สต็อกไม่เพียงพอ กรุณารับอะไหล่เข้าคลังก่อนเบิก');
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
            throw new Error('กรุณาเลือกใบงานซ่อมที่ยังเปิดอยู่');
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
            if (qty > remaining) throw new Error('ไม่สามารถคืนอะไหล่เกินจำนวนที่เบิกให้ใบงานนี้');
            const remainingCost = previous.reduce(
              (n, t) =>
                n +
                (t.kind === 'Issue' ? 1 : t.kind === 'Return' ? -1 : 0) *
                  Number(t.quantity) *
                  Number(t.unit_cost ?? 0),
              0,
            );
            record.unit_cost = remaining > 0 ? remainingCost / remaining : 0;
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
        if (record.kind === 'Receive' && Number(part.quantity) + qty > 0) {
          part.average_cost =
            (Number(part.quantity) * Number(part.average_cost ?? 0) +
              qty * Number(record.unit_cost ?? 0)) /
            (Number(part.quantity) + qty);
        }
        part.quantity = Number(part.quantity) + delta;
      }
      if (['asset_assignments', 'asset_movements', 'asset_disposals'].includes(key)) {
        const asset = db.assets.find((a) => a.id === record.asset_id);
        if (!asset) throw new Error('กรุณาเลือกทรัพย์สิน');
        if (asset.status === 'disposed') throw new Error('ทรัพย์สินนี้จำหน่ายแล้ว');
        if (key === 'asset_assignments') {
          asset.employee_id = record.kind === 'return' ? null : record.employee_id;
          asset.department_id = record.department_id || asset.department_id;
          asset.custodian_id =
            record.kind === 'return'
              ? (record.custodian_id ?? null)
              : (record.custodian_id || asset.custodian_id);
          asset.status =
            record.kind === 'return' ? 'in stock' : record.kind === 'loan' ? 'loaned' : 'assigned';
        }
        if (key === 'asset_movements') {
          if (
            !record.to_location_id &&
            !record.to_employee_id &&
            !record.to_department_id &&
            !record.to_site_id &&
            !record.to_building_id
          )
            throw new Error('กรุณาระบุปลายทางอย่างน้อย 1 รายการ');
          record.from_location_id = asset.location_id;
          record.from_employee_id = asset.employee_id;
          // Auto-derive hierarchy when moving location across buildings/sites.
          let buildingId = record.to_building_id ?? null;
          let siteId = record.to_site_id ?? null;
          if (record.to_location_id && !buildingId) {
            buildingId = db.locations.find((l) => l.id === record.to_location_id)?.building_id ?? null;
          }
          if (buildingId && !siteId) {
            siteId = db.buildings.find((b) => b.id === buildingId)?.site_id ?? null;
          }
          const companyId = siteId
            ? db.sites.find((s) => s.id === siteId)?.company_id ?? asset.company_id
            : asset.company_id;
          if (record.to_location_id) asset.location_id = record.to_location_id;
          if (record.to_employee_id) asset.employee_id = record.to_employee_id;
          if (record.to_department_id) asset.department_id = record.to_department_id;
          if (buildingId) asset.building_id = buildingId;
          if (siteId) asset.site_id = siteId;
          if (companyId) asset.company_id = companyId;
        }
        if (key === 'asset_disposals') {
          if (
            db.asset_disposals.some(
              (d) => d.asset_id === record.asset_id && d.approval_status === 'Pending',
            )
          )
            throw new Error('ทรัพย์สินนี้มีคำขอจำหน่ายที่รออนุมัติอยู่แล้ว');
          record.approval_status = 'Pending';
          record.approved_by = null;
          record.approved_at = null;
        }
      }
      if (key === 'license_allocations') {
        if (Boolean(record.asset_id) === Boolean(record.employee_id))
          throw new Error('กรุณาเลือกทรัพย์สินหรือพนักงานอย่างใดอย่างหนึ่ง');
        if (
          record.asset_id &&
          db.license_allocations.some(
            (l) => l.id !== id && l.license_id === record.license_id && l.asset_id === record.asset_id,
          )
        )
          throw new Error('ทรัพย์สินนี้ได้รับสิทธิ์ใช้งานนี้แล้ว');
        if (
          record.employee_id &&
          db.license_allocations.some(
            (l) =>
              l.id !== id &&
              l.license_id === record.license_id &&
              l.employee_id === record.employee_id,
          )
        )
          throw new Error('พนักงานนี้ได้รับสิทธิ์ใช้งานนี้แล้ว');
        const license = db.software_licenses.find((l) => l.id === record.license_id);
        const allocated = db.license_allocations.filter(
          (l) => l.license_id === record.license_id && l.id !== id,
        ).length;
        if (!license || allocated >= Number(license.purchased_quantity))
          throw new Error('ไม่มีสิทธิ์ใช้งานคงเหลือ');
      }
      if (!db[key]) db[key] = [];
      db[key] = id ? db[key].map((r) => (r.id === id ? record : r)) : [record, ...db[key]];
      await auditInside(key, id ? 'UPDATE' : 'CREATE', record.id, old, record);
      return record;
    } catch (error) {
      db = backup;
      throw error;
    }
  }
  const payload: Record<string, unknown> = { ...data };
  if (
    key === 'work_orders' &&
    typeof payload.checklist_results === 'string' &&
    payload.checklist_results.trim().startsWith('[')
  ) {
    try {
      payload.checklist_results = JSON.parse(payload.checklist_results);
    } catch {
      // Leave as string if malformed.
    }
  }
  const q = id
    ? supabase!.from(key).update(payload).eq('id', id)
    : supabase!.from(key).insert(payload);
  const { data: result, error } = await q.select().single();
  if (error) throw error;
  return result as Row;
}

export async function saveMany(
  key: string,
  items: Record<string, Value | undefined>[],
): Promise<Row[]> {
  if (!items.length) return [];
  if (isDemo) {
    return mutateLocal(async () => {
      const created: Row[] = [];
      for (const values of items) {
        created.push(await saveInside(key, values));
      }
      return created;
    });
  }
  const results: Row[] = [];
  for (let i = 0; i < items.length; i += 200) {
    const batch = items
      .slice(i, i + 200)
      .map((values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v === '' ? null : v])));
    const { data, error } = await supabase!.from(key).insert(batch).select();
    if (error) throw error;
    results.push(...((data ?? []) as Row[]));
  }
  return results;
}

export async function updateMany(
  key: string,
  ids: string[],
  patch: Record<string, Value | undefined>,
): Promise<void> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return;
  if (isDemo) {
    await mutateLocal(async () => {
      for (const id of unique) {
        await saveInside(key, patch, id);
      }
    });
    return;
  }
  const clean = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === '' ? null : v]));
  // Keep chunks at 100 IDs so PostgREST query URLs stay safely under proxy URI length limits.
  for (let i = 0; i < unique.length; i += 100) {
    const { error } = await supabase!.from(key).update(clean).in('id', unique.slice(i, i + 100));
    if (error) throw error;
  }
}

export async function remove(key: string, id: string) {
  return isDemo ? mutateLocal(() => removeInside(key, id)) : removeInside(key, id);
}

export async function removeMany(
  key: string,
  ids: string[],
): Promise<{ deleted: number; failed: number; lastError: string }> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return { deleted: 0, failed: 0, lastError: '' };
  let deleted = 0;
  let failed = 0;
  let lastError = '';

  if (isDemo) {
    await mutateLocal(async () => {
      for (const id of unique) {
        try {
          await removeInside(key, id);
          deleted++;
        } catch (e) {
          failed++;
          lastError = e instanceof Error ? e.message : String(e);
        }
      }
    });
    return { deleted, failed, lastError };
  }

  // Delete in fast chunks of 50; if a chunk fails (e.g. one row still has an FK reference), retry row-by-row.
  const CHUNK_SIZE = 50;
  for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
    const chunk = unique.slice(i, i + CHUNK_SIZE);
    const { error } = await supabase!.from(key).delete().in('id', chunk);
    if (!error) {
      deleted += chunk.length;
    } else {
      for (const id of chunk) {
        const { error: singleErr } = await supabase!.from(key).delete().eq('id', id);
        if (!singleErr) {
          deleted++;
        } else {
          failed++;
          lastError = singleErr.message || String(singleErr);
        }
      }
    }
  }
  return { deleted, failed, lastError };
}

const DEMO_SET_NULL_REFS: Record<string, [string, string][]> = {
  departments: [
    ['assets', 'department_id'],
    ['employees', 'department_id'],
    ['asset_assignments', 'department_id'],
    ['asset_movements', 'to_department_id'],
    ['maintenance_requests', 'department_id'],
    ['stocktake_sessions', 'department_id'],
  ],
  asset_categories: [
    ['assets', 'category_id'],
    ['spare_parts', 'category_id'],
  ],
  asset_subcategories: [['assets', 'subcategory_id']],
  brands: [
    ['assets', 'brand_id'],
    ['spare_parts', 'brand_id'],
    ['asset_models', 'brand_id'],
  ],
  asset_models: [['assets', 'model_id']],
  manufacturers: [['assets', 'manufacturer_id']],
};

async function removeInside(key: string, id: string) {
  if (isDemo) {
    const setNullRefs = DEMO_SET_NULL_REFS[key];
    if (setNullRefs) {
      if (key === 'asset_categories') {
        const childSubIds = new Set(
          (db.asset_subcategories ?? []).filter((s) => s.category_id === id).map((s) => s.id),
        );
        db.asset_subcategories = (db.asset_subcategories ?? []).filter((s) => s.category_id !== id);
        for (const a of db.assets ?? []) {
          if (a.subcategory_id && childSubIds.has(String(a.subcategory_id))) a.subcategory_id = null;
        }
      }
      for (const [tableKey, fieldKey] of setNullRefs) {
        for (const r of db[tableKey] ?? []) {
          if (r[fieldKey] === id) {
            r[fieldKey] = null;
            if (tableKey === 'assets' && fieldKey === 'brand_id') r.model_id = null;
          }
        }
      }
    } else if (
      Object.values(byKey).some((m) =>
        m.fields.some((f) => f.ref === key && db[m.key]?.some((r) => r[f.key] === id)),
      )
    ) {
      throw new Error('ไม่สามารถลบได้ เนื่องจากมีรายการอื่นอ้างอิงข้อมูลนี้อยู่');
    }
    const table = db[key] ?? [];
    const row = table.find((r) => r.id === id);
    db[key] = table.filter((r) => r.id !== id);
    await auditInside(key, 'DELETE', id, row, null);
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
  return isDemo
    ? mutateLocal(() => auditInside(module, action, entityId, oldValue, newValue))
    : auditInside(module, action, entityId, oldValue, newValue);
}

async function auditInside(
  module: string,
  action: string,
  entityId: string | null = null,
  oldValue: unknown = null,
  newValue: unknown = null,
) {
  if (isDemo) {
    db.audit_logs.unshift({
      id: uuid(),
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
  const PAGE_SIZE = 500;
  const first = await list(key, { ...options, page: 0, size: PAGE_SIZE, skipCount: false });
  if (first.count > 50000) throw new Error('กรุณาปรับตัวกรองให้เหลือน้อยกว่า 50,000 รายการ');
  if (first.rows.length >= first.count || !first.rows.length) return first.rows;

  const totalPages = Math.ceil(first.count / PAGE_SIZE);
  const result: Row[] = [...first.rows];
  const CONCURRENCY = 4;
  for (let start = 1; start < totalPages; start += CONCURRENCY) {
    const pages = Array.from(
      { length: Math.min(CONCURRENCY, totalPages - start) },
      (_, idx) => start + idx,
    );
    const batches = await Promise.all(
      pages.map((page) => list(key, { ...options, page, size: PAGE_SIZE, skipCount: true })),
    );
    for (const batch of batches) result.push(...batch.rows);
  }
  return result;
}

export async function rpc(name: string, args: Record<string, Value> = {}) {
  return isDemo ? mutateLocal(() => rpcInside(name, args)) : rpcInside(name, args);
}

async function rpcInside(name: string, args: Record<string, Value>) {
  if (isDemo) {
    if (name === 'approve_disposal') {
      const record = db.asset_disposals.find((r) => r.id === args.p_id);
      if (!record || record.approval_status !== 'Pending')
        throw new Error('รายการจำหน่ายนี้ไม่ได้อยู่ในสถานะรออนุมัติ');
      const asset = db.assets.find((a) => a.id === record.asset_id);
      if (!asset || asset.status === 'disposed') throw new Error('ทรัพย์สินนี้จำหน่ายแล้ว');
      record.approval_status = 'Approved';
      record.approved_by = demoUser;
      record.approved_at = new Date().toISOString();
      asset.status = record.method === 'retire' ? 'retired' : 'disposed';
      asset.employee_id = null;
      asset.custodian_id = null;
      // Release software licenses and deactivate PM plans for disposed assets.
      db.license_allocations = db.license_allocations.filter((l) => l.asset_id !== asset.id);
      for (const plan of db.pm_plans) {
        if (plan.asset_id === asset.id) plan.active = false;
      }
      await auditInside('asset_disposals', 'APPROVE', record.id, null, record);
      return null;
    }
    if (name === 'reject_disposal') {
      const record = db.asset_disposals.find((r) => r.id === args.p_id);
      if (!record || record.approval_status !== 'Pending')
        throw new Error('รายการจำหน่ายนี้ไม่ได้อยู่ในสถานะรออนุมัติ');
      record.approval_status = 'Rejected';
      record.approved_by = demoUser;
      record.approved_at = new Date().toISOString();
      if (args.p_reason) record.rejection_reason = String(args.p_reason).trim() || null;
      await auditInside('asset_disposals', 'REJECT', record.id, null, record);
      return null;
    }
    if (name === 'verify_work_order') {
      const order = db.work_orders.find((w) => w.id === args.p_id);
      if (!order || order.status !== 'Completed')
        throw new Error('กรุณาซ่อมเสร็จก่อนตรวจรับใบงาน');
      const notes = args.p_notes ? String(args.p_notes).trim() : '';
      await saveInside(
        'work_orders',
        { status: 'Verified', ...(notes ? { supervisor_notes: notes } : {}) },
        order.id,
      );
      return null;
    }
    if (name === 'close_work_order') {
      const order = db.work_orders.find((w) => w.id === args.p_id);
      if (!order || order.status !== 'Verified')
        throw new Error('กรุณาตรวจรับงานก่อนปิดใบงาน');
      const notes = args.p_notes ? String(args.p_notes).trim() : '';
      await saveInside(
        'work_orders',
        { status: 'Closed', ...(notes ? { supervisor_notes: notes } : {}) },
        order.id,
      );
      return null;
    }
    if (name === 'employee_clearance') {
      const empId = String(args.p_employee_id ?? '');
      const assets = (db.assets ?? [])
        .filter(
          (a) =>
            (a.employee_id === empId || a.custodian_id === empId) &&
            !['disposed', 'retired'].includes(String(a.status)),
        )
        .map((a) => ({
          id: a.id,
          code: a.code,
          name: a.name,
          status: a.status,
          serial_number: a.serial_number,
          location_id: a.location_id,
        }));
      const licenses = (db.license_allocations ?? [])
        .filter((la) => la.employee_id === empId)
        .map((la) => {
          const lic = (db.software_licenses ?? []).find((l) => l.id === la.license_id);
          return {
            allocation_id: la.id,
            license_id: la.license_id,
            name: lic?.name ?? la.license_id,
            license_type: lic?.license_type ?? '',
          };
        });
      return { assets, licenses };
    }
    if (name === 'generate_pm_orders') {
      const today = localToday();
      let count = 0;
      for (const plan of db.pm_plans.filter(
        (p) => p.active && String(p.next_maintenance) <= today,
      )) {
        await saveInside('work_orders', {
          asset_id: plan.asset_id,
          technician_id: plan.technician_id,
          priority: 'Medium',
          status: plan.technician_id ? 'Assigned' : 'Open',
          scheduled_date: plan.next_maintenance,
          checklist_text: plan.checklist,
          pm_plan_id: plan.id,
        });
        const base = new Date(String(plan.next_maintenance) + 'T00:00:00');
        const months: Record<string, number> = {
          monthly: 1,
          quarterly: 3,
          'six-monthly': 6,
          yearly: 12,
        };
        const nextDate = months[String(plan.recurrence)]
          ? addMonths(base, months[String(plan.recurrence)])
          : addDays(
              base,
              plan.recurrence === 'weekly'
                ? 7
                : plan.recurrence === 'custom'
                  ? Math.max(1, Number(plan.interval_days) || 1)
                  : 1,
            );
        plan.next_maintenance = format(nextDate, 'yyyy-MM-dd');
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
