import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  alignAverage,
  filterByRange,
  movingAverage,
  type TrendPoint,
} from '../trends';

const point = (date: string, value: number): TrendPoint => ({ date, value });

/** Chart series builder mirroring the analytics screen. */
function buildChart(points: TrendPoint[], range: '7d' | '30d' | '90d' | 'all') {
  const filtered = filterByRange(points, range);
  const averages = alignAverage(filtered, movingAverage(points, 7));
  return { filtered, averages };
}

describe('alignAverage (Bug 5)', () => {
  it('returns one entry per chart point, same length and order', () => {
    const points = Array.from({ length: 10 }, (_, i) =>
      point(`2026-01-${`${i + 1}`.padStart(2, '0')}`, 90 - i * 0.2),
    );
    const { filtered, averages } = buildChart(points, '30d');

    assert.equal(averages.length, filtered.length);
    assert.deepEqual(
      averages.map((v) => v === null),
      filtered.map((p) => {
        const index = points.findIndex((q) => q.date === p.date);
        return index < 6; // a 7-day trailing window is null for the first 6 rows
      }),
    );
  });

  it('keeps the dashed line on the right day when dates are missing', () => {
    // 7 days of data with a 3-day gap: the average must not slide left.
    const points = [
      point('2026-02-01', 80),
      point('2026-02-02', 80.2),
      point('2026-02-05', 79.4),
      point('2026-02-06', 79.1),
      point('2026-02-07', 78.9),
      point('2026-02-08', 78.6),
      point('2026-02-09', 78.4),
    ];
    const averages = alignAverage(points, movingAverage(points, 7));

    assert.equal(averages.length, points.length);
    // First six windows are incomplete → null; the seventh covers all 7 days.
    assert.deepEqual(averages.slice(0, 6), [null, null, null, null, null, null]);
    const expected = Number(
      (points.reduce((sum, p) => sum + p.value, 0) / points.length).toFixed(2),
    );
    assert.equal(averages[6], expected);
  });

  it('handles a 90+ day history without shifting', () => {
    const points = Array.from({ length: 120 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 0, 1 + i));
      return point(d.toISOString().slice(0, 10), 90 - i * 0.05);
    });
    const { filtered, averages } = buildChart(points, '90d');

    assert.equal(filtered.length, 90);
    assert.equal(averages.length, 90);
    assert.ok(averages.every((v) => v !== null), 'a 90-day window always has a full 7-day average');
  });

  it('handles three points and empty input', () => {
    const three = [point('2026-03-01', 80), point('2026-03-02', 79.8), point('2026-03-03', 79.6)];
    assert.deepEqual(alignAverage(three, movingAverage(three, 7)), [null, null, null]);

    assert.deepEqual(alignAverage([], []), []);
    assert.deepEqual(buildChart([], '7d').averages, []);
  });

  it('never produces a longer array than the chart points', () => {
    const points = [point('2026-04-01', 80), point('2026-04-10', 79)];
    const averages = movingAverage(points, 7);
    assert.equal(alignAverage(points, averages).length, points.length);
  });
});
