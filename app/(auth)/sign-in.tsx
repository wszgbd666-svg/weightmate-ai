import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native';
import { Screen, Banner, Button, Card, Chip, TextField } from '../../src/components/ui';
import { toE164 } from '../../src/data/auth';
import { isSupabaseConfigured } from '../../src/lib/env';
import { useI18n } from '../../src/i18n';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme';

const DIAL_CODES = ['+86', '+1', '+44', '+49', '+81', '+82', '+65', '+61'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Method = 'phone' | 'email';

export default function SignIn() {
  const { c, spacing } = useTheme();
  const { t } = useI18n();
  const router = useRouter();
  const {
    phase,
    sendOtp,
    verifyOtp,
    sendEmailCode,
    verifyEmailCode,
    signInLocal,
    error,
    busy,
    clearError,
  } = useApp();

  // Email first: it works without an SMS provider, which is the default state of
  // a fresh Supabase project. Phone stays one tap away for when SMS is wired up.
  const [method, setMethod] = useState<Method>('email');
  const [dialCode, setDialCode] = useState('+86');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<'input' | 'code'>('input');
  const [countdown, setCountdown] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  // Sign-in lives on its own route, so a successful verify only flips provider
  // state — nothing navigates. Send the user back to `/`, which re-resolves the
  // phase and forwards to onboarding or the tabs.
  useEffect(() => {
    if (phase === 'ready' || phase === 'onboarding') {
      router.replace('/');
    }
  }, [phase, router]);

  const e164 = toE164(dialCode, phone);
  const trimmedEmail = email.trim().toLowerCase();

  const switchMethod = (next: Method) => {
    setMethod(next);
    setStage('input');
    setCode('');
    setLocalError(null);
    clearError();
  };

  const handleSend = async () => {
    clearError();
    setLocalError(null);

    if (method === 'phone') {
      if (!e164) {
        setLocalError(t('auth.invalidPhone'));
        return;
      }
      try {
        await sendOtp(e164);
        setStage('code');
        setCountdown(60);
      } catch {
        // surfaced from the provider
      }
      return;
    }

    if (!EMAIL_RE.test(trimmedEmail)) {
      setLocalError(t('auth.invalidEmail'));
      return;
    }
    try {
      await sendEmailCode(trimmedEmail);
      setStage('code');
      setCountdown(60);
    } catch {
      // surfaced from the provider
    }
  };

  const handleVerify = async () => {
    clearError();
    setLocalError(null);
    // Supabase's OTP length is configurable (6-10 digits), so validate a range
    // instead of hard-coding 6 — otherwise a 8-digit project code is rejected.
    const digits = code.replace(/\D/g, '');
    if (digits.length < 6 || digits.length > 10) {
      setLocalError(t('auth.invalidCode'));
      return;
    }
    try {
      if (method === 'phone') {
        if (!e164) return;
        await verifyOtp(e164, digits);
      } else {
        await verifyEmailCode(trimmedEmail, digits);
      }
    } catch {
      setLocalError(t('auth.invalidCode'));
    }
  };

  const identity = method === 'phone' ? `${dialCode} ${phone}` : trimmedEmail;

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
            stage === 'input' ? (
              <>
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <Chip
                    label={t('auth.methodEmail')}
                    active={method === 'email'}
                    onPress={() => switchMethod('email')}
                  />
                  <Chip
                    label={t('auth.methodPhone')}
                    active={method === 'phone'}
                    onPress={() => switchMethod('phone')}
                  />
                </View>

                {method === 'email' ? (
                  <>
                    <TextField
                      label={t('auth.email')}
                      value={email}
                      onChangeText={setEmail}
                      placeholder={t('auth.emailPlaceholder')}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      error={localError ?? error}
                    />
                    <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('auth.emailHint')}</Text>
                  </>
                ) : (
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
                  </>
                )}

                <Button label={t('auth.sendCode')} onPress={handleSend} loading={busy} />
              </>
            ) : (
              <>
                <Text style={{ color: c.textSecondary, fontSize: 14 }}>
                  {method === 'email'
                    ? t('auth.emailSent', { email: identity })
                    : `${dialCode} ${phone}`}
                </Text>
                <TextField
                  label={t('auth.code')}
                  value={code}
                  onChangeText={setCode}
                  placeholder={t('auth.codePlaceholder')}
                  keyboardType="number-pad"
                  maxLength={10}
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
                <Pressable onPress={() => setStage('input')} style={{ alignItems: 'center' }}>
                  <Text style={{ color: c.textTertiary, fontSize: 13 }}>{t('common.back')}</Text>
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
