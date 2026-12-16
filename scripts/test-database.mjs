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

await check('multi-role user (Requester + IT Support) sees all maintenance requests', async () => {
  await db.exec(`reset role;
    insert into auth.users(id,email) values('00000000-0000-4000-8000-000000000005','itsupport@example.test');
    insert into public.user_roles(user_id,role_id) select '00000000-0000-4000-8000-000000000005',id from public.roles where name='IT Support';
  `);
  await asUser(5);
  assert.ok((await db.query('select * from public.maintenance_requests')).rows.length >= 2);
  await asUser(1);
});

await check('supervisor can verify and close work orders without regressing request status, and asset syncs under maintenance', async () => {
  await db.exec(`reset role;
    insert into auth.users(id,email) values('00000000-0000-4000-8000-000000000006','supervisor@example.test');
    delete from public.user_roles where user_id='00000000-0000-4000-8000-000000000006';
    insert into public.user_roles(user_id,role_id) select '00000000-0000-4000-8000-000000000006',id from public.roles where name='Supervisor';
  `);
  await asUser(1);
  const a2 = await insert("insert into public.assets(name,status) values('Pump B','active') returning *");
  const req = await insert(
    `insert into public.maintenance_requests(asset_id,description,priority,status) values('${a2.id}','Leaking seal','High','New') returning id`,
  );
  const wo = await insert(
    `insert into public.work_orders(asset_id,request_id,priority,status) values('${a2.id}','${req.id}','High','Open') returning id`,
  );
  await db.exec(`update public.work_orders set status='In Progress' where id='${wo.id}'`);
  assert.equal(
    (await db.query(`select status from public.assets where id='${a2.id}'`)).rows[0].status,
    'under maintenance',
  );
  await db.exec(
    `update public.work_orders set status='Completed',repair_details='Replaced mechanical seal' where id='${wo.id}'`,
  );
  assert.equal(
    (await db.query(`select status from public.assets where id='${a2.id}'`)).rows[0].status,
    'active',
  );
  await asUser(6);
  await db.exec(`select public.verify_work_order('${wo.id}','Verified OK')`);
  assert.equal(
    (await db.query(`select status from public.maintenance_requests where id='${req.id}'`)).rows[0]
      .status,
    'Resolved',
  );
  await db.exec(`select public.close_work_order('${wo.id}','Closed OK')`);
  assert.equal(
    (await db.query(`select status from public.work_orders where id='${wo.id}'`)).rows[0].status,
    'Closed',
  );
  await asUser(1);
});

await check('asset movement across buildings auto-derives hierarchy and disposal rejection + cleanup work', async () => {
  const co = await insert("insert into public.companies(name) values('Co A') returning id");
  const s1 = await insert(`insert into public.sites(name,company_id) values('Site 1','${co.id}') returning id`);
  const b1 = await insert(`insert into public.buildings(name,site_id) values('B1','${s1.id}') returning id`);
  const b2 = await insert(`insert into public.buildings(name,site_id) values('B2','${s1.id}') returning id`);
  const l1 = await insert(`insert into public.locations(name,building_id) values('L1','${b1.id}') returning id`);
  const l2 = await insert(`insert into public.locations(name,building_id) values('L2','${b2.id}') returning id`);
  const a3 = await insert(
    `insert into public.assets(name,status,company_id,site_id,building_id,location_id) values('Chiller C','active','${co.id}','${s1.id}','${b1.id}','${l1.id}') returning id`,
  );
  await db.exec(
    `insert into public.asset_movements(asset_id,kind,to_location_id,reason) values('${a3.id}','relocation','${l2.id}','Moved to B2')`,
  );
  const moved = (await db.query(`select building_id,location_id from public.assets where id='${a3.id}'`)).rows[0];
  assert.equal(moved.building_id, b2.id);
  assert.equal(moved.location_id, l2.id);

  // Disposal rejection + duplicate pending guard + license/PM cleanup on approval
  const d1 = await insert(
    `insert into public.asset_disposals(asset_id,disposal_date,method,reason) values('${a3.id}',current_date,'scrap','Test reject') returning id`,
  );
  await assert.rejects(
    db.exec(
      `insert into public.asset_disposals(asset_id,disposal_date,method,reason) values('${a3.id}',current_date,'scrap','Duplicate pending')`,
    ),
  );
  await db.exec(`select public.reject_disposal('${d1.id}','Still operational')`);
  assert.equal(
    (await db.query(`select approval_status from public.asset_disposals where id='${d1.id}'`)).rows[0]
      .approval_status,
    'Rejected',
  );
  await db.exec(
    `insert into public.pm_plans(name,asset_id,checklist,recurrence,next_maintenance,active) values('Chiller PM','${a3.id}','Check coil','monthly',current_date+10,true)`,
  );
  const d2 = await insert(
    `insert into public.asset_disposals(asset_id,disposal_date,method,reason) values('${a3.id}',current_date,'scrap','Final scrap') returning id`,
  );
  await db.exec(`select public.approve_disposal('${d2.id}')`);
  assert.equal(
    (await db.query(`select active from public.pm_plans where asset_id='${a3.id}'`)).rows[0].active,
    false,
  );
});

