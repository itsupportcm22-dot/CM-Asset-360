begin;

-- 1. Refresh it_asset_register view so newly added assets.last_seen_at is exposed in Supabase mode.
create or replace view public.it_asset_register with (security_invoker = true) as
select * from public.assets where it_type is not null;

grant select on public.it_asset_register to authenticated;

-- 2. Partial index for fast per-subnet Computer Online Monitor queries at enterprise scale.
create index if not exists assets_active_it_ip_idx
  on public.assets (it_type, ip_address)
  where it_type is not null and ip_address is not null and status not in ('disposed', 'retired');

-- 3. Prevent agent heartbeat updates (changing only last_seen_at/updated_at/updated_by)
--    from flooding audit_logs with thousands of noisy rows per day.
create or replace function private.audit_change() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op = 'UPDATE' and tg_table_name in ('assets', 'discovered_devices') then
    if (to_jsonb(old) - array['last_seen_at', 'updated_at', 'updated_by'])
       = (to_jsonb(new) - array['last_seen_at', 'updated_at', 'updated_by'])
    then
      return null;
    end if;
  end if;
  insert into public.audit_logs(module, entity_id, action, actor_id, old_value, new_value)
  values (
    tg_table_name,
    case when tg_op = 'DELETE' then old.id else new.id end,
    tg_op,
    auth.uid(),
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end
  );
  return null;
end;
$$;

commit;
