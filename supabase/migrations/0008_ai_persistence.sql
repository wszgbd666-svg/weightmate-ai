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
