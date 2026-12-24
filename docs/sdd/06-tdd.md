# TDD 测试驱动开发说明（Test-Driven Development）

| 项目 | 内容 |
| --- | --- |
| 文档 | TDD 测试驱动开发与测试报告（v1.6） |
| 对应规格 | `01-spec.md` v1.6（F-01 ~ F-48） |
| 对应设计 | `02-design.md` v1.6、`05-accounts-sync-dashboard.md` |
| 最后更新 | 2026-12-17 |

> 结论：项目按 **测试驱动** 方式迭代：每条规格先写可执行的 Given-When-Then 用例（红）→ 最小实现（绿）→ 重构并同步任务清单。自动化现状：**后端 pytest 93 passed / 19 个测试文件**；**App tsc 0 错误 + 5 套 72 passed**；GitHub Actions 在 `main` 最新提交上全部 success。
>
> 增量说明（2026-12-23）：第 2 节表格为 v1.6 基线（74 例 / 14 文件）；此后新增 `test_asr.py`（4）、`test_chat_delete.py`（3）、`test_client_diag.py`（1）、`test_docs.py`（4，SDD/TDD 文档中心）、`test_private_files.py`（7，每用户私有资料上传/隔离/检索），合计 **93 例 / 19 文件**。`tests/test_client_diag.py` 覆盖 App 提醒诊断上报：入库成功、超 8KB 拒绝 413、超限 429；`tests/test_private_files.py` 覆盖未登录 401、类型/大小限制、PDF/DOCX/图片 OCR 解析与跨账号 404 隔离。

---

## 1. TDD 工作流（本项目怎么落地）

1. **规格先行**：`01-spec.md` 每个功能 F-xx 写成 Given-When-Then，明确输入/输出/异常。
2. **先写测试**：在 `agent/tests/` 新增用例（或先在现有文件补断言）。使用 `TestClient` + 内存/临时 SQLite，不依赖外网与模型 Key（LLM/视觉接口在测试中不真实调用，只测降级/校验/结构）。
3. **红 → 绿**：运行 `python -m pytest -q` 确认新用例失败（失败原因必须是功能缺失，而不是测试写错），再写最小实现让其通过。
4. **重构**：抽公共校验/映射（如 `_normalize_account`、`_iso`、App 的 `mealDraft/weightDraft/exerciseDraft`），保持既有测试通过。
5. **提交与追踪**：测试与实现同一次提交（或紧随的小提交），commit message 写明范围；`03-tasks.md` 同步任务 ID 与提交哈希。
6. **回归与 CI**：本地 `pytest` + App `tsc`/`tsx --test`；推送 `main` 或 PR 后 GitHub Actions 跑 `quality`、`build`、`agent-tests`（Python 3.12 + `compileall` + `pytest`，不配置任何 Key）。

### 1.1 测试分层

