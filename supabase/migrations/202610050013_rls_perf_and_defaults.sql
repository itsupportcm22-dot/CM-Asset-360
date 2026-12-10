-- Resolve Supabase RLS Performance Advisor warnings (auth_rls_initplan & multiple_permissive_policies)
-- and seed baseline system_settings defaults (non-fictional alert thresholds).

-- 1. profiles: wrap auth.uid() in scalar subquery
drop policy if exists read on public.profiles;
create policy read on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or private.allowed('profiles', 'view'));

-- 2. notifications: wrap auth.uid() in scalar subquery
drop policy if exists read on public.notifications;
create policy read on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 3. attachments: wrap auth.uid() in scalar subquery
drop policy if exists add on public.attachments;
create policy add on public.attachments
  for insert to authenticated
  with check (
    uploaded_by = (select auth.uid())
    and private.entity_access(module, entity_id, 'update')
    and split_part(path, '/', 1) = module
    and split_part(path, '/', 2) = entity_id::text
  );

drop policy if exists remove on public.attachments;
create policy remove on public.attachments
  for delete to authenticated
  using (
    (uploaded_by = (select auth.uid()) and private.entity_access(module, entity_id, 'update'))
    or private.entity_access(module, entity_id, 'delete')
  );

-- 4. maintenance_requests: wrap auth.uid() in scalar subquery
drop policy if exists read on public.maintenance_requests;
create policy read on public.maintenance_requests
  for select to authenticated
  using (
    private.allowed('maintenance_requests', 'view')
    and (
      private.allowed('maintenance_requests', 'manage')
      or private.allowed('maintenance_requests_all', 'view')
      or created_by = (select auth.uid())
      or not private.allowed('requester_scope', 'view')
    )
  );

drop policy if exists edit on public.maintenance_requests;
create policy edit on public.maintenance_requests
  for update to authenticated
  using (
    private.allowed('maintenance_requests', 'update')
    and (
      private.allowed('maintenance_requests', 'manage')
      or private.allowed('maintenance_requests_all', 'view')
      or created_by = (select auth.uid())
      or not private.allowed('requester_scope', 'view')
    )
  )
  with check (
    private.allowed('maintenance_requests', 'update')
    and (
      private.allowed('maintenance_requests', 'manage')
      or private.allowed('maintenance_requests_all', 'view')
      or created_by = (select auth.uid())
      or not private.allowed('requester_scope', 'view')
    )
  );

-- 5. work_orders: wrap auth.uid() in scalar subquery
drop policy if exists read on public.work_orders;
create policy read on public.work_orders
  for select to authenticated
  using (
    private.allowed('work_orders', 'view')
    and (
      private.allowed('work_orders', 'manage')
      or private.allowed('work_orders_all', 'view')
      or technician_id = (select auth.uid())
      or not private.allowed('technician_scope', 'view')
    )
  );

drop policy if exists edit on public.work_orders;
create policy edit on public.work_orders
  for update to authenticated
  using (
    private.allowed('work_orders', 'update')
    and (
      private.allowed('work_orders', 'manage')
      or private.allowed('work_orders_all', 'view')
      or technician_id = (select auth.uid())
      or not private.allowed('technician_scope', 'view')
    )
  )
  with check (
    private.allowed('work_orders', 'update')
    and (
      private.allowed('work_orders', 'manage')
      or private.allowed('work_orders_all', 'view')
      or technician_id = (select auth.uid())
      or not private.allowed('technician_scope', 'view')
    )
  );

-- 6. roles & system_settings: split FOR ALL write policy into INSERT/UPDATE/DELETE
-- (private.allowed(..., 'view') already honors 'manage', avoiding duplicate SELECT policies)
drop policy if exists write on public.roles;
drop policy if exists add on public.roles;
drop policy if exists edit on public.roles;
drop policy if exists remove on public.roles;
create policy add on public.roles
  for insert to authenticated
  with check (private.allowed('roles', 'manage'));
create policy edit on public.roles
  for update to authenticated
  using (private.allowed('roles', 'manage'))
  with check (private.allowed('roles', 'manage'));
create policy remove on public.roles
  for delete to authenticated
  using (private.allowed('roles', 'manage'));

drop policy if exists write on public.system_settings;
drop policy if exists add on public.system_settings;
drop policy if exists edit on public.system_settings;
drop policy if exists remove on public.system_settings;
create policy add on public.system_settings
  for insert to authenticated
  with check (private.allowed('system_settings', 'manage'));
create policy edit on public.system_settings
  for update to authenticated
  using (private.allowed('system_settings', 'manage'))
  with check (private.allowed('system_settings', 'manage'));
create policy remove on public.system_settings
  for delete to authenticated
  using (private.allowed('system_settings', 'manage'));

-- 7. Seed default alert warning thresholds if not yet set
insert into public.system_settings (name, value)
values
  ('warranty_warning_days', '30'),
  ('license_warning_days', '30')
on conflict (name) do nothing;
