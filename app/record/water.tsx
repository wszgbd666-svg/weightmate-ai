import { latestWeight, toISODate, waterTargetMl } from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FormScreen } from '../../src/components/FormScreen';
import { RecordHistory } from '../../src/components/RecordHistory';
import { Banner, Card, ProgressBar, Row, TextField } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme';

const QUICK = [100, 250, 500];

export default function WaterEntry() {
  const { c, spacing, radius } = useTheme();
  const { t } = useI18n();
  const router = useRouter();
  const app = useApp();

  const [amount, setAmount] = useState('250');
  const [error, setError] = useState<string | null>(null);

  const today = toISODate(new Date());
  const todayMl = useMemo(
    () =>
      app.water
        .filter((r) => toISODate(new Date(r.recordedAt)) === today)
        .reduce((sum, r) => sum + r.volumeMl, 0),
    [app.water, today],
  );

  // Bug 6: never index into the record array to find "the latest" — the order
  // differs between local and cloud storage. latestWeight() is order-independent.
  const target = waterTargetMl(latestWeight(app.weight)?.weightKg ?? null) ?? 2000;
  const ml = Number(amount.replace(',', '.')) || 0;
  const canSave = ml > 0 && ml <= 3000;

  const save = async () => {
    setError(null);
    if (!canSave) {
      setError(t('errors.outOfRange'));
      return;
    }
    try {
      await app.addRecord('water', { recordedAt: new Date().toISOString(), volumeMl: Math.round(ml) });
      router.back();
    } catch {
      setError(t('errors.generic'));
    }
  };

  return (
    <FormScreen title={t('record.addWater')} onSave={() => void save()} saving={app.busy} canSave={canSave}>
      <Card>
        <Row>
          <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('common.today')}</Text>
          <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>
            {todayMl} / {target} ml
          </Text>
        </Row>
        <ProgressBar value={todayMl / target} color={c.series2} height={10} />
      </Card>

      <Card>
        <Row style={{ gap: spacing.sm }}>
          {QUICK.map((value) => (
            <Pressable
              key={value}
              onPress={() => setAmount(String(value))}
              style={{
                flex: 1,
                paddingVertical: spacing.lg,
                borderRadius: radius.md,
                backgroundColor: amount === String(value) ? c.accentSoft : c.surfaceMuted,
                borderWidth: 1,
                borderColor: amount === String(value) ? c.accent : 'transparent',
                alignItems: 'center',
              }}
            >
              <Text style={{ color: amount === String(value) ? c.accent : c.text, fontSize: 16, fontWeight: '700' }}>
                {value}
              </Text>
              <Text style={{ color: c.textTertiary, fontSize: 11 }}>ml</Text>
            </Pressable>
          ))}
        </Row>
        <TextField
          label={t('record.customAmount')}
          value={amount}
          onChangeText={setAmount}
          keyboardType="number-pad"
          suffix="ml"
          error={!canSave ? t('errors.outOfRange') : null}
        />
      </Card>

      {error ? <Banner tone="danger" body={error} /> : null}
      <View style={{ height: spacing.md }} />
      <RecordHistory
        kind="water"
        items={app.water.slice(0, 8).map((r) => ({
          id: r.id,
          title: `${r.volumeMl} ml`,
          at: r.recordedAt,
        }))}
        emptyText={t('empty.water')}
      />

    </FormScreen>
  );
}
