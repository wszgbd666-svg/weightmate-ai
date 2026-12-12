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

export interface NewUserFood {
  name: string;
  category: string;
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
  fiberPer100g: number;
}

/**
 * Saves a food the user created. RLS restricts it to its owner
 * (`is_user_created = true AND created_by = auth.uid()`), so it is visible to
 * nobody else and never enters the curated catalogue.
 *
 * Requires a signed-in Supabase session; local mode has no shared catalogue.
 */
export async function createUserFood(input: NewUserFood): Promise<string> {
  const client = getSupabase();
  if (!client) throw new Error('food_library_requires_cloud');

  const { data: auth } = await client.auth.getUser();
  if (!auth.user) throw new Error('unauthorized');

  const name = input.name.trim();
  if (name.length < 2) throw new Error('invalid_name');
  if (!(input.kcalPer100g > 0)) throw new Error('invalid_kcal');

  const { data, error } = await client
    .from('food_database')
    .insert({
      name,
      category: input.category || 'other',
      kcal_per_100g: input.kcalPer100g,
      protein_per_100g: Math.max(0, input.proteinPer100g),
      carbs_per_100g: Math.max(0, input.carbsPer100g),
      fat_per_100g: Math.max(0, input.fatPer100g),
      fiber_per_100g: Math.max(0, input.fiberPer100g),
      is_verified: false,
      is_user_created: true,
      created_by: auth.user.id,
      source: 'manual',
    })
    .select('id')
    .single();

  if (error) throw new Error(error.message);
  return String((data as Record<string, unknown>).id);
}
