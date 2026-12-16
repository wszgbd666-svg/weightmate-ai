# WeightMate AI Agent（Python + FastAPI）

健康管理智能体后端 + 演示前端。与官网/App 同一个 GitHub 仓库，独立进程、独立 SQLite 数据库。

- 线上演示：<https://app.zhinengzhuli.xyz/agent/>
- 接口文档（自动生成）：`/agent/docs`（FastAPI Swagger UI），`/agent/openapi.json`
- SDD 文档：`../docs/sdd/01-spec.md`、`02-design.md`、`03-tasks.md`、`04-product-analysis.md`

## 功能一览

| 能力 | 实现 |
| --- | --- |
| 大模型对话 + 流式响应 | DeepSeek（OpenAI 兼容），`POST /api/chat/stream`（SSE）与 `WS /ws/chat` |
| Function Calling | `log_meal` / `log_weight` / `today_summary` / `calculate_bmr` / `search_knowledge`（可选 `web_search`） |
| RAG | 自实现 TF-IDF（中文 2-gram）+ 余弦检索，知识库 `knowledge/*.md`（20 块），回答附来源 |
| 语音输入 | 浏览器 Web Speech API（`SpeechRecognition`，zh-CN） |
| 语音朗读 | 浏览器 `speechSynthesis`（可开关） |
| 图片识别 | 食物照片 → 菜品 / 热量 / 蛋白质·碳水·脂肪 / 置信度 / 建议 |
| 视频识别 | 浏览器 `<video>`+`<canvas>` 抽 3 个关键帧 → 视觉模型分析动作与场景 |
| 数据库 | SQLModel + SQLite：`users` `meal_logs` `weight_logs` `chat_logs` `daily_summaries` |
| 定时任务 | `scheduler.py` 每天 21:00 生成当日小结（`daily_summaries` 幂等） |
| 鉴权 | `POST /api/auth/token` 签发 HMAC-SHA256 Bearer token |
| 前端 | `static/` 单页：聊天、语音、上传、今日汇总侧栏、SSE/WS 切换 |

## 目录结构

```
agent/
├── app/
│   ├── main.py        FastAPI 入口与全部路由
│   ├── agent.py       工具规划循环 + 流式最终回答
│   ├── tools.py       工具 schema 与执行
│   ├── rag.py         TF-IDF 检索
│   ├── vision.py      多模态识别（食物 / 视频帧）
│   ├── llm.py         LLM 非流式 / 流式客户端
│   ├── models.py      SQLModel 表 + Pydantic 模型
│   ├── db.py          engine / session / demo 种子
│   ├── scheduler.py   每晚 21:00 小结
│   ├── security.py    HMAC Token
│   └── config.py      环境变量
├── knowledge/         营养 / 中医体质 / 养生功法（Markdown）
├── static/            index.html / app.js / style.css
├── tests/             test_api.py（pytest，离线）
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

未配置模型 Key 时仍可启动：`/api/health` 显示 `llm_configured=false`，对话走降级提示；`/api/knowledge/search`、CRUD 与测试不依赖模型。

## 环境变量（`.env`）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `LLM_BASE_URL` | `https://api.deepseek.com` | OpenAI 兼容接口地址 |
| `LLM_API_KEY` | 空 | 必填才能对话（**不入库**） |
| `LLM_MODEL` | `deepseek-chat` | 本次线上用 `deepseek-flash` |
| `VISION_BASE_URL` | `https://ark.cn-beijing.volces.com/api/v3` | 多模态接口 |
| `VISION_API_KEY` / `VISION_MODEL` | 空 | 食物/视频识别需要 |
| `DATABASE_URL` | `sqlite:///./agent.db` | SQLite 文件路径 |
| `APP_SECRET` | `change-me-in-production` | Token 签名密钥 |
| `TOKEN_TTL_SECONDS` | `604800` | Token 有效期（7 天） |
| `NIGHTLY_HOUR` / `NIGHTLY_MINUTE` | `21` / `0` | 每日小结时间（本地时间） |
| `SEARXNG_URL` | 空 | 配置后启用 `web_search` 工具 |
| `MAX_UPLOAD_MB` | `20` | 上传大小限制 |

## 测试

```bash
cd agent && pytest -q          # 8 passed
```

测试把 `LLM_API_KEY` 置空并使用独立 `tests/test_agent.db`，不访问外网。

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

部署后验证：

```bash
curl https://app.zhinengzhuli.xyz/agent/api/health
# {"status":"ok","llm_configured":true,"vision_configured":true,"knowledge_chunks":20,...}
```

## 演示步骤（约 2 分钟）

1. 打开 <https://app.zhinengzhuli.xyz/agent/>，右侧显示「今日汇总」；
2. 点「记录午饭」→ 看到 `🔧 记录饮食 ✓` 与逐字回答；
3. 点「体质与功法」→ 看到 `📚 知识库` 引用；
4. 点 🎤 语音提问；打开「语音播报」听朗读；
5. 点 📷 选一张食物照片 → 识别 → 「记录到今日饮食」→ 右侧刷新；
6. 点 🎬 选一段视频 → 自动抽 3 帧并输出分析；
7. 顶部「传输」切到 WebSocket 再问一次。

## 设计说明

- **时区**：数据库存 UTC（带时区），「今天」用本地日 → UTC 区间（`tools.day_bounds`）。
- **工具调用循环**：最多 4 轮规划；无工具调用后用 `stream=True` 输出最终答案；事件依次 `tool → citation → delta → done`。
- **降级**：任何 `LLMError` 都转成可读的 fallback 回复，演示不白屏。
- **安全**：密钥只存 `.env`；Token 用 HMAC；上传校验类型/大小；系统提示词与工具层双重限制医疗越界。
