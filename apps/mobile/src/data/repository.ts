import type { Draft, EntityKind, EntityMap, HealthGoal, Profile } from '@weightmate/shared';

export type ProfilePatch = Partial<Omit<Profile, 'id' | 'createdAt' | 'updatedAt'>>;
export type GoalInput = Omit<HealthGoal, 'id' | 'userId' | 'createdAt' | 'updatedAt'>;

/**
 * One contract, two implementations (local device storage / Supabase Postgres).
 * Screens never talk to a database directly — swapping the backend is a one-line change.
 */
export interface HealthRepository {
  readonly mode: 'local' | 'supabase';
  loadProfile(): Promise<Profile | null>;
  saveProfile(patch: ProfilePatch): Promise<Profile>;
  loadGoal(): Promise<HealthGoal | null>;
  saveGoal(input: GoalInput): Promise<HealthGoal>;
  list<K extends EntityKind>(kind: K): Promise<EntityMap[K][]>;
  insert<K extends EntityKind>(kind: K, draft: Draft<EntityMap[K]>): Promise<EntityMap[K]>;
  update<K extends EntityKind>(kind: K, id: string, patch: Partial<EntityMap[K]>): Promise<EntityMap[K]>;
  remove(kind: EntityKind, id: string): Promise<void>;
}

export const TABLE_BY_KIND: Record<EntityKind, string> = {
  weight: 'weight_records',
  measurement: 'body_measurements',
  food: 'food_records',
  exercise: 'exercise_records',
  water: 'water_records',
  sleep: 'sleep_records',
};

/** The timestamp column used to order each collection newest-first. */
export const ORDER_COLUMN: Record<EntityKind, string> = {
  weight: 'measured_at',
  measurement: 'measured_at',
  food: 'consumed_at',
  exercise: 'started_at',
  water: 'recorded_at',
  sleep: 'wake_at',
};
