import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  sortRecordsDesc,
  type ChatMessage,
  type Draft,
  type EntityKind,
  type EntityMap,
  type HealthGoal,
  type Profile,
} from '@weightmate/shared';
import { nowIso, uid } from '../lib/id';
import {
  DEFAULT_PREFERENCES,
  type DailyInsightRecord,
  type GoalInput,
  type HealthRepository,
  type ProfilePatch,
  type SubscriptionState,
  type UserPreferences,
} from './repository';

const KEY = (userId: string, suffix: string) => `wm:v1:${userId}:${suffix}`;

/** Minimal storage surface, injected so the repository is unit-testable off-device. */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
  multiRemove(keys: readonly string[]): Promise<void>;
}

function emptyProfile(id: string): Profile {
  const iso = nowIso();
  return {
    id,
    displayName: null,
    sex: null,
    birthDate: null,
    heightCm: null,
    unitSystem: 'metric',
    language: 'zh',
    activityLevel: 'light',
    timezone: 'UTC',
    cycleTrackingEnabled: false,
    createdAt: iso,
    updatedAt: iso,
  };
}

async function readJson<T>(store: KeyValueStore, key: string, fallback: T): Promise<T> {
  const raw = await store.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(store: KeyValueStore, key: string, value: unknown): Promise<void> {
  await store.setItem(key, JSON.stringify(value));
}

/**
 * Device-only implementation. Everything the app shows comes from what the user
 * actually entered here — there is no seeded demo data anywhere in this class.
 *
 * Contract (identical to SupabaseRepository):
 *  - list() returns newest-first by primary timestamp, then createdAt, then id.
 *  - update() merges the provided keys and leaves everything else untouched.
 */
export class LocalRepository implements HealthRepository {
  readonly mode = 'local' as const;

  constructor(
    private readonly userId: string,
    private readonly store: KeyValueStore = AsyncStorage,
  ) {}

  private key(suffix: string) {
    return KEY(this.userId, suffix);
  }

  async loadProfile(): Promise<Profile | null> {
    return readJson<Profile | null>(this.store, this.key('profile'), null);
  }

  async saveProfile(patch: ProfilePatch): Promise<Profile> {
    const existing = (await this.loadProfile()) ?? emptyProfile(this.userId);
    const next: Profile = { ...existing, ...patch, id: this.userId, updatedAt: nowIso() };
    await writeJson(this.store, this.key('profile'), next);
    return next;
  }

  async loadGoal(): Promise<HealthGoal | null> {
    return readJson<HealthGoal | null>(this.store, this.key('goal'), null);
  }

  async saveGoal(input: GoalInput): Promise<HealthGoal> {
    const existing = await this.loadGoal();
    const iso = nowIso();
    const goal: HealthGoal = {
      ...input,
      id: existing?.id ?? uid(),
      userId: this.userId,
      createdAt: existing?.createdAt ?? iso,
      updatedAt: iso,
    };
    await writeJson(this.store, this.key('goal'), goal);
    return goal;
  }

  async list<K extends EntityKind>(kind: K): Promise<EntityMap[K][]> {
    const rows = await readJson<EntityMap[K][]>(this.store, this.key(`records:${kind}`), []);
    return sortRecordsDesc(kind, rows);
  }

  async insert<K extends EntityKind>(kind: K, draft: Draft<EntityMap[K]>): Promise<EntityMap[K]> {
    const rows = await readJson<EntityMap[K][]>(this.store, this.key(`records:${kind}`), []);
    const row = {
      ...draft,
      id: draft.id ?? uid(),
      userId: this.userId,
      createdAt: draft.createdAt ?? nowIso(),
    } as EntityMap[K];
    await writeJson(this.store, this.key(`records:${kind}`), [...rows, row]);
    return row;
  }

  async update<K extends EntityKind>(
    kind: K,
    id: string,
    patch: Partial<EntityMap[K]>,
  ): Promise<EntityMap[K]> {
    const rows = await readJson<EntityMap[K][]>(this.store, this.key(`records:${kind}`), []);
    const index = rows.findIndex((row) => row.id === id);
    if (index === -1) throw new Error(`${kind} record ${id} not found`);
    const current = rows[index]!;
    // Drop undefined keys before merging: a spread would otherwise copy
    // `{ muscleMassKg: undefined }` over the stored value. SQL cannot express
    // "set to undefined", so filtering here keeps both implementations identical.
    const patchEntries = Object.entries(patch as Record<string, unknown>).filter(
      ([, value]) => value !== undefined,
    );
    const next = { ...current, ...Object.fromEntries(patchEntries) } as EntityMap[K];
    rows[index] = next;
    await writeJson(this.store, this.key(`records:${kind}`), rows);
    return next;
  }

  async remove(kind: EntityKind, id: string): Promise<void> {
    const rows = await readJson<EntityMap[EntityKind][]>(this.store, this.key(`records:${kind}`), []);
    await writeJson(
      this.store,
      this.key(`records:${kind}`),
      rows.filter((row) => row.id !== id),
    );
  }

  async loadDailyInsight(day: string): Promise<DailyInsightRecord | null> {
    return readJson<DailyInsightRecord | null>(this.store, this.key(`insight:${day}`), null);
  }

  async saveDailyInsight(input: {
    day: string;
    content: string;
    model: string | null;
  }): Promise<DailyInsightRecord> {
    const record: DailyInsightRecord = {
      day: input.day,
      content: input.content,
      model: input.model,
      generatedAt: nowIso(),
    };
    await writeJson(this.store, this.key(`insight:${input.day}`), record);
    return record;
  }

  async loadChatHistory(): Promise<ChatMessage[]> {
    return readJson<ChatMessage[]>(this.store, this.key('chat'), []);
  }

  async saveChatHistory(messages: ChatMessage[]): Promise<void> {
    // Keep the last 40 turns, mirroring what the server stores.
    await writeJson(this.store, this.key('chat'), messages.slice(-40));
  }

  /**
   * Local mode has no billing, so it is treated as a full-featured trial rather
   * than pretending the user has no access. Nothing here is authoritative.
   */
  async loadSubscription(): Promise<SubscriptionState> {
    return { isPremium: true, status: 'active', periodEnd: null };
  }

  async loadPreferences(): Promise<UserPreferences> {
    const stored = await readJson<Partial<UserPreferences> | null>(
      this.store,
      this.key('prefs'),
      null,
    );
    return { ...DEFAULT_PREFERENCES, ...(stored ?? {}) };
  }

  async savePreferences(patch: Partial<UserPreferences>): Promise<UserPreferences> {
    const next = { ...(await this.loadPreferences()), ...patch };
    await writeJson(this.store, this.key('prefs'), next);
    return next;
  }

  /** Full local wipe — used by "delete account" in local mode. */
  async destroy(): Promise<void> {
    const keys = await this.store.getAllKeys();
    const mine = keys.filter((k) => k.startsWith(`wm:v1:${this.userId}:`));
    if (mine.length) await this.store.multiRemove(mine);
  }
}
