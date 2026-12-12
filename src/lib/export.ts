import type {
  BodyMeasurement,
  ExerciseRecord,
  FoodRecord,
  SleepRecord,
  WaterRecord,
  WeightRecord,
} from '@weightmate/shared';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/**
 * One long-format CSV rather than a file per table: users open this in Excel or
 * Numbers and pivot on the type column, and a single share sheet is far less
 * confusing than four sequential dialogs.
 */

export interface ExportPayload {
  weight: WeightRecord[];
  measurement: BodyMeasurement[];
  food: FoodRecord[];
  exercise: ExerciseRecord[];
  water: WaterRecord[];
  sleep: SleepRecord[];
}

const HEADER = ['类型', '日期时间', '项目', '数值', '单位', '备注'];

function escapeCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  // Quote when the cell contains a delimiter, quote or newline; double any quotes.
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function row(cells: (string | number | null | undefined)[]): string {
  return cells.map(escapeCell).join(',');
}

/** `2026-12-05 08:30` — local wall-clock, which is what a spreadsheet expects. */
function stamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function buildCsv(payload: ExportPayload): string {
  const lines: string[] = [row(HEADER)];

  for (const r of payload.weight) {
    lines.push(row(['体重', stamp(r.measuredAt), '', r.weightKg, 'kg', r.note ?? '']));
    if (r.bodyFatPct !== null) {
      lines.push(row(['体脂率', stamp(r.measuredAt), '', r.bodyFatPct, '%', '']));
    }
    if (r.muscleMassKg !== null) {
      lines.push(row(['肌肉量', stamp(r.measuredAt), '', r.muscleMassKg, 'kg', '']));
    }
  }

  for (const r of payload.measurement) {
    const at = stamp(r.measuredAt);
    if (r.waistCm !== null) lines.push(row(['围度', at, '腰围', r.waistCm, 'cm', '']));
    if (r.hipCm !== null) lines.push(row(['围度', at, '臀围', r.hipCm, 'cm', '']));
    if (r.chestCm !== null) lines.push(row(['围度', at, '胸围', r.chestCm, 'cm', '']));
  }

  for (const r of payload.food) {
    lines.push(row(['饮食', stamp(r.consumedAt), `${r.mealType}·${r.name}`, r.kcal, 'kcal', r.note ?? '']));
    lines.push(row(['营养', stamp(r.consumedAt), `${r.name}·蛋白质`, r.proteinG, 'g', '']));
    lines.push(row(['营养', stamp(r.consumedAt), `${r.name}·碳水`, r.carbsG, 'g', '']));
    lines.push(row(['营养', stamp(r.consumedAt), `${r.name}·脂肪`, r.fatG, 'g', '']));
    lines.push(row(['营养', stamp(r.consumedAt), `${r.name}·膳食纤维`, r.fiberG, 'g', '']));
  }

  for (const r of payload.exercise) {
    lines.push(row(['运动', stamp(r.startedAt), r.type, r.durationMin, 'min', r.note ?? '']));
    lines.push(row(['运动消耗', stamp(r.startedAt), r.type, r.kcalBurned, 'kcal', '']));
  }

  for (const r of payload.water) {
    lines.push(row(['饮水', stamp(r.recordedAt), '', r.volumeMl, 'ml', '']));
  }

  for (const r of payload.sleep) {
    lines.push(row(['睡眠', stamp(r.sleepAt), '', r.durationMin, 'min', `质量 ${r.quality}/5`]));
  }

  return lines.join('\r\n');
}

export async function exportCsv(payload: ExportPayload, dialogTitle: string): Promise<void> {
  const csv = buildCsv(payload);
  const today = new Date().toISOString().slice(0, 10);
  // BOM so Excel on Windows reads UTF-8 Chinese correctly instead of mojibake.
  const body = `\uFEFF${csv}`;
  const target = `${FileSystem.cacheDirectory}weightmate-${today}.csv`;

  await FileSystem.writeAsStringAsync(target, body, { encoding: FileSystem.EncodingType.UTF8 });

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('sharing_unavailable');
  }
  await Sharing.shareAsync(target, {
    mimeType: 'text/csv',
    dialogTitle,
    UTI: 'public.comma-separated-values-text',
  });
}
