# WeightMate AI 智能体 · 技术设计文档（Technical Design）

| 项目 | 内容 |
| --- | --- |
| 文档版本 | v1.6（2026-12-17） |
| 对应规格 | `docs/sdd/01-spec.md` v1.0 |
| 代码目录 | `agent/`（Python 3.10 + FastAPI） |
| GitHub 仓库 | https://github.com/wszgbd666-svg/weightmate-ai |

> 按课程要求，本文档中的版本管理平台统一写作 **GitHub**。

---

## 1. 概述与约束

- **技术栈**：Python 3.10 + FastAPI + Pydantic v2 + SQLModel（SQLite）+ httpx；前端为 FastAPI 托管的单页 HTML/JS。
- **大模型**：OpenAI 兼容接口（DeepSeek，`LLM_MODEL=deepseek-flash`），支持函数调用与 SSE 流式。
- **视觉模型**：火山方舟 Ark 多模态（`doubao-seed-2-1-lite-260915`）。
- **部署约束**：与现有官网共用一台 2C/2G 云服务器和 nginx/SSL；不动现有 8002 站点。
- **安全约束**：密钥只存在于服务器 `.env`（chmod 600），仓库只提交 `.env.example`。

## 2. 技术选型说明

| 领域 | 选型 | 理由 |
| --- | --- | --- |
| Web 框架 | FastAPI 0.162 | Pydantic 校验、自动 OpenAPI 文档、原生支持 SSE/WebSocket |
| ORM | SQLModel + SQLite | 与 Pydantic 同源；单文件库零运维，满足「设计合理+增删改查」 |
| LLM 客户端 | httpx（AsyncClient） | 轻量，支持 `stream=True` 逐行读 SSE |
| 流式协议 | SSE（`text/event-stream`）+ WebSocket | SSE 简单可靠（POST 流）；WebSocket 作为可选传输演示技术综合度 |
| RAG | 自实现 TF-IDF（中文 2-gram）+ 余弦相似度 | 20 个知识块无需向量库；纯标准库、可离线运行、可解释 |
| 语音 | 浏览器 Web Speech API（识别）+ `speechSynthesis`（朗读） | 满足「浏览器 Web Speech API 等」评分项；零依赖零费用 |
| 图像/视频 | 视觉大模型 + 浏览器 `<canvas>` 关键帧抽取 | 不依赖服务端 ffmpeg；3 帧覆盖开头/中段/结尾 |
| 鉴权 | HMAC-SHA256 签名 token | 无第三方库；演示 Token 鉴权加分项 |
| 进程托管 | systemd（8003） + nginx `/agent/` 反向代理 | 与现有站点同证书同域名 |
| 测试 | pytest + FastAPI TestClient | 不联网即可验证 8 个核心用例 |

## 3. 系统架构

```mermaid
flowchart LR
    subgraph Browser[浏览器 /agent/]
        UI[index.html + app.js]
        SR[Web Speech API 语音输入]
        TTS[speechSynthesis 朗读]
        CV[canvas 视频抽帧]
    end

    subgraph Nginx[nginx :443]
        P[/agent/ 反向代理<br/>WebSocket Upgrade]
    end

    subgraph API[FastAPI :8003]
        R[REST 路由 main.py]
        AG[agent.py<br/>工具规划 + 流式回答]
        TL[tools.py<br/>5 个 Function Calling 工具]
        RG[rag.py<br/>TF-IDF 检索]
        V[vision.py<br/>多模态识别]
        SCH[scheduler.py<br/>21:00 定时任务]
        SEC[security.py<br/>HMAC Token]
        DB[(SQLite<br/>agent.db)]
    end

    subgraph Ext[外部服务]
        LLM[DeepSeek LLM]
        VLM[Ark 视觉模型]
    end

    UI --> P --> R
    R --> AG
    AG -->|tools 请求 / 工具结果| LLM
    AG --> TL
    TL --> RG
    TL --> DB
    R --> V --> VLM
    R --> SEC
    SCH --> DB
    TTS -.朗读.-> UI
    SR -.语音转文字.-> UI
    CV -.3 帧 base64.-> UI
```

**请求主流程（对话）**

```mermaid
sequenceDiagram
    participant B as 浏览器
    participant F as FastAPI
    participant A as agent.py
    participant L as DeepSeek
    participant T as tools + SQLite
    B->>F: POST /api/chat/stream (Bearer token)
    F->>A: run_agent_events(message, history)
    loop 最多 4 轮
        A->>L: chat/completions + tools
        L-->>A: tool_calls (如 log_meal)
        A->>T: execute_tool(...)
        T-->>A: 结果 JSON
        A-->>B: SSE event: tool
    end
    A->>L: 最后一次（stream=true）
    L-->>A: 逐 token
    A-->>B: SSE event: delta ×N
    A-->>B: SSE event: done {reply, tool_calls, citations}
```

## 4. 模块划分

