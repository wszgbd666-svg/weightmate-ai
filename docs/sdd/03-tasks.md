# WeightMate AI 智能体 · 任务拆解与实施跟踪

| 项目 | 内容 |
| --- | --- |
| 文档版本 | v1.3（2026-12-17） |
| 对应规格 | `docs/sdd/01-spec.md`；设计 `docs/sdd/02-design.md` |
| GitHub 仓库 | https://github.com/wszgbd666-svg/weightmate-ai （分支 `feat/agent-fastapi` → `main`） |

> 按课程要求，所有版本管理相关表述统一使用 **GitHub**。

---

## 1. 任务清单（与代码实现一一对应）

| ID | 任务 | 规格 | 状态 | 产出文件 | GitHub 提交 |
| --- | --- | --- | --- | --- | --- |
| T-01 | 后端骨架：配置 / 数据模型 / 数据库 / Token | 非功能、US-12 | ✅ | `agent/app/config.py` `models.py` `db.py` `security.py` `.env.example` `requirements.txt` | `1e1cfa9` |
| T-02 | 大模型客户端（函数调用 + 流式） | US-01 | ✅ | `agent/app/llm.py` | `a1289b1` |
| T-03 | RAG 索引与知识库（20 块） | US-04 | ✅ | `agent/app/rag.py` `knowledge/*.md` | `a1289b1` |
| T-04 | Function Calling 工具集（5 个） | US-02/03/04 | ✅ | `agent/app/tools.py` | `a1289b1` |
| T-05 | 智能体规划循环、SSE 事件流、降级回复 | US-01/02/03/04 | ✅ | `agent/app/agent.py` | `6e204a5` |
| T-06 | REST/SSE/WebSocket 路由、CRUD、汇总、知识检索 | US-01/09/10/11 | ✅ | `agent/app/main.py` | `6e204a5` |
| T-07 | 视觉接口（食物照片 + 视频关键帧） | US-07/08 | ✅ | `agent/app/vision.py` `main.py` | `6e204a5` |
| T-08 | 每日 21:00 定时任务 | US-09 | ✅ | `agent/app/scheduler.py` | `6e204a5` |
| T-09 | Web 前端：聊天/语音/TTS/上传/汇总侧栏 | US-05/06/07/08 | ✅ | `agent/static/index.html` `style.css` `app.js` | `69e052b` |
| T-10 | 自动化测试（8 用例） | 全部核心接口 | ✅ | `agent/tests/test_api.py` | `bdb024d` |
| T-11 | 部署：venv、systemd、nginx `/agent/` | 非功能 | ✅ | `agent/deploy/*`、服务器 `/opt/weightmate-agent` | 见下「部署」 |
| T-12 | SDD 文档与产品分析、README、PPT | SDD 评分 | ✅ | `docs/sdd/*`、`agent/README.md`、`docs/ppt/*` | docs 提交 |
| T-13 | 线上冒烟（健康/流式/工具/RAG/视觉） | 验收 | ✅ | 见「验证记录」 | — |

## 2. 实施顺序（时间线）

1. 需求解读 → 把评分细则拆成 13 条任务（T-01~T-13），写入本文件；
2. T-01 建表与鉴权 → 写 `pytest` 骨架；
3. T-02~T-04 先让「非流式工具调用 + RAG」可跑，再接入流式；
4. T-05~T-08 组装为完整 FastAPI 服务；
5. T-09 单页前端，重点打磨语音与上传体验；
6. T-10 补齐测试，8 个用例全部通过；
7. T-11 部署到 `app.zhinengzhuli.xyz/agent/`；修复时区（UTC aware）问题后重测；
8. T-12 回填文档与提交号，准备 5 分钟 PPT。

## 3. 变更记录（规格 ↔ 实现同步）

