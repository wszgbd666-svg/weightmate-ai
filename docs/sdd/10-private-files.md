# 每位用户的私有资料上传与个性化回答（体检报告 / 术后康复计划）

| 项目 | 内容 |
| --- | --- |
| 版本 | v1.9（2026-12-23） |
| 入口 | 网页 `/agent/#files`「我的私有资料」区块（导航「我的资料」）；App v1.5.6「我的 → 我的私有资料」与 AI 教练入口（§9） |
| 数据表 | `user_documents`（`agent/app/models.py`） |
| 业务模块 | `agent/app/private_docs.py`、`agent/app/vision.py::ocr_image`、`agent/app/tools.py::_search_my_documents` |
| 接口 | `POST /api/files`、`GET /api/files`、`GET /api/files/{id}`、`DELETE /api/files/{id}`（全部需登录） |
| 智能体 | 工具 `search_my_documents` + 系统提示规则 + `memory.py` 上下文档清单 |
| 测试 | `agent/tests/test_private_files.py`（7 项；后端合计 **93 passed**） |

## 1. 目标

用户登录后上传**自己的**体检报告、化验单、术后康复计划、饮食/训练方案；资料按 `user_id` 严格隔离，其他账号无法列出、读取、删除或检索。对话中问「根据我上传的术后康复计划，接下来 3-4 周具体怎么做」时，智能体先调用 `search_my_documents` 检索本人资料原文，引用《文件名》并严格按资料里的阶段、剂量、禁忌回答，不编造数值、不替代医生医嘱。

## 2. 数据与隐私模型

`user_documents` 字段：

| 字段 | 说明 |
| --- | --- |
| `id` / `user_id` | 主键 / 归属用户（所有查询 `WHERE user_id = 当前登录用户`） |
| `title` | 资料名称（未填时取文件名去扩展名；最长 160） |
| `kind` | `report`（体检/医疗报告）/ `rehab`（术后康复）/ `diet`（饮食方案）/ `plan`（训练计划）/ `other`；`auto` 上传时按文件名、标题与前 600 字关键词推断 |
| `filename` / `mime` / `size_bytes` | 原始文件名、上传 MIME、字节数 |
| `text` / `text_chars` | 解析清洗后的纯文本（最多 120,000 字，超出截断并追加说明） |
| `chunks_json` / `chunks_count` | 分块数组（约 420 字/块、60 字重叠，优先按换行切，最多 160 块） |
| `created_at` / `updated_at` | UTC 时间 |

- **不保存、不公开原始二进制**：解析后只存文本与分块；上传文件不落到 `static/`，不存在公共 URL。
- 每用户最多 **20 份**；单份 **≤ 10MB**。
- 越权统一返回 `404`（不泄露资料是否存在）。

## 3. 接口

| 方法 | 路径 | 请求 | 响应 |
| --- | --- | --- | --- |
| GET | `/api/files` | Bearer | `{files:[元信息…], max:20, max_bytes:10485760}`，仅本人、新的在前 |
| POST | `/api/files` | multipart：`file`、`title`（可选）、`kind`（`auto` 或 5 类之一） | `201 {ok:true, file:{…}}`；空文件 400、超限 413、类型不支持 415、无有效文字 422、超 20 份 400、类型非法 422 |
| GET | `/api/files/{id}` | Bearer | 元信息 + `text`；非本人/不存在 404 |
| DELETE | `/api/files/{id}` | Bearer | `{ok:true,id}`；非本人/不存在 404 |

支持格式与解析方式：

| 格式 | 实现 | 失败提示 |
| --- | --- | --- |
| `txt / md / markdown / csv / json` | UTF-8(sig) → UTF-16 → GB18030 解码 | 文本过短 → 422 |
| `pdf` | `pypdf` 每页 `extract_text()`（最多 80 页）；加密 PDF 尝试空密码后报 422 | 扫描版无文字 → 422，提示改传页面图片做 OCR |
| `docx` | `zipfile` 读 `word/document.xml`，按 `w:p` 段落拼接 `w:t`（含表格文字） | 非 docx/损坏 → 422 |
| `jpg / jpeg / png / webp` | 视觉模型 `ocr_image()`（方舟多模态 `input_audio` 同系列视觉通道，`OCR_PROMPT` 要求保留标题/数值/单位、表格用 `|` 分列、看不清标 `[看不清]`、不编造） | 视觉未配置 503；模型失败 502 |

清洗：统一换行、去 NUL、去行尾空格、合并 3 个以上空行；文本清洗后不足 8 字视为未提取到有效文字。

## 4. 智能体接入

### 4.1 工具 `search_my_documents`

- 参数：`query`（1–200 字）、`k`（1–6，默认 4）。
- 实现：`private_docs.search_user_docs(session, user_id, query, k)`，只读取 `user_id` 本人资料；对每个文档的分块做关键词 + 中文 2-gram 评分（ASCII 词 ≥2 字符、CJK 连续串切 bigram，命中整句额外加权），合并排序取前 k。
- 返回：`{ok, query, total_docs, hits:[{doc_id,title,kind,kind_label,filename,chunk_index,score,text}], note?, safety?}`。
  - 无资料：`note` 提示用户尚未上传，可引导到「我的私有资料」；
  - 无命中：`note` 要求不得编造，说明资料未提及；
  - 命中 `rehab`：`safety` 要求严格按资料给步骤/限制，异常疼痛、肿胀、发热、伤口问题建议联系主诊医生或康复师。
