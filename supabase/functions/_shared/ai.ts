/**
 * Provider-agnostic model client.
 *
 * Supported via env (no keys ever leave the server):
 *   AI_PROVIDER   = openai | anthropic | gemini
 *                   (DashScope/百炼 uses 'openai' + the compatible-mode base URL)
 *   AI_API_KEY    = <secret>
 *   AI_BASE_URL   = optional override (gateways, Azure, local vLLM)
 *   AI_MODEL      = text model id
 *   AI_VISION_MODEL = vision model id (falls back to AI_MODEL)
 */

export type Role = 'system' | 'user' | 'assistant';
export interface ModelMessage {
  role: Role;
  content: string;
}

export interface ModelResult {
  content: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface CallOptions {
  messages: ModelMessage[];
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  image?: { base64: string; mimeType: string };
}

const PRICES: { match: string; in: number; out: number }[] = [
  { match: 'gpt-4o-mini', in: 0.15, out: 0.6 },
  { match: 'gpt-4o', in: 2.5, out: 10 },
  { match: 'gpt-4.1-mini', in: 0.4, out: 1.6 },
  { match: 'claude-3-5-haiku', in: 0.8, out: 4 },
  { match: 'claude-sonnet', in: 3, out: 15 },
  { match: 'gemini-1.5-flash', in: 0.075, out: 0.3 },
  { match: 'gemini-2', in: 0.1, out: 0.4 },
  // Alibaba DashScope (百炼) — CNY list prices converted at ~7.1 CNY/USD.
  { match: 'qwen-turbo', in: 0.042, out: 0.085 },
  { match: 'qwen-plus', in: 0.113, out: 0.282 },
  { match: 'qwen-max', in: 0.338, out: 1.352 },
  { match: 'qwen3-vl-plus', in: 0.211, out: 0.634 },
  { match: 'qwen-vl-max', in: 0.423, out: 1.268 },
  { match: 'qwen-vl-plus', in: 0.211, out: 0.634 },
  { match: 'qwen-vl-ocr', in: 0.211, out: 0.634 },
  { match: 'qwen-long', in: 0.07, out: 0.28 },
];

/** USD per 1M tokens; unknown models are priced at 0 so cost is never invented. */
function priceFor(model: string): { in: number; out: number } {
  const hit = PRICES.find((p) => model.toLowerCase().includes(p.match));
  return hit ? { in: hit.in, out: hit.out } : { in: 0, out: 0 };
}

export function isConfigured(): boolean {
  return Boolean(Deno.env.get('AI_API_KEY'));
}

export function activeModel(vision = false): string {
  const text = Deno.env.get('AI_MODEL') ?? 'gpt-4o-mini';
  if (!vision) return text;
  return Deno.env.get('AI_VISION_MODEL') ?? text;
}

export async function callModel(opts: CallOptions): Promise<ModelResult> {
  const apiKey = Deno.env.get('AI_API_KEY');
  if (!apiKey) throw new Error('ai_not_configured');

  const provider = (Deno.env.get('AI_PROVIDER') ?? 'openai').toLowerCase();
  const model = activeModel(Boolean(opts.image));

  if (provider === 'anthropic') return callAnthropic(apiKey, model, opts);
  if (provider === 'gemini') return callGemini(apiKey, model, opts);
  return callOpenAICompatible(apiKey, model, opts);
}

async function callOpenAICompatible(apiKey: string, model: string, opts: CallOptions): Promise<ModelResult> {
  const base = Deno.env.get('AI_BASE_URL') ?? 'https://api.openai.com/v1';

  const messages = opts.messages.map((m) => ({ role: m.role, content: m.content }));
  if (opts.image) {
    const last = messages[messages.length - 1];
    if (last) {
      (last as unknown as { content: unknown }).content = [
        { type: 'text', text: last.content },
        {
          type: 'image_url',
          image_url: { url: `data:${opts.image.mimeType};base64,${opts.image.base64}` },
        },
      ];
    }
  }

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages,
      temperature: opts.temperature ?? 0.4,
      max_tokens: opts.maxTokens ?? 900,
      ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`provider_error_${res.status}:${text.slice(0, 300)}`);
  }

  const data = await res.json();
  const content: string = data?.choices?.[0]?.message?.content ?? '';
  const tokensIn = Number(data?.usage?.prompt_tokens ?? 0);
  const tokensOut = Number(data?.usage?.completion_tokens ?? 0);
  const p = priceFor(model);

  return {
    content,
    model,
    tokensIn,
    tokensOut,
    costUsd: (tokensIn / 1_000_000) * p.in + (tokensOut / 1_000_000) * p.out,
  };
}

async function callAnthropic(apiKey: string, model: string, opts: CallOptions): Promise<ModelResult> {
  const base = Deno.env.get('AI_BASE_URL') ?? 'https://api.anthropic.com/v1';
  const system = opts.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const rest = opts.messages.filter((m) => m.role !== 'system');

  const res = await fetch(`${base}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      system: system || undefined,
      max_tokens: opts.maxTokens ?? 900,
      temperature: opts.temperature ?? 0.4,
      messages: rest.map((m) => ({ role: m.role, content: m.content })),
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`provider_error_${res.status}:${text.slice(0, 300)}`);
  }

  const data = await res.json();
  const content = (data?.content ?? [])
    .filter((part: { type: string }) => part.type === 'text')
    .map((part: { text: string }) => part.text)
    .join('\n');
  const tokensIn = Number(data?.usage?.input_tokens ?? 0);
  const tokensOut = Number(data?.usage?.output_tokens ?? 0);
  const p = priceFor(model);

  return {
    content,
    model,
    tokensIn,
    tokensOut,
    costUsd: (tokensIn / 1_000_000) * p.in + (tokensOut / 1_000_000) * p.out,
  };
}

async function callGemini(apiKey: string, model: string, opts: CallOptions): Promise<ModelResult> {
  const base = Deno.env.get('AI_BASE_URL') ?? 'https://generativelanguage.googleapis.com/v1beta';
  const system = opts.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const contents = opts.messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  const res = await fetch(`${base}/models/${model}:generateContent?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      contents,
      generationConfig: {
        temperature: opts.temperature ?? 0.4,
        maxOutputTokens: opts.maxTokens ?? 900,
        ...(opts.json ? { responseMimeType: 'application/json' } : {}),
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`provider_error_${res.status}:${text.slice(0, 300)}`);
  }

  const data = await res.json();
  const content: string =
    data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') ?? '';
  const tokensIn = Number(data?.usageMetadata?.promptTokenCount ?? 0);
  const tokensOut = Number(data?.usageMetadata?.candidatesTokenCount ?? 0);
  const p = priceFor(model);

  return {
    content,
    model,
    tokensIn,
    tokensOut,
    costUsd: (tokensIn / 1_000_000) * p.in + (tokensOut / 1_000_000) * p.out,
  };
}

export async function logUsage(
  supabase: { from: (t: string) => any },
  row: {
    user_id: string | null;
    function_name: string;
    model: string | null;
    tokens_in: number;
    tokens_out: number;
    cost_usd: number;
    latency_ms: number;
    status: 'ok' | 'error' | 'rate_limited';
    error?: string | null;
  },
): Promise<void> {
  try {
    await supabase.from('ai_usage_logs').insert(row);
  } catch {
    // Logging must never break the user-facing call.
  }
}
