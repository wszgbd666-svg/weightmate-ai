# WeightMate AI 智能体 · 规格说明书（Specification）

| 项目 | 内容 |
| --- | --- |
| 项目名称 | WeightMate AI 健康管理智能体（Python + FastAPI） |
| 文档版本 | v1.6（2026-12-17） |
| 编写日期 | 2026-12-16 |
| 代码基线 | 分支 `feat/agent-fastapi`，目录 `agent/` |
| GitHub 仓库 | https://github.com/wszgbd666-svg/weightmate-ai |
| 关联文档 | `02-design.md`（技术设计）、`03-tasks.md`（任务拆解）、`04-product-analysis.md`（选题与商业分析）、`05-accounts-sync-dashboard.md`（v1.5–v1.6 增量设计）、`06-tdd.md`（TDD 测试驱动开发） |

> 说明：按课程要求，本文档中所有「Git」均以 **GitHub** 指代：版本管理在 GitHub 上完成，提交历史、分支与 PR 均可公开追溯。

---

## 1. 背景与问题

WeightMate AI 的主产品是体重管理 App（React Native）与官网。用户日常会遇到三类问题：

1. **记录麻烦**：手动查热量、记饮食步骤多，容易放弃；
2. **建议空泛**：通用减脂建议不考虑个人体质，也不回答「我该练什么功法」；
3. **看不懂数据**：有体重曲线，但不知道今天该调整什么。

本迭代新增 **Python + FastAPI 智能体后端 `agent/`**：以对话为入口，把「记录饮食/体重、检索专业知识、识别食物照片、分析练功视频」变成一句话或一张图就能完成的事，并与现有 SQL 数据打通（写入后 App 汇总接口立即可见同一份数据库）。

## 2. 目标与非目标

**目标**

- 用自然语言完成「记录 → 查询 → 给建议」的闭环，且所有数字来自真实工具调用，不编造；
- 专业问题（营养、中医体质、八段锦/太极/金刚功）先检索知识库再回答，并标注来源；
- 支持语音输入与语音朗读、图片与视频识别；
- 按 SDD（规格驱动开发）流程交付：规格、设计、任务清单与代码一一对应。

**非目标（本期不做）**

- 医疗诊断、开方、药物推荐；
- 支付、会员体系改造；
- 替换现有 App 的登录体系（智能体使用独立 demo 账号 token）。

## 3. 用户角色

| 角色 | 说明 | 主要诉求 |
| --- | --- | --- |
| 减脂用户（C 端，demo 账号 `demo`） | 想控制体重、经常外食的上班族 | 一句话记饮食、拍照估算热量、知道今天吃了多少 |
| 养生人群（C 端） | 对中医体质、八段锦/太极感兴趣 | 问体质和功法得到有依据的回答 |
| 课程评委 / 助教（B 端演示者） | 按评分细则验收 | 能在 5 分钟内看到全部必备能力正常运行 |

## 4. 范围与功能清单

| 编号 | 功能 | 优先级 | 对应模块 |
| --- | --- | --- | --- |
| F-01 | 对话式健康助手（流式响应） | P0 | `app/agent.py` `app/llm.py` `app/main.py` |
| F-02 | Function Calling：记录饮食、记录体重、查今日汇总、算 BMR/TDEE | P0 | `app/tools.py` |
| F-03 | RAG 知识库检索（营养 + 中医体质 + 功法）并引用来源 | P0 | `app/rag.py` `knowledge/` |
| F-04 | 语音输入（浏览器 Web Speech API） | P0（必备） | `static/app.js` |
| F-05 | 语音朗读 TTS（speechSynthesis） | P0（必备） | `static/app.js` |
| F-06 | 图片识别：食物照片 → 菜品/热量/三大营养素 | P0（必备） | `app/vision.py` `POST /api/vision/food` |
| F-07 | 视频识别：浏览器抽 3 个关键帧 → 视觉模型分析动作 | P0（必备） | `static/app.js` `POST /api/vision/video` |
| F-08 | Web 前端：聊天、语音、上传图片/视频、今日汇总侧栏 | P0 | `static/` |
| F-09 | 数据库：饮食/体重/对话/每日小结的增删改查 | P0 | `app/models.py` `app/db.py` |
| F-10 | 每日 21:00 小结（定时任务） | P1 | `app/scheduler.py` |
| F-11 | WebSocket 对话通道 | P1 | `ws/chat` |
| F-12 | Token 鉴权 | P1 | `app/security.py` |
| F-13 | 联网搜索（可选工具，SearXNG） | P2 | `app/tools.py` |

