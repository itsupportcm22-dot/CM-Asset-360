-- Allow deleting departments even when referenced by assets, employees, or historical records.
-- Linked records are preserved intact with department_id / to_department_id safely set to NULL.

alter table public.assets
  drop constraint if exists assets_department_id_fkey,
  add constraint assets_department_id_fkey
    foreign key (department_id) references public.departments(id) on delete set null;

alter table public.employees
  drop constraint if exists employees_department_id_fkey,
  add constraint employees_department_id_fkey
    foreign key (department_id) references public.departments(id) on delete set null;

alter table public.asset_assignments
  drop constraint if exists asset_assignments_department_id_fkey,
  add constraint asset_assignments_department_id_fkey
    foreign key (department_id) references public.departments(id) on delete set null;

alter table public.asset_movements
  drop constraint if exists asset_movements_to_department_id_fkey,
  add constraint asset_movements_to_department_id_fkey
    foreign key (to_department_id) references public.departments(id) on delete set null;

alter table public.maintenance_requests
  drop constraint if exists maintenance_requests_department_id_fkey,
  add constraint maintenance_requests_department_id_fkey
    foreign key (department_id) references public.departments(id) on delete set null;

alter table public.stocktake_sessions
  drop constraint if exists stocktake_sessions_department_id_fkey,
  add constraint stocktake_sessions_department_id_fkey
    foreign key (department_id) references public.departments(id) on delete set null;
