import fs from 'node:fs';
import { modules } from '../src/lib/modules.ts';
const q = (s) => "'" + s.replaceAll("'", "''") + "'";
let sql = `-- Generated from the reviewed module schema. PostgreSQL / Supabase.\nbegin;\ncreate schema if not exists private;\nrevoke all on schema private from public;\n`;
for (const m of modules.filter((m) => m.key !== 'audit_logs')) {
  const fields = m.fields.map(
    (f) =>
      `${f.key} ${f.ref ? 'uuid' : f.type === 'number' ? 'numeric' : f.type === 'date' ? 'date' : f.type === 'datetime-local' ? 'timestamptz' : f.type === 'boolean' ? 'boolean' : 'text'}${f.required ? ' not null' : ''}${f.key === 'quantity' && m.key === 'spare_parts' ? ' default 0' : ''}${f.min !== undefined ? ` check (${f.key} >= ${f.min})` : ''}${f.options ? ` check (${f.key} in (${f.options.map(q).join(',')}))` : ''}${f.key === 'code' ? ' unique' : ''}`,
  );
  sql += `create table public.${m.key} (id uuid primary key ${m.key === 'profiles' ? 'references auth.users(id) on delete cascade' : 'default gen_random_uuid()'},${fields.join(',')},created_at timestamptz not null default now(),updated_at timestamptz not null default now(),created_by uuid references auth.users(id) default auth.uid(),updated_by uuid references auth.users(id) default auth.uid());\n`;
}
for (const m of modules.filter((m) => m.key !== 'audit_logs'))
  for (const f of m.fields.filter((f) => f.ref))
    sql += `alter table public.${m.key} add foreign key (${f.key}) references public.${f.ref}(id); create index on public.${m.key}(${f.key});\n`;