## 5. 用户故事与验收标准（Given-When-Then）

### US-01 流式对话
**作为**减脂用户，**我想要**发一条消息后立刻看到回答逐字出现，**以便**不用等整段生成。

- **Given** 用户持有有效 token、模型已配置，**When** 向 `POST /api/chat/stream` 发送 `{"message":"今天吃了多少？"}`，**Then** 返回 `text/event-stream`，依次收到 `event: tool`、若干 `event: delta`，最后收到 `event: done`（含 `reply`）。
- **Given** `message` 为空或超过 2000 字，**When** 调用接口，**Then** 返回 HTTP 422（Pydantic 校验）。
- **Given** 没有 `Authorization: Bearer` 头，**When** 调用聊天接口，**Then** 返回 HTTP 401。
- **Given** 模型服务不可达，**When** 发送消息，**Then** 仍返回 200，`delta` 为可读的降级提示，`done.reply` 非空（演示不白屏）。

### US-02 一句话记录饮食（Function Calling）
**作为**用户，**我想要**说「帮我记录：午饭吃了番茄炒蛋盖饭 650 千卡」就完成记录，**以便**不用填表单。

- **Given** 已鉴权，**When** 发送上述消息，**Then** 服务器调用 `log_meal` 工具并向数据库插入一条 `meal_logs`（`food_name=番茄炒蛋盖饭`、`kcal=650`、`source=agent`），`tool_calls` 中包含 `log_meal`。
- **Given** `log_meal` 已成功，**When** 请求 `GET /api/summary/today`，**Then** `kcal` 与 `meals` 包含新增的这条记录。
- **Given** 模型说「记录体重 72.4kg」，**When** 发送消息，**Then** 调用 `log_weight` 并写入 `weight_logs`，`summary.latest_weight_kg` 更新为 72.4。

### US-03 查今日汇总 / 算代谢
- **Given** 已鉴权且有当日饮食记录，**When** 问「今天吃了多少？」，**Then** 助手调用 `today_summary`，回答中出现的热量、蛋白质量与接口返回一致。
- **Given** 已鉴权，**When** 问「算一下基础代谢：男 30 岁 175cm 72kg 轻度活动」，**Then** 调用 `calculate_bmr`，返回 `bmr_kcal`、`tdee_kcal` 且与 Mifflin-St Jeor 公式手算误差 ≤ 1。

### US-04 知识库检索（RAG）并给出处
**作为**养生用户，**我想要**问体质和功法时得到有依据的回答。

- **Given** 已鉴权，**When** 问「我偏寒湿体质，适合练什么功法？」，**Then** 触发 `search_knowledge` 工具，SSE 中出现至少 1 条 `event: citation`，回答内容涉及八段锦/太极/金刚功等知识库条目。
- **Given** 调用 `GET /api/knowledge/search?q=八段锦 动作要点`，**When** 知识库已加载，**Then** 返回 HTTP 200，`hits` 非空且包含「八段锦」相关片段，按 score 降序。

### US-05 语音输入
**作为**用户，**我不想打字**。

- **Given** 浏览器支持 Web Speech API 且为 HTTPS，**When** 点击 🎤 并说话，**Then** 输入框出现识别文字，按钮进入录音态；再次点击停止。
- **Given** 浏览器不支持，**When** 点击 🎤，**Then** 提示改用 Chrome/Edge，不报错不崩溃。

### US-06 语音朗读
- **Given** 已开启「语音播报」开关，**When** 助手回复完成（收到 `done`），**Then** 浏览器调用 `speechSynthesis.speak` 朗读回复（中文 `zh-CN`）。
- **Given** 关闭该开关，**When** 回复完成，**Then** 不朗读。

### US-07 食物照片识别
- **Given** 已鉴权且视觉模型已配置，**When** 上传一张 `image/*` 文件到 `POST /api/vision/food`，**Then** 返回 200 JSON：`dish`、`kcal`、`protein_g`、`carbs_g`、`fat_g`、`confidence`、`advice`。
- **Given** 响应成功且 `kcal>0`，**When** 在前端点击「记录到今日饮食」，**Then** 写入一条 `meal_logs`（`source=vision`），侧栏今日汇总刷新。
- **Given** 上传的不是图片（如 `text/plain`），**When** 请求识别，**Then** 返回 400。
- **Given** 视觉模型未配置，**When** 请求识别，**Then** 返回 503 并说明 `VISION_API_KEY` 未配置。