| 日期 | 变更 | 原因 | 影响的规格/实现 |
| --- | --- | --- | --- |
| 2026-12-16 | 时间字段改为 UTC aware；新增 `day_bounds()` | 新版 SQLModel 要求 timezone；按本地日查询需换算 | `models.py` `tools.py` `main.py`；US-09/10 |
| 2026-12-16 | WebSocket 路由改用 `engine` 直接建 Session | 长连接场景不依赖请求级 session 依赖 | `main.py ws_chat`；US-11 |
| 2026-12-16 | 前端改为请求 `GET /api/logs/meals?day=` | 避免 UTC 日期与本地日期不一致 | `static/app.js`、`main.py`；US-09/10 |
| 2026-12-16 | 视觉未配置时返回 503 且提示环境变量 | 演示环境要能诊断配置缺失 | `main.py /api/vision/*`；US-07 |
| 2026-12-16 | 模型不可达时走 fallback 回复 | 演示现场网络波动不白屏 | `agent.py`；US-01 |

> 这些变更在 GitHub 提交历史中均可见（`git log --oneline`），并与本表一一对应。

## 4. 验证记录

### 4.1 自动化测试（服务器 `/opt/weightmate-agent`）

```
$ ./venv/bin/python -m pytest -q
8 passed in 0.95s
```

覆盖：`/api/health`、401 鉴权、Token/me、meal CRUD + 422、weight 校验、RAG 检索、SSE 降级流、视觉未配置 503。

### 4.2 线上端到端（`https://app.zhinengzhuli.xyz/agent`）

| 场景 | 结果 |
| --- | --- |
| `GET /api/health` | 200 `{"status":"ok","llm_configured":true,"vision_configured":true,"knowledge_chunks":20,"model":"deepseek-flash"}` |
| `POST /api/chat/stream`「帮我记录：午饭吃了番茄炒蛋盖饭 650 千卡」 | 事件序列含 `tool: log_meal`（meal_id=2，today.kcal=1030）、69 个 `delta`、`done`；回答含「已记录…今日累计 1030 kcal」 |
| `POST /api/chat/stream`「我偏寒湿体质，适合练什么功法？」 | `tool: search_knowledge` ×2、5 条 `citation`；回答给出八段锦/站桩/太极等建议 |
| `POST /api/vision/food`（真实图片） | 200；非食物图正确返回「未识别」且不虚报热量 |
| `POST /api/vision/video`（1 帧测试图） | 200；返回动作描述与改进建议 |
| `/agent/`、`/agent/static/*` | 200；页面标题「WeightMate AI · 智能体演示」 |

### 4.3 演示脚本（5 分钟）

1. 打开 `/agent/`，展示今日汇总侧栏；
2. 点快捷 chip「记录午饭」→ 展示 `🔧 记录饮食 ✓` 与流式回答；
3. 点「体质与功法」→ 展示 `📚 知识库` 引用；
4. 点 🎤 说一句话，再听 TTS 朗读；
5. 点 📷 上传食物照片 → 识别 → 「记录到今日饮食」；
6. 点 🎬 上传练功视频 → 展示 3 帧关键帧分析；
7. 切换「传输」为 WebSocket 再问一次（技术综合度）。

## 5. 已知限制与后续

- 语音识别依赖浏览器（Web Speech API 在 Chrome/Edge、HTTPS 下可用；Safari/Firefox 支持不完整），后续可接 whisper/阿里云 ASR 与云端 TTS；
- RAG 当前为 TF-IDF，后续可换 embedding + 向量库（如 pgvector / Chroma）；
- WebSocket 目前每条消息返回一个 `done`，未做多会话并发隔离；
- demo 账号共用；生产环境应接入现有 Supabase 登录并做多租户隔离。


---

## 6. v1.1 任务跟踪（第二阶段第一批，2026-12-17）

