begin;
create view public.low_stock_parts with(security_invoker=true) as select * from public.spare_parts where quantity<=minimum_quantity;
create view public.it_asset_register with(security_invoker=true) as select * from public.assets where it_type is not null;
grant select on public.low_stock_parts,public.it_asset_register to authenticated;
-- Requesters can correct their own new requests, but cannot assign, resolve, or impersonate users.
insert into public.role_permissions(role_id,module,action) select id,'maintenance_requests','update' from public.roles where name='Requester' on conflict do nothing;
create function private.request_guard() returns trigger language plpgsql set search_path='' as $$ begin
 if pg_trigger_depth()=1 then
 if tg_op='INSERT' and new.status<>'New' then raise check_violation;end if;
 if tg_op='UPDATE' and private.allowed('requester_scope','view') and not private.allowed('maintenance_requests','manage') then
 if old.status<>'New' or new.status<>old.status or new.responded_at is distinct from old.responded_at or new.resolved_at is distinct from old.resolved_at then raise insufficient_privilege;end if;
 end if;
 end if;return new;end;$$;
create trigger request_guard before insert or update on public.maintenance_requests for each row execute function private.request_guard();
-- Relationships must remain consistent when full hierarchy values are provided.
create function private.validate_hierarchy() returns trigger language plpgsql security definer set search_path='' as $$ begin
 if new.site_id is not null and new.company_id is not null and not exists(select 1 from public.sites where id=new.site_id and company_id=new.company_id) then raise check_violation;end if;
 if new.building_id is not null and new.site_id is not null and not exists(select 1 from public.buildings where id=new.building_id and site_id=new.site_id) then raise check_violation;end if;
 if new.location_id is not null and new.building_id is not null and not exists(select 1 from public.locations where id=new.location_id and building_id=new.building_id) then raise check_violation;end if;
 return new;end;$$;
create trigger hierarchy before insert or update on public.assets for each row execute function private.validate_hierarchy();
commit;
