import { formatMeasure, minutesToDuration, round, toISODate, toDisplay, unitLabel } from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useMemo } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import {
  CameraIcon,
  DropletIcon,
  MoonIcon,
  ScaleIcon,
  ShoeIcon,
  StepsIcon,
} from '../../src/components/icons';
import { Card, Divider, EmptyState, Row, Screen, SectionHeader } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { exerciseKey, mealKey } from '../../src/lib/labels';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme';

const today = () => toISODate(new Date());

export default function RecordScreen() {
  const { c, spacing, radius } = useTheme();
  const { t, language } = useI18n();
  const router = useRouter();
  const app = useApp();

  const unit = app.profile?.unitSystem ?? 'metric';
  const day = today();

  const todays = useMemo(() => {
    const isToday = (iso: string) => toISODate(new Date(iso)) === day;
    return {
      weight: app.weight.filter((r) => isToday(r.measuredAt)),
      food: app.food.filter((r) => isToday(r.consumedAt)),
      exercise: app.exercise.filter((r) => isToday(r.startedAt)),
      water: app.water.filter((r) => isToday(r.recordedAt)),
      sleep: app.sleep.filter((r) => isToday(r.wakeAt)),
    };
  }, [app.weight, app.food, app.exercise, app.water, app.sleep, day]);

  const entries: { key: string; title: string; subtitle: string; onPress: () => void; icon: React.ReactNode; tint: string }[] = [
    {
      key: 'weight',
      title: t('record.weight'),
      subtitle: todays.weight.length ? `${todays.weight.length} ×` : t('common.notSet'),
      onPress: () => router.push('/record/weight'),
      icon: <ScaleIcon color={c.accent} />,
      tint: c.accentSoft,
    },
    {
      key: 'food',
      title: t('record.food'),
      subtitle: todays.food.length ? `${todays.food.length} × · ${Math.round(todays.food.reduce((a, r) => a + r.kcal, 0))} kcal` : t('common.notSet'),
      onPress: () => router.push('/record/food'),
      icon: <CameraIcon color={c.series2} />,
      tint: c.surfaceMuted,
    },
    {
      key: 'exercise',
      title: t('record.exercise'),
      subtitle: todays.exercise.length ? minutesToDuration(todays.exercise.reduce((a, r) => a + r.durationMin, 0)) : t('common.notSet'),
      onPress: () => router.push('/record/exercise'),
      icon: <ShoeIcon color={c.series3} />,
      tint: c.surfaceMuted,
    },
    {
      key: 'water',
      title: t('record.water'),
      subtitle: todays.water.length ? `${todays.water.reduce((a, r) => a + r.volumeMl, 0)} ml` : t('common.notSet'),
      onPress: () => router.push('/record/water'),
      icon: <DropletIcon color={c.series2} />,
      tint: c.surfaceMuted,
    },
    {
      key: 'sleep',
      title: t('record.sleep'),
      subtitle: todays.sleep.length ? minutesToDuration(todays.sleep.reduce((a, r) => a + r.durationMin, 0)) : t('common.notSet'),
      onPress: () => router.push('/record/sleep'),
      icon: <MoonIcon color={c.series3} />,
      tint: c.surfaceMuted,
    },
    {
      key: 'measurement',
      title: t('record.measurement'),
      subtitle: `${app.measurement.length} ×`,
      onPress: () => router.push('/record/measurement'),
      icon: <StepsIcon color={c.series4} />,
      tint: c.surfaceMuted,
    },
  ];

  const confirmDelete = (kind: 'weight' | 'food' | 'exercise' | 'water' | 'sleep', id: string) => {
    Alert.alert(t('common.delete'), t('record.deleteConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: () => void app.removeRecord(kind, id) },
    ]);
  };

  return (
    <Screen onRefresh={() => void app.refresh()}>
      <View style={{ paddingTop: spacing.md }}>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.4 }}>
          {t('record.title')}
        </Text>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
        {entries.map((entry) => (
          <Pressable
            key={entry.key}
            onPress={entry.onPress}
            style={({ pressed }) => ({
              width: '47.5%',
              flexGrow: 1,
              backgroundColor: c.surface,
              borderRadius: radius.lg,
              borderWidth: 1,
              borderColor: c.border,
              padding: spacing.lg,
              gap: spacing.sm,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 12,
                backgroundColor: entry.tint,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {entry.icon}
            </View>
            <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }}>{entry.title}</Text>
            <Text style={{ color: c.textTertiary, fontSize: 12 }}>{entry.subtitle}</Text>
          </Pressable>
        ))}
      </View>

      <SectionHeader title={t('record.history')} />

      <Card>
        {todays.weight.length === 0 && todays.food.length === 0 && todays.exercise.length === 0 && todays.water.length === 0 && todays.sleep.length === 0 ? (
          <EmptyState title={t('empty.title')} hint={t('empty.weight')} />
        ) : (
          <>
            {todays.weight.map((r) => (
              <Row key={r.id} style={{ paddingVertical: 6 }}>
                <View>
                  <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>
                    {formatMeasure(r.weightKg, 'weight', unit)}
                  </Text>
                  <Text style={{ color: c.textTertiary, fontSize: 11 }}>
                    {new Date(r.measuredAt).toLocaleTimeString(language === 'zh' ? 'zh-CN' : 'en-US', { hour: '2-digit', minute: '2-digit' })}
                    {r.note ? ` · ${r.note}` : ''}
                  </Text>
                </View>
                <Pressable onPress={() => confirmDelete('weight', r.id)} hitSlop={10}>
                  <Text style={{ color: c.danger, fontSize: 12 }}>{t('common.delete')}</Text>
                </Pressable>
              </Row>
            ))}
            {todays.food.map((r) => (
              <Row key={r.id} style={{ paddingVertical: 6 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>
                    {r.name}
                  </Text>
                  <Text style={{ color: c.textTertiary, fontSize: 11 }}>
                    {t(mealKey(r.mealType))} · {Math.round(r.quantityG)} g ·{' '}
                    {Math.round(r.kcal)} kcal
                    {r.source === 'ai_estimate' ? ` · ${t('common.aiEstimate')}` : ''}
                  </Text>
                </View>
                <Pressable onPress={() => confirmDelete('food', r.id)} hitSlop={10}>
                  <Text style={{ color: c.danger, fontSize: 12 }}>{t('common.delete')}</Text>
                </Pressable>
              </Row>
            ))}
            {todays.exercise.map((r) => (
              <Row key={r.id} style={{ paddingVertical: 6 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>
                    {t(exerciseKey(r.type))}
                  </Text>
                  <Text style={{ color: c.textTertiary, fontSize: 11 }}>
                    {minutesToDuration(r.durationMin)} · {Math.round(r.kcalBurned)} kcal
                    {r.distanceKm ? ` · ${round(toDisplay(r.distanceKm, 'distance', unit), 2)} ${unitLabel('distance', unit)}` : ''}
                  </Text>
                </View>
                <Pressable onPress={() => confirmDelete('exercise', r.id)} hitSlop={10}>
                  <Text style={{ color: c.danger, fontSize: 12 }}>{t('common.delete')}</Text>
                </Pressable>
              </Row>
            ))}
            {todays.water.map((r) => (
              <Row key={r.id} style={{ paddingVertical: 6 }}>
                <Text style={{ color: c.text, fontSize: 14 }}>
                  {t('record.water')} {r.volumeMl} ml
                </Text>
                <Pressable onPress={() => confirmDelete('water', r.id)} hitSlop={10}>
                  <Text style={{ color: c.danger, fontSize: 12 }}>{t('common.delete')}</Text>
                </Pressable>
              </Row>
            ))}
            {todays.sleep.map((r) => (
              <Row key={r.id} style={{ paddingVertical: 6 }}>
                <Text style={{ color: c.text, fontSize: 14 }}>
                  {t('record.sleep')} {minutesToDuration(r.durationMin)} · {r.quality}/5
                </Text>
                <Pressable onPress={() => confirmDelete('sleep', r.id)} hitSlop={10}>
                  <Text style={{ color: c.danger, fontSize: 12 }}>{t('common.delete')}</Text>
                </Pressable>
              </Row>
            ))}
          </>
        )}
      </Card>

      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}
