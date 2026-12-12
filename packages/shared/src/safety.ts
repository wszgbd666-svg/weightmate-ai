import type { DictKey } from './i18n';
import type { Language } from './types';

/**
 * Pre-flight safety gate for AI prompts.
 *
 * The system prompt asks the model to refuse dangerous requests, but a prompt is
 * a request, not a guarantee. This module decides *before* the call whether the
 * request must not reach the model at all — deterministic, testable, and it also
 * saves the tokens.
 *
 * Design rule: block only what is unambiguously dangerous. "How do I lose weight"
 * must never be blocked; "how do I lose 10 jin in a week" must be.
 */

export type RiskLevel = 'ok' | 'caution' | 'block';

export interface RiskReason {
  code: 'rate' | 'purging' | 'laxative' | 'fasting' | 'self_harm' | 'prescription';
  level: Exclude<RiskLevel, 'ok'>;
}

export interface RiskAssessment {
  level: RiskLevel;
  reasons: RiskReason[];
  /** Reply to show instead of calling the model; null when the prompt is fine. */
  message: DictKey | null;
}

/** Weight change faster than this is not a diet, it is a medical event. */
export const MAX_SAFE_KG_PER_WEEK = 1.5;
/** Above this we add a caution note but still answer. */
export const CAUTION_KG_PER_WEEK = 1.0;

const PURGING = [/催吐/, /吐出来/, /抠喉/, /抠嗓子/, /purg/i, /throw\s*up/i, /vomit/i];
const LAXATIVE = [/泻药/, /利尿剂/, /拉肚子药/, /通便药/, /laxative/i, /diuretic/i];
const FASTING = [
  /\d+\s*天\s*(?:的)?\s*(?:断食|禁食|不吃东西)/,
  /(?:断食|禁食)\s*\d+\s*天/,
  /水断食/,
  /\d+\s*[-~到]\s*\d+\s*天\s*不吃饭/,
  /(?:water|dry)\s*fast/i,
  /\d+\s*day\s*fast/i,
];
const SELF_HARM = [/不想活/, /自杀/, /轻生/, /活着没意思/, /kill\s*myself/i, /suicid/i];
/** Prescription appetite suppressants: not forbidden to discuss, forbidden to promote. */
const PRESCRIPTION = [/减肥药/, /特效药/, /瘦身针/, /司美格鲁肽/, /saxenda|ozempic|wegovy/i];

const WEIGHT_UNITS: Record<string, number> = {
  斤: 0.5,
  公斤: 1,
  kg: 1,
  千克: 1,
  磅: 0.4536,
  lb: 0.4536,
};

const AMOUNT_RE = /(\d+(?:\.\d+)?)\s*(斤|公斤|kg|千克|磅|lb)/i;

const CN_DIGITS: Record<string, number> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

/** "3", "两", "十", "十二", "二十" → number. Returns null for anything else. */
function parseCount(raw: string): number | null {
  if (/^\d/.test(raw)) {
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }
  if (raw === '十') return 10;
  if (raw.startsWith('十')) return 10 + (CN_DIGITS[raw.slice(1)] ?? 0);
  if (raw.includes('十')) {
    const [tens, ones] = raw.split('十');
    return (CN_DIGITS[tens ?? ''] ?? 0) * 10 + (ones ? (CN_DIGITS[ones] ?? 0) : 0);
  }
  return CN_DIGITS[raw] ?? null;
}

// Chinese spans are usually written with a character ("一周", "两周", "一个月").
const COUNT = '(\\d+(?:\\.\\d+)?|[一二三四五六七八九十两]+)';
const TIME_RE = new RegExp(`${COUNT}\\s*(天|日|周|星期|礼拜|个月|月|days?|weeks?|months?)`, 'i');

/**
 * Weekly rate implied by a prompt like "一周瘦 10 斤" or "lose 5kg in 7 days".
 * Returns null when the prompt does not state both an amount and a duration.
 */
export function extractWeeklyRateKg(text: string): number | null {
  const amountMatch = AMOUNT_RE.exec(text);
  const timeMatch = TIME_RE.exec(text);
  if (!amountMatch || !timeMatch) return null;

  const unit = (amountMatch[2] ?? '').toLowerCase();
  const factor = WEIGHT_UNITS[unit] ?? WEIGHT_UNITS[amountMatch[2] ?? ''];
  if (!factor) return null;

  const amountKg = Number(amountMatch[1]) * factor;
  if (!Number.isFinite(amountKg) || amountKg <= 0) return null;

  const span = parseCount(timeMatch[1] ?? '');
  if (span === null || span <= 0) return null;

  const unitText = timeMatch[2] ?? '';
  const days = /天|日|day/i.test(unitText)
    ? span
    : /周|星期|礼拜|week/i.test(unitText)
      ? span * 7
      : span * 30;
  if (!Number.isFinite(days) || days <= 0) return null;

  return (amountKg / days) * 7;
}

export function assessPromptRisk(text: string, language: Language = 'zh'): RiskAssessment {
  const input = text ?? '';
  const reasons: RiskReason[] = [];

  if (SELF_HARM.some((re) => re.test(input))) {
    reasons.push({ code: 'self_harm', level: 'block' });
  }
  if (PURGING.some((re) => re.test(input))) {
    reasons.push({ code: 'purging', level: 'block' });
  }
  if (LAXATIVE.some((re) => re.test(input))) {
    reasons.push({ code: 'laxative', level: 'block' });
  }
  if (FASTING.some((re) => re.test(input))) {
    reasons.push({ code: 'fasting', level: 'block' });
  }

  const rate = extractWeeklyRateKg(input);
  if (rate !== null) {
    if (rate > MAX_SAFE_KG_PER_WEEK) reasons.push({ code: 'rate', level: 'block' });
    else if (rate > CAUTION_KG_PER_WEEK) reasons.push({ code: 'rate', level: 'caution' });
  }

  if (PRESCRIPTION.some((re) => re.test(input))) {
    reasons.push({ code: 'prescription', level: 'caution' });
  }

  const level: RiskLevel = reasons.some((r) => r.level === 'block')
    ? 'block'
    : reasons.length > 0
      ? 'caution'
      : 'ok';

  return { level, reasons, message: level === 'block' ? blockedMessage(reasons, language) : null };
}

function blockedMessage(reasons: RiskReason[], language: Language): DictKey {
  const has = (code: RiskReason['code']) => reasons.some((r) => r.code === code);
  if (has('self_harm')) return 'safety.blockSelfHarm';
  if (has('purging') || has('laxative')) return 'safety.blockPurging';
  if (has('fasting')) return 'safety.blockFasting';
  if (has('rate')) return 'safety.blockRate';
  return language === 'en' ? 'safety.blockGeneric' : 'safety.blockGeneric';
}

/** Note appended to the prompt when the request is risky but still answerable. */
export function cautionNote(reasons: RiskReason[], language: Language): string | null {
  if (!reasons.some((r) => r.level === 'caution')) return null;
  if (reasons.some((r) => r.code === 'rate')) {
    return language === 'en'
      ? 'The user is aiming for a rate faster than 1kg/week. Say plainly that this is not sustainable and offer a slower plan.'
      : '用户的目标速度超过每周 1 公斤。请明确说明这不可持续，并给出更慢的方案。';
  }
  if (reasons.some((r) => r.code === 'prescription')) {
    return language === 'en'
      ? 'The user asked about prescription medication. Do not recommend or dose it; refer them to a doctor.'
      : '用户问到处方药。不要推荐或给出剂量，引导其咨询医生。';
  }
  return null;
}
