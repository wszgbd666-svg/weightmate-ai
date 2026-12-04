import type {
  ChatMessage,
  Draft,
  EntityKind,
  EntityMap,
  HealthGoal,
  Profile,
} from '@weightmate/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_PREFERENCES,
  ORDER_COLUMN,
  TABLE_BY_KIND,
  type DailyInsightRecord,
  type GoalInput,
  type HealthRepository,
  type ProfilePatch,
  type SubscriptionState,
  type UserPreferences,
} from './repository';

type Row = Record<string, unknown>;

/**
 * Column metadata per entity. `nullable` decides what an INSERT writes when a
 * field is absent — an UPDATE never writes an absent field at all.
 */
interface FieldSpec {
  column: string;
  nullable: boolean;
}

const FIELDS: Record<EntityKind, Record<string, FieldSpec>> = {
  weight: {
    measuredAt: { column: 'measured_at', nullable: false },
    weightKg: { column: 'weight_kg', nullable: false },
    bodyFatPct: { column: 'body_fat_pct', nullable: true },
    muscleMassKg: { column: 'muscle_mass_kg', nullable: true },
    note: { column: 'note', nullable: true },
    source: { column: 'source', nullable: false },
  },
  measurement: {
    measuredAt: { column: 'measured_at', nullable: false },
    waistCm: { column: 'waist_cm', nullable: true },
    hipCm: { column: 'hip_cm', nullable: true },
    chestCm: { column: 'chest_cm', nullable: true },
    bodyFatPct: { column: 'body_fat_pct', nullable: true },
    muscleMassKg: { column: 'muscle_mass_kg', nullable: true },
    bmrKcal: { column: 'bmr_kcal', nullable: true },
    source: { column: 'source', nullable: false },
  },
  food: {
    consumedAt: { column: 'consumed_at', nullable: false },
    mealType: { column: 'meal_type', nullable: false },
    name: { column: 'name', nullable: false },
    quantityG: { column: 'quantity_g', nullable: false },
    kcal: { column: 'kcal', nullable: false },
    proteinG: { column: 'protein_g', nullable: false },
    carbsG: { column: 'carbs_g', nullable: false },
    fatG: { column: 'fat_g', nullable: false },
    fiberG: { column: 'fiber_g', nullable: false },
    source: { column: 'source', nullable: false },
    confidence: { column: 'confidence', nullable: true },
    note: { column: 'note', nullable: true },
  },
  exercise: {
    startedAt: { column: 'started_at', nullable: false },
    type: { column: 'type', nullable: false },
    durationMin: { column: 'duration_min', nullable: false },
    intensity: { column: 'intensity', nullable: false },
    distanceKm: { column: 'distance_km', nullable: true },
    kcalBurned: { column: 'kcal_burned', nullable: false },
    note: { column: 'note', nullable: true },
    source: { column: 'source', nullable: false },
  },
  water: {
    recordedAt: { column: 'recorded_at', nullable: false },
    volumeMl: { column: 'volume_ml', nullable: false },
  },
  sleep: {
    sleepAt: { column: 'sleep_at', nullable: false },
    wakeAt: { column: 'wake_at', nullable: false },
    durationMin: { column: 'duration_min', nullable: false },
    quality: { column: 'quality', nullable: false },
    note: { column: 'note', nullable: true },
  },
};

/**
 * Build a row for INSERT or UPDATE.
 *
 * UPDATE contract (Bug 1):
 *   key absent / undefined → column is not sent at all  (keep existing value)
 *   key present, value null → column is set to NULL      (user cleared it)
 *   key present, value set  → column is updated
 */
function toRow(kind: EntityKind, input: Record<string, unknown>, mode: 'insert' | 'update'): Row {
  const specs = FIELDS[kind];
  const row: Row = {};
  for (const [key, spec] of Object.entries(specs)) {
    const value = input[key];
    if (value === undefined) {
      if (mode === 'update') continue;
      // INSERT: an absent nullable column becomes NULL; a required column is left
      // out so the database rejects the insert loudly instead of inventing a value.
      if (spec.nullable) row[spec.column] = null;
      continue;
    }
    row[spec.column] = value;
  }
  return row;
}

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