| ID | 任务 | 规格 | 状态 | 产出文件 | GitHub 提交 |
| --- | --- | --- | --- | --- | --- |
| T2-01 | RAG 阈值 / 标题加权 / 同义词 / 低置信 + 知识库扩到 6 类 39 块 | F-20、US-19 | ✅ | `agent/app/rag.py` `agent/knowledge/{exercise,daily,safety,tcm}.md` `agent/tests/test_rag_eval.py` | `15b8714` |
| T2-02 | 工具层重构：14 个工具 + Pydantic 参数校验 + 统一错误结构 + 幂等 | F-14、US-14/15/16 | ✅ | `agent/app/tools.py` `agent/tests/test_tools.py` | `e2019b5` |
| T2-03 | 数据模型扩展 + 旧库幂等迁移 + 外键开启 | F-22 | ✅ | `agent/app/models.py` `agent/app/migrate.py` `agent/app/db.py` `agent/tests/test_migration.py` | `e2019b5` |
| T2-04 | 每日报告结构化 + 种子/调度器按用户作用域 + 启动补跑 | F-19、US-17 | ✅ | `agent/app/analysis.py` `agent/app/scheduler.py` | `e2019b5` |
| T2-05 | 确认令牌 + 写操作两段式确认 + 实时工具/引用事件 | F-15、US-13 | ✅ | `agent/app/security.py` `agent/app/agent.py` `agent/tests/test_agent_loop.py` | `e2019b5` `4cf0729` |
| T2-06 | 服务端会话记忆 + 上下文注入 + 长期偏好 | F-16、F-17、US-18 | ✅ | `agent/app/memory.py` `agent/app/agent.py` `agent/tests/test_memory.py` | `4cf0729` |
| T2-07 | 接口补全（确认/历史/画像/记忆/PATCH/DELETE/运动/步数/报告）+ 知识检索加鉴权 + summary/run 作用域 | F-17/18/19/21、US-20 | ✅ | `agent/app/main.py` `agent/tests/test_api_extra.py` `agent/tests/test_api.py` | `4cf0729` |
| T2-08 | 演示前端：确认卡片、工具 ✓/✗、工具标签补全 | F-15 | ✅ | `agent/static/app.js` `agent/static/style.css` `agent/static/index.html` | `4cf0729` |
| T2-09 | 文档同步：agent README、SDD 01/02/03 更新到 v1.1 | T-12 | ✅ | `agent/README.md` `docs/sdd/*` | 本次 docs 提交 |

### 6.1 验证记录（本地，2026-12-17）

```
$ cd agent && python -m pytest -q
47 passed, 1 warning in 2.56s
```

- 覆盖：原有 8 个冒烟测试（`test_api.py`，其中知识检索改为带 Bearer 并断言匿名 401）+ 工具 13 + agent 循环 9 + 记忆 4 + REST 补充 9 + 迁移 1 + RAG 评测 3。
- 本地 uvicorn 冒烟：`/api/health` 返回 `knowledge_chunks:39, version:"1.1.0"`；`/api/profile` 返回种子画像；`/api/logs/meals` 返回带 `eaten_at/confirmed` 字段。

### 6.2 本批未完成（进入下一批 / 第三阶段）

- 真实线上 LLM 工具链路回归（需在生产 `.env` 下执行演示脚本）。
- App 同步（Supabase 数据层适配、步数上传、APK 重打）— 见用户确认后的 D2 方案。
- 语音链路完善（自动发送、失败提示、停止朗读）、图片结果可编辑与 `AI 估算` 标注、视频校验/结构化/落库 — 第三阶段。
- `demo` 免密 token 收敛（D5）、Python CI job、移动端 1.3.2 推送 GitHub（第四阶段）。


---

## 7. v1.2 任务跟踪（第三阶段第一批，2026-12-17）

