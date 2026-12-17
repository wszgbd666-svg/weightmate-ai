# SDD 增量设计：账号体系、双向同步与健康看板（v1.5–v1.6）

## 1. 范围与验收

| 能力 | 验收标准（Given-When-Then） |
| --- | --- |
| 邮箱账号 | Given 未注册邮箱 When `POST /api/auth/register`（密码≥6）Then 201 返回 token/username/display_name，`users.password_hash` 为 `pbkdf2_sha256$…`；重复注册 409；错误密码登录 401；非法邮箱 422 |
| 网页/手机同账号 | Given 网页注册的邮箱 When 手机「我的 → 账号与云同步」输入同一邮箱密码 Then 登录成功并保存账号（AsyncStorage `wm.agent.account.v1`），步数上传到该账号 |
| 手机 ↔ 电脑同步 | Given 手机新增/修改/删除饮食、体重、运动，或修改档案/目标 When 触发同步（登录、前台、写操作 1.5s 后、手动「立即同步」）Then `POST /api/sync` 按 `client_id` 幂等合并、墓碑优先删除、文档按 `updatedAt` 后写覆盖；返回全量列表，App 对齐本地（增/改/删），网页端立即可见 |
| 网页 → 手机 | Given 网页新增饮食/体重/运动或修改档案目标 When 手机同步 Then 拉取到本地；`PUT /api/profile` 同步写 `sync_docs`（profile/goal），手机下次同步覆盖本地文档 |
| 数据看板 | Given 已设置性别/年龄/身高 When `GET /api/dashboard` Then 返回 BMR/TDEE/建议摄入（减脂-400、增重+300、下限 1500/1200）/蛋白目标（1.6 g/kg）、今日热量/蛋白/步数进度、体重目标进度、7 日序列、30 天体重序列；未设置档案时 `targets=null` |
| 最近会话 | Given 存在多轮对话 When `GET /api/chat/sessions` Then 按 session 聚合最近 20 个（条数/预览/时间），网页可切换、删除 |
| CSV 导出 | Given 已登录 When `GET /api/export.csv` Then 返回带 BOM 的 UTF-8 CSV（饮食/体重/运动/步数），`Content-Disposition: attachment` |
| 知识库检索 | Given 已登录 When `GET /api/knowledge/search?q=…` Then 返回 `hits[{source,title,score,snippet}]`，网页知识库区渲染卡片 |
| 聊天体验 | AI 回复渲染加粗/列表/代码；每条回复提供复制、再次朗读与 3 个追问建议 |

## 2. 数据模型变更（`app/models.py` / `app/migrate.py`）

- `users.password_hash VARCHAR NOT NULL DEFAULT ''`
- `meal_logs` / `weight_logs` / `exercise_logs` 新增 `client_id VARCHAR NOT NULL DEFAULT ''`、`updated_at DATETIME`
  - 部分唯一索引：`(user_id, client_id) WHERE client_id != ''`
- 新表 `sync_docs(id, user_id, key, payload_json, updated_at)`，唯一索引 `(user_id, key)`；`key ∈ {profile, goal}`
- 迁移全部为幂等 `ALTER TABLE ADD COLUMN` / `CREATE INDEX IF NOT EXISTS`，不删列不改名

## 3. 同步协议（`POST /api/sync`）

请求：`{ device, meals[], weights[], exercises[], deleted[{kind,client_id}], profile, goal }`

处理顺序：
1. 墓碑删除：按 `(user_id, client_id)` 删除，且同请求内同 `client_id` 的 upsert 被跳过（删除优先）
2. 按 `(user_id, client_id)` upsert（无则插入，有则覆盖字段；`updated_at=now`）
3. `sync_docs`：`incoming.updatedAt >= stored.updated_at` 时覆盖；`profile` 同步镜像 `user_profiles`（`_mirror_profile_doc`），`goal` 镜像目标字段
4. 旧数据回填 `client_id`（UUID4）
5. 返回合并后的全量 `meals/weights/exercises/profile/goal`（UTC ISO 时间）

App 端（`src/lib/agentDataSync.ts`）：
- 推送本地全部记录（`id` 即 `client_id`）+ 墓碑队列（`wm.agent.tombstones.v1`，删除时写入）+ 档案/目标文档
- 以服务端返回列表为准：缺则 `repo.insert`（指定 id）、字段不同则 `repo.update`、本地多出则 `repo.remove`
- 成功后清空墓碑；失败保留待下次重试

## 4. 网页结构（`agent/static`）

- 顶栏：品牌 / 导航 / 连接状态 / 账号区（登录注册或用户名+退出）/ 下载 App
- 首屏：紧凑 Hero + 全屏工作区（`.app-shell` 100vh；聊天 + 侧栏：最近会话、今日汇总含步数与运动、可编辑今日记录、历史报告）
- 下方：数据看板（#dashboard 三卡）、知识库检索（#knowledge）、核心能力（6 卡）、页脚
- 弹窗：登录/注册（邮箱+密码/访客）、档案与目标（7 字段）

## 5. 测试与提交

- 后端：`pytest` **74 passed**（`test_accounts.py`、`test_cloud_sync.py`、`test_dashboard.py` 等）
- App：`tsc --noEmit` 0 错误；`tsx --test` **61 passed**；APK 1.5.1 / versionCode 20
- 线上验证：注册→档案→记录→`/api/dashboard`（BMR 1669 / TDEE 2295 / 摄入 1895 / 蛋白 115 g / 步数 6789）→`/api/sync` 文档回显→CSV→知识库命中 3 条
