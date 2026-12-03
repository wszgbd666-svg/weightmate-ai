import type { UnitSystem } from './types';

const KG_PER_LB = 0.45359237;
const CM_PER_IN = 2.54;
const KM_PER_MI = 1.609344;
const ML_PER_FLOZ = 29.5735295625;

export const round = (value: number, digits = 1): number => {
  const f = 10 ** digits;
  // Half away from zero, so -1.25 → -1.3 (Math.round alone gives -1.2).
  return (Math.sign(value) * Math.round(Math.abs(value) * f)) / f;
};

export const kgToLb = (kg: number): number => kg / KG_PER_LB;
export const lbToKg = (lb: number): number => lb * KG_PER_LB;
export const cmToIn = (cm: number): number => cm / CM_PER_IN;
export const inToCm = (inches: number): number => inches * CM_PER_IN;
export const kmToMi = (km: number): number => km / KM_PER_MI;
export const miToKm = (mi: number): number => mi * KM_PER_MI;
export const mlToFlOz = (ml: number): number => ml / ML_PER_FLOZ;
export const flOzToMl = (floz: number): number => floz * ML_PER_FLOZ;

/** Convert a stored canonical value (kg / cm / km / ml) into the user's display unit. */
export function toDisplay(
  value: number,
  kind: 'weight' | 'height' | 'distance' | 'volume',
  system: UnitSystem,
): number {
  if (system === 'metric') return value;
  switch (kind) {
    case 'weight':
      return kgToLb(value);
    case 'height':
      return cmToIn(value);
    case 'distance':
      return kmToMi(value);
    case 'volume':
      return mlToFlOz(value);
  }
}

/** Convert a user-entered value back to the canonical storage unit. */
export function fromDisplay(
  value: number,
  kind: 'weight' | 'height' | 'distance' | 'volume',
  system: UnitSystem,
): number {
  if (system === 'metric') return value;
  switch (kind) {
    case 'weight':
      return lbToKg(value);
    case 'height':
      return inToCm(value);
    case 'distance':
      return miToKm(value);
    case 'volume':
      return flOzToMl(value);
  }
}

export function unitLabel(
  kind: 'weight' | 'height' | 'distance' | 'volume',
  system: UnitSystem,
): string {
  const metric = kind === 'weight' ? 'kg' : kind === 'height' ? 'cm' : kind === 'distance' ? 'km' : 'ml';
  const imperial = kind === 'weight' ? 'lb' : kind === 'height' ? 'in' : kind === 'distance' ? 'mi' : 'fl oz';
  return system === 'metric' ? metric : imperial;
}

/** `72.4 kg` / `159.6 lb` — canonical input, display-ready output. */
export function formatMeasure(
  canonical: number,
  kind: 'weight' | 'height' | 'distance' | 'volume',
  system: UnitSystem,
  digits = 1,
): string {
  const value = toDisplay(canonical, kind, system);
  return `${round(value, digits).toFixed(digits)} ${unitLabel(kind, system)}`;
}

/** Signed delta with unit, e.g. `-0.8 kg`. Uses the canonical value for the delta. */
export function formatDelta(
  canonicalDelta: number,
  kind: 'weight' | 'height' | 'distance' | 'volume',
  system: UnitSystem,
  digits = 1,
): string {
  const value = toDisplay(Math.abs(canonicalDelta), kind, system);
  const sign = canonicalDelta > 0 ? '+' : canonicalDelta < 0 ? '-' : '';
  return `${sign}${round(value, digits).toFixed(digits)} ${unitLabel(kind, system)}`;
}
