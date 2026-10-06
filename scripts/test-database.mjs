import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const bootstrap = `create role anon;create role authenticated;create schema auth;create schema storage;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,delete on storage.objects to authenticated;`;
await db.exec(bootstrap);
for (const name of fs.readdirSync('supabase/migrations').sort()) {
  console.log('Applying', name);
  await db.exec(fs.readFileSync('supabase/migrations/' + name, 'utf8'));
}
console.log('All migrations applied successfully');
await db.exec(
  `insert into auth.users(id,email) values('00000000-0000-4000-8000-000000000001','admin@example.test'),('00000000-0000-4000-8000-000000000002','viewer@example.test'),('00000000-0000-4000-8000-000000000003','requester@example.test'),('00000000-0000-4000-8000-000000000004','tech@example.test');delete from public.user_roles where user_id in ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000004');insert into public.user_roles(user_id,role_id) select '00000000-0000-4000-8000-000000000001',id from public.roles where name='Super Admin';insert into public.user_roles(user_id,role_id) select '00000000-0000-4000-8000-000000000002',id from public.roles where name='Viewer';insert into public.user_roles(user_id,role_id) select '00000000-0000-4000-8000-000000000004',id from public.roles where name='Technician';`,
);
const asUser = async (n) => {
  await db.exec(
    `reset role;select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-${String(n).padStart(12, '0')}',false);set role authenticated;`,
  );
};
const insert = async (sql) => (await db.query(sql)).rows[0];
let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log('PASS', name);
    passed++;
  } catch (e) {
    console.error('FAIL', name, e.message);
    await db.close();
    process.exit(1);
  }
}
await asUser(1);
const asset = await insert(
  "insert into public.assets(name,status) values('Test asset','active') returning *",
);
const part = await insert(
  "insert into public.spare_parts(name,minimum_quantity) values('Seal',2) returning *",
);
await check('readable numbering', async () => assert.match(asset.code, /^AST-\d{6}$/));
await check('stock receive and issue are atomic', async () => {
  await db.exec(
    `insert into public.inventory_transactions(part_id,kind,quantity,unit_cost,reason) values('${part.id}','Receive',10,50,'Initial stock');insert into public.inventory_transactions(part_id,kind,quantity,reason) values('${part.id}','Issue',3,'Test issue');`,
  );
  assert.equal(
    Number(
      (await db.query(`select quantity from public.spare_parts where id='${part.id}'`)).rows[0]
        .quantity,
    ),
    7,
  );
});
await check('negative stock rejected without mutation', async () => {
  await assert.rejects(
    db.exec(
      `insert into public.inventory_transactions(part_id,kind,quantity,reason) values('${part.id}','Issue',99,'Should fail')`,
    ),
  );
  assert.equal(
    Number(
      (await db.query(`select quantity from public.spare_parts where id='${part.id}'`)).rows[0]
        .quantity,
    ),
    7,
  );
});
await check(
  'direct stock overwrite rejected',
  async () =>
    await assert.rejects(
      db.exec(`update public.spare_parts set quantity=999 where id='${part.id}'`),
    ),
);
await check('work-order returns cannot exceed issued parts or reverse excess cost', async () => {
  const order = await insert(
    `insert into public.work_orders(asset_id,priority,status) values('${asset.id}','Low','Open') returning id`,
  );
  await db.exec(
    `insert into public.inventory_transactions(part_id,work_order_id,kind,quantity,reason) values('${part.id}','${order.id}','Issue',2,'Repair')`,
  );
  await assert.rejects(
    db.exec(
      `insert into public.inventory_transactions(part_id,work_order_id,kind,quantity,reason) values('${part.id}','${order.id}','Return',3,'Invalid return')`,
    ),
  );
  await db.exec(
    `insert into public.inventory_transactions(part_id,work_order_id,kind,quantity,unit_cost,reason) values('${part.id}','${order.id}','Return',1,9999,'Unused part')`,
  );
  assert.equal(
    Number(
      (await db.query(`select parts_cost from public.work_orders where id='${order.id}'`)).rows[0]
        .parts_cost,
    ),
    50,
  );
});
await check('assignment updates asset and retains history', async () => {
  const emp = await insert(
    "insert into public.employees(name) values('Test Employee') returning id",
  );
  await db.exec(
    `insert into public.asset_assignments(asset_id,employee_id,kind) values('${asset.id}','${emp.id}','assignment')`,
  );
  const r = (await db.query(`select status,employee_id from public.assets where id='${asset.id}'`))
    .rows[0];
  assert.equal(r.status, 'assigned');
  assert.equal(r.employee_id, emp.id);
  const count = (await db.query('select count(*) from public.asset_assignments')).rows[0].count;
  assert.equal(Number(count), 1);
});
await check('license capacity enforced', async () => {
  const soft = await insert(
    "insert into public.software(name) values('Example software') returning id",
  );
  const lic = await insert(
    `insert into public.software_licenses(name,software_id,license_type,purchased_quantity) values('Seat','${soft.id}','Per Device',1) returning id`,
  );
  await db.exec(
    `insert into public.license_allocations(license_id,asset_id) values('${lic.id}','${asset.id}')`,
  );
  await assert.rejects(
    db.exec(
      `insert into public.license_allocations(license_id,employee_id) select '${lic.id}',id from public.employees limit 1`,
    ),
  );
  await assert.rejects(
    db.exec(`update public.software_licenses set purchased_quantity=0 where id='${lic.id}'`),
  );
});
await check('PM generation is idempotent for a due date', async () => {
  await db.exec(
    `insert into public.pm_plans(name,asset_id,checklist,recurrence,next_maintenance,active) values('Inspection','${asset.id}','Inspect seal','monthly',current_date,true)`,
  );
  assert.equal((await db.query('select public.generate_pm_orders() as n')).rows[0].n, 1);
  assert.equal((await db.query('select public.generate_pm_orders() as n')).rows[0].n, 0);
});
await check('dashboard returns real aggregates', async () => {
  const value = (await db.query('select public.dashboard_summary() as data')).rows[0].data;
  assert.equal(value.metrics['Total Assets'], 1);
});
const superRole = (await db.query("select id from public.roles where name='Super Admin'")).rows[0]
  .id;
