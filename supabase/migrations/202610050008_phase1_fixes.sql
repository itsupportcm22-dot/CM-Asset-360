begin;

-- 1. Additive view-all permissions so users holding Requester/Technician alongside broader roles
--    (e.g. IT Support, Supervisor, Admin) are not restricted by scope-limiting roles.
insert into public.permissions(module, action) values
  ('maintenance_requests_all', 'view'),
  ('work_orders_all', 'view')
on conflict (module, action) do nothing;

insert into public.role_permissions(role_id, module, action)
select r.id, p.module, 'view'
from public.roles r
cross join (values ('maintenance_requests_all'), ('work_orders_all')) as p(module)
where r.name in ('Admin', 'IT Support', 'Supervisor', 'Viewer', 'Asset Manager')
on conflict do nothing;

drop policy if exists read on public.maintenance_requests;
create policy read on public.maintenance_requests for select to authenticated using (
  private.allowed('maintenance_requests', 'view') and (
    private.allowed('maintenance_requests', 'manage')
    or private.allowed('maintenance_requests_all', 'view')
    or created_by = auth.uid()
    or not private.allowed('requester_scope', 'view')
  )
);

drop policy if exists edit on public.maintenance_requests;
create policy edit on public.maintenance_requests for update to authenticated using (
  private.allowed('maintenance_requests', 'update') and (
    private.allowed('maintenance_requests', 'manage')
    or private.allowed('maintenance_requests_all', 'view')
    or created_by = auth.uid()
    or not private.allowed('requester_scope', 'view')
  )
) with check (
  private.allowed('maintenance_requests', 'update') and (
    private.allowed('maintenance_requests', 'manage')
    or private.allowed('maintenance_requests_all', 'view')
    or created_by = auth.uid()
    or not private.allowed('requester_scope', 'view')
  )
);

drop policy if exists read on public.work_orders;
create policy read on public.work_orders for select to authenticated using (
  private.allowed('work_orders', 'view') and (
    private.allowed('work_orders', 'manage')
    or private.allowed('work_orders_all', 'view')
    or technician_id = auth.uid()
    or not private.allowed('technician_scope', 'view')
  )
);

drop policy if exists edit on public.work_orders;
create policy edit on public.work_orders for update to authenticated using (
  private.allowed('work_orders', 'update') and (
    private.allowed('work_orders', 'manage')
    or private.allowed('work_orders_all', 'view')
    or technician_id = auth.uid()
    or not private.allowed('technician_scope', 'view')
  )
) with check (
  private.allowed('work_orders', 'update') and (
    private.allowed('work_orders', 'manage')
    or private.allowed('work_orders_all', 'view')
    or technician_id = auth.uid()
    or not private.allowed('technician_scope', 'view')
  )
);

create or replace function private.request_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if pg_trigger_depth() = 1 then
    if tg_op = 'INSERT' and new.status <> 'New' then
      raise exception using errcode = '23514', message = 'NEW_REQUEST_MUST_START_NEW';
    end if;
    if tg_op = 'UPDATE'
      and private.allowed('requester_scope', 'view')
      and not private.allowed('maintenance_requests', 'manage')
      and not private.allowed('maintenance_requests_all', 'view')
    then
      if old.status <> 'New' or new.status <> old.status
        or new.responded_at is distinct from old.responded_at
        or new.resolved_at is distinct from old.resolved_at
      then
        raise exception using errcode = '42501', message = 'REQUESTER_EDIT_RESTRICTED';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- 2. Work order audit/approval metadata, separate PM checklist text, and Supervisor RPCs.
alter table public.work_orders
  add column if not exists checklist_text text,
  add column if not exists verified_by uuid references public.profiles(id),
  add column if not exists verified_at timestamptz,
  add column if not exists closed_by uuid references public.profiles(id),
  add column if not exists closed_at timestamptz;

drop index if exists public.one_work_order_per_request;
create unique index one_work_order_per_request
  on public.work_orders(request_id)
  where request_id is not null and status <> 'Cancelled';

