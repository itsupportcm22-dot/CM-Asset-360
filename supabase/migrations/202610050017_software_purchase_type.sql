-- Step 17: Add purchase_type ("ประเภทการเช่าซื้อ") to software & software_licenses
-- Allowed values: 'One-time' (ซื้อขาด), 'Annual' (ปีต่อปี), 'Other' (อื่น ๆ)

alter table public.software
  add column if not exists purchase_type text;

alter table public.software_licenses
  add column if not exists purchase_type text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'software_purchase_type_check'
      and conrelid = 'public.software'::regclass
  ) then
    alter table public.software
      add constraint software_purchase_type_check
      check (purchase_type in ('One-time', 'Annual', 'Other'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'software_licenses_purchase_type_check'
      and conrelid = 'public.software_licenses'::regclass
  ) then
    alter table public.software_licenses
      add constraint software_licenses_purchase_type_check
      check (purchase_type in ('One-time', 'Annual', 'Other'));
  end if;
end $$;

-- Append purchase_type to license_balances view cleanly without DROP VIEW
create or replace view public.license_balances with (security_invoker = true) as
select
  l.id,
  l.name,
  l.software_id,
  l.license_reference,
  l.license_type,
  l.purchased_quantity,
  l.purchase_date,
  l.expiration_date,
  l.vendor_id,
  l.cost,
  l.notes,
  l.created_at,
  l.updated_at,
  l.created_by,
  l.updated_by,
  (select count(*) from public.license_allocations a where a.license_id = l.id) as allocated_quantity,
  l.purchased_quantity - (select count(*) from public.license_allocations a where a.license_id = l.id) as available_quantity,
  l.purchase_type
from public.software_licenses l;

grant select on public.license_balances to authenticated;
