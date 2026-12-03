import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  Draft,
  EntityKind,
  EntityMap,
  HealthGoal,
  Profile,
} from '@weightmate/shared';
import { nowIso, uid } from '../lib/id';
import type { GoalInput, HealthRepository, ProfilePatch } from './repository';

const KEY = (userId: string, suffix: string) => `wm:v1:${userId}:${suffix}`;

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

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

/**
 * Device-only implementation. Everything the app shows comes from what the user
 * actually entered here — there is no seeded demo data anywhere in this class.
 */
export class LocalRepository implements HealthRepository {
  readonly mode = 'local' as const;

  constructor(private readonly userId: string) {}

  private key(suffix: string) {
    return KEY(this.userId, suffix);
  }

  async loadProfile(): Promise<Profile | null> {
    return readJson<Profile | null>(this.key('profile'), null);
  }

  async saveProfile(patch: ProfilePatch): Promise<Profile> {
    const existing = (await this.loadProfile()) ?? emptyProfile(this.userId);
    const next: Profile = { ...existing, ...patch, id: this.userId, updatedAt: nowIso() };
    await writeJson(this.key('profile'), next);
    return next;
  }

  async loadGoal(): Promise<HealthGoal | null> {
    return readJson<HealthGoal | null>(this.key('goal'), null);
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
    await writeJson(this.key('goal'), goal);
    return goal;
  }

  async list<K extends EntityKind>(kind: K): Promise<EntityMap[K][]> {
    return readJson<EntityMap[K][]>(this.key(`records:${kind}`), []);
  }

  async insert<K extends EntityKind>(kind: K, draft: Draft<EntityMap[K]>): Promise<EntityMap[K]> {
    const rows = await this.list(kind);
    const row = {
      ...draft,
      id: draft.id ?? uid(),
      userId: this.userId,
      createdAt: draft.createdAt ?? nowIso(),
    } as EntityMap[K];
    await writeJson(this.key(`records:${kind}`), [...rows, row]);
    return row;
  }

  async update<K extends EntityKind>(
    kind: K,
    id: string,
    patch: Partial<EntityMap[K]>,
  ): Promise<EntityMap[K]> {
    const rows = await this.list(kind);
    const index = rows.findIndex((row) => row.id === id);
    if (index === -1) throw new Error(`${kind} record ${id} not found`);
    const next = { ...rows[index], ...patch } as EntityMap[K];
    rows[index] = next;
    await writeJson(this.key(`records:${kind}`), rows);
    return next;
  }

  async remove(kind: EntityKind, id: string): Promise<void> {
    const rows = await this.list(kind);
    await writeJson(
      this.key(`records:${kind}`),
      rows.filter((row) => row.id !== id),
    );
  }

  /** Full local wipe — used by "delete account" in local mode. */
  async destroy(): Promise<void> {
    const keys = await AsyncStorage.getAllKeys();
    const mine = keys.filter((k) => k.startsWith(`wm:v1:${this.userId}:`));
    if (mine.length) await AsyncStorage.multiRemove(mine);
  }
}
