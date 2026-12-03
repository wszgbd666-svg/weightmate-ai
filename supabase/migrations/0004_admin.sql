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
