# WeightMate AI Agent（Python + FastAPI）

健康管理智能体后端 + 演示前端。与官网/App 同一个 GitHub 仓库，独立进程、独立 SQLite 数据库。

- 线上演示：<https://app.zhinengzhuli.xyz/agent/>
- 接口文档（自动生成）：`/agent/docs`（FastAPI Swagger UI），`/agent/openapi.json`
- SDD 文档：`../docs/sdd/01-spec.md`、`02-design.md`、`03-tasks.md`、`04-product-analysis.md`

## 功能一览（v1.6）

| 能力 | 实现 |
| --- | --- |
| 大模型对话 + 流式响应 | DeepSeek（OpenAI 兼容），`POST /api/chat/stream`（SSE）与 `WS /ws/chat` |
| Function Calling（14 个工具） | 记录类：`log_meal` `log_weight` `add_exercise_record` `update_user_profile` `remember_preference`；查询类：`today_summary` `get_user_profile` `get_weight_history` `get_meal_history` `analyze_daily_calories` `get_step_count` `generate_daily_summary` `calculate_bmr` `search_knowledge`（+ 可选 `web_search`） |
| 写操作确认 | 记录类工具不会直接写库：先生成 5 分钟有效的 HMAC 确认令牌并推送 `confirm` 事件，前端展示确认卡片，用户点「确认」后由 `POST /api/chat/confirm` 执行；取消不写库；同一令牌重放会去重 |
| 参数校验 | 每个工具有 Pydantic 参数模型（热量 0–5000、体重 20–400、身高 100–250、年龄 10–120、时长 1–600 …）；非法参数返回 `{ok:false, error_code:"invalid_arguments", error, hint}`，不会写库 |
| 幂等 | 10 分钟内同一天重复提交相同饮食/体重/运动 → 返回已有记录（`deduplicated:true`） |
| 服务端记忆 | `chat_logs` 按 `session_id` 存取，最近 8 轮自动进入上下文；`user_profiles` + `user_memories`（只存用户确认过的偏好）注入系统提示词 |
| RAG | 自实现 TF-IDF（中文 2-gram 去停用词 + 标题加权 + 同义词扩展 + 最低分阈值 0.08），知识库 6 类 39 块，回答附来源；低置信度返回 `low_confidence:true`，提示模型不得编造来源 |
| 语音输入 / 朗读 | 完整链路：状态机（聆听中/自动发送/失败提示按 `not-allowed` `no-speech` `audio-capture` `network` 等映射中文提示）+ `speechSynthesis` 朗读 + 「停止朗读」按钮 + 「识别后自动发送」开关（可关） |
| 图片识别 | 上传前校验类型与大小 → 菜品 / 热量 / 蛋白质·碳水·脂肪 / 置信度 / 建议 → **可编辑表单**（名称/热量/三大营养素/餐次）→ 标注「AI 估算，仅供参考」→ 确认保存（`source=vision`）或放弃 |
| 视频识别 | 前端校验类型/≤50MB/≤120 秒 → 抽 4 帧 → 视觉模型返回**结构化 JSON**（summary / activity{is_exercise,name,confidence} / issues / suggestions）→ 置信度 <0.3 或无法确认时显示「无法确认」不编造动作；可「记为运动」写入 `exercise_logs`（消耗按公式估算）；附免责声明 |
| 每日报告 | `generate_daily_summary` 工具与 `PUT /api/reports/daily/{day}`：饮食、运动、步数、体重、目标完成度、缺失项、次日建议（模板化，基于真实数据）；每天 21:00 由 `scheduler.py` 生成，启动时补跑漏掉的当天报告 |
| 语音转写（v1.5.2） | `POST /api/asr`：接收手机录制的 16 kHz 单声道 WAV（≤5MB），复用方舟多模态模型 `input_audio` 转写，返回 `{text, chars}`；按 IP 限流 30 次/10 分钟，开放给 App 语音输入，不依赖 Google 语音服务 |
| 手机 ↔ 电脑双向同步（v1.5.1） | `POST /api/sync`：手机 App 以记录 UUID 作为 `client_id` 推送 饮食(`meal_logs`) / 体重(`weight_logs`) / 运动(`exercise_logs`)、删除墓碑、`profile`/`goal` 文档；服务端按 `(user_id, client_id)` 幂等 upsert（墓碑优先）、旧数据自动补 `client_id`、文档按 `updatedAt` LWW；返回合并后的全量列表，App 逐条对齐本地（新增/更新/删除），网页端实时可见；步数继续走 `PUT /api/steps`。网页新建记录同样生成 `client_id`，App 拉取后不重复 |
| App 同步 | 可选：配置 `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_USER_MAP` 后，智能体确认写入的饮食/体重/运动/资料/目标会以 `service_role` 镜像到 App 的 Supabase 表（`food_records` `weight_records` `exercise_records` `user_profiles` `health_goals`），失败只记日志不影响主流程；未配置时完全关闭 |
| 数据库 | SQLModel + SQLite：`users` `user_profiles` `meal_logs` `weight_logs` `exercise_logs` `step_logs` `chat_logs` `chat_sessions` `user_memories` `daily_summaries` `sync_docs`；`meal_logs`/`weight_logs`/`exercise_logs` 含 `client_id`、`updated_at`；`app/migrate.py` 对旧库做幂等增量迁移（只加列/加表/加索引） |
| 鉴权与账号（v1.5） | `POST /api/auth/register`（用户名 3–20 位字母数字下划线、密码≥6）与 `POST /api/auth/login` 签发 HMAC-SHA256 Bearer token，密码以 PBKDF2-SHA256 加盐存储（`users.password_hash`）；`POST /api/auth/token` 兼容旧流程：注册用户须带密码，`demo` 为免密访客账号，`USER_PASSWORDS` 仍可配静态账号，`ALLOW_FREE_SIGNUP=1` 仅本地/测试用。除 `/api/health`、`/api/auth/*`、`/`、`/static/*` 外均需 Bearer |
| 数据看板（v1.6） | `GET /api/dashboard`：按档案（性别/年龄/身高/活动量/目标类型）用 Mifflin-St Jeor 计算 BMR、TDEE、每日建议摄入（减脂 -400、增重 +300、下限 1500/1200）与蛋白目标（1.6 g/kg）；今日已摄入/剩余热量、蛋白与步数进度、体重目标完成度（需 goal 文档的起始体重）；近 7 天热量/蛋白/步数序列与近 30 天体重序列（全部来自真实记录，无数据时返回空数组） |
| 档案与目标（v1.6） | `PUT /api/profile` 保存后除镜像 Supabase 外，还会写入 `sync_docs` 的 `profile`/`goal` 文档，手机 App 下次同步即可拉取网页改过的身高/活动量/目标体重 |
| 会话列表（v1.6） | `GET /api/chat/sessions` 按 `session_id` 聚合最近 20 个会话（条数、最近消息摘要、时间），网页侧栏可切换/删除历史会话 |
| 数据导出（v1.6） | `GET /api/export.csv` 输出带 BOM 的 UTF-8 CSV（饮食/体重/运动/每日步数四段），网页「导出 CSV」按钮下载 |
| 规范文档在线读（v1.8） | `GET /api/docs` / `GET /api/docs/{slug}`：从 `docs/` 白名单读取 SDD / TDD / 产品分析 / 演示脚本 / 讲稿提纲等 11 篇 Markdown（无需登录、只读、防目录穿越）；网页 `#docs` 区块卡片列表 + 弹窗内渲染标题/表格/代码块/列表，配「在 GitHub 查看」外链 |
| 私有资料上传（v1.9） | `POST/GET/DELETE /api/files`：登录用户上传体检报告 / 术后康复计划等（PDF、docx、图片 OCR、txt/md/csv/json，≤10MB，每用户 ≤20 份）；解析为文本+分块存 `user_documents`，按 `user_id` 隔离（列表/详情/删除/检索均不可越权）；智能体工具 `search_my_documents` 检索本人资料并按《文件名》作答，系统提示与上下文注入私有资料规则；网页 `#files`「我的私有资料」上传/列表/查看原文/删除 |
| 异常处理 | 统一 422/500 JSON；SSE 生成器异常发 `event: error`；工具异常不泄漏内部信息；WebSocket 单轮失败不断开 |
| 前端 | `static/` 单页：邮箱注册/登录/访客弹窗、聊天（SSE/WS，Markdown 加粗/列表/代码渲染、复制、再次朗读、追问建议芯片）、确认卡片、工具 ✗/✓ 标识、语音/TTS 控制、可编辑图片卡片、视频报告卡片、侧栏最近会话/今日汇总（含今日运动、今日步数）/可编辑记录（添加/删除饮食、记录体重）/历史报告；下方健康数据看板（目标进度条、体重 SVG 曲线、7 日热量柱图）、档案与目标弹窗、养生知识库检索（TF-IDF 命中卡片）、CSV 导出；`app-shell` 全屏布局 |

