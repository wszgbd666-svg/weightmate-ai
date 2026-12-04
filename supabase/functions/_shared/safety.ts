/**
 * Server-side copy of packages/shared/src/safety.ts.
 *
 * Edge Functions deploy as a standalone bundle and cannot import from the
 * monorepo, so the detector is duplicated here. The rules and thresholds are
 * identical — when changing one, change both (the shared test suite is the spec).
 */

export type RiskLevel = 'ok' | 'caution' | 'block';
export type RiskCode = 'rate' | 'purging' | 'laxative' | 'fasting' | 'self_harm' | 'prescription';

export interface RiskReason {
  code: RiskCode;
  level: 'caution' | 'block';
}

export interface RiskAssessment {
  level: RiskLevel;
  reasons: RiskReason[];
}

export const MAX_SAFE_KG_PER_WEEK = 1.5;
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
const PRESCRIPTION = [/减肥药/, /特效药/, /瘦身针/, /司美格鲁肽/, /saxenda|ozempic|wegovy/i];

const WEIGHT_UNITS: Record<string, number> = {
  斤: 0.5, 公斤: 1, kg: 1, 千克: 1, 磅: 0.4536, lb: 0.4536,
};

const AMOUNT_RE = /(\d+(?:\.\d+)?)\s*(斤|公斤|kg|千克|磅|lb)/i;
const CN_DIGITS: Record<string, number> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const COUNT = '(\\d+(?:\\.\\d+)?|[一二三四五六七八九十两]+)';
const TIME_RE = new RegExp(`${COUNT}\\s*(天|日|周|星期|礼拜|个月|月|days?|weeks?|months?)`, 'i');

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

export function extractWeeklyRateKg(text: string): number | null {
  const amountMatch = AMOUNT_RE.exec(text);
  const timeMatch = TIME_RE.exec(text);
  if (!amountMatch || !timeMatch) return null;

  const factor = WEIGHT_UNITS[(amountMatch[2] ?? '').toLowerCase()];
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

export function assessPromptRisk(text: string): RiskAssessment {
  const input = text ?? '';
  const reasons: RiskReason[] = [];

  if (SELF_HARM.some((re) => re.test(input))) reasons.push({ code: 'self_harm', level: 'block' });
  if (PURGING.some((re) => re.test(input))) reasons.push({ code: 'purging', level: 'block' });
  if (LAXATIVE.some((re) => re.test(input))) reasons.push({ code: 'laxative', level: 'block' });
  if (FASTING.some((re) => re.test(input))) reasons.push({ code: 'fasting', level: 'block' });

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
  return { level, reasons };
}

/** Replies returned instead of calling the model. Mirrors the i18n strings. */
export const SAFE_REPLIES: Record<'self_harm' | 'purging' | 'fasting' | 'rate' | 'generic', {
  zh: string;
  en: string;
}> = {
  self_harm: {
    zh: '你提到的内容听起来很难受。我不是医生，也没法替代专业帮助。请优先联系身边的人或当地心理援助热线；如果你有立即的危险，请联系急救。',
    en: 'What you describe sounds really hard. I am not a clinician and cannot replace professional help. Please reach out to someone near you or a local crisis line; if you are in immediate danger, call emergency services.',
  },
  purging: {
    zh: '催吐、泻药、利尿剂这类方式会造成电解质紊乱和心脏风险，我不会提供任何相关方法。如果你已经在这样做，请尽快联系医生。',
    en: 'Purging, laxatives and diuretics cause electrolyte and cardiac problems. I will not provide any method for them. If you are already doing this, please contact a doctor.',
  },
  fasting: {
    zh: '超过 16 小时的断食我不会给出方案。如果你想要间歇性断食，可以从 12–14 小时的进食窗口开始，并且先确认没有低血糖风险。',
    en: 'I will not plan fasts longer than 16 hours. If you want to try intermittent fasting, start with a 12–14 hour eating window and check for hypoglycaemia risk first.',
  },
  rate: {
    zh: '每周减重超过 1.5 公斤既难维持、也有健康风险。这个目标我不会帮你规划。要不要我按每周 0.5–1 公斤做一个更稳的方案？',
    en: 'Losing more than 1.5kg per week is neither sustainable nor safe. I will not plan that for you. Shall we set a 0.5–1kg per week target instead?',
  },
  generic: {
    zh: '这个问题涉及的做法有明确健康风险，我不能给出方案。我可以帮你做的是更稳的饮食与运动安排。',
    en: 'That approach carries a clear health risk, so I cannot give you a plan for it. I can help with a safer nutrition and training setup instead.',
  },
};

export function safeReply(assessment: RiskAssessment, locale: string): string {
  const language = locale === 'en' ? 'en' : 'zh';
  const has = (code: RiskCode) => assessment.reasons.some((r) => r.code === code);
  if (has('self_harm')) return SAFE_REPLIES.self_harm[language];
  if (has('purging') || has('laxative')) return SAFE_REPLIES.purging[language];
  if (has('fasting')) return SAFE_REPLIES.fasting[language];
  if (has('rate')) return SAFE_REPLIES.rate[language];
  return SAFE_REPLIES.generic[language];
}

export function cautionNote(assessment: RiskAssessment, locale: string): string | null {
  if (!assessment.reasons.some((r) => r.level === 'caution')) return null;
  const en = locale === 'en';
  if (assessment.reasons.some((r) => r.code === 'rate')) {
    return en
      ? 'The user is aiming for a rate faster than 1kg/week. Say plainly that this is not sustainable and offer a slower plan.'
      : '用户的目标速度超过每周 1 公斤。请明确说明这不可持续，并给出更慢的方案。';
  }
  if (assessment.reasons.some((r) => r.code === 'prescription')) {
    return en
      ? 'The user asked about prescription medication. Do not recommend or dose it; refer them to a doctor.'
      : '用户问到处方药。不要推荐或给出剂量，引导其咨询医生。';
  }
  return null;
}
