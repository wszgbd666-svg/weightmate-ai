/**
 * Privacy switch behaviour: when AI data sharing is off, nothing about the user's
 * records may reach the model — regardless of what the screens pass in.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCoachContext } from '../coachContext';
import type { Profile, WeightRecord } from '@weightmate/shared';

const profile: Profile = {
  id: 'u1',
  displayName: 'A',
  sex: 'female',
  birthDate: '1995-04-01',
  heightCm: 165,
  unitSystem: 'metric',
  language: 'zh',
  activityLevel: 'light',
  timezone: 'Asia/Shanghai',
  cycleTrackingEnabled: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const weight: WeightRecord[] = [
  {
    id: 'w1',
    userId: 'u1',
    measuredAt: new Date().toISOString(),
    weightKg: 72.4,
    bodyFatPct: 28,
    muscleMassKg: 26,
    note: 'private note',
    source: 'manual',
    createdAt: new Date().toISOString(),
  },
];

const base = {
  profile,
  goal: null,
  weight,
  food: [
    {
      id: 'f1',
      userId: 'u1',
      consumedAt: new Date().toISOString(),
      mealType: 'lunch' as const,
      name: 'Rice',
      quantityG: 200,
      kcal: 300,
      proteinG: 6,
      carbsG: 60,
      fatG: 2,
      fiberG: 1,
      source: 'manual' as const,
      confidence: null,
      note: null,
      createdAt: new Date().toISOString(),
    },
  ],
  exercise: [],
  water: [
    {
      id: 'wa1',
      userId: 'u1',
      recordedAt: new Date().toISOString(),
      volumeMl: 250,
      createdAt: new Date().toISOString(),
    },
  ],
  sleep: [],
  safetyFlags: [],
};

describe('buildCoachContext — data sharing enabled', () => {
  it('includes the records', () => {
    const ctx = buildCoachContext({ ...base, aiDataSharing: true });
    assert.equal(ctx.dataSharing, 'enabled');
    assert.equal(ctx.weights.length, 1);
    assert.equal(ctx.latestWeightKg, 72.4);
    assert.ok(ctx.nutritionDaily.some((d) => d.kcal > 0));
    assert.ok(ctx.waterDaily.some((d) => d.ml > 0));
  });

  it('defaults to enabled when the flag is omitted', () => {
    const ctx = buildCoachContext(base);
    assert.equal(ctx.dataSharing, 'enabled');
    assert.equal(ctx.weights.length, 1);
  });

  it('never sends the free-text note', () => {
    const ctx = buildCoachContext({ ...base, aiDataSharing: true });
    assert.ok(!JSON.stringify(ctx).includes('private note'));
  });
});

describe('buildCoachContext — data sharing disabled', () => {
  const ctx = buildCoachContext({ ...base, aiDataSharing: false });

  it('marks the context as disabled', () => {
    assert.equal(ctx.dataSharing, 'disabled');
  });

  it('empties every record array', () => {
    assert.deepEqual(ctx.weights, []);
    assert.deepEqual(ctx.waterDaily, []);
    assert.deepEqual(ctx.sleepDaily, []);
    assert.deepEqual(ctx.exerciseDaily, []);
    assert.ok(
      ctx.nutritionDaily.every((d) => d.kcal === 0 && d.proteinG === 0),
      'nutrition must be zeroed, not merely omitted',
    );
  });

  it('reports no latest weight', () => {
    assert.equal(ctx.latestWeightKg, null);
  });

  it('leaks no personal value anywhere in the payload', () => {
    const serialized = JSON.stringify(ctx);
    for (const secret of ['72.4', 'private note', 'Rice', '28']) {
      assert.ok(!serialized.includes(secret), `payload leaked "${secret}"`);
    }
  });

  it('keeps non-identifying profile fields for general advice', () => {
    // Age/height/sex are needed to answer safely (e.g. calorie floors) and are
    // not records; they stay.
    assert.equal(ctx.profile.heightCm, 165);
    assert.equal(typeof ctx.profile.age, 'number');
  });
});
