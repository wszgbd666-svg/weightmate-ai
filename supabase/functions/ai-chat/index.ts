import { checkQuota, requireUser, serviceClient } from '../_shared/auth.ts';
import { callModel, isConfigured, logUsage, type ModelMessage } from '../_shared/ai.ts';
import { error, json, preflight } from '../_shared/cors.ts';
import { coachSystemPrompt, contextMessage } from '../_shared/prompts.ts';
import { assessPromptRisk, cautionNote, safeReply } from '../_shared/safety.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return error('method_not_allowed', 405);

  const started = Date.now();
  const supabase = serviceClient();

  let userId: string | null = null;
  try {
    const caller = await requireUser(req);
    userId = caller.id;

    const body = await req.json();
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const context = body?.context;

    if (messages.length === 0) return error('messages_required', 400);
    if (!context) return error('context_required', 400);

    if (!isConfigured()) {
      return error('ai_not_configured', 503);
    }

    const quota = await checkQuota(supabase, caller.id);
    if (!quota.allowed) {
      await logUsage(supabase, {
        user_id: caller.id,
        function_name: 'ai-chat',
        model: null,
        tokens_in: 0,
        tokens_out: 0,
        cost_usd: 0,
        latency_ms: Date.now() - started,
        status: 'rate_limited',
      });
      return error('quota_exceeded', 429, { used: quota.used, limit: quota.limit });
    }

    const latestUserText = [...messages]
      .reverse()
      .find((m: { role: string }) => m.role === 'user')?.content;

    const payload: ModelMessage[] = [
      { role: 'system', content: coachSystemPrompt(context?.locale ?? 'zh', String(latestUserText ?? '')) },
      { role: 'system', content: contextMessage(context) },
      ...messages.slice(-10).map((m: { role: string; content: string }) => ({
        role: (m.role === 'assistant' ? 'assistant' : 'user') as 'assistant' | 'user',
        content: String(m.content).slice(0, 2000),
      })),
    ];

    // Safety gate: a dangerous request never reaches the model. Deterministic,
    // free, and it cannot be argued out of by a clever prompt.
    const lastUserMessage = [...messages].reverse().find((m: { role: string }) => m.role === 'user');
    const risk = assessPromptRisk(String(lastUserMessage?.content ?? ''));
    if (risk.level === 'block') {
      await logUsage(supabase, {
        user_id: caller.id,
        function_name: 'ai-chat:blocked',
        model: null,
        tokens_in: 0,
        tokens_out: 0,
        cost_usd: 0,
        latency_ms: Date.now() - started,
        status: 'ok',
      });
      return json({
        content: safeReply(risk, context?.locale ?? 'zh'),
        model: 'safety-filter',
        blocked: true,
        reasons: risk.reasons.map((r) => r.code),
        usage: { in: 0, out: 0, remaining: quota.limit - quota.used },
      });
    }

    const note = cautionNote(risk, context?.locale ?? 'zh');
    if (note) payload.splice(2, 0, { role: 'system', content: note });

    const result = await callModel({ messages: payload, temperature: 0.4, maxTokens: 900 });

    // Persist the conversation for continuity and for the admin cost dashboard.
    const { data: conversation } = await supabase
      .from('ai_conversations')
      .select('id,messages')
      .eq('user_id', caller.id)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const history = Array.isArray(conversation?.messages) ? conversation.messages : [];
    const nextHistory = [
      ...history,
      ...messages.slice(-2).map((m: { role: string; content: string }) => ({
        role: m.role,
        content: String(m.content).slice(0, 2000),
        at: new Date().toISOString(),
      })),
      { role: 'assistant', content: result.content, at: new Date().toISOString() },
    ].slice(-40);

    if (conversation?.id) {
      await supabase
        .from('ai_conversations')
        .update({ messages: nextHistory, model: result.model, updated_at: new Date().toISOString() })
        .eq('id', conversation.id);
    } else {
      await supabase.from('ai_conversations').insert({
        user_id: caller.id,
        title: String(messages[messages.length - 1]?.content ?? '').slice(0, 60),
        model: result.model,
        messages: nextHistory,
        tokens_in: result.tokensIn,
        tokens_out: result.tokensOut,
      });
    }

    await logUsage(supabase, {
      user_id: caller.id,
      function_name: 'ai-chat',
      model: result.model,
      tokens_in: result.tokensIn,
      tokens_out: result.tokensOut,
      cost_usd: result.costUsd,
      latency_ms: Date.now() - started,
      status: 'ok',
    });

    return json({
      content: result.content,
      model: result.model,
      usage: { in: result.tokensIn, out: result.tokensOut, remaining: quota.limit - quota.used - 1 },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'unknown_error';
    await logUsage(supabase, {
      user_id: userId,
      function_name: 'ai-chat',
      model: null,
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      latency_ms: Date.now() - started,
      status: message === 'unauthorized' ? 'error' : 'error',
      error: message.slice(0, 300),
    });
    if (message === 'unauthorized') return error('unauthorized', 401);
    if (message === 'ai_not_configured') return error('ai_not_configured', 503);
    return error('ai_failed', 502);
  }
});
