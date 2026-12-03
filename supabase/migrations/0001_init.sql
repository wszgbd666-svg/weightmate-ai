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
