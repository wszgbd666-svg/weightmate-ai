import { minutesToDuration, sleepWindow } from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FormScreen } from '../../src/components/FormScreen';
import { RecordHistory } from '../../src/components/RecordHistory';
import { Banner, Card, Row, TextField } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { isoDateOffset, isoFromParts, todayIso } from '../../src/lib/datetime';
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

  // Bug 7: parsed minutes, not string comparison — '9:00' vs '07:00' is a trap.
  const window = sleepWindow(bedtime, wake);
  const duration = window?.minutes ?? null;
  const canSave = duration !== null;

  const save = async () => {
    setError(null);
    if (!window) {
      setError('HH:mm');
      return;
    }
    const wakeAt = isoFromParts(todayIso(), wake);
    const sleepDate = window.crossMidnight ? isoDateOffset(-1) : todayIso();
    const sleepAt = isoFromParts(sleepDate, bedtime);
    if (!wakeAt || !sleepAt) {
      setError('HH:mm');
      return;
    }
    try {
      await app.addRecord('sleep', {
        sleepAt,
        wakeAt,
        durationMin: window.minutes,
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
      <RecordHistory
        kind="sleep"
        items={app.sleep.slice(0, 8).map((r) => ({
          id: r.id,
          title: `${Math.round(r.durationMin / 60 * 10) / 10} h · ${r.quality}/5`,
          at: r.sleepAt, note: r.note ?? undefined,
        }))}
        emptyText={t('empty.sleep')}
      />

    </FormScreen>
  );
}
