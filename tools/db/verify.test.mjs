/**
 * Database verification suite (RLS, constraints, transactions, migrations).
 *
 * Runs against a real Postgres 15 engine (PGlite / WASM) with the Supabase
 * platform schemas stubbed. This is the suite that Docker would have run.
 *
 *   node --test tools/db/verify.test.mjs
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { asAdmin, asUser, createDatabase, grantSupabaseDefaults } from './harness.mjs';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const ADMIN = '33333333-3333-4333-8333-333333333333';

let db;

async function createUser(id, email) {
  await db.query('insert into auth.users (id, email) values ($1, $2) on conflict (id) do nothing', [
    id,
    email,
  ]);
}

before(async () => {
  const created = await createDatabase();
  db = created.db;
  await grantSupabaseDefaults(db);
  await createUser(USER_A, 'a@example.com');
  await createUser(USER_B, 'b@example.com');
  await createUser(ADMIN, 'admin@example.com');
  await db.query('insert into public.admin_users (user_id, role) values ($1, $2)', [ADMIN, 'admin']);
});

after(async () => {
  await db?.close();
});

describe('migrations', () => {
  it('applies every migration file in order without error', async () => {
    const { rows } = await db.query(
      `select count(*)::int as n from information_schema.tables
       where table_schema = 'public' and table_type = 'BASE TABLE'`,
    );
    assert.ok(rows[0].n >= 20, `expected >= 20 public tables, got ${rows[0].n}`);
  });

  it('creates the tables the app depends on', async () => {
    const expected = [
      'user_profiles',
      'health_goals',
      'weight_records',
      'body_measurements',
      'food_records',
      'food_database',
      'exercise_records',
      'water_records',
      'sleep_records',
      'cycle_records',
      'nutrition_records',
      'ai_conversations',
      'ai_reports',
      'ai_usage_logs',
      'ai_daily_insights',
      'subscriptions',
      'admin_users',
      'audit_logs',
    ];
    const { rows } = await db.query(
      `select table_name from information_schema.tables where table_schema = 'public'`,
    );
    const names = new Set(rows.map((r) => r.table_name));
    for (const table of expected) assert.ok(names.has(table), `missing table ${table}`);
  });

  it('enables row level security on every user table', async () => {
    const { rows } = await db.query(
      `select c.relname, c.relrowsecurity
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'`,
    );
    const unprotected = rows.filter((r) => !r.relrowsecurity).map((r) => r.relname);
    assert.deepEqual(unprotected, [], `tables without RLS: ${unprotected.join(', ')}`);
  });
});

describe('food seed (Bug 4)', () => {
  it('seeds 50 verified items with a stable external_id', async () => {
    const { rows } = await db.query(
      `select count(*)::int as n, count(external_id)::int as with_id
         from public.food_database where is_verified and not is_user_created`,
    );
    assert.equal(rows[0].n, 50);
    assert.equal(rows[0].with_id, 50, 'every seeded row must have an external_id');
  });

  it('re-running the seed does not duplicate rows', async () => {
    const before = await db.query('select count(*)::int as n from public.food_database');
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/0007_seed_food_upsert.sql'),
      'utf8',
    );
    await db.exec(sql);
    const after = await db.query('select count(*)::int as n from public.food_database');
    assert.equal(after.rows[0].n, before.rows[0].n, 'seed must be idempotent');
  });

  it('rejects a duplicate external_id', async () => {
    const { rows } = await db.query('select external_id from public.food_database limit 1');
    await assert.rejects(
      () =>
        db.query(
          `insert into public.food_database (external_id, name, kcal_per_100g, is_verified)
           values ($1, 'Duplicate probe', 100, true)`,
          [rows[0].external_id],
        ),
      /duplicate key|unique/i,
    );
  });

  it('allows several user-created rows with a NULL external_id', async () => {
    const insert = () =>
      db.query(
        `insert into public.food_database (name, kcal_per_100g, is_user_created, created_by)
         values ('My smoothie', 120, true, $1)`,
        [USER_A],
      );
    await insert();
    await insert(); // must not violate the unique index
    const { rows } = await db.query(
      `select count(*)::int as n from public.food_database where name = 'My smoothie'`,
    );
    assert.equal(rows[0].n, 2);
  });
});

describe('row level security', () => {
  it('keeps weight records private to their owner', async () => {
    await asUser(db, USER_A, () =>
      db.query(
        `insert into public.weight_records (user_id, measured_at, weight_kg)
         values ($1, now(), 80)`,
        [USER_A],
      ),
    );
    await asUser(db, USER_B, () =>
      db.query(
        `insert into public.weight_records (user_id, measured_at, weight_kg)
         values ($1, now(), 70)`,
        [USER_B],
      ),
    );

    const aRows = await asUser(db, USER_A, () => db.query('select user_id from public.weight_records'));
    assert.ok(aRows.rows.length > 0, 'A should see their own row');
    assert.ok(
      aRows.rows.every((r) => r.user_id === USER_A),
      'A must never see B rows',
    );

    const bRows = await asUser(db, USER_B, () => db.query('select user_id from public.weight_records'));
    assert.ok(bRows.rows.every((r) => r.user_id === USER_B));
  });

  it('blocks writing a row that belongs to someone else', async () => {
    await assert.rejects(
      () =>
        asUser(db, USER_A, () =>
          db.query(
            `insert into public.weight_records (user_id, measured_at, weight_kg)
             values ($1, now(), 99)`,
            [USER_B],
          ),
        ),
      /row-level security|violates/i,
    );
  });

  it('blocks updating another user row', async () => {
    const { rows } = await db.query(
      'select id from public.weight_records where user_id = $1 limit 1',
      [USER_B],
    );
    const result = await asUser(db, USER_A, () =>
      db.query('update public.weight_records set weight_kg = 1 where id = $1 returning id', [
        rows[0].id,
      ]),
    );
    assert.equal(result.rows.length, 0, 'A must not be able to update B row');
  });

  it('blocks deleting another user row', async () => {
    const { rows } = await db.query(
      'select id from public.weight_records where user_id = $1 limit 1',
      [USER_B],
    );
    await asUser(db, USER_A, () =>
      db.query('delete from public.weight_records where id = $1', [rows[0].id]),
    );
    const still = await db.query('select id from public.weight_records where id = $1', [
      rows[0].id,
    ]);
    assert.equal(still.rows.length, 1, 'B row must survive A delete attempt');
  });

  it('hides cycle records until the user opts in', async () => {
    await asUser(db, USER_A, () =>
      db.query(
        `insert into public.user_profiles (id, cycle_tracking_enabled) values ($1, false)
         on conflict (id) do update set cycle_tracking_enabled = false`,
        [USER_A],
      ),
    );

    // Insert is refused while the opt-in is off.
    await assert.rejects(
      () =>
        asUser(db, USER_A, () =>
          db.query(
            `insert into public.cycle_records (user_id, started_on) values ($1, current_date)`,
            [USER_A],
          ),
        ),
      /row-level security|violates/i,
    );

    // After opting in it works, and the row is readable.
    await asUser(db, USER_A, () =>
      db.query('update public.user_profiles set cycle_tracking_enabled = true where id = $1', [
        USER_A,
      ]),
    );
    await asUser(db, USER_A, () =>
      db.query(
        `insert into public.cycle_records (user_id, started_on) values ($1, current_date)`,
        [USER_A],
      ),
    );
    const visible = await asUser(db, USER_A, () =>
      db.query('select id from public.cycle_records'),
    );
    assert.equal(visible.rows.length, 1);

    // Turning it back off hides it again.
    await asUser(db, USER_A, () =>
      db.query('update public.user_profiles set cycle_tracking_enabled = false where id = $1', [
        USER_A,
      ]),
    );
    const hidden = await asUser(db, USER_A, () => db.query('select id from public.cycle_records'));
    assert.equal(hidden.rows.length, 0);
  });

  it('keeps subscriptions read-only for clients', async () => {
    await assert.rejects(
      () =>
        asUser(db, USER_A, () =>
          db.query(
            `insert into public.subscriptions (user_id, entitlement, status)
             values ($1, 'premium', 'active')`,
            [USER_A],
          ),
        ),
      /row-level security|permission denied|violates/i,
    );
  });

  it('exposes curated foods but hides other users private foods', async () => {
    const curated = await asUser(db, USER_A, () =>
      db.query('select id from public.food_database where is_verified limit 1'),
    );
    assert.equal(curated.rows.length, 1, 'curated foods are readable');

    const privateFood = await db.query(
      `insert into public.food_database (name, kcal_per_100g, is_user_created, created_by)
       values ('B secret snack', 200, true, $1) returning id`,
      [USER_B],
    );
    const seen = await asUser(db, USER_A, () =>
      db.query('select id from public.food_database where id = $1', [privateFood.rows[0].id]),
    );
    assert.equal(seen.rows.length, 0, 'A must not see B private food');
  });
});

describe('set_active_goal transaction (Bug 3)', () => {
  it('switches goals atomically and leaves exactly one active', async () => {
    const first = await asUser(db, USER_A, () =>
      db.query(
        `select * from public.set_active_goal('lose', 90, 80, null, -0.5)`,
      ),
    );
    assert.equal(first.rows.length, 1);
    assert.equal(Number(first.rows[0].target_weight_kg), 80);
    assert.equal(first.rows[0].is_active, true);

    const second = await asUser(db, USER_A, () =>
      db.query(`select * from public.set_active_goal('lose', 88, 78, null, -0.5)`),
    );
    assert.equal(Number(second.rows[0].target_weight_kg), 78);

    const active = await asUser(db, USER_A, () =>
      db.query('select id, target_weight_kg from public.health_goals where is_active'),
    );
    assert.equal(active.rows.length, 1, 'exactly one active goal per user');
    assert.equal(active.rows[0].id, second.rows[0].id);
  });

  it('the partial unique index rejects a second active goal', async () => {
    await assert.rejects(
      () =>
        db.query(
          `insert into public.health_goals (user_id, type, is_active) values ($1, 'lose', true)`,
          [USER_A],
        ),
      /duplicate key|unique/i,
    );
  });

  it('refuses to run without an authenticated caller', async () => {
    await assert.rejects(
      () => db.query(`select * from public.set_active_goal('lose', 90, 80, null, -0.5)`),
      /unauthorized/i,
    );
  });
});

describe('admin surface', () => {
  it('rejects admin RPCs for non-admins', async () => {
    await assert.rejects(
      () => asUser(db, USER_A, () => db.query('select public.admin_overview()')),
      /forbidden/i,
    );
  });

  it('serves the overview to an admin', async () => {
    const { rows } = await asUser(db, ADMIN, () => db.query('select public.admin_overview() as data'));
    const data = rows[0].data;
    assert.ok(typeof data.total_users === 'number');
    assert.ok(data.total_users >= 3);
  });

  it('only exposes user ids to admins through the RPC', async () => {
    await assert.rejects(
      () => asUser(db, USER_A, () => db.query('select * from public.admin_user_list(null, 10, 0)')),
      /forbidden/i,
    );
  });
});

describe('triggers and constraints', () => {
  it('bumps updated_at on update', async () => {
    await asUser(db, USER_A, () =>
      db.query(
        `insert into public.user_profiles (id, display_name) values ($1, 'A')
         on conflict (id) do nothing`,
        [USER_A],
      ),
    );
    const before = await db.query('select updated_at from public.user_profiles where id = $1', [
      USER_A,
    ]);
    await new Promise((r) => setTimeout(r, 20));
    await asUser(db, USER_A, () =>
      db.query(`update public.user_profiles set display_name = 'A2' where id = $1`, [USER_A]),
    );
    const after = await db.query('select updated_at from public.user_profiles where id = $1', [
      USER_A,
    ]);
    assert.ok(
      new Date(after.rows[0].updated_at) > new Date(before.rows[0].updated_at),
      'updated_at must advance',
    );
  });

  it('rejects a negative water volume', async () => {
    await assert.rejects(
      () =>
        asUser(db, USER_A, () =>
          db.query(
            `insert into public.water_records (user_id, recorded_at, volume_ml) values ($1, now(), -100)`,
            [USER_A],
          ),
        ),
      /violates check constraint/i,
    );
  });

  it('rejects a sleep row that wakes before it sleeps', async () => {
    await assert.rejects(
      () =>
        asUser(db, USER_A, () =>
          db.query(
            `insert into public.sleep_records (user_id, sleep_at, wake_at, duration_min, quality)
             values ($1, now(), now() - interval '1 hour', 60, 3)`,
            [USER_A],
          ),
        ),
      /violates check constraint/i,
    );
  });

  it('enforces one daily insight per user per day', async () => {
    await asUser(db, USER_A, () =>
      db.query(
        `insert into public.ai_daily_insights (user_id, day, content) values ($1, current_date, 'first')`,
        [USER_A],
      ),
    );
    await assert.rejects(
      () =>
        asUser(db, USER_A, () =>
          db.query(
            `insert into public.ai_daily_insights (user_id, day, content) values ($1, current_date, 'second')`,
            [USER_A],
          ),
        ),
      /duplicate key|unique/i,
    );
  });

  it('cascades account deletion to all health data', async () => {
    const victim = '44444444-4444-4444-8444-444444444444';
    await createUser(victim, 'victim@example.com');
    await asUser(db, victim, () =>
      db.query(
        `insert into public.weight_records (user_id, measured_at, weight_kg) values ($1, now(), 75)`,
        [victim],
      ),
    );
    await db.query('delete from auth.users where id = $1', [victim]);
    const left = await db.query('select count(*)::int as n from public.weight_records where user_id = $1', [
      victim,
    ]);
    assert.equal(left.rows[0].n, 0, 'health rows must cascade with the account');
  });
});
