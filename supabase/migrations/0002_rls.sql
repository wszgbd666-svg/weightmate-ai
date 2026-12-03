-- ============================================================================
-- Row Level Security
-- Every health table is scoped to auth.uid(). Admins get read access through a
-- SECURITY DEFINER helper so the policy itself never recurses into admin_users.
-- ============================================================================

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admin_users a where a.user_id = auth.uid());
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
alter table public.user_profiles        enable row level security;
alter table public.health_goals         enable row level security;
alter table public.weight_records       enable row level security;
alter table public.body_measurements    enable row level security;
alter table public.food_records         enable row level security;
alter table public.exercise_records     enable row level security;
alter table public.water_records        enable row level security;
alter table public.sleep_records        enable row level security;
alter table public.cycle_records        enable row level security;
alter table public.nutrition_records    enable row level security;
alter table public.food_database        enable row level security;
alter table public.recipes              enable row level security;
alter table public.meal_plans           enable row level security;
alter table public.ai_conversations     enable row level security;
alter table public.ai_reports           enable row level security;
alter table public.ai_usage_logs        enable row level security;
alter table public.health_reports       enable row level security;
alter table public.notifications        enable row level security;
alter table public.subscriptions        enable row level security;
alter table public.user_preferences     enable row level security;
alter table public.device_sync_records  enable row level security;
alter table public.admin_users          enable row level security;
alter table public.audit_logs           enable row level security;

-- ---------------------------------------------------------------------------
-- user_profiles
-- ---------------------------------------------------------------------------
drop policy if exists "profiles_select_own" on public.user_profiles;
create policy "profiles_select_own" on public.user_profiles
  for select using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles_insert_own" on public.user_profiles;
create policy "profiles_insert_own" on public.user_profiles
  for insert with check (id = auth.uid());

drop policy if exists "profiles_update_own" on public.user_profiles;
create policy "profiles_update_own" on public.user_profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "profiles_delete_own" on public.user_profiles;
create policy "profiles_delete_own" on public.user_profiles
  for delete using (id = auth.uid());

-- ---------------------------------------------------------------------------
-- Generic owner policies for the record tables.
-- cycle_records is deliberately NOT in this list: a permissive
-- `user_id = auth.uid()` policy here would OR with the opt-in policy below and
-- silently disable it (audit finding N16). Its policies are defined separately.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'health_goals','weight_records','body_measurements','food_records','exercise_records',
    'water_records','sleep_records','nutrition_records','meal_plans',
    'ai_conversations','ai_reports','health_reports','notifications','device_sync_records'
  ]
  loop
    execute format('drop policy if exists "%s_select_own" on public.%I', t, t);
    execute format(
      'create policy "%s_select_own" on public.%I for select using (user_id = auth.uid())', t, t);

    execute format('drop policy if exists "%s_insert_own" on public.%I', t, t);
    execute format(
      'create policy "%s_insert_own" on public.%I for insert with check (user_id = auth.uid())', t, t);

    execute format('drop policy if exists "%s_update_own" on public.%I', t, t);
    execute format(
      'create policy "%s_update_own" on public.%I for update using (user_id = auth.uid()) with check (user_id = auth.uid())', t, t);

    execute format('drop policy if exists "%s_delete_own" on public.%I', t, t);
    execute format(
      'create policy "%s_delete_own" on public.%I for delete using (user_id = auth.uid())', t, t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- cycle_records: only readable when the user explicitly opted in
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- food_database: world-readable to signed-in users, curated by admins.
-- Users may add private entries (is_user_created) and edit only their own.
-- ---------------------------------------------------------------------------
drop policy if exists "food_select" on public.food_database;
create policy "food_select" on public.food_database
  for select to authenticated
  using (is_verified or is_user_created = false or created_by = auth.uid() or public.is_admin());

drop policy if exists "food_insert" on public.food_database;
create policy "food_insert" on public.food_database
  for insert to authenticated
  with check (
    (is_user_created and created_by = auth.uid() and is_verified = false)
    or public.is_admin()
  );

drop policy if exists "food_update" on public.food_database;
create policy "food_update" on public.food_database
  for update to authenticated
  using ((is_user_created and created_by = auth.uid()) or public.is_admin())
  with check ((is_user_created and created_by = auth.uid()) or public.is_admin());

drop policy if exists "food_delete" on public.food_database;
create policy "food_delete" on public.food_database
  for delete to authenticated
  using ((is_user_created and created_by = auth.uid()) or public.is_admin());

-- ---------------------------------------------------------------------------
-- recipes: owner or public
-- ---------------------------------------------------------------------------
drop policy if exists "recipes_select" on public.recipes;
create policy "recipes_select" on public.recipes
  for select using (is_public or user_id = auth.uid() or public.is_admin());

drop policy if exists "recipes_write" on public.recipes;
create policy "recipes_write" on public.recipes
  for all using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------------
-- subscriptions: users read their own; only the billing webhook (service role)
-- writes. No client-side policy can grant Premium.
-- ---------------------------------------------------------------------------
drop policy if exists "subs_select_own" on public.subscriptions;
create policy "subs_select_own" on public.subscriptions
  for select using (user_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------------
-- user_preferences
-- ---------------------------------------------------------------------------
drop policy if exists "prefs_own" on public.user_preferences;
create policy "prefs_own" on public.user_preferences
  for all using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- ai_usage_logs: append-only for the service role; users can read their own
-- ---------------------------------------------------------------------------
drop policy if exists "ai_usage_select_own" on public.ai_usage_logs;
create policy "ai_usage_select_own" on public.ai_usage_logs
  for select using (user_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------------
-- admin_users: only admins can read; nobody can self-promote
-- ---------------------------------------------------------------------------
drop policy if exists "admin_read" on public.admin_users;
create policy "admin_read" on public.admin_users
  for select using (public.is_admin());

-- ---------------------------------------------------------------------------
-- audit_logs: admins only
-- ---------------------------------------------------------------------------
drop policy if exists "audit_read" on public.audit_logs;
create policy "audit_read" on public.audit_logs
  for select using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Storage: private bucket for food photos and report PDFs
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('health-media', 'health-media', false)
on conflict (id) do nothing;

drop policy if exists "media_read_own" on storage.objects;
create policy "media_read_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'health-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "media_write_own" on storage.objects;
create policy "media_write_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'health-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "media_delete_own" on storage.objects;
create policy "media_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'health-media' and (storage.foldername(name))[1] = auth.uid()::text);
