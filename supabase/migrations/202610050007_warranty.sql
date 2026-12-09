begin;
create view public.warranty_overview with(security_invoker=true) as
select a.id,a.name,a.id as asset_id,a.code as asset_code,a.vendor_id,a.department_id,a.warranty_start as start_date,a.warranty_end as end_date,a.warranty_provider as provider,'assets'::text as source,a.created_at
from public.assets a where a.warranty_end is not null
union all
select w.id,a.name,w.asset_id,a.code as asset_code,w.vendor_id,a.department_id,w.start_date,w.end_date,w.provider,'warranties'::text as source,w.created_at
from public.warranties w join public.assets a on a.id=w.asset_id;
grant select on public.warranty_overview to authenticated;
commit;
