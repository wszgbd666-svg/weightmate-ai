import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSupabase } from '../lib/supabase';
import { isSupabaseConfigured } from '../lib/env';
import { uid } from '../lib/id';

const LOCAL_USER_KEY = 'wm:v1:local-user';
const LOCAL_SESSION_KEY = 'wm:v1:session-active';

export type AuthMode = 'supabase' | 'local';

export interface AuthService {
  readonly mode: AuthMode;
  currentUserId(): Promise<string | null>;
  /** Real SMS OTP. Only available in Supabase mode. */
  sendOtp(phoneE164: string): Promise<void>;
  verifyOtp(phoneE164: string, code: string): Promise<string>;
  /**
   * Email OTP. Works without an SMS provider, which is what Supabase gives you
   * out of the box — the practical default until a paid SMS channel is wired up.
   */
  sendEmailOtp(email: string): Promise<void>;
  verifyEmailOtp(email: string, code: string): Promise<string>;
  startLocalSession(): Promise<string>;
  signOut(): Promise<void>;
  deleteAccount(): Promise<void>;
}

class SupabaseAuthService implements AuthService {
  readonly mode = 'supabase' as const;

  async currentUserId(): Promise<string | null> {
    const client = getSupabase();
    if (!client) return null;
    const { data } = await client.auth.getSession();
    return data.session?.user.id ?? null;
  }

  async sendOtp(phoneE164: string): Promise<void> {
    const client = getSupabase();
    if (!client) throw new Error('supabase_not_configured');
    const { error } = await client.auth.signInWithOtp({ phone: phoneE164 });
    if (error) throw new Error(error.message);
  }

  async verifyOtp(phoneE164: string, code: string): Promise<string> {
    const client = getSupabase();
    if (!client) throw new Error('supabase_not_configured');
    const { data, error } = await client.auth.verifyOtp({
      phone: phoneE164,
      token: code,
      type: 'sms',
    });
    if (error) throw new Error(error.message);
    if (!data.user) throw new Error('no_user_returned');
    return data.user.id;
  }

  async sendEmailOtp(email: string): Promise<void> {
    const client = getSupabase();
    if (!client) throw new Error('supabase_not_configured');
    const { error } = await client.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { shouldCreateUser: true },
    });
    if (error) throw new Error(error.message);
  }

  async verifyEmailOtp(email: string, code: string): Promise<string> {
    const client = getSupabase();
    if (!client) throw new Error('supabase_not_configured');

    // The token type depends on how the account got here: a brand-new user gets a
    // 'signup' token, an existing one gets 'email'. Trying both is cheaper than
    // tracking state on the client and works for either path.
    const address = email.trim().toLowerCase();
    let lastMessage = 'invalid_otp';

    for (const type of ['email', 'signup'] as const) {
      const { data, error } = await client.auth.verifyOtp({ email: address, token: code, type });
      if (!error && data.user) return data.user.id;
      if (error?.message) lastMessage = error.message;
    }
    throw new Error(lastMessage);
  }

  async startLocalSession(): Promise<string> {
    throw new Error('local_session_not_supported_in_supabase_mode');
  }

  async signOut(): Promise<void> {
    await getSupabase()?.auth.signOut();
  }

  async deleteAccount(): Promise<void> {
    const client = getSupabase();
    if (!client) return;
    // Server-side deletion requires the service-role key, so it lives in an Edge Function.
    const { error } = await client.functions.invoke('delete-account', { body: {} });
    if (error) throw new Error(error.message);
    await client.auth.signOut();
  }
}

/**
 * Offline-first session with no phone number and no network. Explicitly labelled
 * "local mode" in the UI — it never pretends to have verified an identity.
 */
class LocalAuthService implements AuthService {
  readonly mode = 'local' as const;

  async currentUserId(): Promise<string | null> {
    const active = await AsyncStorage.getItem(LOCAL_SESSION_KEY);
    if (!active) return null;
    return AsyncStorage.getItem(LOCAL_USER_KEY);
  }

  async sendOtp(): Promise<void> {
    throw new Error('otp_unavailable_in_local_mode');
  }

  async verifyOtp(): Promise<string> {
    throw new Error('otp_unavailable_in_local_mode');
  }

  async sendEmailOtp(): Promise<void> {
    throw new Error('otp_unavailable_in_local_mode');
  }

  async verifyEmailOtp(): Promise<string> {
    throw new Error('otp_unavailable_in_local_mode');
  }

  async startLocalSession(): Promise<string> {
    const existing = await AsyncStorage.getItem(LOCAL_USER_KEY);
    const id = existing ?? uid();
    if (!existing) await AsyncStorage.setItem(LOCAL_USER_KEY, id);
    await AsyncStorage.setItem(LOCAL_SESSION_KEY, '1');
    return id;
  }

  async signOut(): Promise<void> {
    // Keeps the data so the user can return; only the session is dropped.
    await AsyncStorage.removeItem(LOCAL_SESSION_KEY);
  }

  async deleteAccount(): Promise<void> {
    const id = await AsyncStorage.getItem(LOCAL_USER_KEY);
    if (!id) return;
    const keys = await AsyncStorage.getAllKeys();
    const mine = keys.filter((k) => k.startsWith(`wm:v1:${id}:`));
    if (mine.length) await AsyncStorage.multiRemove(mine);
    await AsyncStorage.removeItem(LOCAL_USER_KEY);
    await AsyncStorage.removeItem(LOCAL_SESSION_KEY);
  }
}

export function getAuthService(): AuthService {
  return isSupabaseConfigured ? new SupabaseAuthService() : new LocalAuthService();
}

/** Strips formatting and joins the dial code — `+86 138 0000 0000` → `+8613800000000`. */
export function toE164(dialCode: string, raw: string): string | null {
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
  const code = dialCode.replace(/\D/g, '');
  if (digits.length < 6 || digits.length > 14 || code.length < 1) return null;
  return `+${code}${digits}`;
}
