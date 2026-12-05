-- WeightMate AI — all migrations (0001-0009), run once in Supabase SQL Editor
-- Generated 2026-12-05. Idempotent where the underlying SQL allows.

-- ============================================================
-- 0001_init.sql
-- ============================================================
-- ============================================================================
-- WeightMate AI — initial schema
-- Postgres 15 (Supabase). All timestamps are timestamptz, all user tables carry
-- user_id → auth.users(id) ON DELETE CASCADE so account deletion is complete.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Enumerated domains
-- ---------------------------------------------------------------------------
do $$ begin
  create type sex_t as enum ('female', 'male', 'other');
exception when duplicate_object then null; end $$;

do $$ begin
  create type unit_system_t as enum ('metric', 'imperial');
exception when duplicate_object then null; end $$;

do $$ begin
  create type language_t as enum ('zh', 'en');
exception when duplicate_object then null; end $$;

do $$ begin
  create type activity_level_t as enum ('sedentary', 'light', 'moderate', 'active', 'very_active');
exception when duplicate_object then null; end $$;

do $$ begin
  create type goal_type_t as enum ('lose', 'maintain', 'gain');
exception when duplicate_object then null; end $$;

do $$ begin
  create type meal_type_t as enum ('breakfast', 'lunch', 'dinner', 'snack');
exception when duplicate_object then null; end $$;

do $$ begin
  create type exercise_type_t as enum ('running','walking','cycling','swimming','strength','yoga','workout','other');
exception when duplicate_object then null; end $$;

do $$ begin
  create type exercise_intensity_t as enum ('low', 'moderate', 'high');
exception when duplicate_object then null; end $$;

do $$ begin
  create type data_source_t as enum ('manual', 'device', 'formula', 'ai_estimate', 'database');
exception when duplicate_object then null; end $$;

