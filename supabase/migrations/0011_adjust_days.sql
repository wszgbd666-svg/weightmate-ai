-- 0011 · Allow negative adjustments and expose remaining days
--
-- Support staff sometimes needs to take days back (mistyped grant, refund). The
-- same RPC now accepts negative p_days, and admin_user_list returns days_left so
-- the admin table can show "还剩 N 天" without recomputing dates in the browser.

create or replace function public.admin_grant_subscription(
  p_user_id uuid,
  p_days int,
  p_entitlement text default 'premium'
)
returns public.subscriptions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.subscriptions;
  v_base timestamptz;
  v_end timestamptz;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_days is null or p_days = 0 or abs(p_days) > 3650 then
    raise exception 'invalid_days' using errcode = '22023';
  end if;

  select coalesce(period_end, now())
    into v_base
    from public.subscriptions
   where user_id = p_user_id and entitlement = p_entitlement;

  if v_base is null then
    v_base := now();
  end if;

  -- Adding starts from max(end, now) so an expired subscription cannot go
  -- backwards; subtracting always starts from the stored end.
  if p_days > 0 then
    v_base := greatest(v_base, now());
  end if;

  v_end := v_base + (p_days || ' days')::interval;

  insert into public.subscriptions (
    user_id, provider, entitlement, status, period_start, period_end, will_renew, store, updated_at
  )
  values (
    p_user_id, 'manual', p_entitlement,
    (case when v_end > now() then 'active' else 'canceled' end)::public.subscription_status_t,
    now(), v_end, false, 'promo', now()
  )
  on conflict (user_id, entitlement) do update
    set provider = 'manual',
        status = (case when v_end > now() then 'active' else 'canceled' end)::public.subscription_status_t,
        period_start = coalesce(public.subscriptions.period_start, now()),
        period_end = v_end,
        will_renew = false,
        store = 'promo',
        updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

-- admin_user_list gains days_left, which changes the OUT row type — Postgres
-- requires a drop before the signature can change.
drop function if exists public.admin_user_list(text, int, int);

create or replace function public.admin_user_list(
  search text default null,
  lim int default 25,
  off int default 0
)
returns table (
  id uuid,
  display_name text,
  created_at timestamptz,
  last_weight_at timestamptz,
  weight_records bigint,
  subscription_status text,
  period_end timestamptz,
  days_left int,
  ai_calls bigint
)
language plpgsql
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
    case
      when s.period_end is null then 0
      when s.period_end <= now() then 0
      else ceil(extract(epoch from (s.period_end - now())) / 86400)::int
    end as days_left,
    (select count(*) from public.ai_usage_logs a where a.user_id = u.id) as ai_calls
  from auth.users u
  left join public.user_profiles p on p.id = u.id
  left join public.subscriptions s on s.user_id = u.id and s.entitlement = 'premium'
  where search is null
     or search = ''
     or p.display_name ilike '%' || search || '%'
     or u.id::text ilike search || '%'
  order by u.created_at desc
  limit lim offset off;
end;
$$;

revoke all on function public.admin_user_list(text, int, int) from public;
grant execute on function public.admin_user_list(text, int, int) to authenticated;