sql += `
create table public.permissions(id uuid primary key default gen_random_uuid(),module text not null,action text not null check(action in ('view','create','update','delete','approve','export','manage')),unique(module,action));
create table public.role_permissions(id uuid primary key default gen_random_uuid(),role_id uuid not null references public.roles(id) on delete cascade,module text not null,action text not null,created_at timestamptz not null default now(),foreign key(module,action) references public.permissions(module,action),unique(role_id,module,action));
create table public.user_roles(id uuid primary key default gen_random_uuid(),user_id uuid not null references public.profiles(id) on delete cascade,role_id uuid not null references public.roles(id),created_at timestamptz not null default now(),unique(user_id,role_id));
create table public.audit_logs(id uuid primary key default gen_random_uuid(),module text not null,entity_id uuid,action text not null,actor_id uuid,old_value jsonb,new_value jsonb,ip inet,user_agent text,created_at timestamptz not null default now());
create index on public.audit_logs(module,entity_id,created_at desc);
create table public.attachments(id uuid primary key default gen_random_uuid(),module text not null,entity_id uuid not null,name text not null,path text not null unique,uploaded_by uuid not null default auth.uid() references auth.users(id),created_at timestamptz not null default now());
create table public.notifications(id uuid primary key default gen_random_uuid(),user_id uuid not null references public.profiles(id),name text not null,kind text not null,link text,is_read boolean not null default false,dedupe_key text not null,created_at timestamptz not null default now(),unique(user_id,dedupe_key));
create index on public.notifications(user_id,is_read);
create table public.pm_schedule(id uuid primary key default gen_random_uuid(),plan_id uuid not null references public.pm_plans(id),due_date date not null,work_order_id uuid references public.work_orders(id),created_at timestamptz default now(),unique(plan_id,due_date));
alter table public.asset_disposals add column approved_by uuid references public.profiles(id);
alter table public.work_orders add column pm_schedule_id uuid references public.pm_schedule(id),add column parts_cost numeric not null default 0,add column total_cost numeric generated always as (coalesce(repair_cost,0)+coalesce(labor_cost,0)+parts_cost) stored;
alter table public.asset_assignments add check(kind='return' or employee_id is not null or department_id is not null);
alter table public.inventory_transactions add check(quantity<>0 and (kind='Adjust' or quantity>0));
alter table public.license_allocations add check((asset_id is null) <> (employee_id is null));
create unique index license_asset_unique on public.license_allocations(license_id,asset_id) where asset_id is not null;
create unique index license_employee_unique on public.license_allocations(license_id,employee_id) where employee_id is not null;
alter table public.depreciation_records add check(salvage_value<=acquisition_cost),add unique(asset_id);
alter table public.pm_plans add check(recurrence<>'custom' or interval_days>=1);
alter table public.roles add unique(name);
alter table public.system_settings add unique(name);
alter table public.work_orders add check(finished_at>=started_at);
alter table public.contracts add check(end_date>=start_date);
alter table public.warranties add check(end_date>=start_date);
alter table public.assets add check(warranty_end>=warranty_start);
alter table public.software_installations add unique(software_id,asset_id);
create unique index one_work_order_per_request on public.work_orders(request_id) where request_id is not null;
create function private.allowed(p_module text,p_action text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.user_roles ur join public.role_permissions rp on rp.role_id=ur.role_id where ur.user_id=auth.uid() and rp.module in (p_module,'*') and rp.action in (p_action,'manage'));
$$;
create function public.my_permissions() returns table(module text,action text) language sql stable security definer set search_path='' as $$ select distinct rp.module,rp.action from public.user_roles ur join public.role_permissions rp on rp.role_id=ur.role_id where ur.user_id=auth.uid(); $$;
create function private.stamp() returns trigger language plpgsql set search_path='' as $$ begin
 if tg_op='INSERT' then new.created_by=auth.uid();new.created_at=now();else new.created_by=old.created_by;new.created_at=old.created_at;end if;
 new.updated_at=now();new.updated_by=auth.uid();return new;end;$$;
create function private.audit_change() returns trigger language plpgsql security definer set search_path='' as $$ begin
 insert into public.audit_logs(module,entity_id,action,actor_id,old_value,new_value) values(tg_table_name,case when tg_op='DELETE' then old.id else new.id end,tg_op,auth.uid(),case when tg_op<>'INSERT' then to_jsonb(old) end,case when tg_op<>'DELETE' then to_jsonb(new) end);return null;end;$$;
create function public.record_client_event(p_module text,p_action text,p_entity uuid default null) returns void language plpgsql security definer set search_path='' as $$ begin
 if auth.uid() is null or not (p_action='LOGIN' and p_module='auth' or p_action='EXPORT' and private.allowed(p_module,'export')) then raise insufficient_privilege;end if;
 insert into public.audit_logs(module,entity_id,action,actor_id) values(p_module,p_entity,p_action,auth.uid());end;$$;
create function private.new_profile() returns trigger language plpgsql security definer set search_path='' as $$ begin
 insert into public.profiles(id,name,email) values(new.id,coalesce(new.raw_user_meta_data->>'name',split_part(new.email,'@',1)),new.email);
 insert into public.user_roles(user_id,role_id) select new.id,id from public.roles where name='Requester';return new;end;$$;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.new_profile();
`;
const keys = [
  ...modules.map((m) => m.key),
  'permissions',
  'role_permissions',
  'user_roles',
  'attachments',
  'notifications',
  'pm_schedule',
];
for (const key of keys) {
  sql += `alter table public.${key} enable row level security; grant select,insert,update,delete on public.${key} to authenticated;\n`;
  if (
    ![
      'audit_logs',
      'attachments',
      'notifications',
      'pm_schedule',
      'permissions',
      'role_permissions',
      'user_roles',
    ].includes(key)
  )
    sql += `create trigger stamp before insert or update on public.${key} for each row execute function private.stamp();\n`;
  if (!['audit_logs', 'permissions', 'notifications'].includes(key))
    sql += `create trigger audit after insert or update or delete on public.${key} for each row execute function private.audit_change();\n`;
}
for (const m of modules) {
  if (['audit_logs', 'profiles', 'roles', 'system_settings'].includes(m.key)) continue;
  let select = `private.allowed('${m.key}','view')`;
  if (m.key === 'maintenance_requests')
    select += ` and (private.allowed('maintenance_requests','manage') or created_by=auth.uid() or not private.allowed('requester_scope','view'))`;
  if (m.key === 'work_orders')
    select += ` and (private.allowed('work_orders','manage') or technician_id=auth.uid() or not private.allowed('technician_scope','view'))`;
  sql += `create policy read on public.${m.key} for select to authenticated using (${select});\n`;
  if (!m.noCreate)
    sql += `create policy add on public.${m.key} for insert to authenticated with check(private.allowed('${m.key}','create')${m.key === 'asset_disposals' ? " and private.allowed('asset_disposals','approve')" : ''});\n`;
  if (!m.immutable) {
    let update = `private.allowed('${m.key}','update')`;
    if (m.key === 'work_orders')
      update += ` and (not private.allowed('technician_scope','view') or technician_id=auth.uid() or private.allowed('work_orders','manage'))`;
    if (m.key === 'maintenance_requests')
      update += ` and (not private.allowed('requester_scope','view') or created_by=auth.uid() or private.allowed('maintenance_requests','manage'))`;
    sql += `create policy edit on public.${m.key} for update to authenticated using(${update}) with check(${update});\n`;
  }
  if (!m.noDelete && !m.immutable)
    sql += `create policy remove on public.${m.key} for delete to authenticated using(private.allowed('${m.key}','delete'));\n`;
}
sql += `
create policy read on public.profiles for select to authenticated using(id=auth.uid() or private.allowed('profiles','view'));
create policy edit on public.profiles for update to authenticated using(private.allowed('profiles','update')) with check(private.allowed('profiles','update'));
create policy read on public.audit_logs for select to authenticated using(private.allowed('audit_logs','view'));
create policy read on public.roles for select to authenticated using(private.allowed('roles','view'));
create policy write on public.roles for all to authenticated using(private.allowed('roles','manage')) with check(private.allowed('roles','manage'));
create policy read on public.permissions for select to authenticated using(private.allowed('roles','view'));
create policy write on public.role_permissions for all to authenticated using(private.allowed('roles','manage')) with check(private.allowed('roles','manage'));
create policy write on public.user_roles for all to authenticated using(private.allowed('roles','manage')) with check(private.allowed('roles','manage'));
create policy read on public.system_settings for select to authenticated using(private.allowed('system_settings','view'));
create policy write on public.system_settings for all to authenticated using(private.allowed('system_settings','manage')) with check(private.allowed('system_settings','manage'));
create policy read on public.notifications for select to authenticated using(user_id=auth.uid());
create policy read on public.pm_schedule for select to authenticated using(private.allowed('pm_plans','view'));
create function public.mark_notification_read(p_id uuid) returns void language plpgsql security definer set search_path='' as $$ begin update public.notifications set is_read=true where id=p_id and user_id=auth.uid();end;$$;
`;
for (const m of modules.filter((m) => m.prefix)) {
  sql += `create sequence public.${m.key}_number_seq;\ncreate function private.number_${m.key}() returns trigger language plpgsql security definer set search_path='' as $$ begin if new.code is null or new.code='' then new.code='${m.prefix}-'${['WO', 'MR'].includes(m.prefix) ? "||extract(year from current_date)::text||'-'" : ''}||lpad(nextval('public.${m.key}_number_seq')::text,6,'0');end if;return new;end;$$;\ncreate trigger number_record before insert on public.${m.key} for each row execute function private.number_${m.key}();\n`;
}
for (const m of modules) sql += `create index on public.${m.key}(created_at desc);\n`;
const actions = ['view', 'create', 'update', 'delete', 'approve', 'export', 'manage'];
for (const key of [
  ...modules.map((m) => m.key),
  '*',
  'requester_scope',
  'technician_scope',
  'inventory_override',
])
  for (const a of actions)
    sql += `insert into public.permissions(module,action) values(${q(key)},${q(a)});\n`;
