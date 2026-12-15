-- Step 16: UX, Scale & Master-Data Deletion Enhancements
-- 1) Priority-ordered alerts() with asset code on warranty rows + bulk read_alerts(text[]) RPC
-- 2) Site-scoped dashboard_summary(p_site_id) & analytics_summary(p_site_id) RPCs (sorted age & departments)
-- 3) Safe ON DELETE SET NULL for master-data FKs (categories, subcategories, brands, models, manufacturers)

-- 1. Priority-ordered alerts() so urgent SLA/PM/Low-Stock alerts are never truncated by large warranty batches
create or replace function public.alerts()
returns table(id text, name text, kind text, link text, is_read boolean)
language sql
stable
set search_path = ''
as $$
with cfg as (
  select
    private.setting_int('warranty_warning_days', 30) as w_days,
    private.setting_int('license_warning_days', 30) as l_days
),
source as (
  select
    'pm:' || id::text as id,
    name,
    case when next_maintenance < current_date then 'PM overdue' else 'PM due' end as kind,
    '/maintenance/preventive/' || id::text as link,
    case when next_maintenance < current_date then 2 else 6 end as prio
  from public.pm_plans
  where active and next_maintenance <= current_date + 7

  union all
  select
    'stock:' || id::text,
    name,
    'Low stock',
    '/inventory/' || id::text,
    4
  from public.spare_parts
  where quantity <= minimum_quantity

  union all
  select
    'warranty:' || w.source || ':' || w.id::text,
    coalesce(nullif(concat_ws(' · ', w.asset_code, w.name), ''), w.name, w.asset_code),
    'Warranty expiring',
    case when w.source = 'assets' then '/assets/' || w.id::text else '/warranty/' || w.id::text end,
    9
  from public.warranty_overview w, cfg
  where w.end_date between current_date and current_date + cfg.w_days

  union all
  select
    'license:' || l.id::text,
    l.name,
    'License expiring',
    '/licenses/' || l.id::text,
    8
  from public.software_licenses l, cfg
  where l.expiration_date between current_date and current_date + cfg.l_days

  union all
  select
    'contract:' || id::text,
    name,
    'Contract expiring',
    '/contracts/' || id::text,
    7
  from public.contracts
  where end_date between current_date and current_date + coalesce(warning_days, 30)::integer

  union all
  select
    'sla:' || id::text,
    code,
    case
      when now() > created_at + (
        case when started_at is null
          then least(coalesce(response_hours, 24), coalesce(resolution_hours, 48))
          else coalesce(resolution_hours, 48)
        end
      ) * interval '1 hour' then 'SLA breached'
      else 'SLA near breach'
    end,
    '/maintenance/work-orders/' || id::text,
    case
      when now() > created_at + (
        case when started_at is null
          then least(coalesce(response_hours, 24), coalesce(resolution_hours, 48))
          else coalesce(resolution_hours, 48)
        end
      ) * interval '1 hour' then 1
      else 3
    end
  from public.work_orders
  where status not in ('Completed', 'Verified', 'Closed', 'Cancelled')
    and now() > created_at + (
      case when started_at is null
        then least(coalesce(response_hours, 24), coalesce(resolution_hours, 48))
        else coalesce(resolution_hours, 48)
      end
    ) * interval '0.8 hours'

  union all
  select
    'assigned:' || id::text,
    code,
    'Work Order assigned',
    '/maintenance/work-orders/' || id::text,
    5
  from public.work_orders
  where technician_id = auth.uid() and status not in ('Closed', 'Cancelled')
)
select
  s.id,
  s.name,
  s.kind,
  s.link,
  exists(
    select 1
    from public.notifications n
    where n.user_id = auth.uid() and n.dedupe_key = s.id and n.is_read
  ) as is_read
from source s
order by s.prio asc, s.id asc
limit 500;
$$;

