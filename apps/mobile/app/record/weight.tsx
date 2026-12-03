import { formatMeasure, fromDisplay, toDisplay, unitLabel } from '@weightmate/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { FormScreen } from '../../src/components/FormScreen';
import { Banner, Card, Row, SectionHeader, TextField } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { isoDateOffset, isoFromParts, partsFromIso, todayIso, nowTime } from '../../src/lib/datetime';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme';

export default function WeightEntry() {
  const { c, spacing } = useTheme();
  const { t, language } = useI18n();
  const router = useRouter();
  const app = useApp();
  const params = useLocalSearchParams<{ id?: string }>();

  const unit = app.profile?.unitSystem ?? 'metric';
  const [editingId, setEditingId] = useState<string | null>(params.id ?? null);
  const editing = useMemo(
    () => (editingId ? app.weight.find((r) => r.id === editingId) ?? null : null),
    [app.weight, editingId],
  );

  const initial = editing ? partsFromIso(editing.measuredAt) : { date: todayIso(), time: nowTime() };

  const [value, setValue] = useState(
    editing ? String(toDisplay(editing.weightKg, 'weight', unit).toFixed(1)) : '',
  );
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [note, setNote] = useState(editing?.note ?? '');
  const [bodyFat, setBodyFat] = useState(editing?.bodyFatPct ? String(editing.bodyFatPct) : '');
  const [error, setError] = useState<string | null>(null);

  const startEdit = (row: (typeof app.weight)[number]) => {
    const parts = partsFromIso(row.measuredAt);
    setEditingId(row.id);
    setValue(toDisplay(row.weightKg, 'weight', unit).toFixed(1));
    setDate(parts.date);
    setTime(parts.time);
    setNote(row.note ?? '');
    setBodyFat(row.bodyFatPct ? String(row.bodyFatPct) : '');
  };

  const parsed = Number(value.replace(',', '.'));
  const weightKg = Number.isFinite(parsed) && parsed > 0 ? fromDisplay(parsed, 'weight', unit) : null;
  const canSave = weightKg !== null && weightKg >= 20 && weightKg <= 400;

  const save = async () => {
    setError(null);
    const measuredAt = isoFromParts(date, time);
    if (!measuredAt) {
      setError(`${t('record.dateTime')}: YYYY-MM-DD / HH:mm`);
      return;
    }
    if (!weightKg) {
      setError(t('errors.outOfRange'));
      return;
    }
    const fat = bodyFat ? Number(bodyFat.replace(',', '.')) : null;
    try {
      if (editing) {
        await app.updateRecord('weight', editing.id, {
          weightKg: Math.round(weightKg * 10) / 10,
          measuredAt,
          note: note.trim() || null,
          bodyFatPct: fat && fat > 0 && fat < 70 ? fat : null,
        });
      } else {
        await app.addRecord('weight', {
          measuredAt,
          weightKg: Math.round(weightKg * 10) / 10,
          bodyFatPct: fat && fat > 0 && fat < 70 ? fat : null,
          muscleMassKg: null,
          note: note.trim() || null,
          source: 'manual',
        });
      }
      router.back();
    } catch {
      setError(t('errors.generic'));
    }
  };

  const history = useMemo(
    () => [...app.weight].sort((a, b) => b.measuredAt.localeCompare(a.measuredAt)).slice(0, 8),
    [app.weight],
  );

  return (
    <FormScreen title={t('record.weight')} onSave={() => void save()} saving={app.busy} canSave={canSave}>
      <Card>
        <TextField
          label={t('record.weightValue')}
          value={value}
          onChangeText={setValue}
          keyboardType="decimal-pad"
          suffix={unitLabel('weight', unit)}
          autoFocus
          error={value && !canSave ? t('errors.outOfRange') : null}
        />
        <Row style={{ gap: spacing.md }}>
          <TextField label={t('record.dateTime')} value={date} onChangeText={setDate} style={{ flex: 1.4 }} />
          <TextField label=" " value={time} onChangeText={setTime} style={{ flex: 1 }} />
        </Row>
        <Row style={{ gap: spacing.sm }}>
          {[
            { label: t('common.today'), date: todayIso() },
            { label: t('common.yesterday'), date: isoDateOffset(-1) },
          ].map((chip) => (
            <Pressable
              key={chip.label}
              onPress={() => setDate(chip.date)}
              style={{
                paddingHorizontal: spacing.md,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: date === chip.date ? c.accentSoft : c.surfaceMuted,
              }}
            >
              <Text style={{ color: date === chip.date ? c.accent : c.textSecondary, fontSize: 12 }}>
                {chip.label}
              </Text>
            </Pressable>
          ))}
        </Row>
        <TextField
          label={`${t('record.bodyFat')} (%) · ${t('common.optional')}`}
          value={bodyFat}
          onChangeText={setBodyFat}
          keyboardType="decimal-pad"
        />
        <TextField
          label={t('record.note')}
          value={note}
          onChangeText={setNote}
          placeholder={t('record.notePlaceholder')}
          maxLength={120}
        />
      </Card>

      {error ? <Banner tone="danger" body={error} /> : null}

      <Banner body={t('record.aiEstimateHint')} />

      <SectionHeader title={t('record.history')} />
      <Card>
        {history.length === 0 ? (
          <Text style={{ color: c.textTertiary, fontSize: 13 }}>{t('empty.weight')}</Text>
        ) : (
          history.map((row) => (
            <Row key={row.id} style={{ paddingVertical: 6 }}>
              <Pressable
                onPress={() => startEdit(row)}
                style={{ flex: 1 }}
              >
                <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>
                  {formatMeasure(row.weightKg, 'weight', unit)}
                </Text>
                <Text style={{ color: c.textTertiary, fontSize: 11 }}>
                  {new Date(row.measuredAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  {row.note ? ` · ${row.note}` : ''}
                </Text>
              </Pressable>
              <Pressable
                hitSlop={10}
                onPress={() =>
                  Alert.alert(t('common.delete'), t('record.deleteConfirm'), [
                    { text: t('common.cancel'), style: 'cancel' },
                    {
                      text: t('common.delete'),
                      style: 'destructive',
                      onPress: () => void app.removeRecord('weight', row.id),
                    },
                  ])
                }
              >
                <Text style={{ color: c.danger, fontSize: 12 }}>{t('common.delete')}</Text>
              </Pressable>
            </Row>
          ))
        )}
      </Card>
    </FormScreen>
  );
}