await asUser(2);
await check('viewer can read but cannot create', async () => {
  assert.equal((await db.query('select * from public.assets')).rows.length, 1);
  await assert.rejects(
    db.exec("insert into public.assets(name,status) values('Forbidden','active')"),
  );
});
await check(
  'viewer cannot assign privileged role',
  async () =>
    await assert.rejects(
      db.exec(`insert into public.user_roles(user_id,role_id) values(auth.uid(),'${superRole}')`),
    ),
);
await check(
  'normal user cannot write audit',
  async () =>
    await assert.rejects(
      db.exec("insert into public.audit_logs(module,action) values('assets','FAKE')"),
    ),
);
await asUser(3);
await db.exec(
  `insert into public.maintenance_requests(asset_id,description,priority,status) values('${asset.id}','Own request','Low','New')`,
);
await asUser(1);
await db.exec(
  `insert into public.maintenance_requests(asset_id,description,priority,status) values('${asset.id}','Admin request','Low','New')`,
);
await asUser(3);
await check('requester sees only own requests', async () =>
  assert.equal((await db.query('select * from public.maintenance_requests')).rows.length, 1),
);
await asUser(4);
await check('technician cannot see unassigned orders', async () =>
  assert.equal((await db.query('select * from public.work_orders')).rows.length, 0),
);
await asUser(1);
await check('audit logs contain actual mutations', async () =>
  assert.ok((await db.query('select * from public.audit_logs')).rows.length > 10),
);
await check('disposal requires an authorized approval and retains the asset', async () => {
  const disposal = await insert(
    `insert into public.asset_disposals(asset_id,disposal_date,method,reason) values('${asset.id}',current_date,'scrap','End of life') returning id`,
  );
  assert.notEqual(
    (await db.query(`select status from public.assets where id='${asset.id}'`)).rows[0].status,
    'disposed',
  );
  await asUser(2);
  await assert.rejects(db.exec(`select public.approve_disposal('${disposal.id}')`));
  await asUser(1);
  await db.exec(`select public.approve_disposal('${disposal.id}')`);
  assert.equal(
    (await db.query(`select status from public.assets where id='${asset.id}'`)).rows[0].status,
    'disposed',
  );
  assert.equal(
    (await db.query(`delete from public.assets where id='${asset.id}' returning id`)).rows.length,
    0,
  );
  assert.equal(
    (await db.query(`select id from public.assets where id='${asset.id}'`)).rows.length,
    1,
  );
});
await check('requester cannot attach files to another user request', async () => {
  const other = (
    await db.query(
      "select id from public.maintenance_requests where created_by='00000000-0000-4000-8000-000000000001' limit 1",
    )
  ).rows[0];
  await asUser(3);
  await assert.rejects(
    db.exec(
      `insert into storage.objects(bucket_id,name) values('documents','maintenance_requests/${other.id}/file.pdf')`,
    ),
  );
  const own = (await db.query('select id from public.maintenance_requests limit 1')).rows[0];
  await db.exec(
    `insert into storage.objects(bucket_id,name) values('documents','maintenance_requests/${own.id}/file.pdf')`,
  );
  assert.equal((await db.query('select * from storage.objects')).rows.length, 1);
  await asUser(1);
});

await check('seed data loads in the migrated database', async () => {
  const seedDb = new PGlite();
  await seedDb.exec(bootstrap);
  for (const name of fs.readdirSync('supabase/migrations').sort())
    await seedDb.exec(fs.readFileSync('supabase/migrations/' + name, 'utf8'));
  await seedDb.exec(fs.readFileSync('supabase/seed.sql', 'utf8'));
  assert.equal((await seedDb.query('select * from public.assets')).rows.length, 12);
  await seedDb.close();
});
console.log(`${passed} database integration checks passed`);
await db.close();
