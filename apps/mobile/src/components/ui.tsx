import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../theme';

export function Screen({
  children,
  scroll = true,
  padded = true,
  refreshing = false,
  onRefresh,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  padded?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const { c, spacing } = useTheme();
  const content: StyleProp<ViewStyle> = [
    padded && { paddingHorizontal: spacing.lg, paddingBottom: spacing['3xl'] },
    { gap: spacing.md },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.canvas }} edges={['top']}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={content}
          showsVerticalScrollIndicator={false}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.accent} />
            ) : undefined
          }
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[{ flex: 1 }, content]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

export function Card({
  children,
  style,
  onPress,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
}) {
  const { c, radius, spacing } = useTheme();
  const base: StyleProp<ViewStyle> = [
    {
      backgroundColor: c.surface,
      borderRadius: radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      padding: spacing.lg,
      gap: spacing.md,
    },
    style,
  ];
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [base, pressed && { opacity: 0.85 }]}>
        {children}
      </Pressable>
    );
  }
  return <View style={base}>{children}</View>;
}

export function SectionHeader({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  const { c, spacing } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: spacing.sm,
        marginBottom: -spacing.xs,
      }}
    >
      <Text style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>{title}</Text>
      {action ? (
        <Pressable onPress={onAction} hitSlop={8}>
          <Text style={{ color: c.accent, fontSize: 14, fontWeight: '600' }}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  full = true,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  full?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { c, radius, spacing } = useTheme();
  const isDisabled = disabled || loading;

  const background =
    variant === 'primary' ? c.accent : variant === 'danger' ? c.danger : 'transparent';
  const textColor =
    variant === 'primary' ? c.accentContrast : variant === 'danger' ? '#FFFFFF' : c.accent;
  const border = variant === 'secondary' ? c.borderStrong : 'transparent';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      onPress={onPress}
      disabled={isDisabled}
      style={({ pressed }) => [
        {
          backgroundColor: background,
          borderColor: border,
          borderWidth: variant === 'secondary' ? StyleSheet.hairlineWidth : 0,
          borderRadius: radius.md,
          paddingVertical: spacing.md + 2,
          paddingHorizontal: spacing.lg,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: isDisabled ? 0.45 : pressed ? 0.85 : 1,
          alignSelf: full ? 'stretch' : 'flex-start',
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={textColor} />
      ) : (
        <Text style={{ color: textColor, fontSize: 16, fontWeight: '600' }}>{label}</Text>
      )}
    </Pressable>
  );
}

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  suffix,
  error,
  autoFocus,
  multiline,
  maxLength,
  autoCapitalize,
  autoCorrect,
  secureTextEntry,
  style,
}: {
  label?: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: KeyboardTypeOptions;
  suffix?: string;
  error?: string | null;
  autoFocus?: boolean;
  multiline?: boolean;
  maxLength?: number;
  /** Email fields need 'none' so the keyboard stops capitalising the first letter. */
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  secureTextEntry?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { c, radius, spacing } = useTheme();
  return (
    <View style={[{ gap: spacing.xs }, style]}>
      {label ? (
        <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>{label}</Text>
      ) : null}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: c.surfaceMuted,
          borderRadius: radius.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: error ? c.danger : c.border,
          paddingHorizontal: spacing.md,
        }}
      >
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={c.textTertiary}
          keyboardType={keyboardType}
          autoFocus={autoFocus}
          multiline={multiline}
          maxLength={maxLength}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          secureTextEntry={secureTextEntry}
          style={{
            flex: 1,
            paddingVertical: spacing.md,
            color: c.text,
            fontSize: 16,
            minHeight: multiline ? 72 : undefined,
            textAlignVertical: multiline ? 'top' : 'center',
          }}
        />
        {suffix ? (
          <Text style={{ color: c.textTertiary, fontSize: 14, marginLeft: spacing.xs }}>{suffix}</Text>
        ) : null}
      </View>
      {error ? <Text style={{ color: c.danger, fontSize: 12 }}>{error}</Text> : null}
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { c, radius, spacing } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: c.surfaceMuted,
        borderRadius: radius.md,
        padding: 3,
        gap: 2,
      }}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            style={{
              flex: 1,
              paddingVertical: spacing.sm,
              borderRadius: radius.sm,
              backgroundColor: active ? c.surface : 'transparent',
              alignItems: 'center',
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: active ? c.text : c.textSecondary,
                fontSize: 13,
                fontWeight: active ? '600' : '500',
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ProgressBar({
  value,
  color,
  height = 8,
  track,
}: {
  value: number;
  color?: string;
  height?: number;
  track?: string;
}) {
  const { c, radius } = useTheme();
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <View
      style={{
        height,
        borderRadius: radius.pill,
        backgroundColor: track ?? c.surfaceMuted,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          width: `${pct * 100}%`,
          height: '100%',
          borderRadius: radius.pill,
          backgroundColor: color ?? c.accent,
        }}
      />
    </View>
  );
}

export function StatTile({
  label,
  value,
  unit,
  delta,
  empty = false,
}: {
  label: string;
  value: string;
  unit?: string;
  delta?: { text: string; positive: boolean } | null;
  empty?: boolean;
}) {
  const { c, spacing } = useTheme();
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={{ color: c.textTertiary, fontSize: 12, fontWeight: '500' }}>{label}</Text>
      {empty ? (
        <Text style={{ color: c.textTertiary, fontSize: 15, fontWeight: '500' }}>—</Text>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
          <Text style={{ color: c.text, fontSize: 20, fontWeight: '700' }}>{value}</Text>
          {unit ? <Text style={{ color: c.textSecondary, fontSize: 12 }}>{unit}</Text> : null}
        </View>
      )}
      {delta ? (
        <Text
          style={{
            color: delta.positive ? c.success : c.textSecondary,
            fontSize: 11,
            fontWeight: '600',
          }}
        >
          {delta.text}
        </Text>
      ) : (
        <View style={{ height: 14 }} />
      )}
      <View style={{ height: spacing.xs }} />
    </View>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  const { c, spacing } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: spacing.xl, gap: spacing.xs }}>
      <Text style={{ color: c.textSecondary, fontSize: 15, fontWeight: '600' }}>{title}</Text>
      {hint ? (
        <Text style={{ color: c.textTertiary, fontSize: 13, textAlign: 'center' }}>{hint}</Text>
      ) : null}
    </View>
  );
}

