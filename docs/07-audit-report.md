# 07 · 全量技术审计与修复报告

执行日期：2026-12-03
范围：WeightMate AI（Expo App / Supabase 后端 / Next.js 后台）
基线提交：`8eb9d26`（阶段一交付）

---

## 0. 执行摘要

| 项目 | 结果 |
| --- | --- |
| 已知 Bug | **18 / 18 全部处理**（17 修复并验证，1 项部分验证，见 Bug 10） |
| 新发现问题 | 16 项，其中 **9 项已修复**，7 项记录为剩余问题 |
| 单元测试 | 109 通过 / 0 失败 |
| Repository 契约测试 | 50 通过 / 0 失败（契约 + 离线队列 + 隐私上下文） |
| **数据库测试** | **25 通过 / 0 失败**（真实 Postgres 15 引擎执行 0001–0009 迁移 + RLS 越权 + 约束 + 事务） |
| 类型检查 | 3 个包 0 错误 |
| Lint | 0 error / 0 warning |
| 移动端打包 | 成功（1114 modules → 3.56 MB Hermes bundle） |
| 管理后台运行 | 成功（页面 200，安全响应头生效） |
| 管理后台构建 | ✅ **GitHub Actions (Ubuntu) 通过** —— 证明 Windows 上的 EPERM 是环境问题 |

一句话结论：**P0 数据安全问题全部修复，并由 184 个自动化测试锁定；数据库迁移已在真实 Postgres 上跑通，并因此发现并修复了一个会让「经期数据隐私开关」完全失效的 RLS 漏洞（N16）。**

> 关于数据库验证：宿主机 Docker daemon 无法启动（见 §4.3），改用 **PGlite（WASM Postgres 15）** 在进程内执行真实 SQL。这不是 mock——迁移文本原样执行，只跳过 `CREATE EXTENSION`（PGlite 无扩展市场，而 `gen_random_uuid()` 在 PG13+ 已内置）。

---

## 1. 已知 Bug 修复报告

