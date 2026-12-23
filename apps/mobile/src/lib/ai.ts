import type { ChatMessage } from '@weightmate/shared';
import { getSupabase } from './supabase';

export type AIErrorCode = 'not_configured' | 'quota' | 'network' | 'server';

export class AIError extends Error {
  constructor(
    readonly code: AIErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'AIError';
  }
}

export interface CoachContext {
  locale: 'zh' | 'en';
  unitSystem: 'metric' | 'imperial';
  profile: {
    sex: string | null;
    age: number | null;
    heightCm: number | null;
    activityLevel: string;
  };
  goal: { type: string; targetWeightKg: number | null; weeklyRateKg: number | null } | null;
  latestWeightKg: number | null;
  weights: { date: string; kg: number }[];
  nutritionDaily: { date: string; kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number }[];
  exerciseDaily: { date: string; minutes: number; kcal: number }[];
  waterDaily: { date: string; ml: number }[];
  sleepDaily: { date: string; minutes: number; quality: number }[];
  safetyFlags: string[];
  /** 'disabled' means the user opted out — every record array is empty by design. */
  dataSharing?: 'enabled' | 'disabled';
  /** Condensed excerpts of the user's own uploaded documents (only when sharing is on). */
  privateDocs?: { title: string; kind: string; excerpt: string }[];
  privateDocsNote?: string;
}

interface FunctionError {
  message?: string;
  context?: { status?: number };
}

function mapError(error: unknown): AIError {
  const e = error as FunctionError | null;
  const status = e?.context?.status;
  if (status === 429) return new AIError('quota', e?.message);
  if (status && status >= 500) return new AIError('server', e?.message);
  if (e?.message?.includes('Failed to send') || e?.message?.includes('Network')) {
    return new AIError('network', e?.message);
  }
  return new AIError('server', e?.message);
}

/**
 * supabase-js collapses every non-2xx into "Edge Function returned a non-2xx
 * status code". The useful reason is in the response body, so read it when the
 * context exposes a readable Response.
 */
async function mapErrorWithBody(error: unknown): Promise<AIError> {
  const base = mapError(error);
  const ctx = (error as { context?: unknown } | null)?.context;
  if (!ctx || typeof (ctx as Response).json !== 'function') return base;

  try {
    const body = (await (ctx as Response).json()) as { error?: string; message?: string } | null;
    const detail = body?.error ?? body?.message;
    if (detail && typeof detail === 'string') {
      return new AIError(base.code, detail.slice(0, 200));
    }
  } catch {
    // body already consumed or not JSON — keep the generic message
  }
  return base;
}

export async function askCoach(input: {
  messages: Pick<ChatMessage, 'role' | 'content'>[];
  context: CoachContext;
}): Promise<{ content: string; model: string; remaining: number | null }> {
  const client = getSupabase();
  if (!client) throw new AIError('not_configured');

  const { data, error } = await client.functions.invoke('ai-chat', {
    body: { messages: input.messages, context: input.context },
  });
  if (error) throw await mapErrorWithBody(error);
  const payload = data as {
    content?: string;
    model?: string;
    error?: string;
    usage?: { remaining?: number };
    blocked?: boolean;
  } | null;
  if (!payload?.content) throw new AIError('server', payload?.error);
  return {
    content: payload.content,
    model: payload.model ?? 'unknown',
    remaining: typeof payload.usage?.remaining === 'number' ? payload.usage.remaining : null,
  };
}

export interface FoodEstimate {
  name: string;
  quantityG: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  /** 0..1 model confidence — the UI must surface the implied error margin. */
  confidence: number;
  ingredients: string[];
}

function toEstimate(payload: unknown): FoodEstimate {
  const p = payload as Partial<FoodEstimate> | null;
  if (!p || typeof p.name !== 'string' || typeof p.kcal !== 'number') {
    throw new AIError('server', 'invalid_estimate_payload');
  }
  return {
    name: p.name,
    quantityG: Number(p.quantityG ?? 0),
    kcal: Math.round(Number(p.kcal)),
    proteinG: Number(p.proteinG ?? 0),
    carbsG: Number(p.carbsG ?? 0),
    fatG: Number(p.fatG ?? 0),
    fiberG: Number(p.fiberG ?? 0),
    confidence: Math.max(0, Math.min(1, Number(p.confidence ?? 0.5))),
    ingredients: Array.isArray(p.ingredients) ? p.ingredients.map(String) : [],
  };
}

export async function estimateFoodFromPhoto(input: {
  base64: string;
  mimeType: string;
  locale: 'zh' | 'en';
  /** Free-text note from the user: portion, ingredients, cooking method. */
  hint?: string;
}): Promise<FoodEstimate> {
  const client = getSupabase();
  if (!client) throw new AIError('not_configured');
  const { data, error } = await client.functions.invoke('food-vision', {
    body: {
      mode: 'photo',
      image: input.base64,
      mimeType: input.mimeType,
      locale: input.locale,
      hint: input.hint ?? '',
    },
  });
  if (error) throw await mapErrorWithBody(error);
  return toEstimate((data as { estimate?: unknown })?.estimate);
}

export async function estimateFoodFromText(input: {
  text: string;
  locale: 'zh' | 'en';
}): Promise<FoodEstimate> {
  const client = getSupabase();
  if (!client) throw new AIError('not_configured');
  const { data, error } = await client.functions.invoke('food-vision', {
    body: { mode: 'text', text: input.text, locale: input.locale },
  });
  if (error) throw await mapErrorWithBody(error);
  return toEstimate((data as { estimate?: unknown })?.estimate);
}

export async function generateDailyInsight(context: CoachContext): Promise<{ content: string; model: string }> {
  const client = getSupabase();
  if (!client) throw new AIError('not_configured');
  const { data, error } = await client.functions.invoke('daily-summary', { body: { context } });
  if (error) throw await mapErrorWithBody(error);
  const payload = data as { content?: string; model?: string } | null;
  if (!payload?.content) throw new AIError('server');
  return { content: payload.content, model: payload.model ?? 'unknown' };
}
