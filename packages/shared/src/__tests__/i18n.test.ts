import { describe, expect, it } from './harness';
import { en, zh, t } from '../i18n/index';
import { colors, lightColors, darkColors } from '../tokens';

describe('i18n', () => {
  it('has identical key sets in zh and en', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  });

  it('has no empty strings', () => {
    for (const [key, value] of Object.entries({ ...zh, ...en })) {
      expect(value.trim().length, `empty translation for ${key}`).toBeGreaterThan(0);
    }
  });

  it('interpolates variables', () => {
    expect(t('zh', 'auth.resendIn', { seconds: 30 })).toBe('30 秒后可重发');
    expect(t('en', 'auth.resendIn', { seconds: 30 })).toBe('Resend in 30s');
  });

  it('falls back to the key instead of throwing', () => {
    // @ts-expect-error deliberately invalid key
    expect(t('en', 'does.not.exist')).toBe('does.not.exist');
  });

  it('keeps placeholders consistent between locales', () => {
    const placeholders = (s: string) => (s.match(/\{[a-zA-Z]+\}/g) ?? []).sort();
    for (const key of Object.keys(zh) as (keyof typeof zh)[]) {
      expect(placeholders(en[key]), `placeholder mismatch for ${key}`).toEqual(
        placeholders(zh[key]),
      );
    }
  });
});

describe('design tokens', () => {
  it('defines every colour token in both themes', () => {
    expect(Object.keys(lightColors).sort()).toEqual(Object.keys(darkColors).sort());
    expect(colors.light.canvas).not.toBe(colors.dark.canvas);
  });
  it('uses accessible contrast for primary text', () => {
    const luminance = (hex: string) => {
      const n = parseInt(hex.slice(1), 16);
      const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    expect(ratio(lightColors.text, lightColors.canvas)).toBeGreaterThan(7);
    expect(ratio(darkColors.text, darkColors.canvas)).toBeGreaterThan(7);
    expect(ratio(lightColors.textSecondary, lightColors.canvas)).toBeGreaterThan(4.5);
  });
});