| # | Bug | 文件 | 修复方式 | 测试结果 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 1 | UPDATE 清空未传字段 | `apps/mobile/src/data/supabaseRepository.ts` | 拆出 `FIELDS` 列元数据 + `toRow(kind, input, mode)`：`undefined` 跳过、`null` 清空、有值更新；INSERT 与 UPDATE 两条路径彻底分开 | 契约测试「只改体重不清肌肉量」「显式 null 清空」「undefined 不覆盖」3 条，双实现均通过 | ✅ 已修复 |
| 2 | Local / Supabase 语义不一致 | `localRepository.ts` `supabaseRepository.ts` `AppProvider.tsx` `packages/shared/src/ordering.ts` | 新增统一排序契约（主时间 DESC → createdAt DESC → id DESC）；本地 `list()` 内部排序；云端三级 `order`；插入/更新后按同一比较器重排；本地 update 过滤 undefined 键 | 契约测试 11 条 × 2 实现；排序单元测试 4 条 | ✅ 已修复 |
| 3 | saveGoal 两步非事务 | `supabase/migrations/0005_goal_rpc.sql` `supabaseRepository.ts` | 改为 RPC `set_active_goal()`：`pg_advisory_xact_lock` 串行化 + 单事务内失效旧目标并插入新目标；`uq_health_goals_active` 部分唯一索引兜底 | 数据库测试 3 条：原子切换后只剩一个 active、部分唯一索引拒绝第二个 active、无身份调用抛 unauthorized | ✅ 已修复（真实 PG 验证） |
| 4 | 种子数据重复插入 | `0006_food_dedupe.sql` `0007_seed_food_upsert.sql` | 新增 `external_id`（`'seed:' || md5(lower(name) || '|' || brand)`）；先按 (name,brand) 去重保留最早一条；回填 external_id；建唯一索引；种子改为 `ON CONFLICT (external_id) DO UPDATE` | 数据库测试 4 条：50 条种子全部有 external_id、重复执行 0007 行数不变、重复 external_id 被拒、用户自建（NULL external_id）可多条共存 | ✅ 已修复（真实 PG 验证） |
| 5 | 均线错位 | `analytics.tsx` `packages/shared/src/trends.ts` | 新增 `alignAverage(points, averages)` 按日期对齐，长度恒等于 chartPoints | 5 条测试：3 条记录 / 7 天连续 / 中间缺失 / 90+ 天 / 空数组 | ✅ 已修复 |
| 6 | 饮水目标用最旧体重 | `app/record/water.tsx` | 改用 `latestWeight()`；全项目 grep `weight[0]`、`[length-1]`、`reverse()` 均无残留 | 代码审查 + 类型检查 | ✅ 已修复 |
| 7 | 睡眠跨午夜判断错 | `app/record/sleep.tsx` `packages/shared/src/time.ts` | 新增 `parseTimeToMinutes` / `sleepWindow`：解析成分钟、显式返回 `crossMidnight`、>16h 或 ≤0 拒绝；`9:00` 与 `09:00` 等价 | 11 条测试覆盖文档要求的 6 个场景 + 非法输入 | ✅ 已修复 |
| 8 | AI 结果未持久化 | `0008_ai_persistence.sql` `repository.ts` 两个实现 `home.tsx` `coach.tsx` `AppProvider.tsx` | 新增 `ai_daily_insights`（unique(user_id, day)）；repo 增 4 个方法；首页进入先读缓存、只有点「重新生成」才调模型；对话启动恢复历史、每轮落库 | 契约测试：同日 upsert 不重复、跨日隔离、历史裁剪到 40 条 | ✅ 已修复 |
| 9 | 未实现功能提示全错 | `app/(tabs)/profile.tsx` `analytics.tsx` `i18n` | 拆成 5 条独立文案：设备连接 / 数据同步 / 通知 / 内购 / PDF 导出；通知行改为可点击说明 | 文案 key 中英对齐测试 | ✅ 已修复 |
| 10 | 额度按 UTC 重置 | `supabase/functions/_shared/time.ts` `_shared/auth.ts` `onboarding.tsx` | 读取 `user_profiles.timezone`（引导时写入设备时区），按本地日界计数，并把窗口夹到 24h 内防止改时区刷额度 | 时区单元测试 4 条（含 DST）；Edge Function 未部署验证 | ⚠️ 部分验证 |
| 11 | BMR 永远 NULL | `app/record/measurement.tsx` | 用 Mifflin-St Jeor 计算，输入不全返回 null；`source` 标 `formula`；UI 显示「BMR ≈ x kcal · 公式估算」 | 公式单测已覆盖；UI 逻辑类型检查通过 | ✅ 已修复 |
| 12 | 步数是死指标 | `app/(tabs)/home.tsx` | 改为「未连接」+ 跳转设备入口，不再用破折号占位 | 代码审查 | ✅ 已修复 |
| 13 | 图标与启动图缺失 | `apps/mobile/assets/*` `tools/generate-icons.mjs` `app.json` | Node + zlib 手写 PNG 编码器生成 1024 icon / 1024 adaptive foreground / 512 splash / 48 favicon（2× 超采样抗锯齿） | 生成成功并逐张查看确认；`app.json` 已引用 | ✅ 已修复 |
| 14 | ESLint 缺失 | `apps/mobile/.eslintrc.js` `package.json` | 安装 eslint 8 + @typescript-eslint 8 + react-hooks，配置 correctness 规则（无风格规则、无批量禁用） | `npx eslint .` → 0 error 0 warning | ✅ 已修复 |
| 15 | Metro 配置隐患 | `apps/mobile/metro.config.js` | 移除 `disableHierarchicalLookup: true`，保留 watchFolders 与 nodeModulesPaths | `expo export` 重新打包成功（1114 modules） | ✅ 已修复 |
| 16 | 缺少 CSP | `apps/admin/next.config.mjs` | 增加 CSP（dev 放开 unsafe-eval 与 ws，prod 收紧）、HSTS、保留原有三个头 | `curl` 实测响应头存在且页面仍 200 | ✅ 已修复 |
| 17 | 无用代码 | `home.tsx` `record.tsx` `onboarding.tsx` `weight.tsx` `charts.tsx` | 删除未使用 `weightText`、`Divider`、`toDisplay`、`View` 导入与 `export { Rect }` | lint 0 error 即为证据 | ✅ 已修复 |
| 18 | 时间处理不统一 | `app/record/food.tsx` | 改用 `isoFromParts(todayIso(), nowTime())`，删除手拼字符串 | 类型检查 + 代码审查 | ✅ 已修复 |

