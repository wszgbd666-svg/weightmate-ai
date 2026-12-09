import type { DataSource, MealType } from '@weightmate/shared';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { FormScreen } from '../../src/components/FormScreen';
import { RecordHistory } from '../../src/components/RecordHistory';
import { CameraIcon } from '../../src/components/icons';
import { Banner, Card, Chip, Row, Segmented, TextField } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { estimateFoodFromPhoto, estimateFoodFromText } from '../../src/lib/ai';
import { aiErrorMessage } from '../../src/lib/errorMessage';
import { isoFromParts, nowTime, todayIso } from '../../src/lib/datetime';
import {
  createUserFood,
  scalePer100g,
  searchFoodDatabase,
  type FoodSearchResult,
} from '../../src/lib/foodDb';
import { mealKey, MEAL_ORDER } from '../../src/lib/labels';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme';

type Mode = 'manual' | 'ai_text' | 'photo';

const toNum = (value: string): number => {
  const n = Number(value.replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

export default function FoodEntry() {
  const { c, spacing } = useTheme();
  const { t, language } = useI18n();
  const router = useRouter();
  const app = useApp();

  const [mode, setMode] = useState<Mode>('manual');
  const [meal, setMeal] = useState<MealType>('lunch');
  const [name, setName] = useState('');
  const [grams, setGrams] = useState('100');
  const [kcal, setKcal] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');
  const [fiber, setFiber] = useState('');
  const [source, setSource] = useState<DataSource>('manual');
  const [confidence, setConfidence] = useState<number | null>(null);

  const [aiText, setAiText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [results, setResults] = useState<FoodSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [savingFood, setSavingFood] = useState(false);
  const [foodSaved, setFoodSaved] = useState(false);
  /** Remembered so changing the portion re-scales the macros (audit finding N1). */
  const [picked, setPicked] = useState<FoodSearchResult | null>(null);

  const changeGrams = (next: string) => {
    setGrams(next);
    if (!picked) return;
    const g = Number(next.replace(',', '.')) || 0;
    if (g <= 0) return;
    const scaled = scalePer100g(picked, g);
    setKcal(String(scaled.kcal));
    setProtein(String(scaled.proteinG));
    setCarbs(String(scaled.carbsG));
    setFat(String(scaled.fatG));
    setFiber(String(scaled.fiberG));
  };

  const applyEstimate = (est: {
    name: string;
    quantityG: number;
    kcal: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    fiberG: number;
    confidence: number;
  }) => {
    setName(est.name);
    setGrams(String(Math.round(est.quantityG || 100)));
    setKcal(String(Math.round(est.kcal)));
    setProtein(String(est.proteinG));
    setCarbs(String(est.carbsG));
    setFat(String(est.fatG));
    setFiber(String(est.fiberG));
    setSource('ai_estimate');
    setConfidence(est.confidence);
  };

  const handleTextEstimate = async () => {
    if (aiText.trim().length < 2) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const est = await estimateFoodFromText({ text: aiText.trim(), locale: language });
      applyEstimate(est);
      setNotice(t('record.aiEstimateHint'));
    } catch (e) {
      setError(aiErrorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const handlePhoto = async (fromCamera: boolean) => {
    setError(null);
    const permission = fromCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError(t('errors.generic'));
      return;
    }
    const result = fromCamera
      ? await ImagePicker.launchCameraAsync({ quality: 0.7, allowsEditing: false })
      : await ImagePicker.launchImageLibraryAsync({
          quality: 0.7,
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
        });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (!asset?.uri) {
      setError(t('errors.generic'));
      return;
    }

    setBusy(true);
    try {
      // A phone photo is 2-5 MB and base64 inflates it further, while an Edge
      // Function request body is capped at 2 MB. Downscale to 1024px first.
      const shrunk = await ImageManipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: 1024 } }],
        { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true },
      );
      if (!shrunk.base64) throw new Error('image_encode_failed');

      const est = await estimateFoodFromPhoto({
        base64: shrunk.base64,
        mimeType: 'image/jpeg',
        locale: language,
      });
      applyEstimate(est);
      setNotice(t('record.aiEstimateHint'));
    } catch (e) {
      // Surface the underlying reason — a silent generic message makes field
      // failures undiagnosable.
      setError(aiErrorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const handleSearch = async () => {
    if (searchTerm.trim().length < 2) return;
    setSearching(true);
    setError(null);
    try {
      const rows = await searchFoodDatabase(searchTerm);
      setResults(rows);
      if (rows.length === 0) setNotice(t('empty.title'));
    } catch {
      setError(t('errors.network'));
    } finally {
      setSearching(false);
    }
  };

  // People eat the same things repeatedly. Offering the last few meals as one-tap
  // fills removes the main source of logging friction.
  const history = app.food;
  const frequentFoods = useMemo(() => {
    const byName = new Map<string, { count: number; record: (typeof history)[number] }>();
    for (const r of history) {
      const prev = byName.get(r.name);
      byName.set(r.name, { count: (prev?.count ?? 0) + 1, record: prev?.record ?? r });
    }
    return [...byName.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 6)
      .map((v) => v.record);
  }, [history]);

  const pickFrequent = (record: (typeof app.food)[number]) => {
    setName(record.name);
    setGrams(String(Math.round(record.quantityG)));
    setKcal(String(Math.round(record.kcal)));
    setProtein(String(record.proteinG));
    setCarbs(String(record.carbsG));
    setFat(String(record.fatG));
    setFiber(String(record.fiberG));
    setSource('manual');
    setConfidence(null);
  };

  const pickResult = (item: FoodSearchResult) => {
    const g = toNum(grams) || 100;
    const scaled = scalePer100g(item, g);
    setName(item.name);
    setKcal(String(scaled.kcal));
    setProtein(String(scaled.proteinG));
    setCarbs(String(scaled.carbsG));
    setFat(String(scaled.fatG));
    setFiber(String(scaled.fiberG));
    setSource('database');
    setConfidence(null);
    setPicked(item);
    setResults(null);
  };

  const canSave = name.trim().length > 0 && toNum(grams) > 0 && toNum(kcal) > 0;

  const saveToLibrary = async () => {
    setSavingFood(true);
    setError(null);
    try {
      const gramsValue = toNum(grams) ?? 100;
      const factor = 100 / gramsValue;
      await createUserFood({
        name: name.trim(),
        category: 'other',
        kcalPer100g: Math.round((toNum(kcal) ?? 0) * factor),
        proteinPer100g: Math.round((toNum(protein) ?? 0) * factor * 10) / 10,
        carbsPer100g: Math.round((toNum(carbs) ?? 0) * factor * 10) / 10,
        fatPer100g: Math.round((toNum(fat) ?? 0) * factor * 10) / 10,
        fiberPer100g: Math.round((toNum(fiber) ?? 0) * factor * 10) / 10,
      });
      setFoodSaved(true);
    } catch (e) {
      setError(e instanceof Error && e.message === 'food_library_requires_cloud'
        ? t('profile.notImplementedSync')
        : t('errors.generic'));
    } finally {
      setSavingFood(false);
    }
  };

  const save = async () => {
    setError(null);
    if (!canSave) {
      setError(t('errors.required'));
      return;
    }
    // Bug 18: one time helper for the whole app. Building "2026-12-03T22:00:00"
    // by hand is parsed inconsistently across engines.
    const consumedAt = isoFromParts(todayIso(), nowTime());
    if (!consumedAt) {
      setError(t('errors.invalidInput'));
      return;
    }
    try {
      await app.addRecord('food', {
        consumedAt,
        mealType: meal,
        name: name.trim(),
        quantityG: toNum(grams),
        kcal: toNum(kcal),
        proteinG: toNum(protein),
        carbsG: toNum(carbs),
        fatG: toNum(fat),
        fiberG: toNum(fiber),
        source,
        confidence,
        note: null,
      });
      router.back();
    } catch {
      setError(t('errors.generic'));
    }
  };

  return (
    <FormScreen title={t('record.addFood')} onSave={() => void save()} saving={app.busy} canSave={canSave}>
      <Segmented
        value={mode}
        onChange={setMode}
        options={[
          { value: 'manual', label: t('record.manualEntry') },
          { value: 'ai_text', label: t('common.aiEstimate') },
          { value: 'photo', label: t('record.photoRecognize') },
        ]}
      />

      {mode === 'manual' ? (
        <Card>
          <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '600' }}>
            {t('record.frequent')}
          </Text>
          {frequentFoods.length === 0 ? (
            <Text style={{ color: c.textTertiary, fontSize: 12, lineHeight: 18 }}>
              {t('record.frequentEmpty')}
            </Text>
          ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {frequentFoods.map((r) => (
              <Pressable
                key={r.id}
                onPress={() => pickFrequent(r)}
                style={{
                  paddingHorizontal: spacing.md,
                  paddingVertical: spacing.sm,
                  borderRadius: 999,
                  backgroundColor: c.surfaceMuted,
                }}
              >
                <Text style={{ color: c.text, fontSize: 12 }}>
                  {r.name} · {Math.round(r.kcal)} kcal
                </Text>
              </Pressable>
            ))}
          </View>
          )}
        </Card>
      ) : null}

      {mode === 'ai_text' ? (
        <Card>
          <TextField
            label={t('record.foodName')}
            value={aiText}
            onChangeText={setAiText}
            placeholder={language === 'zh' ? '例如：两个鸡蛋、一碗米饭和一杯牛奶' : 'e.g. two eggs, a bowl of rice and a glass of milk'}
            multiline
          />
          <Pressable
            onPress={() => void handleTextEstimate()}
            disabled={busy}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              paddingVertical: spacing.md,
              borderRadius: 12,
              backgroundColor: c.accentSoft,
            }}
          >
            {busy ? <ActivityIndicator color={c.accent} /> : <CameraIcon size={18} color={c.accent} />}
            <Text style={{ color: c.accent, fontSize: 14, fontWeight: '600' }}>
              {busy ? t('coach.thinking') : t('home.generate')}
            </Text>
          </Pressable>
        </Card>
      ) : null}

      {mode === 'photo' ? (
        <Card>
          <Row style={{ gap: spacing.sm }}>
            <Pressable
              onPress={() => void handlePhoto(true)}
              style={{ flex: 1, alignItems: 'center', paddingVertical: spacing.xl, borderRadius: 12, backgroundColor: c.surfaceMuted, gap: 8 }}
            >
              <CameraIcon color={c.text} />
              <Text style={{ color: c.text, fontSize: 13 }}>{t('record.photoRecognize')}</Text>
            </Pressable>
            <Pressable
              onPress={() => void handlePhoto(false)}
              style={{ flex: 1, alignItems: 'center', paddingVertical: spacing.xl, borderRadius: 12, backgroundColor: c.surfaceMuted, gap: 8 }}
            >
              <CameraIcon color={c.textSecondary} />
              <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('common.edit')}</Text>
            </Pressable>
          </Row>
          {busy ? (
            <Row justify="center" style={{ gap: 8 }}>
              <ActivityIndicator color={c.accent} />
              <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('coach.thinking')}</Text>
            </Row>
          ) : null}
        </Card>
      ) : null}

      {mode === 'manual' ? (
        <Card>
          <TextField
            label={t('record.searchFood')}
            value={searchTerm}
            onChangeText={setSearchTerm}
            placeholder={language === 'zh' ? '鸡胸肉 / 米饭 / latte' : 'chicken breast / rice / latte'}
          />
          <Pressable
            onPress={() => void handleSearch()}
            style={{ paddingVertical: spacing.sm, alignItems: 'center', borderRadius: 10, backgroundColor: c.surfaceMuted }}
          >
            <Text style={{ color: c.accent, fontSize: 13, fontWeight: '600' }}>
              {searching ? t('common.loading') : t('record.searchFood')}
            </Text>
          </Pressable>
          {results?.length
            ? results.map((item) => (
                <Pressable key={item.id} onPress={() => pickResult(item)} style={{ paddingVertical: 8 }}>
                  <Row>
                    <Text style={{ color: c.text, fontSize: 14, fontWeight: '500' }} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={{ color: c.textTertiary, fontSize: 12 }}>
                      {Math.round(item.kcalPer100g)} kcal/100g
                    </Text>
                  </Row>
                </Pressable>
              ))
            : null}

          {/* Save the current entry as a reusable food. RLS keeps it private. */}
          {app.mode === 'supabase' && toNum(name) === null && name.trim().length >= 2 && (toNum(kcal) ?? 0) > 0 ? (
            <Pressable
              onPress={() => void saveToLibrary()}
              disabled={savingFood}
              style={{ paddingTop: spacing.sm }}
            >
              <Text style={{ color: c.accent, fontSize: 12, fontWeight: '600' }}>
                {savingFood
                  ? t('common.loading')
                  : foodSaved
                    ? t('record.saved')
                    : t('record.saveToLibrary')}
              </Text>
            </Pressable>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <View style={{ gap: spacing.xs }}>
          <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '500' }}>{t('record.meal')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {MEAL_ORDER.map((m) => (
              <Chip key={m} label={t(mealKey(m))} active={m === meal} onPress={() => setMeal(m)} />
            ))}
          </View>
        </View>

        <TextField label={t('record.foodName')} value={name} onChangeText={setName} />
        <TextField
          label={t('record.quantity')}
          value={grams}
          onChangeText={changeGrams}
          keyboardType="decimal-pad"
          suffix="g"
        />

        <Row style={{ gap: spacing.sm }}>
          <TextField label="kcal" value={kcal} onChangeText={setKcal} keyboardType="decimal-pad" style={{ flex: 1 }} />
          <TextField label={`${t('home.protein')} (g)`} value={protein} onChangeText={setProtein} keyboardType="decimal-pad" style={{ flex: 1 }} />
        </Row>
        <Row style={{ gap: spacing.sm }}>
          <TextField label={`${t('home.carbs')} (g)`} value={carbs} onChangeText={setCarbs} keyboardType="decimal-pad" style={{ flex: 1 }} />
          <TextField label={`${t('home.fat')} (g)`} value={fat} onChangeText={setFat} keyboardType="decimal-pad" style={{ flex: 1 }} />
          <TextField label={`${t('home.fiber')} (g)`} value={fiber} onChangeText={setFiber} keyboardType="decimal-pad" style={{ flex: 1 }} />
        </Row>

        {source === 'ai_estimate' ? (
          <Text style={{ color: c.warning, fontSize: 11 }}>
            {t('common.aiEstimate')}
            {confidence !== null ? ` · ${t('record.confidence')} ${Math.round(confidence * 100)}%` : ''}
          </Text>
        ) : null}
      </Card>

      {notice ? <Banner tone="warning" body={notice} /> : null}
      {error ? <Banner tone="danger" body={error} /> : null}
      <RecordHistory
        kind="food"
        items={app.food.slice(0, 8).map((r) => ({
          id: r.id,
          title: `${r.name} · ${Math.round(r.kcal)} kcal`,
          at: r.consumedAt, note: r.note ?? undefined,
        }))}
        emptyText={t('empty.food')}
      />

    </FormScreen>
  );
}
