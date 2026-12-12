import { formatMeasure, fromDisplay, latestWeight, round, toDisplay, unitLabel, type GoalType } from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { FormScreen } from '../src/components/FormScreen';
import { Banner, Card, Chip, Row, Segmented, TextField } from '../src/components/ui';
import { useI18n } from '../src/i18n';
import { useApp } from '../src/state/AppProvider';
import { useTheme } from '../src/theme';

const RATES: Record<GoalType, number[]> = {
  lose: [-0.25, -0.5, -0.75],
  gain: [0.25, 0.5],
  maintain: [0],
};

export default function GoalScreen() {
  const { c, spacing } = useTheme();
  const { t } = useI18n();
  const router = useRouter();
  const app = useApp();
  const unit = app.profile?.unitSystem ?? 'metric';

  const current = latestWeight(app.weight)?.weightKg ?? null;
  const [type, setType] = useState<GoalType>(app.goal?.type ?? 'lose');
  const [target, setTarget] = useState(
    app.goal?.targetWeightKg ? String(round(toDisplay(app.goal.targetWeightKg, 'weight', unit), 1)) : '',
  );
  const [targetDate, setTargetDate] = useState(app.goal?.targetDate ?? '');
  const [rate, setRate] = useState<number>(app.goal?.weeklyRateKg ?? -0.5);
  const [error, setError] = useState<string | null>(null);

  const targetKg = target ? fromDisplay(Number(target.replace(',', '.')) || 0, 'weight', unit) : null;

  const consistencyError = (() => {
    if (!targetKg || !current || type === 'maintain') return null;
    if (type === 'lose' && targetKg >= current) return t('errors.outOfRange');
    if (type === 'gain' && targetKg <= current) return t('errors.outOfRange');
    return null;
  })();

  const canSave = type === 'maintain' ? current !== null : targetKg !== null && !consistencyError;

  // Audit finding N6: a target date in the past makes the progress card meaningless.
  const dateError = (() => {
    if (!targetDate) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return t('errors.invalidInput');
    const parsed = new Date(`${targetDate}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return t('errors.invalidInput');
    if (parsed.getTime() < Date.now() - 86_400_000) return t('errors.outOfRange');
    return null;
  })();

  const save = async () => {
    setError(null);
    if (dateError) {
      setError(dateError);
      return;
    }
    if (!canSave) {
      setError(consistencyError ?? t('errors.required'));
      return;
    }
    try {
      await app.saveGoal({
        type,
        startWeightKg: app.goal?.startWeightKg ?? current,
        targetWeightKg: type === 'maintain' ? current : round(targetKg!, 1),
        targetDate: /^\d{4}-\d{2}-\d{2}$/.test(targetDate) ? targetDate : null,
        weeklyRateKg: rate,
      });
      router.back();
    } catch {
      setError(t('errors.generic'));
    }
  };

  return (
    <FormScreen title={t('profile.goals')} onSave={() => void save()} saving={app.busy} canSave={canSave}>
      <Card>
        <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>{t('onboarding.goal')}</Text>
        <Segmented
          value={type}
          onChange={(next: GoalType) => {
            setType(next);
            setRate(RATES[next][0] ?? 0);
          }}
          options={[
            { value: 'lose', label: t('onboarding.goalLose') },
            { value: 'maintain', label: t('onboarding.goalMaintain') },
            { value: 'gain', label: t('onboarding.goalGain') },
          ]}
        />

        {type !== 'maintain' ? (
          <TextField
            label={t('onboarding.targetWeight')}
            value={target}
            onChangeText={setTarget}
            keyboardType="decimal-pad"
            suffix={unitLabel('weight', unit)}
            error={consistencyError}
          />
        ) : null}

        {current ? (
          <Text style={{ color: c.textTertiary, fontSize: 12 }}>
            {t('home.currentWeight')}: {formatMeasure(current, 'weight', unit)}
          </Text>
        ) : null}

        {type !== 'maintain' ? (
          <View style={{ gap: spacing.xs }}>
            <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>
              {t('home.remaining')} / {t('analytics.weekly')}
            </Text>
            <Row style={{ gap: spacing.sm }}>
              {(RATES[type] ?? []).map((value) => (
                <Chip
                  key={value}
                  label={`${Math.abs(value)} ${unitLabel('weight', unit)}`}
                  active={rate === value}
                  onPress={() => setRate(value)}
                />
              ))}
            </Row>
            <Text style={{ color: c.textTertiary, fontSize: 11 }}>
              {t('safety.disclaimer')}
            </Text>
          </View>
        ) : null}

        <TextField
          label={`${t('home.targetDate')} · ${t('common.optional')}`}
          value={targetDate}
          onChangeText={setTargetDate}
          placeholder="2026-12-31"
          error={dateError}
        />
      </Card>

      {error ? <Banner tone="danger" body={error} /> : null}
    </FormScreen>
  );
}
