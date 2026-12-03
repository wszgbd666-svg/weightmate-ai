import { serviceClient } from '../_shared/auth.ts';
import { error, json, preflight } from '../_shared/cors.ts';

/**
 * Nightly cron: rebuild yesterday's nutrition rollups.
 * Schedule with pg_cron or an external scheduler:
 *   select cron.schedule('rollup', '15 1 * * *', $$ select net.http_post(...) $$);
 * Protected by CRON_SECRET so it cannot be triggered by users.
 */
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return error('method_not_allowed', 405);

  const secret = Deno.env.get('CRON_SECRET');
  if (!secret) return error('cron_not_configured', 503);
  if (req.headers.get('x-cron-secret') !== secret) return error('unauthorized', 401);

  const supabase = serviceClient();
  const target = new Date();
  target.setUTCDate(target.getUTCDate() - 1);
  const day = target.toISOString().slice(0, 10);

  const { data, error: rpcError } = await supabase.rpc('rollup_nutrition', { target_day: day });
  if (rpcError) return error(rpcError.message, 500);

  return json({ day, users_updated: data ?? 0 });
});