await check('extended warranties appear in dashboard and alerts and numbering skips collisions', async () => {
  const a4 = await insert("insert into public.assets(code,name,status) values('AST-000005','Imported Asset','active') returning id");
  await db.exec(
    `insert into public.warranties(asset_id,start_date,end_date,provider) values('${a4.id}',current_date-10,current_date+10,'Ext Care')`,
  );
  const summary = (await db.query('select public.dashboard_summary() as data')).rows[0].data;
  assert.ok(summary.metrics['Warranty Expiring'] >= 1);
  const alerts = (await db.query('select * from public.alerts()')).rows;
  assert.ok(alerts.some((a) => a.kind === 'Warranty expiring'));
  const nextAuto = await insert("insert into public.assets(name,status) values('Auto Asset','active') returning code");
  assert.notEqual(nextAuto.code, 'AST-000005');
});

await check('stocktake sessions, checklist results, and employee clearance work with RLS', async () => {
  const emp2 = await insert("insert into public.employees(name) values('Offboarding Staff') returning id");
  const a5 = await insert("insert into public.assets(name,status) values('Laptop Offboard','active') returning id");
  await db.exec(`insert into public.asset_assignments(asset_id,employee_id,kind) values('${a5.id}','${emp2.id}','assignment')`);
  const clearance = (await db.query(`select public.employee_clearance('${emp2.id}') as data`)).rows[0].data;
  assert.equal(clearance.assets.length, 1);
  assert.equal(clearance.assets[0].id, a5.id);

  const session = await insert("insert into public.stocktake_sessions(name) values('Annual Audit 2026') returning *");
  assert.match(session.code, /^AUD-\d{4}-\d{6}$/);
  await db.exec(
    `insert into public.stocktake_items(session_id,asset_id,status) values('${session.id}','${a5.id}','Found')`,
  );
  assert.equal(
    (await db.query(`select count(*) from public.stocktake_items where session_id='${session.id}'`)).rows[0].count,
    1,
  );
  await asUser(2);
  assert.equal((await db.query('select * from public.stocktake_sessions')).rows.length, 1);
  await assert.rejects(
    db.exec("insert into public.stocktake_sessions(name) values('Viewer forbidden')"),
  );
  await asUser(1);
});