create or replace function private.work_order_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op = 'INSERT' then
    if new.status not in ('Open', 'Assigned') then
      raise exception using errcode = '23514', message = 'WO_INVALID_INITIAL_STATUS';
    end if;
    if new.request_id is not null and not exists(
      select 1 from public.maintenance_requests where id = new.request_id and asset_id = new.asset_id
    ) then
      raise exception using errcode = '23514', message = 'WO_REQUEST_ASSET_MISMATCH';
    end if;
    new.parts_cost = 0;
  else
    if pg_trigger_depth() = 1 and new.parts_cost is distinct from old.parts_cost then
      raise exception using errcode = '42501', message = 'WO_PARTS_COST_READONLY';
    end if;
    if new.status is distinct from old.status then
      if old.status in ('Closed', 'Cancelled') then
        raise exception using errcode = '23514', message = 'WO_CANNOT_REOPEN';
      end if;
      if new.status in ('Verified', 'Closed') and not private.allowed('work_orders', 'approve') then
        raise exception using errcode = '42501', message = 'WO_APPROVAL_REQUIRED';
      end if;
      if (new.status = 'Verified' and old.status <> 'Completed')
        or (new.status = 'Closed' and old.status <> 'Verified')
      then
        raise exception using errcode = '23514', message = 'WO_INVALID_TRANSITION';
      end if;
      if new.status = 'Completed' and (nullif(btrim(coalesce(new.repair_details, '')), '') is null or new.started_at is null) then
        raise exception using errcode = '23514', message = 'WO_COMPLETION_REQUIRES_DETAILS';
      end if;
      if new.status = 'In Progress' then
        new.started_at = coalesce(new.started_at, now());
      end if;
      if new.status = 'Completed' then
        new.finished_at = coalesce(new.finished_at, now());
      end if;
      if new.status = 'Verified' then
        new.verified_by = auth.uid();
        new.verified_at = now();
      end if;
      if new.status = 'Closed' then
        new.closed_by = auth.uid();
        new.closed_at = now();
      end if;
    end if;
    if pg_trigger_depth() = 1
      and private.allowed('technician_scope', 'view')
      and not private.allowed('work_orders', 'manage')
      and not private.allowed('work_orders_all', 'view')
    then
      if new.technician_id is distinct from old.technician_id
        or new.asset_id is distinct from old.asset_id
        or new.request_id is distinct from old.request_id
        or new.supervisor_notes is distinct from old.supervisor_notes
      then
        raise exception using errcode = '42501', message = 'TECHNICIAN_EDIT_RESTRICTED';
      end if;
    end if;
  end if;
  return new;
end;
$$;

create or replace function private.work_order_effects() returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_asset public.assets;
  v_other_active boolean;
begin
  if new.request_id is not null then
    update public.maintenance_requests
    set
      status = case
        when new.status = 'Closed' then 'Closed'
        when new.status in ('Completed', 'Verified') then 'Resolved'
        when new.status = 'Cancelled' then case when status in ('Closed', 'Cancelled') then status else 'New' end
        when new.status in ('In Progress', 'Waiting Parts', 'Waiting Vendor') then new.status
        else 'Assigned'
      end,
      responded_at = coalesce(responded_at, now()),
      resolved_at = case
        when new.status in ('Completed', 'Verified', 'Closed') then coalesce(resolved_at, now())
        else resolved_at
      end
    where id = new.request_id;
  end if;

  if new.status = 'Completed' and new.pm_schedule_id is not null then
    update public.pm_plans
    set last_maintenance = coalesce(new.finished_at, now())::date
    where id = (select plan_id from public.pm_schedule where id = new.pm_schedule_id);
  end if;

  -- Synchronize asset operational status during maintenance lifecycle.
  select * into v_asset from public.assets where id = new.asset_id for update;
  if found and v_asset.status not in ('disposed', 'retired') then
    if new.status in ('In Progress', 'Waiting Parts', 'Waiting Vendor') then
      if v_asset.status <> 'under maintenance' then
        update public.assets set status = 'under maintenance' where id = v_asset.id;
      end if;
    elsif new.status in ('Completed', 'Verified', 'Closed', 'Cancelled') and v_asset.status = 'under maintenance' then
      select exists(
        select 1 from public.work_orders
        where asset_id = v_asset.id
          and id <> new.id
          and status in ('In Progress', 'Waiting Parts', 'Waiting Vendor')
      ) into v_other_active;
      if not v_other_active then
        update public.assets
        set status = case when employee_id is not null then 'assigned' else 'active' end
        where id = v_asset.id;
      end if;
    end if;
  end if;

  return null;
