begin;

-- 1. Track last online timestamp on assets (updated by LAN discovery / inventory agents).
alter table public.assets
  add column if not exists last_seen_at timestamptz;

create index if not exists assets_mac_idx on public.assets(lower(mac_address)) where mac_address is not null;
create index if not exists assets_serial_idx on public.assets(lower(serial_number)) where serial_number is not null;

-- 2. Staging / review queue for LAN Discovery & Windows Inventory Agent reports.
create table if not exists public.discovered_devices (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'lan_scan' check (source in ('lan_scan', 'windows_agent', 'json_upload')),
  fingerprint text not null unique,
  hostname text,
  ip_address text,
  mac_address text,
  serial_number text,
  manufacturer text,
  model text,
  it_type text check (it_type is null or it_type in (
    'Desktop','Laptop','Server','Printer','Monitor','Network Device',
    'Access Point','Switch','Router','UPS','Mobile Device','Tablet','Other'
  )),
  operating_system text,
  os_version text,
  cpu text,
  ram text,
  storage text,
  gpu text,
  domain text,
  antivirus text,
  logged_in_user text,
  open_ports text,
  installed_software jsonb,
  status text not null default 'Pending' check (status in ('Pending', 'Imported', 'Updated', 'Ignored')),
  matched_asset_id uuid references public.assets(id) on delete set null,
  last_seen_at timestamptz not null default now(),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) default auth.uid(),
  updated_by uuid references auth.users(id) default auth.uid()
);

create index if not exists discovered_devices_status_idx on public.discovered_devices(status, last_seen_at desc);

drop trigger if exists stamp on public.discovered_devices;
create trigger stamp before insert or update on public.discovered_devices
  for each row execute function private.stamp();
drop trigger if exists audit on public.discovered_devices;
create trigger audit after insert or update or delete on public.discovered_devices
  for each row execute function private.audit_change();

-- Permissions & RLS (IT Support / Asset Manager / Admin / Super Admin manage; Supervisor & Viewer read-only)
insert into public.permissions(module, action)
select 'discovered_devices', a.action
from (values ('view'), ('create'), ('update'), ('delete'), ('approve'), ('export'), ('manage')) as a(action)
on conflict (module, action) do nothing;

insert into public.role_permissions(role_id, module, action)
select r.id, 'discovered_devices', a.action
from public.roles r
cross join (values ('view'), ('create'), ('update'), ('delete'), ('export')) as a(action)
where r.name in ('Admin', 'IT Support', 'Asset Manager')
on conflict do nothing;

insert into public.role_permissions(role_id, module, action)
select r.id, 'discovered_devices', 'view'
from public.roles r
where r.name in ('Supervisor', 'Viewer')
on conflict do nothing;

alter table public.discovered_devices enable row level security;
grant select, insert, update, delete on public.discovered_devices to authenticated;

create policy read on public.discovered_devices for select to authenticated
  using (private.allowed('discovered_devices', 'view'));
create policy add on public.discovered_devices for insert to authenticated
  with check (private.allowed('discovered_devices', 'create'));
create policy edit on public.discovered_devices for update to authenticated
  using (private.allowed('discovered_devices', 'update'))
  with check (private.allowed('discovered_devices', 'update'));
create policy remove on public.discovered_devices for delete to authenticated
  using (private.allowed('discovered_devices', 'delete'));

commit;
