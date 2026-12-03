import { Badge, Empty, StatCard } from '@/components/ui';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

interface Revenue {
  active: number;
  trialing: number;
  churned_30d: number;
  conversion_pct: number;
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  entitlement: string;
  product_id: string | null;
  status: string;
  period_end: string | null;
  store: string | null;
  will_renew: boolean;
  updated_at: string;
}

export default async function SubscriptionsPage() {
  const supabase = createSupabaseServerClient();

  const [revenueRes, subsRes] = await Promise.all([
    supabase.rpc('admin_revenue'),
    supabase
      .from('subscriptions')
      .select('id,user_id,entitlement,product_id,status,period_end,store,will_renew,updated_at')
      .order('updated_at', { ascending: false })
      .limit(50),
  ]);

  const revenue = (revenueRes.data ?? null) as Revenue | null;
  const subs = (subsRes.data ?? []) as SubscriptionRow[];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">会员与收入</h1>
          <p className="page-sub">订阅状态由 RevenueCat webhook 写入，客户端无写权限</p>
        </div>
      </div>

      {revenueRes.error ? (
        <div className="notice">读取失败：{revenueRes.error.message}</div>
      ) : (
        <div className="grid grid-4" style={{ marginBottom: 14 }}>
          <StatCard label="付费中" value={revenue?.active ?? 0} hint="status = active" />
          <StatCard label="试用中" value={revenue?.trialing ?? 0} hint="7 天试用" />
          <StatCard label="30 日流失" value={revenue?.churned_30d ?? 0} hint="取消或过期" />
          <StatCard label="付费转化率" value={`${revenue?.conversion_pct ?? 0}%`} hint="付费+试用 / 全部订阅记录" />
        </div>
      )}

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <table>
          <thead>
            <tr>
              <th>用户</th>
              <th>权益</th>
              <th>状态</th>
              <th>到期</th>
              <th>渠道</th>
              <th>续订</th>
            </tr>
          </thead>
          <tbody>
            {subs.length === 0 ? (
              <tr>
                <td colSpan={6}>
                  <Empty text="暂无订阅记录" />
                </td>
              </tr>
            ) : (
              subs.map((row) => (
                <tr key={row.id}>
                  <td style={{ fontFamily: 'ui-monospace' }}>{row.user_id.slice(0, 8)}…</td>
                  <td>
                    <strong>{row.entitlement}</strong>
                  </td>
                  <td>
                    <Badge
                      tone={
                        ['active', 'trial'].includes(row.status)
                          ? 'ok'
                          : ['grace', 'canceled'].includes(row.status)
                            ? 'warn'
                            : undefined
                      }
                    >
                      {row.status}
                    </Badge>
                  </td>
                  <td>{row.period_end ? new Date(row.period_end).toLocaleDateString('zh-CN') : '—'}</td>
                  <td>{row.store ?? '—'}</td>
                  <td>{row.will_renew ? '是' : '否'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="notice" style={{ marginTop: 14 }}>
        RevenueCat 未配置时，所有订阅记录保持 <code>status = none</code>。应用不会在前端伪造支付成功状态；
        只有在 webhook 收到真实事件后，Premium 权益才会生效。
      </div>
    </>
  );
}
