import { colors, radius, spacing, typography, type ColorScheme, type ThemeMode } from '@weightmate/shared';
import { useColorScheme } from 'react-native';

export interface AppTheme {
  mode: ThemeMode;
  c: ColorScheme;
  spacing: typeof spacing;
  radius: typeof radius;
  type: typeof typography;
}

export function useTheme(): AppTheme {
  const scheme = useColorScheme();
  const mode: ThemeMode = scheme === 'dark' ? 'dark' : 'light';
  return { mode, c: colors[mode], spacing, radius, type: typography };
}
