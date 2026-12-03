import { serviceClient } from '../_shared/auth.ts';
import { error, json, preflight } from '../_shared/cors.ts';

/**
 * RevenueCat webhook → subscriptions mirror.
 *
 * Configure in RevenueCat: Integrations → Webhooks → URL
 *   https://<project-ref>.supabase.co/functions/v1/revenuecat-webhook
 * with the Authorization header value stored in REVENUECAT_WEBHOOK_SECRET.
 *
 * Premium is granted only here (service role). The client can never write
 * subscriptions, so a tampered app cannot unlock the paid tier.
 */

const STATUS_MAP: Record<string, string> = {
  INITIAL_PURCHASE: 'active',
  RENEWAL: 'active',
  UNCANCELLATION: 'active',
  PRODUCT_CHANGE: 'active',
  SUBSCRIPTION_EXTENDED: 'active',
  BILLING_ISSUE: 'grace',
  CANCELLATION: 'canceled',
  EXPIRATION: 'expired',
  SUBSCRIPTION_PAUSED: 'grace',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return error('method_not_allowed', 405);

  const expected = Deno.env.get('REVENUECAT_WEBHOOK_SECRET');
  if (!expected) return error('webhook_not_configured', 503);
  if (req.headers.get('Authorization') !== expected) return error('unauthorized', 401);

  const supabase = serviceClient();

  try {
    const body = await req.json();
    const event = body?.event ?? {};
    const appUserId: string | undefined = event?.app_user_id;
    if (!appUserId) return error('app_user_id_missing', 400);

    const status = STATUS_MAP[String(event?.type)];
    if (!status) {
      // Unknown/irrelevant event (e.g. TEST, TRANSFER, INVOICE_ISSUANCE): acknowledge
      // but never write. Mapping it to 'none' would silently revoke Premium.
      return json({ received: true, ignored: String(event?.type ?? 'unknown') });
    }
    const entitlement =
      event?.entitlement_id ?? event?.entitlement_ids?.[0] ?? 'premium';

    const { error: upsertError } = await supabase.from('subscriptions').upsert(
      {
        user_id: appUserId,
        provider: 'revenuecat',
        entitlement,
        product_id: event?.product_id ?? null,
        status,
        period_start: event?.purchased_at_ms
          ? new Date(Number(event.purchased_at_ms)).toISOString()
          : null,
        period_end: event?.expiration_at_ms
          ? new Date(Number(event.expiration_at_ms)).toISOString()
          : null,
        trial_ends_at: event?.period_type === 'TRIAL' && event?.expiration_at_ms
          ? new Date(Number(event.expiration_at_ms)).toISOString()
          : null,
        will_renew: Boolean(event?.will_renew),
        store: event?.store === 'APP_STORE'
          ? 'app_store'
          : event?.store === 'PLAY_STORE'
            ? 'play_store'
            : event?.store === 'STRIPE'
              ? 'stripe'
              : null,
        provider_user_id: appUserId,
        raw: event,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,entitlement' },
    );

    if (upsertError) return error(upsertError.message, 500);

    await supabase.from('audit_logs').insert({
      actor_id: null,
      action: 'subscription.sync',
      target: appUserId,
      metadata: { type: event?.type, status, entitlement },
    });

    return json({ received: true, status });
  } catch {
    return error('invalid_payload', 400);
  }
});
