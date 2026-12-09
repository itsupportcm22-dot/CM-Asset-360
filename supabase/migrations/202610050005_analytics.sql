begin;
create function public.analytics_summary() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object(
'departments',coalesce((select jsonb_agg(t) from(select coalesce(d.name,'Unassigned') as name,count(*) as value from public.assets a left join public.departments d on d.id=a.department_id group by d.name)t),'[]'),
'requests',coalesce((select jsonb_agg(t order by t.name) from(select to_char(created_at,'YYYY-MM') as name,count(*) as value from public.maintenance_requests where created_at>=current_date-interval '12 months' group by 1)t),'[]'),
'costs',coalesce((select jsonb_agg(t order by t.name) from(select to_char(created_at,'YYYY-MM') as name,sum(total_cost) as value from public.work_orders where created_at>=current_date-interval '12 months' group by 1)t),'[]'),
'workStatus',coalesce((select jsonb_agg(t) from(select status as name,count(*) as value from public.work_orders group by status)t),'[]'),
'age',coalesce((select jsonb_agg(t) from(select case when purchase_date>current_date-interval '1 year' then '< 1 year' when purchase_date>current_date-interval '3 years' then '1–3 years' when purchase_date>current_date-interval '5 years' then '3–5 years' else '5+ years' end as name,count(*) as value from public.assets where purchase_date is not null group by 1)t),'[]'),
'assetCosts',coalesce((select jsonb_agg(t) from(select a.code||' · '||a.name as name,sum(w.total_cost) as value from public.work_orders w join public.assets a on a.id=w.asset_id group by a.code,a.name order by sum(w.total_cost) desc limit 10)t),'[]'),
'mttr',(select avg(extract(epoch from finished_at-started_at)/3600) from public.work_orders where status in ('Completed','Verified','Closed') and started_at is not null and finished_at is not null),
'mtbf',(select avg(hours) from(select extract(epoch from started_at-lag(started_at) over(partition by asset_id order by started_at))/3600 as hours from public.work_orders where started_at is not null and pm_schedule_id is null)t where hours>0),
'pmCompliance',(select round(100.0*count(*) filter(where w.finished_at::date<=s.due_date)/nullif(count(*),0),1) from public.pm_schedule s left join public.work_orders w on w.id=s.work_order_id where s.due_date<=current_date),
'downtime',(select coalesce(sum(downtime_hours),0) from public.work_orders));
$$;
revoke all on function public.analytics_summary() from public,anon;
grant execute on function public.analytics_summary() to authenticated;
create view public.license_balances with(security_invoker=true) as select l.*, (select count(*) from public.license_allocations a where a.license_id=l.id) as allocated_quantity,l.purchased_quantity-(select count(*) from public.license_allocations a where a.license_id=l.id) as available_quantity from public.software_licenses l;
grant select on public.license_balances to authenticated;
commit;
