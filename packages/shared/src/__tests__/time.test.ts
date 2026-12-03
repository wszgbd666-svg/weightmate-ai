import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  deviceTimeZone,
  localDateISO,
  minutesToTime,
  parseTimeToMinutes,
  sleepWindow,
  startOfLocalDayUtc,
} from '../time';
import { compareRecordsDesc, sortRecordsDesc, TIME_FIELD } from '../ordering';
import type { WeightRecord } from '../types';

describe('parseTimeToMinutes (Bug 7)', () => {
  it('accepts both 9:00 and 09:00', () => {
    assert.equal(parseTimeToMinutes('9:00'), 540);
    assert.equal(parseTimeToMinutes('09:00'), 540);
    assert.equal(parseTimeToMinutes(' 23:30 '), 1410);
  });
  it('rejects invalid input instead of coercing', () => {
    for (const bad of ['', '24:00', '12:60', '12', 'ab:cd', '-1:00', '12:5']) {
      assert.equal(parseTimeToMinutes(bad), null, `expected null for ${bad}`);
    }
  });
  it('formats minutes back to HH:mm', () => {
    assert.equal(minutesToTime(540), '09:00');
    assert.equal(minutesToTime(0), '00:00');
    assert.equal(minutesToTime(1440), '00:00');
  });
});

describe('sleepWindow (Bug 7)', () => {
  it('handles the normal same-day window', () => {
    const w = sleepWindow('09:00', '17:00');
    assert.equal(w?.minutes, 480);
    assert.equal(w?.crossMidnight, false);
  });
  it('handles crossing midnight', () => {
    assert.equal(sleepWindow('23:00', '07:00')?.minutes, 480);
    assert.equal(sleepWindow('22:30', '06:30')?.minutes, 480);
    assert.equal(sleepWindow('00:30', '08:00')?.minutes, 450);
    assert.equal(sleepWindow('23:30', '00:30')?.minutes, 60);
  });
  it('does not misread a single-digit hour as crossing midnight', () => {
    // The old string comparison ('9:00' > '07:00') flagged this as cross-midnight.
    const w = sleepWindow('9:00', '17:00');
    assert.equal(w?.crossMidnight, false);
    assert.equal(w?.minutes, 480);
  });
  it('rejects zero, absurd and malformed windows', () => {
    assert.equal(sleepWindow('07:00', '07:00'), null);
    assert.equal(sleepWindow('10:00', '09:00'), null, '23h is above the 16h ceiling');
    assert.equal(sleepWindow('25:00', '07:00'), null);
    assert.equal(sleepWindow('', '07:00'), null);
  });
  it('flags the cross-midnight direction explicitly', () => {
    assert.equal(sleepWindow('23:00', '07:00')?.crossMidnight, true);
    assert.equal(sleepWindow('01:00', '09:00')?.crossMidnight, false);
  });
});

describe('timezone helpers (Bug 10)', () => {
  it('computes the local date in a fixed-offset zone', () => {
    // 2026-06-01T17:30Z is 2026-06-02 01:30 in Shanghai.
    const at = new Date('2026-06-01T17:30:00.000Z');
    assert.equal(localDateISO('Asia/Shanghai', at), '2026-06-02');
    assert.equal(localDateISO('UTC', at), '2026-06-01');
  });

  it('starts the local day at the right UTC instant', () => {
    const at = new Date('2026-06-01T17:30:00.000Z');
    const start = startOfLocalDayUtc('Asia/Shanghai', at);
    assert.equal(start.toISOString(), '2026-06-01T16:00:00.000Z');
    assert.ok(start.getTime() <= at.getTime());
  });

  it('handles a DST zone without throwing', () => {
    const summer = new Date('2026-07-01T12:00:00.000Z');
    const winter = new Date('2026-01-01T12:00:00.000Z');
    const summerStart = startOfLocalDayUtc('Europe/Helsinki', summer);
    const winterStart = startOfLocalDayUtc('Europe/Helsinki', winter);
    assert.equal(summerStart.toISOString(), '2026-06-30T21:00:00.000Z'); // UTC+3
    assert.equal(winterStart.toISOString(), '2025-12-31T22:00:00.000Z'); // UTC+2
  });

  it('falls back to a usable zone', () => {
    assert.equal(typeof deviceTimeZone(), 'string');
    assert.ok(deviceTimeZone().length > 0);
  });
});

describe('record ordering (Bug 2)', () => {
  const rec = (id: string, measuredAt: string, createdAt: string): WeightRecord => ({
    id,
    userId: 'u1',
    measuredAt,
    weightKg: 80,
    bodyFatPct: null,
    muscleMassKg: null,
    note: null,
    source: 'manual',
    createdAt,
  });

  it('sorts by primary timestamp descending', () => {
    const rows = [
      rec('a', '2026-01-01T07:00:00.000Z', '2026-01-01T07:00:00.000Z'),
      rec('b', '2026-01-03T07:00:00.000Z', '2026-01-03T07:00:00.000Z'),
      rec('c', '2026-01-02T07:00:00.000Z', '2026-01-02T07:00:00.000Z'),
    ];
    assert.deepEqual(sortRecordsDesc('weight', rows).map((r) => r.id), ['b', 'c', 'a']);
  });

  it('breaks ties with createdAt then id', () => {
    const at = '2026-01-01T07:00:00.000Z';
    const rows = [
      rec('x', at, '2026-01-01T07:00:01.000Z'),
      rec('y', at, '2026-01-01T07:00:03.000Z'),
      rec('z', at, '2026-01-01T07:00:01.000Z'),
    ];
    // y has the newest createdAt; x and z tie, so id DESC puts z before x.
    assert.deepEqual(sortRecordsDesc('weight', rows).map((r) => r.id), ['y', 'z', 'x']);
  });

  it('is stable and does not mutate the input', () => {
    const rows = [rec('a', '2026-01-01T07:00:00.000Z', '2026-01-01T07:00:00.000Z')];
    const copy = [...rows];
    sortRecordsDesc('weight', rows);
    assert.deepEqual(rows, copy);
    assert.equal(compareRecordsDesc('weight', rows[0]!, rows[0]!), 0);
  });

  it('maps every entity kind to its timestamp field', () => {
    assert.equal(TIME_FIELD.weight, 'measuredAt');
    assert.equal(TIME_FIELD.food, 'consumedAt');
    assert.equal(TIME_FIELD.exercise, 'startedAt');
    assert.equal(TIME_FIELD.water, 'recordedAt');
    assert.equal(TIME_FIELD.sleep, 'wakeAt');
    assert.equal(TIME_FIELD.measurement, 'measuredAt');
  });
});
