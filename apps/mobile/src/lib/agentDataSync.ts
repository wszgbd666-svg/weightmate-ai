/**
 * Bidirectional sync between the app's local repository and the WeightMate AI
 * agent account (the same account used by the web page).
 *
 * One call pushes all local food / weight / exercise records (keyed by the
 * record UUID = server `client_id`), pending delete tombstones and the profile
 * / goal documents, then merges the server's authoritative lists back into the
 * local repository so records created on the web show up here too.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  Draft,
  ExerciseRecord,
  ExerciseType,
  FoodRecord,
  HealthGoal,
  MealType,
  Profile,
  WeightRecord,
} from '@weightmate/shared';
import type { GoalInput, HealthRepository, ProfilePatch } from '../data/repository';
import { getAgentAuth } from './agent';

const TOMBSTONE_KEY = 'wm.agent.tombstones.v1';

type ServerKind = 'meal' | 'weight' | 'exercise';

interface Tombstone {
  kind: ServerKind;
  clientId: string;
  at: number;
}

export interface SyncResult {
  ok: boolean;
  skipped?: boolean;
  pushed?: number;
  pulled?: number;
  error?: string;
}

interface ServerMeal {
  client_id?: string;
  food_name: string;
  kcal: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
  meal_type?: string;
  source?: string;
  eaten_at?: string | null;
  created_at?: string | null;
}

interface ServerWeight {
  client_id?: string;
  weight_kg: number;
  note?: string;
  measured_at?: string | null;
  created_at?: string | null;
}

interface ServerExercise {
  client_id?: string;
  activity: string;
  duration_min: number;
  intensity?: string;
  kcal_burned?: number;
  note?: string;
  started_at?: string | null;
  created_at?: string | null;
}

interface ServerSync {
  meals?: ServerMeal[];
  weights?: ServerWeight[];
  exercises?: ServerExercise[];
  profile?: Record<string, unknown> | null;
  goal?: Record<string, unknown> | null;
}

const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const EXERCISE_TYPES: ExerciseType[] = [
  'running',
  'walking',
  'cycling',
  'swimming',
  'strength',
  'yoga',
  'workout',
  'other',
];

function isMealType(value: unknown): value is MealType {
  return typeof value === 'string' && (MEAL_TYPES as string[]).includes(value);
}

function toExerciseType(value: string): ExerciseType {
  return (EXERCISE_TYPES as string[]).includes(value) ? (value as ExerciseType) : 'other';
}

function isoOrNow(value: string | null | undefined): string {
  if (!value) return new Date().toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

// ------------------------------------------------------------- tombstones

export async function addSyncTombstone(kind: 'food' | 'weight' | 'exercise', id: string): Promise<void> {
  if (!id || id.startsWith('local-')) return;
  const serverKind: ServerKind = kind === 'food' ? 'meal' : kind;
  try {
    const raw = await AsyncStorage.getItem(TOMBSTONE_KEY);
    const list = raw ? (JSON.parse(raw) as Tombstone[]) : [];
    if (!Array.isArray(list) || !list.some((t) => t.kind === serverKind && t.clientId === id)) {
      const next = (Array.isArray(list) ? list : []).concat({ kind: serverKind, clientId: id, at: Date.now() });
      await AsyncStorage.setItem(TOMBSTONE_KEY, JSON.stringify(next.slice(-500)));
    }
  } catch {
    /* tombstones are best-effort */
  }
}

