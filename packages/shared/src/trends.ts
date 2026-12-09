import { addDays, daysBetween, parseISODate, toISODate } from './dates';
import type { ISODate } from './types';
import { round } from './units';

export interface TrendPoint {
  date: ISODate;
  value: number;
}

export interface MovingAveragePoint extends TrendPoint {
  /** `null` until a full window of data exists — never back-fill with a fake average. */
  average: number | null;
}

/**
 * Trailing moving average. Sorts by date, de-duplicates same-day entries by keeping
 * the latest value, and leaves the average `null` while the window is incomplete.
 */
export function movingAverage(points: TrendPoint[], window = 7): MovingAveragePoint[] {
  const byDate = new Map<ISODate, number>();
  for (const p of [...points].sort((a, b) => a.date.localeCompare(b.date))) {
    byDate.set(p.date, p.value);
  }
  const sorted = [...byDate.entries()].map(([date, value]) => ({ date, value }));
  const out: MovingAveragePoint[] = [];
  const buffer: number[] = [];

  for (const point of sorted) {
    buffer.push(point.value);
    if (buffer.length > window) buffer.shift();
    const average =
      buffer.length === window ? round(buffer.reduce((a, b) => a + b, 0) / buffer.length, 2) : null;
    out.push({ ...point, average });
  }
  return out;
}

export interface TrendSummary {
  count: number;
  first: TrendPoint | null;
  last: TrendPoint | null;
  /** Change between first and last observation, in the canonical unit. */
  delta: number | null;
  /** Average change per week across the observed span. */
  weeklyRate: number | null;
  min: number | null;
  max: number | null;
  spanDays: number;
}

export function summarizeTrend(points: TrendPoint[]): TrendSummary {
  if (points.length === 0) {
    return { count: 0, first: null, last: null, delta: null, weeklyRate: null, min: null, max: null, spanDays: 0 };
  }
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const first = sorted[0] ?? null;
  const last = sorted[sorted.length - 1] ?? null;
  const values = sorted.map((p) => p.value);
  const spanDays = first && last ? Math.max(1, daysBetween(parseISODate(first.date), parseISODate(last.date))) : 0;
  const delta = first && last ? round(last.value - first.value, 2) : null;

  return {
    count: sorted.length,
    first,
    last,
    delta,
    weeklyRate: delta !== null && spanDays > 0 ? round((delta / spanDays) * 7, 2) : null,
    min: Math.min(...values),
    max: Math.max(...values),
    spanDays,
  };
}

/** Least-squares slope per day; used for "is the long-term trend actually moving?" */
export function trendSlope(points: TrendPoint[]): number | null {
  if (points.length < 2) return null;
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const base = parseISODate(sorted[0]!.date);
  const xs = sorted.map((p) => daysBetween(base, parseISODate(p.date)));
  const ys = sorted.map((p) => p.value);
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    num += (xs[i]! - meanX) * (ys[i]! - meanY);
    den += (xs[i]! - meanX) ** 2;
  }
  if (den === 0) return null;
  return round((num / den) * 7, 3);
}

export type RangeKey = '7d' | '30d' | '90d' | 'all';

/**
 * Align a moving-average series to a set of chart points, by date.
 *
 * Charts draw the line and the average as two arrays matched by index, so the
 * arrays MUST have the same length and the same date order. Filtering the two
 * independently (the old bug) shifts the dashed line onto the wrong days.
 */
export function alignAverage(
  points: TrendPoint[],
  averages: MovingAveragePoint[],
): (number | null)[] {
  const byDate = new Map<string, number | null>();
  for (const a of averages) byDate.set(a.date, a.average);
  return points.map((p) => byDate.get(p.date) ?? null);
}

export function rangeToDays(range: RangeKey): number | null {
  if (range === 'all') return null;
  return range === '7d' ? 7 : range === '30d' ? 30 : 90;
}

export function filterByRange<T extends { date: ISODate }>(points: T[], range: RangeKey): T[] {
  const days = rangeToDays(range);
  if (days === null || points.length === 0) return points;
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const last = sorted[sorted.length - 1]!;
  const cutoff = new Date(parseISODate(last.date));
  cutoff.setDate(cutoff.getDate() - days + 1);
  const cutoffIso = toISODate(cutoff);
  return sorted.filter((p) => p.date >= cutoffIso);
}

/**
 * A single-day weight swing is noise, not failure. This decides whether a change is
 * worth telling the user about, based on the 7-day average rather than raw days.
 */
export function classifyChange(weeklyRate: number | null, goalType: 'lose' | 'maintain' | 'gain'): 'on_track' | 'stalled' | 'too_fast' | 'unknown' {
  if (weeklyRate === null) return 'unknown';
  if (goalType === 'maintain') return Math.abs(weeklyRate) <= 0.3 ? 'on_track' : 'too_fast';
  const towardGoal = goalType === 'lose' ? -weeklyRate : weeklyRate;
  if (towardGoal <= 0.05) return 'stalled';
  if (towardGoal > (goalType === 'lose' ? 1.0 : 0.6)) return 'too_fast';
  return 'on_track';
}

/**
 * Consecutive days with at least one record, walking backwards from `today`.
 * A streak is the cheapest retention signal there is: it makes "don't break the
 * chain" concrete, and it costs nothing to compute.
 */
export function currentStreak(dates: ISODate[], today: ISODate): number {
  const seen = new Set(dates);
  let streak = 0;
  let cursor = parseISODate(today);

  while (seen.has(toISODate(cursor)) && streak < 3650) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

/**
 * Extrapolates the recent slope to the target weight.
 * Returns null when the trend is flat, moving away from the target, or too sparse
 * to mean anything — an honest null beats a confident wrong date.
 */
export function projectGoalDate(
  points: TrendPoint[],
  targetKg: number,
  today: ISODate,
): ISODate | null {
  const recent = points.filter((p) => daysBetween(parseISODate(p.date), parseISODate(today)) <= 21);
  if (recent.length < 4) return null;

  const slope = trendSlope(recent);
  if (slope === null || Math.abs(slope) < 0.005) return null;

  const last = recent[recent.length - 1];
  if (!last) return null;
  const remaining = targetKg - last.value;
  if (remaining === 0) return today;
  // Moving the wrong way: no honest date to give.
  if (Math.sign(remaining) !== Math.sign(slope)) return null;

  const daysNeeded = Math.ceil(remaining / slope);
  if (daysNeeded <= 0 || daysNeeded > 1460) return null;

  return toISODate(addDays(parseISODate(today), daysNeeded));
}
