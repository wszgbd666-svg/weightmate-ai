import { bmi as calcBmi, deviceTimeZone, fromDisplay, unitLabel, type ActivityLevel, type GoalType, type Sex, type UnitSystem } from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Banner, Button, Card, ProgressBar, Row, Screen, Segmented, TextField } from '../src/components/ui';
import { useI18n } from '../src/i18n';
import { useApp } from '../src/state/AppProvider';
import { useTheme } from '../src/theme';

const num = (value: string): number | null => {
  const n = Number(value.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TOTAL_STEPS = 4;

export default function Onboarding() {
  const { c, spacing } = useTheme();
  const { t, language } = useI18n();
  const router = useRouter();
  const { saveProfile, saveGoal, addRecord, busy, profile } = useApp();

  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [sex, setSex] = useState<Sex>('female');
  const [birthDate, setBirthDate] = useState('');
  const [unitSystem, setUnitSystem] = useState<UnitSystem>(profile?.unitSystem ?? 'metric');
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [activity, setActivity] = useState<ActivityLevel>('light');
  const [goalType, setGoalType] = useState<GoalType>('lose');
  const [targetWeight, setTargetWeight] = useState('');
  const [error, setError] = useState<string | null>(null);

  const heightCm = height ? fromDisplay(num(height) ?? 0, 'height', unitSystem) : null;
  const weightKg = weight ? fromDisplay(num(weight) ?? 0, 'weight', unitSystem) : null;
  const targetKg = targetWeight ? fromDisplay(num(targetWeight) ?? 0, 'weight', unitSystem) : null;
  const bmiPreview = heightCm && weightKg ? calcBmi(weightKg, heightCm) : null;

  /** Validates only the current step, so the user is never blocked by a field they cannot see. */
  const validateStep = (): string | null => {
    if (step === 0) return null; // nickname is optional

    if (step === 1) {
      if (!DATE_RE.test(birthDate)) return `${t('onboarding.birthDate')}: YYYY-MM-DD`;
      const born = new Date(`${birthDate}T00:00:00Z`);
      const now = new Date();
      if (Number.isNaN(born.getTime()) || born.getTime() > now.getTime()) {
        return `${t('onboarding.birthDate')}: ${t('errors.outOfRange')}`;
      }
      if (now.getUTCFullYear() - born.getUTCFullYear() > 120) {
        return `${t('onboarding.birthDate')}: ${t('errors.outOfRange')}`;
      }
      if (!heightCm || heightCm < 100 || heightCm > 250) {
        return `${t('onboarding.height')}: ${t('errors.outOfRange')}`;
      }
      return null;
    }

    if (step === 2) {
      if (!weightKg || weightKg < 25 || weightKg > 350) {
        return `${t('onboarding.weight')}: ${t('errors.outOfRange')}`;
      }
      return null;
    }

    if (goalType !== 'maintain' && (!targetKg || targetKg < 25 || targetKg > 350)) {
      return `${t('onboarding.targetWeight')}: ${t('errors.outOfRange')}`;
    }
    return null;
  };

  const submit = async () => {
    if (!heightCm || !weightKg) return;
    setError(null);
    try {
      await saveProfile({
        displayName: name.trim() || null,
        sex,
        birthDate,
        heightCm: Math.round(heightCm * 10) / 10,
        unitSystem,
        language,
        activityLevel: activity,
        // The AI daily quota is evaluated on this timezone, server-side.
        timezone: deviceTimeZone(),
      });
      await saveGoal({
        type: goalType,
        startWeightKg: Math.round(weightKg * 10) / 10,
        targetWeightKg:
          goalType === 'maintain'
            ? Math.round(weightKg * 10) / 10
            : Math.round((targetKg ?? weightKg) * 10) / 10,
        targetDate: null,
        weeklyRateKg: goalType === 'lose' ? -0.5 : goalType === 'gain' ? 0.25 : 0,
      });
      await addRecord('weight', {
        measuredAt: new Date().toISOString(),
        weightKg: Math.round(weightKg * 10) / 10,
        bodyFatPct: null,
        muscleMassKg: null,
        note: null,
        source: 'manual',
      });
      router.replace('/(tabs)/home');
    } catch {
      setError(t('errors.generic'));
    }
  };

  const next = () => {
    const message = validateStep();
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    if (step === TOTAL_STEPS - 1) {
      void submit();
      return;
    }
    setStep((s) => s + 1);
  };

  const back = () => {
    setError(null);
    setStep((s) => Math.max(0, s - 1));
  };

  const headings = [
    { title: t('onboarding.welcomeTitle'), body: t('onboarding.welcomeBody') },
    { title: t('onboarding.basicsTitle'), body: t('onboarding.basicsBody') },
    { title: t('onboarding.currentTitle'), body: t('onboarding.currentBody') },
    { title: t('onboarding.goalTitle'), body: t('onboarding.goalBody') },
  ];

  const heading = headings[step] ?? headings[0] ?? { title: '', body: '' };

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Screen>
        <View style={{ paddingTop: spacing.xl, gap: spacing.sm }}>
          <Row>
            <Text style={{ color: c.textTertiary, fontSize: 11 }}>
              {t('onboarding.stepOf', { current: step + 1, total: TOTAL_STEPS })}
            </Text>
            <Text style={{ color: c.textTertiary, fontSize: 11 }}>
              {Math.round(((step + 1) / TOTAL_STEPS) * 100)}%
            </Text>
          </Row>
          <ProgressBar value={(step + 1) / TOTAL_STEPS} color={c.accent} height={4} />
          <Text style={{ color: c.text, fontSize: 24, fontWeight: '700', letterSpacing: -0.4, marginTop: spacing.md }}>
            {heading.title}
          </Text>
          <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }}>{heading.body}</Text>
        </View>

        {step === 0 ? (
          <Card>
            <TextField
              label={t('onboarding.name')}
              value={name}
              onChangeText={setName}
              placeholder={t('common.optional')}
            />
            <Text style={{ color: c.textTertiary, fontSize: 12, lineHeight: 18 }}>
              接下来只需要身高、体重和目标，不用填饮食日记也能开始。
            </Text>
          </Card>
        ) : null}

        {step === 1 ? (
          <Card>
            <View style={{ gap: spacing.xs }}>
              <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>
                {t('onboarding.sex')}
              </Text>
              <Segmented
                value={sex}
                onChange={setSex}
                options={[
                  { value: 'female', label: t('onboarding.sexFemale') },
                  { value: 'male', label: t('onboarding.sexMale') },
                  { value: 'other', label: t('onboarding.sexOther') },
                ]}
              />
            </View>
            <TextField
              label={t('onboarding.birthDate')}
              value={birthDate}
              onChangeText={setBirthDate}
              placeholder="1995-06-15"
              keyboardType="numbers-and-punctuation"
            />
            <Segmented
              value={unitSystem}
              onChange={setUnitSystem}
              options={[
                { value: 'metric', label: 'kg / cm' },
                { value: 'imperial', label: 'lb / in' },
              ]}
            />
            <TextField
              label={t('onboarding.height')}
              value={height}
              onChangeText={setHeight}
              keyboardType="decimal-pad"
              suffix={unitLabel('height', unitSystem)}
            />
          </Card>
        ) : null}

        {step === 2 ? (
          <Card>
            <TextField
              label={t('onboarding.weight')}
              value={weight}
              onChangeText={setWeight}
              keyboardType="decimal-pad"
              suffix={unitLabel('weight', unitSystem)}
            />
            {bmiPreview ? (
              <Text style={{ color: c.textTertiary, fontSize: 12 }}>BMI ≈ {bmiPreview}</Text>
            ) : null}
            <View style={{ gap: spacing.xs }}>
              <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>
                {t('onboarding.activity')}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                {(['sedentary', 'light', 'moderate', 'active', 'very_active'] as ActivityLevel[]).map((level) => (
                  <Pressable
                    key={level}
                    onPress={() => setActivity(level)}
                    style={{
                      paddingHorizontal: spacing.md,
                      paddingVertical: spacing.sm,
                      borderRadius: 999,
                      backgroundColor: activity === level ? c.accentSoft : c.surfaceMuted,
                      borderWidth: 1,
                      borderColor: activity === level ? c.accent : 'transparent',
                    }}
                  >
                    <Text style={{ color: activity === level ? c.accent : c.textSecondary, fontSize: 13 }}>
                      {t(`activity.${level}`)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </Card>
        ) : null}

        {step === 3 ? (
          <Card>
            <View style={{ gap: spacing.xs }}>
              <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>
                {t('onboarding.goal')}
              </Text>
              <Segmented
                value={goalType}
                onChange={setGoalType}
                options={[
                  { value: 'lose', label: t('onboarding.goalLose') },
                  { value: 'maintain', label: t('onboarding.goalMaintain') },
                  { value: 'gain', label: t('onboarding.goalGain') },
                ]}
              />
            </View>
            {goalType !== 'maintain' ? (
              <TextField
                label={t('onboarding.targetWeight')}
                value={targetWeight}
                onChangeText={setTargetWeight}
                keyboardType="decimal-pad"
                suffix={unitLabel('weight', unitSystem)}
              />
            ) : null}
            <Text style={{ color: c.textTertiary, fontSize: 12, lineHeight: 18 }}>
              按每周 {goalType === 'lose' ? '0.5' : goalType === 'gain' ? '0.25' : '0'} kg 的节奏计算，之后可以调整。
            </Text>
          </Card>
        ) : null}

        {error ? <Banner tone="danger" body={error} /> : null}

        <Row style={{ gap: spacing.sm }}>
          {step > 0 ? (
            <View style={{ flex: 1 }}>
              <Button label={t('onboarding.back')} variant="secondary" onPress={back} />
            </View>
          ) : null}
          <View style={{ flex: 2 }}>
            <Button
              label={step === TOTAL_STEPS - 1 ? t('onboarding.finish') : t('onboarding.next')}
              onPress={next}
              loading={busy}
            />
          </View>
        </Row>
      </Screen>
    </View>
  );
}
