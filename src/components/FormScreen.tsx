import { useRouter } from 'expo-router';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../i18n';
import { useTheme } from '../theme';
import { Button, Screen } from './ui';

/**
 * Shared shell for the record modals: title row with a close affordance and a
 * pinned primary action so a form is never a dead end.
 */
export function FormScreen({
  title,
  children,
  onSave,
  saving = false,
  canSave = true,
  saveLabel,
}: {
  title: string;
  children: React.ReactNode;
  onSave: () => void;
  saving?: boolean;
  canSave?: boolean;
  saveLabel?: string;
}) {
  const { c, spacing } = useTheme();
  const { t } = useI18n();
  const router = useRouter();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.canvas }} edges={['top', 'bottom']}>
      <Screen padded>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: spacing.sm,
          }}
        >
          <Text style={{ color: c.text, fontSize: 22, fontWeight: '700', letterSpacing: -0.3 }}>
            {title}
          </Text>
          <Pressable onPress={() => router.back()} hitSlop={12}>
            <Text style={{ color: c.textSecondary, fontSize: 15 }}>{t('common.close')}</Text>
          </Pressable>
        </View>

        {children}

        <Button
          label={saveLabel ?? t('common.save')}
          onPress={onSave}
          loading={saving}
          disabled={!canSave}
        />
        <View style={{ height: spacing.lg }} />
      </Screen>
    </SafeAreaView>
  );
}