## 目录结构

```
agent/
├── app/
│   ├── main.py        FastAPI 入口与全部路由
│   ├── agent.py       工具规划循环（流式事件、确认令牌）+ 流式最终回答
│   ├── tools.py       14 个工具的 schema、Pydantic 参数模型、执行器、幂等、预览文案
│   ├── analysis.py    体重/摄入/运动汇总与每日报告（纯真实数据）
│   ├── memory.py      会话历史、上下文块、长期记忆
│   ├── rag.py         TF-IDF 检索（阈值 / 标题加权 / 同义词 / 低置信）
│   ├── vision.py      多模态识别（食物 / 视频帧）
│   ├── llm.py         LLM 非流式 / 流式客户端
│   ├── models.py      SQLModel 表 + Pydantic 模型
│   ├── migrate.py     旧库幂等增量迁移
│   ├── db.py          engine / session / demo 种子
│   ├── scheduler.py   每晚 21:00 每日报告 + 启动补跑
│   ├── security.py    HMAC Bearer Token 与确认令牌
│   └── config.py      环境变量
├── knowledge/         营养 / 中医体质 / 养生功法 / 运动 / 日常管理 / 安全边界（39 块）
├── static/            index.html / app.js / style.css
├── tests/             47 个离线测试（pytest）
├── deploy/            systemd 与 nginx 配置样例
├── requirements.txt
└── .env.example
```