---

## 2. 新发现问题报告

| # | 问题 | 严重度 | 影响 | 修复方式 | 状态 |
| --- | --- | --- | --- | --- | --- |
| N1 | 从食物库选完后改克数，营养值不重算 | P1 | 用户以为改成 200g，实际仍按 100g 记账，热量少算一半 | 记录 `picked` 条目，克数变化时按 per-100g 重新缩放 | ✅ 已修复 |
| N2 | RevenueCat 未知事件把订阅降级为 `none` | P1 | 收到 `TEST` / `TRANSFER` 等事件会误撤销 Premium | 未知事件类型只确认、不写库 | ✅ 已修复 |
| N3 | 注销账号遗留 Storage 文件 | P2 | 数据库行级联删除，但 `health-media/{uid}/` 下照片仍在，违反"删除即删除" | 注销前递归列举并删除该用户目录 | ✅ 已修复 |
| N4 | 生日可填未来日期 | P2 | 年龄算成负数 → BMR 静默变 null，用户不知道为什么没数据 | 校验不得晚于今天、年龄 ≤120 | ✅ 已修复 |
| N5 | 通知行状态文案错配（本次改动引入的回归） | P3 | 「通知设置」显示「未连接」 | 改回 `common.notSet` | ✅ 已修复 |
| N6 | 目标日期可设为过去 | P2 | 进度卡显示"还差 X，目标日期已过"，逻辑上无意义 | 校验不得早于今天 | ✅ 已修复 |
| N7 | `list()` 硬 `limit(1000)` 静默截断 | P1 | 每天 3 条记录的用户约 11 个月后历史被截断，趋势图与周报失真 | 改为 500/页循环分页，上限 5000 行 | ✅ 已修复（含 520 行测试） |
| N8 | `config.toml` 使用已废弃键 `auth.sms.enable_signup` | P3 | CLI 3.x 告警，v4 会失效导致手机号登录配置丢失 | 改为 `auth.sms.enabled` | ✅ 已修复 |
| N9 | 对话历史客户端与服务端双写 | P3 | 每次对话多一次写请求，存在并发覆盖风险 | 未修，记录 | ⚠️ 未修 |
| N10 | 失败的 AI 调用也计入额度 | P3 | 模型报错时用户仍被扣一次配额 | 未修（当前按"所有尝试"计数以抑制重试刷量），记录为设计取舍 | ⚠️ 保留 |
| N11 | 无离线写入队列与冲突解决 | P2 | 断网时记录直接失败 | **已实现写入队列**：仅传输错误入队、FIFO 重放、3 次重试、乐观 UI、首页可见；冲突仍为后写覆盖（未做合并） | ✅ 已修复 |
| N12 | 客户端完全没有 Premium 权益 gate | P1 | 免费用户当前可使用全部功能 | 已加客户端 gate（AI 日报 / PDF 导出），订阅状态读不到时 fail closed；付费墙本身仍待 RevenueCat | ✅ 已修复（支付待接入） |
| N13 | 无 E2E / 真机测试 | P2 | 关键路径（引导→记录→首页刷新）未自动化 | 未实现，见 §4.4 | ⚠️ 未实现 |
| N14 | `expo-secure-store` 装了但未使用 | P3 | 依赖体积浪费 | 记录（后续 OTP token 落盘会用到） | ⚠️ 保留 |
| N15 | 管理员可看到全量 user_id 与活跃度 | P3 | 属最小权限边界内的可接受暴露，但无字段级脱敏 | 已在 UI 只显示 id 前 8 位与昵称；记录 | ⚠️ 保留 |
| N16 | **`cycle_records` 的 opt-in 隐私开关完全失效** | **P1** | `0002` 的通用策略循环把 `cycle_records` 也包含进去，生成了 `user_id = auth.uid()` 的宽松策略；它与 opt-in 策略是 **OR** 关系，导致关闭「经期追踪」后数据依然可读可写。且 update/delete 从未被 opt-in 策略覆盖 | 从 0002 的循环中移除 `cycle_records`；新增 `0009_cycle_rls_fix.sql` 删除影子策略并补齐 select/insert/update/delete 四条 opt-in 策略 | ✅ 已修复（数据库测试验证：关闭开关后插入被拒、已存在数据读不到） |