end;
$$;

create or replace function public.verify_work_order(p_id uuid, p_notes text default null)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.allowed('work_orders', 'approve') then
    raise exception using errcode = '42501', message = 'WO_APPROVAL_REQUIRED';
  end if;
  update public.work_orders
  set
    status = 'Verified',
    supervisor_notes = coalesce(nullif(btrim(p_notes), ''), supervisor_notes)
  where id = p_id and status = 'Completed';
  if not found then
    raise exception using errcode = '23514', message = 'WO_INVALID_TRANSITION';
  end if;
end;
$$;

create or replace function public.close_work_order(p_id uuid, p_notes text default null)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.allowed('work_orders', 'approve') then
    raise exception using errcode = '42501', message = 'WO_APPROVAL_REQUIRED';
  end if;
  update public.work_orders
  set
    status = 'Closed',
    supervisor_notes = coalesce(nullif(btrim(p_notes), ''), supervisor_notes)
  where id = p_id and status = 'Verified';
  if not found then
    raise exception using errcode = '23514', message = 'WO_INVALID_TRANSITION';
  end if;
end;
$$;

revoke all on function public.verify_work_order(uuid, text), public.close_work_order(uuid, text) from public, anon;
grant execute on function public.verify_work_order(uuid, text), public.close_work_order(uuid, text) to authenticated;

-- 3. Inventory trigger update for additive work_orders_all scope and clear error messages.
create or replace function private.inventory_post() returns trigger language plpgsql security definer set search_path='' as $$
declare
  p public.spare_parts;
  delta numeric;
  w public.work_orders;
  remaining numeric;
  remaining_cost numeric;
  tech_only boolean;
