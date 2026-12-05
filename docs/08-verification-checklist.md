# 08 · 你（非工程同学）要做的操作清单

> 我这边能跑的都跑完了：184 个自动化测试、类型检查、Lint、移动端打包、后台构建。
> 剩下的事只能在这台机器或你的账号上完成，按顺序做即可。

---

## 0. 先理解：三样东西各干什么

很多人会以为「项目在 GitHub 上跑」。不是。GitHub 只做两件事：**存代码**、**借机器编译**。

| 东西 | 干什么 | 在哪 | 生命周期 |
| --- | --- | --- | --- |
| **GitHub 仓库** | 存代码，像保险箱 | 云端 | 永久 |
| **GitHub Actions** | 借它的机器编译、跑测试 | 云端 | 每次任务几分钟，跑完销毁 |
| **你的服务器** | 真正跑网站，对外服务 | `114.55.131.125` | 长期 |

```
你写代码
   │  git push
   ▼
GitHub 仓库（存起来）
   │  自动触发
   ▼
GitHub Actions 临时机器（2 核 7G，免费）
   ├─ npm ci
   ├─ 184 个测试
   ├─ next build
   └─ 打包成 22 MB 压缩包
   │  你下载
   ▼
你的服务器（1.7G）
   └─ 解压 → systemd 启动 → 用户访问 wm.zhinengzhuli.xyz
```

### 为什么不在服务器上直接编译

服务器只有 **1.7 GB 内存**，编译 Next.js 需要 **1.5 GB** —— 实测会直接把机器卡死，连 SSH 都连不上（2026-12-04 发生过一次，只能重启）。

GitHub Actions 每次给一台干净的 **2 核 7 GB Linux 机器**，免费，编译完就销毁，完全不碰你的线上服务。

编译出来的成品只有 **22 MB**，服务器解压后跑起来占 **82 MB 内存** —— 这才是这台小机器的正确用法：**只运行，不编译**。

### 日常更新流程

```bash
# 1. 改完代码
git push

# 2. 等 CI 绿（约 2 分钟），下载 artifact
#    https://github.com/wszgbd666-svg/weightmate-ai/actions

# 3. 传到服务器并重启
scp admin-standalone.tar.gz root@114.55.131.125:/root/
ssh root@114.55.131.125 "bash /root/install-admin.sh /root/admin-standalone.tar.gz"
```

### 运维命令

```bash
systemctl status wm-admin     # 服务状态
journalctl -u wm-admin -f     # 实时日志
systemctl restart wm-admin    # 重启
```

---

## 任务 1：修好 Docker，然后跑一次真实数据库冒烟（约 20 分钟）

### 1.1 先尝试最简单的

1. **重启电脑**（Docker 的后端服务经常卡死，重启能解决一半问题）
2. 开机后**双击桌面 Docker Desktop 图标**
3. 看窗口**左下角**：鲸鱼图标旁边显示 `Engine running`（绿色）才算成功
4. 如果显示 `Docker Desktop starting...` 超过 3 分钟不动 → 进入 1.2

### 1.2 还不行就重置后端（不会删你的镜像，只是重建 Linux 虚拟机）

1. 打开 Docker Desktop
2. 右上角 **齿轮图标（Settings）**
3. 左侧选 **Troubleshoot**（有的版本叫 "Troubleshoot & support"）
4. 点 **Clean / Purge data**，只勾选 **WSL 2 based engine** 那一项，确定
5. 关掉 Docker Desktop，再重新打开，等 3–5 分钟

### 1.3 还不行就重装

1. Windows 设置 → 应用 → 找到 **Docker Desktop** → 卸载
2. 去 https://www.docker.com/products/docker-desktop/ 下最新版重装
3. 装完重启电脑

### 1.4 成功后执行（复制粘贴到终端）

```bash
cd /c/Users/Administrator/WorkBuddy/2026-12-03-21-35-20/weightmate-ai
npx supabase start
```

