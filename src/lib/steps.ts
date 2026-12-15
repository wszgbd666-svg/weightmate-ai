import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pedometer } from 'expo-sensors';
import { useEffect, useState } from 'react';
import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

export interface StepState {
  /** Device has a step sensor and the user granted motion/activity permission. */
  available: boolean;
  /** Steps accumulated since local midnight. */
  steps: number;
  /** False until the first read lands, so the UI does not flash a zero. */
  ready: boolean;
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

/**
 * Android: expo-sensors' getStepCountAsync throws NotImplemented and its
 * watchStepCount only reports a delta since subscription. So we read the raw
 * TYPE_STEP_COUNTER (steps since boot) from our own native module and maintain
 * today's baseline in AsyncStorage. Reboots reset the counter — detected by a
 * decrease, and the baseline is re-anchored without losing today's total.
 *
 * iOS: CMPedometer supports date-range queries, so the simple path is kept.
 */
export function useStepCount(): StepState {
  const [state, setState] = useState<StepState>({ available: false, steps: 0, ready: false });

  useEffect(() => {
    let cancelled = false;
    let sub: { remove: () => void } | null = null;
    let persistTimer: ReturnType<typeof setTimeout> | null = null;

    const persistLater = (rec: DayRecord) => {
      if (persistTimer) return;
      persistTimer = setTimeout(() => {
        persistTimer = null;
        AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(rec)).catch(() => {});
      }, 1200);
    };

    if (Platform.OS === 'android') {
      const native = (NativeModules as { StepCounter?: StepCounterNative }).StepCounter;

      const start = async () => {
        if (!native || typeof native.getCurrentSteps !== 'function') {
          setState({ available: false, steps: 0, ready: true });
          return;
        }

        try {
          const avail = await native.isAvailable();
          if (!avail) {
            setState({ available: false, steps: 0, ready: true });
            return;
          }

          // ACTIVITY_RECOGNITION runtime grant (API 29+); expo-sensors handles the
          // Android version gate and the dialog for us.
          const perm = await Pedometer.requestPermissionsAsync();
          if (perm.status !== 'granted') {
            if (!cancelled) setState({ available: false, steps: 0, ready: true });
            return;
          }

          const today = localDateKey();
          let rec: DayRecord | null = null;
          try {
            const stored = await AsyncStorage.getItem(STORAGE_KEY);
            if (stored) rec = JSON.parse(stored) as DayRecord;
          } catch {
            rec = null;
          }

          let current = 0;
          try {
            current = await native.getCurrentSteps();
          } catch {
            current = 0;
          }
          if (cancelled) return;

          if (!rec || rec.date !== today) {
            // First run of the day: whatever happened before this moment cannot be
            // recovered from the raw counter, so today starts from here.
            rec = { date: today, steps: 0, raw: current };
          } else {
            const delta = current >= rec.raw ? current - rec.raw : 0;
            rec = { date: today, steps: rec.steps + delta, raw: current };
          }

          setState({ available: true, steps: rec.steps, ready: true });
          AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(rec)).catch(() => {});

          const emitter = new NativeEventEmitter(native as unknown as never);
          sub = emitter.addListener('stepCounterUpdate', (payload: { steps?: number }) => {
            const raw = payload?.steps;
            if (typeof raw !== 'number' || !rec) return;

            const t = localDateKey();
            if (rec.date !== t) {
              rec = { date: t, steps: 0, raw };
            } else {
              // A drop means the phone rebooted; re-anchor at the new value.
              const delta = raw >= rec.raw ? raw - rec.raw : 0;
              rec = { date: t, steps: rec.steps + delta, raw };
            }
            if (!cancelled) setState({ available: true, steps: rec.steps, ready: true });
            persistLater(rec);
          });

          try {
            native.startWatching();
          } catch {
            // Without live updates the number still refreshes on every mount.
          }
        } catch {
          if (!cancelled) setState({ available: false, steps: 0, ready: true });
        }
      };

      void start();

      return () => {
        cancelled = true;
        sub?.remove();
        if (persistTimer) clearTimeout(persistTimer);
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
          if (!cancelled) setState({ available: false, steps: 0, ready: true });
          return;
        }

        const perm = await Pedometer.requestPermissionsAsync();
        if (perm.status !== 'granted') {
          if (!cancelled) setState({ available: false, steps: 0, ready: true });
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

        setState({ available: true, steps: base, ready: true });

        sub = Pedometer.watchStepCount((reading) => {
          if (!cancelled) {
            setState((prev) => (prev.available ? { ...prev, steps: base + reading.steps } : prev));
          }
        });
      } catch {
        if (!cancelled) setState({ available: false, steps: 0, ready: true });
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
