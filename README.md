# WeightMate AI

AI-powered personal weight & health management platform — React Native (Expo) app,
Next.js operations console, and a Supabase backend with Row Level Security.

> **Status: Phase 1 + runnable MVP.** The app runs end-to-end on-device today.
> Anything that needs a third-party account (SMS, AI models, RevenueCat, HealthKit)
> degrades to an explicit "not configured" state instead of faking success.

---

## 1. What is actually implemented

| Area | Status | Notes |
| --- | --- | --- |
| Onboarding (sex, age, height, weight, activity, goal) | ✅ working | Persists locally or to Supabase |
| Weight logging (create / edit / delete / history) | ✅ working | Source tagged `manual` |
| Body measurements (waist / hip / chest / body fat / muscle) | ✅ working | |
| Food logging — manual + database search | ✅ working | Search hits the real `food_database` table |
| Food logging — AI text / photo estimate | ✅ code complete | Needs `AI_API_KEY`; returns 503 until then |
| Exercise logging with MET calorie estimate | ✅ working | Estimate labelled `formula` |
| Water / sleep logging | ✅ working | |
| Dashboard (body stats, goal progress, energy, nutrition, activity, trend) | ✅ working | Empty states instead of placeholder numbers |
| Weight chart with 7-day moving average, 7/30/90/all ranges | ✅ working | `react-native-svg`, no chart dependency |
| Analytics (weight / calories / nutrition / exercise + weekly-monthly report) | ✅ working | PDF export not implemented (Premium) |
| AI coach chat with real user data | ✅ working | Needs AI provider configured |
| Daily AI insight | ✅ working | Cached per local day in `ai_daily_insights`; regenerate is explicit |
| Phone OTP login | ✅ code complete | Needs a real SMS provider in Supabase |
| Local-only mode (no backend) | ✅ working | Clearly labelled in the UI |
| Profile: language (zh/en), units (metric/imperial), cycle opt-in, data export, account deletion | ✅ working | Export shares a JSON file via the OS share sheet |
| Offline write queue | ✅ working | Transport failures are queued, replayed in order, retried 3× and surfaced on the home screen |
| Premium gating | ✅ client side | Daily insight + PDF export are gated; the paywall itself needs RevenueCat |
| AI safety gate | ✅ working | Extreme rates, purging, laxatives, long fasts and self-harm are refused before any model call |
| AI data-sharing switch | ✅ working | Off = every record array is emptied before the payload is built |
| User-created foods | ✅ working | Saved privately (RLS: owner-only), never enters the curated catalogue |
| Apple Health / Health Connect sync | ⛔ not implemented | Requires a native build + permissions flow |
| PDF weekly/monthly export | ⛔ not implemented | |
| Push notifications | ⛔ not implemented | |
| Admin console (overview / users / revenue / AI cost / food DB) | ✅ working | Reads through admin-only RPCs |

## 1.1 Branches on GitHub

| Branch | Content |
| --- | --- |
| `main` | **Current delivery line**: web site, admin, `apps/mobile` **1.5.6 / versionCode 25** (same source as the shipped APK), Supabase, FastAPI agent (93 tests) |
| `feat/agent-fastapi` | Original agent feature branch (merged into `main` via `e8e8778`) |
| `feat/phase2-agent-core` | Agent v1.1: 14 validated tools, confirm-before-write, server-side memory, profile/report/exercise/steps/memory endpoints, RAG v1.1 |
| `feat/phase3-ux-sync` | Agent v1.2: voice chain + TTS stop, editable photo estimate (`source=vision`), structured video analysis, daily-report panel, opt-in Supabase mirror |
| `feat/mobile-1.3.2` | Earlier App source (1.3.2), kept for history: wellness tab, notification diagnostics, Android native step counter, opt-in step sync to the agent. |

> `apps/mobile` on `main` is synced with the standalone project that produced the 1.5.6 APK (server-side voice ASR, native AlarmManager reminders, long-press chat delete, per-user private documents upload + coach citation). Native Android sources (`android/`, Kotlin modules) stay local and git-ignored, as before.

## 2. Repository layout

```
weightmate-ai/
├── apps/
│   ├── mobile/            Expo + React Native + TypeScript (Expo Router)
│   └── admin/             Next.js 14 App Router console
├── packages/
│   └── shared/            Domain layer: types, units, formulas, trends, i18n, design tokens
├── supabase/
│   ├── migrations/        0001 schema · 0002 RLS · 0003 food seed · 0004 admin RPCs
│   └── functions/         ai-chat · food-vision · daily-summary · delete-account
│                          · revenuecat-webhook · rollup-nutrition
└── docs/                  Product architecture, design system, flows, test report
```

`packages/shared` is the single source of truth for anything numeric or translated.
Both clients import it, so a BMR change is one edit, not three.

## 3. Quick start

### 3.1 Mobile app (works with no backend)

```bash
npm install
cd apps/mobile
npx expo start          # press i / a, or scan the QR code with Expo Go
```

Without `.env` the app boots into **local mode**: an on-device profile, all data in
AsyncStorage, a "本机模式" badge on the home screen, and no phone verification.

