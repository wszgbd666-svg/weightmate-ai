import type { FoodItem } from '@weightmate/shared';
import { getSupabase } from './supabase';

export interface FoodSearchResult {
  id: string;
  name: string;
  category: string;
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
  fiberPer100g: number;
}

/**
 * Live query against the shared `food_database` table. Returns an empty list when
 * Supabase is not configured — the caller shows "database unavailable" rather than
 * inventing results.
 */
export async function searchFoodDatabase(query: string, limit = 15): Promise<FoodSearchResult[]> {
  const client = getSupabase();
  const term = query.trim();
  if (!client || term.length < 2) return [];

  const escaped = term.replace(/[%,()]/g, ' ');
  const { data, error } = await client
    .from('food_database')
    .select('id,name,name_zh,category,kcal_per_100g,protein_per_100g,carbs_per_100g,fat_per_100g,fiber_per_100g')
    .or(`name.ilike.%${escaped}%,name_zh.ilike.%${escaped}%`)
    .eq('is_verified', true)
    .limit(limit);
  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: String(r.id),
      name: (r.name_zh as string | null) ?? String(r.name),
      category: String(r.category ?? ''),
      kcalPer100g: Number(r.kcal_per_100g ?? 0),
      proteinPer100g: Number(r.protein_per_100g ?? 0),
      carbsPer100g: Number(r.carbs_per_100g ?? 0),
      fatPer100g: Number(r.fat_per_100g ?? 0),
      fiberPer100g: Number(r.fiber_per_100g ?? 0),
    };
  });
}

export function scalePer100g(item: FoodSearchResult, grams: number) {
  const f = grams / 100;
  return {
    kcal: Math.round(item.kcalPer100g * f),
    proteinG: Math.round(item.proteinPer100g * f * 10) / 10,
    carbsG: Math.round(item.carbsPer100g * f * 10) / 10,
    fatG: Math.round(item.fatPer100g * f * 10) / 10,
    fiberG: Math.round(item.fiberPer100g * f * 10) / 10,
  };
}

export type { FoodItem };
