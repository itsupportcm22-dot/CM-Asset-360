begin;

-- 1. Clear custodian_id on asset return (unless a new custodian is explicitly specified)
--    so offboarding clearance properly clears assets where the departing employee was custodian.
create or replace function private.asset_workflow() returns trigger language plpgsql security definer set search_path = '' as $$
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
      custodian_id = case when new.kind = 'return' then new.custodian_id else coalesce(new.custodian_id, custodian_id) end,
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

-- 2. Also clear custodian_id when an asset disposal is approved.
create or replace function private.disposal_workflow() returns trigger language plpgsql security definer set search_path = '' as $$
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
          employee_id = null,
          custodian_id = null
      where id = new.asset_id;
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

-- 3. Harden functions: explicit search_path on safe_uuid, explicit auth.uid() guard on mark_notification_read,
--    and initPlan-friendly (select auth.uid()) inside private.allowed.
create or replace function private.safe_uuid(p_text text)
returns uuid language sql immutable set search_path = '' as $$
  select case
    when p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_text::uuid
    else null
  end;
$$;

create or replace function public.mark_notification_read(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise insufficient_privilege;
  end if;
  update public.notifications
  set is_read = true
  where id = p_id and user_id = auth.uid();
end;
$$;

create or replace function private.allowed(p_module text, p_action text)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and exists(
    select 1
    from public.user_roles ur
    join public.role_permissions rp on rp.role_id = ur.role_id
    where ur.user_id = (select auth.uid())
      and rp.module in (p_module, '*')
      and rp.action in (p_action, 'manage')
  );
$$;

-- 4. Index unindexed foreign key columns for faster joins and parent-row deletes.
create index if not exists stocktake_sessions_site_idx on public.stocktake_sessions(site_id) where site_id is not null;
create index if not exists stocktake_sessions_department_idx on public.stocktake_sessions(department_id) where department_id is not null;
create index if not exists stocktake_sessions_location_idx on public.stocktake_sessions(location_id) where location_id is not null;
create index if not exists stocktake_items_expected_loc_idx on public.stocktake_items(expected_location_id) where expected_location_id is not null;
create index if not exists stocktake_items_found_loc_idx on public.stocktake_items(found_location_id) where found_location_id is not null;
create index if not exists stocktake_items_scanned_by_idx on public.stocktake_items(scanned_by) where scanned_by is not null;
create index if not exists discovered_devices_matched_asset_idx on public.discovered_devices(matched_asset_id) where matched_asset_id is not null;
create index if not exists work_orders_pm_schedule_idx on public.work_orders(pm_schedule_id) where pm_schedule_id is not null;
create index if not exists work_orders_verified_by_idx on public.work_orders(verified_by) where verified_by is not null;
create index if not exists work_orders_closed_by_idx on public.work_orders(closed_by) where closed_by is not null;
create index if not exists pm_schedule_work_order_idx on public.pm_schedule(work_order_id) where work_order_id is not null;
create index if not exists user_roles_role_idx on public.user_roles(role_id);
create index if not exists asset_disposals_approved_by_idx on public.asset_disposals(approved_by) where approved_by is not null;

commit;
