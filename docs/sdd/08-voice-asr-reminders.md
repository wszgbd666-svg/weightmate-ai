# SDD 增量设计：手机语音输入（服务端 ASR）与原生本地提醒（v1.5.2 / 后端 78 测试）

> 背景：用户反馈「手机端语音输入有问题」「通知一直没成功过」。
> 根因：① 手机端语音输入依赖 Android 系统 `SpeechRecognizer`，国内机型多数无 Google 语音服务或服务不可达（`ERROR_NETWORK` / `isRecognitionAvailable=false`）；
> ② 本地提醒依赖 `expo-notifications` 的 Alarm + JS 前台处理器链路（触发器序列化、渠道/精确闹钟/权限与前台行为多环节耦合），在真机上多次配置仍无法稳定送达。

## 1. 需求（新增）

| 编号 | 需求 | Given-When-Then |
| --- | --- | --- |
| F-49 | 手机语音输入（服务端转写） | Given 用户在 AI 教练页点「🎤 语音」并授予麦克风权限 When 点击开始/结束（最长 20 秒，16 kHz 单声道 16-bit WAV）Then App 通过 `POST /api/asr` 上传，服务端用火山方舟多模态模型（`input_audio`，复用 `VISION_API_KEY / VISION_MODEL`）转写并返回 `{text, chars}`；识别文本自动进入输入框并发送；失败按 `E_TOO_SHORT / E_SILENT / E_PERMISSION / 网络` 给明确提示 |
| F-50 | 原生本地提醒 | Given 打开「每晚 21:00 小结 / 体重提醒 / 饮食提醒」并授予通知权限 When 到点（或点「发送测试通知」3 秒后）Then `AlarmManager` 广播 → `ReminderReceiver` 直接 `NotificationManagerCompat.notify` 发出通知（应用在前台/后台/被杀均可），每天自动续排下一次；开机与覆盖安装后自动恢复排定；「我的」页展示权限、已排定数量、下次触发时间、最近触发时间与是否真正发出、精确闹钟状态 |

## 2. 后端：`POST /api/asr`（`app/asr.py` + `app/main.py`）

- 实现：`transcribe_audio(b64, fmt, lang_hint)` 复用 `vision._vision_chat`，消息体为 `[input_audio(data, format), text(ASR_PROMPT)]`，`max_tokens=400`；`_clean()` 去掉代码围栏/引号/换行并截断 500 字，空结果归一为 `""`。
- 校验：`file` 必填；空文件 400；`len > 5MB`（`MAX_AUDIO_BYTES`）413；扩展名 / MIME 白名单 `wav, mp3, m4a, ogg, webm, aac, flac, pcm`，其它 400；未配置视觉模型 503；上游异常 502。
- 限流：内存滑动窗口，按客户端 IP 30 次 / 10 分钟（`_ASR_WINDOW_SECONDS` / `_ASR_MAX_PER_WINDOW`），超限 429；超过 2000 个 IP 时清理过期条目。
- 返回：`AsrResult{text, chars}`（`app/models.py`）。

## 3. App 端语音链路（`D:\wm`）

| 层 | 变更 |
| --- | --- |
| `VoiceModule.kt` | 新增 `record(maxSeconds)`：`AudioRecord`（优先 `VOICE_RECOGNITION`，回退 `MIC`）16 kHz / MONO / PCM16 录到 cache 目录 WAV（44 字节头 + 小端 PCM）；`stopRecording()` 结束并 resolve `{path, durationMs, bytes, peak}`；`cancelRecording()` 以 `E_CANCELLED` reject；校验最短 0.5s（`E_TOO_SHORT`）、峰值 <220 判定静音（`E_SILENT`）；`invalidate()` 时中止录音并 reject。保留原 SpeechRecognizer/TTS 方法 |
| `src/lib/voice.ts` | 新增 `canRecordVoice()` / `recordVoice(maxSeconds)` / `stopRecording()` / `cancelRecording()` / `transcribeVoice(path, lang, signal)`：`FormData` 以 `{uri: file://…, name: voice.wav, type: audio/wav}` 上传至 `${EXPO_PUBLIC_AGENT_URL}/api/asr?lang=zh|en`，30 秒超时 + 可 abort，解析 `detail` 错误 |
| `app/(tabs)/coach.tsx` | `startVoice` 改为「点一下开始 → 再点一下结束 → 自动转写并发送」；新增 `transcribing` 状态（按钮显示「正在识别…」）与错误细分；卸载时 `cancelRecording()` + abort 上传 |
| `packages/shared/src/i18n/{zh,en}.ts` | 新增 `coach.transcribing`、`coach.voiceEmpty`、`coach.voiceTooShort`，更新 `coach.voiceUnavailable`、测试通知文案（3 秒） |

## 4. App 端提醒链路（`D:\wm\android ...`）

