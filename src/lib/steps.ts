import { Pedometer } from 'expo-sensors';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

export interface StepState {
  /** Device has a step sensor and the user granted motion/activity permission. */
  available: boolean;
  /** Steps accumulated since local midnight. */
  steps: number;
  /** False until the first read lands, so the UI does not flash a zero. */
  ready: boolean;
}

/**
 * Today's step count.
 *
 * `getStepCountAsync` returns the cumulative count between two dates, which is
 * what we want for "today". `watchStepCount` only emits deltas, so its readings
 * are added on top of the initial total rather than replacing it.
 */
export function useStepCount(): StepState {
  const [state, setState] = useState<StepState>({ available: false, steps: 0, ready: false });

  useEffect(() => {
    let cancelled = false;
    let subscription: { remove: () => void } | null = null;

    (async () => {
      let granted = false;
      try {
        granted = await Pedometer.isAvailableAsync();
      } catch {
        granted = false;
      }
      if (cancelled) return;

      if (!granted) {
        setState({ available: false, steps: 0, ready: true });
        return;
      }

      // Android needs ACTIVITY_RECOGNITION at runtime; asking here is the only
      // point where the request makes sense to the user (right before we show steps).
      if (Platform.OS === 'android') {
        try {
          const { status } = await Pedometer.requestPermissionsAsync();
          if (status !== 'granted') {
            if (!cancelled) setState({ available: false, steps: 0, ready: true });
            return;
          }
        } catch {
          if (!cancelled) setState({ available: false, steps: 0, ready: true });
          return;
        }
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

      try {
        subscription = Pedometer.watchStepCount((reading) => {
          // reading.steps is a delta since the watcher started, not a total.
          if (cancelled) return;
          setState((prev) => (prev.available ? { ...prev, steps: base + reading.steps } : prev));
        });
      } catch {
        // Watching is a bonus; the initial read already gives a usable number.
      }
    })();

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);

  return state;
}
