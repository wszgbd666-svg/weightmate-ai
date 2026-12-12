/**
 * Repository Contract Tests (Bug 1 + Bug 2).
 *
 * The same behavioural suite runs against both implementations. If local mode and
 * cloud mode ever diverge again — ordering, partial updates, null semantics — one
 * of these assertions fails.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { HealthRepository } from '../repository';
import { LocalRepository } from '../localRepository';
import { SupabaseRepository } from '../supabaseRepository';
import { FakeSupabaseClient, MemoryStore } from './fakeSupabase';

interface Harness {
  repo: HealthRepository;
  client: FakeSupabaseClient | null;
}

const implementations: { name: string; make: () => Harness }[] = [
  {
    name: 'LocalRepository',
    make: () => ({ repo: new LocalRepository('u1', new MemoryStore()), client: null }),
  },
  {
    name: 'SupabaseRepository',
    make: () => {
      const client = new FakeSupabaseClient();
      const repo = new SupabaseRepository(client as unknown as SupabaseClient, 'u1');
      return { repo, client };
    },
  },
];

const weightDraft = (
  measuredAt: string,
  weightKg: number,
  extra: { createdAt?: string; muscleMassKg?: number | null; bodyFatPct?: number | null } = {},
) => ({
  measuredAt,
  weightKg,
  bodyFatPct: extra.bodyFatPct ?? null,
  muscleMassKg: extra.muscleMassKg ?? null,
  note: null,
  source: 'manual' as const,
  ...(extra.createdAt ? { createdAt: extra.createdAt } : {}),
});

for (const { name, make } of implementations) {
  describe(`contract: ${name}`, () => {
    it('list() returns newest-first by primary timestamp', async () => {
      const { repo } = make();
      await repo.insert('weight', weightDraft('2026-01-01T07:00:00.000Z', 80));
      await repo.insert('weight', weightDraft('2026-01-03T07:00:00.000Z', 79));
      await repo.insert('weight', weightDraft('2026-01-02T07:00:00.000Z', 79.5));

      const rows = await repo.list('weight');
      assert.deepEqual(
        rows.map((r) => r.weightKg),
        [79, 79.5, 80],
      );
    });

    it('list() breaks timestamp ties with createdAt, then id', async () => {
      const { repo } = make();
      const at = '2026-02-01T07:00:00.000Z';
      await repo.insert('weight', weightDraft(at, 80, { createdAt: '2026-02-01T07:00:01.000Z' }));
      await repo.insert('weight', weightDraft(at, 81, { createdAt: '2026-02-01T07:00:02.000Z' }));

      const rows = await repo.list('weight');
      assert.deepEqual(
        rows.map((r) => r.weightKg),
        [81, 80],
      );
    });

    it('update() only writes the fields it was given (Bug 1)', async () => {
      const { repo } = make();
      const inserted = await repo.insert('weight', {
        ...weightDraft('2026-03-01T07:00:00.000Z', 82, { muscleMassKg: 33.5, bodyFatPct: 22 }),
      });

      const updated = await repo.update('weight', inserted.id, { weightKg: 81.4 });

      assert.equal(updated.weightKg, 81.4);
      assert.equal(updated.muscleMassKg, 33.5, 'muscle mass must survive a weight-only edit');
      assert.equal(updated.bodyFatPct, 22, 'body fat must survive a weight-only edit');
      assert.equal(updated.measuredAt, '2026-03-01T07:00:00.000Z');
    });

    it('update() with explicit null clears only that field', async () => {
      const { repo } = make();
      const inserted = await repo.insert(
        'weight',
        weightDraft('2026-03-02T07:00:00.000Z', 82, { muscleMassKg: 33.5, bodyFatPct: 22 }),
      );

      const updated = await repo.update('weight', inserted.id, { muscleMassKg: null });

      assert.equal(updated.muscleMassKg, null);
      assert.equal(updated.bodyFatPct, 22);
      assert.equal(updated.weightKg, 82);
    });

    it('update() ignores undefined fields instead of nulling them', async () => {
      const { repo } = make();
      const inserted = await repo.insert(
        'weight',
        weightDraft('2026-03-03T07:00:00.000Z', 82, { muscleMassKg: 33.5 }),
      );

      const updated = await repo.update('weight', inserted.id, {
        weightKg: 82.5,
        muscleMassKg: undefined,
      });

      assert.equal(updated.muscleMassKg, 33.5);
    });

    it('update() on food preserves untouched macros', async () => {
      const { repo } = make();
      const inserted = await repo.insert('food', {
        consumedAt: '2026-03-04T12:00:00.000Z',
        mealType: 'lunch',
        name: 'Rice bowl',
        quantityG: 300,
        kcal: 420,
        proteinG: 12,
        carbsG: 78,
        fatG: 4,
        fiberG: 3,
        source: 'manual',
        confidence: null,
        note: null,
      });

      const updated = await repo.update('food', inserted.id, { kcal: 450 });

      assert.equal(updated.kcal, 450);
      assert.equal(updated.proteinG, 12);
      assert.equal(updated.carbsG, 78);
      assert.equal(updated.name, 'Rice bowl');
    });

    it('remove() deletes the row and leaves siblings intact', async () => {
      const { repo } = make();
      const a = await repo.insert('weight', weightDraft('2026-04-01T07:00:00.000Z', 80));
      const b = await repo.insert('weight', weightDraft('2026-04-02T07:00:00.000Z', 79));

      await repo.remove('weight', a.id);

      const rows = await repo.list('weight');
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.id, b.id);
    });

    it('round-trips every entity kind', async () => {
      const { repo } = make();
      await repo.insert('measurement', {
        measuredAt: '2026-05-01T07:00:00.000Z',
        waistCm: 80,
        hipCm: 95,
        chestCm: 100,
        bodyFatPct: 20,
        muscleMassKg: 34,
        bmrKcal: 1700,
        source: 'formula',
      });
      await repo.insert('exercise', {
        startedAt: '2026-05-01T18:00:00.000Z',
        type: 'running',
        durationMin: 30,
        intensity: 'moderate',
        distanceKm: 5,
        kcalBurned: 320,
        note: null,
        source: 'formula',
      });
      await repo.insert('water', { recordedAt: '2026-05-01T09:00:00.000Z', volumeMl: 250 });
      await repo.insert('sleep', {
        sleepAt: '2026-05-01T23:00:00.000Z',
        wakeAt: '2026-05-02T07:00:00.000Z',
        durationMin: 480,
        quality: 4,
        note: null,
      });

      assert.equal((await repo.list('measurement')).length, 1);
      assert.equal((await repo.list('exercise')).length, 1);
      assert.equal((await repo.list('water')).length, 1);
      assert.equal((await repo.list('sleep')).length, 1);
    });

    it('daily insight is cached per day and upserts instead of duplicating', async () => {
      const { repo } = make();

      assert.equal(await repo.loadDailyInsight('2026-06-01'), null);

      await repo.saveDailyInsight({ day: '2026-06-01', content: 'first', model: 'm1' });
      const second = await repo.saveDailyInsight({
        day: '2026-06-01',
        content: 'second',
        model: 'm2',
      });

      const cached = await repo.loadDailyInsight('2026-06-01');
      assert.equal(cached?.content, 'second');
      assert.equal(cached?.model, 'm2');
      assert.equal(cached?.day, '2026-06-01');
      assert.ok(second.generatedAt.length > 0);

      // A different day is a different row.
      await repo.saveDailyInsight({ day: '2026-06-02', content: 'tomorrow', model: 'm1' });
      assert.equal((await repo.loadDailyInsight('2026-06-02'))?.content, 'tomorrow');
      assert.equal((await repo.loadDailyInsight('2026-06-01'))?.content, 'second');
    });

    it('chat history round-trips and keeps the last 40 turns', async () => {
      const { repo } = make();
      assert.deepEqual(await repo.loadChatHistory(), []);

      const messages = Array.from({ length: 50 }, (_, i) => ({
        id: `m-${i}`,
        role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: `message ${i}`,
        createdAt: `2026-06-01T10:00:${`${i}`.padStart(2, '0')}.000Z`,
        kind: 'text' as const,
      }));

      await repo.saveChatHistory(messages);
      const loaded = await repo.loadChatHistory();

      assert.equal(loaded.length, 40);
      assert.equal(loaded[loaded.length - 1]?.content, 'message 49');
      assert.ok(loaded.every((m) => m.content.length > 0));
    });

    it('list() pages through more rows than a single request returns (N7)', async () => {
      const { repo } = make();
      // 520 records > the 500-row page size, so a naive single query would truncate.
      for (let i = 0; i < 520; i += 1) {
        const day = new Date(Date.UTC(2025, 0, 1 + i)).toISOString();
        await repo.insert('water', { recordedAt: day, volumeMl: 200 });
      }

      const rows = await repo.list('water');
      assert.equal(rows.length, 520);
      // Still newest-first across the page boundary.
      assert.ok(rows[0]!.recordedAt > rows[rows.length - 1]!.recordedAt);
    });

    it('preferences default to sharing on and round-trip a change', async () => {
      const { repo } = make();

      assert.deepEqual(await repo.loadPreferences(), { aiDataSharing: true });

      const saved = await repo.savePreferences({ aiDataSharing: false });
      assert.equal(saved.aiDataSharing, false);
      assert.equal((await repo.loadPreferences()).aiDataSharing, false);

      // Partial patch keeps the untouched keys.
      const again = await repo.savePreferences({});
      assert.equal(again.aiDataSharing, false);
    });

    it('subscription defaults to not premium', async () => {
      const { repo } = make();
      const state = await repo.loadSubscription();
      assert.equal(typeof state.isPremium, 'boolean');
      // Local mode is a full-featured trial; Supabase mode must fail closed.
      if (repo.mode === 'supabase') {
        assert.equal(state.isPremium, false);
      }
    });

    it('saveGoal() leaves exactly one active goal', async () => {
      const { repo, client } = make();
      await repo.saveGoal({
        type: 'lose',
        startWeightKg: 90,
        targetWeightKg: 80,
        targetDate: null,
        weeklyRateKg: -0.5,
      });
      const second = await repo.saveGoal({
        type: 'lose',
        startWeightKg: 88,
        targetWeightKg: 78,
        targetDate: null,
        weeklyRateKg: -0.5,
      });

      const active = await repo.loadGoal();
      assert.equal(active?.id, second.id);
      assert.equal(active?.targetWeightKg, 78);

      if (client) {
        // One round-trip, one transaction — no client-side deactivate step.
        assert.equal(client.rpcCalls.length, 2);
        assert.equal(client.rpcCalls[0]?.name, 'set_active_goal');
        const goals = client.table('health_goals');
        assert.equal(goals.filter((g) => g.is_active === true).length, 1);
      }
    });
  });
}