- 非写工具，直接执行；注册于 `_TOOLS` 与 `TOOL_SCHEMAS`，前端 `TOOL_LABEL.search_my_documents = 检索我的资料`。

### 4.2 提示词与上下文

- `agent.py::SYSTEM_PROMPT` 新增「用户私有资料（体检报告 / 术后康复计划等）」：提及「我的报告 / 术后康复 / 根据我上传的资料 / 下一步怎么做」时必须先检索；回答注明《文件名》与原话/数值；不编造、不替代医嘱；资料冲突以更近期报告与主诊医生为准。
- `memory.py::context_block`：把该用户最近 10 份资料的「《标题》[类型] 字数/段数（原文件名）」附加到系统上下文，并提醒调用 `search_my_documents` 查原文；**别人的资料不会出现在上下文里**。

## 5. 网页交互（`/agent/#files`）

- 新增「我的私有资料」区块（导航「我的资料」）：上传栏（选择文件 → 类型下拉：自动识别 / 体检报告 / 术后康复 / 饮食方案 / 训练计划 / 其他 → 可选资料名称 → 上传并解析（绿色按钮）），右上角显示 `已用 / 20 份`。
- 未登录：提示「登录后可上传并查看你的私有资料」，点击选择/上传会拉起登录弹窗。
- 上传后：显示解析结果（类型、字数、段数、文件名），卡片列出标题、类型标签、大小、日期、原文件名字数段数；提供「查看原文」（复用阅读弹窗显示纯文本）与「删除」（确认后删除并刷新）。
- 对话快捷芯片新增「按我的资料」：`根据我上传的私有资料，给我下一步建议`。
- 资源版本 `?v=20261223a`；样式 `.files-section / .file-upload-bar / .files-grid / .file-card / .file-text`。

## 6. 测试与线上验证

自动化（`agent/tests/test_private_files.py`，7 项）：

1. 未登录访问列表/上传/详情/删除均 401；
2. 上传文本资料（自动识别 `rehab`）、列表、查看原文、另一账号列表为空且读/删 404、本人删除后 404；
3. 校验错误：不支持类型 415、空文件 400、文字过短 422、非法 kind 422、显式 kind/title 生效；
4. docx 解析（真实 `zipfile` 构造 `word/document.xml`）+ 图片 OCR（替换 `_ocr_image` 返回识别文本）→ 分类 `rehab` / `report`；
5. PDF 解析（伪装 `pypdf.PdfReader` 两页文本）→ 文本与分类正确；
6. 10MB 超限 413、分块、查询分词与命中排序；
7. 工具隔离：A 的资料可被 A 的 `search_my_documents` 检索、`safety` 出现；B 的上下文不出现 A 的标题、检索结果为空并带引导；`TOOL_SCHEMAS` 与 `SYSTEM_PROMPT` 含工具名。

线上实测（2026-12-23，`https://app.zhinengzhuli.xyz/agent`）：

- 注册两个临时账号 A/B：A 上传《膝关节镜术后康复计划》（`rehab`），B 列表为空、`GET/DELETE` A 的资料均 404；B 上传《2026 体检报告》后 A 列表仍只有自己的 1 份。
- A 问「根据我上传的术后康复计划，接下来 3-4 周具体怎么做？分几步？」：`tool_calls` 含 `search_my_documents`；回答引用《膝关节镜术后康复计划（主诊医生版）》，给出第 3-4 周直腿抬高（每天 2 组×10 次）与步行（10 分钟×2 次、必须佩戴支具），并补充禁忌、第 5-8 周衔接与肿胀/疼痛处理提醒，明确「以上是资料原文，不替代医生面诊意见」。
- 真实 PDF（1,350 B，中文体检报告）上传 → 201，`text` 完整提取血糖/胆固醇/建议；真实 PNG（34KB 康复卡片）→ OCR 提取 4 行文字并按 `rehab` 分类；随后均删除。
- 浏览器（Edge + Playwright）：登录新账号 → `#files` 显示 `0 / 20 份` → 选文件/标题上传 → 提示解析成功、卡片出现 →「查看原文」弹窗显示原文 → `Esc` 关闭 → 删除确认后卡片与计数归零；无 JS 报错。

## 7. 部署

- 服务器 venv 新增 `pypdf>=4.0.0`（`requirements.txt` 同步）；旧库启动时 `SQLModel.metadata.create_all` 自动建 `user_documents`。
- 备份：`/root/bak/weightmate-agent-private-files-20261223-0900.tar.gz`（改动前 `app/`、`static/`、`requirements.txt`）。
- 部署文件：`app/{main,models,tools,memory,agent,vision,private_docs}.py`、`static/{index.html,style.css,app.js}`、`requirements.txt`；`systemctl restart weightmate-agent`。