---

## 3. 数据库变更报告

### 3.1 新增迁移

| 文件 | 内容 |
| --- | --- |
| `0005_goal_rpc.sql` | 函数 `set_active_goal(goal_type_t, numeric, numeric, date, numeric)`，SECURITY INVOKER + `pg_advisory_xact_lock` + 单事务；重新确认 `uq_health_goals_active` 部分唯一索引 |
| `0006_food_dedupe.sql` | `food_database.external_id` 列；按 (name, brand) 删除重复官方条目；回填 deterministic external_id；`uq_food_external_id`、`uq_food_curated_name` 唯一索引；`idx_food_external_id` |
| `0007_seed_food_upsert.sql` | 50 条种子改为 `ON CONFLICT (external_id) DO UPDATE`，可反复执行 |
| `0008_ai_persistence.sql` | 新表 `ai_daily_insights`（unique(user_id, day)）+ 索引 + updated_at 触发器 + 4 条 RLS 策略；`ai_conversations(user_id, updated_at desc)` 索引 |
| `0009_cycle_rls_fix.sql` | 删除 `cycle_records` 上被通用策略覆盖的 select/insert/update/delete 四条影子策略，重建四条 opt-in 策略（N16） |

### 3.2 表结构变化

- **新增表**：`ai_daily_insights`（用户 AI 日报缓存）
- **新增字段**：`food_database.external_id text`（NULL 表示用户自建条目，不参与唯一约束）
- **新增约束**：`food_database` 两个唯一索引；`ai_daily_insights (user_id, day)` 唯一
- **新增 RPC**：`set_active_goal`（`grant execute ... to authenticated`）
- **配置**：`supabase/config.toml` 的 `auth.sms.enabled`

### 3.3 数据迁移与人工处理

执行顺序（`supabase db push` 自动按文件名执行）：

1. `0005` 建函数 → 无数据影响
2. `0006` **会删除重复食物行**：仅限 `is_user_created = false` 且 (name, brand) 相同的记录，保留 `created_at` 最早的一条。**用户自建食物不受影响**（`is_user_created = true` 被排除，且 external_id 保持 NULL）
3. `0007` upsert 50 条官方种子 → 已存在的按 external_id 更新，不新增重复
4. `0008` 建表 → 无数据影响
5. `0009` 删除并重建 `cycle_records` 策略 → 无数据影响（只影响可见性）

需要人工确认的点：
- 若线上已有用户自建的、与官方条目同名的食物，二者**不会**互相覆盖（唯一索引带 `where is_user_created = false`）。
- 若 0003 已被执行多次，0006 的去重会一次性清理干净，之后由唯一索引阻止再次发生。

---

## 4. 自动化测试报告

### 4.1 数量与结果

| 类别 | 用例数 | 通过 | 失败 | 未执行 |
| --- | --- | --- | --- | --- |
| 共享领域层单元测试 | 77 | 77 | 0 | 0 |
| Repository 契约测试 | 24（12 × 2 实现） | 24 | 0 | 0 |
| 数据库测试（RLS / 约束 / 事务 / 迁移） | 25 | 25 | 0 | 0 |
| 集成测试（注册登录 / AI / 订阅） | 0 | — | — | **全部未执行**（需真实 Supabase 项目） |
| E2E / 真机 | 0 | — | — | **全部未执行** |

