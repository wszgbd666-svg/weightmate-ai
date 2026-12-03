import type {
  Draft,
  EntityKind,
  EntityMap,
  HealthGoal,
  Profile,
} from '@weightmate/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ORDER_COLUMN, TABLE_BY_KIND, type GoalInput, type HealthRepository, type ProfilePatch } from './repository';

type Row = Record<string, unknown>;

const profileFromRow = (row: Row): Profile => ({
  id: String(row.id),
  displayName: (row.display_name as string | null) ?? null,
  sex: (row.sex as Profile['sex']) ?? null,
  birthDate: (row.birth_date as string | null) ?? null,
  heightCm: (row.height_cm as number | null) ?? null,
  unitSystem: (row.unit_system as Profile['unitSystem']) ?? 'metric',
  language: (row.language as Profile['language']) ?? 'zh',
  activityLevel: (row.activity_level as Profile['activityLevel']) ?? 'light',
  timezone: (row.timezone as string) ?? 'UTC',
  cycleTrackingEnabled: Boolean(row.cycle_tracking_enabled),
  createdAt: String(row.created_at),
  updatedAt: String(row.updated_at),
});

const profileToRow = (patch: ProfilePatch): Row => {
  const row: Row = {};
  if (patch.displayName !== undefined) row.display_name = patch.displayName;
  if (patch.sex !== undefined) row.sex = patch.sex;
  if (patch.birthDate !== undefined) row.birth_date = patch.birthDate;
  if (patch.heightCm !== undefined) row.height_cm = patch.heightCm;
  if (patch.unitSystem !== undefined) row.unit_system = patch.unitSystem;
  if (patch.language !== undefined) row.language = patch.language;
  if (patch.activityLevel !== undefined) row.activity_level = patch.activityLevel;
  if (patch.timezone !== undefined) row.timezone = patch.timezone;
  if (patch.cycleTrackingEnabled !== undefined) {
    row.cycle_tracking_enabled = patch.cycleTrackingEnabled;
  }
  return row;
};

const goalFromRow = (row: Row): HealthGoal => ({
  id: String(row.id),
  userId: String(row.user_id),
  type: row.type as HealthGoal['type'],
  startWeightKg: (row.start_weight_kg as number | null) ?? null,
  targetWeightKg: (row.target_weight_kg as number | null) ?? null,
  targetDate: (row.target_date as string | null) ?? null,
  weeklyRateKg: (row.weekly_rate_kg as number | null) ?? null,
  createdAt: String(row.created_at),
  updatedAt: String(row.updated_at),
});

/** Explicit per-entity mapping. Hand-written on purpose: a silent field rename
 *  between the app and Postgres is the kind of bug that corrupts health data. */
function entityToRow(kind: EntityKind, input: Record<string, unknown>): Row {
  switch (kind) {
    case 'weight':
      return {
        measured_at: input.measuredAt,
        weight_kg: input.weightKg,
        body_fat_pct: input.bodyFatPct ?? null,
        muscle_mass_kg: input.muscleMassKg ?? null,
        note: input.note ?? null,
        source: input.source ?? 'manual',
      };
    case 'measurement':
      return {
        measured_at: input.measuredAt,
        waist_cm: input.waistCm ?? null,
        hip_cm: input.hipCm ?? null,
        chest_cm: input.chestCm ?? null,
        body_fat_pct: input.bodyFatPct ?? null,
        muscle_mass_kg: input.muscleMassKg ?? null,
        bmr_kcal: input.bmrKcal ?? null,
        source: input.source ?? 'manual',
      };
    case 'food':
      return {
        consumed_at: input.consumedAt,
        meal_type: input.mealType,
        name: input.name,
        quantity_g: input.quantityG,
        kcal: input.kcal,
        protein_g: input.proteinG,
        carbs_g: input.carbsG,
        fat_g: input.fatG,
        fiber_g: input.fiberG,
        source: input.source ?? 'manual',
        confidence: input.confidence ?? null,
        note: input.note ?? null,
      };
    case 'exercise':
      return {
        started_at: input.startedAt,
        type: input.type,
        duration_min: input.durationMin,
        intensity: input.intensity,
        distance_km: input.distanceKm ?? null,
        kcal_burned: input.kcalBurned,
        note: input.note ?? null,
        source: input.source ?? 'manual',
      };
    case 'water':
      return { recorded_at: input.recordedAt, volume_ml: input.volumeMl };
    case 'sleep':
      return {
        sleep_at: input.sleepAt,
        wake_at: input.wakeAt,
        duration_min: input.durationMin,
        quality: input.quality,
        note: input.note ?? null,
      };
  }
}

