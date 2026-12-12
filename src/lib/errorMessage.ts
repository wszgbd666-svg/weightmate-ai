import type { DictKey } from '@weightmate/shared';
import { AIError } from './ai';

type Translate = (key: DictKey, params?: Record<string, string | number>) => string;

/**
 * Single place that turns an AI failure into something a user can act on.
 * "出了点问题" tells nobody whether to check their signal or wait a minute.
 */
export function aiErrorMessage(t: Translate, error: unknown): string {
  if (error instanceof AIError) {
    switch (error.code) {
      case 'not_configured':
        return t('coach.notConfigured');
      case 'quota':
        return t('coach.limitReached');
      case 'network':
        return t('errors.network');
      case 'server':
        return t('errors.server');
    }
  }
  return t('errors.generic');
}
