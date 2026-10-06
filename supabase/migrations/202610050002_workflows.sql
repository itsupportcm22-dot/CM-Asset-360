begin;
-- Authoritative transactional workflows. Row locks serialize stock and allocation changes.
create function private.inventory_post() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.spare_parts; delta numeric; w public.work_orders; remaining numeric; remaining_cost numeric;
begin
 select * into p from public.spare_parts where id=new.part_id for update;
 if not found then raise foreign_key_violation;end if;
 if new.work_order_id is not null then
 select * into w from public.work_orders where id=new.work_order_id for update;
 if w.status in ('Completed','Verified','Closed','Cancelled') then raise check_violation;end if;
 if private.allowed('technician_scope','view') and not private.allowed('work_orders','manage') and w.technician_id is distinct from auth.uid() then raise insufficient_privilege;end if;
 if new.kind='Return' then
 select coalesce(sum(case when kind='Issue' then quantity when kind='Return' then -quantity else 0 end),0),coalesce(sum(case when kind='Issue' then quantity*unit_cost when kind='Return' then -quantity*unit_cost else 0 end),0) into remaining,remaining_cost from public.inventory_transactions where part_id=new.part_id and work_order_id=new.work_order_id;
 if new.quantity>remaining then raise check_violation;end if;
 new.unit_cost=remaining_cost/nullif(remaining,0);
 end if;
 elsif private.allowed('technician_scope','view') and not private.allowed('inventory_transactions','manage') then raise insufficient_privilege;
 end if;
 if new.kind='Adjust' and not private.allowed('inventory_transactions','approve') then raise insufficient_privilege;end if;
 if private.allowed('technician_scope','view') and not private.allowed('inventory_transactions','manage') and new.kind not in ('Issue','Return') then raise insufficient_privilege;end if;
 delta=case when new.kind='Issue' then -new.quantity else new.quantity end;
 if coalesce(p.quantity,0)+delta<0 then raise check_violation;end if;
 if new.kind='Receive' and new.unit_cost is not null then update public.spare_parts set average_cost=(coalesce(quantity,0)*coalesce(average_cost,0)+delta*new.unit_cost)/(coalesce(quantity,0)+delta) where id=p.id;end if;
 new.unit_cost=case when new.kind='Issue' then coalesce(p.average_cost,0) else coalesce(new.unit_cost,p.average_cost,0) end;
 update public.spare_parts set quantity=coalesce(quantity,0)+delta where id=p.id;
 if new.work_order_id is not null then update public.work_orders set parts_cost=parts_cost+case when new.kind='Issue' then new.quantity*new.unit_cost when new.kind='Return' then -new.quantity*new.unit_cost else 0 end where id=new.work_order_id;end if;
 return new;end;$$;
create trigger post_inventory before insert on public.inventory_transactions for each row execute function private.inventory_post();
create function private.protect_stock() returns trigger language plpgsql set search_path='' as $$ begin
 if pg_trigger_depth()=1 and ((tg_op='INSERT' and coalesce(new.quantity,0)<>0) or (tg_op='UPDATE' and new.quantity is distinct from old.quantity)) then raise insufficient_privilege;end if;return new;end;$$;
create trigger protect_stock before insert or update on public.spare_parts for each row execute function private.protect_stock();
create function private.asset_workflow() returns trigger language plpgsql security definer set search_path='' as $$
declare a public.assets;
begin
 select * into a from public.assets where id=new.asset_id for update;
 if a.status='disposed' then raise check_violation;end if;
 if tg_table_name='asset_assignments' then
 if new.kind='loan' and new.expected_return is null then raise check_violation;end if;
 update public.assets set employee_id=case when new.kind='return' then null else new.employee_id end,custodian_id=coalesce(new.custodian_id,custodian_id),department_id=coalesce(new.department_id,department_id),status=case when new.kind='return' then 'in stock' when new.kind='loan' then 'loaned' else 'assigned' end where id=a.id;
 elsif tg_table_name='asset_movements' then
 new.from_location_id=a.location_id;new.from_employee_id=a.employee_id;
 if new.to_location_id is null and new.to_employee_id is null and new.to_department_id is null and new.to_site_id is null and new.to_building_id is null then raise check_violation;end if;
 update public.assets set location_id=coalesce(new.to_location_id,location_id),employee_id=coalesce(new.to_employee_id,employee_id),department_id=coalesce(new.to_department_id,department_id),site_id=coalesce(new.to_site_id,site_id),building_id=coalesce(new.to_building_id,building_id) where id=a.id;
 else
 if not private.allowed('asset_disposals','approve') then raise insufficient_privilege;end if;
 new.approved_by=auth.uid();update public.assets set status=case when new.method='retire' then 'retired' else 'disposed' end,employee_id=null where id=a.id;
 end if;return new;end;$$;
