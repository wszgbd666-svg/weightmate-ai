import Constants from 'expo-constants';

type Extra = {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  revenueCatApiKey?: string;
};

const extra = (Constants.expoConfig?.extra ?? {}) as Extra;

/**
 * Public keys only. The service-role key and every model API key live in Supabase
 * Edge Function secrets and must never reach this bundle.
 */
export const SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL ?? extra.supabaseUrl ?? '';
export const SUPABASE_ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? extra.supabaseAnonKey ?? '';

export const isSupabaseConfigured =
  SUPABASE_URL.startsWith('https://') && SUPABASE_ANON_KEY.length > 20;

export const isRevenueCatConfigured = Boolean(
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? extra.revenueCatApiKey,
);

export const appVersion = Constants.expoConfig?.version ?? '0.1.0';

/** Device locale drives the initial language, before the user picks one. */
export function detectLanguage(): 'zh' | 'en' {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale ?? 'en';
    return locale.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  } catch {
    return 'en';
  }
}
