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
  nightly: false,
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
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;

  const asked = await Notifications.requestPermissionsAsync();
  if (asked.granted) return true;

  // Android 13+ exposes POST_NOTIFICATIONS separately; the channel below is what
  // actually makes scheduled notifications fire on some OEM builds.
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('reminders', {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  return false;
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