create trigger assign_asset before insert on public.asset_assignments for each row execute function private.asset_workflow();
create trigger move_asset before insert on public.asset_movements for each row execute function private.asset_workflow();
create trigger dispose_asset before insert on public.asset_disposals for each row execute function private.asset_workflow();
create function private.protect_asset_history() returns trigger language plpgsql set search_path='' as $$ begin
 if pg_trigger_depth()=1 and tg_op='UPDATE' then
 if old.status='disposed' or new.employee_id is distinct from old.employee_id or new.custodian_id is distinct from old.custodian_id or new.location_id is distinct from old.location_id or new.site_id is distinct from old.site_id or new.building_id is distinct from old.building_id or new.department_id is distinct from old.department_id or new.status in ('disposed','retired','assigned','loaned') and new.status is distinct from old.status then raise check_violation;end if;
 end if;
 if new.subcategory_id is not null and not exists(select 1 from public.asset_subcategories where id=new.subcategory_id and category_id=new.category_id) then raise check_violation;end if;
 if new.model_id is not null and not exists(select 1 from public.asset_models where id=new.model_id and brand_id=new.brand_id) then raise check_violation;end if;
 return new;end;$$;
create trigger protect_history before insert or update on public.assets for each row execute function private.protect_asset_history();
create function private.allocate_license() returns trigger language plpgsql security definer set search_path='' as $$ declare capacity numeric;used bigint;begin
 select purchased_quantity into capacity from public.software_licenses where id=new.license_id for update;
 select count(*) into used from public.license_allocations where license_id=new.license_id and id<>new.id;
 if used>=capacity then raise check_violation;end if;return new;end;$$;
create trigger allocate before insert or update on public.license_allocations for each row execute function private.allocate_license();
create function private.license_capacity() returns trigger language plpgsql security definer set search_path='' as $$ begin
 if new.purchased_quantity<(select count(*) from public.license_allocations where license_id=new.id) then raise check_violation;end if;return new;end;$$;
create trigger capacity before update on public.software_licenses for each row execute function private.license_capacity();
create function private.work_order_guard() returns trigger language plpgsql security definer set search_path='' as $$ begin
 if tg_op='INSERT' then
 if new.status not in ('Open','Assigned') then raise check_violation;end if;
 if new.request_id is not null and not exists(select 1 from public.maintenance_requests where id=new.request_id and asset_id=new.asset_id) then raise check_violation;end if;
 new.parts_cost=0;
 else
 if pg_trigger_depth()=1 and new.parts_cost is distinct from old.parts_cost then raise insufficient_privilege;end if;
 if new.status is distinct from old.status then
 if old.status in ('Closed','Cancelled') then raise check_violation;end if;
 if new.status in ('Verified','Closed') and not private.allowed('work_orders','approve') then raise insufficient_privilege;end if;
 if new.status='Verified' and old.status<>'Completed' or new.status='Closed' and old.status<>'Verified' then raise check_violation;end if;
 if new.status='Completed' and (new.repair_details is null or new.started_at is null) then raise check_violation;end if;
 if new.status='In Progress' then new.started_at=coalesce(new.started_at,now());end if;
 if new.status='Completed' then new.finished_at=coalesce(new.finished_at,now());end if;
 end if;
 if pg_trigger_depth()=1 and private.allowed('technician_scope','view') and not private.allowed('work_orders','manage') then
 if new.technician_id is distinct from old.technician_id or new.asset_id is distinct from old.asset_id or new.request_id is distinct from old.request_id or new.supervisor_notes is distinct from old.supervisor_notes then raise insufficient_privilege;end if;
 end if;
 end if;return new;end;$$;
create trigger work_guard before insert or update on public.work_orders for each row execute function private.work_order_guard();
create function private.work_order_effects() returns trigger language plpgsql security definer set search_path='' as $$ begin
 if new.request_id is not null then update public.maintenance_requests set status=case when new.status='Closed' then 'Closed' when new.status='Completed' then 'Resolved' when new.status in ('In Progress','Waiting Parts','Waiting Vendor') then new.status else 'Assigned' end,responded_at=coalesce(responded_at,now()),resolved_at=case when new.status in ('Completed','Closed') then coalesce(resolved_at,now()) else resolved_at end where id=new.request_id;end if;
 if new.status='Completed' and new.pm_schedule_id is not null then update public.pm_plans set last_maintenance=new.finished_at::date where id=(select plan_id from public.pm_schedule where id=new.pm_schedule_id);end if;
 if new.technician_id is not null then insert into public.notifications(user_id,name,kind,link,dedupe_key) values(new.technician_id,'Work order assigned: '||new.code,'Work Order assigned','/maintenance/work-orders/'||new.id,'wo:'||new.id||':'||new.technician_id) on conflict do nothing;end if;
 return null;end;$$;