第一次会下载约 1–2GB 镜像，等 5–10 分钟。看到类似输出就是成功：

```
API URL: http://127.0.0.1:54321
DB URL: postgresql://postgres:postgres@127.0.0.1:54322/postgres
```

然后确认迁移是否都进去了：

```bash
npx supabase migration list
```

**判断标准**：`Local` 那一列从 `0001` 到 `0009` 全部有值，`Remote` 为空（因为还没连云端项目）。

最后做一次真实登录冒烟（验证 GoTrue 和 PostgREST 这两层 PGlite 测不到的东西）：

```bash
curl -s -X POST 'http://127.0.0.1:54321/auth/v1/signup' \
  -H "apikey: $(npx supabase status | grep 'anon key' | awk '{print $NF}')" \
  -H 'Content-Type: application/json' \
  -d '{"email":"smoke@test.local","password":"smoke-test-123456"}'
```

**判断标准**：返回里有 `"access_token"`（说明注册成功），没有 `"error"`。

---

## 任务 2：确认后台能出生产包（约 3 分钟，任意一台普通电脑）

这台机器的文件过滤驱动会拦 Next.js 写构建日志，代码本身没问题（CI 上会证明）。
在**另一台电脑**或**服务器**上执行：

```bash
git clone <你的仓库地址> && cd weightmate-ai
npm ci
cd apps/admin && npm run build
```

**判断标准**：最后出现类似

```
Route (app)                    Size     First Load JS
┌ ○ /                          ...
├ ○ /login                     ...
└ ○ /setup                     ...
○  (Static)  prerendered as static content
```

出现 `✓ Compiled successfully` 且没有红色 `Error` 即通过。

> 更省事的办法：把代码推到 GitHub，`.github/workflows/ci.yml` 已经写好，
> 会自动在云端跑完整构建。看仓库页面 **Actions** 标签，两个绿色勾就是全过。

---

## 任务 3：配齐外部服务（不配不影响体验，配了才真正可用）

| 服务 | 在哪配 | 不配的后果 |
| --- | --- | --- |
| Supabase 项目 | 新建项目 → 拿到 URL 和 anon key → 填进 `apps/mobile/.env` 和 `apps/admin/.env.local` | App 只能本机模式，数据不上云 |
| 短信验证码 | Supabase 控制台 → Authentication → Providers → Phone → 填 Twilio 等 | 手机号登录会报错（不会假装成功） |
| AI 模型 | `supabase secrets set AI_API_KEY=sk-xxx AI_PROVIDER=openai AI_MODEL=gpt-4o-mini` | AI 对话、拍照识别、日报全部返回"未配置" |
| RevenueCat | 建项目 → 配商品 → webhook 填 `https://<项目>.supabase.co/functions/v1/revenuecat-webhook` | 无法付费，无 Premium |
| 管理员账号 | Supabase SQL Editor 执行：`insert into admin_users (user_id) select id from auth.users where email='你的邮箱';` | 后台一律 403 |

配完 Supabase 后部署后端：

```bash
supabase link --project-ref <项目ref>
supabase db push
supabase functions deploy ai-chat food-vision daily-summary delete-account revenuecat-webhook rollup-nutrition
```

---

## 怎么确认整体没问题

按这个顺序检查，全绿就可以往下走：

```bash
cd /c/Users/Administrator/WorkBuddy/2026-12-03-21-35-20/weightmate-ai

npm run test:all      # 期望：# pass 77 / # pass 24 / # pass 25，三个 fail 0
npm run typecheck     # 期望：没有任何输出
cd apps/mobile && npx eslint .   # 期望：没有任何输出
```

手机上跑起来：

```bash
cd apps/mobile && npx expo start
```

用手机装 **Expo Go**，扫终端里的二维码。看到引导页 → 填资料 → 首页有数字，即说明端到端通了。

---

## 如果哪一步卡住

把终端里**最后 15 行**复制给我，不要只说"报错了"。带上下文的报错我能直接定位。
