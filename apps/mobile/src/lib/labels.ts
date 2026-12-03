import type {
  ActivityLevel,
  DictKey,
  ExerciseIntensity,
  ExerciseType,
  MealType,
  SafetyFlag,
} from '@weightmate/shared';

const SAFETY_KEYS: Record<SafetyFlag, DictKey> = {
  minor: 'safety.minor',
  pregnant: 'safety.pregnant',
  underweight: 'safety.underweight',
  no_profile: 'safety.noProfile',
  extreme_bmi: 'safety.extremeBmi',
};

export const safetyKey = (flag: SafetyFlag): DictKey => SAFETY_KEYS[flag];

const MEAL_KEYS: Record<MealType, DictKey> = {
  breakfast: 'record.mealBreakfast',
  lunch: 'record.mealLunch',
  dinner: 'record.mealDinner',
  snack: 'record.mealSnack',
};

const INTENSITY_KEYS: Record<ExerciseIntensity, DictKey> = {
  low: 'intensity.low',
  moderate: 'intensity.moderate',
  high: 'intensity.high',
};

export const mealKey = (meal: MealType): DictKey => MEAL_KEYS[meal];
export const intensityKey = (intensity: ExerciseIntensity): DictKey => INTENSITY_KEYS[intensity];
export const exerciseKey = (type: ExerciseType): DictKey => `exercise.${type}`;
export const activityKey = (level: ActivityLevel): DictKey => `activity.${level}`;

export const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
export const EXERCISE_ORDER: ExerciseType[] = [
  'running',
  'walking',
  'cycling',
  'swimming',
  'strength',
  'yoga',
  'workout',
  'other',
];
