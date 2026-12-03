import type { Language } from '../types';
import { en } from './en';
import { zh, type Dict, type DictKey } from './zh';

export { zh, en };
export type { Dict, DictKey };

const DICTS: Record<Language, Dict> = { zh, en };

export function isDictKey(value: string): value is DictKey {
  return value in zh;
}

/**
 * Translate a key. Unknown keys return the key itself instead of throwing, so a
 * missing string never crashes a screen — the test suite catches parity instead.
 */
export function t(
  language: Language,
  key: DictKey,
  vars?: Record<string, string | number>,
): string {
  const dict = DICTS[language] ?? zh;
  let out: string = dict[key] ?? zh[key] ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      out = out.replaceAll(`{${name}}`, String(value));
    }
  }
  return out;
}

export function createTranslator(language: Language) {
  return (key: DictKey, vars?: Record<string, string | number>) => t(language, key, vars);
}
