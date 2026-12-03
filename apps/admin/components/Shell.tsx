'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

const NAV = [
  { href: '/', label: '总览', hint: 'Overview' },
  { href: '/users', label: '用户管理', hint: 'Users' },
  { href: '/subscriptions', label: '会员与收入', hint: 'Revenue' },
  { href: '/ai', label: 'AI 成本', hint: 'AI usage' },
  { href: '/foods', label: '食物数据库', hint: 'Food DB' },
];

export function Shell({
  children,
  email,
  role,
}: {
  children: React.ReactNode;
  email: string | null;
  role: string;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const signOut = async () => {
    await createSupabaseBrowserClient().auth.signOut();
    router.push('/login');
    router.refresh();
  };

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">W</div>
          <div>
            <div className="brand-title">WeightMate AI</div>
            <div className="brand-sub">Operations console</div>
          </div>
        </div>

        {NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="nav-item"
            data-active={pathname === item.href}
          >
            <span>{item.label}</span>
            <span style={{ fontSize: 10, opacity: 0.55 }}>{item.hint}</span>
          </Link>
        ))}

        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="muted" style={{ padding: '0 10px' }}>
            {email ?? '未登录'} · {role}
          </div>
          <button type="button" className="btn" onClick={() => void signOut()}>
            退出登录
          </button>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