| ID | 任务 | 规格 | 状态 | 产出文件 | GitHub 提交 |
| --- | --- | --- | --- | --- | --- |
| T3-01 | 语音全链路：状态机、自动发送开关、错误映射、停止朗读、防重复触发 | F-23 | ✅ | `agent/static/app.js` `index.html` `style.css` | `feat/phase3-ux-sync` |
| T3-02 | 图片识别结果可编辑 + AI 估算标注 + `source=vision` 落库 | F-24、US-07 | ✅ | `agent/static/app.js` `agent/app/models.py` `agent/app/main.py` | 同上 |
| T3-03 | 视频校验（类型/大小/时长）+ 4 帧 + 结构化分析 + 低置信降级 + 记为运动 | F-25 | ✅ | `agent/app/vision.py` `agent/app/models.py` `agent/static/app.js` | 同上 |
| T3-04 | 历史每日报告面板（近 7 天、展开全文、生成今日） | F-26 | ✅ | `agent/static/app.js` `index.html` `style.css` | 同上 |
| T3-05 | 服务端会话恢复 + 新会话 | F-27 | ✅ | `agent/static/app.js` | 同上 |
| T3-06 | App Supabase 镜像同步（饮食/体重/运动/资料/目标；去重不重复镜像；失败不影响主流程） | F-28 | ✅ | `agent/app/sync.py` `agent/app/main.py` `agent/app/config.py` `.env.example` `agent/tests/test_sync.py` | 同上 |
| T3-07 | 测试补充（同步映射 7 + 视频结构化 4 + 接口 1）与文档同步 | — | ✅ | `agent/tests/test_vision.py` `agent/tests/test_api_extra.py` `agent/README.md` `docs/sdd/*` | 同上 |

### 7.1 验证记录（本地，2026-12-17）

```
$ cd agent && python -m pytest -q
59 passed, 1 warning in 3.17s
$ node --check agent/static/app.js
app.js syntax ok
```

### 7.2 本批未完成（进入下一批）

- **App 端代码改动与 APK 重打**：`03-mobile-wm-src` 里把步数上传到 `PUT /api/steps`、教练页对接智能体（可选）、并把 1.3.2 源码推送 GitHub；镜像同步的真实联调需要在服务器 `.env` 配置 Supabase 服务端 key 与 `SUPABASE_USER_MAP`。
- 真机/浏览器手测语音与视觉（需要模型 Key 与麦克风/摄像头）。
- 第四阶段：`demo` 免密 token 收敛、CI 增加 Python job、移动端推送 GitHub、备份脚本。


---

## 8. v1.3 任务跟踪（第四阶段第一批，2026-12-17）

| ID | 任务 | 规格 | 状态 | 产出文件 | GitHub 提交 / 分支 |
| --- | --- | --- | --- | --- | --- |
| T4-01 | Token 签发收敛：demo 免密、其他用户名需 `USER_PASSWORDS`、403/401/422、`ALLOW_FREE_SIGNUP` | F-29 | ✅ | `agent/app/security.py` `agent/app/main.py` `agent/app/models.py` `agent/app/config.py` `agent/.env.example` `agent/tests/test_auth_policy.py` | `feat/phase4-hardening` |
| T4-02 | GitHub Actions 增加 Python job（安装依赖 + compileall + pytest） | F-30 | ✅ | `.github/workflows/ci.yml` | 同上 |
| T4-03 | SQLite 在线备份脚本与保留轮换 + 测试 + README 恢复步骤 | F-31 | ✅ | `agent/scripts/backup_db.py` `agent/tests/test_backup.py` `agent/README.md` | 同上 |
| T4-04 | 移动端 1.3.2 推送 GitHub（重写历史去除 `.env`；跟踪 Android 原生源码；步数同步智能体 + 11 个单测） | F-32、T4-5 | ✅ | `feat/mobile-1.3.2` 分支：`android/**` `src/lib/agent.ts` `src/lib/agentSync.ts` `src/lib/__tests__/agentSync.test.ts` `app/(tabs)/home.tsx` `.env.example` `.gitignore` | `feat/mobile-1.3.2` @ `8d4b7bd` |
| T4-05 | 文档同步：根 README 增加分支说明；agent README；SDD 01/02/03 更新到 v1.3 | — | ✅ | `README.md` `agent/README.md` `docs/sdd/*` | 同上 |

### 8.1 验证记录（本地，2026-12-17）