```
            ┌──────────────── 人工验收（真机/浏览器） ────────────────┐
            │ 麦克风识别/TTS 播放、拍照/视频上传、Android 权限与通知、   │
            │ 手机↔电脑跨设备真实同步（有脚本：docs/demo-2min-script.md）│
        ┌───┴──────────── 端到端冒烟（线上 HTTPS，临时账号）───────────┐
        │ register→PUT profile→记录→/api/dashboard→/api/sync→CSV→KB   │
    ┌───┴───────────── API / 集成测试（TestClient，74 用例）───────────┐
    │ 鉴权、CRUD/422、工具确认、SSE 降级、RAG、记忆、同步、看板、导出     │
┌───┴────────────── 纯函数单测 / 校验（App 61 用例 + 工具校验）────────┐
│ 公式/单位/同步映射/离线队列/coachContext/agentSync 纯函数            │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 2. 自动化测试清单（后端 74 用例）

运行：`cd agent && python -m pytest -q`（Python 3.10+；无需 API Key）

| 测试文件 | 用例数 | 覆盖规格/能力 | 关键断言 |
| --- | --- | --- | --- |
| `tests/test_api.py` | 8 | F-01/02/09/10 | 健康检查；未授权 401；饮食/体重 CRUD；参数 422；汇总；知识检索；SSE 降级流（无 Key 时仍 `done`） |
| `tests/test_api_extra.py` | 9 | F-10/11/16/17 | 步数 upsert；运动 CRUD；报告生成/列表；资料校验；记忆；分页/边界 |
| `tests/test_auth_policy.py` | 4 | F-37 | demo 免密；其他用户名 403/401；`USER_PASSWORDS` JSON/逗号格式解析；角色策略 |
| `tests/test_accounts.py` | 4 | F-36 | 邮箱/用户名注册 201；重名 409；登录错误 401；大小写归一；`password_hash` 为 `pbkdf2_sha256$…` 且不含明文；数据隔离 |
| `tests/test_cloud_sync.py` | 2 | F-38 | `/api/sync` 幂等 upsert（重复不新增/改值生效）；墓碑删除且同请求优先；网页记录含 `client_id` 并回传；文档 LWW；账号隔离（B 墓碑不影响 A）；401 |
| `tests/test_dashboard.py` | 2 | F-42/43/46/47 | 空档案 `targets=null`；档案/目标后 BMR/TDEE/摄入/蛋白/步数/7 日序列；`PUT /api/profile` 写入 sync_docs；会话聚合；CSV BOM/四段/附件头/401 |
| `tests/test_agent_loop.py` | 9 | F-03/04/05 | 工具调用循环（最多 4 轮）；确认令牌签发/确认执行/取消不写/重放去重/跨用户 403；SSE 事件序列；WS 单轮 |
| `tests/test_tools.py` | 13 | F-03/04 | 14+ 工具参数校验（热量/体重/时长边界）、幂等去重、确认预览、档案更新、热量分析、每日总结、记忆 |
| `tests/test_memory.py` | 5 | F-12/13 | 会话保存/恢复/清除；历史截断；记忆只取确认项；上下文块注入 |
| `tests/test_rag_eval.py` | 3 | F-14 | 39 知识块加载；中文 2-gram 检索命中与阈值；低置信度标记 |
| `tests/test_vision.py` | 4 | F-15/16 | 食物结果结构校验；视频结果默认字段/结构化解析容错；模型未配置 503；上传大小/类型拒绝 |
| `tests/test_sync.py` | 7 | F-17（旧） | 可选 Supabase 镜像：字段映射、幂等、失败隔离、确认后镜像 |
| `tests/test_backup.py` | 3 | 非功能 | SQLite 在线备份生成/轮换保留份数/缺库退出码 2 |
| `tests/test_migration.py` | 1 | 非功能 | 旧库幂等 ALTER：重复运行不报错、旧数据可读 |

**合计 74 用例**：`8+9+4+4+2+2+9+13+5+3+4+7+3+1 = 74`。

---

## 3. App 自动化测试（72 用例）

运行（`D:\wm`）：

```bash
npx tsc --noEmit                                   # 0 errors
npx tsx --test src/data/__tests__/contract.test.ts \
             src/data/__tests__/offlineQueue.test.ts \
             src/lib/__tests__/coachContext.test.ts \
             src/lib/__tests__/agentSync.test.ts \
             src/lib/__tests__/myDocs.test.ts    # 72 passed（v1.5.6 新增 11 项）
