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
import { getAuthService, type AuthMode, type AuthService } from '../data/auth';
import type { DailyInsightRecord, GoalInput, HealthRepository, ProfilePatch } from '../data/repository';
import { detectLanguage } from '../lib/env';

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
  refresh: () => Promise<void>;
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
  const [fallbackLanguage] = useState<Language>(() => detectLanguage());

  const attach = useCallback(async (userId: string) => {
    const repo = createRepository(userId);
    repoRef.current = repo;
    const next = await loadSnapshot(repo);
    setSnapshot(next);
    setPhase(next.profile?.heightCm ? 'ready' : 'onboarding');
  }, []);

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

  const signOut = useCallback(async () => {
    await auth.signOut();
    repoRef.current = null;
    setSnapshot(EMPTY);
    setPhase('signedOut');
  }, [auth]);

  const deleteAccount = useCallback(async () => {
    await withBusy(async () => {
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
        return profile;
      }),
    [withBusy],
  );

  const saveGoal = useCallback(
    (input: GoalInput) =>
      withBusy(async () => {
        const goal = await requireRepo().saveGoal(input);
        setSnapshot((s) => ({ ...s, goal }));
        return goal;
      }),
    [withBusy],
  );

  const addRecord = useCallback(
    <K extends EntityKind>(kind: K, draft: Draft<EntityMap[K]>) =>
      withBusy(async () => {
        const row = await requireRepo().insert(kind, draft);
        // Re-sort with the shared comparator instead of unshifting, so the list
        // looks the same after an insert as it does after a refresh.
        setSnapshot(
          (s) =>
            ({
              ...s,
              [kind]: sortRecordsDesc(kind, [row, ...s[kind]] as EntityMap[K][]),
            }) as Snapshot,
        );
        return row;
      }),
    [withBusy],
  );

  const updateRecord = useCallback(
    <K extends EntityKind>(kind: K, id: string, patch: Partial<EntityMap[K]>) =>
      withBusy(async () => {
        const row = await requireRepo().update(kind, id, patch);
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
      }),
    [withBusy],
  );

  const removeRecord = useCallback(
    (kind: EntityKind, id: string) =>
      withBusy(async () => {
        await requireRepo().remove(kind, id);
        setSnapshot(
          (s) =>
            ({
              ...s,
              [kind]: (s[kind] as Array<{ id: string }>).filter((r) => r.id !== id),
            }) as Snapshot,
        );
      }),
    [withBusy],
  );

  const refresh = useCallback(async () => {
    const repo = repoRef.current;
    if (!repo) return;
    const next = await loadSnapshot(repo);
    setSnapshot(next);
    setPhase(next.profile?.heightCm ? 'ready' : 'onboarding');
  }, []);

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
      refresh,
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
      refresh,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}