| 组件 | 职责 |
| --- | --- |
| `ReminderModule.kt`（RN 模块名 `Reminder`） | `scheduleDaily(id, hour, minute, title, body)` / `scheduleOnce(id, delayMs, title, body)` / `cancel(id)` / `getStatus()`；`SharedPreferences("wm_reminders_native")` 存 `on.<id> / repeat.<id> / hour.<id> / minute.<id> / title.<id> / body.<id> / at.<id> / lastFiredAt / lastFiredId / lastFiredPosted`；通道 `wm-reminders`（`IMPORTANCE_HIGH`、振动、锁屏可见）；`setExactAndAllowWhileIdle`，Android 12+ 未授予精确闹钟时降级 `setAndAllowWhileIdle`；`PendingIntent` 使用 `wmreminder://id/<id>` 区分 + `FLAG_IMMUTABLE` |
| `ReminderReceiver.kt` | `ai.weightmate.app.action.REMINDER`：直接发通知（Android 13+ 校验 `POST_NOTIFICATIONS`、`areNotificationsEnabled`，小图标 `ic_stat_reminder`、`CATEGORY_REMINDER`、点击回到 `MainActivity`），写入最近触发记录；周期提醒按 `nextTrigger(hour, minute)` 续排次日，一次性提醒（测试）清理槽位；`BOOT_COMPLETED / MY_PACKAGE_REPLACED / QUICKBOOT_POWERON` 重新排定所有启用的提醒 |
| `ReminderPackage.kt` + `MainApplication.kt` | 注册原生模块 |
| `AndroidManifest.xml` | `RECEIVE_BOOT_COMPLETED` 权限；`ReminderReceiver`（`exported=false` + 两类 intent-filter） |
| `src/lib/notifications.ts` | 重写为原生 `Reminder` 驱动（保留 `ReminderSettings` / `DEFAULT_REMINDERS` / `buildNightlyBody` / `refreshNightlyReminder` / `applyReminders` API）；权限改用 `PermissionsAndroid.POST_NOTIFICATIONS`（Android 13+）；`sendTestReminder` 3 秒后触发；`getReminderDiagnostics` 返回 `{permission, nightly, count, lastFiredAt, lastFiredOk, exactAllowed, channelImportance, nextAt}` |
| `app/(tabs)/profile.tsx` | 诊断区新增：权限、已排定数量、每次排定/下次触发时间、最近触发时间与是否被拦截、精确闹钟提示；测试按钮捕获异常并在 4.2 秒后刷新诊断 |
| `app/_layout.tsx` | 移除不再需要的 `configureNotificationHandler()` 调用（原生直接发通知） |

## 5. 测试与验证

- 后端：`pytest` 78 passed（新增 `tests/test_asr.py` 4 项：输出清洗、空/非法格式、接口 200/400/413、502/429 映射与限流）。
- 线上冒烟：用真实中文语音（edge-tts 生成「今天吃了多少热量？」WAV，16 kHz）`POST https://app.zhinengzhuli.xyz/agent/api/asr?lang=zh` → 200 `{"text":"今天吃了多少热量？","chars":9}`。
- App：`tsc --noEmit` 0 错误；`tsx --test` 61 passed；`aapt2 dump badging` 版本 1.5.2 / versionCode 21；`apksigner` 证书 `fac61745…` 与 1.5.1 一致（可覆盖安装）；包内校验 `ReminderReceiver`、`ai.weightmate.app.action.REMINDER`、`E_TOO_SHORT`、`/api/asr`、`coach.transcribing`。
- 真机验证步骤（需用户执行）：安装 APK → 我的 → 发送测试通知（约 3 秒，可切后台）→ 看站内「最近触发」；AI 教练 → 🎤 语音 → 说一句 → 再点一下结束 → 自动转写发送。

## 6. 已知限制

- 语音转写依赖网络与方舟模型额度；离线不可用。每次录音上限 20 秒，上传上限 5MB。
- 提醒送达仍受系统级限制（勿扰模式、应用被强行停止、部分国产 ROM 的「自启动/后台弹出界面」开关）；诊断区会区分「未触发」与「已触发但被拦截」。
- 精确闹钟在 Android 12+ 默认未授权时降级为非精确闹钟，可能延迟数分钟。

## 7. 增量（v1.5.3）：删除单条聊天记录（App 长按 / 网页右键）

