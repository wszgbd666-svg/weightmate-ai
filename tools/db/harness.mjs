/**
 * Executes the real migrations against an in-process Postgres (PGlite / WASM).
 *
 * Docker is unavailable on this host, so this is how the SQL actually gets run:
 * a genuine Postgres 15 engine, with the two Supabase-specific schemas stubbed
 * (`auth`, `storage`) to the minimum the migrations touch.
 *
 * What this proves: syntax, ordering, constraints, unique indexes, triggers,
 * plpgsql functions, transactions and RLS policies all behave as written.
 * What it does NOT prove: Supabase's own auth/storage implementation details.
 */
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIGRATIONS_DIR = resolve(process.cwd(), 'supabase/migrations');

/** The parts of Supabase's platform the migrations reference. */
const PLATFORM_STUBS = `
create schema if not exists auth;
create schema if not exists storage;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  phone text,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Mirrors Supabase: reads the sub claim of the current request's JWT.
-- Tolerates an empty string, which is how a cleared session setting arrives.
create or replace function auth.uid() returns uuid
language sql stable
as $$
  select nullif(
    nullif(nullif(current_setting('request.jwt.claims', true), ''), 'null')::jsonb ->> 'sub',
    ''
  )::uuid;
$$;

create or replace function auth.role() returns text
language sql stable
as $$
  select coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', 'anon');
$$;

create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text not null,
  owner uuid,
  created_at timestamptz not null default now()
);

create or replace function storage.foldername(name text) returns text[]
language sql immutable
as $$ select string_to_array(name, '/'); $$;

do $$ begin
  create role authenticated;
exception when duplicate_object then null; end $$;
do $$ begin
  create role anon;
exception when duplicate_object then null; end $$;
do $$ begin
  create role service_role;
exception when duplicate_object then null; end $$;
`;

/**
 * PGlite has no extension marketplace. `gen_random_uuid()` is built into Postgres
 * 13+, so dropping the CREATE EXTENSION line changes nothing functionally — it is
 * the only edit made to the migration text.
 */
function platformAdapt(sql) {
  return sql.replace(
    /create\s+extension[^;]*;/gi,
    '-- [harness] CREATE EXTENSION skipped: not available in PGlite, gen_random_uuid() is core',
  );
}

/**
 * Supabase grants table privileges to `authenticated` via default privileges.
 * PGlite has no such defaults, so replicate them after the migrations run —
 * without this, RLS tests fail with "permission denied" before reaching a policy.
 */
export async function grantSupabaseDefaults(db) {
  await db.exec(`
    grant usage on schema public, auth, storage to authenticated, anon, service_role;
    grant all on all tables in schema public to authenticated, service_role;
    grant all on all sequences in schema public to authenticated, service_role;
    grant execute on all functions in schema public to authenticated, service_role;
  `);
}

export async function createDatabase({ verbose = false } = {}) {
  const db = new PGlite();
  await db.waitReady;

  await db.exec(PLATFORM_STUBS);

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const applied = [];
  for (const file of files) {
    const sql = platformAdapt(readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8'));
    try {
      await db.exec(sql);
      applied.push({ file, ok: true });
      if (verbose) console.log(`  applied ${file}`);
    } catch (error) {
      applied.push({ file, ok: false, error: String(error.message ?? error) });
      throw new Error(`migration ${file} failed: ${error.message ?? error}`);
    }
  }

  return { db, applied };
}

/** Runs a query as a signed-in user, the way PostgREST would. */
export async function asUser(db, userId, fn) {
  await db.exec('set role authenticated;');
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ sub: userId, role: 'authenticated' }),
  ]);
  try {
    return await fn();
  } finally {
    await db.exec('reset role;');
    // Back to "no session", which is what an unauthenticated request looks like.
    await db.query(`select set_config('request.jwt.claims', '{}', false)`);
  }
}

export async function asAdmin(db, fn) {
  await db.exec('set role service_role;');
  try {
    return await fn();
  } finally {
    await db.exec('reset role;');
  }
}