### US-08 视频关键帧分析
- **Given** 用户在页面选择本地视频文件，**When** 前端用 `<video>` + `<canvas>` 在 10%/50%/85% 三个时间点抽帧，**Then** 得到 3 张 JPEG base64 并调用 `POST /api/vision/video`。
- **Given** 视频请求包含 1–6 帧 base64，**When** 调用接口，**Then** 返回 200 JSON：`frames` 列表 + `summary`（≤ 若干句的中文分析，例如动作要点与改进建议）。
- **Given** `frames` 超过 6 帧或为空，**When** 调用接口，**Then** 返回 422。

### US-09 今日汇总与每日小结
- **Given** 已鉴权，**When** `GET /api/summary/today`，**Then** 返回 `day/kcal/protein_g/meals/latest_weight_kg/nightly_text`（与当日 `meal_logs` 一致）。
- **Given** 服务运行中，**When** 到达本地时间 21:00，**Then** 后台任务为每个用户写入/更新 `daily_summaries` 一行（`day` 为当天）；同一天重复运行不产生重复行。
- **Given** 已鉴权，**When** `POST /api/summary/run`，**Then** 立即执行上述生成逻辑并返回 `mine.text`（供演示使用）。

### US-10 饮食记录 CRUD
- **Given** 已鉴权，**When** `POST /api/logs/meals` 提交 `{"food_name":"鸡胸肉沙拉","kcal":420}`，**Then** 返回 201 与记录 id；`GET /api/logs/meals?day=YYYY-MM-DD` 可查到。
- **Given** 记录不属于当前用户，**When** `DELETE /api/logs/meals/{id}`，**Then** 返回 404；自己的记录返回 `{"ok":true}` 且再次删除返回 404。
- **Given** `kcal = -1` 或 `food_name` 为空，**When** 创建，**Then** 返回 422。

### US-11 WebSocket 对话
- **Given** 通过 `ws://.../ws/chat?token=<token>` 连接，**When** 发送 `{"message":"今天吃了多少？","history":[]}`，**Then** 依次收到 JSON 事件 `tool`（如有）/`delta`/`done`。
- **Given** token 无效，**When** 连接，**Then** 服务端以 1008 关闭连接。

### US-12 Token 鉴权
- **Given** 提交 `POST /api/auth/token {"username":"demo"}`，**When** 用户名合法，**Then** 返回 `token`（HMAC-SHA256 签名，含过期时间）与 `expires_in`。
- **Given** token 被篡改或过期，**When** 访问任一受保护接口，**Then** 返回 401。

## 6. 非功能需求

| 类型 | 要求 |
| --- | --- |
| 性能 | 普通问答首字节 < 3 秒（不含模型思考）；健康检查 < 200 ms |
| 安全 | 密钥只存 `.env`（已 `.gitignore`）；仓库无任何真实 API Key；上传大小默认 ≤ 20 MB；错误信息不泄露密钥 |
| 可靠性 | 模型不可达时降级回复不崩；数据库写入使用 SQLModel 参数绑定；定时任务异常不终止循环 |
| 可维护 | 单文件职责单一；`pytest` 覆盖核心接口；文档与代码同仓库版本化 |
| 兼容 | Python 3.10+；SQLite 免配置；部署在 Linux（systemd + nginx） |
| 可观测 | `/api/health` 报告模型/视觉配置状态与知识库块数；uvicorn 日志 + systemd journal |

## 7. 与现有系统的关系

```
现有（T1 阶段）                          本次新增（agent/）
┌──────────────────────┐           ┌────────────────────────────┐
│ apps/web  Next.js    │           │ agent/  FastAPI :8003       │
│ apps/mobile Expo App │           │  ├─ 智能体 / RAG / 视觉      │
│ supabase Edge Fn     │           │  └─ SQLite (agent.db)       │
└──────────────────────┘           └────────────┬───────────────┘
                                                │  nginx: /agent/ → 127.0.0.1:8003
                                     https://app.zhinengzhuli.xyz/agent/
```

