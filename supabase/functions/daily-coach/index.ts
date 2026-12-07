/**
 * Nightly coach: for each opted-in user, read today's records, ask the model for
 * one concrete suggestion, and deliver it as a push notification at 21:00 local.
 *
 * Triggered by pg_cron (0012_push_and_nightly.sql). Runs with the service role
 * because it spans users; it is not callable by a normal client (no user JWT is
 * required, so the cron invocation carries only the anon key — every query below
 * is scoped explicitly by user_id).
 */

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { callModel, isConfigured, logUsage } from '../_shared/ai.ts';
import { coreKnowledge } from '../_shared/knowledge.ts';

const EXPO_PUSH = 'https://exp.host/--/api/v2/push/send';

interface DaySnapshot {
  kcal: number;
  proteinG: number;
  waterMl: number;
  sleepMin: number;
  exerciseMin: number;
  weightKg: number | null;
  targetKcal: number | null;
  mealsLogged: number;
}

function isoDay(offsetDays = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/** Records store timestamps, not a day column, so every query uses a half-open range. */
function dayRange(offsetDays: number): { from: string; to: string } {
  return {
    from: `${isoDay(offsetDays)}T00:00:00Z`,
    to: `${isoDay(offsetDays + 1)}T00:00:00Z`,
  };
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

/**
 * One message per user. Written to be useful even when the day is empty — a user
 * who logged nothing gets a nudge, not a lecture.
 */
function buildPrompt(snapshot: DaySnapshot, name: string | null): string {
  const lines = [
    `User: ${name ?? 'the user'}`,
    `Today: ${Math.round(snapshot.kcal)} kcal eaten (target ${snapshot.targetKcal ?? 'unknown'}), ` +
      `${Math.round(snapshot.proteinG)} g protein, ${snapshot.mealsLogged} meals logged.`,
    `Water: ${Math.round(snapshot.waterMl)} ml. Sleep last night: ${Math.round(snapshot.sleepMin)} min. ` +
      `Exercise today: ${Math.round(snapshot.exerciseMin)} min.`,
    snapshot.weightKg ? `Latest weight: ${snapshot.weightKg.toFixed(1)} kg.` : 'No weight logged.',
  ];
  return lines.join('\n');
}

function fallbackBody(snapshot: DaySnapshot): string {
  if (snapshot.mealsLogged === 0) return '今天还没记录饮食。花 30 秒记一顿，明天就能看到趋势。';
  if (snapshot.waterMl < 1200) return '今天喝水偏少，睡前再补两杯，明天精神会好一些。';
  if (snapshot.sleepMin > 0 && snapshot.sleepMin < 360) return '昨晚睡得偏少，今晚早点睡比少吃一顿更有用。';
  if (snapshot.exerciseMin === 0) return '今天还没动，饭后散步 15 分钟就够。';
  return '今天的记录已经完成，保持这个节奏就好。';
}

async function sendPush(
  tokens: { token: string; platform: string }[],
  title: string,
  body: string,
): Promise<number> {
  if (tokens.length === 0) return 0;
  const messages = tokens.map((t) => ({
    to: t.token,
    title,
    body,
    sound: 'default',
    data: { screen: '/(tabs)/home' },
  }));

  const res = await fetch(EXPO_PUSH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(messages),
  });
  if (!res.ok) return 0;

  const json = (await res.json()) as { data?: { status?: string }[] };
  return (json.data ?? []).filter((r) => r.status === 'ok').length;
}

Deno.serve(async () => {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) {
    return new Response(JSON.stringify({ error: 'not_configured' }), { status: 500 });
  }

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });
  const today = dayRange(0);
  const lastNight = dayRange(-1);

  // Users who have a device token and have not switched the nightly message off.
  const { data: tokenRows, error: tokenError } = await supabase
    .from('push_tokens')
    .select('user_id, token, platform');
  if (tokenError) {
    return new Response(JSON.stringify({ error: tokenError.message }), { status: 500 });
  }
  if (!tokenRows || tokenRows.length === 0) {
    return new Response(JSON.stringify({ sent: 0, reason: 'no_tokens' }), { status: 200 });
  }

  const byUser = new Map<string, { token: string; platform: string }[]>();
  for (const row of tokenRows) {
    const list = byUser.get(row.user_id) ?? [];
    list.push({ token: row.token, platform: row.platform });
    byUser.set(row.user_id, list);
  }

  const userIds = [...byUser.keys()];

  const [{ data: prefs }, { data: profiles }, { data: goals }] = await Promise.all([
    supabase.from('user_preferences').select('user_id, nightly_coach_enabled').in('user_id', userIds),
    supabase.from('user_profiles').select('id, display_name').in('id', userIds),
    supabase.from('health_goals').select('user_id, type, target_weight_kg').in('user_id', userIds),
  ]);

  const disabled = new Set(
    (prefs ?? []).filter((p) => p.nightly_coach_enabled === false).map((p) => p.user_id),
  );
  const nameById = new Map((profiles ?? []).map((p) => [p.id, p.display_name as string | null]));
  const goalByUser = new Map((goals ?? []).map((g) => [g.user_id, g]));

  let sent = 0;
  let skipped = 0;

  for (const userId of userIds) {
    if (disabled.has(userId)) {
      skipped += 1;
      continue;
    }

    const [{ data: food }, { data: water }, { data: sleep }, { data: exercise }, { data: weight }] =
      await Promise.all([
        supabase
          .from('food_records')
          .select('kcal, protein_g')
          .eq('user_id', userId)
          .gte('consumed_at', today.from)
          .lt('consumed_at', today.to),
        supabase
          .from('water_records')
          .select('volume_ml')
          .eq('user_id', userId)
          .gte('recorded_at', today.from)
          .lt('recorded_at', today.to),
        supabase
          .from('sleep_records')
          .select('duration_min')
          .eq('user_id', userId)
          .gte('sleep_at', lastNight.from)
          .lt('sleep_at', today.to),
        supabase
          .from('exercise_records')
          .select('duration_min')
          .eq('user_id', userId)
          .gte('started_at', today.from)
          .lt('started_at', today.to),
        supabase
          .from('weight_records')
          .select('weight_kg')
          .eq('user_id', userId)
          .order('measured_at', { ascending: false })
          .limit(1),
      ]);

    const snapshot: DaySnapshot = {
      kcal: sum((food ?? []).map((r) => Number(r.kcal ?? 0))),
      proteinG: sum((food ?? []).map((r) => Number(r.protein_g ?? 0))),
      waterMl: sum((water ?? []).map((r) => Number(r.volume_ml ?? 0))),
      sleepMin: sum((sleep ?? []).map((r) => Number(r.duration_min ?? 0))),
      exerciseMin: sum((exercise ?? []).map((r) => Number(r.duration_min ?? 0))),
      weightKg: weight?.[0]?.weight_kg ? Number(weight[0].weight_kg) : null,
      targetKcal: null,
      mealsLogged: (food ?? []).length,
    };

    let body = fallbackBody(snapshot);
    if (isConfigured()) {
      try {
        const result = await callModel({
          messages: [
            {
              role: 'system',
              content:
                'You are a calm health coach writing one evening notification in Simplified Chinese.\n' +
                'Rules: at most 40 Chinese characters. Name ONE specific, actionable change for tomorrow.\n' +
                'Use the numbers given. Never shame, never mention calories as "bad", never diagnose.\n' +
                'No greeting, no emoji spam, no "加油". Output the sentence only.\n\n' +
                coreKnowledge(),
            },
            { role: 'user', content: buildPrompt(snapshot, nameById.get(userId) ?? null) },
          ],
          temperature: 0.4,
          maxTokens: 120,
        });
        const text = result.content.trim().replace(/^["'「]|["'」]$/g, '');
        if (text.length >= 8 && text.length <= 80) body = text;

        await logUsage(supabase, {
          user_id: userId,
          function_name: 'daily-coach',
          model: result.model,
          tokens_in: result.tokensIn,
          tokens_out: result.tokensOut,
          cost_usd: result.costUsd,
          latency_ms: 0,
          status: 'ok',
        });
      } catch {
        // Model failure is not a reason to skip the user — the fallback still helps.
      }
    }

    const ok = await sendPush(byUser.get(userId) ?? [], 'WeightMate · 今晚小结', body);
    sent += ok;
  }

  return new Response(JSON.stringify({ sent, skipped, users: userIds.length }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
