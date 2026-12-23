/**
 * Pure helpers for the per-user private documents feature (体检报告 / 术后康复计划…).
 *
 * Kept free of Expo/React Native imports so the logic can be unit-tested with tsx.
 * The network calls live in `privateDocs.ts`.
 */

export const PRIVATE_DOC_MAX_BYTES = 10 * 1024 * 1024;
export const PRIVATE_DOC_MAX_COUNT = 20;

/** Mirrors the server's VALID_KINDS + the "auto" sentinel (server infers the kind). */
export const PRIVATE_DOC_KINDS: { value: string; label: string }[] = [
  { value: 'auto', label: '自动识别' },
  { value: 'report', label: '体检 / 医疗报告' },
  { value: 'rehab', label: '术后康复' },
  { value: 'diet', label: '饮食方案' },
  { value: 'plan', label: '训练计划' },
  { value: 'other', label: '其他资料' },
];

export interface PickedDoc {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
};

export function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function guessMimeType(name: string, fallback?: string | null): string {
  const clean = (fallback ?? '').trim();
  if (clean && clean !== 'application/octet-stream') return clean;
  const ext = (name.toLowerCase().split('.').pop() ?? '').trim();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

export type PickedCheck =
  | { ok: true; name: string; mimeType: string; size: number }
  | { ok: false; error: string };

/** Client-side guard so an oversized file never leaves the device. */
export function validatePickedDoc(input: {
  name?: string | null;
  size?: number | null;
  mimeType?: string | null;
}): PickedCheck {
  const name = (input.name ?? '').trim() || '未命名文件';
  const size = typeof input.size === 'number' && Number.isFinite(input.size) && input.size > 0 ? input.size : 0;
  if (size > PRIVATE_DOC_MAX_BYTES) {
    return {
      ok: false,
      error: `文件太大（${fmtBytes(size)}），单份资料不能超过 ${fmtBytes(PRIVATE_DOC_MAX_BYTES)}`,
    };
  }
  return { ok: true, name: name.slice(0, 120), mimeType: guessMimeType(name, input.mimeType), size };
}

export interface PrivateDocExcerpt {
  title: string;
  kind: string;
  excerpt: string;
}

export interface PrivateDocsDigest {
  docs: PrivateDocExcerpt[];
  note: string;
}

export const DIGEST_MAX_DOCS = 4;
export const DIGEST_CHARS_PER_DOC = 1200;
export const DIGEST_TOTAL_CHARS = 4000;

/**
 * Condenses the user's own uploads into a small payload for the coach model.
 * Only titles, kinds and whitespace-collapsed excerpts are kept; raw file paths
 * and ids never leave the device.
 */
export function buildPrivateDocsDigest(
  inputs: { title?: string | null; kind_label?: string | null; text?: string | null }[],
): PrivateDocsDigest | null {
  const docs: PrivateDocExcerpt[] = [];
  let budget = DIGEST_TOTAL_CHARS;
  for (const item of inputs) {
    if (docs.length >= DIGEST_MAX_DOCS || budget <= 0) break;
    const text = (item?.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const limit = Math.min(DIGEST_CHARS_PER_DOC, budget);
    const cut = text.slice(0, limit);
    const excerpt = text.length > limit ? `${cut}…` : cut;
    docs.push({
      title: ((item.title ?? '').trim() || '未命名资料').slice(0, 60),
      kind: (item.kind_label ?? '').trim() || '私有资料',
      excerpt,
    });
    budget -= excerpt.length;
  }
  if (docs.length === 0) return null;
  return {
    docs,
    note: 'privateDocs 是用户自己上传的私有资料摘要（体检报告 / 术后康复计划等）。回答涉及这些资料时注明出自《标题》，只依据摘要内容、不编造；不做诊断、不替代医生，并提醒按医嘱执行。',
  };
}