- `agent/` 是独立进程、独立数据库，不影响现有 App 与官网；
- 复用同一台服务器与同一张 SSL 证书，通过 `/agent/` 子路径对外提供演示。

## 8. 验收对照（课程评分点 → 规格）

| 评分点 | 对应规格 |
| --- | --- |
| 大模型对接（流式） | US-01 |
| FastAPI 后端开发（REST/校验/Pydantic） | US-01、US-07、US-10 |
| 智能体核心技术（Function Calling） | US-02、US-03、US-04 |
| 语音输入与朗读 | US-05、US-06 |
| 图片/视频识别 | US-07、US-08 |
| 前端交互 | US-07、US-08、US-09 |
| 数据库与数据管理 | US-02、US-09、US-10 |
| 技术综合度（RAG/WS/定时/Token） | US-04、US-10、US-11、US-12 |

## 9. 变更记录

| 版本 | 日期 | 变更 |
| --- | --- | --- |
| v1.0 | 2026-12-16 | 首版；F-01~F-13 与 12 个用户故事 |
| v1.1 | 2026-12-17 | 第二阶段第一批：工具扩展到 14 个 + 写操作确认 + 服务端记忆 + 画像/报告/运动/步数 + RAG 阈值与知识库扩充；修订 3 处与实现不符的旧表述（见 §10） |
| v1.2 | 2026-12-17 | 第三阶段第一批：语音全链路、图片可编辑与 AI 估算标注、视频校验与结构化、历史报告面板、App Supabase 镜像同步（见 §11） |
| v1.3 | 2026-12-17 | 第四阶段第一批：token 签发收敛（demo 免密 / 口令 / 403）、CI 增加 Python 测试 job、SQLite 在线备份脚本、最新移动端 1.3.2 推送 GitHub 并接入步数同步（见 §12） |


---

## 10. v1.1 变更（第二阶段第一批，2026-12-17）

> 代码提交：`15b8714`（RAG）、`e2019b5`（工具与数据模型）、`4cf0729`（确认 / 实时事件 / 记忆 / 接口）。

### 10.1 新增/调整功能

| 编号 | 功能 | 优先级 | 对应模块 |
| --- | --- | --- | --- |
| F-14 | 工具集扩展：`get_user_profile` `update_user_profile` `get_weight_history` `get_meal_history` `analyze_daily_calories` `add_exercise_record` `get_step_count` `generate_daily_summary` `remember_preference`（合计 14 个 + 可选 `web_search`） | P0 | `app/tools.py` |
| F-15 | 写操作确认：记录类工具先出确认卡片，`POST /api/chat/confirm` 确认后才写库 | P0 | `app/agent.py` `app/security.py` `static/app.js` |
| F-16 | 服务端会话记忆：`chat_logs.session_id`、最近 8 轮入库/回灌、`GET/DELETE /api/chat/history` | P0 | `app/memory.py` |
| F-17 | 用户画像与长期偏好：`user_profiles` `user_memories`，`GET/PUT /api/profile`、`GET/POST/DELETE /api/memories` | P0 | `app/models.py` `app/main.py` |
| F-18 | 运动 / 步数：`exercise_logs` `step_logs`，`/api/logs/exercises`、`/api/steps` | P1 | `app/models.py` `app/main.py` |
| F-19 | 结构化每日报告：`payload_json` + 缺失项 + 次日建议；`/api/reports/daily`；`/api/summary/run` 仅作用于当前用户；启动时补跑 | P1 | `app/analysis.py` `app/scheduler.py` |
| F-20 | RAG v1.1：最低分阈值 0.08、低置信标记、标题加权、同义词、知识库 6 类 39 块 | P0 | `app/rag.py` `knowledge/*.md` |
| F-21 | 统一异常与校验：422/500 JSON 结构、SSE `error` 事件、WebSocket 单轮失败不中断 | P1 | `app/main.py` `app/agent.py` |
| F-22 | 旧库幂等增量迁移（只加列/表/索引，保留旧数据） | P0 | `app/migrate.py` |

### 10.2 新增/修订验收标准

