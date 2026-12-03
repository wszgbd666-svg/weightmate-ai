-- ============================================================================
-- 0009 — cycle_records: remove the permissive policies that shadowed the opt-in
--
-- 0002 created generic `user_id = auth.uid()` policies for every record table,
-- including cycle_records, and then added stricter opt-in policies on top.
-- Postgres ORs multiple permissive policies, so the generic one won and the
-- `cycle_tracking_enabled` gate was never enforced (audit finding N16).
--
-- This migration drops the shadowing policies on databases where 0002 already
-- ran, and re-asserts the opt-in policies. 0002 was also corrected in place so a
-- fresh install never creates them.
-- ============================================================================

drop policy if exists "cycle_records_select_own" on public.cycle_records;
drop policy if exists "cycle_records_insert_own" on public.cycle_records;
drop policy if exists "cycle_records_update_own" on public.cycle_records;
drop policy if exists "cycle_records_delete_own" on public.cycle_records;

-- Update/delete were never covered by an opt-in policy: a user could edit or
-- remove rows even after switching tracking off. Gate them the same way.
drop policy if exists "cycle_update_optin" on public.cycle_records;
create policy "cycle_update_optin" on public.cycle_records
  for update using (
    user_id = auth.uid()
    and exists (
      select 1 from public.user_profiles p
      where p.id = auth.uid() and p.cycle_tracking_enabled
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.user_profiles p
      where p.id = auth.uid() and p.cycle_tracking_enabled
    )
  );

drop policy if exists "cycle_delete_optin" on public.cycle_records;
create policy "cycle_delete_optin" on public.cycle_records
  for delete using (
    user_id = auth.uid()
    and exists (
      select 1 from public.user_profiles p
      where p.id = auth.uid() and p.cycle_tracking_enabled
    )
  );

-- Re-assert the select/insert policies (idempotent).
drop policy if exists "cycle_select_optin" on public.cycle_records;
create policy "cycle_select_optin" on public.cycle_records
  for select using (
    user_id = auth.uid()
    and exists (
      select 1 from public.user_profiles p
      where p.id = auth.uid() and p.cycle_tracking_enabled
    )
  );

drop policy if exists "cycle_insert_optin" on public.cycle_records;
create policy "cycle_insert_optin" on public.cycle_records
  for insert with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.user_profiles p
      where p.id = auth.uid() and p.cycle_tracking_enabled
    )
  );
