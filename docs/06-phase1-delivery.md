# 06 · 第一阶段交付报告

日期：2026-12-03

## 1. 已完成

### 工程与架构
- npm workspaces 单仓：`apps/mobile`、`apps/admin`、`packages/shared`、`supabase/`
- 共享领域层：类型定义、单位换算、营养/代谢公式、趋势算法、聚合、中英 i18n、设计令牌
- Repository 抽象 + 两套真实实现（AsyncStorage / Supabase），后端可一行切换

### 移动端（Expo + RN + TS）
- 门禁与登录：本机模式（无后端可用）、Supabase 手机号 OTP（含区号、倒计时、重发）
- 引导：性别/生日/身高/体重/活动量/目标，实时 BMI 预览，一次写入 profile+goal+首条体重
- 首页：当前体重+变化、BMI/体脂/肌肉/BMR、目标进度、今日热量（摄入/消耗/预计/目标/净）、四项营养、活动（步数/运动/饮水/睡眠）、体重趋势（7/30/90/全部 + 7 日均线）、AI 今日建议
- 记录：体重（增/改/删/历史）、围度、饮食（手动/食物库搜索/AI 文字/AI 拍照）、运动（8 类 + MET 估算）、饮水（快捷+自定义）、睡眠（跨午夜时长 + 质量）
- 分析：体重/热量/营养/运动四维 + 周/月周期 + 周期报告
- AI 教练：带真实上下文的对话、建议问题、额度与未配置状态处理
- 我的：资料、目标、单位、语言、周期开关、数据导出（系统分享）、退出、注销
- 深色模式跟随系统；空状态不造假；AI 估算全程带置信度标识

### 后端
- 4 个迁移：22 张表 + 枚举 + 索引 + 触发器；RLS 全覆盖（含 cycle opt-in）；50 条食物种子；5 个 admin RPC + 2 个视图 + 营养日汇总函数
- 6 个 Edge Function：`ai-chat`、`food-vision`（文字/图片）、`daily-summary`、`delete-account`、`revenuecat-webhook`、`rollup-nutrition`
- 多模型适配（OpenAI 兼容 / Anthropic / Gemini）、按 token 计费、额度控制、用量落库

### 管理后台（Next.js 14）
- 登录（邮箱+密码）、403 页、未配置引导页、middleware 会话刷新
- 总览（用户/活跃/Premium/AI 成本/新增曲线）、用户（搜索+分页+脱敏）、会员与收入、AI 成本与质量、食物库（搜索/新增/核验）

### 验证
- 56 个单元测试全部通过；三个包 `tsc --noEmit` 零错误；iOS bundle 打包成功；后台 dev server 三页 HTTP 200

## 2. 未完成（明确标记，不含糊）

| 功能 | 状态 | 阻塞原因 |
| --- | --- | --- |
| 会员购买 UI / 付费墙 | 未实现 | 需 RevenueCat + 商店商品配置 |
| 恢复购买 | 未实现 | 同上 |
| Apple Health / Health Connect 同步 | 未实现 | 需原生构建 + 真机授权流程 |
| 推送通知 | 未实现 | 需 Expo Notifications + 推送证书 |
| PDF 周报/月报导出 | 未实现 | 需 PDF 渲染方案（服务端） |
| AI 饮食计划 UI | 未实现 | 表与 prompt 已就绪，缺交互页 |
| 食物库真实规模 | 50 条种子 | 需商业授权数据源（如 Nutritionix/USDA） |
| Sentry | 未接入 | 需 DSN |
| E2E / 真机测试 | 未做 | 无设备；见测试报告 §5 |

## 3. 需要你配置的服务

| 服务 | 变量 | 不配置的后果 |
| --- | --- | --- |
| Supabase | `EXPO_PUBLIC_SUPABASE_URL` / `ANON_KEY` | App 只能本机模式，数据不上云 |
| 短信（Twilio 等） | Supabase 控制台 Phone Provider | 手机号登录不可用（会报错，不会假成功） |
| AI 模型 | `AI_API_KEY` / `AI_PROVIDER` / `AI_MODEL` | AI 对话、识别、日报全部 503 |
| RevenueCat | `EXPO_PUBLIC_REVENUECAT_*` + webhook secret | 订阅功能不可用，无付费墙 |
| 管理员账号 | `admin_users` 插入一行 | 后台一律 403 |

## 4. 测试结果

见 `docs/05-test-report.md`。摘要：单测 56/56、类型检查 3/3、打包成功、后台页面可达；`next build` 因宿主机 EPERM 无法完成（代码无错，`tsc` 与 dev 均正常）。

## 5. 下一阶段计划

**第二阶段（建议顺序）**

1. **Supabase 集成测试**：起本地 `supabase start`，用真实数据库跑通仓储层 CRUD 与 RLS 越权用例 —— 这是当前最大未验证面。
2. **支付闭环**：RevenueCat 商品配置 → 付费墙页 → webhook 打通 → 后台看到真实订阅。这是商业化的门槛。
3. **AI 质量**：加对抗性用例（极端减重、催吐、孕期），确保 system prompt 的 9 条规则真的生效；对话改流式输出。
4. **设备同步**：先做 HealthKit（iOS 优先），用 `external_id` 去重验证幂等。
5. **可观测**：Sentry + 关键路径埋点（记录成功率、AI 失败率、首屏耗时）。
6. **食物库**：接一个授权数据源，把 50 条扩到可用规模。

**上线前必须补齐**：隐私政策与服务条款、GDPR 数据导出/删除的实际演练、App Store 健康类目审核材料（AI 免责声明、数据用途说明）。