- **US-13 确认后写入**：Given 已鉴权、模型调用 `log_meal`，When 服务端生成确认令牌，Then SSE 出现 `event: confirm` 且数据库尚无新记录；When 用户 `POST /api/chat/confirm {approve:true}`，Then 返回 `ok:true` 且写入 1 条 `meal_logs`；When 同一令牌重复提交，Then `deduplicated:true` 且不新增行；When `approve:false`，Then 不写库；When 其他用户提交该令牌，Then 403；When 令牌被篡改或超过 5 分钟，Then 400。
- **US-14 参数校验**：Given `log_meal` 的 `kcal=-1` / `6000` / 缺省 / `food_name` 为空白 / `meal_type=brunch`，Then `execute_tool` 返回 `error_code=invalid_arguments` 且不写库；`calculate_bmr` 拒绝负体重、身高 60、年龄 300、性别 other；`log_weight` 拒绝 5 kg 与 401 kg。
- **US-15 历史查询**：Given 用户近 7 天有 3 条体重记录，When 问「我最近一周体重下降了吗」，Then 必须调用 `get_weight_history`，返回 `count/first_kg/latest_kg/change_kg/min_kg/max_kg/avg_7d_kg`；无记录时返回 `count=0` 与「没有体重记录」说明，不得编造趋势。
- **US-16 运动 / 步数**：Given 未提供 `kcal_burned`，When 调用 `add_exercise_record`，Then 按 `MET × 体重（无体重按 60 kg） × 时长` 估算并置 `kcal_estimated=true`；Given 无步数记录，When 调用 `get_step_count`，Then `steps=null` 且提示不得猜测。
- **US-17 每日报告**：Given 用户当天只有 1 条饮食记录，When 调用 `generate_daily_summary`，Then 返回结构化 `payload`（intake/exercise/steps/weight/target/missing），`missing` 含「运动记录、步数」；同一天重复调用只保留 1 行 `daily_summaries`。
- **US-18 服务端记忆**：Given 同一用户同一 `session_id` 发送两轮消息，When 再次 `GET /api/chat/history?session_id=`，Then 返回 4 条消息；When 另一用户或另一会话查询，Then 为空。
- **US-19 RAG 阈值**：Given 查询与知识库无关（如「量子纠缠与相对论」），Then 命中分数 < 0.14 时 `low_confidence=true`，提示模型不得编造来源；18 条评测查询 Top-1 相关率 ≥ 85%。
- **US-20 知识检索鉴权（修订 US「接口鉴权」）**：`GET /api/knowledge/search` 无 Bearer → 401（原设计称公开可访问，v1.1 改为受保护，与 §6 一致）。

### 10.3 与旧版表述的差异（以本节为准）

| 旧表述 | v1.1 实际 |
| --- | --- |
| `GET /api/knowledge/search` 公开 | 需要 Bearer |
| `POST /api/summary/run` 为所有用户生成 | 只为当前用户生成并返回 `{generated:1, mine}` |
| `POST /api/chat` 响应 `{reply,tool_calls,citations}` | 新增 `pending`（挂起确认列表），`tool_calls[].pending=true` 表示等待用户确认 |
| 前端点「记录到今日饮食」直接写 `meal_logs` | 仍走 `POST /api/logs/meals`（`source=web`）；`source=vision` 的修正列入第三阶段（T3-2） |


---

## 11. v1.2 变更（第三阶段第一批，2026-12-17）

### 11.1 功能与验收标准