await check('discovered_devices staging queue and assets.last_seen_at enforce RLS', async () => {
  await asUser(5); // IT Support
  const disc = await insert(
    "insert into public.discovered_devices(source,fingerprint,hostname,ip_address,mac_address,it_type) values('windows_agent','sn:TEST-SN-1','PC-IT-01','192.168.10.55','14:FE:B5:AA:BB:CC','Desktop') returning *",
  );
  assert.equal(disc.status, 'Pending');
  await asUser(2); // Viewer can read but cannot write
  assert.equal((await db.query('select * from public.discovered_devices')).rows.length, 1);
  await assert.rejects(
    db.exec(
      "insert into public.discovered_devices(source,fingerprint,hostname) values('lan_scan','ip:192.168.1.9','BAD')",
    ),
  );
  await asUser(1);
});

await check('it_asset_register exposes last_seen_at and heartbeat updates avoid audit log spam', async () => {
  const pc = await insert(
    "insert into public.assets(name,status,it_type,ip_address) values('PC-Audit-Check','active','Desktop','192.168.0.55') returning id",
  );
  const beforeCount = Number(
    (await db.query(`select count(*) from public.audit_logs where entity_id='${pc.id}'`)).rows[0].count,
  );
  await db.exec(`update public.assets set last_seen_at = now() where id='${pc.id}'`);
  const afterHeartbeat = Number(
    (await db.query(`select count(*) from public.audit_logs where entity_id='${pc.id}'`)).rows[0].count,
  );
  assert.equal(afterHeartbeat, beforeCount);
  const viewRow = (
    await db.query(`select id, last_seen_at from public.it_asset_register where id='${pc.id}'`)
  ).rows[0];
  assert.ok(viewRow?.last_seen_at);
  await db.exec(`update public.assets set name='PC-Audit-Renamed' where id='${pc.id}'`);
  const afterRealEdit = Number(
    (await db.query(`select count(*) from public.audit_logs where entity_id='${pc.id}'`)).rows[0].count,
  );
  assert.equal(afterRealEdit, beforeCount + 1);
});

await check('custodian return and disposal approval clear custodian_id for offboarding clearance', async () => {
  const empCust = await insert("insert into public.employees(name) values('Custodian Staff') returning id");
  const a6 = await insert("insert into public.assets(name,status) values('Shared Projector','active') returning id");
  await db.exec(
    `insert into public.asset_assignments(asset_id,employee_id,custodian_id,kind) values('${a6.id}','${empCust.id}','${empCust.id}','assignment')`,
  );
  const before = (await db.query(`select public.employee_clearance('${empCust.id}') as data`)).rows[0].data;
  assert.equal(before.assets.length, 1);
  await db.exec(`insert into public.asset_assignments(asset_id,kind) values('${a6.id}','return')`);
  const after = (await db.query(`select public.employee_clearance('${empCust.id}') as data`)).rows[0].data;
  assert.equal(after.assets.length, 0);
  const rowAfter = (await db.query(`select employee_id, custodian_id, status from public.assets where id='${a6.id}'`)).rows[0];
  assert.equal(rowAfter.employee_id, null);
  assert.equal(rowAfter.custodian_id, null);
  assert.equal(rowAfter.status, 'in stock');

  const safeOk = (await db.query(`select private.safe_uuid('${a6.id}') as v`)).rows[0].v;
  const safeBad = (await db.query(`select private.safe_uuid('not-a-uuid') as v`)).rows[0].v;
  assert.equal(safeOk, a6.id);
  assert.equal(safeBad, null);
});

await check('direct asset site/department edit works, auto-derives hierarchy, and still blocks direct disposal', async () => {
  const co = await insert("insert into public.companies(name) values('Co Hierarchy') returning id");
  const s1 = await insert(`insert into public.sites(name,company_id) values('Branch 1','${co.id}') returning id`);
  const d1 = await insert(`insert into public.departments(name,site_id) values('Dept 1','${s1.id}') returning id`);
  const a7 = await insert("insert into public.assets(name,status) values('Edit Test PC','active') returning id");
  // Updating department_id directly should succeed and auto-derive site_id + company_id
  await db.exec(`update public.assets set department_id='${d1.id}' where id='${a7.id}'`);
  const updated = (await db.query(`select company_id, site_id, department_id from public.assets where id='${a7.id}'`)).rows[0];
  assert.equal(updated.department_id, d1.id);
  assert.equal(updated.site_id, s1.id);
  assert.equal(updated.company_id, co.id);
  // Direct jump to disposed status must still be rejected
  await assert.rejects(db.exec(`update public.assets set status='disposed' where id='${a7.id}'`));
});

