import { getSupabase } from '../lib/supabase';
import { LocalRepository } from './localRepository';
import type { HealthRepository } from './repository';
import { SupabaseRepository } from './supabaseRepository';

export function createRepository(userId: string): HealthRepository {
  const client = getSupabase();
  return client ? new SupabaseRepository(client, userId) : new LocalRepository(userId);
}
