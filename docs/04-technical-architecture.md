# 04 · 技术架构

## 1. 技术栈

| 层 | 选型 | 理由 |
| --- | --- | --- |
| 移动端 | Expo SDK 52 + React Native 0.76 + TypeScript + Expo Router | OTA 更新、双端一套代码、typed routes |
| 图表 | `react-native-svg` 自绘 | 少一个原生依赖，体积与可控性都更好 |
| 状态 | React Context + `useMemo` 选择器 | 数据量小（单用户记录），不引入 Redux/Zustand |
| 存储 | AsyncStorage（本机）/ Supabase Postgres（云端） | 同一接口两种实现 |
| 后端 | Supabase（Postgres 15 + Auth + Storage + Edge Functions） | RLS 让"数据隔离"成为数据库保证而非应用约定 |
| AI | Edge Function 内多供应商适配（OpenAI 兼容 / Anthropic / Gemini） | 换模型不改客户端 |
| 后台 | Next.js 14 App Router + Server Components | 数据在服务端取，浏览器拿不到 service key |
| 测试 | Node test runner + tsx（共享层） | 零原生依赖，CI 可跑 |

## 2. 分层

```
apps/mobile/app/**            屏幕（只做渲染与交互）
        ↓
src/state/AppProvider.tsx     会话 + 快照 + 动作（唯一可变状态）
src/state/selectors.ts        派生计算（BMI/BMR/TDEE/进度/趋势）
        ↓
src/data/repository.ts        接口（loadProfile / list / insert / update / remove）
        ├── localRepository.ts      AsyncStorage，键空间 wm:v1:{userId}:{kind}
        └── supabaseRepository.ts   显式 camelCase ↔ snake_case 映射
        ↓
packages/shared               纯函数：公式、单位、趋势、聚合、i18n、令牌
```

**为什么是 Repository 而不是直接调 SDK**：本地模式与云端模式是两条真实路径，不是 mock。切换后端只改 `createRepository()` 一行。

**为什么映射要手写**：`entityToRow` / `entityFromRow` 逐字段列举。自动驼峰转换在字段改名时会静默丢数据——健康数据丢一个 `weight_kg` 比编译错误危险得多。

## 3. 关键计算（全部在 shared，可单测）

| 计算 | 实现 | 保护 |
| --- | --- | --- |
| BMI | `kg / m²` | 非法输入返回 `null`，不返回 NaN/Infinity |
| BMR | Mifflin-St Jeor | 性别未知返回 `null`，不猜 |
| BMR 备选 | Katch-McArdle（有体脂率时更准） | 体脂 ≥70% 视为异常返回 null |
| TDEE | BMR × 活动系数(1.2–1.9) | — |
| 热量目标 | TDEE + 周速率换算 | **下限 1200/1500 kcal**，**赤字上限 25%**，被截断时返回 `capped: true` |
| 宏量 | 蛋白 1.6–2.0 g/kg、脂肪 ≥25% 热量、碳水补足 | 剩余为负时归零 |
| 运动消耗 | MET × 体重 × 小时 × 强度系数 | 标 `formula` |
| 7 日均线 | 尾部窗口，不足 7 天返回 `null` | **不补零、不补假值** |
| 趋势斜率 | 最小二乘，转成每周 | 单点返回 null |
| 目标进度 | 方向感知 | 超额完成 clamp 到 100% 且标记 `exceeded` |
| 安全标记 | 年龄/孕期/BMI 阈值 | 结果随 AI context 下发 |

## 4. AI 管线

```
客户端组装 context（近 30 天、无标识、无备注）
   ↓ POST /functions/v1/ai-chat   (Authorization: user JWT)
requireUser()  → 从 JWT 取 uid（绝不信任 body 里的 user_id）
   ↓
checkQuota()   → 读 subscriptions + 当日 ai_usage_logs → 5 / 200 次
   ↓
callModel()    → system prompt（9 条安全规则）+ context JSON + 最近 10 轮
   ↓
落库：ai_conversations（最近 40 条）+ ai_usage_logs（token/成本/延迟/状态）
   ↓
返回 { content, model, usage }
```

安全规则写在 `_shared/prompts.ts`，包括：不诊断、不推荐 <1200/1500 kcal、不推荐极端断食/泻药、不羞辱、单日波动不算失败、特殊人群只给保守建议、必须引用用户真实数字、数据缺失要明说。

**食物识别**：`food-vision` 支持 `mode=text|photo`，返回严格 JSON，服务端做 schema 校验与数值 clamp，解析失败即 502（不返回半个对象）。图片走私有桶 `health-media/{uid}/food/`。

**成本控制**：`ai_usage_logs` 记录 tokens_in/out 与按模型单价算出的 cost_usd；未知模型记 0 而不是估算——后台看到的成本宁可偏低也不虚高。

## 5. 数据安全

- 22 张表全部 `ENABLE ROW LEVEL SECURITY`，策略按 `user_id = auth.uid()` 生成（`0002_rls.sql` 用 DO 循环统一建，避免漏表）。
- `cycle_records` 额外要求 `cycle_tracking_enabled`，关闭开关即读不到。
- 管理员通过 `is_admin()`（SECURITY DEFINER）判定，`admin_*` RPC 内部再校验一次并 `raise 42501`。
- `food_database`：所有人可读已核验条目；用户自建条目仅本人可见可改。
- `subscriptions`：客户端只读，写入只能由 webhook 用 service role 完成。
- Storage：桶私有，路径首段必须是 `auth.uid()`。
- 客户端密钥只有 anon key；service role 与模型 key 只在 Edge Function 环境变量里。
- 注销走 `auth.admin.deleteUser`，所有外键 `ON DELETE CASCADE`。

## 6. 设备同步与去重

`weight_records` / `exercise_records` 带 `external_id`，并建了部分唯一索引：

```sql
create unique index uq_weight_external
  on weight_records (user_id, source, external_id) where external_id is not null;
```

同一台设备同一条记录重复导入会命中唯一约束而不是产生重复行；`device_sync_records` 记录 `(user_id, provider, external_id, record_type)` 作为第二道台账。

## 7. 国际化与单位

- 文案：`packages/shared/src/i18n`，中英两份，类型强制 key 完全对齐；单元测试检查「key 集合一致 / 无空串 / 占位符一致」。
- 存储永远是公制（kg / cm / km / ml），显示层用 `toDisplay` / `fromDisplay` 换算；用户输入用 `fromDisplay` 回到公制。
- 时区：日期聚合按**设备本地时区**（23:00 称重属于当天），不是 UTC——这是体重日记类产品最容易错的细节。

## 8. 错误处理

| 层 | 策略 |
| --- | --- |
| 数据层 | 抛 `Error`，由 `AppProvider.withBusy` 统一捕获并写入 `error` |
| 页面 | 顶部 Banner 展示可读文案，不清空已有数据 |
| AI | `AIError` 带 code（`not_configured` / `quota` / `network` / `server`），映射到不同文案 |
| 边界 | 所有数值输入先校验范围再发请求；表单按钮在非法时禁用 |
| 后台 | RPC 报错时渲染提示（含"请先执行迁移"），不抛白屏 |

## 9. 部署

```
Expo EAS  →  iOS / Android（bundle id: ai.weightmate.app）
Supabase  →  db push + functions deploy + secrets
Next.js   →  Vercel 或任意 Node 主机（apps/admin）
监控      →  Sentry（预留 DSN 位置，未接入）
```

环境变量清单见根目录 `README.md` 与三份 `.env.example`。
