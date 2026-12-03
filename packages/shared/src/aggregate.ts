import { toISODate } from './dates';
import type {
  DailyActivity,
  DailyNutrition,
  ExerciseRecord,
  FoodRecord,
  ISODate,
  SleepRecord,
  WaterRecord,
  WeightRecord,
} from './types';
import type { TrendPoint } from './trends';
import { round } from './units';

const dayOf = (iso: string): ISODate => toISODate(new Date(iso));

export function nutritionForDay(records: FoodRecord[], date: ISODate): DailyNutrition {
  const dayRecords = records.filter((r) => dayOf(r.consumedAt) === date);
  const sum = dayRecords.reduce(
    (acc, r) => ({
      kcal: acc.kcal + r.kcal,
      proteinG: acc.proteinG + r.proteinG,
      carbsG: acc.carbsG + r.carbsG,
      fatG: acc.fatG + r.fatG,
      fiberG: acc.fiberG + r.fiberG,
    }),
    { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
  );
  return {
    date,
    kcal: Math.round(sum.kcal),
    proteinG: round(sum.proteinG, 1),
    carbsG: round(sum.carbsG, 1),
    fatG: round(sum.fatG, 1),
    fiberG: round(sum.fiberG, 1),
    entryCount: dayRecords.length,
  };
}

export function activityForDay(input: {
  date: ISODate;
  exercise: ExerciseRecord[];
  water: WaterRecord[];
  sleep: SleepRecord[];
  steps?: number | null;
}): DailyActivity {
  const { date, exercise, water, sleep, steps = null } = input;
  const exerciseDay = exercise.filter((r) => dayOf(r.startedAt) === date);
  const waterDay = water.filter((r) => dayOf(r.recordedAt) === date);
  const sleepDay = sleep.filter((r) => dayOf(r.wakeAt) === date);

  return {
    date,
    steps,
    exerciseMin: Math.round(exerciseDay.reduce((a, r) => a + r.durationMin, 0)),
    kcalBurned: Math.round(exerciseDay.reduce((a, r) => a + r.kcalBurned, 0)),
    waterMl: Math.round(waterDay.reduce((a, r) => a + r.volumeMl, 0)),
    sleepMin: sleepDay.length
      ? Math.round(sleepDay.reduce((a, r) => a + r.durationMin, 0))
      : null,
  };
}

/** One point per calendar day, keeping the last entry of that day. */
export function weightSeries(records: WeightRecord[]): TrendPoint[] {
  const byDate = new Map<ISODate, number>();
  for (const r of [...records].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt))) {
    byDate.set(dayOf(r.measuredAt), round(r.weightKg, 1));
  }
  return [...byDate.entries()]
    .map(([date, value]) => ({ date, value }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function latestWeight(records: WeightRecord[]): WeightRecord | null {
  if (records.length === 0) return null;
  return [...records].sort((a, b) => b.measuredAt.localeCompare(a.measuredAt))[0] ?? null;
}

export function previousWeight(records: WeightRecord[], current: WeightRecord): WeightRecord | null {
  const older = records
    .filter((r) => r.measuredAt < current.measuredAt)
    .sort((a, b) => b.measuredAt.localeCompare(a.measuredAt));
  return older[0] ?? null;
}

/** Distinct days that contain at least one log of any kind — the AI's data budget. */
export function activeDayCount(input: {
  weight: WeightRecord[];
  food: FoodRecord[];
  exercise: ExerciseRecord[];
}): number {
  const days = new Set<ISODate>();
  input.weight.forEach((r) => days.add(dayOf(r.measuredAt)));
  input.food.forEach((r) => days.add(dayOf(r.consumedAt)));
  input.exercise.forEach((r) => days.add(dayOf(r.startedAt)));
  return days.size;
}

export function averageOf(values: number[]): number | null {
  if (values.length === 0) return null;
  return round(values.reduce((a, b) => a + b, 0) / values.length, 1);
}

export function groupByDate<T>(items: T[], getIso: (item: T) => string): Map<ISODate, T[]> {
  const map = new Map<ISODate, T[]>();
  for (const item of items) {
    const key = dayOf(getIso(item));
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}