```
$ cd agent && python -m pytest -q
66 passed, 1 warning in 3.00s
$ python -c "yaml.safe_load(open('.github/workflows/ci.yml'))"  # jobs: quality, build, agent-tests
$ tsx --test src/lib/__tests__/agentSync.test.ts   # 11 passed（移动端工作树）
```

### 8.2 本批未完成（进入下一批 / 部署）

- CI 实际运行结果需推送到 GitHub 后在 Actions 页面确认（仓库私有，本机无 API token）。
- APK 重新打包（需本机 Android SDK + JDK17，按 `docs/BUILD-APK.md` 执行）与真机验证步数/通知。
- 生产部署（服务器替换 `agent/` + 配置 `USER_PASSWORDS`/`SUPABASE_*` + 重启）、GitHub 仓库公开/加协作者、真实 PR 流程。
- 服务端 ASR/TTS、双向数据合并读取（App→智能体除步数外的读合并）列入后续。

---

## 9. v1.4–v1.6 任务跟踪（2026-12-17，App 教练 / 账号与同步 / 看板与体验）

### 9.1 v1.4（App AI 教练，仓库 `D://wm` + GitHub 移动分支）

| ID | 任务 | 规格 | 状态 | 产出文件 | 提交 |
| --- | --- | --- | --- | --- | --- |
| T5-01 | 原生 Voice 模块（Android SpeechRecognizer + TextToSpeech）与 Manifest queries | F-33/34 | ✅ | `android/.../VoiceModule.kt` `VoicePackage.kt` `MainApplication.kt` `AndroidManifest.xml` | `D://wm` `e64a100`；GitHub `feat/mobile-1.4.0-coach` `c8c9121` |
| T5-02 | `src/lib/voice.ts` 权限/识别/朗读封装 | F-33/34 | ✅ | `src/lib/voice.ts` | 同上 |
| T5-03 | 教练页语音按钮、朗读开关、📷 图片识别与一键记入饮食 | F-33/34/35 | ✅ | `app/(tabs)/coach.tsx` `packages/shared/src/i18n/{zh,en}.ts` | 同上 |
| T5-04 | 版本 1.4.0 / versionCode 18 构建、签名校验、上传 APK | 交付 | ✅ | `app.json` `android/app/build.gradle` | APK 85M md5 `af7c758d0a1d…` |

### 9.2 v1.5（邮箱账号 + 双向同步 + 可编辑汇总，`weightmate-ai/agent`）

| ID | 任务 | 规格 | 状态 | 产出文件 | 提交（main） |
| --- | --- | --- | --- | --- | --- |
| T6-01 | 账号模型 `users.password_hash`、PBKDF2-SHA256 哈希、迁移 | F-36 | ✅ | `app/models.py` `app/security.py` `app/migrate.py` | `15fd822`（分支 `feat/accounts-1.5`） |
| T6-02 | `POST /api/auth/register`、`POST /api/auth/login`、Token 策略兼容、`/api/me` 扩展 | F-36/37 | ✅ | `app/main.py` `app/models.py` `agent/tests/test_accounts.py` | `15fd822` |
| T6-03 | 同步表结构：三表 `client_id/updated_at` + 部分唯一索引 + `sync_docs` 表 | F-38 | ✅ | `app/models.py` `app/migrate.py` | `9f8b5c3` / `84b9eeb` |
| T6-04 | `POST /api/sync` 幂等 upsert、墓碑优先、文档 LWW、回填 client_id、档案镜像 | F-38 | ✅ | `app/main.py` `agent/tests/test_sync.py`（旧）→ `test_cloud_sync.py` | `9f8b5c3` / `84b9eeb` |
| T6-05 | 网页登录/注册/访客弹窗、导航账号区、可编辑侧栏（增删饮食/体重/步数/运动） | F-36/39/41 | ✅ | `agent/static/{index.html,style.css,app.js}` | `15fd822` / `f1b20a3` |
| T6-06 | 全屏工作区（`app-shell` 100vh、容器 1500px）+ 窄屏适配 | F-40 | ✅ | `agent/static/style.css` | `3e70037` `3737977` |
| T6-07 | 网页改档案/目标写入 `sync_docs` 供手机拉取 | F-42 | ✅ | `app/main.py::_publish_profile_to_sync_docs` | `a8e7280` |
| T6-08 | App 端 `agentDataSync.ts`（推送全部记录+墓碑+文档 → 对齐服务端全量）与 AppProvider 自动同步 | F-38 | ✅ | `D://wm//src//lib//agentDataSync.ts` `src/state/AppProvider.tsx` `src/lib/agent.ts` | `D://wm` `3dbdbc5`；GitHub `feat/mobile-1.5.1-sync` `95c66d2` |
| T6-09 | 设置页「账号与云同步」邮箱登录 / 立即同步 / 退出；版本 1.5.1/20 构建上传 | F-36/38 | ✅ | `app/(tabs)/profile.tsx` `src/components/ui.tsx` | 同上（APK md5 `740bb43f2f27…`） |

