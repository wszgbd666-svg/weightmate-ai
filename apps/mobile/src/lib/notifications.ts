import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { getAgentConfig } from './agent';

/**
 * Local reminders on Android through the native `Reminder` module
 * (AlarmManager + manifest receiver). The receiver posts the notification
 * itself, so reminders work offline, while the app is backgrounded or killed,
 * and do not depend on expo-notifications' JS handler or Google services.
 */

const WEIGH_REMINDER_ID = 'weigh';
const LOG_REMINDER_ID = 'log';
const NIGHTLY_REMINDER_ID = 'nightly';
const TEST_REMINDER_ID = 'test';
const NIGHTLY_HOUR = 21;
const TEST_DELAY_MS = 3000;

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

interface NativeScheduled {
  id: string;
  repeat: boolean;
  hour: number;
  minute: number;
  at: number;
}

interface NativeReminderStatus {
  permission: boolean;
  lastFiredOk: boolean;
  lastFiredAt: number;
  lastFiredId: string | null;
  exactAllowed: boolean;
  channelImportance: number;
  scheduled: NativeScheduled[];
}

interface ReminderNative {
  scheduleDaily(id: string, hour: number, minute: number, title: string, body: string): Promise<number>;
  scheduleOnce(id: string, delayMs: number, title: string, body: string): Promise<number>;
  cancel(id: string): Promise<boolean>;
  getStatus(): Promise<NativeReminderStatus>;
  triggerOverdue?(): void;
  openExactAlarmSettings?(): Promise<boolean>;
  openAppSettings?(): Promise<boolean>;
}

function nativeReminder(): ReminderNative | null {
  if (Platform.OS !== 'android') return null;
  const mod = (NativeModules as { Reminder?: Partial<ReminderNative> }).Reminder;
  if (!mod || typeof mod.scheduleDaily !== 'function') return null;
  return mod as ReminderNative;
}

/** Kept for callers that used the expo-notifications handler; native posting needs none. */
export function configureNotificationHandler(): void {
  // no-op: ReminderReceiver posts notifications directly
}

async function runtimePermissionGranted(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  if (typeof Platform.Version === 'number' && Platform.Version >= 33) {
    const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    if (!perm) return true;
    try {
      return await PermissionsAndroid.check(perm);
    } catch {
      return false;
    }
  }
  return true;
}

export async function ensurePermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  if (typeof Platform.Version === 'number' && Platform.Version >= 33) {
    const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    if (perm) {
      const has = await PermissionsAndroid.check(perm).catch(() => false);
      if (!has) {
        const result = await PermissionsAndroid.request(perm, {
          title: '通知权限',
          message: '用于每晚 21:00 的小结提醒，以及体重、饮食记录提醒。',
          buttonPositive: '允许',
          buttonNegative: '不允许',
        });
        if (result !== PermissionsAndroid.RESULTS.GRANTED) return false;
      }
    }
  }
  const mod = nativeReminder();
  if (!mod) return false;
  try {
    const status = await mod.getStatus();
    return status.permission;
  } catch {
    return false;
  }
}

async function safeCancel(mod: ReminderNative, id: string): Promise<void> {
  try {
    await mod.cancel(id);
  } catch {
    // nothing scheduled — ignore
  }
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
  const mod = nativeReminder();
  if (!mod) return;
  await Promise.all([
    safeCancel(mod, WEIGH_REMINDER_ID),
    safeCancel(mod, LOG_REMINDER_ID),
    safeCancel(mod, NIGHTLY_REMINDER_ID),
  ]);
  if (settings.weigh) {
    await mod.scheduleDaily(WEIGH_REMINDER_ID, settings.weighHour, 0, copy.weighTitle, copy.weighBody);
  }
  if (settings.log) {
    await mod.scheduleDaily(LOG_REMINDER_ID, settings.logHour, 0, copy.logTitle, copy.logBody);
  }
  if (settings.nightly) {
    await mod.scheduleDaily(NIGHTLY_REMINDER_ID, NIGHTLY_HOUR, 0, copy.nightlyTitle, copy.nightlyBody);
  }
}

/** Fires a test notification after a short delay to verify the whole alarm path. */
export async function sendTestReminder(title: string, body: string): Promise<void> {
  const mod = nativeReminder();
  if (!mod) throw new Error('reminder_unavailable');
  await mod.scheduleOnce(TEST_REMINDER_ID, TEST_DELAY_MS, title, body);
}