## 本地运行

```bash
cd agent
python3 -m venv venv && . venv/bin/activate      # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                             # 填入 LLM_API_KEY 等
uvicorn app.main:app --reload --port 8003
# 打开 http://127.0.0.1:8003/
```

未配置模型 Key 时仍可启动：`/api/health` 显示 `llm_configured=false`，对话走降级提示；`/api/knowledge/search`、CRUD、工具函数与测试不依赖模型。

## 环境变量（`.env`）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `LLM_BASE_URL` | `https://api.deepseek.com` | OpenAI 兼容接口地址 |
| `LLM_API_KEY` | 空 | 必填才能对话（**不入库**） |
| `LLM_MODEL` | `deepseek-chat` | 本次线上用 `deepseek-flash` |
| `VISION_BASE_URL` | `https://ark.cn-beijing.volces.com/api/v3` | 多模态接口 |
| `VISION_API_KEY` / `VISION_MODEL` | 空 | 食物/视频识别需要 |
| `DATABASE_URL` | `sqlite:///./agent.db` | SQLite 文件路径 |
| `APP_SECRET` | `change-me-in-production` | Token 与确认令牌签名密钥 |
| `USER_PASSWORDS` | 空 | 非 demo 用户名的口令表，JSON `{"alice":"pwd"}` 或 `alice=pwd,bob=pwd2` |
| `ALLOW_FREE_SIGNUP` | `0` | 设为 `1` 时任意用户名免密签发（仅本地/离线测试，生产不要开） |
| `TOKEN_TTL_SECONDS` | `604800` | Token 有效期（7 天） |
| `NIGHTLY_HOUR` / `NIGHTLY_MINUTE` | `21` / `0` | 每日报告时间（本地时间） |
| `SEARXNG_URL` | 空 | 配置后启用 `web_search` 工具 |
| `MAX_UPLOAD_MB` | `20` | 上传大小限制 |
| `ROOT_PATH` | 空 | 子路径部署（如 `/agent`）时设置 |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_USER_MAP` | 空 | 可选：把智能体写入镜像到 App 的 Supabase；`SUPABASE_USER_MAP` 例 `{"demo":"<auth用户UUID>"}` |

## 主要接口（v1.1 新增/变更）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/chat/stream`、`/api/chat`、WS `/ws/chat` | 请求体新增 `session_id`（默认 `default`）；事件新增 `confirm`，`tool` 事件带 `ok` 与 `result` |
| POST | `/api/chat/confirm` | `{token, approve}`：执行/取消挂起的写操作（仅令牌所属用户，403/400 拦截） |
| GET/DELETE | `/api/chat/history?session_id=` | 读取/清空服务端会话历史 |
| GET/PUT | `/api/profile` | 用户资料（性别/年龄/身高/活动量/目标体重/目标类型/每周速度/时区） |
| PATCH/DELETE | `/api/logs/meals/{id}`、`/api/logs/weights/{id}` | 修改/删除记录（越权 404） |
| GET/POST/DELETE | `/api/logs/exercises` | 运动记录（不给消耗则 MET 公式估算并标注 `kcal_estimated`） |
| GET/PUT | `/api/steps` | 步数读写（`/api/steps?day=YYYY-MM-DD`） |
| GET | `/api/reports/daily?days=7`、`/api/reports/daily/{day}` | 历史每日报告 / 指定日期报告（未生成时即时计算不落库） |
| PUT | `/api/reports/daily/{day}` | 生成并保存某天报告（未来日期 422） |
| GET/POST/DELETE | `/api/memories` | 长期偏好（仅存用户明确确认的内容） |
| GET | `/api/knowledge/search?q=&k=` | **v1.1 起需要 Bearer**；返回 `hits` 与 `low_confidence` |
| POST | `/api/summary/run` | **只生成当前用户**当天的报告（不再遍历全员） |

