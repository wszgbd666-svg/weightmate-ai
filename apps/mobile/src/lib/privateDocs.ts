/**
 * Per-user private documents via the WeightMate AI agent:
 *   GET    /api/files        list own uploads
 *   POST   /api/files        multipart upload (title, kind) -> server parses + chunks
 *   GET    /api/files/{id}   full extracted text
 *   DELETE /api/files/{id}   remove
 *
 * The same account is used on the website, so a report uploaded here is also
 * cited by the web agent — and vice versa.
 */
import { getAgentAuth, loadAgentAccount } from './agent';
import { buildPrivateDocsDigest, type PickedDoc, type PrivateDocsDigest } from './myDocs';

export interface PrivateDocMeta {
  id: number;
  title: string;
  kind: string;
  kind_label: string;
  filename: string;
  mime: string;
  size_bytes: number;
  text_chars: number;
  chunks_count: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface PrivateDocDetail extends PrivateDocMeta {
  text: string;
}

export type PrivateDocsErrorCode = 'auth' | 'network' | 'http';

export class PrivateDocsError extends Error {
  constructor(
    readonly code: PrivateDocsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PrivateDocsError';
  }
}

function detailOf(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const detail = (data as { detail?: unknown }).detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: unknown } | null;
    if (first && typeof first.msg === 'string') return first.msg;
  }
  return null;
}

async function requireAuth(): Promise<{ baseUrl: string; token: string }> {
  const account = await loadAgentAccount();
  if (!account) throw new PrivateDocsError('auth', '请先在「我的 → 账号与云同步」登录邮箱账号');
  const auth = await getAgentAuth();
  if (!auth) throw new PrivateDocsError('auth', '登录已失效，请到「我的 → 账号与云同步」重新登录');
  return auth;
}

async function request<T>(
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: FormData; timeoutMs?: number } = {},
): Promise<T> {
  const auth = await requireAuth();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);
  let resp: Response;
  try {
    resp = await fetch(`${auth.baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers: { ...(options.headers ?? {}), Authorization: `Bearer ${auth.token}` },
      body: options.body,
      signal: controller.signal,
    });
  } catch (e) {
    if ((e as { name?: string } | null)?.name === 'AbortError') {
      throw new PrivateDocsError('network', '请求超时，请检查网络后重试');
    }
    throw new PrivateDocsError('network', '网络不可用，请检查网络后重试');
  } finally {
    clearTimeout(timer);
  }
  const raw = await resp.text();
  let data: unknown = null;
  try {
    data = raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    data = null;
  }
  if (resp.status === 401) {
    throw new PrivateDocsError('auth', '登录已过期，请到「我的 → 账号与云同步」重新登录');
  }
  if (!resp.ok) {
    throw new PrivateDocsError('http', detailOf(data) ?? `请求失败（${resp.status}）`);
  }
  return data as T;
}

export async function listMyDocs(): Promise<{ files: PrivateDocMeta[]; max: number; maxBytes: number }> {
  const data = await request<{ files?: PrivateDocMeta[]; max?: number; max_bytes?: number }>('/api/files');
  return {
    files: Array.isArray(data?.files) ? data.files : [],
    max: typeof data?.max === 'number' ? data.max : 20,
    maxBytes: typeof data?.max_bytes === 'number' ? data.max_bytes : 10 * 1024 * 1024,
  };
}

export async function uploadMyDoc(
  doc: PickedDoc,
  opts: { title?: string; kind?: string } = {},
): Promise<PrivateDocMeta> {
  const form = new FormData();
  form.append('file', {
    uri: doc.uri,
    name: doc.name,
    type: doc.mimeType,
  } as unknown as Blob);
  form.append('title', (opts.title ?? '').trim());
  form.append('kind', (opts.kind ?? 'auto').trim() || 'auto');
  const data = await request<{ ok?: boolean; file?: PrivateDocMeta }>('/api/files', {
    method: 'POST',
    body: form,
    // Image OCR runs on the server; give it more room than a plain list call.
    timeoutMs: 120_000,
  });
  if (!data?.file) throw new PrivateDocsError('http', '服务端未返回资料信息');
  return data.file;
}

export async function getMyDoc(id: number): Promise<PrivateDocDetail> {
  const data = await request<PrivateDocDetail>(`/api/files/${encodeURIComponent(String(id))}`);
  if (!data || typeof data.id !== 'number') throw new PrivateDocsError('http', '资料不存在或已删除');
  return { ...data, text: typeof data.text === 'string' ? data.text : '' };
}

export async function deleteMyDoc(id: number): Promise<void> {
  await request<{ ok?: boolean }>(`/api/files/${encodeURIComponent(String(id))}`, { method: 'DELETE' });
}

/** Cheap summary for the coach header; null when signed out or offline. */
export async function loadMyDocsSummary(): Promise<{ count: number; max: number } | null> {
  try {
    const account = await loadAgentAccount();
    if (!account) return null;
    const { files, max } = await listMyDocs();
    return { count: files.length, max };
  } catch {
    return null;
  }
}

let coachCache: { key: string; at: number; value: PrivateDocsDigest | null } | null = null;
const COACH_CACHE_MS = 90_000;

/**
 * Fetch the newest few documents and condense them for the coach prompt.
 * Silent on failure (the chat must still work offline / without an account).
 */
export async function loadPrivateDocsForCoach(): Promise<PrivateDocsDigest | null> {
  const account = await loadAgentAccount();
  if (!account) return null;
  try {
    const { files } = await listMyDocs();
    if (files.length === 0) {
      coachCache = { key: `${account.username}|empty`, at: Date.now(), value: null };
      return null;
    }
    const key = `${account.username}|${files.slice(0, 4).map((f) => `${f.id}:${f.updated_at ?? ''}`).join(',')}`;
    if (coachCache && coachCache.key === key && Date.now() - coachCache.at < COACH_CACHE_MS) {
      return coachCache.value;
    }
    const details = await Promise.all(
      files.slice(0, 4).map((f) =>
        getMyDoc(f.id).catch(() => ({ ...f, text: '' }) as PrivateDocDetail),
      ),
    );
    const value = buildPrivateDocsDigest(
      details.map((d) => ({ title: d.title, kind_label: d.kind_label, text: d.text })),
    );
    coachCache = { key, at: Date.now(), value };
    return value;
  } catch {
    return coachCache?.value ?? null;
  }
}
