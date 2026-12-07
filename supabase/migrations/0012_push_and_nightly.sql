-- 0012 · Push tokens and the nightly coach job
--
-- The 21:00 reminder is generated per user from that day's records, so it cannot
-- be a pre-scheduled local notification. A cron job calls the daily-coach function,
-- which reads each user's day, asks the model for one concrete suggestion, and
-- sends it through Expo Push.

create table if not exists public.push_tokens (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  token       text not null,
  platform    text not null check (platform in ('ios', 'android')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (token)
);

create index if not exists push_tokens_user_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;

-- A device may only manage its own tokens; the nightly job runs as service_role
-- and bypasses RLS.
drop policy if exists "push_tokens_own" on public.push_tokens;
create policy "push_tokens_own" on public.push_tokens
  for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Opt-out flag lives on preferences so the app can turn the nightly message off.
alter table public.user_preferences
  add column if not exists nightly_coach_enabled boolean not null default true;

-- pg_cron/pg_net exist on Supabase but not in the local test harness, so the
-- scheduling part is conditional: the tables above must apply everywhere.
do $do$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron unavailable, skipping nightly schedule';
    return;
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  -- 13:00 UTC = 21:00 Asia/Shanghai. The anon key only authorises the call; the
  -- function reads data with its own service-role environment variable.
  begin
    perform cron.unschedule('nightly-coach');
  exception when others then
    null; -- not scheduled yet
  end;

  perform cron.schedule(
    'nightly-coach',
    '0 13 * * *',
    $cron$
    select net.http_post(
      url := 'https://lmjlzpyqyeaeaoxdldoj.supabase.co/functions/v1/daily-coach',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer sb_publishable_UXj_qrMedOI0iRyU_rRnzA_QWd9kLsj'
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
    $cron$
  );
end
$do$;
