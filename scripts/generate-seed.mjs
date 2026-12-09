import fs from 'node:fs';
import ts from 'typescript';
let source = fs
  .readFileSync('src/services/demo.ts', 'utf8')
  .replace(
    "import { modules } from '../lib/modules';",
    "import { modules } from '../src/lib/modules.ts';",
  );
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
fs.writeFileSync('scripts/.demo-seed.mjs', compiled);
const { createDemo } = await import('./.demo-seed.mjs');
const db = createDemo();
const ids = new Map();
let n = 100;
for (const rows of Object.values(db))
  for (const row of rows)
    if (!ids.has(row.id))
      ids.set(row.id, '10000000-0000-4000-8000-' + String(n++).padStart(12, '0'));
const quote = (value) =>
  value === null || value === undefined
    ? 'null'
    : typeof value === 'boolean'
      ? String(value)
      : typeof value === 'number'
        ? String(value)
        : "'" + String(value).replaceAll("'", "''") + "'";
const order = [
  'companies',
  'sites',
  'buildings',
  'departments',
  'locations',
  'asset_categories',
  'brands',
  'employees',
  'vendors',
  'assets',
  'maintenance_requests',
  'work_orders',
  'pm_plans',
  'spare_parts',
  'software',
  'software_licenses',
  'software_installations',
  'contracts',
  'depreciation_records',
  'system_settings',
];
let sql = '-- Fictional evaluation data. Run only in a fresh development project.\nbegin;\n';
for (const key of order)
  for (const row of db[key]) {
    const values = { ...row, id: ids.get(row.id) };
    delete values.created_by;
    delete values.updated_by;
    delete values.created_at;
    if ('technician_id' in values) values.technician_id = null;
    if (key === 'spare_parts') values.quantity = 0;
    if (key === 'maintenance_requests') values.status = 'New';
    if (key === 'work_orders') {
      values.status = 'Open';
      delete values.request_id;
    }
    for (const [k, v] of Object.entries(values))
      if (k.endsWith('_id') && v) values[k] = ids.get(v) ?? null;
    const keys = Object.keys(values);
    sql += `insert into public.${key}(${keys.join(',')}) values(${keys.map((k) => quote(values[k])).join(',')}) on conflict(id) do nothing;\n`;
  }
for (const row of db.spare_parts)
  sql += `insert into public.inventory_transactions(part_id,kind,quantity,unit_cost,reason) values('${ids.get(row.id)}','Receive',${row.quantity},${row.average_cost},'Demo opening balance');\n`;
for (const key of ['assets', 'vendors', 'work_orders', 'maintenance_requests', 'spare_parts'])
  sql += `select setval('public.${key}_number_seq',greatest((select count(*) from public.${key}),1));\n`;
sql += 'commit;\n';
fs.writeFileSync('supabase/seed.sql', sql);
fs.unlinkSync('scripts/.demo-seed.mjs');