| 编号 | 功能 | 验收标准 |
| --- | --- | --- |
| F-23 | 语音全链路 | Given Chrome/Edge + HTTPS，When 点 🎤 说话，Then 输入框实时预览识别文字、按钮显示 ⏹ 与「正在聆听…」；When 说完且「识别后自动发送」开启，Then 自动进入对话；When 关闭该开关，Then 只填入输入框可编辑后手动发送；When 浏览器报 `not-allowed`/`no-speech`/`audio-capture`/`network`，Then 显示对应中文提示且不清空已识别文字；When 录音中重复点击，Then 停止录音不重复触发；When 回复生成完成，Then 朗读回复并显示「停止朗读」按钮，点击立即停止；When 发送新消息，Then 先停止上一段朗读 |
| F-24 | 图片识别可编辑 | Given 上传非图片或超过 20MB，Then 前端直接提示且不上传；When 视觉模型返回结果，Then 展示「AI 估算，仅供参考（置信度 x%）」与可编辑表单（名称/热量/蛋白/碳水/脂肪/餐次）；When 用户修改后点「确认并记录」，Then `POST /api/logs/meals` 带 `source=vision`，列表显示修改后的值；When 点「不记录」，Then 不写库；When 识别失败（kcal=0），Then 不显示保存按钮 |
| F-25 | 视频校验与结构化 | Given 非视频/超 50MB/超 120 秒，Then 前端拒绝并给出中文提示；When 通过校验，Then 抽 4 帧（5%/35%/65%/95%）调用 `POST /api/vision/video`；Then 返回 `summary` `activity{is_exercise,name,confidence}` `issues[]` `suggestions[]` `confidence` `disclaimer`；When 模型返回无法解析文本，Then `name="无法确认"`、不编造结构；When `confidence<0.3`，Then 显示「无法从画面确认具体动作」；When 识别为运动且置信度 ≥0.5，Then 可「记为运动」写 `exercise_logs` |
| F-26 | 历史每日报告面板 | Given 已生成近 7 天报告，When 打开页面，Then 右侧列出日期与热量，点击任一条展开全文；When 点「生成今日」，Then 调用 `PUT /api/reports/daily/{today}` 并在面板与小结区展示全文；When 无报告，Then 显示空状态提示 |
| F-27 | 服务端会话恢复 | Given 同一浏览器再次打开页面，Then 通过 `GET /api/chat/history?session_id=` 恢复最近 20 条消息；When 点「新会话」，Then 删除旧会话记录并生成新的 `session_id` |
| F-28 | App 同步（单向镜像，可选） | Given 服务端配置 `SUPABASE_URL` `SUPABASE_SERVICE_ROLE_KEY` `SUPABASE_USER_MAP`，When 用户确认写入饮食/体重/运动/资料/目标，Then 同步 `POST/PATCH` 到 App 的 `food_records` `weight_records` `exercise_records` `user_profiles` `health_goals`（`user_id` 为映射的 UUID）；When 幂等去重命中，Then 不重复镜像；When Supabase 不可达，Then 仅记录警告日志，接口仍返回成功；When 未配置，Then 完全关闭（no-op） |

### 11.2 修订

- `MealCreate` 新增 `source`（仅允许 `web` / `vision`，默认 `web`），服务端写入 `meal_logs.source`，修复 US-07「图片保存来源应为 vision」的偏差。
- `VisionVideoResult` 新增 `activity` `issues` `suggestions` `confidence` `disclaimer`（均有默认值，向后兼容）。
- `POST /api/summary/run` 与前端「立即生成今日小结」按钮改为调用 `PUT /api/reports/daily/{today}` 并展示完整报告文本。


---

## 12. v1.3 变更（第四阶段第一批，2026-12-17）

| 编号 | 功能 | 验收标准 |
| --- | --- | --- |
| F-29 | Token 签发收敛 | Given 用户名 `demo`，When `POST /api/auth/token`（无口令），Then 200 且签发 token；Given 其他用户名且 `USER_PASSWORDS` 未配置该用户，When 签发，Then 403 且提示使用 demo 或配置口令；Given `USER_PASSWORDS` 已配置 `alice`，When 未带/带错口令，Then 401；When 带对口令，Then 200；Given `username` 含空格或非法字符或长度 <2，Then 422；When `ALLOW_FREE_SIGNUP=1`（仅本地/测试），Then 任意合法用户名 200（保持原测试兼容） |
| F-30 | CI 覆盖 Python 智能体 | `.github/workflows/ci.yml` 新增 `agent-tests` job：Ubuntu + Python 3.12 + `pip install -r agent/requirements.txt` → `python -m compileall -q app` → `python -m pytest -q`；不配置任何模型 Key、不触发部署 |
| F-31 | 数据库在线备份与轮换 | `agent/scripts/backup_db.py --db agent.db --out-dir backups --keep 7`：用 `sqlite3.Connection.backup` 在线复制为 `agent-YYYYmmdd-HHMMSS.db`，仅保留最新 N 份；数据库不存在时退出码 2；恢复步骤写入 README |
| F-32 | 移动端 1.3.2 上 GitHub + 步数同步 | GitHub 分支 `feat/mobile-1.3.2` 包含 App 1.3.2 完整源码（`app/` `src/` `android/` 原生模块）与 6 个提交的真实历史，不含 `.env`/`keystore`/`local.properties`；Given `EXPO_PUBLIC_AGENT_URL` 已配置，When 首页步数首次就绪，Then 调 `PUT /api/steps` 上传；之后仅当步数变化且距上次 ≥60 秒才再次上传；When 未配置或网络失败，Then 静默跳过，不影响步数卡片；Given 智能体通过 `get_step_count` 查询，Then 返回该步数 |

