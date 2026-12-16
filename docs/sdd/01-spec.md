# WeightMate AI 智能体 · 规格说明书（Specification）

| 项目 | 内容 |
| --- | --- |
| 项目名称 | WeightMate AI 健康管理智能体（Python + FastAPI） |
| 文档版本 | v1.0 |
| 编写日期 | 2026-12-16 |
| 代码基线 | 分支 `feat/agent-fastapi`，目录 `agent/` |
| GitHub 仓库 | https://github.com/wszgbd666-svg/weightmate-ai |
| 关联文档 | `02-design.md`（技术设计）、`03-tasks.md`（任务拆解）、`04-product-analysis.md`（选题与商业分析） |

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
