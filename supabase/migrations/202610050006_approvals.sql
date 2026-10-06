begin;
alter table public.asset_disposals add column approval_status text not null default 'Pending' check(approval_status in ('Pending','Approved'));
drop policy add on public.asset_disposals;
create policy add on public.asset_disposals for insert to authenticated with check(private.allowed('asset_disposals','create') and approval_status='Pending' and approved_by is null);
insert into public.role_permissions(role_id,module,action) select id,'asset_disposals',a from public.roles cross join unnest(array['view','create']) a where name='Asset Manager' on conflict do nothing;
-- Disposal requests are immutable; approval is the only controlled update.
create function private.disposal_workflow() returns trigger language plpgsql security definer set search_path='' as $$ declare a public.assets;begin
 select * into a from public.assets where id=new.asset_id for update;
 if a.status='disposed' then raise check_violation;end if;
 if tg_op='INSERT' then new.approved_by=null;new.approval_status='Pending';
 else
 if old.approval_status='Approved' or new.approval_status<>'Approved' or not private.allowed('asset_disposals','approve') then raise insufficient_privilege;end if;
 new.approved_by=auth.uid();
 update public.assets set status=case when new.method='retire' then 'retired' else 'disposed' end,employee_id=null where id=new.asset_id;
 insert into public.audit_logs(module,entity_id,action,actor_id,new_value) values('asset_disposals',new.id,'APPROVE',auth.uid(),to_jsonb(new));
 end if;return new;end;$$;
drop trigger dispose_asset on public.asset_disposals;
create trigger dispose_asset before insert or update on public.asset_disposals for each row execute function private.disposal_workflow();
create function public.approve_disposal(p_id uuid) returns void language plpgsql security definer set search_path='' as $$ begin
 if not private.allowed('asset_disposals','approve') then raise insufficient_privilege;end if;
 update public.asset_disposals set approval_status='Approved' where id=p_id and approval_status='Pending';if not found then raise check_violation;end if;end;$$;
revoke all on function public.approve_disposal(uuid) from public,anon;grant execute on function public.approve_disposal(uuid) to authenticated;
alter table public.spare_parts alter column quantity set not null;
alter table public.assets add check(ip_address is null or ip_address ~ '^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])$');
alter table public.assets add check(mac_address is null or mac_address ~* '^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$');
commit;
