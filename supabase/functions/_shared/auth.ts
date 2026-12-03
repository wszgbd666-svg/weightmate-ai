import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.47.10';
import { quotaWindowStart } from './time.ts';

export function serviceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('supabase_env_missing');
  return createClient(url, key, { auth: { persistSession: false } });
}

export interface Caller {
  id: string;
  email: string | null;
}

/**
 * Verifies the caller's JWT against Supabase Auth. A user id is never trusted
 * from the request body — only from the verified token.
 */
export async function requireUser(req: Request): Promise<Caller> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) throw new Error('unauthorized');

  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !anon) throw new Error('supabase_env_missing');

  const client = createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });

  const { data, error } = await client.auth.getUser();
  if (error || !data.user) throw new Error('unauthorized');
  return { id: data.user.id, email: data.user.email ?? null };
}

/**
 * Daily AI quota, evaluated on the user's local calendar day (Bug 10).
 *
 * The timezone comes from user_profiles.timezone, which the client writes at
 * onboarding. It is never taken from the request body, and the window is clamped
 * to 24h so changing timezones cannot mint extra quota.
 */
export async function checkQuota(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ allowed: boolean; used: number; limit: number; windowStart: string }> {
  const { data: sub } = await supabase
    .from('subscriptions')
    .select('status')
    .eq('user_id', userId)
    .eq('entitlement', 'premium')
    .maybeSingle();

  const premium = ['active', 'trial', 'grace'].includes((sub?.status as string) ?? 'none');
  const limit = premium ? 200 : 5;

  const { data: profile } = await supabase
    .from('user_profiles')
    .select('timezone')
    .eq('id', userId)
    .maybeSingle();

  const timeZone = (profile?.timezone as string | null) ?? 'UTC';
  const windowStart = quotaWindowStart(timeZone);

  const { count } = await supabase
    .from('ai_usage_logs')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', windowStart.toISOString());

  const used = count ?? 0;
  return { allowed: used < limit, used, limit, windowStart: windowStart.toISOString() };
}