create trigger work_effects after insert or update of status,technician_id on public.work_orders for each row execute function private.work_order_effects();
create function public.generate_pm_orders() returns integer language plpgsql security definer set search_path='' as $$
declare p public.pm_plans;s uuid;w uuid;count_generated integer=0;step interval;
begin
 if auth.uid() is not null and not private.allowed('pm_plans','create') then raise insufficient_privilege;end if;
 if auth.uid() is null and session_user<>'postgres' then raise insufficient_privilege;end if;
 for p in select * from public.pm_plans where active and next_maintenance<=current_date order by next_maintenance for update skip locked loop
 insert into public.pm_schedule(plan_id,due_date) values(p.id,p.next_maintenance) on conflict do nothing returning id into s;
 if s is not null then
 insert into public.work_orders(asset_id,technician_id,priority,status,scheduled_date,repair_details,pm_schedule_id) values(p.asset_id,p.technician_id,'Medium','Open',p.next_maintenance,p.checklist,s) returning id into w;
 update public.pm_schedule set work_order_id=w where id=s;count_generated=count_generated+1;
 end if;
 step=case p.recurrence when 'daily' then interval '1 day' when 'weekly' then interval '7 days' when 'monthly' then interval '1 month' when 'quarterly' then interval '3 months' when 'six-monthly' then interval '6 months' when 'yearly' then interval '1 year' else make_interval(days=>p.interval_days::integer) end;
 update public.pm_plans set next_maintenance=(p.next_maintenance+step)::date where id=p.id;
 end loop;return count_generated;end;$$;
revoke all on function public.generate_pm_orders() from public,anon;
grant execute on function public.generate_pm_orders() to authenticated;
-- Entity-aware checks prevent guessing paths to another user's maintenance files.
create function private.entity_access(p_module text,p_entity uuid,p_action text) returns boolean language plpgsql stable security definer set search_path='' as $$ declare ok boolean;begin
 if not private.allowed(p_module,p_action) then return false;end if;
 if p_module='maintenance_requests' and private.allowed('requester_scope','view') and not private.allowed(p_module,'manage') then return exists(select 1 from public.maintenance_requests where id=p_entity and created_by=auth.uid());end if;
 if p_module='work_orders' and private.allowed('technician_scope','view') and not private.allowed(p_module,'manage') then return exists(select 1 from public.work_orders where id=p_entity and technician_id=auth.uid());end if;
 if not exists(select 1 from public.permissions where module=p_module) or p_module in ('roles','profiles','audit_logs','system_settings') then return false;end if;
 execute format('select exists(select 1 from public.%I where id=$1)',p_module) into ok using p_entity;return ok;
 end;$$;
create policy read on public.attachments for select to authenticated using(private.entity_access(module,entity_id,'view'));
create policy add on public.attachments for insert to authenticated with check(uploaded_by=auth.uid() and private.entity_access(module,entity_id,'update') and split_part(path,'/',1)=module and split_part(path,'/',2)=entity_id::text);
create policy remove on public.attachments for delete to authenticated using(private.entity_access(module,entity_id,'delete'));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('documents','documents',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf','text/plain']) on conflict(id) do nothing;
create policy document_read on storage.objects for select to authenticated using(bucket_id='documents' and private.entity_access(split_part(name,'/',1),split_part(name,'/',2)::uuid,'view'));
create policy document_add on storage.objects for insert to authenticated with check(bucket_id='documents' and private.entity_access(split_part(name,'/',1),split_part(name,'/',2)::uuid,'update'));
create policy document_remove on storage.objects for delete to authenticated using(bucket_id='documents' and private.entity_access(split_part(name,'/',1),split_part(name,'/',2)::uuid,'delete'));
-- Views preserve RLS of the underlying operational records.
create view public.maintenance_history with(security_invoker=true) as select id,asset_id,code,status,created_at,finished_at,total_cost,downtime_hours from public.work_orders;
create view public.work_order_parts with(security_invoker=true) as select id,work_order_id,part_id,quantity,unit_cost,created_at from public.inventory_transactions where kind='Issue';
grant select on public.maintenance_history,public.work_order_parts to authenticated;
commit;
