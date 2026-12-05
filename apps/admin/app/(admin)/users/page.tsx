import Link from 'next/link';
import { Badge, Empty } from '@/components/ui';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { grantMembership, revokeMembership } from './actions';

export const dynamic = 'force-dynamic';

interface AdminUserRow {
  id: string;
  display_name: string | null;
  created_at: string;
  last_weight_at: string | null;
  weight_records: number;
  subscription_status: string;
  period_end: string | null;
  ai_calls: number;
}

const PAGE_SIZE = 25;

export default async function UsersPage({
  searchParams,
}: {
  searchParams: { q?: string; page?: string };
}) {
  const supabase = createSupabaseServerClient();
  const q = searchParams.q?.trim() || null;
  const page = Math.max(1, Number(searchParams.page ?? '1') || 1);

  const { data, error } = await supabase.rpc('admin_user_list', {
    search: q,
    lim: PAGE_SIZE,
    off: (page - 1) * PAGE_SIZE,
  });

  const rows = (data ?? []) as AdminUserRow[];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">用户管理</h1>
          <p className="page-sub">仅显示脱敏信息：不展示手机号、健康明细与备注</p>
        </div>
        <form action="/users" method="get" style={{ display: 'flex', gap: 8 }}>
          <input className="input" name="q" defaultValue={q ?? ''} placeholder="搜索昵称或用户 ID" style={{ width: 240 }} />
          <button className="btn btn-primary" type="submit">
            搜索
          </button>
        </form>
      </div>

      {error ? (
        <div className="notice">读取失败：{error.message}</div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <table>
            <thead>
              <tr>
                <th>用户</th>
                <th>注册时间</th>
                <th>最近称重</th>
                <th>记录数</th>
                <th>AI 调用</th>
                <th>会员状态</th>
                <th>手动开通</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <Empty text="没有匹配的用户" />
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.display_name ?? '未设置昵称'}</strong>
                      <div className="muted" style={{ fontFamily: 'ui-monospace' }}>
                        {row.id.slice(0, 8)}…
                      </div>
                    </td>
                    <td>{new Date(row.created_at).toLocaleDateString('zh-CN')}</td>
                    <td>
                      {row.last_weight_at
                        ? new Date(row.last_weight_at).toLocaleDateString('zh-CN')
                        : <span className="muted">从未</span>}
                    </td>
                    <td>{row.weight_records}</td>
                    <td>{row.ai_calls}</td>
                    <td>
                      <Badge
                        tone={
                          ['active', 'trial'].includes(row.subscription_status)
                            ? 'ok'
                            : ['grace', 'canceled'].includes(row.subscription_status)
                              ? 'warn'
                              : undefined
                        }
                      >
                        {row.subscription_status}
                      </Badge>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <form action={grantMembership}>
                          <input type="hidden" name="userId" value={row.id} />
                          <input type="hidden" name="days" value="30" />
                          <button className="btn" type="submit" title="开通或延长 30 天">
                            +30 天
                          </button>
                        </form>
                        <form action={revokeMembership}>
                          <input type="hidden" name="userId" value={row.id} />
                          <button className="btn" type="submit" title="立即取消会员">
                            取消
                          </button>
                        </form>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="row" style={{ marginTop: 14 }}>
        <span className="muted">第 {page} 页 · 每页 {PAGE_SIZE} 条</span>
        <div style={{ display: 'flex', gap: 8 }}>
          {page > 1 ? (
            <Link className="btn" href={`/users?page=${page - 1}${q ? `&q=${encodeURIComponent(q)}` : ''}`}>
              上一页
            </Link>
          ) : null}
          {rows.length === PAGE_SIZE ? (
            <Link className="btn" href={`/users?page=${page + 1}${q ? `&q=${encodeURIComponent(q)}` : ''}`}>
              下一页
            </Link>
          ) : null}
        </div>
      </div>
    </>
  );
}