await check('deleting a referenced department clears links via ON DELETE SET NULL without blocking or deleting children', async () => {
  const dept = await insert("insert into public.departments(code,name) values('TMP-DEL','Temp Department') returning id");
  const emp = await insert(`insert into public.employees(name,department_id) values('Dept Staff','${dept.id}') returning id`);
  const activeAsset = await insert(`insert into public.assets(name,status,department_id) values('Dept Active PC','active','${dept.id}') returning id`);
  const disposedAsset = await insert(`insert into public.assets(name,status,department_id) values('Dept Disposed PC','disposed','${dept.id}') returning id`);
  const assign = await insert(
    `insert into public.asset_assignments(asset_id,employee_id,department_id,kind) values('${activeAsset.id}','${emp.id}','${dept.id}','assignment') returning id`,
  );
  const move = await insert(
    `insert into public.asset_movements(asset_id,kind,to_department_id,reason) values('${activeAsset.id}','transfer','${dept.id}','Dept move') returning id`,
  );
  const req = await insert(
    `insert into public.maintenance_requests(asset_id,department_id,description,priority,status) values('${activeAsset.id}','${dept.id}','Dept issue','Low','New') returning id`,
  );
  const stocktake = await insert(
    `insert into public.stocktake_sessions(name,department_id,status) values('Dept Audit','${dept.id}','Open') returning id`,
  );

  // Delete the referenced department as Super Admin
  await db.exec(`delete from public.departments where id='${dept.id}'`);

  assert.equal((await db.query(`select count(*) from public.departments where id='${dept.id}'`)).rows[0].count, 0);
  assert.equal((await db.query(`select department_id from public.employees where id='${emp.id}'`)).rows[0].department_id, null);
  assert.equal((await db.query(`select department_id from public.assets where id='${activeAsset.id}'`)).rows[0].department_id, null);
  assert.equal((await db.query(`select department_id from public.assets where id='${disposedAsset.id}'`)).rows[0].department_id, null);
  assert.equal((await db.query(`select department_id from public.asset_assignments where id='${assign.id}'`)).rows[0].department_id, null);
  assert.equal((await db.query(`select to_department_id from public.asset_movements where id='${move.id}'`)).rows[0].to_department_id, null);
  assert.equal((await db.query(`select department_id from public.maintenance_requests where id='${req.id}'`)).rows[0].department_id, null);
  assert.equal((await db.query(`select department_id from public.stocktake_sessions where id='${stocktake.id}'`)).rows[0].department_id, null);
});

