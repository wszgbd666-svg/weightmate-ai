import {
  ageFromBirthDate,
  latestWeight,
  nutritionForDay,
  toISODate,
  weightSeries,
  type ExerciseRecord,
  type FoodRecord,
  type HealthGoal,
  type Profile,
  type SleepRecord,
  type WaterRecord,
  type WeightRecord,
} from '@weightmate/shared';
import type { CoachContext } from './ai';

const dayOf = (iso: string) => toISODate(new Date(iso));

/**
 * Builds the minimum payload the model needs. Only the last 30 days are sent, and
 * no identifiers, phone numbers or free-text notes are included.
 */
export function buildCoachContext(input: {
  profile: Profile | null;
  goal: HealthGoal | null;
  weight: WeightRecord[];
  food: FoodRecord[];
  exercise: ExerciseRecord[];
  water: WaterRecord[];
  sleep: SleepRecord[];
  safetyFlags: string[];
}): CoachContext {
  const { profile, goal, weight, food, exercise, water, sleep, safetyFlags } = input;
  const series = weightSeries(weight).slice(-30);
  const latest = latestWeight(weight);

  const days: string[] = [];
  for (let i = 29; i >= 0; i -= 1) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push(toISODate(d));
  }

  const nutritionDaily = days
    .map((date) => {
      const n = nutritionForDay(food, date);
      return n.entryCount > 0
        ? { date, kcal: n.kcal, proteinG: n.proteinG, carbsG: n.carbsG, fatG: n.fatG, fiberG: n.fiberG }
        : null;
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const exerciseDaily = days
    .map((date) => {
      const rows = exercise.filter((r) => dayOf(r.startedAt) === date);
      if (rows.length === 0) return null;
      return {
        date,
        minutes: Math.round(rows.reduce((a, r) => a + r.durationMin, 0)),
        kcal: Math.round(rows.reduce((a, r) => a + r.kcalBurned, 0)),
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const waterDaily = days
    .map((date) => {
      const rows = water.filter((r) => dayOf(r.recordedAt) === date);
      if (rows.length === 0) return null;
      return { date, ml: Math.round(rows.reduce((a, r) => a + r.volumeMl, 0)) };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const sleepDaily = days
    .map((date) => {
      const rows = sleep.filter((r) => dayOf(r.wakeAt) === date);
      if (rows.length === 0) return null;
      return {
        date,
        minutes: Math.round(rows.reduce((a, r) => a + r.durationMin, 0)),
        quality: Math.round(rows.reduce((a, r) => a + r.quality, 0) / rows.length),
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  return {
    locale: profile?.language ?? 'zh',
    unitSystem: profile?.unitSystem ?? 'metric',
    profile: {
      sex: profile?.sex ?? null,
      age: ageFromBirthDate(profile?.birthDate ?? null),
      heightCm: profile?.heightCm ?? null,
      activityLevel: profile?.activityLevel ?? 'light',
    },
    goal: goal
      ? { type: goal.type, targetWeightKg: goal.targetWeightKg, weeklyRateKg: goal.weeklyRateKg }
      : null,
    latestWeightKg: latest?.weightKg ?? null,
    weights: series.map((p) => ({ date: p.date, kg: p.value })),
    nutritionDaily,
    exerciseDaily,
    waterDaily,
    sleepDaily,
    safetyFlags,
  };
}