| 端 | 交互 | 实现 |
| --- | --- | --- |
| 网页 | 在任意一条聊天气泡上**右键**（触屏设备长按 550ms）→ 弹出菜单「删除这条对话」→ 浏览器确认框（含 60 字预览）→ 确认后删除 | `agent/static/app.js`：`setupMessageDelete / openMsgMenu / deleteBubble`，`#msg-menu` 固定定位菜单；引导语 `.msg.greeting` 不可删；`agent/static/style.css` 增加 `.ctx-menu/.ctx-item`；`index.html` 资源版本 `?v=20261219a` |
| 网页（服务端） | 历史消息携带 `id`；`DELETE /api/chat/message/{id}` 仅删当前用户的一条消息，返回 `{ok, id}`，不存在/非本人 404 | `app/memory.py`：`load_history` 每条返回 `id`，`save_turn` 返回 `(user_log_id, assistant_log_id)`，新增 `delete_message`（删最后一条时同时清理 `chat_sessions` 行，否则刷新 `updated_at`）；`app/agent.py`：`run_agent` 与 `run_agent_events` 的 `done` 事件带上 `user_message_id / assistant_message_id`；`app/main.py`：新增路由 |
| App（Android） | **长按**任意一条气泡（420ms）→ 系统确认框「删除这条对话？」（附 40 字预览）→ 删除并立即持久化到本地与云端 `ai_conversations` | `app/(tabs)/coach.tsx`：`messagesRef`、`deleteMessage`、`promptDeleteMessage`，气泡外层 `View` 改 `Pressable onLongPress`；顶部提示 `coach.deleteHint`；忙碌/录音/识别中禁止删除；`saveChatHistory(toPlain(next))` 同时更新本地与 Supabase |
| 文案 | 中英文 | `coach.deleteHint / coach.deleteTitle / coach.deleteConfirm / coach.deleteAction` |

测试：`tests/test_chat_delete.py`（历史含 id、删除一条后顺序不变、重复删 404、删最后一条后会话从 `chat/sessions` 消失、越权 404、未登录 401、非法 id 422）→ 后端 **81 passed**；网页 Playwright 实测（真实登录 demo 账号，新建会话，右键用户气泡→菜单→确认→DOM 与服务端同步移除，再删助手气泡→服务端清空，引导语无菜单）；App `tsc` 0 错、`tsx --test` 61 passed；APK 1.5.3 / versionCode 22。

## 8. 增量（v1.5.5 / 24）：养生视频卡死修复 + 提醒诊断上报

### 8.1 三个养生视频卡死（服务器 `/var/www/downloads/videos/`）
| 文件 | 检测结果 | 修复 |
| --- | --- | --- |
| `baduanjin.mp4`（八段锦） | 视频流完好（576×432/25fps/13:10），但 `moov` 在文件尾（非 faststart），且 AAC 音轨从 9:37 起损坏（ffmpeg 报 `Prediction is not allowed in AAC-LC` 等 45 条解码错误）导致播放器播到该处卡死 | 保留视频流直接 copy；音轨用 ffmpeg 重编码为干净 AAC（`aresample=async=1`，修后 0 解码错误、各时段音量正常）；`-movflags +faststart` 把 moov 前置；文件 53.4MB |
| `jingang.mp4`（八部金刚功） | 文件被截断：mdat 声明 15.9MB 实际仅 7.25MB，有效包只到 326.9s（原 823.5s 的 40%），播到该处即无数据 | 取完整可解码的 0–320s 重新封装（copy + faststart，6.6MB，0 错误），定位为「节选」；App 与官网源码文案改为「约 5 分钟 / 节选」 |
| `taiji.mp4`（二十四式太极拳） | 完好（640×352/30fps/4:55，moov 前置，0 解码错误） | 保持不变 |

- nginx `wm-app.conf` 新增 `location /downloads/videos/`（去掉原 `/downloads/` 的 `Content-Disposition: attachment`，保留 Range/206 与缓存），备份 `/root/bak/wm-app.conf-20261222`、原视频 `/root/bak/videos-20261222-orig.tar.gz`。

### 8.2 到点提醒未达：客户端诊断上报
- 后端 `client_diags` 表（`ClientDiag` / `ClientDiagCreate`）+ `POST /api/diag/client`（匿名、单条 ≤8KB、每 IP 60 次/10 分钟），测试 `tests/test_client_diag.py`；全量 **82 passed**。
- App `src/lib/notifications.ts`：`reportReminderDiagnostics(force)` 上报 应用版本/Android 版本/品牌型号/运行时通知权限/存储的提醒设置/原生 `getStatus()`（scheduled、lastFiredAt、lastFiredOk、exactAllowed、channelImportance）；在首页刷新（10 分钟节流）与「我的」诊断、测试通知后自动上报。
- 原生 `openAppSettings()`（`ACTION_APPLICATION_DETAILS_SETTINGS`）与 Profile 底部「到点没收到提醒？点这里打开应用设置，允许自启动/后台运行/不受电池优化限制」入口；`triggerOverdue` 补发窗口 8h → 14h（次日早上打开也会补发昨晚小结）。
- App 版本 **1.5.5 / versionCode 24**，`tsc` 0 错、`tsx --test` 61 passed。