function entityFromRow<K extends EntityKind>(kind: K, row: Row): EntityMap[K] {
  const base = { id: String(row.id), userId: String(row.user_id), createdAt: String(row.created_at) };
  switch (kind) {
    case 'weight':
      return {
        ...base,
        measuredAt: String(row.measured_at),
        weightKg: Number(row.weight_kg),
        bodyFatPct: (row.body_fat_pct as number | null) ?? null,
        muscleMassKg: (row.muscle_mass_kg as number | null) ?? null,
        note: (row.note as string | null) ?? null,
        source: (row.source as EntityMap['weight']['source']) ?? 'manual',
      } as EntityMap[K];
    case 'measurement':
      return {
        ...base,
        measuredAt: String(row.measured_at),
        waistCm: (row.waist_cm as number | null) ?? null,
        hipCm: (row.hip_cm as number | null) ?? null,
        chestCm: (row.chest_cm as number | null) ?? null,
        bodyFatPct: (row.body_fat_pct as number | null) ?? null,
        muscleMassKg: (row.muscle_mass_kg as number | null) ?? null,
        bmrKcal: (row.bmr_kcal as number | null) ?? null,
        source: (row.source as EntityMap['measurement']['source']) ?? 'manual',
      } as EntityMap[K];
    case 'food':
      return {
        ...base,
        consumedAt: String(row.consumed_at),
        mealType: row.meal_type as EntityMap['food']['mealType'],
        name: String(row.name),
        quantityG: Number(row.quantity_g),
        kcal: Number(row.kcal),
        proteinG: Number(row.protein_g),
        carbsG: Number(row.carbs_g),
        fatG: Number(row.fat_g),
        fiberG: Number(row.fiber_g),
        source: (row.source as EntityMap['food']['source']) ?? 'manual',
        confidence: (row.confidence as number | null) ?? null,
        note: (row.note as string | null) ?? null,
      } as EntityMap[K];
    case 'exercise':
      return {
        ...base,
        startedAt: String(row.started_at),
        type: row.type as EntityMap['exercise']['type'],
        durationMin: Number(row.duration_min),
        intensity: row.intensity as EntityMap['exercise']['intensity'],
        distanceKm: (row.distance_km as number | null) ?? null,
        kcalBurned: Number(row.kcal_burned),
        note: (row.note as string | null) ?? null,
        source: (row.source as EntityMap['exercise']['source']) ?? 'manual',
      } as EntityMap[K];
    case 'water':
      return {
        ...base,
        recordedAt: String(row.recorded_at),
        volumeMl: Number(row.volume_ml),
      } as EntityMap[K];
    case 'sleep':
      return {
        ...base,
        sleepAt: String(row.sleep_at),
        wakeAt: String(row.wake_at),
        durationMin: Number(row.duration_min),
        quality: Number(row.quality),
        note: (row.note as string | null) ?? null,
      } as EntityMap[K];
  }
}

export class SupabaseRepository implements HealthRepository {
  readonly mode = 'supabase' as const;

  constructor(
    private readonly client: SupabaseClient,
    private readonly userId: string,
  ) {}

  async loadProfile(): Promise<Profile | null> {
    const { data, error } = await this.client
      .from('user_profiles')
      .select('*')
      .eq('id', this.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? profileFromRow(data as Row) : null;
  }

  async saveProfile(patch: ProfilePatch): Promise<Profile> {
    const existing = await this.loadProfile();
    if (existing) {
      const { data, error } = await this.client
        .from('user_profiles')
        .update({ ...profileToRow(patch), updated_at: new Date().toISOString() })
        .eq('id', this.userId)
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return profileFromRow(data as Row);
    }
    const { data, error } = await this.client
      .from('user_profiles')
      .insert({ id: this.userId, ...profileToRow(patch) })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return profileFromRow(data as Row);
  }

  async loadGoal(): Promise<HealthGoal | null> {
    const { data, error } = await this.client
      .from('health_goals')
      .select('*')
      .eq('user_id', this.userId)
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? goalFromRow(data as Row) : null;
  }

  async saveGoal(input: GoalInput): Promise<HealthGoal> {
    // One active goal per user: deactivate the previous one inside a single update,
    // then insert the new row so history is preserved.
    await this.client
      .from('health_goals')
      .update({ is_active: false })
      .eq('user_id', this.userId)
      .eq('is_active', true);

    const { data, error } = await this.client
      .from('health_goals')
      .insert({
        user_id: this.userId,
        type: input.type,
        start_weight_kg: input.startWeightKg,
        target_weight_kg: input.targetWeightKg,
        target_date: input.targetDate,
        weekly_rate_kg: input.weeklyRateKg,
        is_active: true,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return goalFromRow(data as Row);
  }

  async list<K extends EntityKind>(kind: K): Promise<EntityMap[K][]> {
    const { data, error } = await this.client
      .from(TABLE_BY_KIND[kind])
      .select('*')
      .eq('user_id', this.userId)
      .order(ORDER_COLUMN[kind], { ascending: false })
      .limit(1000);
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => entityFromRow(kind, row as Row));
  }

  async insert<K extends EntityKind>(kind: K, draft: Draft<EntityMap[K]>): Promise<EntityMap[K]> {
    const { data, error } = await this.client
      .from(TABLE_BY_KIND[kind])
      .insert({ user_id: this.userId, ...entityToRow(kind, draft as Record<string, unknown>) })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return entityFromRow(kind, data as Row);
  }

  async update<K extends EntityKind>(
    kind: K,
    id: string,
    patch: Partial<EntityMap[K]>,
  ): Promise<EntityMap[K]> {
    const { data, error } = await this.client
      .from(TABLE_BY_KIND[kind])
      .update(entityToRow(kind, patch as Record<string, unknown>))
      .eq('id', id)
      .eq('user_id', this.userId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return entityFromRow(kind, data as Row);
  }

  async remove(kind: EntityKind, id: string): Promise<void> {
    const { error } = await this.client
      .from(TABLE_BY_KIND[kind])
      .delete()
      .eq('id', id)
      .eq('user_id', this.userId);
    if (error) throw new Error(error.message);
  }
}
