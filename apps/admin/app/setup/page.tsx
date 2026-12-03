export const dynamic = 'force-dynamic';

export default function SetupPage() {
  return (
    <div className="auth-wrap">
      <div className="auth-card" style={{ maxWidth: 560 }}>
        <div className="brand" style={{ padding: 0 }}>
          <div className="brand-mark">W</div>
          <div>
            <div className="brand-title">需要配置 Supabase</div>
            <div className="brand-sub">管理后台不会在缺少后端时展示假数据</div>
          </div>
        </div>

        <div className="stack" style={{ fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
          <p style={{ margin: 0 }}>在 <code>apps/admin/.env.local</code> 中填写：</p>
          <pre
            style={{
              background: 'var(--surface-muted)',
              padding: 12,
              borderRadius: 10,
              fontSize: 12,
              overflowX: 'auto',
              margin: 0,
            }}
          >{`NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>`}</pre>
          <p style={{ margin: 0 }}>然后执行迁移并创建管理员：</p>
          <pre
            style={{
              background: 'var(--surface-muted)',
              padding: 12,
              borderRadius: 10,
              fontSize: 12,
              overflowX: 'auto',
              margin: 0,
            }}
          >{`supabase db push
-- 用邮箱注册一个后台账号后：
insert into admin_users (user_id)
select id from auth.users where email = 'ops@example.com';`}</pre>
          <p style={{ margin: 0 }} className="muted">
            注意：这里只使用 anon key。service_role key 永远不会进入浏览器或 App。
          </p>
        </div>

        <a className="btn btn-primary" href="/login">
          已配置，去登录
        </a>
      </div>
    </div>
  );
}