begin
  tech_only := private.allowed('technician_scope', 'view')
    and not private.allowed('inventory_transactions', 'manage')
    and not private.allowed('work_orders_all', 'view');

  select * into p from public.spare_parts where id = new.part_id for update;
  if not found then
    raise exception using errcode = '23503', message = 'PART_NOT_FOUND';
  end if;

  if new.work_order_id is not null then
    select * into w from public.work_orders where id = new.work_order_id for update;
    if not found or w.status in ('Completed', 'Verified', 'Closed', 'Cancelled') then
      raise exception using errcode = '23514', message = 'WO_NOT_OPEN_FOR_PARTS';
    end if;
    if tech_only and w.technician_id is distinct from auth.uid() then
      raise exception using errcode = '42501', message = 'TECHNICIAN_WO_FORBIDDEN';
    end if;
    if new.kind = 'Return' then
      select
        coalesce(sum(case when kind = 'Issue' then quantity when kind = 'Return' then -quantity else 0 end), 0),
        coalesce(sum(case when kind = 'Issue' then quantity * unit_cost when kind = 'Return' then -quantity * unit_cost else 0 end), 0)
      into remaining, remaining_cost
      from public.inventory_transactions
      where part_id = new.part_id and work_order_id = new.work_order_id;
      if new.quantity > remaining then
        raise exception using errcode = '23514', message = 'RETURN_EXCEEDS_ISSUED';
      end if;
      new.unit_cost = remaining_cost / nullif(remaining, 0);
    end if;
  elsif tech_only then
    raise exception using errcode = '42501', message = 'TECHNICIAN_REQUIRES_WO';
  end if;

  if new.kind = 'Adjust' and not private.allowed('inventory_transactions', 'approve') then
    raise exception using errcode = '42501', message = 'STOCK_ADJUST_APPROVAL_REQUIRED';
  end if;
  if tech_only and new.kind not in ('Issue', 'Return') then
    raise exception using errcode = '42501', message = 'TECHNICIAN_KIND_FORBIDDEN';
  end if;

  delta = case when new.kind = 'Issue' then -new.quantity else new.quantity end;
  if coalesce(p.quantity, 0) + delta < 0 then
    raise exception using errcode = '23514', message = 'INSUFFICIENT_STOCK';
  end if;
  if new.kind = 'Receive' and new.unit_cost is not null and (coalesce(p.quantity, 0) + delta) > 0 then
    update public.spare_parts
    set average_cost = (coalesce(quantity, 0) * coalesce(average_cost, 0) + delta * new.unit_cost) / (coalesce(quantity, 0) + delta)
    where id = p.id;
  end if;
  new.unit_cost = case when new.kind = 'Issue' then coalesce(p.average_cost, 0) else coalesce(new.unit_cost, p.average_cost, 0) end;
  update public.spare_parts set quantity = coalesce(quantity, 0) + delta where id = p.id;
  if new.work_order_id is not null then
    update public.work_orders
    set parts_cost = parts_cost + case
      when new.kind = 'Issue' then new.quantity * new.unit_cost
      when new.kind = 'Return' then -new.quantity * new.unit_cost
      else 0
    end
    where id = new.work_order_id;
  end if;
  return new;
end;
$$;

-- 4. Fix asset_movements hierarchy derivation so moving location across buildings stays consistent.
create or replace function private.asset_workflow() returns trigger language plpgsql security definer set search_path='' as $$
declare
  a public.assets;
  v_building uuid;
  v_site uuid;
  v_company uuid;
begin
  select * into a from public.assets where id = new.asset_id for update;
  if not found then
    raise exception using errcode = '23503', message = 'ASSET_NOT_FOUND';
  end if;
  if a.status = 'disposed' then
    raise exception using errcode = '23514', message = 'ASSET_ALREADY_DISPOSED';
  end if;
  if tg_table_name = 'asset_assignments' then
    if new.kind = 'loan' and new.expected_return is null then
      raise exception using errcode = '23514', message = 'LOAN_REQUIRES_RETURN_DATE';
    end if;
    update public.assets
    set
      employee_id = case when new.kind = 'return' then null else new.employee_id end,
      custodian_id = coalesce(new.custodian_id, custodian_id),
      department_id = coalesce(new.department_id, department_id),
      status = case when new.kind = 'return' then 'in stock' when new.kind = 'loan' then 'loaned' else 'assigned' end
    where id = a.id;
  elsif tg_table_name = 'asset_movements' then
    new.from_location_id = a.location_id;
    new.from_employee_id = a.employee_id;
    if new.to_location_id is null
      and new.to_employee_id is null
      and new.to_department_id is null
      and new.to_site_id is null
      and new.to_building_id is null
    then
      raise exception using errcode = '23514', message = 'MOVEMENT_REQUIRES_TARGET';
    end if;

    v_building := new.to_building_id;
    v_site := new.to_site_id;
    v_company := a.company_id;

    if new.to_location_id is not null and v_building is null then
      select building_id into v_building from public.locations where id = new.to_location_id;
    end if;
    if v_building is not null and v_site is null then
      select site_id into v_site from public.buildings where id = v_building;
    end if;
    if v_site is not null then
      select coalesce(company_id, v_company) into v_company from public.sites where id = v_site;
    end if;

    update public.assets
    set
      location_id = coalesce(new.to_location_id, location_id),
      employee_id = coalesce(new.to_employee_id, employee_id),
      department_id = coalesce(new.to_department_id, department_id),
      building_id = coalesce(v_building, building_id),
      site_id = coalesce(v_site, site_id),
      company_id = coalesce(v_company, company_id)
    where id = a.id;
  end if;
  return new;