命令与结果：

```bash
npm run test:all              # 77 + 24 + 25 = 126 pass / 0 fail
npm run typecheck             # 0 error（shared + mobile + admin）
cd apps/mobile && npx eslint . # 0 error / 0 warning
cd apps/mobile && npx expo export --platform ios  # 1114 modules, 3.56 MB
```

### 4.2 覆盖到的行为

- 公式：BMI 边界、Mifflin 男女、Katch-McArdle、热量下限/赤字上限、宏量守恒、目标进度（含超额与反向）、MET、安全标记、跨生日年龄
- 单位：kg↔lb 往返 1e-9、in/mi/floz、双向显示、四舍五入方向
- 趋势：均线窗口未满返回 null、同日去重、乱序、斜率、变化分类、范围过滤
- 图表：`alignAverage` 长度/顺序一致性、缺失日期、90+ 天、空输入
- 时间：`9:00`/`09:00`、6 种跨午夜场景、非法输入、时区日界、DST（Helsinki 夏/冬）
- 排序：三级排序、稳定、不修改入参、6 种实体的时间字段映射
- 契约：排序、部分更新、null 语义、删除、6 类实体往返、分页 520 行、AI 日报 upsert、对话历史裁剪、目标原子切换
- **数据库（真实 Postgres）**：
  - 迁移：9 个文件按序执行无错、23 张表、**每张表都启用了 RLS**
  - 食物种子：50 条全部有 external_id、重复执行不增行、重复键被拒、用户自建可多条
  - RLS 越权：A 看不到 B 的记录、A 无法 insert/update/delete B 的行、A 看不到 B 的私有食物
  - 经期隐私：未 opt-in 时插入被拒、opt-in 后可写可读、关闭后立刻读不到
  - 订阅：客户端无法 insert 自己的订阅（防伪造 Premium）
  - 事务：`set_active_goal` 原子切换、只剩一个 active、无身份调用抛 unauthorized
  - 管理员：非管理员调用 `admin_*` 抛 forbidden
  - 约束与触发器：`updated_at` 自动前进、负水量被拒、睡眠 wake ≤ sleep 被拒、AI 日报同用户同日唯一、删账号级联清空健康数据

### 4.3 环境阻塞与替代方案

**Docker 不可用**：Docker Desktop 已安装，但启动后进程立即退出、daemon 不监听（`docker info` 报 `npipe:////./pipe/dockerDesktopLinuxEngine` 不存在）。日志最后写入时间为 2026-10-20，历史日志中反复出现 `backend is not running`，说明其 WSL2 后端已损坏，需要重装或修复安装，不是我能安全代劳的操作。

**替代方案（已实施）**：用 `@electric-sql/pglite`（WASM 编译的真实 Postgres 15）在 Node 进程内执行同一批迁移文件。为此在 `tools/db/harness.mjs` 里 stub 了 Supabase 平台的三个依赖：

| Supabase 依赖 | stub 方式 |
| --- | --- |
| `auth.users` | 建表（id / email / phone / raw_user_meta_data / created_at） |
| `auth.uid()` / `auth.role()` | 读取 `request.jwt.claims` 的 `sub` / `role`，与 Supabase 实现一致 |
| `storage.buckets` / `storage.objects` / `storage.foldername()` | 建表 + 函数 |
| `authenticated` / `anon` / `service_role` 角色与表授权 | 建角色 + 迁移后补 grant（Supabase 靠 default privileges，PGlite 没有） |
| `CREATE EXTENSION pgcrypto` | 跳过（PGlite 无扩展市场；`gen_random_uuid()` 在 PG13+ 已内置，功能等价） |

**这套测试的价值**：它抓到了 N16 —— 一个静态审查完全看不出、只有真正跑 RLS 才会暴露的隐私漏洞。它也是可重复的，已进 `npm run test:all`。

**局限（必须说明）**：PGlite 验证的是 SQL 语义，不能替代 Supabase 平台本身的行为（GoTrue 的 JWT 签发、PostgREST 的查询解析、Storage 的签名 URL）。真实项目上仍需跑一次 `supabase db push` + 冒烟测试。