```

| 套件 | 覆盖 |
| --- | --- |
| `contract.test.ts` | 仓储契约（local/supabase 同构）：CRUD、排序、字段映射、空/异常 |
| `offlineQueue.test.ts` | 离线队列入队/flush/失败保留/剩余计数 |
| `coachContext.test.ts` | 教练上下文拼装与数据来源隔离 |
| `agentSync.test.ts` | `normalizeAgentBaseUrl`、`buildStepsPayload` 边界、`shouldSyncSteps` 60s 节流、`fetchAgentToken`（含密码可选参数向后兼容）、`pushSteps` 鉴权头与失败静默 |
| `myDocs.test.ts` | 私有资料：`fmtBytes`、`guessMimeType` 回退、10MB 预检（边界/超限/空名）、`buildPrivateDocsDigest`（空白压缩、4 份上限、1200 字/4000 字预算、空文档跳过） |

APK 产物校验（构建后脚本）：`aapt2 dump badging` 版本/versionCode；`apksigner verify --print-certs` 签名指纹一致（覆盖安装）；解包 `assets/index.android.bundle` 检查关键串（`/api/sync`、`/api/auth/login`、`wm.agent.account.v1`、`wm.agent.tombstones.v1`、中文文案 UTF-16LE）。

---

## 4. 红 → 绿 实例（真实迭代记录）

| # | 问题（红） | 先写的验证 | 修复（绿） | 回归 |
| --- | --- | --- | --- | --- |
| 1 | SQLite 报 `DateTime type only accepts Python datetime`（naive/aware 混用，写库失败） | 临时副本复现测试 `test_api.py::test_token_and_me` | `models.now()` 返回 UTC aware；`days_bounds()` 输出 UTC aware；`_to_utc` 统一 | 全量 passed（66） |
| 2 | 注册时输入邮箱被 422（只允许 3–20 位用户名） | `test_accounts.py::test_email_account_register_and_login` | `_normalize_account` 支持邮箱 ≤64 + 旧用户名；前端同步放宽 | 70 passed |
| 3 | `/api/sync` 同一请求「先删后推」把记录又插回（墓碑失效） | `test_cloud_sync.py` 墓碑断言失败 | 服务端按 kind 收集 `deleted_*_ids`，同请求 upsert 跳过 | 72 passed |
| 4 | 看板测试调用 `save_turn` 参数不匹配 | 新写 `test_dashboard.py` 失败 | 测试改用真实签名 `save_turn(s, uid, sid, user_msg, assistant_msg)` | 74 passed |
| 5 | 网页无样式/图标方框：nginx `/agent/` 去掉前缀导致 `/agent/static/*` 404 | curl 静态资源 404 + 无头截图（页面裸 DOM） | nginx `proxy_pass http://127.0.0.1:8003;` 保留前缀；HTML/404 `no-store`，资源 `?v=` | `/agent/static/style.css` 200 + 截图有样式 |
| 6 | 步数永远不动：`expo-sensors` Android `getStepCountAsync` 抛 `NotSupportedException` | 读库源码 + 真机现象 | 原生 `StepCounterModule.kt` 读 `TYPE_STEP_COUNTER` + 本地日基线；JS 2s 轮询 | 新原生模块进 dex；TS/单测 61 passed（真机待人工确认） |
| 7 | 21:00 通知收不到：默认 `nightly:false` + 通知渠道未先创建 | 读 `notifications.ts` 与系统文档 | 默认开启；`refreshNightlyReminder` 先 `ensurePermission()`；Manifest 加 `SCHEDULE_EXACT_ALARM`；新增诊断 | tsc 0；构建成功；「我的」页可见诊断（真机待验收） |
| 8 | App 1.5.1 校验只认用户名导致邮箱登录失败 | 沿用 `test_accounts` 思路改 `agent.ts` 判定 | 邮箱或旧用户名二选一正则；UTF-16LE 文案进包校验 | tsc 0；APK 内字符串校验通过 |

> 说明：2、3、4 是严格的「先写/先跑测试发现失败 → 修复」，1、5、6、7、8 是「先复现（测试或线上探测）→ 修复 → 固化断言/脚本」，都保留在提交历史或工作日志中。

---

## 5. 测试覆盖对照评分项

| 评分关注 | 对应自动化证据 | 仍属人工验收 |
| --- | --- | --- |
| 大模型对接/流式 | `test_api.py` SSE 降级流、`test_agent_loop.py` 事件序列/WS、前端 SSE/WS 双传输 | 真实 DeepSeek 输出质量与延迟（线上冒烟已验证 200/流式） |
| FastAPI/参数校验 | 各测试 422/401/403/404 断言、`test_tools.py` 边界 | — |
| Function Calling/确认 | `test_agent_loop.py` 确认令牌/重放/越权；`test_tools.py` 工具执行 | 现场演示确认卡片 |
| 语音/TTS | App `agentSync/coachContext`；前端逻辑无单测框架（无头浏览器验证无 JS 报错） | 需 Chrome/Edge 麦克风权限、TTS 声音；App 原生语音真机 |
| 图片/视频识别 | `test_vision.py` 结构/503/大小；线上视觉接口 200 实测 | 真实图片识别准确度、浏览器抽帧演示 |
| 前后端联调 | 线上冒烟：`/api/dashboard` `/api/sync` `/api/export.csv` `/api/knowledge/search` `/api/chat/sessions` | 浏览器点击全流程演示 |
| 数据库/CRUD | 所有 CRUD 测试 + `test_migration.py` + `test_backup.py` | 生产备份文件人工核对 |
| 加分项（RAG/WS/定时/Token） | `test_rag_eval.py`、`test_agent_loop.py`(WS)、`scheduler` 相关单元/启动补跑、Token 策略 3 套件 | 21:00 真实触发需等时间点（已有补跑机制） |
| 账号与多端同步 | `test_accounts.py` `test_cloud_sync.py` `test_dashboard.py`；线上双向同步冒烟 | 手机真机与网页跨设备同步 |

---

## 6. 未自动化 / 已知限制（如实写入，答辩可主动说明）

1. **浏览器语音与摄像头/上传**依赖真实浏览器权限与设备；无头环境只能验证脚本无报错、元素存在。备用：`docs/demo-2min-script.md` + 录屏备份。
2. **移动端原生能力**（计步传感器、通知、SpeechRecognizer/TTS、覆盖安装）需 Android 真机；已做静态校验（dex/字符串/签名/版本）与 tsc/单测。
3. **真实模型回答**非确定性：自动化测试统一在无 Key 环境验证降级路径与事件协议；线上用固定问题的冒烟检查状态码与事件类型。
4. **跨设备同步**已用线上临时账号 API 级验证（推→读→改→删），真机 UI 同步需按演示脚本手测。
5. 未覆盖：身体围度/饮水/睡眠记录、App 教练切 FastAPI。（官网 `/agent/` 入口已于 2026-12-24 补齐，见 `11-site-agent-entry.md`）

---

## 7. 一键复现命令

```bash
# 后端
cd agent
python -m pytest -q                      # 74 passed
python -m compileall -q app

# App（D:\wm）
npx tsc --noEmit                         # 0 errors
npx tsx --test src/data/__tests__/contract.test.ts src/data/__tests__/offlineQueue.test.ts \
             src/lib/__tests__/coachContext.test.ts src/lib/__tests__/agentSync.test.ts   # 61 passed

# 线上只读自检（不写入账号数据）
curl -s https://app.zhinengzhuli.xyz/agent/api/health
curl -s https://app.zhinengzhuli.xyz/agent/openapi.json | python -c "import sys,json;print(len(json.load(sys.stdin)['paths']),'paths')"
```
