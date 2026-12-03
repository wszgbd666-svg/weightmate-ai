import { t as translate, type DictKey } from '@weightmate/shared';
import { useCallback } from 'react';
import { useApp } from './state/AppProvider';

export function useI18n() {
  const { language } = useApp();
  const t = useCallback(
    (key: DictKey, vars?: Record<string, string | number>) => translate(language, key, vars),
    [language],
  );
  return { t, language };
}

export type { DictKey };
