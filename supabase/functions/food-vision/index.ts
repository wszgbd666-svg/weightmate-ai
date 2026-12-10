import { checkQuota, requireUser, serviceClient } from '../_shared/auth.ts';
import { callModel, isConfigured, logUsage } from '../_shared/ai.ts';
import { error, json, preflight } from '../_shared/cors.ts';
import { foodVisionPrompt } from '../_shared/prompts.ts';

interface Estimate {
  name: string;
  quantityG: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  confidence: number;
  ingredients: string[];
}

function parseEstimate(raw: string): Estimate | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    if (typeof parsed.name !== 'string' || typeof parsed.kcal !== 'number') return null;
    return {
      name: parsed.name.slice(0, 120),
      quantityG: Math.max(0, Number(parsed.quantityG ?? 0)),
      kcal: Math.max(0, Math.round(Number(parsed.kcal))),
      proteinG: Math.max(0, Number(parsed.proteinG ?? 0)),
      carbsG: Math.max(0, Number(parsed.carbsG ?? 0)),
      fatG: Math.max(0, Number(parsed.fatG ?? 0)),
      fiberG: Math.max(0, Number(parsed.fiberG ?? 0)),
      confidence: Math.min(1, Math.max(0, Number(parsed.confidence ?? 0))),
      ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients.slice(0, 12).map(String) : [],
    };
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return error('method_not_allowed', 405);

  const started = Date.now();
  const supabase = serviceClient();

  try {
    const caller = await requireUser(req);
    if (!isConfigured()) return error('ai_not_configured', 503);

    const body = await req.json();
    const mode = body?.mode === 'photo' ? 'photo' : 'text';
    const locale = body?.locale === 'en' ? 'en' : 'zh';

    if (mode === 'photo') {
      if (typeof body?.image !== 'string' || body.image.length < 100) {
        return error('image_required', 400);
      }
      // ~4MB decoded cap keeps a single request from blowing the model limits.
      if (body.image.length > 6_000_000) return error('image_too_large', 413);
    } else if (typeof body?.text !== 'string' || body.text.trim().length < 2) {
      return error('text_required', 400);
    }

    // A short user note ("half portion", "extra oil", "plus a bowl of rice")
    // is more reliable than the model's guess about portion and cooking method.
    const hint =
      typeof body?.hint === 'string' ? body.hint.trim().slice(0, 200) : '';

    const quota = await checkQuota(supabase, caller.id);
    if (!quota.allowed) return error('quota_exceeded', 429, { used: quota.used, limit: quota.limit });

    const result = await callModel({
      messages: [
        { role: 'system', content: foodVisionPrompt(locale) },
        {
          role: 'user',
          content: (() => {
            if (mode === 'photo') {
              const base = 'Estimate the nutrition of this meal.';
              return hint
                ? `${base} The user adds this note about it: "${hint}". Trust the note over your own read of the photo for portion, ingredients and cooking method.`
                : base;
            }
            const text = String(body.text).slice(0, 300);
            return hint
              ? `Estimate the nutrition of: ${text}. Extra note: "${hint}".`
              : `Estimate the nutrition of: ${text}`;
          })(),
        },
      ],
      temperature: 0.2,
      maxTokens: 500,
      json: true,
      ...(mode === 'photo'
        ? { image: { base64: body.image, mimeType: String(body?.mimeType ?? 'image/jpeg') } }
        : {}),
    });

    const estimate = parseEstimate(result.content);
    await logUsage(supabase, {
      user_id: caller.id,
      function_name: `food-vision:${mode}`,
      model: result.model,
      tokens_in: result.tokensIn,
      tokens_out: result.tokensOut,
      cost_usd: result.costUsd,
      latency_ms: Date.now() - started,
      status: estimate ? 'ok' : 'error',
      error: estimate ? null : 'unparseable_model_output',
    });

    if (!estimate) return error('estimate_failed', 502);

    // Photo stays in the caller's private folder; never a public URL.
    let photoPath: string | null = null;
    if (mode === 'photo') {
      const path = `${caller.id}/food/${crypto.randomUUID()}.jpg`;
      const bytes = Uint8Array.from(atob(body.image), (c) => c.charCodeAt(0));
      const { error: uploadError } = await supabase.storage
        .from('health-media')
        .upload(path, bytes, { contentType: String(body?.mimeType ?? 'image/jpeg'), upsert: false });
      if (!uploadError) photoPath = path;
    }

    return json({ estimate, photoPath, model: result.model });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'unknown_error';
    if (message === 'unauthorized') return error('unauthorized', 401);
    if (message === 'ai_not_configured') return error('ai_not_configured', 503);
    await logUsage(supabase, {
      user_id: null,
      function_name: 'food-vision',
      model: null,
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      latency_ms: Date.now() - started,
      status: 'error',
      error: message.slice(0, 300),
    });
    return error('estimate_failed', 502);
  }
});
