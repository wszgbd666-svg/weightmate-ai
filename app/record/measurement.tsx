import {
  ageFromBirthDate,
  basalMetabolicRate,
  fromDisplay,
  latestWeight,
  round,
  unitLabel,
} from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Text } from 'react-native';
import { FormScreen } from '../../src/components/FormScreen';
import { RecordHistory } from '../../src/components/RecordHistory';
import { Banner, Card, Row, TextField } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { useApp } from '../../src/state/AppProvider';

const toNum = (v: string) => {
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
};

export default function MeasurementEntry() {
  const { t } = useI18n();
  const router = useRouter();
  const app = useApp();
  const unit = app.profile?.unitSystem ?? 'metric';

  const [waist, setWaist] = useState('');
  const [hip, setHip] = useState('');
  const [chest, setChest] = useState('');
  const [bodyFat, setBodyFat] = useState('');
  const [muscle, setMuscle] = useState('');
  const [error, setError] = useState<string | null>(null);

  const any = [waist, hip, chest, bodyFat, muscle].some((v) => toNum(v) !== null);

  // Bug 11: BMR used to be hard-coded null. It is a formula estimate, so it is
  // stored with source='formula' and stays null when the inputs are incomplete
  // rather than showing a fake precise number.
  const bmrEstimate = basalMetabolicRate({
    weightKg: latestWeight(app.weight)?.weightKg ?? null,
    heightCm: app.profile?.heightCm ?? null,
    age: ageFromBirthDate(app.profile?.birthDate ?? null),
    sex: app.profile?.sex ?? null,
  });

  const save = async () => {
    setError(null);
    if (!any) {
      setError(t('errors.required'));
      return;
    }
    const cm = (v: string) => {
      const n = toNum(v);
      return n === null ? null : round(fromDisplay(n, 'height', unit), 1);
    };
    try {
      await app.addRecord('measurement', {
        measuredAt: new Date().toISOString(),
        waistCm: cm(waist),
        hipCm: cm(hip),
        chestCm: cm(chest),
        bodyFatPct: toNum(bodyFat),
        muscleMassKg: toNum(muscle) === null ? null : round(fromDisplay(toNum(muscle)!, 'weight', unit), 1),
        bmrKcal: bmrEstimate,
        source: bmrEstimate ? 'formula' : 'manual',
      });
      router.back();
    } catch {
      setError(t('errors.generic'));
    }
  };

  return (
    <FormScreen title={t('record.measurement')} onSave={() => void save()} saving={app.busy} canSave={any}>
      <Card>
        <Row style={{ gap: 8 }}>
          <TextField
            label={t('record.waist')}
            value={waist}
            onChangeText={setWaist}
            keyboardType="decimal-pad"
            suffix={unitLabel('height', unit)}
            style={{ flex: 1 }}
          />
          <TextField
            label={t('record.hip')}
            value={hip}
            onChangeText={setHip}
            keyboardType="decimal-pad"
            suffix={unitLabel('height', unit)}
            style={{ flex: 1 }}
          />
        </Row>
        <Row style={{ gap: 8 }}>
          <TextField
            label={t('record.chest')}
            value={chest}
            onChangeText={setChest}
            keyboardType="decimal-pad"
            suffix={unitLabel('height', unit)}
            style={{ flex: 1 }}
          />
          <TextField
            label={`${t('record.bodyFat')} (%)`}
            value={bodyFat}
            onChangeText={setBodyFat}
            keyboardType="decimal-pad"
            style={{ flex: 1 }}
          />
        </Row>
        <TextField
          label={t('record.muscleMass')}
          value={muscle}
          onChangeText={setMuscle}
          keyboardType="decimal-pad"
          suffix={unitLabel('weight', unit)}
        />
        <Text style={{ color: '#98A1AE', fontSize: 11 }}>
          {bmrEstimate ? `BMR ≈ ${bmrEstimate} kcal · ${t('common.formula')}` : t('common.measured')}
        </Text>
      </Card>
      {error ? <Banner tone="danger" body={error} /> : null}
      <RecordHistory
        kind="measurement"
        items={app.measurement.slice(0, 8).map((r) => ({
          id: r.id,
          title: `${[r.waistCm ? `腰${r.waistCm}` : null, r.hipCm ? `臀${r.hipCm}` : null, r.chestCm ? `胸${r.chestCm}` : null].filter(Boolean).join(' / ') || '—'}`,
          at: r.measuredAt,
        }))}
        emptyText={t('empty.chart')}
      />

    </FormScreen>
  );
}