export function Chip({
  label,
  active = false,
  onPress,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
}) {
  const { c, radius, spacing } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={{
        paddingHorizontal: spacing.md,
        paddingVertical: spacing.sm,
        borderRadius: radius.pill,
        backgroundColor: active ? c.accentSoft : c.surfaceMuted,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: active ? c.accent : c.border,
      }}
    >
      <Text
        style={{
          color: active ? c.accent : c.textSecondary,
          fontSize: 13,
          fontWeight: active ? '600' : '500',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function Banner({
  tone = 'info',
  title,
  body,
}: {
  tone?: 'info' | 'warning' | 'danger';
  title?: string;
  body: string;
}) {
  const { c, radius, spacing } = useTheme();
  const color = tone === 'danger' ? c.danger : tone === 'warning' ? c.warning : c.textSecondary;
  return (
    <View
      style={{
        backgroundColor: c.surfaceMuted,
        borderRadius: radius.md,
        borderLeftWidth: 3,
        borderLeftColor: color,
        padding: spacing.md,
        gap: 2,
      }}
    >
      {title ? (
        <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>{title}</Text>
      ) : null}
      <Text style={{ color: c.textSecondary, fontSize: 12, lineHeight: 17 }}>{body}</Text>
    </View>
  );
}

export function Divider() {
  const { c } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border }} />;
}

export function Row({
  children,
  style,
  justify = 'space-between',
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  justify?: ViewStyle['justifyContent'];
}) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: justify }, style]}>
      {children}
    </View>
  );
}

export function ValueText({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  const { c } = useTheme();
  return <Text style={[{ color: c.text, fontSize: 16, fontWeight: '600' }, style]}>{children}</Text>;
}

export function LabelText({ children }: { children: React.ReactNode }) {
  const { c } = useTheme();
  return <Text style={{ color: c.textSecondary, fontSize: 14 }}>{children}</Text>;
}
