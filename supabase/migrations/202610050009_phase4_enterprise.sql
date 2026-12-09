begin;

-- 1. Interactive PM Checklist structured results on work orders.
alter table public.work_orders
  add column if not exists checklist_results jsonb;

-- 2. Physical Asset Audit / Stocktake tables.
create table if not exists public.stocktake_sessions (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  name text not null,
  site_id uuid references public.sites(id),
  department_id uuid references public.departments(id),
  location_id uuid references public.locations(id),
  status text not null default 'Open' check (status in ('Open', 'Completed')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) default auth.uid(),
  updated_by uuid references auth.users(id) default auth.uid()
);

create index if not exists stocktake_sessions_created_idx on public.stocktake_sessions(created_at desc);

create table if not exists public.stocktake_items (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.stocktake_sessions(id) on delete cascade,
  asset_id uuid not null references public.assets(id),
  expected_location_id uuid references public.locations(id),
  found_location_id uuid references public.locations(id),
  status text not null default 'Pending' check (status in ('Pending', 'Found', 'Misplaced', 'Missing')),
  scanned_at timestamptz,
  scanned_by uuid references auth.users(id),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) default auth.uid(),
  updated_by uuid references auth.users(id) default auth.uid(),
  unique (session_id, asset_id)
);

create index if not exists stocktake_items_session_idx on public.stocktake_items(session_id);
create index if not exists stocktake_items_asset_idx on public.stocktake_items(asset_id);

create sequence if not exists public.stocktake_sessions_number_seq;
create or replace function private.number_stocktake_sessions() returns trigger language plpgsql security definer set search_path='' as $$
declare candidate text;
begin
  if new.code is null or new.code = '' then
    loop
      candidate := 'AUD-' || extract(year from current_date)::text || '-' || lpad(nextval('public.stocktake_sessions_number_seq')::text, 6, '0');
      exit when not exists(select 1 from public.stocktake_sessions where code = candidate);
    end loop;
    new.code := candidate;
  end if;
  return new;
end;
$$;

drop trigger if exists number_record on public.stocktake_sessions;
create trigger number_record before insert on public.stocktake_sessions
  for each row execute function private.number_stocktake_sessions();

drop trigger if exists stamp on public.stocktake_sessions;
create trigger stamp before insert or update on public.stocktake_sessions
  for each row execute function private.stamp();
drop trigger if exists audit on public.stocktake_sessions;
create trigger audit after insert or update or delete on public.stocktake_sessions
  for each row execute function private.audit_change();

drop trigger if exists stamp on public.stocktake_items;
create trigger stamp before insert or update on public.stocktake_items
  for each row execute function private.stamp();
drop trigger if exists audit on public.stocktake_items;
create trigger audit after insert or update or delete on public.stocktake_items
  for each row execute function private.audit_change();

-- Permissions & RLS for Stocktake
insert into public.permissions(module, action)
select m.module, a.action
from (values ('stocktake_sessions'), ('stocktake_items')) as m(module)
cross join (values ('view'), ('create'), ('update'), ('delete'), ('approve'), ('export'), ('manage')) as a(action)
on conflict (module, action) do nothing;

insert into public.role_permissions(role_id, module, action)
select r.id, m.module, a.action
from public.roles r
cross join (values ('stocktake_sessions'), ('stocktake_items')) as m(module)
cross join (values ('view'), ('create'), ('update'), ('export')) as a(action)
where r.name in ('Admin', 'Asset Manager', 'IT Support')
on conflict do nothing;

insert into public.role_permissions(role_id, module, action)
select r.id, m.module, a.action
from public.roles r
cross join (values ('stocktake_sessions'), ('stocktake_items')) as m(module)
cross join (values ('view'), ('export')) as a(action)
where r.name in ('Supervisor')
on conflict do nothing;

insert into public.role_permissions(role_id, module, action)
select r.id, m.module, 'view'
from public.roles r
cross join (values ('stocktake_sessions'), ('stocktake_items')) as m(module)
where r.name in ('Viewer')
on conflict do nothing;

alter table public.stocktake_sessions enable row level security;
grant select, insert, update, delete on public.stocktake_sessions to authenticated;
create policy read on public.stocktake_sessions for select to authenticated using (private.allowed('stocktake_sessions', 'view'));
create policy add on public.stocktake_sessions for insert to authenticated with check (private.allowed('stocktake_sessions', 'create'));
create policy edit on public.stocktake_sessions for update to authenticated using (private.allowed('stocktake_sessions', 'update')) with check (private.allowed('stocktake_sessions', 'update'));
create policy remove on public.stocktake_sessions for delete to authenticated using (private.allowed('stocktake_sessions', 'delete'));

alter table public.stocktake_items enable row level security;
grant select, insert, update, delete on public.stocktake_items to authenticated;
create policy read on public.stocktake_items for select to authenticated using (private.allowed('stocktake_items', 'view'));
create policy add on public.stocktake_items for insert to authenticated with check (private.allowed('stocktake_items', 'create'));
create policy edit on public.stocktake_items for update to authenticated using (private.allowed('stocktake_items', 'update')) with check (private.allowed('stocktake_items', 'update'));
create policy remove on public.stocktake_items for delete to authenticated using (private.allowed('stocktake_items', 'delete'));

-- 3. Employee Offboarding Asset & License Clearance RPC.
create or replace function public.employee_clearance(p_employee_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object(
  'assets', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'code', a.code, 'name', a.name, 'status', a.status,
      'serial_number', a.serial_number, 'location_id', a.location_id
    ))
    from public.assets a
    where (a.employee_id = p_employee_id or a.custodian_id = p_employee_id)
      and a.status not in ('disposed', 'retired')
  ), '[]'::jsonb),
  'licenses', coalesce((
    select jsonb_agg(jsonb_build_object(
      'allocation_id', la.id, 'license_id', l.id, 'name', l.name, 'license_type', l.license_type
    ))
    from public.license_allocations la
    join public.software_licenses l on l.id = la.license_id
    where la.employee_id = p_employee_id
  ), '[]'::jsonb)
);
$$;

revoke all on function public.employee_clearance(uuid) from public, anon;
grant execute on function public.employee_clearance(uuid) to authenticated;

commit;
