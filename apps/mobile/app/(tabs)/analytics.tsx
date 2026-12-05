import {
  alignAverage,
  averageOf,
  filterByRange,
  formatDelta,
  formatMeasure,
  minutesToDuration,
  nutritionForDay,
  round,
  toDisplay,
  toISODate,
  unitLabel,
  type ExerciseType,
  type MealType,
} from '@weightmate/shared';
import * as Sharing from 'expo-sharing';
import React, { useMemo, useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { BarChart, LegendDot, LineChart } from '../../src/components/charts';
import { exportCsv } from '../../src/lib/export';
import { Button, Card, EmptyState, ProgressBar, Row, Screen, SectionHeader, Segmented } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { exerciseKey, mealKey, MEAL_ORDER } from '../../src/lib/labels';
import { useApp } from '../../src/state/AppProvider';
import { useDashboard } from '../../src/state/selectors';
import { useTheme } from '../../src/theme';

type Tab = 'weight' | 'calories' | 'nutrition' | 'exercise';
type Period = 'week' | 'month';

export default function AnalyticsScreen() {
  const { c, spacing, radius } = useTheme();
  const { t, language } = useI18n();
  const app = useApp();
  const d = useDashboard();
  const unit = app.profile?.unitSystem ?? 'metric';

  const [tab, setTab] = useState<Tab>('weight');
  const [period, setPeriod] = useState<Period>('week');
  const cardRef = useRef<View>(null);
  const [sharing, setSharing] = useState(false);

  const shareCard = async () => {
    setSharing(true);
    try {
      const uri = await captureRef(cardRef, { format: 'png', quality: 1, result: 'tmpfile' });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: t('analytics.share') });
      }
    } catch {
      // Sharing is best-effort; a cancelled share sheet is not an error.
    } finally {
      setSharing(false);
    }
  };

  const days = period === 'week' ? 7 : 30;
  const dateList = useMemo(() => {
    const list: string[] = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      list.push(toISODate(date));
    }
    return list;
  }, [days]);

  const daily = useMemo(
    () => dateList.map((date) => nutritionForDay(app.food, date)),
    [dateList, app.food],
  );

  const kcalSeries = daily.map((n) => n.kcal);
  const avgIntake = averageOf(kcalSeries.filter((v) => v > 0));

  // 分享卡片用的两个数：最近 7 天体重变化、有记录的天数
  const weekDelta = useMemo(() => {
    const recent = d.series.slice(-7);
    if (recent.length < 2) return null;
    const first = recent[0]?.value;
    const last = recent[recent.length - 1]?.value;
    if (typeof first !== 'number' || typeof last !== 'number') return null;
    return Math.round((last - first) * 10) / 10;
  }, [d.series]);

  const weekLoggedDays = useMemo(
    () => daily.filter((n) => n.kcal > 0).length,
    [daily],
  );

  const exerciseInPeriod = useMemo(
    () => app.exercise.filter((r) => dateList.includes(toISODate(new Date(r.startedAt)))),
    [app.exercise, dateList],
  );
  const avgBurn = averageOf(
    dateList.map((date) =>
      app.exercise
        .filter((r) => toISODate(new Date(r.startedAt)) === date)
        .reduce((sum, r) => sum + r.kcalBurned, 0),
    ),
  );

  const periodWeights = useMemo(() => filterByRange(d.series, period === 'week' ? '7d' : '30d'), [d.series, period]);
  const periodDelta =
    periodWeights.length >= 2
      ? round(periodWeights[periodWeights.length - 1]!.value - periodWeights[0]!.value, 2)
      : null;

  const chartPoints = periodWeights.map((p) => ({
    date: p.date,
    value: round(toDisplay(p.value, 'weight', unit), 1),
  }));
  // Bug 5: the average must be aligned to the very same dates as the line —
  // filtering it by a different date range shifted the dashed line onto wrong days.
  const chartAvg = alignAverage(periodWeights, d.averageSeries).map((v) =>
    v === null ? null : round(toDisplay(v, 'weight', unit), 1),
  );

  const mealTotals = useMemo(() => {
    const map = new Map<MealType, number>();
    MEAL_ORDER.forEach((m) => map.set(m, 0));
    app.food
      .filter((r) => dateList.includes(toISODate(new Date(r.consumedAt))))
      .forEach((r) => map.set(r.mealType, (map.get(r.mealType) ?? 0) + r.kcal));
    return map;
  }, [app.food, dateList]);

  const typeTotals = useMemo(() => {
    const map = new Map<ExerciseType, number>();
    exerciseInPeriod.forEach((r) => map.set(r.type, (map.get(r.type) ?? 0) + r.durationMin));
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [exerciseInPeriod]);

  const waterAvg = averageOf(
    dateList.map((date) =>
      app.water.filter((r) => toISODate(new Date(r.recordedAt)) === date).reduce((s, r) => s + r.volumeMl, 0),
    ),
  );
  const sleepAvg = averageOf(
    dateList.map((date) =>
      app.sleep.filter((r) => toISODate(new Date(r.wakeAt)) === date).reduce((s, r) => s + r.durationMin, 0),
    ),
  );

  // Export is a basic right, not a paywall: locking a feature that does not
  // exist yet just trains users to distrust the upgrade prompt.
  const exportReport = async () => {
    try {
      await exportCsv(
        {
          weight: app.weight,
          measurement: app.measurement,
          food: app.food,
          exercise: app.exercise,
          water: app.water,
          sleep: app.sleep,
        },
        t('analytics.exportCsv'),
      );
    } catch {
      Alert.alert(t('errors.generic'));
    }
  };

  return (
    <Screen onRefresh={() => void app.refresh()}>
      <View style={{ paddingTop: spacing.md, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.4 }}>
          {t('analytics.title')}
        </Text>
        <Text style={{ color: c.textTertiary, fontSize: 12 }}>
          {period === 'week' ? t('analytics.weekly') : t('analytics.monthly')} · {days}
        </Text>
      </View>

      <Segmented
        value={period}
        onChange={setPeriod}
        options={[
          { value: 'week', label: t('analytics.weekly') },
          { value: 'month', label: t('analytics.monthly') },
        ]}
      />

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'weight', label: t('analytics.weight') },
          { value: 'calories', label: t('analytics.calories') },
          { value: 'nutrition', label: t('analytics.nutrition') },
          { value: 'exercise', label: t('analytics.exercise') },
        ]}
      />

      {tab === 'weight' ? (
        <>
          <Card>
            <Row>
              <View>
                <Text style={{ color: c.textTertiary, fontSize: 11 }}>
                  {period === 'week' ? t('analytics.weeklyChange') : t('analytics.monthlyChange')}
                </Text>
                <Text style={{ color: c.text, fontSize: 24, fontWeight: '700' }}>
                  {periodDelta === null ? '—' : formatDelta(periodDelta, 'weight', unit)}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('home.currentWeight')}</Text>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>
                  {d.latest ? formatMeasure(d.latest.weightKg, 'weight', unit) : '—'}
                </Text>
              </View>
            </Row>
            {chartPoints.length >= 2 ? (
              <>
                <LineChart points={chartPoints} average={chartAvg} />
                <Row justify="flex-start" style={{ gap: spacing.md }}>
                  <LegendDot color={c.accent} label={unitLabel('weight', unit)} />
                  <LegendDot color={c.series2} label={t('home.movingAvg')} />
                </Row>
              </>
            ) : (
              <EmptyState title={t('empty.chart')} hint={t('empty.weight')} />
            )}
            <Row>
              <Text style={{ color: c.textSecondary, fontSize: 12 }}>
                {t('home.startWeight')} {d.trend.first ? formatMeasure(d.trend.first.value, 'weight', unit) : '—'}
              </Text>
              <Text style={{ color: c.textSecondary, fontSize: 12 }}>
                {t('home.targetWeight')} {d.progress.targetWeightKg ? formatMeasure(d.progress.targetWeightKg, 'weight', unit) : '—'}
              </Text>
            </Row>
          </Card>
        </>
      ) : null}

      {tab === 'calories' ? (
        <Card>
          <Row>
            <View>
              <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('analytics.avgIntake')}</Text>
              <Text style={{ color: c.text, fontSize: 24, fontWeight: '700' }}>
                {avgIntake ?? '—'} <Text style={{ fontSize: 12, fontWeight: '400', color: c.textSecondary }}>kcal</Text>
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('analytics.avgBurn')}</Text>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{avgBurn ?? '—'} kcal</Text>
            </View>
          </Row>
          <BarChart values={kcalSeries} height={120} />
          <Row>
            <Text style={{ color: c.textTertiary, fontSize: 11 }}>
              {dateList[0]} — {dateList[dateList.length - 1]}
            </Text>
            <Text style={{ color: c.textTertiary, fontSize: 11 }}>
              {t('home.target')} {d.calorieTargetKcal ?? '—'} kcal
            </Text>
          </Row>
          <Text style={{ color: c.textTertiary, fontSize: 11 }}>
            {t('home.intake')} / {t('home.burned')} — {language === 'zh' ? '分开统计，互不抵消' : 'tracked separately, never netted into each other'}
          </Text>
        </Card>
      ) : null}

      {tab === 'nutrition' ? (
        <Card>
          {[
            { label: t('home.protein'), avg: averageOf(daily.map((n) => n.proteinG).filter((v) => v > 0)), target: d.macros?.proteinG ?? null, color: c.series1 },
            { label: t('home.carbs'), avg: averageOf(daily.map((n) => n.carbsG).filter((v) => v > 0)), target: d.macros?.carbsG ?? null, color: c.series4 },
            { label: t('home.fat'), avg: averageOf(daily.map((n) => n.fatG).filter((v) => v > 0)), target: d.macros?.fatG ?? null, color: c.series3 },
            { label: t('home.fiber'), avg: averageOf(daily.map((n) => n.fiberG).filter((v) => v > 0)), target: d.macros?.fiberG ?? null, color: c.series2 },
          ].map((row) => (
            <View key={row.label} style={{ gap: 6 }}>
              <Row>
                <Text style={{ color: c.textSecondary, fontSize: 13 }}>{row.label}</Text>
                <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>
                  {row.avg ?? '—'} g
                  {row.target ? <Text style={{ color: c.textTertiary, fontWeight: '400' }}> / {row.target} g</Text> : null}
                </Text>
              </Row>
              <ProgressBar value={row.target && row.avg ? row.avg / row.target : 0} color={row.color} height={6} />
            </View>
          ))}
          <Text style={{ color: c.textTertiary, fontSize: 11 }}>
            {t('analytics.avgIntake')} · {period === 'week' ? t('analytics.weekly') : t('analytics.monthly')}
          </Text>
        </Card>
      ) : null}

      {tab === 'exercise' ? (
        <Card>
          <Row>
            <View>
              <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('analytics.workouts')}</Text>
              <Text style={{ color: c.text, fontSize: 24, fontWeight: '700' }}>{exerciseInPeriod.length}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('analytics.totalTime')}</Text>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>
                {minutesToDuration(exerciseInPeriod.reduce((s, r) => s + r.durationMin, 0))}
              </Text>
            </View>
          </Row>
          {typeTotals.length === 0 ? (
            <EmptyState title={t('empty.exercise')} />
          ) : (
            typeTotals.map(([type, minutes]) => {
              const max = typeTotals[0]?.[1] ?? 1;
              return (
                <View key={type} style={{ gap: 4 }}>
                  <Row>
                    <Text style={{ color: c.textSecondary, fontSize: 13 }}>
                      {t(exerciseKey(type))}
                    </Text>
                    <Text style={{ color: c.text, fontSize: 12, fontWeight: '600' }}>{minutes} min</Text>
                  </Row>
                  <ProgressBar value={minutes / max} color={c.series3} height={5} />
                </View>
              );
            })
          )}
        </Card>
      ) : null}

      <SectionHeader title={period === 'week' ? t('analytics.weekly') : t('analytics.monthly')} />
      <Card>
        {[
          {
            label: t('analytics.weight'),
            value: periodDelta === null ? '—' : formatDelta(periodDelta, 'weight', unit),
          },
          {
            label: t('home.goalProgress'),
            value: d.progress.percent === null ? '—' : `${d.progress.percent}%`,
          },
          { label: t('analytics.avgIntake'), value: avgIntake ? `${avgIntake} kcal` : '—' },
          { label: t('analytics.workouts'), value: `${exerciseInPeriod.length}` },
          { label: t('home.water'), value: waterAvg ? `${Math.round(waterAvg)} ml` : '—' },
          { label: t('home.sleep'), value: sleepAvg ? minutesToDuration(Math.round(sleepAvg)) : '—' },
        ].map((row) => (
          <Row key={row.label} style={{ paddingVertical: 4 }}>
            <Text style={{ color: c.textSecondary, fontSize: 13 }}>{row.label}</Text>
            <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>{row.value}</Text>
          </Row>
        ))}
        {periodDelta === null && !avgIntake && exerciseInPeriod.length === 0 ? (
          <Text style={{ color: c.textTertiary, fontSize: 12, marginTop: spacing.xs }}>
            {t('analytics.emptyWeek')}
          </Text>
        ) : null}

        <Pressable
          onPress={exportReport}
          style={{
            paddingVertical: spacing.md,
            borderRadius: radius.md,
            backgroundColor: c.surfaceMuted,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '600' }}>
            {t('analytics.exportCsv')}
          </Text>
        </Pressable>
      </Card>

      {mealTotals.size > 0 ? (
        <Card>
          <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '600' }}>{t('record.meal')}</Text>
          {MEAL_ORDER.map((meal) => (
            <Row key={meal} style={{ paddingVertical: 2 }}>
              <Text style={{ color: c.textSecondary, fontSize: 12 }}>{t(mealKey(meal))}</Text>
              <Text style={{ color: c.text, fontSize: 12, fontWeight: '600' }}>
                {Math.round(mealTotals.get(meal) ?? 0)} kcal
              </Text>
            </Row>
          ))}
        </Card>
      ) : null}

      <SectionHeader title={t('analytics.share')} />
      <View
        ref={cardRef}
        collapsable={false}
        style={{
          backgroundColor: '#0B0F12',
          borderRadius: radius.lg,
          padding: spacing.xl,
          gap: spacing.md,
        }}
      >
        <Text style={{ color: '#3DDC97', fontSize: 12, fontWeight: '700', letterSpacing: 1.4 }}>
          WEIGHTMATE AI
        </Text>
        <Text style={{ color: '#FFFFFF', fontSize: 13 }}>{t('analytics.shareWeek')}</Text>
        <Text style={{ color: '#FFFFFF', fontSize: 44, fontWeight: '700', letterSpacing: -1.5 }}>
          {weekDelta === null ? '—' : `${weekDelta > 0 ? '+' : ''}${weekDelta.toFixed(1)} kg`}
        </Text>
        <Text style={{ color: '#8A9BA8', fontSize: 12 }}>{t('analytics.shareDelta')}</Text>
        <View style={{ height: 1, backgroundColor: '#1C252C', marginVertical: spacing.xs }} />
        <Row>
          <Text style={{ color: '#8A9BA8', fontSize: 12 }}>{t('analytics.shareDays')}</Text>
          <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '600' }}>{weekLoggedDays}/7</Text>
        </Row>
        <Row>
          <Text style={{ color: '#8A9BA8', fontSize: 12 }}>{t('analytics.shareAvg')}</Text>
          <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '600' }}>
            {avgIntake && avgIntake > 0 ? `${Math.round(avgIntake)} kcal` : '—'}
          </Text>
        </Row>
        <Text style={{ color: '#5A6B78', fontSize: 10 }}>
          {dateList[0]} → {dateList[dateList.length - 1]}
        </Text>
      </View>
      <Button label={t('analytics.shareButton')} onPress={() => void shareCard()} loading={sharing} />

      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}
