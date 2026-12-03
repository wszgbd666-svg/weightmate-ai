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
| AI coach chat with real user data | ✅ code complete | Needs AI provider configured |
| Daily AI insight | ✅ code complete | Needs AI provider configured |
| Phone OTP login | ✅ code complete | Needs a real SMS provider in Supabase |
| Local-only mode (no backend) | ✅ working | Clearly labelled in the UI |
| Profile: language (zh/en), units (metric/imperial), cycle opt-in, data export, account deletion | ✅ working | Export shares a JSON file via the OS share sheet |
| Subscriptions / Premium gating | ⛔ not implemented | RevenueCat key + paywall UI pending |
| Apple Health / Health Connect sync | ⛔ not implemented | Requires a native build + permissions flow |
| PDF weekly/monthly export | ⛔ not implemented | |
| Push notifications | ⛔ not implemented | |
| Admin console (overview / users / revenue / AI cost / food DB) | ✅ working | Reads through admin-only RPCs |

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
npm test                # 56 unit tests over the shared domain layer
npm run typecheck       # shared + mobile + admin, strict mode
cd apps/mobile && npx expo export --platform ios   # production bundle check
```

See `docs/05-test-report.md` for the full report, including what this environment
could not execute.

## 6. Known limitations

1. **`next build` could not run on the build host** — the host blocks Node from
   opening `<distDir>/trace` (EPERM), which also breaks vitest's module cache. Admin
   code is verified with `tsc --noEmit`; run `npm run build` on a normal machine.
2. No offline write queue: local mode is offline-first, Supabase mode requires network.
3. AI answers are not streamed (single response, simpler error handling).
4. Meal plans (`meal_plans`) have a table and a prompt but no UI yet.
5. Food database ships with 50 verified items — a real launch needs a licensed source.