---

## 13. v1.4 变更（App AI 教练，2026-12-17）

| 编号 | 功能 | 验收标准（Given-When-Then） |
| --- | --- | --- |
| F-33 | App AI 教练语音输入 | Given Android 真机安装 1.4.0+，When 在「AI 教练」点 🎤 并首次允许麦克风，Then 系统 SpeechRecognizer 开始监听并显示「正在听…」；When 说完，Then 识别文字填入输入框并按「识别后自动发送」设置自动发送或仅填入；When 再次点击，Then 停止监听；When 无识别服务/拒绝权限，Then 给出中文提示且可正常键盘输入 |
| F-34 | App AI 教练 TTS 朗读 | Given 回复返回，When「🔊 朗读开」（默认开），Then TextToSpeech 清理 Markdown 后朗读，可点「🔇」停止；When 关闭开关，Then 不再朗读；When 页面卸载/离开，Then 停止播放 |
| F-35 | App 教练拍照识食物并记入 | Given 点 📷 选择拍照/相册，When 选中图片，Then 压缩为 1024px JPEG → `estimateFoodFromPhoto` 展示识别结果（名称/热量/蛋白/碳水/脂肪/份量/置信度）；When 点「✅ 记入今日饮食」，Then `app.addRecord('food', …)` 写入本地饮食记录（mealType 按当前时间：早/午/晚/加餐）；When 识别失败，Then 提示失败原因且不写入 |

> 实现：`D://wm//android//...//VoiceModule.kt`（SpeechRecognizer + TextToSpeech 原生模块）、`VoicePackage.kt`、`src/lib/voice.ts`、`app/(tabs)/coach.tsx`；版本 1.4.0 / versionCode 18。

## 14. v1.5 变更（邮箱账号、全屏工作区、可编辑汇总、手机↔电脑双向同步）

| 编号 | 功能 | 验收标准（Given-When-Then） |
| --- | --- | --- |
| F-36 | 邮箱账号注册/登录 | Given 输入合法邮箱（3–64 字符，`name@example.com`）与 ≥6 位密码，When `POST /api/auth/register`，Then 201 返回 token/username/display_name 且 `users.password_hash` 存为 `pbkdf2_sha256$…`（不可逆、含随机盐）；When 重复注册，Then 409；When `POST /api/auth/login` 密码错误或用户不存在，Then 401 统一提示；When 邮箱上下大小写混用，Then 统一小写后匹配；When 格式非法（`abc@`、`bad name!`）或密码 <6，Then 422；兼容旧 3–20 位 `[a-z0-9_]` 用户名 |
| F-37 | Token 签发兼容策略 | Given `demo`，When `POST /api/auth/token`，Then 免密 200；Given 已注册账号，When 带正确密码，Then 200，密码错误/缺失 401；Given `USER_PASSWORDS` 中配置的静态账号，When 带对口令，Then 200，否则 401；Given 未知用户名且未开启 `ALLOW_FREE_SIGNUP`，Then 403 |
| F-38 | 手机 ↔ 电脑双向同步 | Given 手机本地有饮食/体重/运动记录、墓碑与档案/目标文档，When `POST /api/sync`，Then 服务端按 `(user_id, client_id)` 幂等 upsert（重复推送不新增）、同请求墓碑优先删除、`profile`/`goal` 文档按 `updatedAt` 后写覆盖、旧数据自动回填 `client_id`，并返回合并后的全量 `meals/weights/exercises/profile/goal`；When App 收到响应，Then 对齐本地（缺则插入、字段变更则更新、本地多余则删除）；When 网页新增/修改/删除记录，Then 手机下次同步后一致；When 手机修改，Then 网页汇总/列表立即可见；Given 两个账号，Then 数据互不可见且墓碑不影响他人 |
| F-39 | 网页可编辑今日数据 | Given 已登录，When 在「今日记录」点「+ 添加」填食物/热量/蛋白/餐次保存，Then `POST /api/logs/meals` 写入并刷新今日汇总与记录列表；When 点某条记录右侧 ✕，Then `DELETE /api/logs/meals/{id}` 删除且汇总重算；When 在「今日汇总」点「记录体重」输入 20–400 kg，Then `POST /api/logs/weights` 保存并更新体重/目标进度；When 未登录，Then 不显示演示数字而要求登录 |
| F-40 | 全屏工作区布局 | Given 桌面宽度 ≥1025px，When 打开 `/agent/`，Then 顶栏 + 紧凑 Hero 之后聊天工作区撑满剩余视口高度（容器最大宽度 1500px）；When 宽度 ≤1024px，Then 单列堆叠、消息与输入框可换行不横向溢出 |
| F-41 | 步数与运动回显 | Given 手机在个人账号下上传今日步数，When 网页加载汇总，Then「今日步数（手机同步）」显示该值；When 今日有运动记录，Then「今日运动」显示条数/总分钟/约消耗千卡 |
| F-42 | 网页改档案/目标同步手机 | Given 网页 `PUT /api/profile` 修改性别/年龄/身高/活动量/目标，Then 同时写入 `sync_docs` 的 `profile`/`goal` 文档（`updatedAt=now`）；When 手机同步，Then 拉取并更新本地档案与目标 |

