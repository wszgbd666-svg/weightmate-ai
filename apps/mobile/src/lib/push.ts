import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { getSupabase } from './supabase';

/**
 * Registers this device for Expo Push and stores the token so the nightly job can
 * reach it. Called after sign-in; safe to call repeatedly (upsert on token).
 *
 * Requires a Firebase project for Android — without google-services.json this
 * returns null rather than throwing, so the app still works.
 */

const PROJECT_ID = 'd28455d1-9b18-4e90-9ac3-b1f6cbabc745';

export async function registerPushToken(userId: string): Promise<string | null> {
  // Simulators cannot receive push.
  if (!Device.isDevice) return null;

  const current = await Notifications.getPermissionsAsync();
  let granted = current.granted;
  if (!granted && current.canAskAgain) {
    const asked = await Notifications.requestPermissionsAsync();
    granted = asked.granted;
  }
  if (!granted) return null;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Default',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }

  let token: string | null = null;
  try {
    const result = await Notifications.getExpoPushTokenAsync({ projectId: PROJECT_ID });
    token = result.data;
  } catch {
    // Android without FCM credentials throws here; local notifications still work.
    return null;
  }
  if (!token) return null;

  const supabase = getSupabase();
  if (!supabase) return token;

  await supabase.from('push_tokens').upsert(
    {
      user_id: userId,
      token,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'token' },
  );

  return token;
}

/** Called on sign-out so a shared device stops getting the previous user's nudges. */
export async function unregisterPushToken(): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  try {
    const result = await Notifications.getExpoPushTokenAsync({ projectId: PROJECT_ID });
    await supabase.from('push_tokens').delete().eq('token', result.data);
  } catch {
    // Best effort; a stale token expires on its own.
  }
}
