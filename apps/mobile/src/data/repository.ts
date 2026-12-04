import type { ChatMessage, Draft, EntityKind, EntityMap, HealthGoal, Profile } from '@weightmate/shared';

export type ProfilePatch = Partial<Omit<Profile, 'id' | 'createdAt' | 'updatedAt'>>;
export type GoalInput = Omit<HealthGoal, 'id' | 'userId' | 'createdAt' | 'updatedAt'>;

/** Privacy and personalisation flags. Defaults are permissive but explicit. */
export interface UserPreferences {
  /** When false, no health records are sent to the model at all. */
  aiDataSharing: boolean;
}

export const DEFAULT_PREFERENCES: UserPreferences = { aiDataSharing: true };

/** Subscription snapshot used for client-side feature gating. */
export interface SubscriptionState {
  /** True when the entitlement is active, in trial, or in billing grace. */
  isPremium: boolean;
  status: 'none' | 'trial' | 'active' | 'grace' | 'expired' | 'canceled';
  periodEnd: string | null;
}

/** One cached AI daily insight per user per calendar day. */
export interface DailyInsightRecord {
  day: string;
  content: string;
  model: string | null;
  generatedAt: string;
}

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

  /** Cached AI output — reading it must never call the model again. */
  loadDailyInsight(day: string): Promise<DailyInsightRecord | null>;
  saveDailyInsight(input: { day: string; content: string; model: string | null }): Promise<DailyInsightRecord>;
  loadChatHistory(): Promise<ChatMessage[]>;
  saveChatHistory(messages: ChatMessage[]): Promise<void>;

  /**
   * Premium is granted by the RevenueCat webhook only. The client reads it to
   * decide what to *show*; every privileged action is still enforced server-side.
   */
  loadSubscription(): Promise<SubscriptionState>;

  /** Privacy flags. Implementations must return DEFAULT_PREFERENCES when unset. */
  loadPreferences(): Promise<UserPreferences>;
  savePreferences(patch: Partial<UserPreferences>): Promise<UserPreferences>;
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
