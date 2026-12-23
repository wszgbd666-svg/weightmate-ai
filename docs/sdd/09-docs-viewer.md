# 规范文档在线浏览（SDD / TDD 文档中心）

| 项目 | 内容 |
| --- | --- |
| 版本 | v1.8（2026-12-22） |
| 入口 | 网页智能体 `/agent/` 的「规范文档」区块（导航 `规范文档` / `#docs`） |
| 后端 | `agent/app/main.py`：`GET /api/docs`、`GET /api/docs/{slug}` |
| 文档源 | 仓库 `docs/`（生产机 `/opt/weightmate-agent/docs/`），直接读取 Markdown 原文 |
| 测试 | `agent/tests/test_docs.py`（4 项，后端合计 86 passed） |

## 1. 目的

把 SDD / TDD / 双创 / 评分自查 / 演示脚本等规范文档放到**线上智能体页面**，评审或用户无需进 GitHub 也能直接读到与仓库一致的原文；同时接口保持白名单与只读，不暴露仓库其它文件。

## 2. 后端接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/docs` | 返回当前 docs 目录中存在（`is_file()`）的文档元信息：`slug / title / group / summary / bytes / updated_at`；目录未配置时返回 `{"docs": []}` |
| GET | `/api/docs/{slug}` | 返回单篇文档：上述元信息 + `markdown`（UTF-8 原文）；slug 不在白名单 404，文件缺失 404 |

- **白名单**：`_DOCS_CATALOG` 固定列出 `slug → 相对路径`，不使用任何用户输入拼路径；解析后再 `relative_to(root)` 二次校验，杜绝路径穿越。
- **目录解析** `_docs_dir()`：优先 `DOCS_DIR` 环境变量 → `agent/../docs`（部署机 `/opt/weightmate-agent/docs`）→ `repo/docs`（本地仓库）。
- **无需登录**：文档本身就是公开仓库内容；接口只读、无写入能力。图片与附件不通过该接口暴露。
- 收录文档（12 篇）：`01-spec`、`02-design`、`03-tasks`、`04-product-analysis`、`05-accounts-sync-dashboard`、`06-tdd`、`07-rubric-selfcheck`、`08-voice-asr-reminders`、`demo-2min-script`、`ppt-outline`、`09-docs-viewer`、`10-private-files`。

## 3. 前端交互

- `/agent/` 在「知识库」区之后新增 `#docs` 区块：标题「SDD / TDD 文档在线读」，卡片网格展示 分组 / 标题 / 简介 / 大小，右侧「在 GitHub 查看」外链。
- 点击卡片打开 `#docs-modal` 阅读弹窗：标题、摘要、更新时间、大小，正文由 `renderMarkdown()` 在浏览器渲染（标题 / 段落 / 列表 / 引用 / 代码块 / 表格 / 行内加粗与代码 / 链接）；所有文本先 `escHtml` 再渲染，避免 XSS。
- 关闭：右上角按钮、点击遮罩、`Esc`；加载失败给出错误文案，不影响页面其它功能。
- 样式：`agent/static/style.css` 的 `.docs-section / .docs-grid / .doc-card / .modal-doc / .doc-body`，响应式 3 列 → 2 列 → 1 列。
- 资源版本：`index.html` 引用 `style.css?v=20261222a`、`app.js?v=20261222a`。

## 4. 部署

- 仓库：`docs/sdd/*.md`、`docs/demo-2min-script.md`、`docs/ppt/outline.md`。
- 服务器：同步到 `/opt/weightmate-agent/docs/{sdd/,ppt/}`，`systemctl restart weightmate-agent`。
- 备份：`/root/bak/weightmate-agent-docs-feature-20261222-1445.tar.gz`（改动前 `app/main.py` + `static`）。

## 5. 验收

- `pytest`：`test_docs.py` 4 项（列表公开且完整、逐篇可读且为 Markdown、TDD 内容与未知 slug 404、目录缺失降级），全量 **86 passed**。
- 线上：`GET /agent/api/docs` 返回 12 篇；`GET /agent/api/docs/06-tdd` 200；未知 slug 404。
- 浏览器（Edge + Playwright）：登录演示账号后 `/agent/` 文档区渲染 12 张卡片；点开「TDD 测试驱动开发与测试报告」弹窗渲染 5 张表 / 7 个二级标题 / 3 个代码块；`Esc` 关闭；切到 `01-spec` 渲染 13 张表；无 JS 报错。
