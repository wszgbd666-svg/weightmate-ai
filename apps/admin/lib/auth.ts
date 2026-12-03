import { redirect } from 'next/navigation';
import { createSupabaseServerClient, isConfigured } from './supabase/server';

export interface AdminSession {
  userId: string;
  email: string | null;
  role: 'admin' | 'support' | 'analyst';
}

/**
 * Server-side guard. Being signed in is not enough — the user must have a row in
 * admin_users. RLS also enforces this, but we fail closed in the UI as well.
 */
export async function requireAdmin(): Promise<AdminSession> {
  if (!isConfigured) redirect('/setup');

  const supabase = createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const { data: adminRow } = await supabase
    .from('admin_users')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle();

  if (!adminRow) redirect('/forbidden');

  return {
    userId: user.id,
    email: user.email ?? null,
    role: (adminRow.role as AdminSession['role']) ?? 'admin',
  };
}