/* ---------------------------------------------------------------------------
 * Nightly summary
 *
 * The body is rebuilt from today's records whenever the app has fresh data, so
 * the 21:00 notification reflects the real day instead of a generic nudge.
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
    const mod = nativeReminder();
    if (!mod) return;
    // Catch up anything the OS missed while the app was closed / force-stopped.
    try {
      mod.triggerOverdue?.();
    } catch {
      // best effort
    }
    const raw = await AsyncStorage.getItem(REMINDER_STORAGE_KEY);
    const settings: ReminderSettings = raw
      ? { ...DEFAULT_REMINDERS, ...(JSON.parse(raw) as Partial<ReminderSettings>) }
      : DEFAULT_REMINDERS;
    if (!settings.nightly) {
      await safeCancel(mod, NIGHTLY_REMINDER_ID);
      return;
    }
    const permitted = await ensurePermission();
    if (!permitted) return;
    await mod.scheduleDaily(NIGHTLY_REMINDER_ID, NIGHTLY_HOUR, 0, title, buildNightlyBody(summary));
    void reportReminderDiagnostics();
  } catch {
    // A scheduling failure must never surface to the user.
  }
}

export interface ReminderDiagnostics {
  permission: 'granted' | 'denied' | 'undetermined';
  /** HH:MM of the nightly schedule if one is queued, else null. */
  nightly: string | null;
  /** Number of queued daily reminders (not counting a pending test). */
  count: number;
  lastFiredAt: number | null;
  lastFiredOk: boolean | null;
  exactAllowed: boolean;
  channelImportance: number;
  nextAt: number | null;
}

/** Read back what the OS has actually queued — shown in Profile so "nothing happens" is debuggable. */
export async function getReminderDiagnostics(): Promise<ReminderDiagnostics> {
  const empty: ReminderDiagnostics = {
    permission: 'undetermined',
    nightly: null,
    count: 0,
    lastFiredAt: null,
    lastFiredOk: null,
    exactAllowed: false,
    channelImportance: -1,
    nextAt: null,
  };
  const mod = nativeReminder();
  if (!mod) return empty;
  try {
    const [status, runtimeOk] = await Promise.all([mod.getStatus(), runtimePermissionGranted()]);
    const daily = status.scheduled.filter((item) => item.repeat);
    const night = daily.find((item) => item.id === NIGHTLY_REMINDER_ID) ?? null;
    return {
      permission: runtimeOk && status.permission ? 'granted' : 'undetermined',
      nightly: night
        ? `${String(night.hour).padStart(2, '0')}:${String(night.minute).padStart(2, '0')}`
        : null,
      count: daily.length,
      lastFiredAt: status.lastFiredAt > 0 ? status.lastFiredAt : null,
      lastFiredOk: status.lastFiredAt > 0 ? status.lastFiredOk : null,
      exactAllowed: status.exactAllowed,
      channelImportance: status.channelImportance,
      nextAt: night ? night.at : null,
    };
  } catch {
    return empty;
  }
}

/** Opens the system screen for granting exact-alarm permission (Android 12+). */
export async function openExactAlarmSettings(): Promise<boolean> {
  const mod = nativeReminder();
  if (!mod || typeof mod.openExactAlarmSettings !== 'function') return false;
  try {
    return await mod.openExactAlarmSettings();
  } catch {
    return false;
  }
}

/** Opens this app's system settings page so autostart / battery / notifications can be allowed. */
export async function openAppSettings(): Promise<boolean> {
  const mod = nativeReminder();
  if (!mod || typeof mod.openAppSettings !== 'function') return false;
  try {
    return await mod.openAppSettings();
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------------------
 * Diagnostics report
 *
 * Sends the reminder state (scheduled alarms, last-fired flag, permissions,
 * Android/OEM info) to the agent backend so delivery problems can be diagnosed
 * without needing the phone. Contains no personal data — only reminder state.
 */

let lastReportAt = 0;

async function collectReminderReport(): Promise<Record<string, unknown> | null> {
  const mod = nativeReminder();
  if (!mod) return null;
  let status: NativeReminderStatus | null = null;
  try {
    status = await mod.getStatus();
  } catch {
    status = null;
  }
  let rawStored: string | null = null;
  try {
    rawStored = await AsyncStorage.getItem(REMINDER_STORAGE_KEY);
  } catch {
    rawStored = null;
  }
  let runtimeGranted: boolean | null = null;
  if (Platform.OS === 'android' && typeof Platform.Version === 'number') {
    if (Platform.Version >= 33) {
      const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
      runtimeGranted = perm ? await PermissionsAndroid.check(perm).catch(() => false) : null;
    } else {
      runtimeGranted = true;
    }
  }
  return {
    ts: Date.now(),
    appVersion: Constants.expoConfig?.version ?? null,
    android: String(Platform.Version),
    brand: Device.brand ?? null,
    model: Device.modelName ?? null,
    osVersion: Device.osVersion ?? null,
    runtimeGranted,
    rawStoredSettings: rawStored,
    status,
  };
}

/** Fire-and-forget; throttled to once per 10 minutes unless `force`. */
export async function reportReminderDiagnostics(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastReportAt < 10 * 60 * 1000) return;
  lastReportAt = now;
  try {
    const cfg = getAgentConfig();
    if (!cfg) return;
    const payload = await collectReminderReport();
    if (!payload) return;
    await fetch(`${cfg.baseUrl}/api/diag/client`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'reminder', payload }),
    });
  } catch {
    // diagnostics must never affect normal use
  }
}
