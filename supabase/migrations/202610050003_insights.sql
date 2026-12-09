begin;
-- Aggregates execute with the caller's RLS permissions, without downloading full tables.
create function public.dashboard_summary() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object(
'metrics',jsonb_build_object('Total Assets',(select count(*) from public.assets),'Active Assets',(select count(*) from public.assets where status='active'),'Assigned Assets',(select count(*) from public.assets where status='assigned'),'Under Maintenance',(select count(*) from public.assets where status='under maintenance'),'Open Requests',(select count(*) from public.maintenance_requests where status not in ('Resolved','Closed','Cancelled')),'Open Work Orders',(select count(*) from public.work_orders where status not in ('Completed','Verified','Closed','Cancelled')),'Overdue PM',(select count(*) from public.pm_plans where active and next_maintenance<current_date),'Low Stock',(select count(*) from public.spare_parts where quantity<=minimum_quantity),'Warranty Expiring',(select count(*) from public.assets where warranty_end between current_date and current_date+30),'License Expiring',(select count(*) from public.software_licenses where expiration_date between current_date and current_date+30)),
'status',coalesce((select jsonb_agg(t) from(select status as name,count(*) as value from public.assets group by status)t),'[]'),
'category',coalesce((select jsonb_agg(t) from(select coalesce(c.name,'Uncategorized') as name,count(*) as value from public.assets a left join public.asset_categories c on c.id=a.category_id group by c.name)t),'[]'),
'requests',coalesce((select jsonb_agg(t) from(select * from public.maintenance_requests order by created_at desc limit 5)t),'[]'),
'upcoming',coalesce((select jsonb_agg(t) from(select * from public.pm_plans where active order by next_maintenance limit 5)t),'[]'),
'kpi',jsonb_build_object('mttr',(select avg(extract(epoch from finished_at-started_at)/3600) from public.work_orders where status in ('Completed','Verified','Closed') and started_at is not null and finished_at is not null),'downtime',(select coalesce(sum(downtime_hours),0) from public.work_orders),'cost',(select coalesce(sum(total_cost),0) from public.work_orders)));
$$;
-- Read-time alerts are generated from source records; persisted read receipts use a controlled RPC.
create function public.alerts() returns table(id text,name text,kind text,link text,is_read boolean) language sql stable security invoker set search_path='' as $$
with source as (
 select 'pm:'||id::text as id,name,case when next_maintenance<current_date then 'PM overdue' else 'PM due' end as kind,'/maintenance/preventive/'||id::text as link from public.pm_plans where active and next_maintenance<=current_date+7
 union all select 'stock:'||id::text,name,'Low stock','/inventory/'||id::text from public.spare_parts where quantity<=minimum_quantity
 union all select 'warranty:'||id::text,name,'Warranty expiring','/assets/'||id::text from public.assets where warranty_end between current_date and current_date+30
 union all select 'license:'||id::text,name,'License expiring','/licenses/'||id::text from public.software_licenses where expiration_date between current_date and current_date+30
 union all select 'contract:'||id::text,name,'Contract expiring','/contracts/'||id::text from public.contracts where end_date between current_date and current_date+coalesce(warning_days,30)::integer
 union all select 'sla:'||id::text,code,case when now()>created_at+coalesce(resolution_hours,48)*interval '1 hour' then 'SLA breached' else 'SLA near breach' end,'/maintenance/work-orders/'||id::text from public.work_orders where status not in ('Completed','Verified','Closed','Cancelled') and now()>created_at+coalesce(resolution_hours,48)*interval '0.8 hours'
 union all select 'assigned:'||id::text,code,'Work Order assigned','/maintenance/work-orders/'||id::text from public.work_orders where technician_id=auth.uid() and status not in ('Closed','Cancelled'))
select s.id,s.name,s.kind,s.link,exists(select 1 from public.notifications n where n.user_id=auth.uid() and n.dedupe_key=s.id and n.is_read) from source s limit 500;
$$;
create function public.read_alert(p_key text) returns void language plpgsql security definer set search_path='' as $$ begin
 if auth.uid() is null then raise insufficient_privilege;end if;
 insert into public.notifications(user_id,name,kind,dedupe_key,is_read) values(auth.uid(),'Read receipt','receipt',p_key,true) on conflict(user_id,dedupe_key) do update set is_read=true;end;$$;
revoke all on function public.dashboard_summary(),public.alerts(),public.read_alert(text) from public,anon;
grant execute on function public.dashboard_summary(),public.alerts(),public.read_alert(text) to authenticated;
commit;
