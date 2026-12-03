import { BarSeries, Empty, StatCard } from '@/components/ui';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

interface UsageRow {
  day: string;
  calls: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  errors: number;
}

interface LogRow {
  id: string;
  function_name: string;
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  latency_ms: number | null;
  status: string;
  error: string | null;
  created_at: string;
}

export default async function AiPage() {
  const supabase = createSupabaseServerClient();

  const [usageRes, logsRes] = await Promise.all([
    supabase.rpc('admin_ai_usage', { days: 30 }),
    supabase
      .from('ai_usage_logs')
      .select('id,function_name,model,tokens_in,tokens_out,cost_usd,latency_ms,status,error,created_at')
      .order('created_at', { ascending: false })
      .limit(40),
  ]);

  const usage = ((usageRes.data ?? []) as UsageRow[]).slice().reverse();
  const logs = (logsRes.data ?? []) as LogRow[];

  const totalCalls = usage.reduce((sum, row) => sum + Number(row.calls), 0);
  const totalCost = usage.reduce((sum, row) => sum + Number(row.cost_usd), 0);
  const totalErrors = usage.reduce((sum, row) => sum + Number(row.errors), 0);
  const avgLatency = logs.length
    ? Math.round(logs.reduce((sum, row) => sum + (row.latency_ms ?? 0), 0) / logs.length)
    : 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">AI 成本与质量</h1>
          <p className="page-sub">模型可切换；成本按 token × 单价计算，未知模型记 0</p>
        </div>
      </div>

      <div className="grid grid-4" style={{ marginBottom: 14 }}>
        <StatCard label="30 日调用" value={totalCalls} hint="对话 + 识别 + 日报" />
        <StatCard label="30 日成本 (USD)" value={totalCost.toFixed(4)} hint="估算值" />
        <StatCard label="失败次数" value={totalErrors} hint="含限流与解析失败" tone={totalErrors > 0 ? 'warn' : undefined} />
        <StatCard label="平均延迟" value={`${avgLatency} ms`} hint="最近 40 条记录" />
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-label">每日调用量（近 30 天）</div>
        <div style={{ marginTop: 12 }}>
          {usage.length ? (
            <BarSeries values={usage.map((u) => Number(u.calls))} labels={usage.map((u) => u.day)} />
          ) : (
            <Empty text="暂无调用记录" />
          )}
        </div>
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>功能</th>
              <th>模型</th>
              <th>Token (in/out)</th>
              <th>成本</th>
              <th>延迟</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {logs.length === 0 ? (
              <tr>
                <td colSpan={7}>
                  <Empty text="暂无调用日志" />
                </td>
              </tr>
            ) : (
              logs.map((row) => (
                <tr key={row.id}>
                  <td>{new Date(row.created_at).toLocaleString('zh-CN')}</td>
                  <td>
                    <strong>{row.function_name}</strong>
                  </td>
                  <td className="muted">{row.model ?? '—'}</td>
                  <td>
                    {row.tokens_in} / {row.tokens_out}
                  </td>
                  <td>${Number(row.cost_usd).toFixed(5)}</td>
                  <td>{row.latency_ms ?? '—'} ms</td>
                  <td>
                    {row.status === 'ok' ? (
                      <span className="badge" data-tone="ok">
                        ok
                      </span>
                    ) : (
                      <span className="badge" data-tone="bad" title={row.error ?? ''}>
                        {row.status}
                      </span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="notice" style={{ marginTop: 14 }}>
        模型配置在 Edge Function 环境变量中：<code>AI_PROVIDER</code> / <code>AI_MODEL</code> / <code>AI_VISION_MODEL</code> /
        <code>AI_API_KEY</code>。密钥只存在于服务端，客户端仅持有 anon key。
      </div>
    </>
  );
}
