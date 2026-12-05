'use server';

import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';

/**
 * Manual Premium grants — the only write path until store billing exists.
 * Both RPCs re-check is_admin() server-side, so a leaked form cannot escalate.
 */

export async function grantMembership(formData: FormData): Promise<void> {
  const userId = String(formData.get('userId') ?? '');
  const days = Number(formData.get('days') ?? 30);
  if (!userId || !Number.isFinite(days)) return;

  const supabase = createSupabaseServerClient();
  const { error } = await supabase.rpc('admin_grant_subscription', {
    p_user_id: userId,
    p_days: days,
  });

  if (error) {
    console.error('[admin] grant_subscription failed:', error.message);
  }
  revalidatePath('/users');
}

export async function revokeMembership(formData: FormData): Promise<void> {
  const userId = String(formData.get('userId') ?? '');
  if (!userId) return;

  const supabase = createSupabaseServerClient();
  const { error } = await supabase.rpc('admin_revoke_subscription', {
    p_user_id: userId,
  });

  if (error) {
    console.error('[admin] revoke_subscription failed:', error.message);
  }
  revalidatePath('/users');
}
