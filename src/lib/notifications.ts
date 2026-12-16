import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

/**
 * Local reminders only — no server, no push token, so this works in Expo Go and
 * in a plain APK alike. Everything is scheduled on the device.
 */

const WEIGH_REMINDER_ID = 'weigh-daily';
const LOG_REMINDER_ID = 'log-daily';

export interface ReminderSettings {
  weigh: boolean;
  weighHour: number;
  log: boolean;
  logHour: number;
  /** 21:00 nudge to read the AI summary the home screen already generated. */
  nightly: boolean;
}

export const DEFAULT_REMINDERS: ReminderSettings = {
  weigh: false,
  weighHour: 8,
  log: false,
  logHour: 20,
  // On by default: the nightly summary is the one reminder that carries real
  // value (today's numbers + one suggestion), and the product promises it.
  nightly: true,
};

const NIGHTLY_REMINDER_ID = 'nightly-summary';
const NIGHTLY_HOUR = 21;

/** Foreground presentation: show it even when the app is open. */
export function configureNotificationHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

export async function ensurePermission(): Promise<boolean> {
  // The channel must exist before the system permission prompt on Android, or the
  // notification silently fails to display even when permission is granted.
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('reminders', {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#3DDC97',
    });
  }

  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;

  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted;
}

async function cancelById(id: string): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
  } catch {
    // Not scheduled yet — nothing to cancel.
  }
}

async function scheduleDaily(
  id: string,
  hour: number,
  title: string,
  body: string,
): Promise<void> {
  await cancelById(id);
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    content: { title, body, sound: false },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour,
      minute: 0,
      channelId: 'reminders',
    },
  });
}

/**
 * Applies the full reminder state. Always cancels first so toggling off, or
 * changing the hour, cannot leave a stale schedule behind.
 */
export async function applyReminders(
  settings: ReminderSettings,
  copy: {
    weighTitle: string;
    weighBody: string;
    logTitle: string;
    logBody: string;
    nightlyTitle: string;
    nightlyBody: string;
  },
): Promise<void> {
  await cancelById(WEIGH_REMINDER_ID);
  await cancelById(LOG_REMINDER_ID);
  await cancelById(NIGHTLY_REMINDER_ID);

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('reminders', {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }

  if (settings.weigh) {
    await scheduleDaily(WEIGH_REMINDER_ID, settings.weighHour, copy.weighTitle, copy.weighBody);
  }
  if (settings.log) {
    await scheduleDaily(LOG_REMINDER_ID, settings.logHour, copy.logTitle, copy.logBody);
  }
  if (settings.nightly) {
    await scheduleDaily(
      NIGHTLY_REMINDER_ID,
      NIGHTLY_HOUR,
      copy.nightlyTitle,
      copy.nightlyBody,
    );
  }
}

/** Debug helper: fire a reminder in 5 seconds so the setup can be verified. */
export async function sendTestReminder(title: string, body: string): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: { title, body, sound: false },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: 5,
      channelId: 'reminders',
    },
  });
}

/* ---------------------------------------------------------------------------
 * Nightly summary
 *
 * The body is rebuilt from today's records whenever the app has fresh data, so
 * the 21:00 notification reflects the real day instead of a generic nudge. This
 * needs no server and no push credentials — only the local scheduler.
 */

export interface NightlySummary {
  kcal: number;
  proteinG: number;
  meals: number;
  waterMl: number;
  exerciseMin: number;
  targetKcal: number | null;
  targetProtein: number | null;
}

export const REMINDER_STORAGE_KEY = 'wm.reminders.v1';

/** Deterministic copy so the notification is useful without an AI round trip. */
export function buildNightlyBody(s: NightlySummary): string {
  if (s.meals === 0) return '今天还没记饮食，花 30 秒补一条就能看到趋势';
  if (s.targetKcal && s.kcal > s.targetKcal * 1.12) {
    return `今天 ${s.kcal} kcal，超目标 ${Math.round(s.kcal - s.targetKcal)}。明天正常吃就好，别补偿性少吃`;
  }
  if (s.targetProtein && s.proteinG < s.targetProtein * 0.75) {
    return `蛋白还差 ${Math.round(s.targetProtein - s.proteinG)}g，睡前补一杯牛奶或一个鸡蛋`;
  }
  if (s.waterMl > 0 && s.waterMl < 1200) {
    return `今天只喝了 ${Math.round(s.waterMl)}ml 水，睡前再补两杯`;
  }
  if (s.exerciseMin === 0) return '今天还没动，饭后散步 15 分钟也算';
  return `今天 ${s.kcal} kcal、蛋白 ${Math.round(s.proteinG)}g，节奏不错`;
}

/**
 * Re-schedules tonight's notification with a body built from current data.
 * Called whenever the dashboard data changes; cheap enough to run often.
 */
export async function refreshNightlyReminder(
  summary: NightlySummary,
  title: string,
): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(REMINDER_STORAGE_KEY);
    const settings: ReminderSettings = raw
      ? { ...DEFAULT_REMINDERS, ...(JSON.parse(raw) as Partial<ReminderSettings>) }
      : DEFAULT_REMINDERS;
    if (!settings.nightly) return;

    // The Android channel must exist before scheduling, otherwise the notification
    // is silently dropped. ensurePermission is idempotent and cheap.
    const permitted = await ensurePermission();
    if (!permitted) return;

    await cancelById(NIGHTLY_REMINDER_ID);
    await scheduleDaily(NIGHTLY_REMINDER_ID, NIGHTLY_HOUR, title, buildNightlyBody(summary));
  } catch {
    // A scheduling failure must never surface to the user.
  }
}

export interface ReminderDiagnostics {
  permission: 'granted' | 'denied' | 'undetermined';
  /** HH:MM of the nightly schedule if one is queued, else null. */
  nightly: string | null;
  count: number;
}

/** Read back what the OS has actually queued — shown in Profile so "nothing happens" is debuggable. */
export async function getReminderDiagnostics(): Promise<ReminderDiagnostics> {
  try {
    const [perm, scheduled] = await Promise.all([
      Notifications.getPermissionsAsync(),
      Notifications.getAllScheduledNotificationsAsync(),
    ]);
    let nightly: string | null = null;
    for (const item of scheduled) {
      const trig = item.trigger as { type?: string; hour?: number; minute?: number } | null;
      if (item.identifier === NIGHTLY_REMINDER_ID || trig?.type === 'daily') {
        if (typeof trig?.hour === 'number') {
          nightly = `${String(trig.hour).padStart(2, '0')}:${String(trig.minute ?? 0).padStart(2, '0')}`;
          break;
        }
      }
    }
    return {
      permission: perm.status as ReminderDiagnostics['permission'],
      nightly,
      count: scheduled.length,
    };
  } catch {
    return { permission: 'undetermined', nightly: null, count: 0 };
  }
}
