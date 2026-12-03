/**
 * Design tokens — the single source of truth for both the app and the admin console.
 * Apple Health clarity × Whoop technical precision × MyFitnessPal density.
 */

export type ThemeMode = 'light' | 'dark';

export interface ColorScheme {
  /** Page background */
  canvas: string;
  /** Card / elevated surface */
  surface: string;
  /** Secondary surface (inputs, chips, chart wells) */
  surfaceMuted: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  /** Health accent — the only saturated colour in the system */
  accent: string;
  accentSoft: string;
  accentContrast: string;
  success: string;
  warning: string;
  danger: string;
  /** Chart series */
  series1: string;
  series2: string;
  series3: string;
  series4: string;
  /** Gradient stops for the hero metric */
  gradientFrom: string;
  gradientTo: string;
  overlay: string;
}

export const lightColors: ColorScheme = {
  canvas: '#F6F7F9',
  surface: '#FFFFFF',
  surfaceMuted: '#F1F3F5',
  border: '#E7EAEE',
  borderStrong: '#D4D9E0',
  text: '#0F1419',
  textSecondary: '#5B6472',
  textTertiary: '#98A1AE',
  accent: '#16A34A',
  accentSoft: '#E7F6EC',
  accentContrast: '#FFFFFF',
  success: '#16A34A',
  warning: '#D97706',
  danger: '#DC2626',
  series1: '#16A34A',
  series2: '#0EA5E9',
  series3: '#8B5CF6',
  series4: '#F59E0B',
  gradientFrom: '#16A34A',
  gradientTo: '#0D9488',
  overlay: 'rgba(15,20,25,0.45)',
};

export const darkColors: ColorScheme = {
  canvas: '#0B0F12',
  surface: '#141A1F',
  surfaceMuted: '#1C242B',
  border: '#232C34',
  borderStrong: '#33404A',
  text: '#F2F5F7',
  textSecondary: '#9AA6B2',
  textTertiary: '#6B7784',
  accent: '#34D399',
  accentSoft: 'rgba(52,211,153,0.14)',
  accentContrast: '#04140C',
  success: '#34D399',
  warning: '#FBBF24',
  danger: '#F87171',
  series1: '#34D399',
  series2: '#38BDF8',
  series3: '#A78BFA',
  series4: '#FBBF24',
  gradientFrom: '#34D399',
  gradientTo: '#22D3EE',
  overlay: 'rgba(0,0,0,0.6)',
};

export const colors = { light: lightColors, dark: darkColors } as const;

/** 4pt base scale. */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  '2xl': 24,
  '3xl': 32,
  '4xl': 40,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  '2xl': 28,
  pill: 999,
} as const;

export const typography = {
  display: { fontSize: 40, lineHeight: 44, fontWeight: '700' as const, letterSpacing: -1 },
  h1: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const, letterSpacing: -0.4 },
  h2: { fontSize: 22, lineHeight: 28, fontWeight: '600' as const, letterSpacing: -0.2 },
  h3: { fontSize: 17, lineHeight: 22, fontWeight: '600' as const },
  body: { fontSize: 15, lineHeight: 21, fontWeight: '400' as const },
  bodyStrong: { fontSize: 15, lineHeight: 21, fontWeight: '600' as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const },
  micro: { fontSize: 11, lineHeight: 14, fontWeight: '600' as const, letterSpacing: 0.4 },
  metric: { fontSize: 30, lineHeight: 34, fontWeight: '700' as const, letterSpacing: -0.8 },
} as const;

/** Font families resolve to the platform system face — no bundled font files. */
export const fontFamily = {
  regular: undefined as string | undefined,
  medium: undefined as string | undefined,
  mono: 'ui-monospace',
} as const;

export const elevation = {
  none: {},
  card: {
    shadowColor: '#0B1B2B',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  sheet: {
    shadowColor: '#0B1B2B',
    shadowOpacity: 0.12,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
} as const;

export const chart = {
  lineWidth: 2.5,
  avgLineWidth: 1.5,
  pointRadius: 3,
  height: 180,
} as const;

export type Theme = {
  mode: ThemeMode;
  colors: ColorScheme;
  spacing: typeof spacing;
  radius: typeof radius;
  typography: typeof typography;
  elevation: typeof elevation;
};