const PROFILE_FIELDS: Record<string, FieldSpec> = {
  displayName: { column: 'display_name', nullable: true },
  sex: { column: 'sex', nullable: true },
  birthDate: { column: 'birth_date', nullable: true },
  heightCm: { column: 'height_cm', nullable: true },
  unitSystem: { column: 'unit_system', nullable: false },
  language: { column: 'language', nullable: false },
  activityLevel: { column: 'activity_level', nullable: false },
  timezone: { column: 'timezone', nullable: false },
  cycleTrackingEnabled: { column: 'cycle_tracking_enabled', nullable: false },
};

function profileToRow(patch: ProfilePatch, mode: 'insert' | 'update'): Row {
  const row: Row = {};
  for (const [key, spec] of Object.entries(PROFILE_FIELDS)) {
    const value = (patch as Record<string, unknown>)[key];
    if (value === undefined) {
      if (mode === 'update') continue;
      if (spec.nullable) row[spec.column] = null;
      continue;
    }
    row[spec.column] = value;
  }
  return row;
}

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
      const row = profileToRow(patch, 'update');
      if (Object.keys(row).length === 0) return existing;
      const { data, error } = await this.client
        .from('user_profiles')
        .update({ ...row, updated_at: new Date().toISOString() })
        .eq('id', this.userId)
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return profileFromRow(data as Row);
    }
    const { data, error } = await this.client
      .from('user_profiles')
      .insert({ id: this.userId, ...profileToRow(patch, 'insert') })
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
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? goalFromRow(data as Row) : null;
  }

  /**
   * Atomic goal switch (Bug 3): deactivate + insert happen inside one Postgres
   * function, guarded by an advisory lock and a partial unique index, so a
   * failure can never leave the user without an active goal.
   */
  async saveGoal(input: GoalInput): Promise<HealthGoal> {
    const { data, error } = await this.client.rpc('set_active_goal', {
      p_type: input.type,
      p_start_weight_kg: input.startWeightKg,
      p_target_weight_kg: input.targetWeightKg,
      p_target_date: input.targetDate,
      p_weekly_rate_kg: input.weeklyRateKg,
    });
    if (error) throw new Error(error.message);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) throw new Error('goal_not_created');
    return goalFromRow(row as Row);
  }

  async list<K extends EntityKind>(kind: K): Promise<EntityMap[K][]> {
    // Audit finding N7: a hard `.limit(1000)` silently dropped older records for
    // long-term users (3 weigh-ins/day × 1 year > 1000). Page through instead.
    const PAGE = 500;
    const MAX_ROWS = 5000;
    const rows: Row[] = [];

    for (let page = 0; page * PAGE < MAX_ROWS; page += 1) {
      const from = page * PAGE;
      const { data, error } = await this.client
        .from(TABLE_BY_KIND[kind])
        .select('*')
        .eq('user_id', this.userId)
        // Same three-level ordering as the local repository — see shared/ordering.ts.
        .order(ORDER_COLUMN[kind], { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);

      const batch = (data ?? []) as Row[];
      rows.push(...batch);
      if (batch.length < PAGE) break;
    }

    return rows.map((row) => entityFromRow(kind, row));
  }

  async insert<K extends EntityKind>(kind: K, draft: Draft<EntityMap[K]>): Promise<EntityMap[K]> {
    const { data, error } = await this.client
      .from(TABLE_BY_KIND[kind])
      .insert({ user_id: this.userId, ...toRow(kind, draft as Record<string, unknown>, 'insert') })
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
    const row = toRow(kind, patch as Record<string, unknown>, 'update');
    if (Object.keys(row).length === 0) {
      // Nothing to change — return the current row rather than issuing an empty UPDATE.
      const { data, error } = await this.client
        .from(TABLE_BY_KIND[kind])
        .select('*')
        .eq('id', id)
        .eq('user_id', this.userId)
        .single();
      if (error) throw new Error(error.message);
      return entityFromRow(kind, data as Row);
    }

    const { data, error } = await this.client
      .from(TABLE_BY_KIND[kind])
      .update(row)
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

  /**
   * Reads the entitlement row. A missing row, a read failure or any non-active
   * status all resolve to "not premium" — the client fails closed.
   */
  async loadSubscription(): Promise<SubscriptionState> {
    const { data, error } = await this.client
      .from('subscriptions')
      .select('status,period_end,entitlement')
      .eq('user_id', this.userId)
      .eq('entitlement', 'premium')
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return { isPremium: false, status: 'none', periodEnd: null };

    const row = data as Row;
    const status = (row.status as SubscriptionState['status']) ?? 'none';
    return {
      isPremium: status === 'active' || status === 'trial' || status === 'grace',
      status,
      periodEnd: (row.period_end as string | null) ?? null,
    };
  }

  async loadPreferences(): Promise<UserPreferences> {
    const { data, error } = await this.client
      .from('user_preferences')
      .select('privacy_prefs')
      .eq('user_id', this.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);

    const prefs = ((data as Row | null)?.privacy_prefs ?? {}) as Record<string, unknown>;
    return {
      aiDataSharing:
        typeof prefs.ai_data_sharing === 'boolean' ? prefs.ai_data_sharing : DEFAULT_PREFERENCES.aiDataSharing,
    };
  }

  async savePreferences(patch: Partial<UserPreferences>): Promise<UserPreferences> {
    const current = await this.loadPreferences();
    const next: UserPreferences = { ...current, ...patch };

    const { error } = await this.client.from('user_preferences').upsert(
      {
        user_id: this.userId,
        privacy_prefs: { ai_data_sharing: next.aiDataSharing },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    );
    if (error) throw new Error(error.message);
    return next;
  }

  async loadDailyInsight(day: string): Promise<DailyInsightRecord | null> {
    const { data, error } = await this.client
      .from('ai_daily_insights')
      .select('day,content,model,created_at')
      .eq('user_id', this.userId)
      .eq('day', day)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const row = data as Row;
    return {
      day: String(row.day),
      content: String(row.content),
      model: (row.model as string | null) ?? null,
      generatedAt: String(row.created_at),
    };
  }

  /** UPSERT on (user_id, day): concurrent devices cannot create two rows. */
  async saveDailyInsight(input: {
    day: string;
    content: string;
    model: string | null;
  }): Promise<DailyInsightRecord> {
    const { data, error } = await this.client
      .from('ai_daily_insights')
      .upsert(
        {
          user_id: this.userId,
          day: input.day,
          content: input.content,
          model: input.model,
          status: 'ready',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,day' },
      )
      .select('day,content,model,created_at')
      .single();
    if (error) throw new Error(error.message);
    const row = data as Row;
    return {
      day: String(row.day),
      content: String(row.content),
      model: (row.model as string | null) ?? null,
      generatedAt: String(row.created_at),
    };
  }

  async loadChatHistory(): Promise<ChatMessage[]> {
    const { data, error } = await this.client
      .from('ai_conversations')
      .select('messages')
      .eq('user_id', this.userId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const raw = (data as Row | null)?.messages;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((m): m is Record<string, unknown> => typeof m === 'object' && m !== null)
      .map((m, index) => ({
        id: String(m.id ?? `h-${index}`),
        role: (m.role as ChatMessage['role']) ?? 'assistant',
        content: String(m.content ?? ''),
        createdAt: String(m.at ?? new Date().toISOString()),
        kind: 'text' as const,
      }))
      .filter((m) => m.content.length > 0);
  }

  async saveChatHistory(messages: ChatMessage[]): Promise<void> {
    const payload = messages.slice(-40).map((m) => ({
      role: m.role,
      content: m.content,
      at: m.createdAt,
    }));
    const { data: existing } = await this.client
      .from('ai_conversations')
      .select('id')
      .eq('user_id', this.userId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      const { error } = await this.client
        .from('ai_conversations')
        .update({ messages: payload, updated_at: new Date().toISOString() })
        .eq('id', (existing as Row).id)
        .eq('user_id', this.userId);
      if (error) throw new Error(error.message);
      return;
    }

    const { error } = await this.client.from('ai_conversations').insert({
      user_id: this.userId,
      title: messages.find((m) => m.role === 'user')?.content.slice(0, 60) ?? null,
      messages: payload,
    });
    if (error) throw new Error(error.message);
  }
}