To use the real backend:

```bash
cp apps/mobile/.env.example apps/mobile/.env
# fill EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY
```

### 3.2 Backend

```bash
supabase link --project-ref <ref>
supabase db push                       # applies migrations 0001–0004
supabase secrets set --env-file supabase/.env
supabase functions deploy ai-chat food-vision daily-summary delete-account revenuecat-webhook rollup-nutrition
```

Then grant yourself admin access to the console:

```sql
insert into admin_users (user_id) select id from auth.users where email = 'you@example.com';
```

### 3.3 Admin console

```bash
cp apps/admin/.env.local.example apps/admin/.env.local   # anon key only
cd apps/admin && npm run dev        # http://localhost:3001
```

## 4. Security model

- **RLS everywhere.** Every health table is `user_id = auth.uid()`; `cycle_records`
  additionally requires `cycle_tracking_enabled`. Nothing is readable cross-user.
- **Admin access is a second gate.** `admin_users` + a `SECURITY DEFINER is_admin()`
  helper; every `admin_*` RPC re-checks it and raises `42501` otherwise.
- **Keys.** The client only ever holds the anon key. Service-role and model API keys
  live in Edge Function secrets. `AI_API_KEY` is read exclusively server-side.
- **Premium cannot be forged.** `subscriptions` is written only by the RevenueCat
  webhook using the service role; there is no client insert/update policy.
- **Account deletion is real.** `delete-account` calls `auth.admin.deleteUser`, and
  every table cascades from `auth.users`.
- **Estimates are labelled.** `data_source` (`manual` / `device` / `formula` /
  `ai_estimate` / `database`) travels with every row; the UI shows "AI 估算" and the
  confidence value rather than presenting it as a measurement.

## 5. Testing

```bash
npm run test:all                 # 184 tests: 109 domain + 50 mobile + 25 database
npm run typecheck                # shared + mobile + admin, strict mode
cd apps/mobile && npx eslint .   # 0 error / 0 warning
cd apps/mobile && npx expo export --platform ios   # production bundle check
```

The contract suite runs the **same** assertions against `LocalRepository` and
`SupabaseRepository` (the latter through an in-memory PostgREST stand-in), so the two
storage modes cannot drift apart unnoticed.

The database suite (`tools/db/`) executes the real migrations against Postgres 15 via
PGlite and then attacks them: cross-user reads, cross-user writes, cycle-tracking
privacy, goal-switch atomicity, client-side subscription forgery, constraint and
cascade behaviour. It is what caught the `cycle_records` policy-shadowing bug.

See `docs/05-test-report.md` for the phase-1 report and `docs/07-audit-report.md`
for the full audit, including the one environment blocker left (`next build`).

## 6. Known limitations

1. **Database migrations are verified against Postgres 15 (PGlite), not against a
   real Supabase project** — Docker Desktop is broken on the build host. Run
   `supabase db push` plus a smoke test before trusting the platform layer
   (GoTrue / PostgREST / Storage).
2. **`next build` cannot run on the *Windows dev host*** — the local security
   suite (Huorong HIPS) blocks writes to `<distDir>/trace` (EPERM). The same commit
   builds cleanly in GitHub Actions on Ubuntu, so this is host-specific; see
   `docs/next-build-eprem.log`.
3. Multi-device conflict resolution is last-write-wins; there is no merge strategy.
4. AI answers are not streamed (single response, simpler error handling).
5. Meal plans (`meal_plans`) have a table and a prompt but no UI yet.
6. The paywall itself is not built — entitlement gating works, but there is no way
   to purchase yet (needs RevenueCat products).
7. Food database ships with 50 verified items — a real launch needs a licensed source.
8. No E2E or on-device tests; verification stops at the bundle boundary.

---

## 智能体后端（Python + FastAPI）

`agent/` 是课程考核对应的 Python + FastAPI 智能体服务：大模型流式对话、Function Calling、RAG、语音输入/TTS、食物图片识别、视频关键帧分析、SQLModel 数据库、Token 鉴权、21:00 定时任务。

- 在线演示：<https://app.zhinengzhuli.xyz/agent/>
- 运行说明：`agent/README.md`
- SDD 文档：`docs/sdd/01-spec.md`（规格说明书 F-01~F-48）、`02-design.md`（技术设计 v1.6）、`03-tasks.md`（任务清单）、`04-product-analysis.md`（竞品/画像/商业模式）、`05-accounts-sync-dashboard.md`（v1.5–v1.6 账号/同步/看板）、`06-tdd.md`（TDD 测试驱动开发与测试报告）、`08-voice-asr-reminders.md`（v1.5.2 服务端语音转写 + 原生本地提醒）、`09-docs-viewer.md`（v1.8 规范文档在线浏览）、`10-private-files.md`（v1.9 私有资料上传与个性化回答）
- 演示与答辩：`docs/demo-2min-script.md`（2 分钟演示脚本 + 录屏备用清单）、`docs/ppt/outline.md`（5 分钟讲稿与高频问答）
- 汇报材料：`docs/ppt/`
