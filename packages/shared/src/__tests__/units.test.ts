import { describe, expect, it } from './harness';
import {
  cmToIn,
  flOzToMl,
  formatDelta,
  formatMeasure,
  fromDisplay,
  kgToLb,
  kmToMi,
  lbToKg,
  round,
  toDisplay,
  unitLabel,
} from '../units';

describe('unit conversion', () => {
  it('round-trips kg <-> lb within 1e-9', () => {
    const kg = 72.4;
    expect(lbToKg(kgToLb(kg))).toBeCloseTo(kg, 9);
  });
  it('converts inches and miles correctly', () => {
    expect(cmToIn(180)).toBeCloseTo(70.866, 3);
    expect(kmToMi(5)).toBeCloseTo(3.10686, 4);
    expect(flOzToMl(8)).toBeCloseTo(236.588, 3);
  });
  it('returns identity for metric display', () => {
    expect(toDisplay(72.4, 'weight', 'metric')).toBe(72.4);
    expect(unitLabel('weight', 'metric')).toBe('kg');
  });
  it('converts for imperial display and back', () => {
    const shown = toDisplay(72.4, 'weight', 'imperial');
    expect(shown).toBeCloseTo(159.6, 1);
    expect(fromDisplay(shown, 'weight', 'imperial')).toBeCloseTo(72.4, 6);
  });
});

describe('formatting', () => {
  it('formats metric and imperial measures with units', () => {
    expect(formatMeasure(72.4, 'weight', 'metric')).toBe('72.4 kg');
    expect(formatMeasure(72.4, 'weight', 'imperial')).toBe('159.6 lb');
  });
  it('formats signed deltas', () => {
    expect(formatDelta(-0.8, 'weight', 'metric')).toBe('-0.8 kg');
    expect(formatDelta(0.8, 'weight', 'metric')).toBe('+0.8 kg');
    expect(formatDelta(0, 'weight', 'metric')).toBe('0.0 kg');
  });
  it('rounds half away from zero at the requested precision', () => {
    expect(round(1.25, 1)).toBe(1.3);
    expect(round(-1.25, 1)).toBe(-1.3);
  });
});
