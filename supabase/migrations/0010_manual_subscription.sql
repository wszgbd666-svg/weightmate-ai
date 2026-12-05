-- 0010 · Manual membership grants (no App Store / Play billing)
--
-- Early on there is no store billing and no developer account, so an admin flips
-- Premium by hand after the user pays out of band. This RPC is the only write
-- path: SECURITY DEFINER plus an explicit is_admin() check, because no client
-- policy may ever grant Premium.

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
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_days is null or p_days <= 0 or p_days > 3650 then
    raise exception 'invalid_days' using errcode = '22023';
  end if;

  -- Extending an active subscription starts from its current end, so renewals
  -- stack instead of truncating. Expired or missing rows start from now.
  select greatest(coalesce(period_end, now()), now())
    into v_base
    from public.subscriptions
   where user_id = p_user_id and entitlement = p_entitlement;

  if v_base is null then
    v_base := now();
  end if;

  insert into public.subscriptions (
    user_id, provider, entitlement, status, period_start, period_end, will_renew, store, updated_at
  )
  values (
    p_user_id, 'manual', p_entitlement, 'active', now(), v_base + (p_days || ' days')::interval, false, 'promo', now()
  )
  on conflict (user_id, entitlement) do update
    set provider = 'manual',
        status = 'active',
        period_start = coalesce(public.subscriptions.period_start, now()),
        period_end = v_base + (p_days || ' days')::interval,
        will_renew = false,
        store = 'promo',
        updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.admin_grant_subscription(uuid, int, text) from public;
grant execute on function public.admin_grant_subscription(uuid, int, text) to authenticated;

-- Revoke: immediately ends Premium without deleting the history row.
create or replace function public.admin_revoke_subscription(
  p_user_id uuid,
  p_entitlement text default 'premium'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.subscriptions
     set status = 'canceled',
         period_end = now(),
         will_renew = false,
         updated_at = now()
   where user_id = p_user_id
     and entitlement = p_entitlement;
end;
$$;

revoke all on function public.admin_revoke_subscription(uuid, text) from public;
grant execute on function public.admin_revoke_subscription(uuid, text) to authenticated;
