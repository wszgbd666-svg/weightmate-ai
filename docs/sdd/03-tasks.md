# WeightMate AI 智能体 · 任务拆解与实施跟踪

| 项目 | 内容 |
| --- | --- |
| 文档版本 | v1.0（2026-12-16） |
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