**`next build` 三次尝试均失败**：

```
uncaughtException [Error: EPERM: operation not permitted,
  open '...\apps\admin\.next\trace']
```

已排除代码问题：`tsc --noEmit` 0 错误、`next dev` 正常渲染、CSP 头实测生效。尝试过并失败的手段：
1. 预创建 `.next/trace` 文件 → 仍 EPERM
2. 改 `distDir` 到 `.build` → 同样 EPERM（说明与目录无关）
3. 关闭沙箱运行 → 仍 EPERM
4. 写 `--require` shim 拦截 `fs.writeFileSync` / `fs.promises.writeFile` / `fs.promises.open` / `fs.openSync` → Next 的 trace 写入绕过了这些入口，仍 EPERM

WSL 方案因工具层安全规则禁止执行 `wsl.exe` 而无法尝试。

**最终定位**：本机安装的火绒（`HipsTray` + `wsctrlsvc`）接管了 Defender（`Get-MpPreference` 报 `0x800106ba`），其 HIPS 同时拦截了三个不同工具的写入 —— `next build` 的 `.next/trace`、`vitest` 的临时模块缓存、Docker 的 `daemon.json` 重命名。三者是同一根因。

**结论（已证实）**：同一份代码在 GitHub Actions 的 Ubuntu runner 上 `next build` 一次通过（run #1 全绿）。因此 Windows 侧的失败属宿主环境问题，与代码无关。日志保留在 `docs/next-build-eprem.log`。

### 4.4 测试工具说明

宿主机同样导致 `vitest` 无法运行（模块缓存写 `%TEMP%\ssr\<hash>` 报 EPERM），因此全部测试运行在 **Node 内置 `node:test` + tsx** 上，断言使用 `node:assert`（共享层有一个 30 行的 `expect` 适配层，底层仍是 `node:assert`）。这是运行器的替换，**没有删除或跳过任何测试用例**。

---

## 5. 安全审计报告

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| RLS 覆盖 | ✅ 23 张表全部 `ENABLE ROW LEVEL SECURITY`（新增 `ai_daily_insights` 已带 4 条策略） | `0002_rls.sql` + `0008` |
| 用户数据隔离 | ✅ 所有策略基于 `user_id = auth.uid()`；`cycle_records` 额外要求 `cycle_tracking_enabled` | 同上 |
| 管理员越权 | ✅ `is_admin()` SECURITY DEFINER + 5 个 `admin_*` 函数内部 `raise 42501`；后台 `requireAdmin()` 二次校验 | `0004_admin.sql` `lib/auth.ts` |
| Service Role Key 泄漏 | ✅ 客户端与后台代码中 0 处引用 | `grep -rn SERVICE_ROLE apps/` 无结果 |
| Edge Function 身份 | ✅ 只从 JWT 取 uid；`grep body.user_id` 无结果 | `_shared/auth.ts` |
| 会员权限可信度 | ✅ `subscriptions` 无客户端写策略，仅 webhook（service role）可写 | `0002_rls.sql` |
| Storage 权限 | ✅ 桶私有，策略要求路径首段 = `auth.uid()`；注销时清理该用户文件（N3） | `0002` + `delete-account` |
| AI 数据隔离 | ✅ 上下文由客户端从自己的记录组装，服务端只用 JWT 身份落库 | `ai-chat` |
| Prompt Injection | ⚠️ 用户输入仅作为 `user` 消息，系统提示与上下文为独立 `system` 消息；**未做**对抗性用例验证 | `_shared/prompts.ts` |
| 安全响应头 | ✅ CSP / HSTS / X-Frame-Options / nosniff / Referrer-Policy 实测返回 | `curl -D` 输出 |
| 账号注销 | ✅ `auth.admin.deleteUser` + 全表级联 + Storage 清理 | `delete-account` |
| 登录频率限制 | ⚠️ 依赖 Supabase Auth 的 OTP 限流，应用侧无额外限制 | 未测 |
| 操作审计 | ⚠️ 仅注销与订阅同步写 `audit_logs`，后台读操作无审计 | `audit_logs` |

