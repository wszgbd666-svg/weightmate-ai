import { BarSeries, Empty, Sparkline, StatCard } from '@/components/ui';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

interface Overview {
  total_users: number;
  new_users_7d: number;
  active_users_7d: number;
  premium_users: number;
  ai_calls_7d: number;
  ai_cost_7d: number;
  ai_error_rate_7d: number;
  food_items: number;
  records_total: number;
}

export default async function OverviewPage() {
  const supabase = createSupabaseServerClient();

  const [overviewRes, signupsRes, usageRes] = await Promise.all([
    supabase.rpc('admin_overview'),
    supabase.rpc('admin_daily_signups', { days: 14 }),
    supabase.rpc('admin_ai_usage', { days: 14 }),
  ]);

  if (overviewRes.error) {
    return (
      <>
        <div className="page-head">
          <div>
            <h1 className="page-title">总览</h1>
            <p className="page-sub">无法读取平台数据</p>
          </div>
        </div>
        <div className="notice">
          数据库尚未初始化或当前账号没有管理员权限：{overviewRes.error.message}
          <br />
          请先执行 <code>supabase/migrations</code> 下的迁移，并在 <code>admin_users</code> 表中加入你的账号。
        </div>
      </>
    );
  }

  const data = overviewRes.data as Overview;
  const signups = (signupsRes.data ?? []) as { day: string; signups: number; active: number }[];
  const usage = (usageRes.data ?? []) as { day: string; calls: number; cost_usd: number; errors: number }[];

  const conversion = data.total_users > 0 ? ((data.premium_users / data.total_users) * 100).toFixed(1) : '0.0';

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">总览</h1>
          <p className="page-sub">平台运营与 AI 成本 · 数据实时读取 Supabase</p>
        </div>
      </div>

      <div className="grid grid-4" style={{ marginBottom: 14 }}>
        <StatCard label="总用户" value={data.total_users} hint={`近 7 天新增 ${data.new_users_7d}`} />
        <StatCard label="7 日活跃" value={data.active_users_7d} hint="有体重记录的去重用户" />
        <StatCard label="Premium" value={data.premium_users} hint={`转化率 ${conversion}%`} />
        <StatCard label="体重记录总量" value={data.records_total} hint={`食物库 ${data.food_items} 条`} />
      </div>

      <div className="grid grid-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <div className="card-label">近 14 天新增用户</div>
          <div style={{ marginTop: 12 }}>
            {signups.length ? (
              <BarSeries values={signups.map((s) => s.signups)} labels={signups.map((s) => s.day)} />
            ) : (
              <Empty text="暂无数据" />
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-label">近 14 天 AI 调用</div>
          <div style={{ marginTop: 12 }}>
            {usage.length ? (
              <BarSeries
                values={[...usage].reverse().map((u) => u.calls)}
                labels={[...usage].reverse().map((u) => u.day)}
              />
            ) : (
              <Empty text="暂无 AI 调用" />
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-3">
        <StatCard label="7 日 AI 调用" value={data.ai_calls_7d} hint="含对话、识别、日报" />
        <StatCard label="7 日 AI 成本 (USD)" value={data.ai_cost_7d} hint="按模型单价估算" />
        <StatCard
          label="AI 错误率"
          value={`${data.ai_error_rate_7d}%`}
          hint="失败 / 限流占比"
          tone={Number(data.ai_error_rate_7d) > 5 ? 'bad' : undefined}
        />
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div className="card-label">AI 成本趋势</div>
        <div style={{ marginTop: 10 }}>
          <Sparkline values={[...usage].reverse().map((u) => Number(u.cost_usd))} />
        </div>
        <div className="muted" style={{ marginTop: 6 }}>
          成本按 token 数与模型单价计算；未知模型计为 0，不做估算填充。
        </div>
      </div>
    </>
  );
}