## 8. 已知边界

- 扫描版 PDF（只有图片）不做逐页 OCR，提示改为上传页面图片；
- 未保存原始文件二进制（只保留解析文本）；如需下载原件可后续扩展对象存储；
- 每个账号上限 20 份 / 单份 10MB，文本 12 万字、最多 160 块（超出截断）；
- 检索为关键词 + 中文 bigram 评分（与知识库 RAG 一致，无向量库）；资料冲突与医疗判断仍以医生意见为准。

## 9. App 端同步（v1.5.6 / versionCode 25）

网页端私有资料功能同步到手机 App（`D:/wm` 独立工程，源码同步进 `apps/mobile`）：

- **入口**：我的 →「我的私有资料」卡片（`app/(tabs)/profile.tsx`）→ 新页面 `app/my-files.tsx`；AI 教练页标题下方新增入口芯片（未上传显示「上传体检报告 / 康复计划…」，已上传显示「已上传 N 份私有资料 · 点击管理」）。
- **客户端模块**：
  - `src/lib/myDocs.ts`（纯函数）：`PRIVATE_DOC_KINDS`（auto + 5 类）、`fmtBytes`、`guessMimeType`、`validatePickedDoc`（10MB 预检）、`buildPrivateDocsDigest`（教练摘要：最多 4 份、每份 1200 字、总 4000 字，压缩空白、只保留标题/类型/摘要）。
  - `src/lib/privateDocs.ts`：复用账号登录态（`loadAgentAccount` + `getAgentAuth`）调用 `/api/files`；`listMyDocs` / `uploadMyDoc`（FormData：file+title+kind，超时 120s）/ `getMyDoc` / `deleteMyDoc`；`loadMyDocsSummary`（教练页计数）；`loadPrivateDocsForCoach`（摘要缓存 90s，失败静默）。
- **上传**：`expo-document-picker` 选 PDF / DOC / DOCX / TXT / MD / CSV / JSON / 图片；「拍照 / 相册」用 `expo-image-picker` + `expo-image-manipulator`（缩到 1600px JPEG 0.85）；可选标题、类型芯片（自动识别 / 体检报告 / 术后康复 / 饮食方案 / 训练计划 / 其他资料）；上传中禁用按钮并提示「解析中…」；成功后提示字数/段数并回到列表，失败显示服务端 `detail`。
- **列表 / 原文 / 删除**：卡片显示类型标签、大小、上传日期、标题、原文件名与 `字数 / 段数`；「查看原文」底部弹窗 `Modal` 展示解析文本（可选中复制）；「删除」二次确认后调用 `DELETE` 并刷新；下拉刷新；未登录或登录失效显示引导去「我的 → 账号与云同步」。
- **App 教练引用**：`CoachContext` 增加可选 `privateDocs` / `privateDocsNote`；发消息时若隐私开关「AI 数据共享」开启且账号已登录，附加 `loadPrivateDocsForCoach()` 结果（关闭共享则完全不上传，摘要只含标题、类型、文本节选，不含文件路径/ID）；`supabase/functions/ai-chat` 将 `context` 整体序列化为 `USER_DATA_JSON`，模型据此引用并注明《标题》。
- **测试**：`src/lib/__tests__/myDocs.test.ts`（8 项：字节格式化、MIME 推断、10MB 校验、摘要长度/上限/空白处理）；App 单元测试合计 **72 passed**；`tsc --noEmit` 0 错误；`eslint .` 0 error（2 个既有 hook 依赖 warning）。
- **线上契约验证**（`demo-recording/test_private_app_online.py`，2026-12-23）：注册临时账号 → 未登录 `GET /api/files` 401 → 按 App 的 multipart（`file` + `title` + `kind=report`）上传 TXT 201（类型识别为「体检 / 医疗报告」，51 字）→ 列表 1 份 / max 20 → 详情含原文 → 删除后列表为空。
- **APK**：版本 1.5.6 / versionCode 25（新增原生依赖 `expo-document-picker ~13.0.3`，需重装 APK）；`app.json`、`android/app/build.gradle` 同步升级。`./gradlew assembleRelease` 构建成功（3m38s），产物 88,336,697 B、md5 `bab9b258382ec09d0435036bb56a8d28`；`aapt2 dump badging` = `versionCode='25' versionName='1.5.6'`；`apksigner` 证书指纹 `fac61745…` 与 1.5.5 一致（可覆盖安装）；`classes3.dex` 含 `expo/modules/documentpicker/DocumentPickerModule`，`assets/index.android.bundle` 含「我的私有资料」「上传并解析」「/api/files」「privateDocs」。
- **发布**：旧包备份 `/root/bak/weightmate-1.5.5.apk`；新包已覆盖 `/var/www/downloads/weightmate.apk`（`Content-Length: 88336697` 校验一致）并同步仓库根 `weightmate-latest.apk`；安装地址不变：`https://app.zhinengzhuli.xyz/downloads/weightmate.apk`。
