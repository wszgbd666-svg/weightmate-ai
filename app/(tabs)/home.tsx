import {
  filterByRange,
  formatDelta,
  formatMeasure,
  minutesToDuration,
  round,
  toDisplay,
  unitLabel,
  type RangeKey,
} from '@weightmate/shared';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { LegendDot, LineChart } from '../../src/components/charts';
import {
  Banner,
  Button,
  Card,
  Divider,
  EmptyState,
  ProgressBar,
  Row,
  Screen,
  SectionHeader,
  Segmented,
  StatTile,
} from '../../src/components/ui';
import { currentStreak, projectGoalDate, toISODate } from '@weightmate/shared';
import { useI18n } from '../../src/i18n';
import { AIError, generateDailyInsight } from '../../src/lib/ai';
import { buildCoachContext } from '../../src/lib/coachContext';
import { refreshNightlyReminder } from '../../src/lib/notifications';
import { useStepCount } from '../../src/lib/steps';
import { syncTodaySteps } from '../../src/lib/agent';
import { shouldSyncSteps } from '../../src/lib/agentSync';
import { safetyKey } from '../../src/lib/labels';
import { useApp } from '../../src/state/AppProvider';
import { useDashboard } from '../../src/state/selectors';
import { useTheme } from '../../src/theme';