| 文件 | 职责 | 对应规格 |
| --- | --- | --- |
| `agent/app/config.py` | 读取 `.env` / 环境变量 | 非功能-安全 |
| `agent/app/models.py` | 5 张 SQLModel 表 + Pydantic 请求/响应模型 | US-02/09/10 |
| `agent/app/db.py` | engine、session 依赖、demo 用户种子 | US-09/10 |
| `agent/app/security.py` | `issue_token` / `verify_token` / `current_user` | US-12 |
| `agent/app/llm.py` | `chat_once`（带 tools）与 `chat_stream`（SSE 解析） | US-01 |
| `agent/app/rag.py` | 知识切块、TF-IDF 向量、`search` | US-04 |
| `agent/app/tools.py` | 工具 schema、执行函数、参数解析 | US-02/03/04 |
| `agent/app/agent.py` | 工具规划循环、事件流生成、降级回复、对话落库 | US-01/02/03/04 |
| `agent/app/vision.py` | 食物识别、多帧视频分析、JSON 容错解析 | US-07/08 |
| `agent/app/scheduler.py` | 21:00 循环、汇总生成（幂等） | US-09 |
| `agent/app/main.py` | FastAPI 实例、lifespan、全部路由、静态托管 | 全部 |
| `agent/static/*` | 前端单页（SSE/WS、语音、上传、侧栏） | US-05/06/07/08 |
| `agent/knowledge/*.md` | 营养/中医/功法知识库（20 个检索块） | US-04 |
| `agent/tests/test_api.py` | 8 个离线冒烟测试 | 全部核心接口 |

## 5. 数据模型

```mermaid
erDiagram
    USERS ||--o{ MEAL_LOGS : has
    USERS ||--o{ WEIGHT_LOGS : has
    USERS ||--o{ CHAT_LOGS : has
    USERS ||--o{ DAILY_SUMMARIES : has

    USERS {
        int id PK
        string username UK
        string display_name
        datetime created_at
    }
    MEAL_LOGS {
        int id PK
        int user_id FK
        string food_name
        float kcal
        float protein_g
        float carbs_g
        float fat_g
        string meal_type
        string source
        datetime created_at
    }
    WEIGHT_LOGS {
        int id PK
        int user_id FK
        float weight_kg
        string source
        datetime created_at
    }
    CHAT_LOGS {
        int id PK
        int user_id FK
        string role
        string content
        datetime created_at
    }
    DAILY_SUMMARIES {
        int id PK
        int user_id FK
        string day
        float kcal
        float protein_g
        int meals
        string text
        datetime created_at
    }
```

- 时间统一存 UTC 带时区（SQLModel 要求），按「本地日」查询时用 `day_bounds()` 将本地零点换算为 UTC 区间（`tools.py`）。
- `daily_summaries` 以 `(user_id, day)` 幂等更新。

## 6. 接口定义

基础路径：`https://app.zhinengzhuli.xyz/agent`（nginx 去掉 `/agent/` 前缀后转到 `127.0.0.1:8003`）。
除 `/api/health`、`/api/auth/token` 外均需 `Authorization: Bearer <token>`。

