import { fromDisplay, round, toDisplay, unitLabel } from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Text } from 'react-native';
import { FormScreen } from '../../src/components/FormScreen';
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
        bmrKcal: null,
        source: 'manual',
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
          {t('common.measured')}
        </Text>
      </Card>
      {error ? <Banner tone="danger" body={error} /> : null}
    </FormScreen>
  );
}
