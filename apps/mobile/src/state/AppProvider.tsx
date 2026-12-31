import type {
  BodyMeasurement,
  ChatMessage,
  Draft,
  EntityKind,
  EntityMap,
  ExerciseRecord,
  FoodRecord,
  HealthGoal,
  Language,
  Profile,
  SleepRecord,
  WaterRecord,
  WeightRecord,
} from '@weightmate/shared';
import { sortRecordsDesc } from '@weightmate/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createRepository } from '../data';
import { addSyncTombstone, syncHealthData, type SyncResult } from '../lib/agentDataSync';
import { logoutAgentAccount } from '../lib/agent';
import { registerPushToken } from '../lib/push';
import { getAuthService, type AuthMode, type AuthService } from '../data/auth';
import {
  DEFAULT_PREFERENCES,
  type DailyInsightRecord,
  type GoalInput,
  type HealthRepository,
  type ProfilePatch,
  type SubscriptionState,
  type UserPreferences,
} from '../data/repository';
import { isTransientError, OfflineQueue } from '../data/offlineQueue';
import { detectLanguage } from '../lib/env';
import { nowIso } from '../lib/id';

export type Phase = 'loading' | 'signedOut' | 'onboarding' | 'ready';

interface Snapshot {
  profile: Profile | null;
  goal: HealthGoal | null;
  weight: WeightRecord[];
  measurement: BodyMeasurement[];
  food: FoodRecord[];
  exercise: ExerciseRecord[];
  water: WaterRecord[];
  sleep: SleepRecord[];
}

const EMPTY: Snapshot = {
  profile: null,
  goal: null,
  weight: [],
  measurement: [],
  food: [],
  exercise: [],
  water: [],
  sleep: [],
};

interface AppContextValue extends Snapshot {
  phase: Phase;
  mode: AuthMode;
  language: Language;
  error: string | null;
  busy: boolean;
  auth: AuthService;
  clearError: () => void;
  signInLocal: () => Promise<void>;
  sendOtp: (phoneE164: string) => Promise<void>;
  verifyOtp: (phoneE164: string, code: string) => Promise<void>;
  /** Re-reads billing state — used after support enables Premium by hand. */
  refreshSubscription: () => Promise<void>;
  sendEmailCode: (email: string) => Promise<void>;
  verifyEmailCode: (email: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  saveProfile: (patch: ProfilePatch) => Promise<Profile>;
  saveGoal: (input: GoalInput) => Promise<HealthGoal>;
  addRecord: <K extends EntityKind>(kind: K, draft: Draft<EntityMap[K]>) => Promise<EntityMap[K]>;
  updateRecord: <K extends EntityKind>(kind: K, id: string, patch: Partial<EntityMap[K]>) => Promise<void>;
  removeRecord: (kind: EntityKind, id: string) => Promise<void>;
  loadDailyInsight: (day: string) => Promise<DailyInsightRecord | null>;
  saveDailyInsight: (input: { day: string; content: string; model: string | null }) => Promise<void>;
  loadChatHistory: () => Promise<ChatMessage[]>;
  saveChatHistory: (messages: ChatMessage[]) => Promise<void>;
  /** Number of writes waiting for connectivity. */
  pendingCount: number;
  syncOutbox: () => Promise<{ synced: number; failed: number }>;
  subscription: SubscriptionState;
  isPremium: boolean;
  preferences: UserPreferences;
  savePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  refresh: () => Promise<void>;
  /** Two-way sync with the agent account (food / weight / exercise / profile / goal). */
  syncNow: () => Promise<SyncResult>;
  lastSyncAt: string | null;
}

const AppContext = createContext<AppContextValue | null>(null);

async function loadSnapshot(repo: HealthRepository): Promise<Snapshot> {
  const [profile, goal, weight, measurement, food, exercise, water, sleep] = await Promise.all([
    repo.loadProfile(),
    repo.loadGoal(),
    repo.list('weight'),
    repo.list('measurement'),
    repo.list('food'),
    repo.list('exercise'),
    repo.list('water'),
    repo.list('sleep'),
  ]);
  return { profile, goal, weight, measurement, food, exercise, water, sleep };
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const auth = useMemo(() => getAuthService(), []);
  const repoRef = useRef<HealthRepository | null>(null);

  const [phase, setPhase] = useState<Phase>('loading');
  const [snapshot, setSnapshot] = useState<Snapshot>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [subscription, setSubscription] = useState<SubscriptionState>({
    isPremium: false,
    status: 'none',
    periodEnd: null,
  });
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFERENCES);
  const queueRef = useRef<OfflineQueue | null>(null);
  const [fallbackLanguage] = useState<Language>(() => detectLanguage());
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncingRef = useRef(false);