export default function HomeScreen() {
  const { c, spacing, radius } = useTheme();
  const { t, language } = useI18n();
  const router = useRouter();
  const app = useApp();
  const d = useDashboard();

  const unit = app.profile?.unitSystem ?? 'metric';
  const [range, setRange] = useState<RangeKey>('7d');
  const [advice, setAdvice] = useState<string | null>(null);
  const [adviceAt, setAdviceAt] = useState<string | null>(null);
  const [adviceState, setAdviceState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [adviceError, setAdviceError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  // Bug 8: read today's cached insight instead of re-billing the model on every
  // visit. The cache is keyed by local date, so it refreshes naturally tomorrow.
  const loadDailyInsight = app.loadDailyInsight;
  useEffect(() => {
    let alive = true;
    void loadDailyInsight(d.today)
      .then((cached) => {
        if (!alive || !cached) return;
        setAdvice(cached.content);
        setAdviceAt(cached.generatedAt);
      })
      .catch(() => {
        // A cache miss must never block the dashboard.
      });
    return () => {
      alive = false;
    };
  }, [d.today, loadDailyInsight]);

  // Streak counts any record type: a water-only day still keeps the chain alive.
  // When today is still empty we show yesterday's streak as "not logged yet"
  // rather than hiding the badge — an unbroken run is the whole point.
  const recordDates = useMemo(
    () =>
      new Set([
        ...app.weight.map((r) => toISODate(new Date(r.measuredAt))),
        ...app.food.map((r) => toISODate(new Date(r.consumedAt))),
        ...app.exercise.map((r) => toISODate(new Date(r.startedAt))),
        ...app.water.map((r) => toISODate(new Date(r.recordedAt))),
        ...app.sleep.map((r) => toISODate(new Date(r.wakeAt))),
      ]),
    [app.weight, app.food, app.exercise, app.water, app.sleep],
  );

  const loggedToday = recordDates.has(d.today);
  const streak = useMemo(() => {
    const anchor = loggedToday ? d.today : toISODate(new Date(Date.now() - 86_400_000));
    return currentStreak([...recordDates], anchor);
  }, [recordDates, loggedToday, d.today]);

  const goalEta = useMemo(
    () =>
      app.goal?.targetWeightKg
        ? projectGoalDate(d.series, app.goal.targetWeightKg, d.today)
        : null,
    [app.goal, d.series, d.today],
  );

  // Keep tonight's notification in step with today's records: every meal, glass of
  // water or walk changes what the 21:00 message should say.
  useEffect(() => {
    void refreshNightlyReminder(
      {
        kcal: d.nutrition.kcal,
        proteinG: d.nutrition.proteinG,
        meals: d.nutrition.entryCount,
        waterMl: d.activity.waterMl,
        exerciseMin: d.activity.exerciseMin,
        targetKcal: d.calorieTargetKcal,
        targetProtein: d.macros?.proteinG ?? null,
      },
      t('profile.nightlyReminderTitle'),
    );
  }, [
    d.nutrition.kcal,
    d.nutrition.proteinG,
    d.nutrition.entryCount,
    d.activity.waterMl,
    d.activity.exerciseMin,
    d.calorieTargetKcal,
    d.macros,
    t,
  ]);

  const avgByDate = useMemo(() => {
    const map = new Map<string, number | null>();
    d.averageSeries.forEach((p) => map.set(p.date, p.average));
    return map;
  }, [d.averageSeries]);

  const chart = useMemo(() => {
    const filtered = filterByRange(d.series, range);
    const points = filtered.map((p) => ({ date: p.date, value: round(toDisplay(p.value, 'weight', unit), 1) }));
    const average = filtered.map((p) => {
      const avg = avgByDate.get(p.date);
      return avg === null || avg === undefined ? null : round(toDisplay(avg, 'weight', unit), 1);
    });
    return { points, average };
  }, [d.series, range, unit, avgByDate]);

  const deltaText =
    d.weightDeltaKg === null ? null : formatDelta(d.weightDeltaKg, 'weight', unit);

  const generate = async () => {
    setAdviceState('loading');
    setAdviceError(null);
    try {
      const context = buildCoachContext({
        profile: app.profile,
        goal: app.goal,
        weight: app.weight,
        food: app.food,
        exercise: app.exercise,
        water: app.water,
        sleep: app.sleep,
        safetyFlags: d.flags,
        aiDataSharing: app.preferences.aiDataSharing,
      });
      const result = await generateDailyInsight(context);
      setAdvice(result.content);
      setAdviceAt(new Date().toISOString());
      setAdviceState('idle');
      await app.saveDailyInsight({ day: d.today, content: result.content, model: result.model });
    } catch (e) {
      setAdviceState('error');
      setAdviceError(e instanceof AIError && e.code === 'not_configured' ? t('coach.notConfigured') : t('errors.generic'));
    }
  };

  const steps = useStepCount();
  const stepSyncRef = useRef<{ steps: number; at: number } | null>(null);

  // Optional: mirror today's step count to the AI agent (no-op unless EXPO_PUBLIC_AGENT_URL is set).
  useEffect(() => {
    if (!steps.ready || !steps.available || steps.steps <= 0) return;
    const now = Date.now();
    if (!shouldSyncSteps(stepSyncRef.current, steps.steps, now)) return;
    stepSyncRef.current = { steps: steps.steps, at: now };
    void syncTodaySteps(steps.steps);
  }, [steps.ready, steps.available, steps.steps]);

  const nutritionRows = [
    { key: 'protein' as const, label: t('home.protein'), value: d.nutrition.proteinG, target: d.macros?.proteinG ?? null, color: c.series1 },
    { key: 'carbs' as const, label: t('home.carbs'), value: d.nutrition.carbsG, target: d.macros?.carbsG ?? null, color: c.series4 },
    { key: 'fat' as const, label: t('home.fat'), value: d.nutrition.fatG, target: d.macros?.fatG ?? null, color: c.series3 },
    { key: 'fiber' as const, label: t('home.fiber'), value: d.nutrition.fiberG, target: d.macros?.fiberG ?? null, color: c.series2 },
  ];

  const energyPct = d.calorieTargetKcal ? d.nutrition.kcal / d.calorieTargetKcal : 0;

  return (
    <Screen onRefresh={() => void app.refresh()}>
      <Row style={{ paddingTop: spacing.md }}>
        <View>
          <Text style={{ color: c.textTertiary, fontSize: 12, fontWeight: '600', letterSpacing: 0.6 }}>
            {new Date().toLocaleDateString(language === 'zh' ? 'zh-CN' : 'en-US', {
              weekday: 'long',
              month: 'short',
              day: 'numeric',
            })}
          </Text>
          <Text style={{ color: c.text, fontSize: 24, fontWeight: '700', letterSpacing: -0.4 }}>
            {t('home.greeting')}
            {app.profile?.displayName ? `, ${app.profile.displayName}` : ''}
          </Text>
        </View>
        {app.mode === 'local' ? (
          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: radius.pill,
              backgroundColor: c.surfaceMuted,
            }}
          >
            <Text style={{ color: c.textSecondary, fontSize: 11, fontWeight: '600' }}>
              {t('auth.localMode')}
            </Text>
          </View>
        ) : null}
      </Row>

      <Card style={{ gap: spacing.sm }}>
        <Row style={{ alignItems: 'center', gap: spacing.md }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.textTertiary, fontSize: 11, fontWeight: '700', letterSpacing: 0.8 }}>
              今日步数
            </Text>
            <Row justify="flex-start" style={{ alignItems: 'baseline', gap: 5, marginTop: 3 }}>
              <Text
                style={{
                  color: c.text,
                  fontSize: 34,
                  fontWeight: '800',
                  letterSpacing: -0.8,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {steps.available ? (steps.ready ? steps.steps.toLocaleString() : '—') : '—'}
              </Text>
              <Text style={{ color: c.textTertiary, fontSize: 13 }}>步</Text>
            </Row>
            <Text style={{ color: c.textSecondary, fontSize: 12, marginTop: 3 }}>
              {!steps.available
                ? steps.status === 'no_native'
                  ? '步数模块未加载，请安装最新版本'
                  : steps.status === 'no_sensor'
                    ? '这台设备没有计步传感器'
                    : steps.status === 'permission'
                      ? '未授权「身体活动」权限，去系统设置开启'
                      : steps.status === 'loading'
                        ? '正在读取步数…'
                        : '读取步数失败，稍后重试'
                : steps.steps >= 8000
                  ? '已达标，今天走够了'
                  : `还差 ${(8000 - steps.steps).toLocaleString()} 步到 8,000`}
            </Text>
          </View>
          <View style={{ width: 56, height: 56, alignItems: 'center', justifyContent: 'center' }}>
            <StepRing
              progress={steps.available ? steps.steps / 8000 : 0}
              color={c.accent}
              track={c.surfaceMuted}
              size={56}
              strokeWidth={6}
            />
            <Text style={{ position: 'absolute', color: c.text, fontSize: 12, fontWeight: '700' }}>
              {steps.available ? `${Math.min(100, Math.round((steps.steps / 8000) * 100))}%` : '--'}
            </Text>
          </View>
        </Row>
      </Card>

      {d.flags.length > 0 ? (
        <Banner
          tone={d.flags.includes('underweight') || d.flags.includes('minor') ? 'warning' : 'info'}
          body={d.flags.map((flag) => t(safetyKey(flag))).join(' ')}
        />
      ) : null}

      {/* Offline outbox: only rendered when writes are actually waiting. */}
      {app.pendingCount > 0 ? (
        <Pressable
          onPress={() => {
            setSyncing(true);
            void app
              .syncOutbox()
              .then(async (r) => {
                if (r.synced > 0) {
                  setSyncNote(t('offline.synced', { count: r.synced }));
                  await app.refresh();
                } else if (r.failed > 0) {
                  setSyncNote(t('offline.failed', { count: r.failed }));
                }
              })
              .finally(() => setSyncing(false));
          }}
          disabled={syncing}
          style={{
            backgroundColor: c.surfaceMuted,
            borderRadius: radius.md,
            padding: spacing.md,
            gap: 2,
          }}
          accessibilityRole="button"
        >
          <Row>
            <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>
              {syncing ? t('offline.syncing') : t('offline.pending', { count: app.pendingCount })}
            </Text>
            <Text style={{ color: c.accent, fontSize: 12, fontWeight: '600' }}>
              {syncing ? '' : t('common.retry')}
            </Text>
          </Row>
          <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('offline.hint')}</Text>
        </Pressable>
      ) : null}

      {syncNote ? <Banner tone="info" body={syncNote} /> : null}

      {/* Body overview */}
      {streak > 0 ? (
        <Pressable
          onPress={() => (loggedToday ? router.push('/record/weight') : router.push('/record/food'))}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            marginTop: spacing.md,
            paddingHorizontal: spacing.md,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: c.accentSoft,
            alignSelf: 'flex-start',
          }}
        >
          <Text style={{ color: c.accent, fontSize: 12, fontWeight: '700' }}>
            {t('home.streak', { days: streak })}
          </Text>
          <Text style={{ color: c.accent, fontSize: 11 }}>
            {loggedToday ? t('home.streakHint') : t('home.streakTodayEmpty')}
          </Text>
        </Pressable>
      ) : null}

      <Card>
        <Row>
          <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '600' }}>
            {t('home.currentWeight')}
          </Text>
          <Text style={{ color: c.textTertiary, fontSize: 12 }}>
            {d.latest
              ? `${t('home.lastWeighed')} · ${new Date(d.latest.measuredAt).toLocaleDateString(
                  language === 'zh' ? 'zh-CN' : 'en-US',
                  { month: 'short', day: 'numeric' },
                )}`
              : t('home.noWeightYet')}
          </Text>
        </Row>

        {d.latest ? (
          <>
            <Row justify="flex-start" style={{ gap: 8, alignItems: 'baseline' }}>
              <Text style={{ color: c.text, fontSize: 44, fontWeight: '700', letterSpacing: -1.4 }}>
                {round(toDisplay(d.latest.weightKg, 'weight', unit), 1).toFixed(1)}
              </Text>
              <Text style={{ color: c.textSecondary, fontSize: 16, fontWeight: '500' }}>
                {unitLabel('weight', unit)}
              </Text>
              {deltaText ? (
                <View
                  style={{
                    marginLeft: 6,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: radius.pill,
                    backgroundColor: d.weightDeltaKg! <= 0 ? c.accentSoft : c.surfaceMuted,
                  }}
                >
                  <Text
                    style={{
                      color: d.weightDeltaKg! <= 0 ? c.accent : c.warning,
                      fontSize: 12,
                      fontWeight: '700',
                    }}
                  >
                    {deltaText}
                  </Text>
                </View>
              ) : null}
            </Row>

            <Divider />

            <Row>
              <StatTile label={t('home.bmi')} value={d.bmi ? d.bmi.toFixed(1) : '—'} empty={!d.bmi} />
              <StatTile
                label={t('home.bodyFat')}
                value={d.latest.bodyFatPct ? `${d.latest.bodyFatPct}` : '—'}
                unit={d.latest.bodyFatPct ? '%' : undefined}
                empty={!d.latest.bodyFatPct}
              />
              <StatTile
                label={t('home.muscleMass')}
                value={d.latest.muscleMassKg ? round(toDisplay(d.latest.muscleMassKg, 'weight', unit), 1).toFixed(1) : '—'}
                empty={!d.latest.muscleMassKg}
              />
              <StatTile label={t('home.bmr')} value={d.bmr ? `${d.bmr}` : '—'} unit={d.bmr ? 'kcal' : undefined} empty={!d.bmr} />
            </Row>
          </>
        ) : (
          <View style={{ gap: spacing.md }}>
            <EmptyState title={t('empty.title')} hint={t('empty.weight')} />
            <Button label={`+ ${t('record.weight')}`} onPress={() => router.push('/record/weight')} />
          </View>
        )}
      </Card>

      {/* Goal progress */}
      {d.progress.percent !== null ? (
        <>
          <SectionHeader title={t('home.goalProgress')} action={t('home.editGoal')} onAction={() => router.push('/goal')} />
          <Card>
            <Row>
              <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }}>
                {d.progress.percent}%
              </Text>
              <Text style={{ color: c.textSecondary, fontSize: 12 }}>
                {t('home.remaining')}{' '}
                {formatMeasure(d.progress.remainingKg ?? 0, 'weight', unit)}
              </Text>
            </Row>
            <ProgressBar value={(d.progress.percent ?? 0) / 100} height={10} />
            <Text style={{ color: c.textTertiary, fontSize: 11, marginTop: spacing.xs }}>
              {goalEta
                ? t('home.goalEta', {
                    date: new Date(`${goalEta}T00:00:00Z`).toLocaleDateString(
                      language === 'zh' ? 'zh-CN' : 'en-US',
                      { month: 'long', day: 'numeric' },
                    ),
                  })
                : t('home.goalEtaNone')}
            </Text>
            <Row>
              <View>
                <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('home.startWeight')}</Text>
                <Text style={{ color: c.textSecondary, fontSize: 14, fontWeight: '600' }}>
                  {formatMeasure(d.progress.startWeightKg!, 'weight', unit)}
                </Text>
              </View>
              <View style={{ alignItems: 'center' }}>
                <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('home.currentWeight')}</Text>
                <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>
                  {formatMeasure(d.progress.currentWeightKg!, 'weight', unit)}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: c.textTertiary, fontSize: 11 }}>{t('home.targetWeight')}</Text>
                <Text style={{ color: c.accent, fontSize: 14, fontWeight: '600' }}>
                  {formatMeasure(d.progress.targetWeightKg!, 'weight', unit)}
                </Text>
              </View>
            </Row>
            {app.goal?.targetDate ? (
              <Text style={{ color: c.textTertiary, fontSize: 12 }}>
                {t('home.targetDate')}: {app.goal.targetDate}
              </Text>
            ) : null}
          </Card>
        </>
      ) : null}

      {/* Energy */}
      <SectionHeader title={t('home.todayEnergy')} />
      <Card>
        <Row>
          <View>
            <Text style={{ color: c.textTertiary, fontSize: 11, fontWeight: '600' }}>
              {t('home.intake')}
            </Text>
            <Row justify="flex-start" style={{ gap: 4, alignItems: 'baseline' }}>
              <Text style={{ color: c.text, fontSize: 26, fontWeight: '700' }}>{d.nutrition.kcal}</Text>
              <Text style={{ color: c.textSecondary, fontSize: 12 }}>kcal</Text>
            </Row>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: c.textTertiary, fontSize: 11, fontWeight: '600' }}>
              {t('home.target')}
            </Text>
            <Text style={{ color: c.textSecondary, fontSize: 16, fontWeight: '600' }}>
              {d.calorieTargetKcal ?? '—'} {d.calorieTargetKcal ? 'kcal' : ''}
            </Text>
          </View>
        </Row>
        <ProgressBar
          value={energyPct}
          color={energyPct > 1 ? c.warning : c.accent}
          height={8}
        />
        <Row>
          <Text style={{ color: c.textSecondary, fontSize: 12 }}>
            {t('home.burned')} {d.activity.kcalBurned} kcal
          </Text>
          <Text style={{ color: c.textSecondary, fontSize: 12 }}>
            {t('home.tdee')} {d.tdee ?? '—'} kcal
          </Text>
          <Text style={{ color: c.text, fontSize: 12, fontWeight: '600' }}>
            {t('home.net')} {d.nutrition.kcal - d.activity.kcalBurned} kcal
          </Text>
        </Row>
        <Text style={{ color: c.textTertiary, fontSize: 11, lineHeight: 16 }}>
          {language === 'zh'
            ? '摄入 = 食物记录合计；消耗 = 运动记录合计；预计消耗为公式估算的基础代谢 × 活动系数。三者分开统计，不重复计算。'
            : 'Intake is the sum of food logs. Burned is the sum of workouts. Est. burn is BMR × activity factor. They are tracked separately — nothing is double-counted.'}
        </Text>
      </Card>

      {/* Nutrition */}
      <SectionHeader title={t('home.nutrition')} />
      <Card>
        {nutritionRows.map((row) => {
          const pct = row.target ? row.value / row.target : 0;
          return (
            <View key={row.key} style={{ gap: 6 }}>
              <Row>
                <Text style={{ color: c.textSecondary, fontSize: 13 }}>{row.label}</Text>
                <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>
                  {row.value} g
                  {row.target ? <Text style={{ color: c.textTertiary, fontWeight: '400' }}> / {row.target} g</Text> : null}
                </Text>
              </Row>
              <ProgressBar value={pct} color={row.color} height={6} />
            </View>
          );
        })}
        {!d.macros ? (
          <Text style={{ color: c.textTertiary, fontSize: 11 }}>
            {t('safety.noProfile')}
          </Text>
        ) : null}
      </Card>

      {/* Activity */}
      <SectionHeader title={t('home.todayActivity')} action={t('record.title')} onAction={() => router.push('/(tabs)/record')} />
      <Card>
        <Row style={{ gap: spacing.md }}>
          {/* Bug 12: no step source is connected, so this must say so instead of
              showing a permanent dash in a prime dashboard slot. */}
          <Pressable
            onPress={() => router.push('/(tabs)/profile')}
            style={{ flex: 1, gap: 2 }}
            accessibilityRole="button"
          >
            <Text style={{ color: c.textTertiary, fontSize: 12, fontWeight: '500' }}>
              {t('home.steps')}
            </Text>
            <Text style={{ color: c.textTertiary, fontSize: 14, fontWeight: '600' }}>
              {d.activity.steps !== null ? `${d.activity.steps}` : t('home.stepsNotConnected')}
            </Text>
            <Text style={{ color: c.accent, fontSize: 11, fontWeight: '600' }}>
              {t('profile.devices')} ›
            </Text>
          </Pressable>
          <StatTile label={t('home.exerciseTime')} value={`${d.activity.exerciseMin}`} unit="min" />
        </Row>
        <Divider />
        <Row style={{ gap: spacing.md }}>
          <View style={{ flex: 1, gap: 6 }}>
            <Row>
              <Text style={{ color: c.textTertiary, fontSize: 12 }}>{t('home.water')}</Text>
              <Text style={{ color: c.text, fontSize: 12, fontWeight: '600' }}>
                {d.activity.waterMl} / {d.waterTarget ?? '—'} ml
              </Text>
            </Row>
            <ProgressBar value={d.waterTarget ? d.activity.waterMl / d.waterTarget : 0} color={c.series2} height={6} />
          </View>
        </Row>
        <Row style={{ gap: spacing.md }}>
          <StatTile
            label={t('home.sleep')}
            value={d.activity.sleepMin !== null ? minutesToDuration(d.activity.sleepMin) : '—'}
            empty={d.activity.sleepMin === null}
          />
          <StatTile label={t('home.exerciseTime')} value={`${d.activity.kcalBurned}`} unit="kcal" />
        </Row>
      </Card>

      {/* Weight trend */}
      <SectionHeader title={t('home.weightTrend')} />
      <Card>
        <Segmented
          value={range}
          onChange={setRange}
          options={[
            { value: '7d', label: t('home.range7') },
            { value: '30d', label: t('home.range30') },
            { value: '90d', label: t('home.range90') },
            { value: 'all', label: t('home.rangeAll') },
          ]}
        />
        {chart.points.length >= 2 ? (
          <>
            <LineChart points={chart.points} average={chart.average} />
            <Row justify="flex-start" style={{ gap: spacing.md }}>
              <LegendDot color={c.accent} label={unitLabel('weight', unit)} />
              <LegendDot color={c.series2} label={t('home.movingAvg')} />
            </Row>
            <Row>
              <Text style={{ color: c.textSecondary, fontSize: 12 }}>
                {t('home.range7')}: {d.trend.weeklyRate === null ? '—' : formatDelta(d.trend.weeklyRate, 'weight', unit)}
              </Text>
              <Text style={{ color: c.textTertiary, fontSize: 12 }}>
                {d.trend.count} × {t('record.weight')}
              </Text>
            </Row>
          </>
        ) : (
          <EmptyState title={t('empty.chart')} hint={t('empty.weight')} />
        )}
      </Card>

      {/* AI advice */}
      <SectionHeader title={t('home.aiAdvice')} />
      <Card>
        {!app.isPremium && app.mode === 'supabase' ? (
          <>
            <Row justify="flex-start" style={{ gap: 6 }}>
              <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '600' }}>
                {t('premium.locked')}
              </Text>
            </Row>
            <Text style={{ color: c.textSecondary, fontSize: 13, lineHeight: 19 }}>
              {t('premium.aiDailyLocked')}
            </Text>
            <Button
              label={t('premium.learnMore')}
              variant="secondary"
              onPress={() => router.push('/(tabs)/profile')}
            />
          </>
        ) : advice ? (
          <Text style={{ color: c.text, fontSize: 14, lineHeight: 21 }}>{advice}</Text>
        ) : d.dataDays < 2 ? (
          <EmptyState title={t('home.aiAdviceEmpty')} hint={t('empty.ai')} />
        ) : (
          <Text style={{ color: c.textSecondary, fontSize: 13, lineHeight: 19 }}>
            {t('coach.dataUsed', { days: d.dataDays })}
          </Text>
        )}
        {adviceAt ? (
          <Text style={{ color: c.textTertiary, fontSize: 11 }}>
            {t('home.insightCached', {
              time: new Date(adviceAt).toLocaleTimeString(language === 'zh' ? 'zh-CN' : 'en-US', {
                hour: '2-digit',
                minute: '2-digit',
              }),
            })}
          </Text>
        ) : null}
        {adviceError ? <Banner tone="warning" body={adviceError} /> : null}
        {!app.isPremium && app.mode === 'supabase' ? null : (
          <Button
            label={advice ? t('home.regenerate') : t('home.generate')}
            variant={advice ? 'secondary' : 'primary'}
            onPress={() => void generate()}
            loading={adviceState === 'loading'}
            disabled={d.dataDays < 2}
          />
        )}
        <Text style={{ color: c.textTertiary, fontSize: 11, lineHeight: 16 }}>
          {t('coach.disclaimer')}
        </Text>
      </Card>

      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}

function StepRing({
  progress,
  color,
  track,
  size = 56,
  strokeWidth = 6,
}: {
  progress: number;
  color: string;
  track: string;
  size?: number;
  strokeWidth?: number;
}) {
  const r = (size - strokeWidth) / 2;
  const len = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, progress));
  const cxy = size / 2;
  return (
    <Svg width={size} height={size}>
      <Circle cx={cxy} cy={cxy} r={r} stroke={track} strokeWidth={strokeWidth} fill="none" />
      <Circle
        cx={cxy}
        cy={cxy}
        r={r}
        stroke={color}
        strokeWidth={strokeWidth}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${len} ${len}`}
        strokeDashoffset={len * (1 - pct)}
        transform={`rotate(-90 ${cxy} ${cxy})`}
      />
    </Svg>
  );
}
