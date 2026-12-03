import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native';
import { Screen, Banner, Button, Card, Chip, TextField } from '../../src/components/ui';
import { toE164 } from '../../src/data/auth';
import { isSupabaseConfigured } from '../../src/lib/env';
import { useI18n } from '../../src/i18n';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme';

const DIAL_CODES = ['+86', '+1', '+44', '+49', '+81', '+82', '+65', '+61'];

export default function SignIn() {
  const { c, spacing } = useTheme();
  const { t } = useI18n();
  const { sendOtp, verifyOtp, signInLocal, error, busy, clearError } = useApp();

  const [dialCode, setDialCode] = useState('+86');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<'phone' | 'code'>('phone');
  const [countdown, setCountdown] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  const e164 = toE164(dialCode, phone);

  const handleSend = async () => {
    clearError();
    setLocalError(null);
    if (!e164) {
      setLocalError(t('auth.invalidPhone'));
      return;
    }
    try {
      await sendOtp(e164);
      setStage('code');
      setCountdown(60);
    } catch {
      // error is surfaced from the provider
    }
  };

  const handleVerify = async () => {
    clearError();
    setLocalError(null);
    if (!e164) return;
    if (code.replace(/\D/g, '').length !== 6) {
      setLocalError(t('auth.invalidCode'));
      return;
    }
    try {
      await verifyOtp(e164, code.replace(/\D/g, ''));
    } catch {
      setLocalError(t('auth.invalidCode'));
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <View style={{ paddingTop: spacing['3xl'], gap: spacing.xs }}>
          <Text style={{ color: c.accent, fontSize: 13, fontWeight: '700', letterSpacing: 1.2 }}>
            WEIGHTMATE AI
          </Text>
          <Text style={{ color: c.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.6 }}>
            {t('auth.title')}
          </Text>
          <Text style={{ color: c.textSecondary, fontSize: 15 }}>{t('auth.subtitle')}</Text>
        </View>

        {!isSupabaseConfigured ? (
          <Banner tone="warning" title={t('auth.localMode')} body={t('auth.localModeHint')} />
        ) : null}

        <Card style={{ gap: spacing.lg }}>
          {isSupabaseConfigured ? (
            stage === 'phone' ? (
              <>
                <View style={{ gap: spacing.sm }}>
                  <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>
                    {t('auth.phone')}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
                    {DIAL_CODES.map((item) => (
                      <Chip
                        key={item}
                        label={item}
                        active={item === dialCode}
                        onPress={() => setDialCode(item)}
                      />
                    ))}
                  </View>
                </View>
                <TextField
                  value={phone}
                  onChangeText={setPhone}
                  placeholder={t('auth.phonePlaceholder')}
                  keyboardType="phone-pad"
                  error={localError ?? error}
                />
                <Button label={t('auth.sendCode')} onPress={handleSend} loading={busy} />
              </>
            ) : (
              <>
                <Text style={{ color: c.textSecondary, fontSize: 14 }}>
                  {dialCode} {phone}
                </Text>
                <TextField
                  label={t('auth.code')}
                  value={code}
                  onChangeText={setCode}
                  placeholder={t('auth.codePlaceholder')}
                  keyboardType="number-pad"
                  maxLength={6}
                  autoFocus
                  error={localError ?? error}
                />
                <Button label={t('auth.verify')} onPress={handleVerify} loading={busy} />
                <Pressable
                  disabled={countdown > 0}
                  onPress={handleSend}
                  style={{ alignItems: 'center' }}
                >
                  <Text style={{ color: countdown > 0 ? c.textTertiary : c.accent, fontSize: 14 }}>
                    {countdown > 0 ? t('auth.resendIn', { seconds: countdown }) : t('auth.resend')}
                  </Text>
                </Pressable>
              </>
            )
          ) : (
            <Button label={t('auth.continueLocal')} onPress={() => void signInLocal()} loading={busy} />
          )}
        </Card>

        <Text style={{ color: c.textTertiary, fontSize: 12, lineHeight: 18, textAlign: 'center' }}>
          {t('safety.disclaimer')}
        </Text>
      </Screen>
    </KeyboardAvoidingView>
  );
}