for (const name of [
  'Super Admin',
  'Admin',
  'Asset Manager',
  'IT Support',
  'Technician',
  'Supervisor',
  'Requester',
  'Viewer',
])
  sql += `insert into public.roles(name) values(${q(name)});\n`;
sql += `insert into public.role_permissions(role_id,module,action) select id,'*','manage' from public.roles where name='Super Admin';\n`;
const grant = (role, key, action) => {
  sql += `insert into public.role_permissions(role_id,module,action) select id,${q(key)},${q(action)} from public.roles where name=${q(role)} on conflict do nothing;\n`;
};
for (const m of modules) {
  if (!['system_settings', 'roles'].includes(m.key)) grant('Admin', m.key, 'manage');
  if (!['system_settings', 'roles', 'profiles', 'audit_logs'].includes(m.key))
    grant('Viewer', m.key, 'view');
  if (
    ['Asset Management'].includes(m.group) ||
    ['employees', 'companies', 'sites', 'buildings', 'vendors'].includes(m.key)
  )
    for (const a of ['view', 'create', 'update', 'export']) grant('Asset Manager', m.key, a);
  if (['Maintenance', 'IT Management'].includes(m.group))
    for (const a of ['view', 'create', 'update', 'export']) grant('IT Support', m.key, a);
  if (!['system_settings', 'roles', 'profiles'].includes(m.key))
    for (const a of ['view', 'export']) grant('Supervisor', m.key, a);
}
for (const key of ['assets', 'work_orders', 'spare_parts', 'pm_plans', 'profiles'])
  grant('Technician', key, 'view');
grant('Technician', 'work_orders', 'update');
grant('Technician', 'inventory_transactions', 'create');
grant('Technician', 'inventory_transactions', 'view');
grant('Technician', 'technician_scope', 'view');
for (const key of ['assets', 'departments', 'maintenance_categories'])
  grant('Requester', key, 'view');
for (const a of ['view', 'create']) grant('Requester', 'maintenance_requests', a);
grant('Requester', 'requester_scope', 'view');
for (const key of ['work_orders', 'asset_disposals']) grant('Supervisor', key, 'approve');
sql += `grant usage on schema private to authenticated; grant execute on function private.allowed(text,text) to authenticated; revoke execute on all functions in schema public from public,anon; grant execute on function public.my_permissions(),public.record_client_event(text,text,uuid),public.mark_notification_read(uuid) to authenticated;\ncommit;\n`;
fs.writeFileSync('supabase/migrations/202610050001_core.sql', sql);