async function readTombstones(): Promise<Tombstone[]> {
  try {
    const raw = await AsyncStorage.getItem(TOMBSTONE_KEY);
    const data = raw ? (JSON.parse(raw) as Tombstone[]) : [];
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function clearSyncTombstones(): Promise<void> {
  try {
    await AsyncStorage.removeItem(TOMBSTONE_KEY);
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------- server -> app mapping

function mealDraft(row: ServerMeal): Draft<FoodRecord> | null {
  if (!row.client_id) return null;
  return {
    id: row.client_id,
    consumedAt: isoOrNow(row.eaten_at || row.created_at),
    mealType: isMealType(row.meal_type) ? row.meal_type : 'snack',
    name: row.food_name,
    quantityG: 100,
    kcal: Number.isFinite(row.kcal) ? row.kcal : 0,
    proteinG: Number(row.protein_g) || 0,
    carbsG: Number(row.carbs_g) || 0,
    fatG: Number(row.fat_g) || 0,
    fiberG: 0,
    source: row.source === 'vision' ? 'ai_estimate' : 'manual',
    confidence: null,
    note: null,
    createdAt: isoOrNow(row.created_at),
  };
}

function weightDraft(row: ServerWeight): Draft<WeightRecord> | null {
  const kg = Number(row.weight_kg);
  if (!row.client_id || !Number.isFinite(kg) || kg <= 20 || kg >= 400) return null;
  return {
    id: row.client_id,
    measuredAt: isoOrNow(row.measured_at || row.created_at),
    weightKg: kg,
    bodyFatPct: null,
    muscleMassKg: null,
    note: row.note || null,
    source: 'manual',
    createdAt: isoOrNow(row.created_at),
  };
}

function exerciseDraft(row: ServerExercise): Draft<ExerciseRecord> | null {
  if (!row.client_id) return null;
  const mapped = toExerciseType(row.activity);
  const noteParts: string[] = [];
  if (mapped === 'other' && row.activity) noteParts.push(row.activity);
  if (row.note) noteParts.push(row.note);
  const intensity = row.intensity === 'low' || row.intensity === 'high' ? row.intensity : 'moderate';
  return {
    id: row.client_id,
    startedAt: isoOrNow(row.started_at || row.created_at),
    type: mapped,
    durationMin: Math.min(1440, Math.max(1, Math.round(Number(row.duration_min) || 1))),
    intensity,
    distanceKm: null,
    kcalBurned: Math.max(0, Number(row.kcal_burned) || 0),
    note: noteParts.length ? noteParts.join(' · ') : null,
    source: 'manual',
    createdAt: isoOrNow(row.created_at),
  };
}

// --------------------------------------------------------------- the sync

export async function syncHealthData(repo: HealthRepository): Promise<SyncResult> {
  const auth = await getAgentAuth();
  if (!auth) return { ok: false, skipped: true };

  const [foods, weights, exercises, profile, goal] = await Promise.all([
    repo.list('food'),
    repo.list('weight'),
    repo.list('exercise'),
    repo.loadProfile(),
    repo.loadGoal(),
  ]);
  const tombstones = await readTombstones();

  const payload = {
    device: 'mobile',
    meals: foods.map((r) => ({
      client_id: r.id,
      food_name: r.name,
      kcal: Math.max(0, Number(r.kcal) || 0),
      protein_g: Math.max(0, Number(r.proteinG) || 0),
      carbs_g: Math.max(0, Number(r.carbsG) || 0),
      fat_g: Math.max(0, Number(r.fatG) || 0),
      meal_type: isMealType(r.mealType) ? r.mealType : 'snack',
      eaten_at: r.consumedAt,
      source: r.source === 'ai_estimate' ? 'vision' : 'app',
    })),
    weights: weights
      .filter((r) => Number.isFinite(r.weightKg) && r.weightKg > 20 && r.weightKg < 400)
      .map((r) => ({
        client_id: r.id,
        weight_kg: r.weightKg,
        measured_at: r.measuredAt,
        note: r.note ?? '',
        source: 'app',
      })),
    exercises: exercises.map((r) => ({
      client_id: r.id,
      activity: r.type,
      duration_min: Math.min(1440, Math.max(1, Math.round(r.durationMin || 1))),
      intensity: r.intensity === 'low' || r.intensity === 'high' ? r.intensity : 'moderate',
      kcal_burned: Math.max(0, Math.round(r.kcalBurned || 0)),
      note: r.note ?? '',
      started_at: r.startedAt,
    })),
    deleted: tombstones.map((t) => ({ kind: t.kind, client_id: t.clientId })),
    profile: profile
      ? {
          displayName: profile.displayName,
          sex: profile.sex,
          birthDate: profile.birthDate,
          heightCm: profile.heightCm,
          unitSystem: profile.unitSystem,
          language: profile.language,
          activityLevel: profile.activityLevel,
          timezone: profile.timezone,
          cycleTrackingEnabled: profile.cycleTrackingEnabled,
          updatedAt: profile.updatedAt,
        }
      : null,
    goal: goal
      ? {
          type: goal.type,
          startWeightKg: goal.startWeightKg,
          targetWeightKg: goal.targetWeightKg,
          targetDate: goal.targetDate,
          weeklyRateKg: goal.weeklyRateKg,
          updatedAt: goal.updatedAt,
        }
      : null,
  };

  let resp: Response;
  try {
    resp = await fetch(`${auth.baseUrl}/api/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify(payload),
    });
  } catch {
    return { ok: false, error: '网络不可用，稍后会自动重试' };
  }
  if (!resp.ok) {
    let detail = `同步失败（${resp.status}）`;
    try {
      const body = (await resp.json()) as { detail?: unknown };
      if (typeof body.detail === 'string') detail = body.detail;
    } catch {
      /* keep default */
    }
    return { ok: false, error: detail };
  }
  const data = (await resp.json()) as ServerSync;
  let pulled = 0;

  // ---- meals / food
  const serverMeals = (data.meals ?? []).map(mealDraft).filter((d): d is Draft<FoodRecord> => d !== null);
  const serverMealIds = new Set(serverMeals.map((d) => String(d.id)));
  const localMeals = new Map(foods.map((r) => [r.id, r]));
  for (const draft of serverMeals) {
    const id = String(draft.id);
    const local = localMeals.get(id);
    if (!local) {
      await repo.insert('food', draft);
      pulled += 1;
    } else if (
      local.name !== draft.name ||
      local.kcal !== draft.kcal ||
      local.proteinG !== draft.proteinG ||
      local.carbsG !== draft.carbsG ||
      local.fatG !== draft.fatG ||
      local.mealType !== draft.mealType ||
      local.consumedAt !== draft.consumedAt
    ) {
      await repo.update('food', id, {
        name: draft.name,
        kcal: draft.kcal,
        proteinG: draft.proteinG,
        carbsG: draft.carbsG,
        fatG: draft.fatG,
        mealType: draft.mealType,
        consumedAt: draft.consumedAt,
      });
      pulled += 1;
    }
  }
  for (const local of foods) {
    if (!serverMealIds.has(local.id)) {
      await repo.remove('food', local.id);
      pulled += 1;
    }
  }

  // ---- weights
  const serverWeights = (data.weights ?? []).map(weightDraft).filter((d): d is Draft<WeightRecord> => d !== null);
  const serverWeightIds = new Set(serverWeights.map((d) => String(d.id)));
  const localWeights = new Map(weights.map((r) => [r.id, r]));
  for (const draft of serverWeights) {
    const id = String(draft.id);
    const local = localWeights.get(id);
    if (!local) {
      await repo.insert('weight', draft);
      pulled += 1;
    } else if (
      local.weightKg !== draft.weightKg ||
      (local.note ?? null) !== (draft.note ?? null) ||
      local.measuredAt !== draft.measuredAt
    ) {
      await repo.update('weight', id, {
        weightKg: draft.weightKg,
        note: draft.note,
        measuredAt: draft.measuredAt,
      });
      pulled += 1;
    }
  }
  for (const local of weights) {
    if (!serverWeightIds.has(local.id)) {
      await repo.remove('weight', local.id);
      pulled += 1;
    }
  }

  // ---- exercises
  const serverExercises = (data.exercises ?? [])
    .map(exerciseDraft)
    .filter((d): d is Draft<ExerciseRecord> => d !== null);
  const serverExerciseIds = new Set(serverExercises.map((d) => String(d.id)));
  const localExercises = new Map(exercises.map((r) => [r.id, r]));
  for (const draft of serverExercises) {
    const id = String(draft.id);
    const local = localExercises.get(id);
    if (!local) {
      await repo.insert('exercise', draft);
      pulled += 1;
    } else if (
      local.type !== draft.type ||
      local.durationMin !== draft.durationMin ||
      local.intensity !== draft.intensity ||
      local.kcalBurned !== draft.kcalBurned ||
      (local.note ?? null) !== (draft.note ?? null) ||
      local.startedAt !== draft.startedAt
    ) {
      await repo.update('exercise', id, {
        type: draft.type,
        durationMin: draft.durationMin,
        intensity: draft.intensity,
        kcalBurned: draft.kcalBurned,
        note: draft.note,
        startedAt: draft.startedAt,
      });
      pulled += 1;
    }
  }
  for (const local of exercises) {
    if (!serverExerciseIds.has(local.id)) {
      await repo.remove('exercise', local.id);
      pulled += 1;
    }
  }

  // ---- profile document
  if (profile && data.profile && typeof data.profile === 'object') {
    const p = data.profile;
    const patch: ProfilePatch = {};
    if (p.displayName === null || typeof p.displayName === 'string') {
      if ((p.displayName ?? null) !== (profile.displayName ?? null)) patch.displayName = p.displayName;
    }
    if (p.sex === null || p.sex === 'male' || p.sex === 'female' || p.sex === 'other') {
      if (p.sex !== profile.sex) patch.sex = p.sex as Profile['sex'];
    }
    if (p.birthDate === null || typeof p.birthDate === 'string') {
      if ((p.birthDate ?? null) !== (profile.birthDate ?? null)) patch.birthDate = p.birthDate as string | null;
    }
    if (p.heightCm === null || typeof p.heightCm === 'number') {
      if ((p.heightCm ?? null) !== (profile.heightCm ?? null)) patch.heightCm = p.heightCm as number | null;
    }
    if (p.activityLevel === 'sedentary' || p.activityLevel === 'light' || p.activityLevel === 'moderate' || p.activityLevel === 'active' || p.activityLevel === 'very_active') {
      if (p.activityLevel !== profile.activityLevel) patch.activityLevel = p.activityLevel;
    }
    if (typeof p.timezone === 'string' && p.timezone !== profile.timezone) patch.timezone = p.timezone;
    if (p.unitSystem === 'metric' || p.unitSystem === 'imperial') {
      if (p.unitSystem !== profile.unitSystem) patch.unitSystem = p.unitSystem;
    }
    if (p.language === 'zh' || p.language === 'en') {
      if (p.language !== profile.language) patch.language = p.language;
    }
    if (typeof p.cycleTrackingEnabled === 'boolean' && p.cycleTrackingEnabled !== profile.cycleTrackingEnabled) {
      patch.cycleTrackingEnabled = p.cycleTrackingEnabled;
    }
    if (Object.keys(patch).length > 0) {
      await repo.saveProfile(patch);
      pulled += 1;
    }
  }

  // ---- goal document
  if (data.goal && typeof data.goal === 'object' && goal) {
    const g = data.goal;
    const type = g.type === 'lose' || g.type === 'gain' || g.type === 'maintain' ? g.type : goal.type;
    const startWeightKg = typeof g.startWeightKg === 'number' ? g.startWeightKg : goal.startWeightKg;
    const targetWeightKg = typeof g.targetWeightKg === 'number' ? g.targetWeightKg : goal.targetWeightKg;
    const targetDate = typeof g.targetDate === 'string' ? g.targetDate : goal.targetDate;
    const weeklyRateKg = typeof g.weeklyRateKg === 'number' ? g.weeklyRateKg : goal.weeklyRateKg;
    const changed =
      type !== goal.type ||
      startWeightKg !== goal.startWeightKg ||
      targetWeightKg !== goal.targetWeightKg ||
      targetDate !== goal.targetDate ||
      weeklyRateKg !== goal.weeklyRateKg;
    if (changed) {
      const input: GoalInput = {
        type,
        startWeightKg,
        targetWeightKg,
        targetDate,
        weeklyRateKg,
      };
      await repo.saveGoal(input);
      pulled += 1;
    }
  }

  await clearSyncTombstones();
  return {
    ok: true,
    pushed: payload.meals.length + payload.weights.length + payload.exercises.length,
    pulled,
  };
}
