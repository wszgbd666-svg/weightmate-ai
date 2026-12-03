/**
 * WeightMate AI — shared domain model.
 * Mirrors supabase/migrations/0001_init.sql exactly. Keep in sync.
 */

export type UUID = string;
/** Calendar date, `YYYY-MM-DD` */
export type ISODate = string;
/** Timestamp, ISO-8601 with timezone */
export type ISODateTime = string;

export type Language = 'zh' | 'en';
export type UnitSystem = 'metric' | 'imperial';
export type Sex = 'female' | 'male' | 'other';

export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active';
export type GoalType = 'lose' | 'maintain' | 'gain';
export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type ExerciseType =
  | 'running'
  | 'walking'
  | 'cycling'
  | 'swimming'
  | 'strength'
  | 'yoga'
  | 'workout'
  | 'other';
export type ExerciseIntensity = 'low' | 'moderate' | 'high';

/** Provenance of a value. Never present an estimate as a measurement. */
export type DataSource = 'manual' | 'device' | 'formula' | 'ai_estimate' | 'database';

export interface Profile {
  id: UUID;
  displayName: string | null;
  sex: Sex | null;
  birthDate: ISODate | null;
  heightCm: number | null;
  unitSystem: UnitSystem;
  language: Language;
  activityLevel: ActivityLevel;
  timezone: string;
  /** Opt-in flags. All default false — health data is never shared by default. */
  cycleTrackingEnabled: boolean;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface HealthGoal {
  id: UUID;
  userId: UUID;
  type: GoalType;
  startWeightKg: number | null;
  targetWeightKg: number | null;
  targetDate: ISODate | null;
  weeklyRateKg: number | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface WeightRecord {
  id: UUID;
  userId: UUID;
  measuredAt: ISODateTime;
  weightKg: number;
  bodyFatPct: number | null;
  muscleMassKg: number | null;
  note: string | null;
  source: DataSource;
  createdAt: ISODateTime;
}

export interface BodyMeasurement {
  id: UUID;
  userId: UUID;
  measuredAt: ISODateTime;
  waistCm: number | null;
  hipCm: number | null;
  chestCm: number | null;
  bodyFatPct: number | null;
  muscleMassKg: number | null;
  bmrKcal: number | null;
  source: DataSource;
  createdAt: ISODateTime;
}

export interface FoodRecord {
  id: UUID;
  userId: UUID;
  consumedAt: ISODateTime;
  mealType: MealType;
  name: string;
  quantityG: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  source: DataSource;
  /** 0..1 — only meaningful for `ai_estimate`. Shown to the user as an error margin. */
  confidence: number | null;
  note: string | null;
  createdAt: ISODateTime;
}

export interface ExerciseRecord {
  id: UUID;
  userId: UUID;
  startedAt: ISODateTime;
  type: ExerciseType;
  durationMin: number;
  intensity: ExerciseIntensity;
  distanceKm: number | null;
  kcalBurned: number;
  note: string | null;
  source: DataSource;
  createdAt: ISODateTime;
}

export interface WaterRecord {
  id: UUID;
  userId: UUID;
  recordedAt: ISODateTime;
  volumeMl: number;
  createdAt: ISODateTime;
}

export interface SleepRecord {
  id: UUID;
  userId: UUID;
  sleepAt: ISODateTime;
  wakeAt: ISODateTime;
  durationMin: number;
  /** 1..5 self-reported quality */
  quality: number;
  note: string | null;
  createdAt: ISODateTime;
}

export interface FoodItem {
  id: UUID;
  name: string;
  nameZh: string | null;
  category: string;
  cuisine: string | null;
  /** per 100 g */
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
  fiberPer100g: number;
  region: string | null;
  brand: string | null;
  isVerified: boolean;
  source: DataSource;
}

/** Aggregated nutrition for one calendar day. Derived, never stored twice. */
export interface DailyNutrition {
  date: ISODate;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  entryCount: number;
}

export interface DailyActivity {
  date: ISODate;
  steps: number | null;
  exerciseMin: number;
  kcalBurned: number;
  waterMl: number;
  sleepMin: number | null;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: ISODateTime;
  /** Set when the message is a structured insight rather than free text. */
  kind?: 'text' | 'daily_summary' | 'plan';
}

export interface AIInsight {
  id: string;
  generatedAt: ISODateTime;
  model: string;
  summary: string;
  nutrition: string;
  activity: string;
  sleep: string;
  /** True when the AI had too little data and the user must be told so. */
  insufficientData: boolean;
}

export type EntityKind = 'weight' | 'measurement' | 'food' | 'exercise' | 'water' | 'sleep';

export interface EntityMap {
  weight: WeightRecord;
  measurement: BodyMeasurement;
  food: FoodRecord;
  exercise: ExerciseRecord;
  water: WaterRecord;
  sleep: SleepRecord;
}

export type Draft<T> = Omit<T, 'id' | 'userId' | 'createdAt'> & {
  id?: UUID;
  createdAt?: ISODateTime;
};
