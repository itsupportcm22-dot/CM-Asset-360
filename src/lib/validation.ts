import { z } from 'zod';
import type { Module, Row } from '../types/domain';

z.config(z.locales.th());

export function schemaFor(module: Module) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of module.fields.filter((f) => !f.readonly)) {
    let schema: z.ZodType;
    if (field.type === 'number')
      schema = z.preprocess(
        (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
        field.required
          ? z
              .number({ error: `กรุณาระบุ${field.label}เป็นตัวเลข` })
              .min(field.min ?? -Infinity)
          : z
              .number({ error: `กรุณาระบุ${field.label}เป็นตัวเลข` })
              .min(field.min ?? -Infinity)
              .optional(),
      );
    else if (field.type === 'boolean') schema = z.coerce.boolean();
    else {
      const baseStr = z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string());
      if (field.type === 'email') {
        schema = field.required
          ? baseStr.pipe(z.string().min(1, `กรุณาระบุ${field.label}`).email('กรุณาระบุอีเมลให้ถูกต้อง'))
          : baseStr.pipe(z.union([z.string().email('กรุณาระบุอีเมลให้ถูกต้อง'), z.literal('')]));
      } else if (field.options) {
        const error = `กรุณาเลือก${field.label}จากตัวเลือกที่กำหนด`;
        const optionSchema = z.enum(field.options as [string, ...string[]], { error });
        schema = field.required
          ? baseStr.pipe(optionSchema)
          : baseStr.pipe(z.union([optionSchema, z.literal('')], { error }));
      } else {
        schema = field.required ? baseStr.pipe(z.string().min(1, `กรุณาระบุ${field.label}`)) : baseStr;
      }
    }
    shape[field.key] = schema;
  }
  return z.object(shape).superRefine((data, ctx) => {
    const err = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    for (const [start, end] of [
      ['start_date', 'end_date'],
      ['warranty_start', 'warranty_end'],
      ['started_at', 'finished_at'],
    ])
      if (data[start] && data[end] && String(data[start]) > String(data[end]))
        err(end, 'ต้องเป็นวันเดียวกับหรือหลังวันที่เริ่ม');
    if (
      module.key === 'depreciation_records' &&
      Number(data.salvage_value) > Number(data.acquisition_cost)
    )
      err('salvage_value', 'มูลค่าซากต้องไม่เกินต้นทุนการได้มา');
    if (
      module.key === 'inventory_transactions' &&
      data.kind !== 'Adjust' &&
      Number(data.quantity) <= 0
    )
      err('quantity', 'จำนวนต้องมากกว่าศูนย์');
    if (
      module.key === 'license_allocations' &&
      Boolean(data.asset_id) === Boolean(data.employee_id)
    )
      err('asset_id', 'เลือกทรัพย์สินหรือพนักงานอย่างใดอย่างหนึ่งเท่านั้น');
    if (module.key === 'pm_plans' && data.recurrence === 'custom' && !data.interval_days)
      err('interval_days', 'กรุณาระบุช่วงเวลาที่ทำซ้ำ');
    if (
      module.key === 'asset_assignments' &&
      data.kind !== 'return' &&
      !data.employee_id &&
      !data.department_id
    )
      err('employee_id', 'กรุณาเลือกพนักงานหรือแผนก');
    if (
      module.key === 'asset_movements' &&
      !data.to_location_id &&
      !data.to_employee_id &&
      !data.to_department_id &&
      !data.to_site_id &&
      !data.to_building_id
    )
      err('to_location_id', 'กรุณาระบุปลายทางอย่างน้อย 1 ช่อง (สถานที่ / อาคาร / สาขา / แผนก / พนักงาน)');
    for (const field of module.fields.filter(
      (f) => f.type === 'date' || f.type === 'datetime-local',
    )) {
      const value = String(data[field.key] ?? '');
      if (value && (Number.isNaN(Date.parse(value)) || !/^\d{4}-\d{2}-\d{2}/.test(value)))
        err(field.key, 'กรุณาระบุวันที่ให้ถูกต้อง');
    }
    for (const key of ['purchased_quantity', 'interval_days'])
      if (data[key] !== undefined && !Number.isInteger(Number(data[key])))
        err(key, 'กรุณาระบุจำนวนเต็ม');
    if (module.key === 'asset_assignments' && data.kind === 'loan' && !data.expected_return)
      err('expected_return', 'กรุณาระบุกำหนดคืน');
    if (
      data.ip_address &&
      !/^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(
        String(data.ip_address),
      )
    )
      err('ip_address', 'กรุณาระบุที่อยู่ IPv4 ให้ถูกต้อง');
    if (data.mac_address && !/^([\da-f]{2}[:-]){5}[\da-f]{2}$/i.test(String(data.mac_address)))
      err('mac_address', 'กรุณาระบุที่อยู่ MAC ให้ถูกต้อง');
  });
}

export function depreciation(row: Row, now = new Date()) {
  const cost = Math.max(0, Number(row.acquisition_cost ?? 0) || 0);
  const salvage = Math.min(cost, Math.max(0, Number(row.salvage_value ?? 0) || 0));
  const rawLife = Number(row.useful_life);
  const life = Number.isFinite(rawLife) && rawLife > 0 ? rawLife : 1;
  const startMs = row.start_date ? new Date(String(row.start_date)).getTime() : Number.NaN;
  const years = Number.isFinite(startMs)
    ? Math.max(0, (now.getTime() - startMs) / (365.25 * 86400000))
    : 0;
  const depreciable = Math.max(0, cost - salvage);
  const annual = depreciable / life;
  const accumulated = Math.min(depreciable, annual * years);
  return {
    annual,
    accumulated,
    book: Math.max(salvage, cost - accumulated),
    remaining: Math.max(0, life - years),
  };
}

export function sla(row: Row, now = new Date()) {
  if (['Completed', 'Verified', 'Closed', 'Cancelled'].includes(String(row.status)))
    return 'Finished';
  const resolution = Number(row.resolution_hours ?? 48);
  const response = Number(row.response_hours ?? 24);
  const target = row.started_at || row.responded_at ? resolution : Math.min(response, resolution);
  const age = (now.getTime() - new Date(String(row.created_at)).getTime()) / 3600000;
  return age > target ? 'Breached' : age > target * 0.8 ? 'At Risk' : 'On Track';
}