do $$ begin
  create type subscription_status_t as enum ('none', 'trial', 'active', 'grace', 'expired', 'canceled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type notification_kind_t as enum ('insight', 'reminder', 'system', 'marketing');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- updated_at trigger helper
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- user_profiles — 1:1 with auth.users
-- ---------------------------------------------------------------------------
create table if not exists public.user_profiles (
  id                      uuid primary key references auth.users (id) on delete cascade,
  display_name            text check (char_length(display_name) between 1 and 60),
  sex                     sex_t,
  birth_date              date check (birth_date > date '1900-01-01' and birth_date < current_date),
  height_cm               numeric(5,1) check (height_cm between 60 and 260),
  unit_system             unit_system_t not null default 'metric',
  language                language_t not null default 'zh',
  activity_level          activity_level_t not null default 'light',
  timezone                text not null default 'UTC',
  cycle_tracking_enabled  boolean not null default false,
  onboarded_at            timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

drop trigger if exists trg_user_profiles_updated on public.user_profiles;
create trigger trg_user_profiles_updated before update on public.user_profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- health_goals — history preserved, one active goal per user
-- ---------------------------------------------------------------------------
create table if not exists public.health_goals (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  type            goal_type_t not null,
  start_weight_kg numeric(5,1) check (start_weight_kg between 20 and 400),
  target_weight_kg numeric(5,1) check (target_weight_kg between 20 and 400),
  target_date     date,
  weekly_rate_kg  numeric(3,2) check (weekly_rate_kg between -1.5 and 1.5),
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_health_goals_user on public.health_goals (user_id, created_at desc);
create unique index if not exists uq_health_goals_active
  on public.health_goals (user_id) where is_active;

drop trigger if exists trg_health_goals_updated on public.health_goals;
create trigger trg_health_goals_updated before update on public.health_goals
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- weight_records
-- ---------------------------------------------------------------------------
create table if not exists public.weight_records (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  measured_at    timestamptz not null,
  weight_kg      numeric(5,1) not null check (weight_kg between 20 and 400),
  body_fat_pct   numeric(4,1) check (body_fat_pct between 1 and 70),
  muscle_mass_kg numeric(5,1) check (muscle_mass_kg between 1 and 200),
  note           text check (char_length(note) <= 200),
  source         data_source_t not null default 'manual',
  external_id    text,
  created_at     timestamptz not null default now()
);

create index if not exists idx_weight_user_time on public.weight_records (user_id, measured_at desc);
-- Device syncs must be idempotent: the same external record cannot be imported twice.
create unique index if not exists uq_weight_external
  on public.weight_records (user_id, source, external_id) where external_id is not null;

-- ---------------------------------------------------------------------------
-- body_measurements
-- ---------------------------------------------------------------------------
create table if not exists public.body_measurements (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  measured_at    timestamptz not null,
  waist_cm       numeric(5,1) check (waist_cm between 20 and 250),
  hip_cm         numeric(5,1) check (hip_cm between 20 and 250),
  chest_cm       numeric(5,1) check (chest_cm between 20 and 250),
  body_fat_pct   numeric(4,1) check (body_fat_pct between 1 and 70),
  muscle_mass_kg numeric(5,1) check (muscle_mass_kg between 1 and 200),
  bmr_kcal       integer check (bmr_kcal between 500 and 6000),
  source         data_source_t not null default 'manual',
  created_at     timestamptz not null default now()
);

create index if not exists idx_measurements_user_time on public.body_measurements (user_id, measured_at desc);

-- ---------------------------------------------------------------------------
-- food_database — shared catalogue, read-only for users
-- ---------------------------------------------------------------------------
create table if not exists public.food_database (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  name_zh           text,
  category          text not null default 'other',
  cuisine           text,
  region            text,
  brand             text,
  kcal_per_100g     numeric(7,1) not null check (kcal_per_100g >= 0 and kcal_per_100g <= 1000),
  protein_per_100g  numeric(6,1) not null default 0 check (protein_per_100g >= 0),
  carbs_per_100g    numeric(6,1) not null default 0 check (carbs_per_100g >= 0),
  fat_per_100g      numeric(6,1) not null default 0 check (fat_per_100g >= 0),
  fiber_per_100g    numeric(6,1) not null default 0 check (fiber_per_100g >= 0),
  is_verified       boolean not null default false,
  is_user_created   boolean not null default false,
  created_by        uuid references auth.users (id) on delete set null,
  source            data_source_t not null default 'database',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists idx_food_name_trgm on public.food_database using gin (to_tsvector('simple', coalesce(name,'') || ' ' || coalesce(name_zh,'')));
create index if not exists idx_food_category on public.food_database (category);
create index if not exists idx_food_verified on public.food_database (is_verified) where is_verified;

drop trigger if exists trg_food_updated on public.food_database;
create trigger trg_food_updated before update on public.food_database
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- food_records
-- ---------------------------------------------------------------------------
create table if not exists public.food_records (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  consumed_at  timestamptz not null,
  meal_type    meal_type_t not null default 'snack',
  name         text not null check (char_length(name) between 1 and 120),
  quantity_g   numeric(7,1) not null default 100 check (quantity_g > 0 and quantity_g <= 5000),
  kcal         numeric(7,1) not null check (kcal >= 0 and kcal <= 20000),
  protein_g    numeric(6,1) not null default 0 check (protein_g >= 0),
  carbs_g      numeric(6,1) not null default 0 check (carbs_g >= 0),
  fat_g        numeric(6,1) not null default 0 check (fat_g >= 0),
  fiber_g      numeric(6,1) not null default 0 check (fiber_g >= 0),
  source       data_source_t not null default 'manual',
  confidence   numeric(3,2) check (confidence >= 0 and confidence <= 1),
  photo_path   text,
  note         text check (char_length(note) <= 200),
  created_at   timestamptz not null default now()
);

create index if not exists idx_food_records_user_time on public.food_records (user_id, consumed_at desc);

-- ---------------------------------------------------------------------------
-- exercise_records
-- ---------------------------------------------------------------------------
create table if not exists public.exercise_records (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  started_at   timestamptz not null,
  type         exercise_type_t not null default 'other',
  duration_min integer not null check (duration_min > 0 and duration_min <= 1440),
  intensity    exercise_intensity_t not null default 'moderate',
  distance_km  numeric(7,2) check (distance_km >= 0 and distance_km <= 500),
  kcal_burned  integer not null check (kcal_burned >= 0 and kcal_burned <= 10000),
  note         text check (char_length(note) <= 200),
  source       data_source_t not null default 'manual',
  external_id  text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_exercise_user_time on public.exercise_records (user_id, started_at desc);
create unique index if not exists uq_exercise_external
  on public.exercise_records (user_id, source, external_id) where external_id is not null;

-- ---------------------------------------------------------------------------
-- water_records / sleep_records
-- ---------------------------------------------------------------------------
create table if not exists public.water_records (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  recorded_at timestamptz not null,
  volume_ml   integer not null check (volume_ml > 0 and volume_ml <= 5000),
  created_at  timestamptz not null default now()
);

create index if not exists idx_water_user_time on public.water_records (user_id, recorded_at desc);

create table if not exists public.sleep_records (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  sleep_at     timestamptz not null,
  wake_at      timestamptz not null,
  duration_min integer not null check (duration_min > 0 and duration_min <= 1440),
  quality      smallint not null check (quality between 1 and 5),
  note         text check (char_length(note) <= 200),
  created_at   timestamptz not null default now(),
  constraint sleep_order check (wake_at > sleep_at)
);

create index if not exists idx_sleep_user_time on public.sleep_records (user_id, wake_at desc);

-- ---------------------------------------------------------------------------
-- cycle_records — opt-in, additionally protected in RLS
-- ---------------------------------------------------------------------------
create table if not exists public.cycle_records (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  started_on  date not null,
  ended_on    date,
  flow        smallint check (flow between 1 and 5),
  symptoms    text[],
  note        text check (char_length(note) <= 200),
  created_at  timestamptz not null default now(),
  constraint cycle_range check (ended_on is null or ended_on >= started_on)
);

create index if not exists idx_cycle_user on public.cycle_records (user_id, started_on desc);

-- ---------------------------------------------------------------------------
-- nutrition_records — daily rollup, written by the nightly job
-- ---------------------------------------------------------------------------
create table if not exists public.nutrition_records (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  day        date not null,
  kcal       numeric(8,1) not null default 0,
  protein_g  numeric(7,1) not null default 0,
  carbs_g    numeric(7,1) not null default 0,
  fat_g      numeric(7,1) not null default 0,
  fiber_g    numeric(7,1) not null default 0,
  entry_count integer not null default 0,
  computed_at timestamptz not null default now(),
  unique (user_id, day)
);

-- ---------------------------------------------------------------------------
-- meal_plans / recipes
-- ---------------------------------------------------------------------------
create table if not exists public.recipes (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references auth.users (id) on delete cascade,
  title        text not null,
  cuisine      text,
  servings     smallint not null default 1 check (servings between 1 and 20),
  kcal         numeric(7,1) not null default 0,
  protein_g    numeric(6,1) not null default 0,
  carbs_g      numeric(6,1) not null default 0,
  fat_g        numeric(6,1) not null default 0,
  ingredients  jsonb not null default '[]'::jsonb,
  instructions text,
  is_public    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists idx_recipes_user on public.recipes (user_id, created_at desc);

create table if not exists public.meal_plans (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  plan_date    date not null,
  request      text,
  budget       numeric(8,2),
  currency     text default 'EUR',
  payload      jsonb not null default '{}'::jsonb,
  shopping_list jsonb not null default '[]'::jsonb,
  model        text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_meal_plans_user on public.meal_plans (user_id, plan_date desc);

-- ---------------------------------------------------------------------------
-- AI conversations / reports / usage
-- ---------------------------------------------------------------------------
create table if not exists public.ai_conversations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  title       text,
  model       text,
  messages    jsonb not null default '[]'::jsonb,
  tokens_in   integer not null default 0,
  tokens_out  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_ai_conv_user on public.ai_conversations (user_id, updated_at desc);

create table if not exists public.ai_reports (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  kind         text not null check (kind in ('daily','weekly','monthly','trend')),
  period_start date,
  period_end   date,
  content      text not null,
  model        text,
  insufficient_data boolean not null default false,
  created_at   timestamptz not null default now()
);

create index if not exists idx_ai_reports_user on public.ai_reports (user_id, created_at desc);

create table if not exists public.ai_usage_logs (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references auth.users (id) on delete set null,
  function_name text not null,
  model        text,
  tokens_in    integer not null default 0,
  tokens_out   integer not null default 0,
  cost_usd     numeric(10,6) not null default 0,
  latency_ms   integer,
  status       text not null default 'ok' check (status in ('ok','error','rate_limited')),
  error        text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_ai_usage_created on public.ai_usage_logs (created_at desc);
create index if not exists idx_ai_usage_user on public.ai_usage_logs (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- health_reports (PDF exports)
-- ---------------------------------------------------------------------------
create table if not exists public.health_reports (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  kind        text not null check (kind in ('weekly','monthly','custom')),
  period_start date not null,
  period_end   date not null,
  storage_path text,
  payload     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  kind        notification_kind_t not null default 'system',
  title       text not null,
  body        text not null,
  data        jsonb not null default '{}'::jsonb,
  read_at     timestamptz,
  sent_at     timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists idx_notifications_user on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- subscriptions (RevenueCat is the source of truth, mirrored here)
-- ---------------------------------------------------------------------------
create table if not exists public.subscriptions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  provider          text not null default 'revenuecat',
  entitlement       text not null default 'premium',
  product_id        text,
  status            subscription_status_t not null default 'none',
  period_start      timestamptz,
  period_end        timestamptz,
  trial_ends_at     timestamptz,
  will_renew        boolean not null default false,
  store             text check (store in ('app_store','play_store','stripe','promo')),
  provider_user_id  text,
  raw               jsonb not null default '{}'::jsonb,
  updated_at        timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  unique (user_id, entitlement)
);

create index if not exists idx_subs_status on public.subscriptions (status, period_end desc);

-- ---------------------------------------------------------------------------
-- user_preferences
-- ---------------------------------------------------------------------------
create table if not exists public.user_preferences (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  dietary_styles text[] not null default '{}',
  allergies      text[] not null default '{}',
  disliked_foods text[] not null default '{}',
  exercise_prefs text[] not null default '{}',
  notification_prefs jsonb not null default '{"daily_insight":true,"reminders":true,"marketing":false}'::jsonb,
  privacy_prefs  jsonb not null default '{"ai_data_sharing":true}'::jsonb,
  updated_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- device_sync_records — dedupe ledger for HealthKit / Health Connect
-- ---------------------------------------------------------------------------
create table if not exists public.device_sync_records (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  provider     text not null check (provider in ('apple_health','health_connect','smart_scale','wearable')),
  external_id  text not null,
  record_type  text not null,
  synced_at    timestamptz not null default now(),
  unique (user_id, provider, external_id, record_type)
);

-- ---------------------------------------------------------------------------
-- admin_users / audit_logs
-- ---------------------------------------------------------------------------
create table if not exists public.admin_users (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       text not null default 'admin' check (role in ('admin','support','analyst')),
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id         bigserial primary key,
  actor_id   uuid references auth.users (id) on delete set null,
  action     text not null,
  target     text,
  metadata   jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_created on public.audit_logs (created_at desc);

-- ---------------------------------------------------------------------------
-- New user bootstrap: profile + preferences + free subscription row
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_profiles (id, language, timezone)
  values (new.id, 'zh', coalesce(new.raw_user_meta_data->>'timezone', 'UTC'))
  on conflict (id) do nothing;

  insert into public.user_preferences (user_id) values (new.id)
  on conflict (user_id) do nothing;

  insert into public.subscriptions (user_id, entitlement, status)
  values (new.id, 'premium', 'none')
  on conflict (user_id, entitlement) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
-- 0002_rls.sql
-- ============================================================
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

-- ============================================================
-- 0003_seed_food.sql
-- ============================================================
-- ============================================================================
-- Seed the shared food catalogue.
-- Values are per 100 g and rounded from public nutrition tables; they are
-- reference estimates, not laboratory measurements.
-- ============================================================================

insert into public.food_database
  (name, name_zh, category, cuisine, region, kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g, fiber_per_100g, is_verified)
values
  ('Steamed white rice', '米饭（蒸）', 'grain', 'chinese', 'CN', 116, 2.6, 25.9, 0.3, 0.3, true),
  ('Brown rice, cooked', '糙米饭', 'grain', 'western', 'US', 112, 2.6, 23.0, 0.9, 1.8, true),
  ('Wheat noodles, cooked', '面条（煮）', 'grain', 'chinese', 'CN', 138, 4.5, 28.0, 0.9, 1.2, true),
  ('Steamed bun (mantou)', '馒头', 'grain', 'chinese', 'CN', 221, 7.0, 47.0, 1.1, 1.3, true),
  ('Congee', '白粥', 'grain', 'chinese', 'CN', 46, 1.1, 9.9, 0.2, 0.1, true),
  ('Dumplings, pork', '猪肉水饺', 'grain', 'chinese', 'CN', 240, 9.0, 28.0, 10.0, 1.4, true),
  ('Kung pao chicken', '宫保鸡丁', 'meat', 'chinese', 'CN', 190, 15.0, 8.0, 11.0, 1.2, true),
  ('Mapo tofu', '麻婆豆腐', 'vegetable', 'chinese', 'CN', 130, 8.5, 5.0, 8.5, 0.8, true),
  ('Tomato and egg stir-fry', '番茄炒蛋', 'vegetable', 'chinese', 'CN', 105, 6.0, 4.5, 7.0, 0.9, true),
  ('Braised pork belly', '红烧肉', 'meat', 'chinese', 'CN', 480, 14.0, 5.0, 45.0, 0.2, true),
  ('Chicken breast, cooked', '鸡胸肉（熟）', 'meat', 'western', 'US', 165, 31.0, 0.0, 3.6, 0.0, true),
  ('Chicken thigh, cooked', '鸡腿肉（熟）', 'meat', 'western', 'US', 209, 26.0, 0.0, 10.9, 0.0, true),
  ('Salmon, cooked', '三文鱼（熟）', 'seafood', 'western', 'NO', 208, 20.0, 0.0, 13.0, 0.0, true),
  ('Tuna, canned in water', '金枪鱼罐头（水浸）', 'seafood', 'western', 'US', 116, 26.0, 0.0, 0.8, 0.0, true),
  ('Shrimp, cooked', '虾（熟）', 'seafood', 'chinese', 'CN', 99, 24.0, 0.2, 0.3, 0.0, true),
  ('Egg, boiled', '水煮蛋', 'egg', 'western', 'US', 155, 13.0, 1.1, 11.0, 0.0, true),
  ('Egg, fried', '煎蛋', 'egg', 'western', 'US', 196, 13.6, 0.8, 15.0, 0.0, true),
  ('Tofu, firm', '北豆腐', 'vegetable', 'chinese', 'CN', 144, 15.0, 4.3, 8.7, 2.3, true),
  ('Soy milk, unsweetened', '无糖豆浆', 'beverage', 'chinese', 'CN', 33, 3.3, 1.7, 1.6, 0.6, true),
  ('Broccoli, steamed', '西兰花（蒸）', 'vegetable', 'western', 'US', 35, 2.4, 7.2, 0.4, 3.3, true),
  ('Spinach, raw', '菠菜', 'vegetable', 'western', 'US', 23, 2.9, 3.6, 0.4, 2.2, true),
  ('Tomato', '番茄', 'vegetable', 'western', 'US', 18, 0.9, 3.9, 0.2, 1.2, true),
  ('Cucumber', '黄瓜', 'vegetable', 'chinese', 'CN', 15, 0.7, 3.6, 0.1, 0.5, true),
  ('Avocado', '牛油果', 'fruit', 'western', 'MX', 160, 2.0, 8.5, 14.7, 6.7, true),
  ('Banana', '香蕉', 'fruit', 'western', 'US', 89, 1.1, 22.8, 0.3, 2.6, true),
  ('Apple', '苹果', 'fruit', 'western', 'US', 52, 0.3, 13.8, 0.2, 2.4, true),
  ('Blueberries', '蓝莓', 'fruit', 'western', 'US', 57, 0.7, 14.5, 0.3, 2.4, true),
  ('Greek yogurt, plain', '希腊酸奶（原味）', 'dairy', 'western', 'GR', 59, 10.0, 3.6, 0.4, 0.0, true),
  ('Whole milk', '全脂牛奶', 'dairy', 'western', 'US', 61, 3.2, 4.8, 3.3, 0.0, true),
  ('Cheddar cheese', '切达奶酪', 'dairy', 'western', 'GB', 403, 25.0, 1.3, 33.0, 0.0, true),
  ('Oats, dry', '燕麦片（干）', 'grain', 'western', 'US', 389, 16.9, 66.3, 6.9, 10.6, true),
  ('Whole wheat bread', '全麦面包', 'grain', 'western', 'US', 247, 13.0, 41.0, 3.4, 6.0, true),
  ('Croissant', '牛角包', 'bakery', 'french', 'FR', 406, 8.2, 45.8, 21.0, 2.6, true),
  ('Sushi, salmon nigiri', '三文鱼寿司', 'mixed', 'japanese', 'JP', 145, 8.0, 20.0, 3.0, 0.3, true),
  ('Ramen, tonkotsu', '豚骨拉面', 'mixed', 'japanese', 'JP', 155, 7.0, 19.0, 5.5, 0.8, true),
  ('Miso soup', '味增汤', 'soup', 'japanese', 'JP', 35, 2.2, 3.0, 1.5, 0.6, true),
  ('Kimchi', '泡菜', 'vegetable', 'korean', 'KR', 15, 1.1, 2.4, 0.5, 1.6, true),
  ('Bibimbap', '石锅拌饭', 'mixed', 'korean', 'KR', 130, 6.0, 17.0, 4.0, 1.5, true),
  ('Korean fried chicken', '韩式炸鸡', 'meat', 'korean', 'KR', 290, 20.0, 12.0, 18.0, 0.5, true),
  ('Pizza, margherita', '玛格丽特披萨', 'fast_food', 'italian', 'IT', 266, 11.0, 33.0, 10.0, 2.3, true),
  ('Hamburger, beef', '牛肉汉堡', 'fast_food', 'american', 'US', 254, 13.0, 24.0, 12.0, 1.5, true),
  ('French fries', '薯条', 'fast_food', 'american', 'US', 312, 3.4, 41.0, 15.0, 3.8, true),
  ('Caesar salad with dressing', '凯撒沙拉', 'salad', 'american', 'US', 190, 6.0, 5.0, 17.0, 1.2, true),
  ('Olive oil', '橄榄油', 'fat', 'mediterranean', 'ES', 884, 0.0, 0.0, 100.0, 0.0, true),
  ('Almonds', '巴旦木', 'nut', 'western', 'US', 579, 21.2, 21.6, 49.9, 12.5, true),
  ('Peanut butter', '花生酱', 'nut', 'american', 'US', 588, 25.0, 20.0, 50.0, 6.0, true),
  ('Dark chocolate 70%', '黑巧克力 70%', 'snack', 'western', 'BE', 598, 7.8, 45.9, 42.6, 10.9, true),
  ('Latte, whole milk', '拿铁（全脂）', 'beverage', 'western', 'US', 55, 3.0, 4.5, 3.0, 0.0, true),
  ('Cola', '可乐', 'beverage', 'american', 'US', 42, 0.0, 10.6, 0.0, 0.0, true),
  ('Beer, lager', '啤酒', 'beverage', 'western', 'DE', 43, 0.5, 3.6, 0.0, 0.0, true)
on conflict do nothing;

-- ============================================================
-- 0004_admin.sql
-- ============================================================
-- ============================================================================
-- Admin RPCs, analytics views and the nightly nutrition rollup.
-- Every admin_* function is SECURITY DEFINER and re-checks is_admin(), so a
-- leaked anon key cannot reach platform-wide data.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Daily nutrition rollup (idempotent; safe to re-run for any day)
-- ---------------------------------------------------------------------------
create or replace function public.rollup_nutrition(target_day date)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  affected integer;
begin
  insert into public.nutrition_records (user_id, day, kcal, protein_g, carbs_g, fat_g, fiber_g, entry_count, computed_at)
  select
    r.user_id,
    target_day,
    coalesce(sum(r.kcal), 0),
    coalesce(sum(r.protein_g), 0),
    coalesce(sum(r.carbs_g), 0),
    coalesce(sum(r.fat_g), 0),
    coalesce(sum(r.fiber_g), 0),
    count(*)::integer,
    now()
  from public.food_records r
  where r.consumed_at >= target_day::timestamptz
    and r.consumed_at < (target_day + 1)::timestamptz
  group by r.user_id
  on conflict (user_id, day) do update set
    kcal = excluded.kcal,
    protein_g = excluded.protein_g,
    carbs_g = excluded.carbs_g,
    fat_g = excluded.fat_g,
    fiber_g = excluded.fiber_g,
    entry_count = excluded.entry_count,
    computed_at = now();

  get diagnostics affected = row_count;
  return affected;
end;
$$;

revoke all on function public.rollup_nutrition(date) from public;

-- ---------------------------------------------------------------------------
-- Platform overview for the admin dashboard
-- ---------------------------------------------------------------------------
create or replace function public.admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'total_users', (select count(*) from auth.users),
    'new_users_7d', (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'active_users_7d', (
      select count(distinct user_id) from public.weight_records where created_at > now() - interval '7 days'
    ),
    'premium_users', (
      select count(*) from public.subscriptions where status in ('active','trial','grace')
    ),
    'ai_calls_7d', (
      select count(*) from public.ai_usage_logs where created_at > now() - interval '7 days'
    ),
    'ai_cost_7d', (
      select coalesce(round(sum(cost_usd), 4), 0) from public.ai_usage_logs
      where created_at > now() - interval '7 days'
    ),
    'ai_error_rate_7d', (
      select coalesce(round(
        100.0 * count(*) filter (where status <> 'ok') / greatest(count(*), 1), 2), 0)
      from public.ai_usage_logs where created_at > now() - interval '7 days'
    ),
    'food_items', (select count(*) from public.food_database),
    'records_total', (select count(*) from public.weight_records)
  ) into result;

  return result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Signups per day
-- ---------------------------------------------------------------------------
create or replace function public.admin_daily_signups(days integer default 30)
returns table (day date, signups bigint, active bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    d::date as day,
    (select count(*) from auth.users u where u.created_at::date = d::date) as signups,
    (select count(distinct w.user_id) from public.weight_records w where w.created_at::date = d::date) as active
  from generate_series(
    current_date - (days - 1),
    current_date,
    interval '1 day'
  ) as d;
end;
$$;

-- ---------------------------------------------------------------------------
-- AI usage per day
-- ---------------------------------------------------------------------------
create or replace function public.admin_ai_usage(days integer default 14)
returns table (day date, calls bigint, tokens_in bigint, tokens_out bigint, cost_usd numeric, errors bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    l.created_at::date as day,
    count(*) as calls,
    coalesce(sum(l.tokens_in), 0) as tokens_in,
    coalesce(sum(l.tokens_out), 0) as tokens_out,
    coalesce(round(sum(l.cost_usd), 6), 0) as cost_usd,
    count(*) filter (where l.status <> 'ok') as errors
  from public.ai_usage_logs l
  where l.created_at > now() - (days || ' days')::interval
  group by l.created_at::date
  order by day desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- User directory with activity + membership, paginated
-- ---------------------------------------------------------------------------
create or replace function public.admin_user_list(search text default null, lim integer default 50, off integer default 0)
returns table (
  id uuid,
  display_name text,
  created_at timestamptz,
  last_weight_at timestamptz,
  weight_records bigint,
  subscription_status text,
  period_end timestamptz,
  ai_calls bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    u.id,
    p.display_name,
    u.created_at,
    (select max(w.measured_at) from public.weight_records w where w.user_id = u.id) as last_weight_at,
    (select count(*) from public.weight_records w where w.user_id = u.id) as weight_records,
    coalesce(s.status::text, 'none') as subscription_status,
    s.period_end,
    (select count(*) from public.ai_usage_logs a where a.user_id = u.id) as ai_calls
  from auth.users u
  left join public.user_profiles p on p.id = u.id
  left join public.subscriptions s on s.user_id = u.id and s.entitlement = 'premium'
  where search is null
     or u.id::text ilike '%' || search || '%'
     or coalesce(p.display_name, '') ilike '%' || search || '%'
  order by u.created_at desc
  limit greatest(1, least(lim, 200)) offset greatest(0, off);
end;
$$;

-- ---------------------------------------------------------------------------
-- Revenue snapshot (mirrors RevenueCat subscriptions; no card data here)
-- ---------------------------------------------------------------------------
create or replace function public.admin_revenue()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'active', (select count(*) from public.subscriptions where status = 'active'),
    'trialing', (select count(*) from public.subscriptions where status = 'trial'),
    'churned_30d', (
      select count(*) from public.subscriptions
      where status in ('expired','canceled') and updated_at > now() - interval '30 days'
    ),
    'conversion_pct', (
      select coalesce(round(
        100.0 * count(*) filter (where status in ('active','trial')) / greatest(count(*), 1), 2), 0)
      from public.subscriptions
    )
  ) into result;

  return result;
end;
$$;

grant execute on function public.admin_overview() to authenticated;
grant execute on function public.admin_daily_signups(integer) to authenticated;
grant execute on function public.admin_ai_usage(integer) to authenticated;
grant execute on function public.admin_user_list(text, integer, integer) to authenticated;
grant execute on function public.admin_revenue() to authenticated;

-- ---------------------------------------------------------------------------
-- Convenience views
-- ---------------------------------------------------------------------------
create or replace view public.v_daily_nutrition as
select
  user_id,
  consumed_at::date as day,
  sum(kcal) as kcal,
  sum(protein_g) as protein_g,
  sum(carbs_g) as carbs_g,
  sum(fat_g) as fat_g,
  sum(fiber_g) as fiber_g,
  count(*) as entries
from public.food_records
group by user_id, consumed_at::date;

create or replace view public.v_weight_trend as
select
  user_id,
  measured_at::date as day,
  avg(weight_kg) as avg_weight_kg,
  min(weight_kg) as min_weight_kg,
  max(weight_kg) as max_weight_kg
from public.weight_records
group by user_id, measured_at::date;

-- Views inherit the RLS of their base tables in Postgres 15+ only when
-- security_invoker is set, so make that explicit.
alter view public.v_daily_nutrition set (security_invoker = true);
alter view public.v_weight_trend set (security_invoker = true);

-- ============================================================
-- 0005_goal_rpc.sql
-- ============================================================
-- ============================================================================
-- 0005 — Atomic goal switch (Bug 3)
--
-- Previously the client did two round-trips (deactivate, then insert). A failure
-- between them left the user with no active goal at all. The whole switch now
-- happens inside one function, i.e. one transaction, serialised per user by an
-- advisory lock, and backstopped by the partial unique index uq_health_goals_active.
-- ============================================================================

create or replace function public.set_active_goal(
  p_type            goal_type_t,
  p_start_weight_kg numeric,
  p_target_weight_kg numeric,
  p_target_date     date,
  p_weekly_rate_kg  numeric
)
returns public.health_goals
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_row  public.health_goals;
begin
  if v_user is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  -- Serialise concurrent goal changes for this user only.
  perform pg_advisory_xact_lock(hashtext('health_goal:' || v_user::text));

  update public.health_goals
     set is_active = false
   where user_id = v_user
     and is_active;

  insert into public.health_goals (
    user_id, type, start_weight_kg, target_weight_kg, target_date, weekly_rate_kg, is_active
  ) values (
    v_user, p_type, p_start_weight_kg, p_target_weight_kg, p_target_date, p_weekly_rate_kg, true
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.set_active_goal(goal_type_t, numeric, numeric, date, numeric) from public;
grant execute on function public.set_active_goal(goal_type_t, numeric, numeric, date, numeric) to authenticated;

-- The partial unique index already guarantees "at most one active goal per user".
-- Re-create defensively in case 0001 was applied before it existed.
create unique index if not exists uq_health_goals_active
  on public.health_goals (user_id) where is_active;

-- ============================================================
-- 0006_food_dedupe.sql
-- ============================================================
-- ============================================================================
-- 0006 — food_database: stable identity, duplicate cleanup, unique constraints
--        (Bug 4)
--
-- 0003 seeded 50 rows with `on conflict do nothing`, but there was no unique
-- constraint to conflict with, so every re-run appended another 50 rows.
--
-- Identity rule: official catalogue rows get a deterministic external_id derived
-- from their normalised name + brand. User-created foods are never touched: they
-- keep external_id = NULL (NULLs do not collide in a unique index) and are
-- excluded from the dedupe sweep.
-- ============================================================================

alter table public.food_database
  add column if not exists external_id text;

comment on column public.food_database.external_id is
  'Stable identity for imported/curated rows. NULL for user-created foods.';

-- ---------------------------------------------------------------------------
-- 1. Remove duplicates that 0003 may already have created.
--    Keep the oldest row of each (name, brand) group; ties broken by id.
-- ---------------------------------------------------------------------------
delete from public.food_database a
using public.food_database b
where a.is_user_created = false
  and b.is_user_created = false
  and lower(a.name) = lower(b.name)
  and coalesce(lower(a.brand), '') = coalesce(lower(b.brand), '')
  and (a.created_at, a.id) > (b.created_at, b.id);

-- ---------------------------------------------------------------------------
-- 2. Backfill deterministic external_id for existing curated rows.
--    The expression is the contract used by 0007_seed_food_upsert.sql.
-- ---------------------------------------------------------------------------
update public.food_database f
   set external_id = 'seed:' || md5(lower(f.name) || '|' || coalesce(lower(f.brand), ''))
 where f.is_user_created = false
   and f.external_id is null;

-- ---------------------------------------------------------------------------
-- 3. Constraints. external_id is the UPSERT target; the (name, brand) index is
--    a second line of defence against re-imports that bypass external_id.
-- ---------------------------------------------------------------------------
create unique index if not exists uq_food_external_id
  on public.food_database (external_id);

create unique index if not exists uq_food_curated_name
  on public.food_database (lower(name), coalesce(lower(brand), ''))
  where is_user_created = false;

create index if not exists idx_food_external_id
  on public.food_database (external_id) where external_id is not null;

-- ============================================================
-- 0007_seed_food_upsert.sql
-- ============================================================
-- ============================================================================
-- 0007 — canonical, re-runnable food seed (supersedes 0003)
--
-- Safe to execute any number of times: every row is keyed by the deterministic
-- external_id introduced in 0006 and merged with ON CONFLICT DO UPDATE, so
-- editing a value here and re-running updates the row instead of duplicating it.
-- ============================================================================

with seed (name, name_zh, category, cuisine, region, kcal, protein, carbs, fat, fiber) as (
  values
    ('Steamed white rice', '米饭（蒸）', 'grain', 'chinese', 'CN', 116, 2.6, 25.9, 0.3, 0.3),
    ('Brown rice, cooked', '糙米饭', 'grain', 'western', 'US', 112, 2.6, 23.0, 0.9, 1.8),
    ('Wheat noodles, cooked', '面条（煮）', 'grain', 'chinese', 'CN', 138, 4.5, 28.0, 0.9, 1.2),
    ('Steamed bun (mantou)', '馒头', 'grain', 'chinese', 'CN', 221, 7.0, 47.0, 1.1, 1.3),
    ('Congee', '白粥', 'grain', 'chinese', 'CN', 46, 1.1, 9.9, 0.2, 0.1),
    ('Dumplings, pork', '猪肉水饺', 'grain', 'chinese', 'CN', 240, 9.0, 28.0, 10.0, 1.4),
    ('Kung pao chicken', '宫保鸡丁', 'meat', 'chinese', 'CN', 190, 15.0, 8.0, 11.0, 1.2),
    ('Mapo tofu', '麻婆豆腐', 'vegetable', 'chinese', 'CN', 130, 8.5, 5.0, 8.5, 0.8),
    ('Tomato and egg stir-fry', '番茄炒蛋', 'vegetable', 'chinese', 'CN', 105, 6.0, 4.5, 7.0, 0.9),
    ('Braised pork belly', '红烧肉', 'meat', 'chinese', 'CN', 480, 14.0, 5.0, 45.0, 0.2),
    ('Chicken breast, cooked', '鸡胸肉（熟）', 'meat', 'western', 'US', 165, 31.0, 0.0, 3.6, 0.0),
    ('Chicken thigh, cooked', '鸡腿肉（熟）', 'meat', 'western', 'US', 209, 26.0, 0.0, 10.9, 0.0),
    ('Salmon, cooked', '三文鱼（熟）', 'seafood', 'western', 'NO', 208, 20.0, 0.0, 13.0, 0.0),
    ('Tuna, canned in water', '金枪鱼罐头（水浸）', 'seafood', 'western', 'US', 116, 26.0, 0.0, 0.8, 0.0),
    ('Shrimp, cooked', '虾（熟）', 'seafood', 'chinese', 'CN', 99, 24.0, 0.2, 0.3, 0.0),
    ('Egg, boiled', '水煮蛋', 'egg', 'western', 'US', 155, 13.0, 1.1, 11.0, 0.0),
    ('Egg, fried', '煎蛋', 'egg', 'western', 'US', 196, 13.6, 0.8, 15.0, 0.0),
    ('Tofu, firm', '北豆腐', 'vegetable', 'chinese', 'CN', 144, 15.0, 4.3, 8.7, 2.3),
    ('Soy milk, unsweetened', '无糖豆浆', 'beverage', 'chinese', 'CN', 33, 3.3, 1.7, 1.6, 0.6),
    ('Broccoli, steamed', '西兰花（蒸）', 'vegetable', 'western', 'US', 35, 2.4, 7.2, 0.4, 3.3),
    ('Spinach, raw', '菠菜', 'vegetable', 'western', 'US', 23, 2.9, 3.6, 0.4, 2.2),
    ('Tomato', '番茄', 'vegetable', 'western', 'US', 18, 0.9, 3.9, 0.2, 1.2),
    ('Cucumber', '黄瓜', 'vegetable', 'chinese', 'CN', 15, 0.7, 3.6, 0.1, 0.5),
    ('Avocado', '牛油果', 'fruit', 'western', 'MX', 160, 2.0, 8.5, 14.7, 6.7),
    ('Banana', '香蕉', 'fruit', 'western', 'US', 89, 1.1, 22.8, 0.3, 2.6),
    ('Apple', '苹果', 'fruit', 'western', 'US', 52, 0.3, 13.8, 0.2, 2.4),
    ('Blueberries', '蓝莓', 'fruit', 'western', 'US', 57, 0.7, 14.5, 0.3, 2.4),
    ('Greek yogurt, plain', '希腊酸奶（原味）', 'dairy', 'western', 'GR', 59, 10.0, 3.6, 0.4, 0.0),
    ('Whole milk', '全脂牛奶', 'dairy', 'western', 'US', 61, 3.2, 4.8, 3.3, 0.0),
    ('Cheddar cheese', '切达奶酪', 'dairy', 'western', 'GB', 403, 25.0, 1.3, 33.0, 0.0),
    ('Oats, dry', '燕麦片（干）', 'grain', 'western', 'US', 389, 16.9, 66.3, 6.9, 10.6),
    ('Whole wheat bread', '全麦面包', 'grain', 'western', 'US', 247, 13.0, 41.0, 3.4, 6.0),
    ('Croissant', '牛角包', 'bakery', 'french', 'FR', 406, 8.2, 45.8, 21.0, 2.6),
    ('Sushi, salmon nigiri', '三文鱼寿司', 'mixed', 'japanese', 'JP', 145, 8.0, 20.0, 3.0, 0.3),
    ('Ramen, tonkotsu', '豚骨拉面', 'mixed', 'japanese', 'JP', 155, 7.0, 19.0, 5.5, 0.8),
    ('Miso soup', '味增汤', 'soup', 'japanese', 'JP', 35, 2.2, 3.0, 1.5, 0.6),
    ('Kimchi', '泡菜', 'vegetable', 'korean', 'KR', 15, 1.1, 2.4, 0.5, 1.6),
    ('Bibimbap', '石锅拌饭', 'mixed', 'korean', 'KR', 130, 6.0, 17.0, 4.0, 1.5),
    ('Korean fried chicken', '韩式炸鸡', 'meat', 'korean', 'KR', 290, 20.0, 12.0, 18.0, 0.5),
    ('Pizza, margherita', '玛格丽特披萨', 'fast_food', 'italian', 'IT', 266, 11.0, 33.0, 10.0, 2.3),
    ('Hamburger, beef', '牛肉汉堡', 'fast_food', 'american', 'US', 254, 13.0, 24.0, 12.0, 1.5),
    ('French fries', '薯条', 'fast_food', 'american', 'US', 312, 3.4, 41.0, 15.0, 3.8),
    ('Caesar salad with dressing', '凯撒沙拉', 'salad', 'american', 'US', 190, 6.0, 5.0, 17.0, 1.2),
    ('Olive oil', '橄榄油', 'fat', 'mediterranean', 'ES', 884, 0.0, 0.0, 100.0, 0.0),
    ('Almonds', '巴旦木', 'nut', 'western', 'US', 579, 21.2, 21.6, 49.9, 12.5),
    ('Peanut butter', '花生酱', 'nut', 'american', 'US', 588, 25.0, 20.0, 50.0, 6.0),
    ('Dark chocolate 70%', '黑巧克力 70%', 'snack', 'western', 'BE', 598, 7.8, 45.9, 42.6, 10.9),
    ('Latte, whole milk', '拿铁（全脂）', 'beverage', 'western', 'US', 55, 3.0, 4.5, 3.0, 0.0),
    ('Cola', '可乐', 'beverage', 'american', 'US', 42, 0.0, 10.6, 0.0, 0.0),
    ('Beer, lager', '啤酒', 'beverage', 'western', 'DE', 43, 0.5, 3.6, 0.0, 0.0)
)
insert into public.food_database (
  external_id, name, name_zh, category, cuisine, region,
  kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g, fiber_per_100g,
  is_verified, is_user_created
)
select
  'seed:' || md5(lower(s.name) || '|'),
  s.name, s.name_zh, s.category, s.cuisine, s.region,
  s.kcal, s.protein, s.carbs, s.fat, s.fiber,
  true, false
from seed s
on conflict (external_id) do update set
  name             = excluded.name,
  name_zh          = excluded.name_zh,
  category         = excluded.category,
  cuisine          = excluded.cuisine,
  region           = excluded.region,
  kcal_per_100g    = excluded.kcal_per_100g,
  protein_per_100g = excluded.protein_per_100g,
  carbs_per_100g   = excluded.carbs_per_100g,
  fat_per_100g     = excluded.fat_per_100g,
  fiber_per_100g   = excluded.fiber_per_100g,
  is_verified      = true,
  updated_at       = now();

-- ============================================================
-- 0008_ai_persistence.sql
-- ============================================================
-- ============================================================================
-- 0008 — persist AI output (Bug 8)
--
-- The daily insight used to live only in component state: leaving the home screen
-- threw it away, and coming back re-billed the model. One row per user per day,
-- enforced by a unique constraint, written with an UPSERT so two devices racing
-- on the same day cannot create duplicates.
-- ============================================================================

create table if not exists public.ai_daily_insights (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  day        date not null,
  content    text not null,
  model      text,
  status     text not null default 'ready' check (status in ('ready', 'generating', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, day)
);

create index if not exists idx_ai_daily_insights_user_day
  on public.ai_daily_insights (user_id, day desc);

drop trigger if exists trg_ai_daily_insights_updated on public.ai_daily_insights;
create trigger trg_ai_daily_insights_updated before update on public.ai_daily_insights
  for each row execute function public.set_updated_at();

alter table public.ai_daily_insights enable row level security;

drop policy if exists "ai_daily_insights_select_own" on public.ai_daily_insights;
create policy "ai_daily_insights_select_own" on public.ai_daily_insights
  for select using (user_id = auth.uid());

drop policy if exists "ai_daily_insights_insert_own" on public.ai_daily_insights;
create policy "ai_daily_insights_insert_own" on public.ai_daily_insights
  for insert with check (user_id = auth.uid());

drop policy if exists "ai_daily_insights_update_own" on public.ai_daily_insights;
create policy "ai_daily_insights_update_own" on public.ai_daily_insights
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "ai_daily_insights_delete_own" on public.ai_daily_insights;
create policy "ai_daily_insights_delete_own" on public.ai_daily_insights
  for delete using (user_id = auth.uid());

-- The chat transcript already lives in ai_conversations.messages; make sure the
-- "most recent conversation" lookup is cheap.
create index if not exists idx_ai_conversations_user_updated
  on public.ai_conversations (user_id, updated_at desc);

-- ============================================================
-- 0009_cycle_rls_fix.sql
-- ============================================================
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

