'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
      if (signInError) {
        setError(signInError.message);
        return;
      }
      router.push('/');
      router.refresh();
    } catch {
      setError('登录失败，请检查网络或 Supabase 配置');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand" style={{ padding: 0 }}>
          <div className="brand-mark">W</div>
          <div>
            <div className="brand-title">WeightMate AI</div>
            <div className="brand-sub">管理后台 · 仅限授权人员</div>
          </div>
        </div>

        <label className="stack" style={{ gap: 6 }}>
          <span className="muted">邮箱</span>
          <input
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </label>

        <label className="stack" style={{ gap: 6 }}>
          <span className="muted">密码</span>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>

        {error ? <div className="error-text">{error}</div> : null}

        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? '登录中…' : '登录'}
        </button>

        <div className="muted">
          后台账号使用邮箱 + 密码（与 App 的手机号登录相互独立）。登录后还需在
          <code> admin_users </code> 表中存在记录，否则会被拒绝访问。
        </div>
      </form>
    </div>
  );
}