## 15. v1.6 变更（数据看板、知识库检索、最近会话、CSV 导出、聊天体验）

| 编号 | 功能 | 验收标准（Given-When-Then） |
| --- | --- | --- |
| F-43 | 健康数据看板 | Given 已设置性别/年龄/身高/活动量/目标，When `GET /api/dashboard`，Then 返回 `targets{bmr_kcal,tdee_kcal,intake_kcal,protein_g,floor_kcal,goal_type}`（Mifflin-St Jeor；减脂 -400、增重 +300、保持 TDEE，下限男 1500/女 1200；蛋白 1.6 g/kg 参考体重）、`today`（热量/蛋白/餐数/体重/步数）、`weight_goal` 进度、近 7 日 `kcal/protein_g/meals/steps` 序列与近 30 天体重序列；When 档案不完整，Then `targets=null` 且网页显示引导文案；When 无体重/无步数，Then 返回空数组/0 而非编造；前端渲染进度条、SVG 体重折线、7 日热量柱图（含目标虚线，超目标变色） |
| F-44 | 档案与目标编辑弹窗 | Given 登录用户点「编辑档案与目标」，When 弹窗打开，Then 回填 `GET /api/profile` 当前值；When 提交合法值，Then `PUT /api/profile` 保存并刷新看板/汇总；When 数值越界（年龄 10–120、身高 100–250、目标体重 20–400、每周变化 0–1.5），Then 前端提示且不提交 |
| F-45 | 养生知识库检索 | Given 登录用户输入问题或点标签，When `GET /api/knowledge/search?q=…&k=4`，Then 返回 `hits[{source,title,score,snippet}]` 并渲染卡片（来源 + 相关度 + 摘要）；When 无命中，Then 显示空状态；When 未登录，Then 提示登录 |
| F-46 | 最近会话列表 | Given 账号存在多个会话，When `GET /api/chat/sessions`，Then 返回最近 20 个会话（`session_id/count/preview/role/updated_at` 按时间倒序）；When 点某会话，Then 切换 `sessionId` 并恢复其最近 20 条消息；When 点会话的 ✕，Then `DELETE /api/chat/history?session_id=` 删除并刷新列表/当前会话 |
| F-47 | CSV 数据导出 | Given 已登录，When `GET /api/export.csv`，Then 返回 `text/csv; charset=utf-8` 附件（带 UTF-8 BOM），含饮食/体重/运动/每日步数四段与各自表头；When 网页点「导出 CSV」，Then 浏览器下载 `weightmate-YYYY-MM-DD.csv`；When 未登录，Then 401 |
| F-48 | 聊天回复体验 | Given 机器人回复完成，When 渲染，Then 加粗/行内代码/Markdown 标题与列表转为安全 HTML（先转义再格式化，防 XSS），并显示「复制」「再次朗读」按钮与 3 个追问建议芯片；When 点复制，Then 写入剪贴板并短暂显示「已复制」；When 点追问芯片，Then 直接发送该问题；流式输出过程中保持纯文本，结束后才应用富文本渲染 |

> 实现映射见 `02-design.md §15`、`05-accounts-sync-dashboard.md`；测试见 `06-tdd.md`。