await check('priority alerts, bulk read_alerts, site-scoped dashboard/analytics, and master catalog ON DELETE SET NULL work', async () => {
  const co = await insert("insert into public.companies(name) values('Co Scope') returning id");
  const sA = await insert(`insert into public.sites(name,company_id) values('Site Alpha','${co.id}') returning id`);
  const sB = await insert(`insert into public.sites(name,company_id) values('Site Beta','${co.id}') returning id`);
  const cat = await insert("insert into public.asset_categories(code,name) values('CAT-DEL','Temp Cat') returning id");
  const sub = await insert(`insert into public.asset_subcategories(code,name,category_id) values('SUB-DEL','Temp Sub','${cat.id}') returning id`);
  const br = await insert("insert into public.brands(code,name) values('BR-DEL','Temp Brand') returning id");
  const mod = await insert(`insert into public.asset_models(code,name,brand_id) values('MOD-DEL','Temp Model','${br.id}') returning id`);
  const mfg = await insert("insert into public.manufacturers(code,name) values('MFG-DEL','Temp Mfg') returning id");

  const assetA = await insert(
    `insert into public.assets(name,status,company_id,site_id,category_id,subcategory_id,brand_id,model_id,manufacturer_id,purchase_price,warranty_end)
     values('Scoped Asset A','active','${co.id}','${sA.id}','${cat.id}','${sub.id}','${br.id}','${mod.id}','${mfg.id}',25000,current_date + 5) returning id, code`,
  );
  await insert(
    `insert into public.assets(name,status,company_id,site_id,purchase_price)
     values('Scoped Asset B','active','${co.id}','${sB.id}',10000) returning id`,
  );

  // Site-scoped dashboard_summary & analytics_summary
  const dashA = (await db.query(`select public.dashboard_summary('${sA.id}') as d`)).rows[0].d;
  assert.equal(Number(dashA.metrics['Total Assets']), 1);
  assert.equal(Number(dashA.totalPurchaseValue), 25000);
  const anaA = (await db.query(`select public.analytics_summary('${sA.id}') as d`)).rows[0].d;
  assert.ok(Array.isArray(anaA.departments));

  // Priority alerts + warranty name includes asset code + bulk read_alerts
  const alertRows = (await db.query('select * from public.alerts()')).rows;
  const warAlert = alertRows.find((r) => r.id === 'warranty:assets:' + assetA.id);
  assert.ok(warAlert, 'Expected warranty alert for assetA');
  assert.ok(String(warAlert.name).includes(assetA.code), 'Warranty alert should include asset code');
  const marked = (await db.query(`select public.read_alerts(ARRAY['${warAlert.id}']) as n`)).rows[0].n;
  assert.equal(Number(marked), 1);
  const afterRead = (await db.query('select * from public.alerts()')).rows.find((r) => r.id === warAlert.id);
  assert.equal(afterRead.is_read, true);

  // Deleting referenced category (with child subcategory), brand (with child model), and manufacturer clears links cleanly
  await db.exec(`delete from public.asset_categories where id='${cat.id}'`);
  await db.exec(`delete from public.brands where id='${br.id}'`);
  await db.exec(`delete from public.manufacturers where id='${mfg.id}'`);

  const afterDel = (
    await db.query(
      `select category_id, subcategory_id, brand_id, model_id, manufacturer_id from public.assets where id='${assetA.id}'`,
    )
  ).rows[0];
  assert.equal(afterDel.category_id, null);
  assert.equal(afterDel.subcategory_id, null);
  assert.equal(afterDel.brand_id, null);
  assert.equal(afterDel.model_id, null);
  assert.equal(afterDel.manufacturer_id, null);
});

await check('software and software_licenses support purchase_type and license_balances exposes it', async () => {
  const sw = (
    await db.query(
      `insert into public.software(name, license_model, purchase_type) values('Adobe CC','SaaS','Annual') returning id, purchase_type`,
    )
  ).rows[0];
  assert.equal(sw.purchase_type, 'Annual');

  const lic = (
    await db.query(
      `insert into public.software_licenses(name, software_id, license_type, purchase_type, purchased_quantity)
       values('Adobe CC Yearly', '${sw.id}', 'Subscription', 'One-time', 5) returning id`,
    )
  ).rows[0];
  const bal = (
    await db.query(`select purchase_type, available_quantity from public.license_balances where id='${lic.id}'`)
  ).rows[0];
  assert.equal(bal.purchase_type, 'One-time');
  assert.equal(Number(bal.available_quantity), 5);

  await assert.rejects(() =>
    db.query(
      `insert into public.software(name, purchase_type) values('Bad SW', 'InvalidType')`,
    ),
  );
  await assert.rejects(() =>
    db.query(
      `insert into public.software_licenses(name, software_id, license_type, purchase_type, purchased_quantity)
       values('Bad Lic', '${sw.id}', 'Perpetual', 'InvalidType', 1)`,
    ),
  );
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
