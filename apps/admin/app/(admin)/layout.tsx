import { requireAdmin } from '@/lib/auth';
import { Shell } from '@/components/Shell';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requireAdmin();
  return (
    <Shell email={session.email} role={session.role}>
      {children}
    </Shell>
  );
}
