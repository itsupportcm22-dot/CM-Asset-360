import { z } from 'zod';
import type { Module, Row } from '../types/domain';
export function schemaFor(module: Module) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of module.fields.filter((f) => !f.readonly)) {
    let schema: z.ZodType;
    if (field.type === 'number')
      schema = z.preprocess(
        (v) => (v === '' || v === null ? undefined : Number(v)),
        field.required
          ? z.number().min(field.min ?? -Infinity)
          : z
              .number()
              .min(field.min ?? -Infinity)
              .optional(),
      );
    else if (field.type === 'boolean') schema = z.coerce.boolean();
    else {
      let str = z.string();
      if (field.required) str = str.min(1, `${field.label} is required`);
      if (field.type === 'email') schema = str.email().or(z.literal(''));
      else if (field.options)
        schema = z
          .enum(field.options as [string, ...string[]])
          .or(field.required ? z.never() : z.literal(''));
      else schema = str;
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
        err(end, 'Must be on or after the start date');
    if (
      module.key === 'depreciation_records' &&
      Number(data.salvage_value) > Number(data.acquisition_cost)
    )
      err('salvage_value', 'Salvage value cannot exceed acquisition cost');
    if (
      module.key === 'inventory_transactions' &&
      data.kind !== 'Adjust' &&
      Number(data.quantity) <= 0
    )
      err('quantity', 'Quantity must be greater than zero');
    if (
      module.key === 'license_allocations' &&
      Boolean(data.asset_id) === Boolean(data.employee_id)
    )
      err('asset_id', 'Select exactly one asset or employee');
    if (module.key === 'pm_plans' && data.recurrence === 'custom' && !data.interval_days)
      err('interval_days', 'Enter the recurrence interval');
    if (
      module.key === 'asset_assignments' &&
      data.kind !== 'return' &&
      !data.employee_id &&
      !data.department_id
    )
      err('employee_id', 'Select an employee or department');
    for (const field of module.fields.filter(
      (f) => f.type === 'date' || f.type === 'datetime-local',
    )) {
      const value = String(data[field.key] ?? '');
      if (value && (Number.isNaN(Date.parse(value)) || !/^\d{4}-\d{2}-\d{2}/.test(value)))
        err(field.key, 'Enter a valid date');
    }
    for (const key of ['purchased_quantity', 'interval_days'])
      if (data[key] !== undefined && !Number.isInteger(Number(data[key])))
        err(key, 'Enter a whole number');
    if (module.key === 'asset_assignments' && data.kind === 'loan' && !data.expected_return)
      err('expected_return', 'Enter an expected return date');
    if (
      data.ip_address &&
      !/^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(
        String(data.ip_address),
      )
    )
      err('ip_address', 'Enter a valid IPv4 address');
    if (data.mac_address && !/^([\da-f]{2}[:-]){5}[\da-f]{2}$/i.test(String(data.mac_address)))
      err('mac_address', 'Enter a valid MAC address');
  });
}
export function depreciation(row: Row, now = new Date()) {
  const cost = Number(row.acquisition_cost ?? 0),
    salvage = Number(row.salvage_value ?? 0),
    life = Number(row.useful_life ?? 1);
  const years = Math.max(
    0,
    (now.getTime() - new Date(String(row.start_date)).getTime()) / (365.25 * 86400000),
  );
  const annual = (cost - salvage) / life,
    accumulated = Math.min(cost - salvage, annual * years);
  return { annual, accumulated, book: cost - accumulated, remaining: Math.max(0, life - years) };
}
export function sla(row: Row, now = new Date()) {
  if (['Completed', 'Verified', 'Closed', 'Cancelled'].includes(String(row.status)))
    return 'Finished';
  const resolution = Number(row.resolution_hours ?? 48),
    response = Number(row.response_hours ?? 24);
  const target = row.started_at || row.responded_at ? resolution : Math.min(response, resolution),
    age = (now.getTime() - new Date(String(row.created_at)).getTime()) / 3600000;
  return age > target ? 'Breached' : age > target * 0.8 ? 'At Risk' : 'On Track';
}
