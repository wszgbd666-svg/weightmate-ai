import { minutesToDuration } from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FormScreen } from '../../src/components/FormScreen';
import { Banner, Card, Row, TextField } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { isoDateOffset, isoFromParts, sleepDurationMin, todayIso } from '../../src/lib/datetime';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme';

export default function SleepEntry() {
  const { c, spacing, radius } = useTheme();
  const { t } = useI18n();
  const router = useRouter();
  const app = useApp();

  const [bedtime, setBedtime] = useState('23:00');
  const [wake, setWake] = useState('07:00');
  const [quality, setQuality] = useState(3);
  const [error, setError] = useState<string | null>(null);

  const duration = sleepDurationMin(bedtime, wake);
  const canSave = duration !== null && duration > 30;

  const save = async () => {
    setError(null);
    if (duration === null) {
      setError('HH:mm');
      return;
    }
    const wakeAt = isoFromParts(todayIso(), wake);
    // Bedtime after wake time means the sleep started the previous evening.
    const sleepDate = bedtime > wake ? isoDateOffset(-1) : todayIso();
    const sleepAt = isoFromParts(sleepDate, bedtime);
    if (!wakeAt || !sleepAt) {
      setError('HH:mm');
      return;
    }
    try {
      await app.addRecord('sleep', {
        sleepAt,
        wakeAt,
        durationMin: duration,
        quality,
        note: null,
      });
      router.back();
    } catch {
      setError(t('errors.generic'));
    }
  };

  return (
    <FormScreen title={t('record.sleep')} onSave={() => void save()} saving={app.busy} canSave={canSave}>
      <Card>
        <Row style={{ gap: spacing.md }}>
          <TextField label={t('record.sleepAt')} value={bedtime} onChangeText={setBedtime} style={{ flex: 1 }} />
          <TextField label={t('record.wakeAt')} value={wake} onChangeText={setWake} style={{ flex: 1 }} />
        </Row>
        <Text style={{ color: duration ? c.text : c.danger, fontSize: 15, fontWeight: '600' }}>
          {duration ? minutesToDuration(duration) : '—'}
        </Text>
      </Card>

      <Card>
        <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>
          {t('record.sleepQuality')}
        </Text>
        <Row style={{ gap: spacing.sm }}>
          {[1, 2, 3, 4, 5].map((score) => (
            <Pressable
              key={score}
              onPress={() => setQuality(score)}
              style={{
                flex: 1,
                paddingVertical: spacing.md,
                borderRadius: radius.md,
                backgroundColor: quality === score ? c.accentSoft : c.surfaceMuted,
                borderWidth: 1,
                borderColor: quality === score ? c.accent : 'transparent',
                alignItems: 'center',
              }}
            >
              <Text style={{ color: quality === score ? c.accent : c.textSecondary, fontSize: 15, fontWeight: '700' }}>
                {score}
              </Text>
            </Pressable>
          ))}
        </Row>
      </Card>

      {error ? <Banner tone="danger" body={error} /> : null}
      <View style={{ height: spacing.md }} />
    </FormScreen>
  );
}
