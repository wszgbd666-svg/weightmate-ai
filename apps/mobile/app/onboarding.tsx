import { bmi as calcBmi, deviceTimeZone, fromDisplay, unitLabel, type ActivityLevel, type GoalType, type Sex, type UnitSystem } from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Banner, Button, Card, Screen, Segmented, TextField } from '../src/components/ui';
import { useI18n } from '../src/i18n';
import { useApp } from '../src/state/AppProvider';
import { useTheme } from '../src/theme';

const num = (value: string): number | null => {
  const n = Number(value.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default function Onboarding() {
  const { c, spacing } = useTheme();
  const { t, language } = useI18n();
  const router = useRouter();
  const { saveProfile, saveGoal, addRecord, busy, profile } = useApp();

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

  const submit = async () => {
    setError(null);
    if (!heightCm || heightCm < 100 || heightCm > 250) {
      setError(`${t('onboarding.height')}: ${t('errors.outOfRange')}`);
      return;
    }
    if (!weightKg || weightKg < 25 || weightKg > 350) {
      setError(`${t('onboarding.weight')}: ${t('errors.outOfRange')}`);
      return;
    }
    if (!DATE_RE.test(birthDate)) {
      setError(`${t('onboarding.birthDate')}: YYYY-MM-DD`);
      return;
    }
    // Audit finding N4: a future or absurd date would silently produce a null BMR.
    const born = new Date(`${birthDate}T00:00:00Z`);
    const now = new Date();
    if (Number.isNaN(born.getTime()) || born.getTime() > now.getTime()) {
      setError(`${t('onboarding.birthDate')}: ${t('errors.outOfRange')}`);
      return;
    }
    if (now.getUTCFullYear() - born.getUTCFullYear() > 120) {
      setError(`${t('onboarding.birthDate')}: ${t('errors.outOfRange')}`);
      return;
    }
    if (goalType !== 'maintain' && (!targetKg || targetKg < 25 || targetKg > 350)) {
      setError(`${t('onboarding.targetWeight')}: ${t('errors.outOfRange')}`);
      return;
    }

    try {
      await saveProfile({
        displayName: name.trim() || null,
        sex,
        birthDate,
        heightCm: Math.round(heightCm * 10) / 10,
        unitSystem,
        language,
        activityLevel: activity,
        // Bug 10: the AI daily quota is evaluated on this timezone, server-side.
        timezone: deviceTimeZone(),
      });
      await saveGoal({
        type: goalType,
        startWeightKg: Math.round(weightKg * 10) / 10,
        targetWeightKg: goalType === 'maintain' ? Math.round(weightKg * 10) / 10 : Math.round((targetKg ?? weightKg) * 10) / 10,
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

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Screen>
        <View style={{ paddingTop: spacing.xl, gap: spacing.xs }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.4 }}>
            {t('onboarding.title')}
          </Text>
          <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }}>
            {t('onboarding.subtitle')}
          </Text>
        </View>

        <Card>
          <TextField label={t('onboarding.name')} value={name} onChangeText={setName} placeholder={t('common.optional')} />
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
        </Card>

        <Card>
          <Segmented
            value={unitSystem}
            onChange={setUnitSystem}
            options={[
              { value: 'metric', label: 'kg / cm' },
              { value: 'imperial', label: 'lb / in' },
            ]}
          />
          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <TextField
              label={t('onboarding.height')}
              value={height}
              onChangeText={setHeight}
              keyboardType="decimal-pad"
              suffix={unitLabel('height', unitSystem)}
              style={{ flex: 1 }}
            />
            <TextField
              label={t('onboarding.weight')}
              value={weight}
              onChangeText={setWeight}
              keyboardType="decimal-pad"
              suffix={unitLabel('weight', unitSystem)}
              style={{ flex: 1 }}
            />
          </View>
          {bmiPreview ? (
            <Text style={{ color: c.textTertiary, fontSize: 12 }}>
              BMI ≈ {bmiPreview}
            </Text>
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
        </Card>

        {error ? <Banner tone="danger" body={error} /> : null}

        <Button label={t('onboarding.finish')} onPress={() => void submit()} loading={busy} />
      </Screen>
    </View>
  );
}
