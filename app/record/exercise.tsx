import {
  estimateExerciseKcal,
  fromDisplay,
  latestWeight,
  minutesToDuration,
  round,
  toDisplay,
  unitLabel,
  type ExerciseIntensity,
  type ExerciseType,
} from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FormScreen } from '../../src/components/FormScreen';
import { RecordHistory } from '../../src/components/RecordHistory';
import { Banner, Card, Chip, Row, Segmented, TextField } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { isoFromParts, nowTime, todayIso } from '../../src/lib/datetime';
import { EXERCISE_ORDER, exerciseKey, intensityKey } from '../../src/lib/labels';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme';

const DISTANCE_TYPES: ExerciseType[] = ['running', 'walking', 'cycling', 'swimming'];

export default function ExerciseEntry() {
  const { c, spacing } = useTheme();
  const { t } = useI18n();
  const router = useRouter();
  const app = useApp();

  const unit = app.profile?.unitSystem ?? 'metric';
  const weightKg = latestWeight(app.weight)?.weightKg ?? null;

  const [type, setType] = useState<ExerciseType>('running');
  const [duration, setDuration] = useState('30');
  const [intensity, setIntensity] = useState<ExerciseIntensity>('moderate');
  const [distance, setDistance] = useState('');
  const [kcal, setKcal] = useState('');
  const [error, setError] = useState<string | null>(null);

  const durationMin = Number(duration.replace(',', '.')) || 0;

  const estimate = useMemo(
    () => estimateExerciseKcal({ type, durationMin, intensity, weightKg }),
    [type, durationMin, intensity, weightKg],
  );

  const effectiveKcal = kcal ? Number(kcal.replace(',', '.')) || 0 : estimate ?? 0;
  const canSave = durationMin > 0 && effectiveKcal > 0;

  const save = async () => {
    setError(null);
    if (!canSave) {
      setError(t('errors.required'));
      return;
    }
    const startedAt = isoFromParts(todayIso(), nowTime());
    if (!startedAt) {
      setError(t('errors.generic'));
      return;
    }
    try {
      await app.addRecord('exercise', {
        startedAt,
        type,
        durationMin: Math.round(durationMin),
        intensity,
        distanceKm: distance ? round(fromDisplay(Number(distance.replace(',', '.')) || 0, 'distance', unit), 2) : null,
        kcalBurned: Math.round(effectiveKcal),
        note: null,
        source: kcal ? 'manual' : 'formula',
      });
      router.back();
    } catch {
      setError(t('errors.generic'));
    }
  };

  return (
    <FormScreen title={t('record.exercise')} onSave={() => void save()} saving={app.busy} canSave={canSave}>
      <Card>
        <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>
          {t('record.exerciseType')}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {EXERCISE_ORDER.map((item) => (
            <Chip key={item} label={t(exerciseKey(item))} active={item === type} onPress={() => setType(item)} />
          ))}
        </View>

        <TextField
          label={t('record.duration')}
          value={duration}
          onChangeText={setDuration}
          keyboardType="number-pad"
          suffix="min"
        />

        <View style={{ gap: spacing.xs }}>
          <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>
            {t('record.intensity')}
          </Text>
          <Segmented
            value={intensity}
            onChange={setIntensity}
            options={[
              { value: 'low', label: t(intensityKey('low')) },
              { value: 'moderate', label: t(intensityKey('moderate')) },
              { value: 'high', label: t(intensityKey('high')) },
            ]}
          />
        </View>

        {DISTANCE_TYPES.includes(type) ? (
          <TextField
            label={t('record.distance')}
            value={distance}
            onChangeText={setDistance}
            keyboardType="decimal-pad"
            suffix={unitLabel('distance', unit)}
          />
        ) : null}

        <Row style={{ gap: spacing.sm }}>
          <TextField
            label={t('record.kcalBurned')}
            value={kcal}
            onChangeText={setKcal}
            keyboardType="decimal-pad"
            placeholder={estimate ? String(estimate) : '—'}
            suffix="kcal"
            style={{ flex: 1 }}
          />
          {estimate ? (
            <Pressable
              onPress={() => setKcal(String(estimate))}
              style={{
                alignSelf: 'flex-end',
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.md,
                borderRadius: 10,
                backgroundColor: c.accentSoft,
              }}
            >
              <Text style={{ color: c.accent, fontSize: 13, fontWeight: '600' }}>
                {t('common.estimated')} {estimate}
              </Text>
            </Pressable>
          ) : null}
        </Row>

        {durationMin > 0 ? (
          <Text style={{ color: c.textTertiary, fontSize: 12 }}>
            {minutesToDuration(durationMin)} ·{' '}
            {distance
              ? `${round(toDisplay(fromDisplay(Number(distance.replace(',', '.')) || 0, 'distance', unit), 'distance', unit), 2)} ${unitLabel('distance', unit)} · `
              : ''}
            {Math.round(effectiveKcal)} kcal
          </Text>
        ) : null}
      </Card>

      <Banner body={t('record.aiEstimateHint')} />
      {error ? <Banner tone="danger" body={error} /> : null}
      <RecordHistory
        kind="exercise"
        items={app.exercise.slice(0, 8).map((r) => ({
          id: r.id,
          title: `${r.type} · ${r.durationMin} min`,
          at: r.startedAt, note: r.note ?? undefined,
        }))}
        emptyText={t('empty.exercise')}
      />

    </FormScreen>
  );
}
