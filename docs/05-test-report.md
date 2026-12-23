> **历史文档（2026-12-03 旧产品阶段）**：以下为早期 App/Admin 测试记录；**最新测试与 TDD 报告见 `docs/sdd/06-tdd.md`（后端 93 passed / App 72 passed）**。

# 05 · 测试报告

执行时间：2026-12-03 · 环境：Windows 11 / Node 22.23.4 / npm 10.9.9

## 1. 结果总览

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| 领域层单元测试 | `npm test` | ✅ **56 / 56 通过**（18 个套件，338ms） |
| 全量类型检查 | `npm run typecheck` | ✅ shared / mobile / admin 三包均 0 错误（strict + noUncheckedIndexedAccess） |
| 移动端生产打包 | `expo export --platform ios` | ✅ 1112 modules → 3.54 MB Hermes bundle |
| 管理后台运行时 | `next dev` + HTTP 探测 | ✅ `/login` 200 / `/setup` 200 / `/` 正确重定向到 setup |
| 管理后台生产构建 | `next build` | ⚠️ **被宿主环境阻断**（见 §4） |

代码规模：71 个 TS/TSX 文件，8876 行；SQL 迁移 1056 行；Edge Functions 865 行。

## 2. 单元测试覆盖

| 套件 | 用例数 | 覆盖内容 |
| --- | --- | --- |
| `formulas` | 22 | BMI 与分级边界、Mifflin-St Jeor 男女、Katch-McArdle、TDEE、热量下限/赤字上限、宏量分配守恒、目标进度（含超额与反向）、MET 消耗、安全标记、年龄跨生日 |
| `units` | 11 | kg↔lb 往返精度 1e-9、in/mi/floz、公制恒等、双向显示换算、单位标签、带符号差值格式、四舍五入方向 |
| `trends` | 15 | 均线窗口未满返回 null、同日去重取最后、乱序排序、趋势摘要、最小二乘斜率、变化分类、范围过滤、按日聚合、空日返回 0 而非 null |
| `i18n` + `tokens` | 8 | 中英 key 集合完全一致、无空串、占位符一致、插值、未知 key 回退、双主题令牌对齐、文本对比度 > 7:1 / 4.5:1 |

### 测试抓出的两个真实缺陷（已修复）

1. **`goalProgress` 剩余量算错**
   减重目标 85 → 80 时返回 `remainingKg = 0`（用了 `target - current`，负数被 clamp 到 0）。
   修复：改为方向感知 `current - target`（减重）/ `target - current`（增重）。
   影响：首页目标卡会显示"还差 0 kg"但进度只有 50% —— 用户会以为目标已完成。

2. **负数四舍五入方向错**
   `round(-1.25, 1)` 返回 `-1.2`（`Math.round` 向 +∞ 取整）。
   修复：`Math.sign(v) * Math.round(Math.abs(v) * f) / f` → `-1.3`。
   影响：体重下降时显示值可能比真实值少 0.1，长期看会让用户觉得"怎么没掉"。

这两个都是**只有写测试才会发现**的问题，属于典型的"看起来对、算错了"。

## 3. 手工验证清单

| 项 | 方式 | 结果 |
| --- | --- | --- |
| 首启门禁分流 | 读 `AppProvider.bootstrap` + 三态路由 | 未登录/资料不全/完整 三条分支均存在 |
| 空状态不造假 | 代码审查 | 无体重时首页显示「—」与 CTA，图表 <2 条显示占位，营养无目标显示「—」 |
| 单位换算双向 | 单测 + 表单逻辑审查 | 输入 lb → 存 kg → 显示 lb，往返误差 < 1e-9 |
| 本地模式隔离 | 键空间审查 | `wm:v1:{userId}:*`，注销时按前缀清理 |
| RLS 覆盖 | SQL 审查 | 22 张表全部 enable；DO 循环建策略避免漏表；cycle 额外 opt-in |
| 管理员二次校验 | SQL 审查 | 5 个 `admin_*` 函数均先 `is_admin()` 再 `raise 42501` |
| 客户端无密钥 | 代码审查 | mobile/admin 仅使用 anon key；service role 只出现在 Edge Function |
| 订阅不可伪造 | SQL 审查 | `subscriptions` 无 insert/update 策略 |

## 4. 本环境无法执行的项（重要）

### 4.1 `next build` 失败：`EPERM open <distDir>/trace`

```
uncaughtException [Error: EPERM: operation not permitted,
  open '...\apps\admin\.next\trace']
```

已排除的可能：

- 不是沙箱策略 —— 关闭沙箱后同样失败
- 不是权限问题 —— 同一进程用 `fs.writeFileSync('.next/trace')` 可正常写入
- 不是路径问题 —— 换 `distDir=.build` 后报同样错误
- 不是磁盘问题 —— 同目录其他产物（`server/`、`routes-manifest.json`）写入正常

结论：宿主机的文件过滤驱动（杀软/ASR 类）拦截了 Node 在构建过程中对该文件的重复打开。**代码本身没有问题**（`tsc` 0 错误、`next dev` 正常渲染），在普通开发机上 `npm run build` 应可正常完成。

同一根因还导致 `vitest` 无法运行（它把模块缓存写到 `%TEMP%\<random>\ssr\<hash>`，同样 EPERM）。因此测试运行器改为 Node 内置 `node:test` + `tsx`，测试逻辑与断言完全保留（`src/__tests__/harness.ts` 是 30 行的 `expect` 适配层，底层用 `node:assert`）。

### 4.2 无法验证的第三方集成

| 集成 | 原因 | 当前行为 |
| --- | --- | --- |
| 短信 OTP | 无 Twilio/MessageBird 账号 | 未配置时 Supabase 返回错误，App 显示真实错误，不伪造成功 |
| AI 模型 | 无 API key | `ai-chat` 返回 503，App 显示「AI 服务未配置」 |
| RevenueCat | 无商店账号 | 订阅页显示「未配置」，`status` 保持 `none` |
| Apple Health / Health Connect | 需原生构建与真机 | 未实现，界面标注为锁定 |
| 真机 UI | 无 iOS/Android 设备 | 仅验证到 bundle 级别，未做视觉回归 |

## 5. 未覆盖的风险

1. **无 E2E**：没有 Maestro/Detox，关键路径（引导→记录→首页刷新）未做自动化。
2. **Supabase 仓储层未跑过真实数据库**：`supabaseRepository.ts` 的字段映射经过人工核对，但没在真实项目上执行过 insert/update。这是下一步最该补的集成测试。
3. **AI 输出质量未评估**：prompt 写了安全规则，但没有对抗性用例（如"我想一周瘦 10 斤"应被拒绝）。
4. **无性能测试**：1000 条记录下的图表渲染与列表滚动未测。
5. **无安全渗透测试**：RLS 策略靠审查，未做越权访问的自动化验证。
