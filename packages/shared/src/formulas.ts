import type {
  ActivityLevel,
  ExerciseIntensity,
  ExerciseType,
  GoalType,
  ISODate,
  Sex,
} from './types';
import { round } from './units';

export const ACTIVITY_FACTORS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

/** kcal per kg of body mass change — the classic 7700 kcal approximation. */
const KCAL_PER_KG = 7700;

export function ageFromBirthDate(birthDate: ISODate | null, today: Date = new Date()): number | null {
  if (!birthDate) return null;
  const born = new Date(`${birthDate}T00:00:00Z`);
  if (Number.isNaN(born.getTime())) return null;
  let age = today.getUTCFullYear() - born.getUTCFullYear();
  const monthDiff = today.getUTCMonth() - born.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getUTCDate() < born.getUTCDate())) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

export function bmi(weightKg: number, heightCm: number): number | null {
  if (!(weightKg > 0) || !(heightCm > 0)) return null;
  const m = heightCm / 100;
  return round(weightKg / (m * m), 1);
}

export type BmiCategory = 'underweight' | 'normal' | 'overweight' | 'obese';

export function bmiCategory(value: number): BmiCategory {
  if (value < 18.5) return 'underweight';
  if (value < 25) return 'normal';
  if (value < 30) return 'overweight';
  return 'obese';
}

/**
 * Mifflin-St Jeor. Requires sex + age; returns null rather than guessing.
 */
export function basalMetabolicRate(input: {
  weightKg: number | null;
  heightCm: number | null;
  age: number | null;
  sex: Sex | null;
}): number | null {
  const { weightKg, heightCm, age, sex } = input;
  if (!weightKg || !heightCm || age === null || !sex || sex === 'other') return null;
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  return Math.round(sex === 'male' ? base + 5 : base - 161);
}

/** Katch-McArdle — more accurate when a real body-fat percentage is available. */
export function katchMcArdle(weightKg: number, bodyFatPct: number): number | null {
  if (!(weightKg > 0) || !(bodyFatPct > 0) || bodyFatPct >= 70) return null;
  const leanMass = weightKg * (1 - bodyFatPct / 100);
  return Math.round(370 + 21.6 * leanMass);
}

export function totalDailyEnergyExpenditure(bmr: number | null, level: ActivityLevel): number | null {
  if (!bmr) return null;
  return Math.round(bmr * ACTIVITY_FACTORS[level]);
}

/** Absolute floor used to block crash-diet targets. */
export function calorieFloor(sex: Sex | null): number {
  if (sex === 'male') return 1500;
  if (sex === 'female') return 1200;
  return 1300;
}

export function calorieTarget(input: {
  tdee: number | null;
  goalType: GoalType;
  weeklyRateKg: number | null;
  sex: Sex | null;
}): { kcal: number | null; capped: boolean; reason?: 'no_tdee' | 'floor' | 'max_deficit' } {
  const { tdee, goalType, weeklyRateKg, sex } = input;
  if (!tdee) return { kcal: null, capped: false, reason: 'no_tdee' };
  if (goalType === 'maintain') return { kcal: Math.round(tdee), capped: false };

  const rate = weeklyRateKg ?? (goalType === 'lose' ? -0.5 : 0.25);
  const signedRate = goalType === 'lose' ? -Math.abs(rate) : Math.abs(rate);
  const dailyDelta = (signedRate * KCAL_PER_KG) / 7;
  let target = tdee + dailyDelta;
  let capped = false;
  let reason: 'floor' | 'max_deficit' | undefined;

  // Never exceed a 25% deficit — aggressive deficits are not a supported feature.
  if (goalType === 'lose') {
    const maxDeficitTarget = tdee * 0.75;
    if (target < maxDeficitTarget) {
      target = maxDeficitTarget;
      capped = true;
      reason = 'max_deficit';
    }
  }

  const floor = calorieFloor(sex);
  if (target < floor) {
    target = floor;
    capped = true;
    reason = 'floor';
  }

  return { kcal: Math.round(target), capped, ...(reason ? { reason } : {}) };
}

export interface MacroTargets {
  proteinG: number;
  fatG: number;
  carbsG: number;
  fiberG: number;
}

export function macroTargets(input: {
  kcal: number | null;
  weightKg: number | null;
  goalType: GoalType;
}): MacroTargets | null {
  const { kcal, weightKg, goalType } = input;
  if (!kcal || !weightKg) return null;

  const proteinPerKg = goalType === 'lose' ? 1.8 : goalType === 'gain' ? 2.0 : 1.6;
  const proteinG = Math.round(weightKg * proteinPerKg);
  const fatG = Math.round(Math.max(weightKg * 0.8, (kcal * 0.25) / 9));
  const remaining = kcal - proteinG * 4 - fatG * 9;
  const carbsG = Math.max(0, Math.round(remaining / 4));
  const fiberG = Math.round((kcal / 1000) * 14);
  return { proteinG, fatG, carbsG, fiberG };
}