end;
$$;

-- 5. Disposal rejection workflow, duplicate pending prevention, and automatic license/PM cleanup on approval.
alter table public.asset_disposals
  add column if not exists approved_at timestamptz,
  add column if not exists rejection_reason text;

do $$
declare
  c_name text;
begin
  select conname into c_name
  from pg_constraint
  where conrelid = 'public.asset_disposals'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%approval_status%';
  if c_name is not null then
    execute format('alter table public.asset_disposals drop constraint %I', c_name);
  end if;
end $$;

alter table public.asset_disposals
  add constraint asset_disposals_approval_status_check
  check (approval_status in ('Pending', 'Approved', 'Rejected'));

create unique index if not exists one_pending_disposal_per_asset
  on public.asset_disposals(asset_id)
  where approval_status = 'Pending';

create or replace function private.disposal_workflow() returns trigger language plpgsql security definer set search_path='' as $$
declare
  a public.assets;
begin
  select * into a from public.assets where id = new.asset_id for update;
  if not found then
    raise exception using errcode = '23503', message = 'ASSET_NOT_FOUND';
  end if;
  if a.status = 'disposed' then
    raise exception using errcode = '23514', message = 'ASSET_ALREADY_DISPOSED';
  end if;
  if tg_op = 'INSERT' then
    new.approved_by = null;
    new.approved_at = null;
    new.approval_status = 'Pending';
  else
    if old.approval_status <> 'Pending'
      or new.approval_status not in ('Approved', 'Rejected')
      or not private.allowed('asset_disposals', 'approve')
    then
      raise exception using errcode = '42501', message = 'DISPOSAL_APPROVAL_INVALID';
    end if;
    new.approved_by = auth.uid();
    new.approved_at = now();
    if new.approval_status = 'Approved' then
      update public.assets
      set status = case when new.method = 'retire' then 'retired' else 'disposed' end,
          employee_id = null
      where id = new.asset_id;
      -- Release active software licenses and deactivate recurring PM plans for disposed assets.
      delete from public.license_allocations where asset_id = new.asset_id;
      update public.pm_plans set active = false where asset_id = new.asset_id and active;
      insert into public.audit_logs(module, entity_id, action, actor_id, new_value)
      values ('asset_disposals', new.id, 'APPROVE', auth.uid(), to_jsonb(new));
    else
      insert into public.audit_logs(module, entity_id, action, actor_id, new_value)
      values ('asset_disposals', new.id, 'REJECT', auth.uid(), to_jsonb(new));
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.reject_disposal(p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.allowed('asset_disposals', 'approve') then
    raise exception using errcode = '42501', message = 'DISPOSAL_APPROVAL_INVALID';
  end if;
  update public.asset_disposals
  set approval_status = 'Rejected',
      rejection_reason = nullif(btrim(p_reason), '')
  where id = p_id and approval_status = 'Pending';
  if not found then
    raise exception using errcode = '23514', message = 'DISPOSAL_NOT_PENDING';
  end if;
end;
$$;

revoke all on function public.reject_disposal(uuid, text) from public, anon;
grant execute on function public.reject_disposal(uuid, text) to authenticated;

-- 6. PM order generation keeps checklist separate from repair_details and sets Assigned when technician exists.
create or replace function public.generate_pm_orders() returns integer language plpgsql security definer set search_path='' as $$
declare
  p public.pm_plans;
  s uuid;
  w uuid;
  count_generated integer = 0;
  step interval;
begin
  if auth.uid() is not null and not private.allowed('pm_plans', 'create') then
    raise exception using errcode = '42501', message = 'PM_GENERATE_FORBIDDEN';
  end if;
  if auth.uid() is null and session_user <> 'postgres' then
    raise exception using errcode = '42501', message = 'PM_GENERATE_FORBIDDEN';
  end if;
  for p in
    select * from public.pm_plans
    where active and next_maintenance <= current_date
    order by next_maintenance
    for update skip locked
  loop
    insert into public.pm_schedule(plan_id, due_date)
    values (p.id, p.next_maintenance)
    on conflict do nothing
    returning id into s;
    if s is not null then
      insert into public.work_orders(
        asset_id, technician_id, priority, status, scheduled_date, checklist_text, pm_schedule_id
      ) values (
        p.asset_id,
        p.technician_id,
        'Medium',
        case when p.technician_id is not null then 'Assigned' else 'Open' end,
        p.next_maintenance,
        p.checklist,
        s
      ) returning id into w;
      update public.pm_schedule set work_order_id = w where id = s;
      count_generated = count_generated + 1;
    end if;
    step = case p.recurrence
      when 'daily' then interval '1 day'
      when 'weekly' then interval '7 days'
      when 'monthly' then interval '1 month'
      when 'quarterly' then interval '3 months'
      when 'six-monthly' then interval '6 months'
      when 'yearly' then interval '1 year'
      else make_interval(days => greatest(1, coalesce(p.interval_days, 1))::integer)
    end;
    update public.pm_plans set next_maintenance = (p.next_maintenance + step)::date where id = p.id;
  end loop;
  return count_generated;
end;
$$;

-- 7. Dashboard & Alerts: unify warranty_overview, read system_settings warning days, and include response_hours SLA.
create or replace function private.setting_int(p_name text, p_default integer)
returns integer language sql stable security definer set search_path='' as $$
  select coalesce(
    (select case when value ~ '^\d+$' then value::integer end from public.system_settings where name = p_name limit 1),
    p_default
  );
$$;

create or replace function public.dashboard_summary() returns jsonb language sql stable security invoker set search_path='' as $$
with cfg as (
  select
    private.setting_int('warranty_warning_days', 30) as w_days,
    private.setting_int('license_warning_days', 30) as l_days
)
select jsonb_build_object(
  'metrics', jsonb_build_object(
    'Total Assets', (select count(*) from public.assets),
    'Active Assets', (select count(*) from public.assets where status = 'active'),
    'Assigned Assets', (select count(*) from public.assets where status = 'assigned'),
    'Under Maintenance', (select count(*) from public.assets where status = 'under maintenance'),
    'Open Requests', (select count(*) from public.maintenance_requests where status not in ('Resolved', 'Closed', 'Cancelled')),
    'Open Work Orders', (select count(*) from public.work_orders where status not in ('Completed', 'Verified', 'Closed', 'Cancelled')),
    'Overdue PM', (select count(*) from public.pm_plans where active and next_maintenance < current_date),
    'Low Stock', (select count(*) from public.spare_parts where quantity <= minimum_quantity),
    'Warranty Expiring', (select count(*) from public.warranty_overview w, cfg where w.end_date between current_date and current_date + cfg.w_days),
    'License Expiring', (select count(*) from public.software_licenses l, cfg where l.expiration_date between current_date and current_date + cfg.l_days)
  ),
  'status', coalesce((select jsonb_agg(t) from (select status as name, count(*) as value from public.assets group by status) t), '[]'),
  'category', coalesce((select jsonb_agg(t) from (select coalesce(c.name, 'Uncategorized') as name, count(*) as value from public.assets a left join public.asset_categories c on c.id = a.category_id group by c.name) t), '[]'),
  'requests', coalesce((select jsonb_agg(t) from (select * from public.maintenance_requests order by created_at desc limit 5) t), '[]'),
  'upcoming', coalesce((select jsonb_agg(t) from (select * from public.pm_plans where active order by next_maintenance limit 5) t), '[]'),
  'kpi', jsonb_build_object(
    'mttr', (select avg(extract(epoch from finished_at - started_at) / 3600) from public.work_orders where status in ('Completed', 'Verified', 'Closed') and started_at is not null and finished_at is not null),
    'downtime', (select coalesce(sum(downtime_hours), 0) from public.work_orders),
    'cost', (select coalesce(sum(total_cost), 0) from public.work_orders)
  )
);
$$;

create or replace function public.alerts()
returns table(id text, name text, kind text, link text, is_read boolean)
language sql stable security invoker set search_path='' as $$
with cfg as (
  select
    private.setting_int('warranty_warning_days', 30) as w_days,
    private.setting_int('license_warning_days', 30) as l_days
),
source as (
  select 'pm:' || id::text as id, name,
    case when next_maintenance < current_date then 'PM overdue' else 'PM due' end as kind,
    '/maintenance/preventive/' || id::text as link
  from public.pm_plans
  where active and next_maintenance <= current_date + 7

  union all
  select 'stock:' || id::text, name, 'Low stock', '/inventory/' || id::text
  from public.spare_parts
  where quantity <= minimum_quantity

  union all
  select 'warranty:' || w.source || ':' || w.id::text,
    coalesce(w.name, w.asset_code),
    'Warranty expiring',
    case when w.source = 'assets' then '/assets/' || w.id::text else '/warranty/' || w.id::text end
  from public.warranty_overview w, cfg
  where w.end_date between current_date and current_date + cfg.w_days

  union all
  select 'license:' || l.id::text, l.name, 'License expiring', '/licenses/' || l.id::text
  from public.software_licenses l, cfg
  where l.expiration_date between current_date and current_date + cfg.l_days

  union all
  select 'contract:' || id::text, name, 'Contract expiring', '/contracts/' || id::text
  from public.contracts
  where end_date between current_date and current_date + coalesce(warning_days, 30)::integer

  union all
  select 'sla:' || id::text, code,
    case
      when now() > created_at + (
        case when started_at is null
          then least(coalesce(response_hours, 24), coalesce(resolution_hours, 48))
          else coalesce(resolution_hours, 48)
        end
      ) * interval '1 hour' then 'SLA breached'
      else 'SLA near breach'
    end,
    '/maintenance/work-orders/' || id::text
  from public.work_orders
  where status not in ('Completed', 'Verified', 'Closed', 'Cancelled')
    and now() > created_at + (
      case when started_at is null
        then least(coalesce(response_hours, 24), coalesce(resolution_hours, 48))
        else coalesce(resolution_hours, 48)
      end
    ) * interval '0.8 hours'

  union all
  select 'assigned:' || id::text, code, 'Work Order assigned', '/maintenance/work-orders/' || id::text
  from public.work_orders
  where technician_id = auth.uid() and status not in ('Closed', 'Cancelled')
)
select s.id, s.name, s.kind, s.link,
  exists(select 1 from public.notifications n where n.user_id = auth.uid() and n.dedupe_key = s.id and n.is_read)
from source s
limit 500;
$$;

-- 8. Attachment & storage policy hardening: safe UUID parsing + allow uploader/editors to delete attachments.
create or replace function private.entity_access(p_module text, p_entity uuid, p_action text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare
  ok boolean;
begin
  if not private.allowed(p_module, p_action) then return false; end if;
  if p_module = 'maintenance_requests'
    and private.allowed('requester_scope', 'view')
    and not private.allowed(p_module, 'manage')
    and not private.allowed('maintenance_requests_all', 'view')
  then
    return exists(select 1 from public.maintenance_requests where id = p_entity and created_by = auth.uid());
  end if;
  if p_module = 'work_orders'
    and private.allowed('technician_scope', 'view')
    and not private.allowed(p_module, 'manage')
    and not private.allowed('work_orders_all', 'view')
  then
    return exists(select 1 from public.work_orders where id = p_entity and technician_id = auth.uid());
  end if;
  if not exists(select 1 from public.permissions where module = p_module)
    or p_module in ('roles', 'profiles', 'audit_logs', 'system_settings')
  then
    return false;
  end if;
  execute format('select exists(select 1 from public.%I where id = $1)', p_module) into ok using p_entity;
  return ok;
end;
$$;

create or replace function private.safe_uuid(p_text text)
returns uuid language sql immutable as $$
  select case
    when p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_text::uuid
    else null
  end;
$$;

drop policy if exists remove on public.attachments;
create policy remove on public.attachments for delete to authenticated using (
  (uploaded_by = auth.uid() and private.entity_access(module, entity_id, 'update'))
  or private.entity_access(module, entity_id, 'delete')
);

drop policy if exists document_read on storage.objects;
create policy document_read on storage.objects for select to authenticated using (
  bucket_id = 'documents'
  and private.safe_uuid(split_part(name, '/', 2)) is not null
  and private.entity_access(split_part(name, '/', 1), private.safe_uuid(split_part(name, '/', 2)), 'view')
);

drop policy if exists document_add on storage.objects;
create policy document_add on storage.objects for insert to authenticated with check (
  bucket_id = 'documents'
  and private.safe_uuid(split_part(name, '/', 2)) is not null
  and private.entity_access(split_part(name, '/', 1), private.safe_uuid(split_part(name, '/', 2)), 'update')
);

drop policy if exists document_remove on storage.objects;
create policy document_remove on storage.objects for delete to authenticated using (
  bucket_id = 'documents'
  and private.safe_uuid(split_part(name, '/', 2)) is not null
  and (
    private.entity_access(split_part(name, '/', 1), private.safe_uuid(split_part(name, '/', 2)), 'delete')
    or private.entity_access(split_part(name, '/', 1), private.safe_uuid(split_part(name, '/', 2)), 'update')
  )
);

-- 9. Collision-safe auto-numbering triggers (safe after manual/Excel code imports).
create or replace function private.number_assets() returns trigger language plpgsql security definer set search_path='' as $$
declare candidate text;
begin
  if new.code is null or new.code = '' then
    loop
      candidate := 'AST-' || lpad(nextval('public.assets_number_seq')::text, 6, '0');
      exit when not exists(select 1 from public.assets where code = candidate);
    end loop;
    new.code := candidate;
  end if;
  return new;
end;
$$;

create or replace function private.number_vendors() returns trigger language plpgsql security definer set search_path='' as $$
declare candidate text;
begin
  if new.code is null or new.code = '' then
    loop
      candidate := 'VEN-' || lpad(nextval('public.vendors_number_seq')::text, 6, '0');
      exit when not exists(select 1 from public.vendors where code = candidate);
    end loop;
    new.code := candidate;
  end if;
  return new;
end;
$$;

create or replace function private.number_maintenance_requests() returns trigger language plpgsql security definer set search_path='' as $$
declare candidate text;
begin
  if new.code is null or new.code = '' then
    loop
      candidate := 'MR-' || extract(year from current_date)::text || '-' || lpad(nextval('public.maintenance_requests_number_seq')::text, 6, '0');
      exit when not exists(select 1 from public.maintenance_requests where code = candidate);
    end loop;
    new.code := candidate;
  end if;
  return new;
end;
$$;

create or replace function private.number_work_orders() returns trigger language plpgsql security definer set search_path='' as $$
declare candidate text;
begin
  if new.code is null or new.code = '' then
    loop
      candidate := 'WO-' || extract(year from current_date)::text || '-' || lpad(nextval('public.work_orders_number_seq')::text, 6, '0');
      exit when not exists(select 1 from public.work_orders where code = candidate);
    end loop;
    new.code := candidate;
  end if;
  return new;
end;
$$;

create or replace function private.number_spare_parts() returns trigger language plpgsql security definer set search_path='' as $$
declare candidate text;
begin
  if new.code is null or new.code = '' then
    loop
      candidate := 'SP-' || lpad(nextval('public.spare_parts_number_seq')::text, 6, '0');
      exit when not exists(select 1 from public.spare_parts where code = candidate);
    end loop;
    new.code := candidate;
  end if;
  return new;
end;
$$;

commit;