## 测试

```bash
cd agent && pytest -q          # 66 passed
```

测试把 `LLM_API_KEY` 置空并使用独立 `tests/test_agent.db`，不访问外网（Supabase 镜像用 `httpx.MockTransport`，视觉模型用 mock）。覆盖：健康检查/鉴权/越权、饮食与体重 CRUD（含 PATCH/DELETE）、14 个工具的校验-执行-幂等、脚本化假 LLM 下的工具循环（实时事件顺序、确认/取消/重放、无效参数、异常降级、SSE error、WebSocket）、服务端记忆与会话隔离、每日报告与 `/api/summary/run` 作用域、旧库原地迁移、RAG 18 条查询回归、Supabase 镜像字段映射/去重不镜像/失败吞掉、视频结构化解析与低置信降级、token 签发策略（demo 免密 / 口令 / 403 / 422）、SQLite 在线备份与保留轮换。

## 部署（生产）

服务器目录 `/opt/weightmate-agent`，systemd 服务 + nginx 子路径 `/agent/`：

```bash
# 服务器上
python3 -m venv /opt/weightmate-agent/venv
/opt/weightmate-agent/venv/bin/pip install -i https://pypi.tuna.tsinghua.edu.cn/simple -r requirements.txt
# 写 /opt/weightmate-agent/.env（chmod 600）
cp deploy/weightmate-agent.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now weightmate-agent
# nginx：把 deploy/nginx-agent.conf 的 location 段加入 app.zhinengzhuli.xyz 的 443 server 块
nginx -t && systemctl reload nginx
```

升级到 v1.1 时直接替换 `app/`、`static/`、`knowledge/` 后重启：`init_db()` 会先 `create_all` 再执行增量迁移（只加列/表/索引，不删除旧数据），随后检查是否需要补跑当天报告。**首次上线前请先备份 `agent.db`**。

部署后验证：

```bash
curl https://app.zhinengzhuli.xyz/agent/api/health
# {"status":"ok","llm_configured":true,"vision_configured":true,"knowledge_chunks":39,"model":"deepseek-flash","version":"1.2.0"}
```

## 备份与恢复

```bash
# 服务器上（在线备份，无需停服；默认保留最近 7 份到 ./backups）
cd /opt/weightmate-agent && ./venv/bin/python scripts/backup_db.py --db agent.db --out-dir backups --keep 7
# 恢复：先停服务，再用备份覆盖 agent.db，再启动
systemctl stop weightmate-agent && cp backups/agent-YYYYmmdd-HHMMSS.db agent.db && systemctl start weightmate-agent
```

CI：`.github/workflows/ci.yml` 的 `agent-tests` job 会在 Ubuntu 上安装依赖并运行 `python -m pytest -q` 与 `compileall`（离线，不需要任何模型 Key）。

## 演示步骤（约 2 分钟）

1. 打开 <https://app.zhinengzhuli.xyz/agent/>，右侧显示「今日汇总」；
2. 点「记录午饭」→ 看到 `🔧 记录饮食 ✓` / 确认卡片 → 点「确认」→ 侧栏刷新；再点一次「取消」演示不写入；
3. 输入「我最近一周体重下降了吗」→ 看到 `🔧 体重趋势 ✓` 与真实记录计算的变化量；
4. 点「体质与功法」→ 看到 `📚 知识库` 引用与来源；
5. 点 🎤 语音提问；打开「语音播报」听朗读；
6. 点 📷 选一张食物照片 → 识别 → 「记录到今日饮食」；
7. 点 🎬 选一段视频 → 自动抽 3 帧并输出分析；
8. 顶部「传输」切到 WebSocket 再问一次。

## 设计说明

- **时区**：数据库存 UTC（带时区）；「今天」按用户资料里的 `timezone`（默认 `Asia/Shanghai`）换算成 UTC 区间（`tools.day_bounds`）。
- **工具调用循环**：最多 4 轮非流式规划；每轮工具执行完立刻推送事件；无工具调用后用 `stream=True` 输出最终答案；事件顺序 `tool*/confirm*/citation* → delta* → done`。
- **确认令牌**：`c.<base64url(payload)>.<hmac>`，payload 含 `u`(用户 id)/`n`(工具名)/`a`(参数)/`exp`(5 分钟)，与 Bearer token 使用不同签名域，不能互换。
- **降级**：任何 `LLMError` 或未预期异常都转成可读的 fallback 回复并结束流，演示不白屏。
- **安全**：密钥只存 `.env`；参数校验失败不写库；工具异常不把内部堆栈/原文透给模型；越权访问返回 404/403；系统提示词与工具层双重限制医疗越界。