-- Bulk mark-alerts-read RPC (replaces N+1 sequential read_alert calls)
create or replace function public.read_alerts(p_keys text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    raise insufficient_privilege;
  end if;
  if p_keys is null or cardinality(p_keys) = 0 then
    return 0;
  end if;
  insert into public.notifications(user_id, name, kind, dedupe_key, is_read)
  select auth.uid(), 'Read receipt', 'receipt', k, true
  from (
    select distinct trim(val) as k
    from unnest(p_keys) as val
    where val is not null and trim(val) <> ''
    limit 1000
  ) dedup
  on conflict (user_id, dedupe_key) do update set is_read = true;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.read_alerts(text[]) from public;
grant execute on function public.read_alerts(text[]) to authenticated;

-- 2. Site-scoped dashboard_summary(p_site_id default null) — single RPC replaces 10-table fallback
drop function if exists public.dashboard_summary();
create or replace function public.dashboard_summary(p_site_id uuid default null)
returns jsonb
language sql
stable
set search_path = ''
as $$
with cfg as (
  select
    private.setting_int('warranty_warning_days', 30) as w_days,
    private.setting_int('license_warning_days', 30) as l_days
),
scoped_assets as (
  select *
  from public.assets
  where p_site_id is null or site_id = p_site_id
),
scoped_depts as (
  select id
  from public.departments
  where p_site_id is not null and site_id = p_site_id
),
scoped_requests as (
  select r.*
  from public.maintenance_requests r
  where p_site_id is null
     or exists (select 1 from scoped_assets a where a.id = r.asset_id)
     or exists (select 1 from scoped_depts d where d.id = r.department_id)
),
scoped_orders as (
  select w.*
  from public.work_orders w
  where p_site_id is null
     or exists (select 1 from scoped_assets a where a.id = w.asset_id)
),
scoped_pm as (
  select p.*
  from public.pm_plans p
  where p_site_id is null
     or exists (select 1 from scoped_assets a where a.id = p.asset_id)
),
scoped_warranties as (
  select w.*
  from public.warranty_overview w
  where p_site_id is null
     or exists (select 1 from scoped_assets a where a.id = w.asset_id)
)
select jsonb_build_object(
  'metrics', jsonb_build_object(
    'Total Assets', (select count(*) from scoped_assets),
    'Active Assets', (select count(*) from scoped_assets where status = 'active'),
    'Assigned Assets', (select count(*) from scoped_assets where status = 'assigned'),
    'Under Maintenance', (select count(*) from scoped_assets where status = 'under maintenance'),
    'Open Requests', (select count(*) from scoped_requests where status not in ('Resolved', 'Closed', 'Cancelled')),
    'Open Work Orders', (select count(*) from scoped_orders where status not in ('Completed', 'Verified', 'Closed', 'Cancelled')),
    'Overdue PM', (select count(*) from scoped_pm where active and next_maintenance < current_date),
    'Low Stock', (select count(*) from public.spare_parts where quantity <= minimum_quantity),
    'Warranty Expiring', (select count(*) from scoped_warranties w, cfg where w.end_date between current_date and current_date + cfg.w_days),
    'License Expiring', (select count(*) from public.software_licenses l, cfg where l.expiration_date between current_date and current_date + cfg.l_days)
  ),
  'status', coalesce((
    select jsonb_agg(t order by t.value desc)
    from (select status as name, count(*) as value from scoped_assets group by status) t
  ), '[]'::jsonb),
  'category', coalesce((
    select jsonb_agg(t order by t.value desc)
    from (
      select coalesce(c.name, 'Uncategorized') as name, count(*) as value
      from scoped_assets a
      left join public.asset_categories c on c.id = a.category_id
      group by c.name
    ) t
  ), '[]'::jsonb),
  'requests', coalesce((
    select jsonb_agg(t)
    from (select * from scoped_requests order by created_at desc limit 5) t
  ), '[]'::jsonb),
  'upcoming', coalesce((
    select jsonb_agg(t)
    from (select * from scoped_pm where active order by next_maintenance limit 5) t
  ), '[]'::jsonb),
  'kpi', jsonb_build_object(
    'mttr', (
      select avg(extract(epoch from finished_at - started_at) / 3600)
      from scoped_orders
      where status in ('Completed', 'Verified', 'Closed')
        and started_at is not null and finished_at is not null
    ),
    'downtime', (select coalesce(sum(downtime_hours), 0) from scoped_orders),
    'cost', (select coalesce(sum(total_cost), 0) from scoped_orders)
  ),
  'totalPurchaseValue', (select coalesce(sum(purchase_price), 0) from scoped_assets)
);
$$;

revoke all on function public.dashboard_summary(uuid) from public;
grant execute on function public.dashboard_summary(uuid) to authenticated;

-- 3. Site-scoped analytics_summary(p_site_id default null) with sorted departments & chronological age buckets
drop function if exists public.analytics_summary();
create or replace function public.analytics_summary(p_site_id uuid default null)
returns jsonb
language sql
stable
set search_path = ''
as $$
with scoped_assets as (
  select *
  from public.assets
  where p_site_id is null or site_id = p_site_id
),
scoped_depts as (
  select id
  from public.departments
  where p_site_id is not null and site_id = p_site_id
),
scoped_requests as (
  select r.*
  from public.maintenance_requests r
  where p_site_id is null
     or exists (select 1 from scoped_assets a where a.id = r.asset_id)
     or exists (select 1 from scoped_depts d where d.id = r.department_id)
),
scoped_orders as (
  select w.*
  from public.work_orders w
  where p_site_id is null
     or exists (select 1 from scoped_assets a where a.id = w.asset_id)
),
scoped_pm_sched as (
  select s.*
  from public.pm_schedule s
  join public.pm_plans p on p.id = s.plan_id
  where p_site_id is null
     or exists (select 1 from scoped_assets a where a.id = p.asset_id)
)
select jsonb_build_object(
  'departments', coalesce((
    select jsonb_agg(jsonb_build_object('name', t.name, 'value', t.value) order by t.value desc, t.name asc)
    from (
      select coalesce(d.name, 'Unassigned') as name, count(*) as value
      from scoped_assets a
      left join public.departments d on d.id = a.department_id
      group by d.name
    ) t
  ), '[]'::jsonb),
  'requests', coalesce((
    select jsonb_agg(t order by t.name)
    from (
      select to_char(created_at, 'YYYY-MM') as name, count(*) as value
      from scoped_requests
      where created_at >= current_date - interval '12 months'
      group by 1
    ) t
  ), '[]'::jsonb),
  'costs', coalesce((
    select jsonb_agg(t order by t.name)
    from (
      select to_char(created_at, 'YYYY-MM') as name, sum(total_cost) as value
      from scoped_orders
      where created_at >= current_date - interval '12 months'
      group by 1
    ) t
  ), '[]'::jsonb),
  'workStatus', coalesce((
    select jsonb_agg(t order by t.value desc)
    from (select status as name, count(*) as value from scoped_orders group by status) t
  ), '[]'::jsonb),
  'age', coalesce((
    select jsonb_agg(jsonb_build_object('name', t.name, 'value', t.value) order by t.ord)
    from (
      select
        case
          when purchase_date > current_date - interval '1 year' then '< 1 year'
          when purchase_date > current_date - interval '3 years' then '1–3 years'
          when purchase_date > current_date - interval '5 years' then '3–5 years'
          else '5+ years'
        end as name,
        case
          when purchase_date > current_date - interval '1 year' then 1
          when purchase_date > current_date - interval '3 years' then 2
          when purchase_date > current_date - interval '5 years' then 3
          else 4
        end as ord,
        count(*) as value
      from scoped_assets
      where purchase_date is not null
      group by 1, 2
    ) t
  ), '[]'::jsonb),
  'assetCosts', coalesce((
    select jsonb_agg(t)
    from (
      select a.code || ' · ' || a.name as name, sum(w.total_cost) as value
      from scoped_orders w
      join scoped_assets a on a.id = w.asset_id
      group by a.code, a.name
      having sum(w.total_cost) > 0
      order by sum(w.total_cost) desc
      limit 10
    ) t
  ), '[]'::jsonb),
  'mttr', (
    select avg(extract(epoch from finished_at - started_at) / 3600)
    from scoped_orders
    where status in ('Completed', 'Verified', 'Closed')
      and started_at is not null and finished_at is not null
  ),
  'mtbf', (
    select avg(hours)
    from (
      select extract(epoch from started_at - lag(started_at) over(partition by asset_id order by started_at)) / 3600 as hours
      from scoped_orders
      where started_at is not null and pm_schedule_id is null
    ) t
    where hours > 0
  ),
  'pmCompliance', (
    select round(100.0 * count(*) filter (where w.finished_at::date <= s.due_date) / nullif(count(*), 0), 1)
    from scoped_pm_sched s
    left join public.work_orders w on w.id = s.work_order_id
    where s.due_date <= current_date
  ),
  'downtime', (select coalesce(sum(downtime_hours), 0) from scoped_orders)
);
$$;

revoke all on function public.analytics_summary(uuid) from public;
grant execute on function public.analytics_summary(uuid) to authenticated;

-- 4. Allow safe deletion of master catalog items (categories, subcategories, brands, models, manufacturers)
-- Ensure protect_asset_history gracefully clears orphaned child links when a parent is deleted via ON DELETE SET NULL
create or replace function private.protect_asset_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 and tg_op = 'UPDATE' then
    if new.category_id is null and new.subcategory_id is not null then
      new.subcategory_id := null;
    end if;
    if new.brand_id is null and new.model_id is not null then
      new.model_id := null;
    end if;
  end if;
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

alter table public.assets
  drop constraint if exists assets_category_id_fkey,
  add constraint assets_category_id_fkey
    foreign key (category_id) references public.asset_categories(id) on delete set null;

alter table public.spare_parts
  drop constraint if exists spare_parts_category_id_fkey,
  add constraint spare_parts_category_id_fkey
    foreign key (category_id) references public.asset_categories(id) on delete set null;

alter table public.asset_subcategories
  drop constraint if exists asset_subcategories_category_id_fkey,
  add constraint asset_subcategories_category_id_fkey
    foreign key (category_id) references public.asset_categories(id) on delete cascade;

alter table public.assets
  drop constraint if exists assets_subcategory_id_fkey,
  add constraint assets_subcategory_id_fkey
    foreign key (subcategory_id) references public.asset_subcategories(id) on delete set null;

alter table public.assets
  drop constraint if exists assets_brand_id_fkey,
  add constraint assets_brand_id_fkey
    foreign key (brand_id) references public.brands(id) on delete set null;

alter table public.spare_parts
  drop constraint if exists spare_parts_brand_id_fkey,
  add constraint spare_parts_brand_id_fkey
    foreign key (brand_id) references public.brands(id) on delete set null;

alter table public.asset_models
  drop constraint if exists asset_models_brand_id_fkey,
  add constraint asset_models_brand_id_fkey
    foreign key (brand_id) references public.brands(id) on delete set null;

alter table public.assets
  drop constraint if exists assets_model_id_fkey,
  add constraint assets_model_id_fkey
    foreign key (model_id) references public.asset_models(id) on delete set null;

alter table public.assets
  drop constraint if exists assets_manufacturer_id_fkey,
  add constraint assets_manufacturer_id_fkey
    foreign key (manufacturer_id) references public.manufacturers(id) on delete set null;