| 方法 | 路径 | 请求（Pydantic） | 成功响应 | 错误 |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | — | `{status, llm_configured, vision_configured, knowledge_chunks, model}` | — |
| POST | `/api/auth/token` | `TokenRequest{username}` | `TokenResponse{token, token_type, expires_in}` | 422 |
| GET | `/api/me` | — | `{id, username, display_name}` | 401 |
| POST | `/api/chat` | `ChatRequest{message, history[]}` | `{reply, tool_calls[], citations[]}` | 401/422 |
| POST | `/api/chat/stream` | 同上 | `text/event-stream`：`event: tool/citation/delta/done` | 401/422 |
| WS | `/ws/chat?token=` | 发送 `{message, history}` | 逐条 JSON 事件（同 SSE） | 1008 关闭 |
| GET | `/api/logs/meals?day=` | — | `MealOut[]` | 401 |
| POST | `/api/logs/meals` | `MealCreate` | 201 `MealOut` | 401/422 |
| DELETE | `/api/logs/meals/{id}` | — | `{ok:true}` | 401/404 |
| GET | `/api/logs/weights` | — | `WeightOut[]` | 401 |
| POST | `/api/logs/weights` | `WeightCreate` | 201 `WeightOut` | 401/422 |
| GET | `/api/summary/today` | — | `TodaySummary + nightly_text` | 401 |
| POST | `/api/summary/run` | — | `{generated, mine}` | 401 |
| GET | `/api/knowledge/search?q=&k=` | — | `{query, hits[{source, snippet, score}]}` | 422 |
| POST | `/api/vision/food?save=` | multipart `file`（image/*） | `VisionFoodResult` | 400/401/413/502/503 |
| POST | `/api/vision/video` | `VisionVideoRequest{frames[1..6], question}` | `VisionVideoResult{frames, summary}` | 401/413/422/502/503 |

**SSE 事件格式**

```
event: tool
data: {"type":"tool","name":"log_meal","arguments":{...},"result":{...}}

event: delta
data: {"type":"delta","text":"已记录"}

event: done
data: {"type":"done","reply":"...","tool_calls":[...],"citations":[...]}
```

**Function Calling 工具**

| 工具 | 参数（JSON Schema） | 行为 |
| --- | --- | --- |
| `log_meal` | `food_name*, kcal*, protein_g, carbs_g, fat_g, meal_type` | 写 `meal_logs`，返回今日汇总 |
| `log_weight` | `weight_kg*` | 校验 20–400 后写 `weight_logs` |
| `today_summary` | — | 聚合当日 kcal/protein/meals + 最新体重 |
| `calculate_bmr` | `weight_kg*, height_cm*, age*, sex*, activity_level` | Mifflin-St Jeor + 活动系数 |
| `search_knowledge` | `query*, k` | RAG top-k 片段 |
| `web_search`（可选） | `query*` | 配置 `SEARXNG_URL` 时启用 |

## 7. 智能体与 RAG 设计

- **系统提示词**（`agent.py` `SYSTEM_PROMPT`）：规定必须调用工具、先检索再答专业问题、引用来源；安全边界（不诊断/不开方、热量下限、不羞辱、进食障碍转介）。
- **规划循环**：非流式 `chat_once(tools=…)` 最多 4 轮收集 `tool_calls` → 执行 → 追加 `role=tool` 消息；无工具调用后切换 `chat_stream` 得最终回答。
- **引用收集**：`search_knowledge` 的 hits 转成 `citation` 事件并在回答末尾呈现。
- **RAG 索引**：`knowledge/*.md` 按 `## 标题` 切块（当前 20 块）；token = ASCII 词 + 中文单字/2-gram；TF-IDF 加权后余弦排序；`rag.search(q, k)` 返回 `{source, snippet, score}`。
- **降级**：任一 LLM 调用抛 `LLMError` → 返回固定的可读提示（含错误摘要），不向客户端抛 500。

## 8. 视觉设计

| 能力 | 输入 | 处理 | 输出 |
| --- | --- | --- | --- |
| 食物照片 | `<input type=file accept=image/*>` → multipart | `vision.analyze_food_image`：提示词要求「仅输出 JSON」，正则容错解析 | `dish/kcal/三大营养素/confidence/advice`，前端「记录到今日饮食」按钮写库 |
| 视频分析 | 浏览器 `<video>` + `<canvas>` 在 10%/50%/85% 时长抽 3 帧 → base64 | `vision.analyze_video_frames`：3 帧 + 文字提示一起送入多模态模型 | `{frames:[{index,mime}], summary}`（动作/场景说明 + 改进建议） |

## 9. 安全设计

- **密钥**：`LLM_API_KEY`、`VISION_API_KEY`、`APP_SECRET` 只在服务器 `/opt/weightmate-agent/.env`；仓库仅 `.env.example`。
- **鉴权**：`issue_token` = `base64url({u,exp}) + "." + hex(HMAC_SHA256(secret, data))[:32]`；校验用 `hmac.compare_digest`，过期返回 401。
- **上传**：按 `content_type` 前缀与 `MAX_UPLOAD_MB` 限制；nginx `client_max_body_size 25m`。
- **注入**：对话不拼 SQL——全部通过 SQLModel ORM 参数绑定；工具入参经 Pydantic 类型转换与范围检查。
- **医疗安全**：系统提示词 + 工具层（体重范围校验）双重约束；页面与回答均保留「建议就医」规则。

## 10. 部署架构

```mermaid
flowchart TB
    U[用户浏览器] -->|HTTPS 443| N[nginx<br/>app.zhinengzhuli.xyz]
    N -->|/ → 127.0.0.1:8002| W[现有 Next.js 官网]
    N -->|/agent/ → 127.0.0.1:8003| A[uvicorn app.main:app<br/>weightmate-agent.service]
    A -->|sqlite| D[(/opt/weightmate-agent/agent.db)]
    A -->|HTTPS| L[api.deepseek.com]
    A -->|HTTPS| V[ark.cn-beijing.volces.com]
```

- 服务器：`/opt/weightmate-agent`（代码 + `venv` + `.env` + `agent.db`）
- 进程：systemd `weightmate-agent.service`，`uvicorn app.main:app --host 127.0.0.1 --port 8003`
- nginx：`/etc/nginx/conf.d/wm-app.conf` 新增 `location = /agent` 与 `location /agent/`（含 Upgrade 头，`proxy_buffering off`）
- 部署文件副本：`agent/deploy/weightmate-agent.service`、`agent/deploy/nginx-agent.conf`

## 11. 规格—实现一致性追踪

| 规格 | 实现位置 | 自动化验证 |
| --- | --- | --- |
| US-01 流式对话 / 422 / 401 | `main.py` `chat_stream`、`agent.py` | `test_chat_validation_and_fallback_stream`、`test_auth_required` |
| US-02 工具记饮食/体重 | `tools.py` `log_meal/log_weight`、`agent.py` `_plan_tools` | 端到端 curl 验证（tool 事件 + DB 查询） |
| US-03 汇总/代谢 | `tools.py` `today_summary/calculate_bmr` | 端到端验证（`today` 数值一致） |
| US-04 RAG + 引用 | `rag.py`、`knowledge/*.md`、`main.py /api/knowledge/search` | `test_knowledge_search` + 端到端（5 条 citation） |
| US-05/06 语音/TTS | `static/app.js`（SpeechRecognition、speechSynthesis） | 浏览器手动验收 |
| US-07 食物识别 | `vision.py` `analyze_food_image`、`POST /api/vision/food` | `test_vision_food_requires_configuration` + 实图调用 200 |
| US-08 视频抽帧 | `static/app.js` `extractVideoFrames`、`POST /api/vision/video` | 服务器调用 200（返回动作分析） |
| US-09 汇总/定时任务 | `scheduler.py` `nightly_loop` / `generate_daily_summaries` | `POST /api/summary/run` 验证 |
| US-10 记录 CRUD | `main.py /api/logs/*` | `test_meals_crud_and_validation`、`test_weight_create` |
| US-11 WebSocket | `main.py ws_chat` | 手动/脚本连接验证 |
| US-12 Token | `security.py` | `test_token_and_me` |


---

## 12. v1.1 设计变更（2026-12-17）

### 12.1 工具注册表与校验

- `tools.py` 以 `_TOOLS: {name: (ArgsModel, handler)}` 注册 14 个工具；`WRITE_TOOLS` 标记 5 个写工具。
- 每个工具有独立的 Pydantic 参数模型（`extra="ignore"`，范围约束 + 自定义校验器）；`validate_tool_args()` 失败抛 `ToolError(code, message, hint)`，`execute_tool()` 统一返回 `{ok:false, error_code, error, hint}`，未知异常只写日志并返回通用文案（不泄漏内部信息）。
- 参数错误信息中文化：`_err_text()` 把 `greater_than_equal` 等映射为「不能小于 N」。
- 幂等：`log_meal`（同用户 + 同食物 + 热量差 <1 + 同一本地日 + 10 分钟内）、`log_weight`（同用户 + 差 <0.05 + 本地日当天）、`add_exercise_record`（同活动 + 同时长 + 同日 + 10 分钟内）命中已有行时返回 `deduplicated:true`；`remember_preference` 按内容去重。

### 12.2 确认令牌

```
token = "c." + b64url({"u": user_id, "n": tool, "a": args, "exp": now+300, "typ": "confirm"}) + "." + HMAC(app_secret, "confirm:" + data)[:32]
```

- 与 Bearer token 使用不同前缀与签名域，不能互换；`POST /api/chat/confirm` 校验签名、`typ`、过期时间与 `u == current_user.id`。
- 确认后执行仍走 `execute_tool`，因此校验与幂等同样生效；重放同一令牌由幂等防重，无需服务端存储待办表（无状态）。

### 12.3 事件协议（SSE 与 WebSocket 一致）

```
event: tool     {"type":"tool","name":"get_weight_history","arguments":{...},"ok":true,"result":{...}}
event: confirm  {"type":"confirm","token":"c....","tool":"log_meal","arguments":{...},"preview":"记录午餐：鸡胸肉，约 330 kcal（…）"}
event: citation {"type":"citation","source":"qigong › 八段锦的动作要点","snippet":"...","score":0.2475}
event: delta    {"type":"delta","text":"..."}
event: done     {"type":"done","reply":"...","tool_calls":[...],"citations":[...],"pending":[...]}
event: error    {"type":"error","message":"对话中断，请稍后重试"}   # 仅 SSE 兜底
```

`_plan_tools` 改为 async generator，每轮工具执行完立即 yield 对应事件；写工具只 yield `confirm` 并向模型回灌 `{status:"pending_user_confirmation", preview}`，提示词要求模型此时不得声称已记录。

### 12.4 数据模型变更

| 表 | 变更 |
| --- | --- |
| `user_profiles`（新） | user_id(UK), sex, age, height_cm, activity_level, target_weight_kg, goal_type, weekly_rate_kg, timezone |
| `exercise_logs`（新） | activity, duration_min, intensity, kcal_burned, kcal_estimated, note, started_at |
| `step_logs`（新） | (user_id, day) 唯一；steps, source, updated_at |
| `chat_sessions`（新） | (user_id, session_id) 唯一；summary, updated_at |
| `user_memories`（新） | kind, content, source='user_confirmed', created_at, updated_at |
| `meal_logs` | + eaten_at、confirmed |
| `weight_logs` | + note |
| `chat_logs` | + session_id（默认 'default'，索引） |
| `daily_summaries` | + payload_json、missing；新增唯一索引 `uq_daily_summary_user_day` |

迁移策略：`init_db()` → `create_all()`（建新表）→ `run_migrations()`（按 `inspect` 结果 `ALTER TABLE ADD COLUMN` + `CREATE INDEX IF NOT EXISTS`，幂等、可重复执行、不删数据）→ 种子。SQLite 连接建立时执行 `PRAGMA foreign_keys=ON`。

### 12.5 上下文与记忆

- `memory.build_messages()`：`system_prompt + context_block` → 服务端会话历史（最近 8 轮；无服务端历史时退回客户端传入的 `history`）→ 当前用户消息。
- `context_block`：用户本地时间/时区、用户资料、最新体重、长期偏好（最多 12 条）；全部来自数据库。
- `memory.save_turn()`：写入 `chat_logs`（带 `session_id`）并 upsert `chat_sessions.summary`。

### 12.6 接口新增（在 §6 基础上）

| 方法 | 路径 | 请求 | 响应 | 错误 |
| --- | --- | --- | --- | --- |
| POST | `/api/chat/confirm` | `{token, approve}` | `{ok, approved, tool, result?, message}` | 400 无效/过期、403 非本人 |
| GET | `/api/chat/history` | `?session_id=&limit=` | `{session_id, messages[]}` | 401 |
| DELETE | `/api/chat/history` | `?session_id=` | `{ok, deleted}` | 401 |
| GET/PUT | `/api/profile` | `ProfileUpdate`（至少一字段） | `ProfileOut` | 401/422 |
| PATCH | `/api/logs/meals/{id}` | `MealUpdate` | `MealOut` | 401/404/422 |
| PATCH/DELETE | `/api/logs/weights/{id}` | `WeightUpdate` | `WeightOut` / `{ok}` | 401/404/422 |
| GET/POST/DELETE | `/api/logs/exercises` | `ExerciseCreate` | `ExerciseOut[]` / `ExerciseOut` / `{ok}` | 401/404/422 |
| GET/PUT | `/api/steps` | `?day=` / `{day?, steps}` | `StepsOut` | 401/422 |
| GET | `/api/reports/daily` | `?days=7` | `ReportOut[]` | 401 |
| GET/PUT | `/api/reports/daily/{day}` | — | `ReportOut` | 401/422（未来日期） |
| GET/POST/DELETE | `/api/memories` | `MemoryCreate` | `MemoryOut[]` / `MemoryOut` / `{ok}` | 401/404/422 |

统一错误体：422 → `{detail, code:"validation_error", message}`；500 → `{detail, code:"internal_error"}`。

### 12.7 RAG v1.1

- 分词：ASCII 词 + 中文 2-gram + 非停用单字；停用虚词/疑问 bigram 表降低噪声；标题 token 计两次。
- 查询扩展：`SYNONYMS` 表（寒湿/痰湿/气虚/阳虚/阴虚/高血压/失眠/膝盖/喝水/减肥/跑步/加班/久坐/睡不着/感冒…）。
- 打分：TF-IDF 余弦，`min_score=0.08` 过滤；`top_score < 0.14` → `low_confidence=true`。
- 返回字段：`source`、`category`、`snippet`、`score`；`rag.search_with_meta()` 额外返回 `top_score`、`low_confidence`。

### 12.8 一致性与错误处理

- `POST /api/summary/run`、`scheduler.generate_daily_summaries(user_id=None)` 按用户作用域执行；`run_missed_summary_if_needed()` 在启动时补跑当天缺失报告。
- `run_agent_events` 捕获所有异常并转为可读 fallback + `done`；`/api/chat/stream` 的生成器再包一层 `try/except` 发送 `event: error`。
- 视觉接口与工具层保持原有降级语义（503/502）。


---

## 13. v1.2 设计变更（2026-12-17）

### 13.1 前端（`agent/static/`）

- `app.js` 重写为状态驱动的单页：`voice = { mode: 'idle'|'starting'|'listening', finalText, error }`；识别 `onresult` 同时处理 final/interim 并预览；`onend` 在无错误时按「识别后自动发送」开关决定自动 `sendMessage` 或保留输入；`onerror` 映射 `VOICE_ERRORS` 中文文案；录音中按钮显示 ⏹ 且禁止重复 `start()`。
- TTS：`speechSynthesis` 朗读增加 `onstart/onend/onerror` 维护 `speaking` 状态，`#tts-stop` 按钮按状态显隐；`sendMessage` 开头与关闭开关时调用 `stopSpeaking()`。
- 图片卡片：`renderFoodCard` 渲染 `form-grid` 表单（6 个字段）与「确认并记录 / 不记录」；保存走 `POST /api/logs/meals` 并带 `source:'vision'`；校验名称非空、热量 0–5000。
- 视频：`extractVideoFrames` 先读 `duration` 校验 ≤120 秒、宽高非零，抽 4 帧（5/35/65/95%）；`renderVideoCard` 按结构化字段渲染徽标/问题/建议/免责声明，置信度 <0.3 显示「无法确认」；「记为运动」表单调用 `POST /api/logs/exercises`。
- 会话：`session_id` 存 `localStorage('wm.agent.session.v1')`；初始化时 `GET /api/chat/history` 恢复气泡；「新会话」`DELETE /api/chat/history` 后换新 id。
- 历史报告面板：`loadReports()` → `GET /api/reports/daily?days=7`；`generateTodayReport()` → `PUT /api/reports/daily/{today}`。

### 13.2 视频结构化（`app/vision.py`）

- `FRAME_PROMPT` 改为要求只输出 JSON：`{summary, activity:{is_exercise,name,confidence}, issues[], suggestions[]}`；明确「看不清就填无法确认、confidence ≤0.3、不编造次数/时长/器材、不诊断」。
- `analyze_video_frames` 用 `_extract_json` 容错解析；非 JSON 时保留原始文本但结构置空（`name="无法确认"`）；`confidence<0.3` 时强制 `name="无法确认"`；`issues/suggestions` 截断到 5 条×160 字；统一附 `VIDEO_DISCLAIMER`。

### 13.3 App 同步镜像（`app/sync.py`）

- `SupabaseSink(base_url, service_key, user_map, transport)`：`enabled = 三项配置齐全`；`user_map` 支持 JSON 或 `demo=uuid,demo2=uuid2`。
- 通过 PostgREST（`/rest/v1/...`，`apikey` + `Authorization: Bearer <service_role>`）写入，不拼接 SQL：
  - 饮食 → `POST food_records`：`consumed_at`、`meal_type`（`meal→snack`）、`name`、`kcal`、`protein_g`、`carbs_g`、`fat_g`、`source`（`vision→ai_estimate`，其余 `manual`）；
  - 体重 → `POST weight_records`：`measured_at`、`weight_kg`（保留 1 位）、`source=manual`；
  - 运动 → `POST exercise_records`：`started_at`、`type`（关键词映射 `running/walking/cycling/swimming/strength/yoga/workout/other`）、`duration_min`、`intensity`、`kcal_burned`（取整）、`source`（估算→`formula`，否则 `manual`）；
  - 资料 → `POST user_profiles?on_conflict=id`（`Prefer: resolution=merge-duplicates`）仅写 `activity_level`/`timezone`/`updated_at`；
  - 目标 → `PATCH health_goals?user_id=eq.<uuid>&is_active=eq.true` 仅更新 `type`/`target_weight_kg`/`weekly_rate_kg`（不凭空创建缺起始体重的目标）。
- 触发点：`POST /api/chat/confirm` 执行成功且非 `deduplicated` 时 `push_tool_result`；`POST /api/logs/meals`、`POST /api/logs/weights`、`POST /api/logs/exercises`、`PUT /api/profile` 成功后 `_mirror_call(...)`。所有镜像调用包在 `_mirror_call` 中，异常仅记日志。
- 环境变量：`SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、`SUPABASE_USER_MAP`（见 `.env.example`）。
- 边界：App → 智能体方向的步数由 `PUT /api/steps` 上传；其余读方向仍以智能体 SQLite 为准（双向实时合并列入后续迭代，避免未验证的跨库读合并）。

### 13.4 测试

`agent/tests` 共 59 个用例（新增 `test_sync.py` 7 个、`test_vision.py` 4 个、`test_api_extra.py` 追加 1 个）。


---

## 14. v1.3 设计变更（2026-12-17）

### 14.1 鉴权策略

- `TokenRequest`：`username` 增加 `pattern=^[A-Za-z0-9_.\-]+$`；新增可选 `password`（≤128，不落库、不打日志）。
- `POST /api/auth/token`：`username == "demo"` 免密；否则查 `USER_PASSWORDS`（JSON 或 `alice=pwd` 列表，解析见 `security.parse_user_passwords`），命中则 `hmac.compare_digest` 校验口令，失败 401；未配置且 `ALLOW_FREE_SIGNUP != 1` 返回 403。
- 配置：`ALLOW_FREE_SIGNUP`（默认 0）。测试在 `tests/conftest.py` 与 `tests/test_api.py` 中设为 1，保证离线测试可创建任意测试用户；`tests/test_auth_policy.py` 通过 monkeypatch settings 覆盖三种模式。

### 14.2 CI（GitHub Actions）

`ci.yml` 原有 `quality`、`build` 两个 Node job 不动；新增 `agent-tests`：`actions/setup-python@v5`（3.12，pip cache 指向 `agent/requirements.txt`）→ 安装依赖 → `compileall` → `pytest -q`。测试固定使用 `tests/test_agent.db` 且 `LLM_API_KEY=""`，无需 secrets。

### 14.3 备份脚本

`agent/scripts/backup_db.py`：`backup_database(db_path, out_dir, stamp=None)` 用只读 URI 打开源库 + `src.backup(dst)`；`prune_backups(out_dir, stem, keep)` 按 mtime/文件名保留最新 N 份；`main(argv)` 提供 CLI（`--db --out-dir --keep`），源库不存在返回 2。测试 `tests/test_backup.py` 验证数据可读、轮换与退出码。

### 14.4 移动端分支与步数同步

- GitHub 分支 `feat/mobile-1.3.2`（`8d4b7bd`）：由本地 bundle 的 4 个历史提交重写（`filter-branch --index-filter 'git rm --cached --ignore-unmatch .env'`）移除曾被跟踪的 `.env`（仅含公开的 Supabase URL/anon key，仍按规则不入库），随后追加 2 个提交：
  - `chore(mobile): track Android native sources` —— 跟踪 `android/` 源码（`StepCounterModule.kt` `StepCounterPackage.kt` `MainApplication.kt` `AndroidManifest.xml` gradle wrapper 等），忽略 `local.properties`、`*.keystore`、`build/`、`.gradle/`、`.env`；
  - `feat(mobile): sync today's step count to the AI agent (opt-in)` —— `src/lib/agentSync.ts`（纯函数：URL 规范化、步数边界 0–200000、60 秒节流 `shouldSyncSteps`、`fetchAgentToken` / `pushSteps`，支持注入 fetch）、`src/lib/agent.ts`（读 `EXPO_PUBLIC_AGENT_URL` / `EXPO_PUBLIC_AGENT_USERNAME`，token 缓存，异常吞掉）、`home.tsx` 在步数就绪后按节流上传、`.env.example` 增加两个可选变量、`agentSync.test.ts` 11 个用例（`tsx --test` 通过）。
- App → 智能体链路：`PUT /api/steps`（Bearer token，`{steps, day?}`）→ `step_logs` upsert；智能体 `get_step_count` / 每日报告即可读到真实步数。
- 生产建议：`EXPO_PUBLIC_AGENT_USERNAME` 与服务器 `USER_PASSWORDS` 配合使用，后续可改为 Supabase JWT 校验（未在本批实施）。

### 14.5 测试

`agent/tests` 共 66 个用例（新增 `test_auth_policy.py` 4 个、`test_backup.py` 3 个）。

---

## 15. v1.4–v1.6 设计变更（2026-12-17：App 教练、账号与双向同步、看板与体验）

> 与 `01-spec.md §13–15` 一一对应；更细的同步协议见 `05-accounts-sync-dashboard.md`，测试设计见 `06-tdd.md`。

### 15.1 移动端 AI 教练（v1.4，`D://wm`）

```
AI 教练页 app/(tabs)/coach.tsx
  ├─ 🎤 语音  → src/lib/voice.ts → Native VoiceModule.kt（SpeechRecognizer，听写结果回填输入框，自动发送可关）
  ├─ 🔊 朗读  → Native VoiceModule.kt（TextToSpeech，清理 Markdown 后朗读，可停止）
  └─ 📷 图片  → expo-image-picker → 压缩 1024px JPEG → estimateFoodFromPhoto → 结果卡 → app.addRecord('food')
```

- 原生模块不新增 npm 依赖、不执行 `prebuild`：`VoiceModule.kt` 暴露 `listen/stop/stopSpeaking` 等 Promise 方法，`VoicePackage` 在 `MainApplication` 注册；Manifest 增加 `RecognitionService` / `TTS_SERVICE` `<queries>`，`RECORD_AUDIO` 运行时申请。
- 说明：这条链路只作用于 App 本地教练；网页智能体是独立一套（FastAPI），两者共享个人数据通过 v1.5 同步桥接。

### 15.2 账号与鉴权（v1.5）

- `users` 增列 `password_hash VARCHAR NOT NULL DEFAULT ''`（`migrate.py` 幂等 ALTER）。
- 注册：`POST /api/auth/register` → 校验 `_normalize_account`（邮箱 ≤64 或旧用户名 3–20）与密码 ≥6 → `hash_password`（PBKDF2-HMAC-SHA256，120000 次，16 字节随机盐，格式 `pbkdf2_sha256$iter$salt$digest`）→ 201 TokenResponse。
- 登录：`POST /api/auth/login` → `verify_password`（`hmac.compare_digest`）→ 200 / 401 统一文案。
- `POST /api/auth/token` 兼容：`demo` 免密；已注册账号必须带密码；`USER_PASSWORDS` 仍可配静态账号；`ALLOW_FREE_SIGNUP=1` 仅测试。
- Token 仍为 HMAC-SHA256 签名 + 过期时间（`security.py`），Authorization: Bearer。

### 15.3 双向同步（v1.5）

**数据模型**（全部为增量迁移，旧数据保留）：

| 表 | 新列 | 约束 |
| --- | --- | --- |
| `meal_logs` / `weight_logs` / `exercise_logs` | `client_id VARCHAR NOT NULL DEFAULT ''`、`updated_at DATETIME` | 部分唯一索引 `(user_id, client_id) WHERE client_id != ''` |
| `sync_docs`（新表） | `id, user_id, key(profile/goal), payload_json, updated_at` | 唯一索引 `(user_id, key)` |

**时序**：

```
App 数据层 repo（Local/Supabase）                   服务端 FastAPI + SQLite
  │ ① 读本地全量 + 墓碑（wm.agent.tombstones.v1）        │
  │ ② POST /api/sync {meals,weights,exercises,         │
  │      deleted[], profile, goal}                     │
  │ ──────────────────────────────────────────────────▶│ A 墓碑删除（同请求同 client_id 的 upsert 跳过）
  │                                                    │ B 按 (user_id, client_id) upsert
  │                                                    │ C sync_docs LWW（updatedAt 新者胜）
  │                                                    │ D 旧行回填 client_id
  │ ◀──────────────────────────────────────────────────│ E 返回合并后全量 meals/weights/exercises/profile/goal
  │ ③ 对齐本地：缺→insert(id=client_id)；变更→update；多余→remove
  │ ④ 清空墓碑
```

**角色分工**：
- 网页（`agent/static`）：`PUT /api/profile` 同步写 `sync_docs`（`_publish_profile_to_sync_docs`），网页建记录自动生成 `client_id`（`uuid4`）；网页汇总直接读 SQLite。
- 手机（`src/lib/agentDataSync.ts` + `AppProvider`）：触发点 = 登录/启动 attach、AppState 回到 active、写操作后 1.5s 防抖、设置页「立即同步」；`signOut/deleteAccount` 同时 `logoutAgentAccount`。失败不阻塞 UI，墓碑保留待下次。
- `agent.ts`：`getAgentAuth()` 提供 `{baseUrl, token}`；`loginAgentAccount` 存账号（AsyncStorage `wm.agent.account.v1`），`fetchAgentToken` 支持第 4 参数 `password`。

### 15.4 网页信息架构与前端实现（v1.5–v1.6）

```
site-nav（sticky：品牌 / 导航 / 连接状态 / 账号区 / 下载 App）
hero（紧凑标题 + 卖点）
app-shell（min-height:100vh，flex column）
  └─ workspace（grid 1fr 340px，flex:1；chat-panel 随视口撑满）
       ├─ chat：头部控制条 / messages / composer（快捷问 + 输入 + 图片/视频/麦克风/发送）
       └─ side：最近会话 / 今日汇总（能量/蛋白/餐/体重/步数/运动/小结）/ 今日记录（可增删）/ 历史报告
dashboard-section（#dashboard）：能量目标进度 + 体重 SVG 折线 + 7 日热量柱图 + 档案编辑 / 导出 CSV
kb-section（#knowledge）：检索框 + 标签 + 结果卡片（/api/knowledge/search）
features（6 卡）+ footer
```

- 认证弹窗（邮箱+密码 / 注册 / 访客 demo）与档案弹窗共用 `.modal` 组件；状态存 `localStorage wm.agent.auth.v1`；`api()` 自动带 Bearer 并对 401 调用 `clearAuthState()+openAuth`。
- 看板公式（`GET /api/dashboard`）：`BMR = 10·w + 6.25·h − 5·age + (5|−161)`（Mifflin-St Jeor）；`TDEE = BMR × 活动系数(1.2/1.375/1.55/1.725/1.9)`；`intake = TDEE − 400 | TDEE | TDEE + 300`（减脂/保持/增重），下限 1500/1200；蛋白 `1.6 g/kg`；体重完成度以 goal 文档 `startWeightKg` → 目标体重 → 最新体重计算；序列按本地日聚合。
- 会话列表：`GET /api/chat/sessions` 在 Python 聚合 `chat_logs`（session 计数、最大时间、最后一条摘要）。
- CSV：`GET /api/export.csv` 用标准库 `csv` 写四段（饮食/体重/运动/步数），UTF-8 BOM，`StreamingResponse`。
- 聊天富文本：`escHtml` 先转义再 `formatRich`（标题/列表/`**粗体**`/`` `code` ``）替换 `textContent` 写 `innerHTML`，防 XSS；流式 delta 阶段保持纯文本。
- 静态资源缓存：HTML 与 404 `Cache-Control: no-store`；CSS/JS 通过 `?v=` 版本参数防旧缓存（nginx `/agent/` 保留前缀代理）。

### 15.5 规格—实现一致性矩阵（v1.4–v1.6）

| 规格 | 实现位置 | 自动化验证 |
| --- | --- | --- |
| F-33/34/35 | `D://wm//src//lib//voice.ts` `coach.tsx` `android/.../VoiceModule.kt` | App `tsc` + 61 单测（含 agentSync）+ 包内 dex/字符串校验（真机手测待做） |
| F-36/37 | `app/main.py`（register/login/token） `app/security.py` | `test_accounts.py`（4） `test_auth_policy.py`（4） |
| F-38 | `app/main.py::sync_all` `D://wm//src//lib//agentDataSync.ts` | `test_cloud_sync.py`（2）；线上端到端冒烟 |
| F-39/41/42 | `agent/static/app.js`（submitMeal/submitWeight/deleteMeal/openProfileModal） `app/main.py::put_profile` | 线上冒烟；`test_dashboard.py` |
| F-40 | `agent/static/style.css`（`.app-shell/.workspace/.chat-panel`） | 无头浏览器截图（1440×900） |
| F-43/44 | `app/main.py::dashboard` `app.js::renderDashboard/renderWeightChart/renderKcalChart` | `test_dashboard.py` |
| F-45 | `app/main.py::knowledge_search` `app.js::searchKb` | `test_api.py` / `test_rag_eval.py` |
| F-46 | `app/main.py::chat_sessions` `app.js::loadSessions` | `test_dashboard.py` |
| F-47 | `app/main.py::export_csv` `app.js::exportCsv` | `test_dashboard.py` |
| F-48 | `app.js::formatRich/renderBotReply/addBubbleActions/addFollowups` | 线上无头浏览器无报错 + 人工验收 |

### 15.6 测试结果

- `pytest`：**74 passed**（14 个测试文件，见 `06-tdd.md`）。
- App：`tsc --noEmit` 0 错；`tsx --test` 4 套 **61 passed**。
- CI：`main` `a8e7280` 的 workflow 全部 success（`quality` / `build` / `agent-tests`）。
