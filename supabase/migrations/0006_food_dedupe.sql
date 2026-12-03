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
