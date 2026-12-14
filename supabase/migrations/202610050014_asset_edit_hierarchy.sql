-- Allow authorized direct corrections to asset location/ownership fields in Edit Asset
-- (still audited in audit_logs, still blocks editing disposed assets or direct disposal status bypass)
-- and auto-derive site_id / company_id from department_id / site_id when omitted.

create or replace function private.protect_asset_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_trigger_depth() = 1 and tg_op = 'UPDATE' then
    if old.status = 'disposed'
       or (new.status in ('disposed', 'retired', 'assigned', 'loaned') and new.status is distinct from old.status)
    then
      raise check_violation;
    end if;
  end if;
  if new.subcategory_id is not null
     and not exists (
       select 1 from public.asset_subcategories
       where id = new.subcategory_id and category_id = new.category_id
     )
  then
    raise check_violation;
  end if;
  if new.model_id is not null
     and not exists (
       select 1 from public.asset_models
       where id = new.model_id and brand_id = new.brand_id
     )
  then
    raise check_violation;
  end if;
  return new;
end;
$$;

create or replace function private.validate_hierarchy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_site uuid;
  v_company uuid;
begin
  -- Auto-derive site_id from location -> building -> site, or from department -> site when omitted
  if new.building_id is null and new.location_id is not null then
    select l.building_id into new.building_id
    from public.locations l
    where l.id = new.location_id;
  end if;

  if new.site_id is null and new.building_id is not null then
    select b.site_id into new.site_id
    from public.buildings b
    where b.id = new.building_id;
  end if;

  if new.site_id is null and new.department_id is not null then
    select d.site_id into v_site
    from public.departments d
    where d.id = new.department_id;
    if v_site is not null then
      new.site_id := v_site;
    end if;
  end if;

  if new.company_id is null and new.site_id is not null then
    select s.company_id into v_company
    from public.sites s
    where s.id = new.site_id;
    if v_company is not null then
      new.company_id := v_company;
    end if;
  end if;

  if new.site_id is not null and new.company_id is not null
     and not exists (select 1 from public.sites where id = new.site_id and company_id = new.company_id)
  then
    raise check_violation;
  end if;
  if new.building_id is not null and new.site_id is not null
     and not exists (select 1 from public.buildings where id = new.building_id and site_id = new.site_id)
  then
    raise check_violation;
  end if;
  if new.location_id is not null and new.building_id is not null
     and not exists (select 1 from public.locations where id = new.location_id and building_id = new.building_id)
  then
    raise check_violation;
  end if;
  return new;
end;
$$;
