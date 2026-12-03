import { describe, expect, it } from './harness';
import {
  basalMetabolicRate,
  bmi,
  bmiCategory,
  calorieTarget,
  estimateExerciseKcal,
  goalProgress,
  katchMcArdle,
  macroTargets,
  safetyFlags,
  totalDailyEnergyExpenditure,
  waterTargetMl,
  ageFromBirthDate,
} from '../formulas';

describe('bmi', () => {
  it('computes and rounds to one decimal', () => {
    expect(bmi(72, 178)).toBe(22.7);
  });
  it('returns null for invalid input instead of Infinity/NaN', () => {
    expect(bmi(0, 178)).toBeNull();
    expect(bmi(72, 0)).toBeNull();
  });
  it('classifies boundaries', () => {
    expect(bmiCategory(18.4)).toBe('underweight');
    expect(bmiCategory(18.5)).toBe('normal');
    expect(bmiCategory(25)).toBe('overweight');
    expect(bmiCategory(30)).toBe('obese');
  });
});

describe('basalMetabolicRate', () => {
  it('matches Mifflin-St Jeor for a male', () => {
    // 10*80 + 6.25*180 - 5*30 + 5 = 800 + 1125 - 150 + 5 = 1780
    expect(basalMetabolicRate({ weightKg: 80, heightCm: 180, age: 30, sex: 'male' })).toBe(1780);
  });
  it('matches Mifflin-St Jeor for a female', () => {
    // 10*60 + 6.25*165 - 5*28 - 161 = 600 + 1031.25 - 140 - 161 = 1330.25
    expect(basalMetabolicRate({ weightKg: 60, heightCm: 165, age: 28, sex: 'female' })).toBe(1330);
  });
  it('refuses to guess when sex is unspecified', () => {
    expect(basalMetabolicRate({ weightKg: 60, heightCm: 165, age: 28, sex: 'other' })).toBeNull();
    expect(basalMetabolicRate({ weightKg: 60, heightCm: 165, age: null, sex: 'female' })).toBeNull();
  });
  it('derives TDEE from activity factor', () => {
    expect(totalDailyEnergyExpenditure(1780, 'moderate')).toBe(2759);
    expect(totalDailyEnergyExpenditure(null, 'moderate')).toBeNull();
  });
  it('uses Katch-McArdle when body fat is known', () => {
    // 370 + 21.6 * (80 * 0.8) = 370 + 21.6*64 = 1752.4
    expect(katchMcArdle(80, 20)).toBe(1752);
    expect(katchMcArdle(80, 75)).toBeNull();
  });
});

describe('calorieTarget', () => {
  it('never drops a female target below 1200 kcal', () => {
    const result = calorieTarget({ tdee: 1400, goalType: 'lose', weeklyRateKg: -1, sex: 'female' });
    expect(result.kcal).toBe(1200);
    expect(result.capped).toBe(true);
    expect(result.reason).toBe('floor');
  });
  it('caps the deficit at 25% of TDEE', () => {
    const result = calorieTarget({ tdee: 2600, goalType: 'lose', weeklyRateKg: -1.5, sex: 'male' });
    expect(result.kcal).toBe(1950);
    expect(result.reason).toBe('max_deficit');
  });
  it('applies a standard 0.5 kg/week deficit', () => {
    // 2400 - (0.5*7700/7) = 2400 - 550 = 1850
    expect(calorieTarget({ tdee: 2400, goalType: 'lose', weeklyRateKg: -0.5, sex: 'male' }).kcal).toBe(1850);
  });
  it('adds a surplus when gaining', () => {
    // 2400 + (0.25*7700/7) = 2400 + 275 = 2675
    expect(calorieTarget({ tdee: 2400, goalType: 'gain', weeklyRateKg: 0.25, sex: 'male' }).kcal).toBe(2675);
  });
  it('returns null without a TDEE', () => {
    expect(calorieTarget({ tdee: null, goalType: 'lose', weeklyRateKg: -0.5, sex: 'male' }).kcal).toBeNull();
  });
});

describe('macroTargets', () => {
  it('splits calories across macros and stays within 3% of the target', () => {
    const macros = macroTargets({ kcal: 2000, weightKg: 75, goalType: 'lose' });
    expect(macros).not.toBeNull();
    if (!macros) return;
    const total = macros.proteinG * 4 + macros.carbsG * 4 + macros.fatG * 9;
    expect(Math.abs(total - 2000)).toBeLessThan(60);
    expect(macros.proteinG).toBe(135); // 75 * 1.8
    expect(macros.fiberG).toBe(28);
  });
  it('returns null when calories or weight are unknown', () => {
    expect(macroTargets({ kcal: null, weightKg: 75, goalType: 'lose' })).toBeNull();
  });
});

describe('goalProgress', () => {
  it('computes percentage toward a loss goal', () => {
    const p = goalProgress({ startWeightKg: 90, currentWeightKg: 85, targetWeightKg: 80 });
    expect(p.changedKg).toBe(-5);
    expect(p.remainingKg).toBe(5);
    expect(p.percent).toBe(50);
    expect(p.direction).toBe('lose');
  });
  it('clamps at 100% and flags an exceeded target', () => {
    const p = goalProgress({ startWeightKg: 90, currentWeightKg: 78, targetWeightKg: 80 });
    expect(p.percent).toBe(100);
    expect(p.exceeded).toBe(true);
  });
  it('never reports negative progress when moving the wrong way', () => {
    const p = goalProgress({ startWeightKg: 90, currentWeightKg: 93, targetWeightKg: 80 });
    expect(p.percent).toBe(0);
  });
  it('returns empty progress when any input is missing', () => {
    expect(goalProgress({ startWeightKg: null, currentWeightKg: 85, targetWeightKg: 80 }).percent).toBeNull();
  });
});

describe('water + exercise estimates', () => {
  it('rounds water target to 50 ml steps', () => {
    expect(waterTargetMl(72)).toBe(2500);
  });
  it('estimates exercise calories from MET', () => {
    // 9.8 MET * 75 kg * 0.5 h = 367.5
    expect(estimateExerciseKcal({ type: 'running', durationMin: 30, intensity: 'moderate', weightKg: 75 })).toBe(368);
    expect(estimateExerciseKcal({ type: 'running', durationMin: 0, intensity: 'moderate', weightKg: 75 })).toBeNull();
  });
});

describe('safetyFlags', () => {
  it('flags minors and underweight users', () => {
    expect(safetyFlags({ age: 16, bmiValue: 17 })).toEqual(['minor', 'underweight']);
  });
  it('flags pregnancy and missing profile', () => {
    expect(safetyFlags({ age: null, bmiValue: null, pregnant: true })).toEqual(['no_profile', 'pregnant']);
  });
  it('returns nothing for a healthy adult', () => {
    expect(safetyFlags({ age: 32, bmiValue: 22.5 })).toEqual([]);
  });
});

describe('ageFromBirthDate', () => {
  it('handles birthdays that have not happened yet this year', () => {
    const today = new Date('2026-03-01T00:00:00Z');
    expect(ageFromBirthDate('1990-06-15', today)).toBe(35);
    expect(ageFromBirthDate('1990-01-15', today)).toBe(36);
  });
  it('returns null for missing or invalid dates', () => {
    expect(ageFromBirthDate(null)).toBeNull();
    expect(ageFromBirthDate('not-a-date')).toBeNull();
  });
});
