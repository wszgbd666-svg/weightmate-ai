import { requireUser, serviceClient } from '../_shared/auth.ts';
import { error, json, preflight } from '../_shared/cors.ts';

/**
 * Hard-deletes the caller's account. Only the service role can remove an
 * auth.users row; the ON DELETE CASCADE on every table takes the health data
 * with it, so "delete my account" really means gone.
 */
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return error('method_not_allowed', 405);

  const supabase = serviceClient();

  try {
    const caller = await requireUser(req);

    // Delete the user's private files first: removing auth.users cascades the rows
    // but leaves storage objects orphaned (audit finding N3).
    const { data: objects } = await supabase.storage.from('health-media').list(caller.id, {
      limit: 1000,
      sortBy: { column: 'name', order: 'asc' },
    });

    const paths: string[] = [];
    for (const entry of objects ?? []) {
      if (entry.id === null) {
        // Folder — list one level deeper (food/, reports/).
        const { data: nested } = await supabase.storage
          .from('health-media')
          .list(`${caller.id}/${entry.name}`, { limit: 1000 });
        for (const child of nested ?? []) {
          if (child.id !== null) paths.push(`${caller.id}/${entry.name}/${child.name}`);
        }
      } else {
        paths.push(`${caller.id}/${entry.name}`);
      }
    }

    if (paths.length > 0) {
      await supabase.storage.from('health-media').remove(paths);
    }

    await supabase.from('audit_logs').insert({
      actor_id: caller.id,
      action: 'account.delete',
      target: caller.id,
      metadata: { requested_at: new Date().toISOString(), files_removed: paths.length },
    });

    const { error: deleteError } = await supabase.auth.admin.deleteUser(caller.id);
    if (deleteError) return error(deleteError.message, 500);

    return json({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'unknown_error';
    if (message === 'unauthorized') return error('unauthorized', 401);
    return error('delete_failed', 500);
  }
});
