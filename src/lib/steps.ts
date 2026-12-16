import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pedometer } from 'expo-sensors';
import { useEffect, useState } from 'react';
import { NativeModules, Platform } from 'react-native';

export type StepStatus = 'loading' | 'ok' | 'no_native' | 'no_sensor' | 'permission' | 'error';

export interface StepState {
  /** Device has a step sensor and the user granted motion/activity permission. */
  available: boolean;
  /** Steps accumulated since local midnight. */
  steps: number;
  /** False until the first read lands, so the UI does not flash a zero. */
  ready: boolean;
  /** Why the count is unavailable — surfaced in the card for diagnosis. */
  status: StepStatus;
}

interface StepCounterNative {
  isAvailable(): Promise<boolean>;
  getCurrentSteps(): Promise<number>;
  startWatching(): void;
  stopWatching(): void;
}

interface DayRecord {
  date: string;
  steps: number;
  /** Raw TYPE_STEP_COUNTER value (steps since boot) at the last observation. */
  raw: number;
}

const STORAGE_KEY = 'wm.steps.v1';

function localDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function readRecord(raw: string | null): DayRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DayRecord>;
    if (
      typeof parsed.date === 'string' &&
      typeof parsed.steps === 'number' &&
      typeof parsed.raw === 'number'
    ) {
      return { date: parsed.date, steps: parsed.steps, raw: parsed.raw };
    }
  } catch {
    // fall through
  }
  return null;
}

/**
 * Android: expo-sensors' getStepCountAsync throws NotImplemented and its
 * watchStepCount only reports a delta since subscription. So we read the raw
 * TYPE_STEP_COUNTER (steps since boot) from a small native module and poll it,
 * keeping today's baseline in AsyncStorage. Polling avoids depending on the
 * legacy event emitter's bridgeless interop.
 *
 * iOS: CMPedometer supports date-range queries, so the simple path is kept.
 */
export function useStepCount(): StepState {
  const [state, setState] = useState<StepState>({
    available: false,
    steps: 0,
    ready: false,
    status: 'loading',
  });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let sub: { remove: () => void } | null = null;

    if (Platform.OS === 'android') {
      const native = (NativeModules as { StepCounter?: StepCounterNative }).StepCounter;

      const start = async () => {
        if (!native || typeof native.getCurrentSteps !== 'function') {
          if (!cancelled) {
            setState({ available: false, steps: 0, ready: true, status: 'no_native' });
          }
          return;
        }

        let hasSensor = false;
        try {
          hasSensor = await native.isAvailable();
        } catch {
          hasSensor = false;
        }
        if (!hasSensor) {
          if (!cancelled) {
            setState({ available: false, steps: 0, ready: true, status: 'no_sensor' });
          }
          return;
        }

        let perm: { status?: string } | null = null;
        try {
          perm = await Pedometer.requestPermissionsAsync();
        } catch {
          perm = null;
        }
        if (!perm || perm.status !== 'granted') {
          if (!cancelled) {
            setState({ available: false, steps: 0, ready: true, status: 'permission' });
          }
          return;
        }

        const today = localDateKey();
        let rec: DayRecord | null = null;
        try {
          rec = readRecord(await AsyncStorage.getItem(STORAGE_KEY));
        } catch {
          rec = null;
        }

        let busy = false;

        const applyRaw = (rawValue: number) => {
          if (cancelled || typeof rawValue !== 'number' || !Number.isFinite(rawValue)) return;
          const raw = Math.round(rawValue);
          const t = localDateKey();

          if (!rec) {
            rec = { date: t, steps: 0, raw };
          } else if (rec.date !== t) {
            // First read of a new day: if the phone has not rebooted, the counter
            // still runs, so steps since the last observation count toward today.
            const delta = raw >= rec.raw ? raw - rec.raw : 0;
            rec = { date: t, steps: delta, raw };
          } else {
            const delta = raw >= rec.raw ? raw - rec.raw : 0;
            rec = { date: t, steps: rec.steps + delta, raw };
          }

          const snapshot = rec;
          setState({ available: true, steps: snapshot.steps, ready: true, status: 'ok' });
          AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot)).catch(() => {});
        };

        const poll = async () => {
          if (busy || cancelled) return;
          busy = true;
          try {
            const raw = await native.getCurrentSteps();
            applyRaw(raw);
          } catch {
            // transient; retry on the next tick
          } finally {
            busy = false;
          }
        };

        await poll();
        if (!cancelled) {
          timer = setInterval(() => void poll(), 2000);
        }
      };

      void start();

      return () => {
        cancelled = true;
        if (timer) clearInterval(timer);
        try {
          native?.stopWatching();
        } catch {
          // noop
        }
      };
    }

    // ---------- iOS ----------
    const startIos = async () => {
      try {
        const available = await Pedometer.isAvailableAsync();
        if (!available) {
          if (!cancelled) {
            setState({ available: false, steps: 0, ready: true, status: 'no_sensor' });
          }
          return;
        }

        const perm = await Pedometer.requestPermissionsAsync();
        if (perm.status !== 'granted') {
          if (!cancelled) {
            setState({ available: false, steps: 0, ready: true, status: 'permission' });
          }
          return;
        }

        const start = new Date();
        start.setHours(0, 0, 0, 0);

        let base = 0;
        try {
          const result = await Pedometer.getStepCountAsync(start, new Date());
          base = result?.steps ?? 0;
        } catch {
          base = 0;
        }
        if (cancelled) return;

        setState({ available: true, steps: base, ready: true, status: 'ok' });

        sub = Pedometer.watchStepCount((reading) => {
          if (!cancelled) {
            setState((prev) =>
              prev.available ? { ...prev, steps: base + reading.steps } : prev,
            );
          }
        });
      } catch {
        if (!cancelled) {
          setState({ available: false, steps: 0, ready: true, status: 'error' });
        }
      }
    };

    void startIos();

    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, []);

  return state;
}
