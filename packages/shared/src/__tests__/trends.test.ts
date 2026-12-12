import { describe, expect, it } from './harness';
import {
  classifyChange,
  filterByRange,
  movingAverage,
  summarizeTrend,
  trendSlope,
} from '../trends';
import { nutritionForDay, weightSeries } from '../aggregate';
import type { FoodRecord, WeightRecord } from '../types';

const rec = (id: string, iso: string, weightKg: number): WeightRecord => ({
  id,
  userId: 'u1',
  measuredAt: iso,
  weightKg,
  bodyFatPct: null,
  muscleMassKg: null,
  note: null,
  source: 'manual',
  createdAt: iso,
});

describe('movingAverage', () => {
  it('leaves the average null until the window is full', () => {
    const points = [
      { date: '2026-01-01', value: 80 },
      { date: '2026-01-02', value: 81 },
    ];
    const result = movingAverage(points, 7);
    expect(result.map((p) => p.average)).toEqual([null, null]);
  });

  it('computes a trailing average once the window fills', () => {
    const points = Array.from({ length: 8 }, (_, i) => ({
      date: `2026-01-0${i + 1}`,
      value: 80 + i,
    }));
    const result = movingAverage(points, 7);
    // window 80..86 => 83
    expect(result[6]?.average).toBe(83);
    // window 81..87 => 84
    expect(result[7]?.average).toBe(84);
  });

  it('de-duplicates multiple entries on the same day, keeping the last', () => {
    const points = [
      { date: '2026-01-01', value: 80 },
      { date: '2026-01-01', value: 82 },
    ];
    expect(movingAverage(points, 7)).toHaveLength(1);
    expect(movingAverage(points, 7)[0]?.value).toBe(82);
  });

  it('sorts unsorted input before averaging', () => {
    const points = [
      { date: '2026-01-03', value: 78 },
      { date: '2026-01-01', value: 80 },
      { date: '2026-01-02', value: 79 },
    ];
    expect(movingAverage(points, 7).map((p) => p.date)).toEqual([
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
    ]);
  });
});

describe('summarizeTrend', () => {
  it('returns an empty summary for no data', () => {
    const s = summarizeTrend([]);
    expect(s).toMatchObject({ count: 0, first: null, last: null, delta: null, weeklyRate: null });
  });

  it('computes delta and weekly rate', () => {
    const s = summarizeTrend([
      { date: '2026-01-01', value: 90 },
      { date: '2026-01-15', value: 88 },
    ]);
    expect(s.delta).toBe(-2);
    expect(s.spanDays).toBe(14);
    expect(s.weeklyRate).toBe(-1);
    expect(s.min).toBe(88);
    expect(s.max).toBe(90);
  });
});

describe('trendSlope', () => {
  it('returns null for a single point', () => {
    expect(trendSlope([{ date: '2026-01-01', value: 80 }])).toBeNull();
  });
  it('recovers a linear weekly slope', () => {
    const points = Array.from({ length: 15 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      value: 90 - i * 0.1,
    }));
    expect(trendSlope(points)).toBeCloseTo(-0.7, 2);
  });
});

describe('classifyChange', () => {
  it('treats a flat week as stalled for a loss goal', () => {
    expect(classifyChange(0, 'lose')).toBe('stalled');
  });
  it('flags unsafe speed', () => {
    expect(classifyChange(-1.4, 'lose')).toBe('too_fast');
  });
  it('marks a sane rate as on track', () => {
    expect(classifyChange(-0.5, 'lose')).toBe('on_track');
    expect(classifyChange(0.2, 'gain')).toBe('on_track');
  });
  it('returns unknown without data', () => {
    expect(classifyChange(null, 'lose')).toBe('unknown');
  });
});

describe('filterByRange', () => {
  it('keeps only the last N days relative to the newest point', () => {
    const points = [
      { date: '2026-01-01', value: 1 },
      { date: '2026-01-05', value: 2 },
      { date: '2026-01-10', value: 3 },
    ];
    expect(filterByRange(points, '7d').map((p) => p.date)).toEqual(['2026-01-05', '2026-01-10']);
    expect(filterByRange(points, 'all')).toHaveLength(3);
  });
});

describe('aggregation', () => {
  const food = (id: string, iso: string, kcal: number, protein: number): FoodRecord => ({
    id,
    userId: 'u1',
    consumedAt: iso,
    mealType: 'lunch',
    name: 'test',
    quantityG: 100,
    kcal,
    proteinG: protein,
    carbsG: 0,
    fatG: 0,
    fiberG: 0,
    source: 'manual',
    confidence: null,
    note: null,
    createdAt: iso,
  });

  it('sums only the requested day', () => {
    const day = nutritionForDay(
      [food('a', '2026-01-01T12:00:00.000Z', 500, 30), food('b', '2026-01-02T12:00:00.000Z', 700, 40)],
      '2026-01-01',
    );
    expect(day).toMatchObject({ kcal: 500, proteinG: 30, entryCount: 1 });
  });

  it('returns zeros (not nulls) for a day with no entries', () => {
    expect(nutritionForDay([], '2026-01-01')).toMatchObject({ kcal: 0, entryCount: 0 });
  });

  it('collapses multiple weigh-ins per day to the last one', () => {
    // Day bucketing is local-time based (a 23:00 weigh-in belongs to that day),
    // so the fixtures use local timestamps without a Z suffix.
    const series = weightSeries([
      rec('1', '2026-01-01T07:00:00', 80),
      rec('2', '2026-01-01T20:00:00', 81),
    ]);
    expect(series).toEqual([{ date: '2026-01-01', value: 81 }]);
  });
});