export function waterTargetMl(weightKg: number | null): number | null {
  if (!weightKg) return null;
  return Math.round((weightKg * 35) / 50) * 50;
}

const MET_TABLE: Record<ExerciseType, number> = {
  running: 9.8,
  walking: 3.5,
  cycling: 7.5,
  swimming: 8.0,
  strength: 5.0,
  yoga: 3.0,
  workout: 6.0,
  other: 4.5,
};

const INTENSITY_FACTOR: Record<ExerciseIntensity, number> = {
  low: 0.8,
  moderate: 1,
  high: 1.25,
};

/**
 * MET-based energy estimate. Always an estimate — callers must label it as such.
 */
export function estimateExerciseKcal(input: {
  type: ExerciseType;
  durationMin: number;
  intensity: ExerciseIntensity;
  weightKg: number | null;
}): number | null {
  const { type, durationMin, intensity, weightKg } = input;
  if (!weightKg || !(durationMin > 0)) return null;
  const met = MET_TABLE[type] * INTENSITY_FACTOR[intensity];
  return Math.round((met * weightKg * durationMin) / 60);
}

export interface GoalProgress {
  startWeightKg: number | null;
  currentWeightKg: number | null;
  targetWeightKg: number | null;
  changedKg: number | null;
  remainingKg: number | null;
  percent: number | null;
  direction: GoalType | null;
  /** True when the user is already past the target (e.g. lost more than planned). */
  exceeded: boolean;
}

export function goalProgress(input: {
  startWeightKg: number | null;
  currentWeightKg: number | null;
  targetWeightKg: number | null;
}): GoalProgress {
  const { startWeightKg, currentWeightKg, targetWeightKg } = input;
  const empty: GoalProgress = {
    startWeightKg,
    currentWeightKg,
    targetWeightKg,
    changedKg: null,
    remainingKg: null,
    percent: null,
    direction: null,
    exceeded: false,
  };
  if (startWeightKg === null || currentWeightKg === null || targetWeightKg === null) return empty;

  const total = targetWeightKg - startWeightKg;
  const done = currentWeightKg - startWeightKg;
  const direction: GoalType = total < 0 ? 'lose' : total > 0 ? 'gain' : 'maintain';
  if (direction === 'maintain') {
    return { ...empty, changedKg: round(done, 1), remainingKg: 0, percent: 100, direction, exceeded: false };
  }

  const rawPercent = (done / total) * 100;
  const exceeded = direction === 'lose' ? currentWeightKg < targetWeightKg : currentWeightKg > targetWeightKg;
  // Remaining distance is direction-aware: 85 kg → 80 kg leaves 5 kg, not 0.
  const remaining =
    direction === 'lose' ? currentWeightKg - targetWeightKg : targetWeightKg - currentWeightKg;
  return {
    startWeightKg,
    currentWeightKg,
    targetWeightKg,
    changedKg: round(done, 1),
    remainingKg: round(Math.max(0, remaining), 1),
    percent: Math.max(0, Math.min(100, Math.round(rawPercent))),
    direction,
    exceeded,
  };
}

export type SafetyFlag =
  | 'minor'
  | 'pregnant'
  | 'underweight'
  | 'no_profile'
  | 'extreme_bmi';

/**
 * Guard rails for AI advice. A flagged user must never receive an aggressive plan;
 * the UI surfaces this and the AI prompt is hardened accordingly.
 */
export function safetyFlags(input: {
  age: number | null;
  bmiValue: number | null;
  pregnant?: boolean;
  goalType?: GoalType;
}): SafetyFlag[] {
  const flags: SafetyFlag[] = [];
  if (input.age === null) flags.push('no_profile');
  if (input.age !== null && input.age < 18) flags.push('minor');
  if (input.pregnant) flags.push('pregnant');
  if (input.bmiValue !== null && input.bmiValue < 18.5) flags.push('underweight');
  if (input.bmiValue !== null && input.bmiValue >= 40) flags.push('extreme_bmi');
  return flags;
}

/** Absolute calorie delta between intake and expenditure, for a single day. */
export function energyBalance(intakeKcal: number, burnedKcal: number): number {
  return Math.round(intakeKcal - burnedKcal);
}
