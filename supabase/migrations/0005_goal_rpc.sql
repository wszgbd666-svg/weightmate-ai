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
