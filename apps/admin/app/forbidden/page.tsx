export default function ForbiddenPage() {
  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <h1 style={{ margin: 0, fontSize: 22 }}>403 · 无访问权限</h1>
        <p className="muted" style={{ margin: 0, lineHeight: 1.7 }}>
          当前账号已登录，但不在管理员名单中。请联系平台负责人把你的 user_id 加入
          <code> admin_users </code> 表，或使用其他账号登录。
        </p>
        <a className="btn" href="/login">
          切换账号
        </a>
      </div>
    </div>
  );
}
