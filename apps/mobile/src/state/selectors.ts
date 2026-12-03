import {
  activeDayCount,
  activityForDay,
  ageFromBirthDate,
  basalMetabolicRate,
  bmi as calcBmi,
  calorieTarget,
  goalProgress,
  latestWeight,
  macroTargets,
  movingAverage,
  nutritionForDay,
  previousWeight,
  safetyFlags,
  summarizeTrend,
  toISODate,
  totalDailyEnergyExpenditure,
  waterTargetMl,
  weightSeries,
  type GoalProgress,
  type MacroTargets,
  type SafetyFlag,
} from '@weightmate/shared';
import { useMemo } from 'react';
import { useApp } from './AppProvider';

export interface DashboardModel {
  today: string;
  latest: ReturnType<typeof latestWeight>;
  previous: ReturnType<typeof previousWeight>;
  weightDeltaKg: number | null;
  bmi: number | null;
  bmr: number | null;
  tdee: number | null;
  calorieTargetKcal: number | null;
  calorieCapped: boolean;
  macros: MacroTargets | null;
  progress: GoalProgress;
  nutrition: ReturnType<typeof nutritionForDay>;
  activity: ReturnType<typeof activityForDay>;
  waterTarget: number | null;
  series: ReturnType<typeof weightSeries>;
  averageSeries: ReturnType<typeof movingAverage>;
  trend: ReturnType<typeof summarizeTrend>;
  flags: SafetyFlag[];
  dataDays: number;
}

export function useDashboard(): DashboardModel {
  const { weight, food, exercise, water, sleep, goal, profile } = useApp();

  return useMemo(() => {
    const today = toISODate(new Date());
    const latest = latestWeight(weight);
    const previous = latest ? previousWeight(weight, latest) : null;
    const age = ageFromBirthDate(profile?.birthDate ?? null);
    const bmi = latest && profile?.heightCm ? calcBmi(latest.weightKg, profile.heightCm) : null;
    const bmr = basalMetabolicRate({
      weightKg: latest?.weightKg ?? null,
      heightCm: profile?.heightCm ?? null,
      age,
      sex: profile?.sex ?? null,
    });
    const tdee = totalDailyEnergyExpenditure(bmr, profile?.activityLevel ?? 'light');
    const target = calorieTarget({
      tdee,
      goalType: goal?.type ?? 'maintain',
      weeklyRateKg: goal?.weeklyRateKg ?? null,
      sex: profile?.sex ?? null,
    });
    const series = weightSeries(weight);

    return {
      today,
      latest,
      previous,
      weightDeltaKg:
        latest && previous ? Math.round((latest.weightKg - previous.weightKg) * 10) / 10 : null,
      bmi,
      bmr,
      tdee,
      calorieTargetKcal: target.kcal,
      calorieCapped: target.capped,
      macros: macroTargets({
        kcal: target.kcal,
        weightKg: latest?.weightKg ?? null,
        goalType: goal?.type ?? 'maintain',
      }),
      progress: goalProgress({
        startWeightKg: goal?.startWeightKg ?? null,
        currentWeightKg: latest?.weightKg ?? null,
        targetWeightKg: goal?.targetWeightKg ?? null,
      }),
      nutrition: nutritionForDay(food, today),
      activity: activityForDay({ date: today, exercise, water, sleep }),
      waterTarget: waterTargetMl(latest?.weightKg ?? null),
      series,
      averageSeries: movingAverage(series, 7),
      trend: summarizeTrend(series),
      flags: safetyFlags({ age, bmiValue: bmi }),
      dataDays: activeDayCount({ weight, food, exercise }),
    };
  }, [weight, food, exercise, water, sleep, goal, profile]);
}