  const syncWithRepo = useCallback(async (repo: HealthRepository): Promise<SyncResult> => {
    if (syncingRef.current) return { ok: false, skipped: true };
    syncingRef.current = true;
    try {
      const result = await syncHealthData(repo);
      if (result.ok) {
        const next = await loadSnapshot(repo);
        setSnapshot(next);
        if (next.profile?.heightCm) setPhase('ready');
        setLastSyncAt(new Date().toISOString());
      }
      return result;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'sync_failed' };
    } finally {
      syncingRef.current = false;
    }
  }, []);

  const scheduleSync = useCallback(
    (delay = 1500) => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      syncTimerRef.current = setTimeout(() => {
        syncTimerRef.current = null;
        const repo = repoRef.current;
        if (repo) void syncWithRepo(repo);
      }, delay);
    },
    [syncWithRepo],
  );

  const syncNow = useCallback(async (): Promise<SyncResult> => {
    const repo = repoRef.current;
    if (!repo) return { ok: false, error: 'not_signed_in' };
    return syncWithRepo(repo);
  }, [syncWithRepo]);

  const attach = useCallback(async (userId: string) => {
    const repo = createRepository(userId);
    repoRef.current = repo;
    queueRef.current = new OfflineQueue(AsyncStorage, userId);
    setPendingCount(await queueRef.current.size());
    // Register this device for the nightly push. Failures are silent: push is a
    // bonus channel, never a blocker for using the app.
    void registerPushToken(userId).catch(() => {});

    try {
      setSubscription(await repo.loadSubscription());
    } catch {
      // Billing state must never block the app; fail closed to "free".
      setSubscription({ isPremium: false, status: 'none', periodEnd: null });
    }
    try {
      setPreferences(await repo.loadPreferences());
    } catch {
      // A preference read failure must not silently enable data sharing.
      setPreferences({ ...DEFAULT_PREFERENCES, aiDataSharing: false });
    }
    const next = await loadSnapshot(repo);
    setSnapshot(next);
    setPhase(next.profile?.heightCm ? 'ready' : 'onboarding');
    void syncWithRepo(repo);
  }, [syncWithRepo]);

  const bootstrap = useCallback(async () => {
    try {
      const userId = await auth.currentUserId();
      if (!userId) {
        setPhase('signedOut');
        return;
      }
      await attach(userId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'bootstrap_failed');
      setPhase('signedOut');
    }
  }, [auth, attach]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && repoRef.current) scheduleSync(600);
    });
    return () => {
      sub.remove();
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, [scheduleSync]);

  const withBusy = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'unknown_error');
      throw e;
    } finally {
      setBusy(false);
    }
  }, []);

  const requireRepo = (): HealthRepository => {
    if (!repoRef.current) throw new Error('not_signed_in');
    return repoRef.current;
  };

  const signInLocal = useCallback(async () => {
    await withBusy(async () => {
      const userId = await auth.startLocalSession();
      await attach(userId);
    });
  }, [auth, attach, withBusy]);

  const sendOtp = useCallback(
    async (phoneE164: string) => {
      await withBusy(() => auth.sendOtp(phoneE164));
    },
    [auth, withBusy],
  );

  const verifyOtp = useCallback(
    async (phoneE164: string, code: string) => {
      await withBusy(async () => {
        const userId = await auth.verifyOtp(phoneE164, code);
        await attach(userId);
      });
    },
    [auth, attach, withBusy],
  );

  const sendEmailCode = useCallback(
    async (email: string) => {
      await withBusy(() => auth.sendEmailOtp(email));
    },
    [auth, withBusy],
  );

  const verifyEmailCode = useCallback(
    async (email: string, code: string) => {
      await withBusy(async () => {
        const userId = await auth.verifyEmailOtp(email, code);
        await attach(userId);
      });
    },
    [auth, attach, withBusy],
  );

  const refreshSubscription = useCallback(async () => {
    const repo = repoRef.current;
    if (!repo) return;
    try {
      setSubscription(await repo.loadSubscription());
    } catch {
      // Keep the current state rather than downgrading on a transient failure.
    }
  }, []);

  const signOut = useCallback(async () => {
    await logoutAgentAccount();
    await auth.signOut();
    repoRef.current = null;
    setSnapshot(EMPTY);
    setPhase('signedOut');
  }, [auth]);

  const deleteAccount = useCallback(async () => {
    await withBusy(async () => {
      await logoutAgentAccount();
      await auth.deleteAccount();
      repoRef.current = null;
      setSnapshot(EMPTY);
      setPhase('signedOut');
    });
  }, [auth, withBusy]);

  const saveProfile = useCallback(
    (patch: ProfilePatch) =>
      withBusy(async () => {
        const profile = await requireRepo().saveProfile(patch);
        setSnapshot((s) => ({ ...s, profile }));
        if (profile.heightCm) setPhase('ready');
        scheduleSync();
        return profile;
      }),
    [withBusy, scheduleSync],
  );

  const saveGoal = useCallback(
    (input: GoalInput) =>
      withBusy(async () => {
        const goal = await requireRepo().saveGoal(input);
        setSnapshot((s) => ({ ...s, goal }));
        scheduleSync();
        return goal;
      }),
    [withBusy, scheduleSync],
  );

  const addRecord = useCallback(
    <K extends EntityKind>(kind: K, draft: Draft<EntityMap[K]>) =>
      withBusy(async () => {
        const repo = requireRepo();
        const tempId = `local-${Date.now()}`;
        try {
          const row = await repo.insert(kind, draft);
          setSnapshot(
            (s) =>
              ({
                ...s,
                [kind]: sortRecordsDesc(kind, [row, ...s[kind]] as EntityMap[K][]),
              }) as Snapshot,
          );
          scheduleSync();
          return row;
        } catch (e) {
          // Only transport failures are queued — see offlineQueue.ts.
          if (!isTransientError(e) || !queueRef.current) throw e;

          await queueRef.current.enqueue({
            kind: 'insert',
            entity: kind,
            recordId: tempId,
            payload: draft,
            error: e,
          });
          setPendingCount((n) => n + 1);

          // Optimistic row so the user sees their entry immediately; the next
          // successful refresh replaces it with the persisted version.
          const optimistic = {
            ...draft,
            id: tempId,
            userId: repo.mode === 'local' ? 'local' : 'pending',
            createdAt: nowIso(),
          } as EntityMap[K];
          setSnapshot(
            (s) =>
              ({
                ...s,
                [kind]: sortRecordsDesc(kind, [optimistic, ...s[kind]] as EntityMap[K][]),
              }) as Snapshot,
          );
          return optimistic;
        }
      }),
    [withBusy, scheduleSync],
  );

  const updateRecord = useCallback(
    <K extends EntityKind>(kind: K, id: string, patch: Partial<EntityMap[K]>) =>
      withBusy(async () => {
        const repo = requireRepo();
        try {
          const row = await repo.update(kind, id, patch);
          setSnapshot(
            (s) =>
              ({
                ...s,
                [kind]: sortRecordsDesc(
                  kind,
                  (s[kind] as Array<{ id: string }>).map((r) => (r.id === id ? row : r)) as EntityMap[K][],
                ),
              }) as Snapshot,
          );
          scheduleSync();
        } catch (e) {
          if (!isTransientError(e) || !queueRef.current) throw e;
          await queueRef.current.enqueue({
            kind: 'update',
            entity: kind,
            recordId: id,
            payload: patch,
            error: e,
          });
          setPendingCount((n) => n + 1);
          setSnapshot(
            (s) =>
              ({
                ...s,
                [kind]: sortRecordsDesc(
                  kind,
                  (s[kind] as Array<{ id: string }>).map((r) =>
                    r.id === id ? ({ ...r, ...patch } as EntityMap[K]) : r,
                  ) as EntityMap[K][],
                ),
              }) as Snapshot,
          );
        }
      }),
    [withBusy, scheduleSync],
  );

  const savePreferences = useCallback(async (patch: Partial<UserPreferences>) => {
    const repo = repoRef.current;
    if (!repo) return;
    const next = await repo.savePreferences(patch);
    setPreferences(next);
  }, []);

  /** Replays queued writes. Returns how many landed so the UI can report it. */
  const syncOutbox = useCallback(async () => {
    const queue = queueRef.current;
    const repo = repoRef.current;
    if (!queue || !repo) return { synced: 0, failed: 0 };

    const result = await queue.flush(async (op) => {
      if (op.kind === 'insert') {
        await repo.insert(op.entity as EntityKind, op.payload as never);
      } else if (op.kind === 'update') {
        await repo.update(op.entity as EntityKind, op.recordId, op.payload as never);
      } else {
        await repo.remove(op.entity as EntityKind, op.recordId);
      }
    });

    setPendingCount(result.remaining);
    return { synced: result.synced, failed: result.failed };
  }, []);

  const removeRecord = useCallback(
    (kind: EntityKind, id: string) =>
      withBusy(async () => {
        if (kind === 'food' || kind === 'weight' || kind === 'exercise') {
          await addSyncTombstone(kind, id);
        }
        await requireRepo().remove(kind, id);
        setSnapshot(
          (s) =>
            ({
              ...s,
              [kind]: (s[kind] as Array<{ id: string }>).filter((r) => r.id !== id),
            }) as Snapshot,
        );
        scheduleSync(500);
      }),
    [withBusy, scheduleSync],
  );

  const refresh = useCallback(async () => {
    const repo = repoRef.current;
    if (!repo) return;
    // Drain the outbox first so the reload includes everything that was queued
    // while offline — otherwise the user would watch their entries disappear.
    await syncOutbox();
    const next = await loadSnapshot(repo);
    setSnapshot(next);
    setPhase(next.profile?.heightCm ? 'ready' : 'onboarding');
  }, [syncOutbox]);

  const loadDailyInsight = useCallback(async (day: string) => {
    const repo = repoRef.current;
    if (!repo) return null;
    return repo.loadDailyInsight(day);
  }, []);

  const saveDailyInsight = useCallback(
    async (input: { day: string; content: string; model: string | null }) => {
      const repo = repoRef.current;
      if (!repo) return;
      await repo.saveDailyInsight(input);
    },
    [],
  );

  const loadChatHistory = useCallback(async () => {
    const repo = repoRef.current;
    if (!repo) return [];
    return repo.loadChatHistory();
  }, []);

  const saveChatHistory = useCallback(async (messages: ChatMessage[]) => {
    const repo = repoRef.current;
    if (!repo) return;
    await repo.saveChatHistory(messages);
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      ...snapshot,
      phase,
      mode: auth.mode,
      language: snapshot.profile?.language ?? fallbackLanguage,
      error,
      busy,
      auth,
      clearError: () => setError(null),
      signInLocal,
      sendOtp,
      verifyOtp,
      refreshSubscription,
      sendEmailCode,
      verifyEmailCode,
      signOut,
      deleteAccount,
      saveProfile,
      saveGoal,
      addRecord,
      updateRecord,
      removeRecord,
      loadDailyInsight,
      saveDailyInsight,
      loadChatHistory,
      saveChatHistory,
      pendingCount,
      syncOutbox,
      subscription,
      isPremium: subscription.isPremium,
      preferences,
      savePreferences,
      refresh,
      syncNow,
      lastSyncAt,
    }),
    [
      snapshot,
      phase,
      auth,
      fallbackLanguage,
      error,
      busy,
      signInLocal,
      sendOtp,
      verifyOtp,
      refreshSubscription,
      sendEmailCode,
      verifyEmailCode,
      signOut,
      deleteAccount,
      saveProfile,
      saveGoal,
      addRecord,
      updateRecord,
      removeRecord,
      loadDailyInsight,
      saveDailyInsight,
      loadChatHistory,
      saveChatHistory,
      pendingCount,
      syncOutbox,
      subscription,
      preferences,
      savePreferences,
      refresh,
      syncNow,
      lastSyncAt,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}