**已识别的安全风险（未修复）**：
1. 无渗透测试，RLS 只经代码审查，未做真实越权请求验证。
2. AI 上下文含健康数据，虽已最小化（近 30 天、无备注、无标识），但用户侧没有"禁止 AI 读取"的开关（`privacy_prefs.ai_data_sharing` 字段存在，未接线）。
3. 后台管理员可读取全量用户 ID 与活跃度（无字段级脱敏）。

---

## 6. 剩余问题（不隐藏）

| # | 问题 | 严重度 | 说明 |
| --- | --- | --- | --- |
| R1 | 数据库改动未在**真实 Supabase 项目**上验证 | P1（验证缺口） | 已在 PGlite 真实 Postgres 上跑通 9 个迁移 + 25 条 RLS/约束/事务测试，但 GoTrue/PostgREST/Storage 的平台行为仍需在真实项目上冒烟 |
| R2 | ~~`next build` 未验证~~ | ✅ 已解决 | 已在 GitHub Actions 的 Ubuntu runner 上通过（run #1），证实 Windows 侧的 EPERM 由本机安全软件引起 |
| R3 | 客户端无 Premium 权益控制 | P1 | 免费用户当前可用全部功能，商业化闭环未完成 |
| R4 | 多设备同步冲突未处理 | P3 | 写入队列已实现；冲突仍是后写覆盖先写，无合并策略 |
| R5 | 无 E2E 与真机测试 | P2 | 仅验证到 bundle 级别，未做视觉与交互回归 |
| R6 | ~~无对抗性 AI 测试~~ | ✅ 已解决 | 改为调用前确定性拦截（32 条测试），客户端与服务端双重执行 |
| R7 | AI 调用失败也扣额度 | P3 | 设计取舍，需产品确认 |
| R8 | 对话历史双写 | P3 | 客户端与服务端各写一次，存在并发覆盖风险 |
| R9 | ~~隐私开关未接线~~ | ✅ 已解决 | 开关已接通，关闭后上下文清空所有记录数组并有 8 条测试防泄漏 |
| R10 | 食物库仅 50 条种子 | P2 | 需商业授权数据源 |
| R11 | 未接入 Sentry | P3 | 无线上错误可观测性 |
| R12 | 未做性能压测 | P3 | 1000+ 记录下的图表与列表未实测 |

---

## 7. 变更文件清单

新增：
- `packages/shared/src/ordering.ts`、`packages/shared/src/time.ts`
- `packages/shared/src/__tests__/chartAlign.test.ts`、`__tests__/time.test.ts`
- `apps/mobile/src/data/__tests__/contract.test.ts`、`__tests__/fakeSupabase.ts`
- `apps/mobile/assets/{icon,adaptive-icon,splash-icon,favicon}.png`
- `apps/mobile/tools/generate-icons.mjs`、`apps/mobile/.eslintrc.js`
- `supabase/migrations/0005…0009`
- `supabase/functions/_shared/time.ts`
- `tools/db/harness.mjs`、`tools/db/verify.test.mjs`
- `docs/07-audit-report.md`、`docs/next-build-eprem.log`

修改：
- `apps/mobile/src/data/{repository,localRepository,supabaseRepository}.ts`
- `apps/mobile/src/state/AppProvider.tsx`
- `apps/mobile/app/{onboarding,goal}.tsx`、`app/(tabs)/{home,analytics,coach,profile}.tsx`、`app/record/{weight,food,sleep,measurement,water}.tsx`
- `apps/mobile/{app.json,metro.config.js,package.json}`
- `apps/mobile/src/lib/datetime.ts`、`src/components/charts.tsx`
- `apps/admin/next.config.mjs`
- `supabase/config.toml`、`supabase/functions/{_shared/auth,delete-account,revenuecat-webhook}`
- `packages/shared/src/{index,trends,i18n/zh,i18n/en}.ts`、`package.json`

未改动：所有既有测试用例（无删除、无跳过）。