### 9.3 v1.6（看板 / 知识库 / 会话 / 导出 / 聊天体验）

| ID | 任务 | 规格 | 状态 | 产出文件 | 提交（main） |
| --- | --- | --- | --- | --- | --- |
| T7-01 | `GET /api/dashboard`：目标公式、今日进度、目标完成度、7 日与 30 日序列 | F-43 | ✅ | `app/main.py` | `c17529f` |
| T7-02 | `GET /api/chat/sessions` 会话聚合 | F-46 | ✅ | `app/main.py` | `c17529f` |
| T7-03 | `GET /api/export.csv` UTF-8 BOM CSV 导出 | F-47 | ✅ | `app/main.py` | `c17529f` |
| T7-04 | 网页看板三卡（进度条 + 体重 SVG 曲线 + 7 日热量柱图） | F-43 | ✅ | `agent/static/{index.html,style.css,app.js}` | `c17529f` |
| T7-05 | 档案与目标弹窗、CSV 下载、知识库检索区、最近会话切换/删除 | F-44/45/46/47 | ✅ | `agent/static/{index.html,style.css,app.js}` | `c17529f` |
| T7-06 | 聊天 Markdown-lite 渲染、复制/再次朗读、追问建议芯片 | F-48 | ✅ | `agent/static/{style.css,app.js}` | `c17529f` |
| T7-07 | 测试：`test_dashboard.py`（2 用例）并全量回归 | 全部 | ✅ | `agent/tests/test_dashboard.py` | `c17529f` |
| T7-08 | 文档：README v1.6、SDD 05/06、PPT 更新 | 交付 | ✅ | `docs/sdd/05-*.md` `docs/sdd/06-tdd.md` `docs/ppt/*` | 见 GitHub 提交历史 |

### 9.4 验证记录（2026-12-17）

```
后端：cd agent && python -m pytest -q                → 74 passed
App ：npx tsc --noEmit                                → 0 errors
     npx tsx --test src/... 4 套单测                  → 61 passed
CI  ：GitHub Actions main a8e7280                     → success（quality / build / agent-tests）
线上：/agent/ 200；/api/dashboard 返回 BMR 1669 / TDEE 2295 / 摄入 1895 / 蛋白 115 / 步数 6789
      /api/sync 双向验证（手机推送→网页可见、更新不重复、墓碑删除）；CSV 200；知识库命中 3 条
APK ：1.5.1 / versionCode 20 / 85MB / md5 740bb43f2f27fc72aa5164c2af528008（签名同旧版）
```

### 9.5 已知未完成 / 说明

- 官网 Next.js 营销页未加 `/agent/` 导航入口（避免影响线上官网构建）。
- 同步不含身体围度/饮水/睡眠/聊天记录；步数只做手机→账号今天。
- App 的 AI 教练对话仍走原 Supabase `ai-chat`，未切到 FastAPI `/agent/`。
- 真机语音/TTS/通知需在 Android 手机上人工验收（代码与包内验证已做）。
