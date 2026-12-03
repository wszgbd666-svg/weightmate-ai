import { checkQuota, requireUser, serviceClient } from '../_shared/auth.ts';
import { callModel, isConfigured, logUsage } from '../_shared/ai.ts';
import { error, json, preflight } from '../_shared/cors.ts';
import { contextMessage, dailySummaryPrompt } from '../_shared/prompts.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return error('method_not_allowed', 405);

  const started = Date.now();
  const supabase = serviceClient();

  try {
    const caller = await requireUser(req);
    if (!isConfigured()) return error('ai_not_configured', 503);

    const body = await req.json();
    const context = body?.context;
    if (!context) return error('context_required', 400);

    const quota = await checkQuota(supabase, caller.id);
    if (!quota.allowed) return error('quota_exceeded', 429);

    // Refuse to generate a "daily analysis" from nothing — an empty summary is
    // more honest than a plausible-sounding one.
    const hasData =
      (Array.isArray(context?.weights) && context.weights.length > 0) ||
      (Array.isArray(context?.nutritionDaily) && context.nutritionDaily.length > 0);
    if (!hasData) return error('insufficient_data', 422);

    const result = await callModel({
      messages: [
        { role: 'system', content: dailySummaryPrompt(context?.locale ?? 'zh') },
        { role: 'system', content: contextMessage(context) },
        { role: 'user', content: 'Write my daily check-in.' },
      ],
      temperature: 0.5,
      maxTokens: 700,
    });

    await supabase.from('ai_reports').insert({
      user_id: caller.id,
      kind: 'daily',
      period_start: new Date().toISOString().slice(0, 10),
      period_end: new Date().toISOString().slice(0, 10),
      content: result.content,
      model: result.model,
      insufficient_data: false,
    });

    await logUsage(supabase, {
      user_id: caller.id,
      function_name: 'daily-summary',
      model: result.model,
      tokens_in: result.tokensIn,
      tokens_out: result.tokensOut,
      cost_usd: result.costUsd,
      latency_ms: Date.now() - started,
      status: 'ok',
    });

    return json({ content: result.content, model: result.model });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'unknown_error';
    if (message === 'unauthorized') return error('unauthorized', 401);
    if (message === 'ai_not_configured') return error('ai_not_configured', 503);
    await logUsage(supabase, {
      user_id: null,
      function_name: 'daily-summary',
      model: null,
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      latency_ms: Date.now() - started,
      status: 'error',
      error: message.slice(0, 300),
    });
    return error('summary_failed', 502);
  }
});
