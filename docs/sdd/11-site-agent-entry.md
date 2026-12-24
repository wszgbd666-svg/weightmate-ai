# 官网直达 AI 智能体入口（官网 → 智能体）

| 项目 | 内容 |
| --- | --- |
| 日期 | 2026-12-24 |
| 目标 | 官网 `https://app.zhinengzhuli.xyz/` 可直接进入网页智能体 `/agent/`（此前只有智能体链到官网，反向没有入口） |
| 改动文件 | `apps/web/components/{links.ts,Nav.tsx,Hero.tsx,Download.tsx,Footer.tsx}` |
| 部署 | 服务器 `/opt/wm-src/apps/web` 重新 `next build`，standalone 发布到 `/opt/wm-new`，`systemctl restart wm-web` |

## 1. 入口位置（桌面 / 手机共 5 处）

| 位置 | 形态 | 说明 |
| --- | --- | --- |
| 顶部导航右侧 | 品牌浅绿胶囊按钮「✦ 进入 AI 智能体」 | 位于「立即体验」左侧，所有桌面页面首屏可见 |
| Hero 主按钮区 | 主按钮「✦ 进入 AI 智能体」（原下载按钮改次按钮「下载 Android App」） | 首屏第一视觉；下方一行说明：无需安装，浏览器直接对话、语音、拍照、上传资料 |
| 下载 CTA 区 | 深色卡片内「✦ 在线使用 AI 智能体」 | 不想装 APK 的访客直接进智能体 |
| 手机端菜单 | 展开后「进入 AI 智能体」通栏按钮 + 立即体验 | 移动端同样两步内可达 |
| 页脚「产品」栏 | 「AI 智能体（网页版）」 | 常驻链接，任何滚动位置可找到 |

## 2. 实现

- 新增 `components/links.ts` 导出 `AGENT_URL = '/agent/'`（相对路径，同域，nginx 已有 `/agent/` 代理，不需改动配置）。
- 使用普通 `<a>` 而非 `next/link`：`/agent/` 由 nginx 反代到 FastAPI，不属于 Next 路由，避免客户端路由 404。
- 沿用现有设计 token：`btn-primary`、`btn-ghost`、`brand-50/200/700`、`mint`、`Sparkles` 图标（lucide-react）；未新增依赖。
- 移动菜单点击跳转后仍正常收起（沿用原 `setOpen(false)` 逻辑）。

## 3. 构建与发布

- 服务器 `/opt/wm-src/apps/web` 更新 5 个文件 → `NODE_ENV=production NODE_OPTIONS=--max-old-space-size=1024 npx next build` 成功（7/7 页面，首屏 JS 98.5 kB）。
- 新产物先组装到 `/opt/wm-new.next`（standalone + `.next/static` + `public`），校验 `server.js` 预渲染 HTML 含「进入 AI 智能体」后备份旧站到 `/root/bak/wm-new-<时间戳>`，再原子替换 `/opt/wm-new` 并重启 `wm-web`。

## 4. 验证（2026-12-24）

- `curl https://app.zhinengzhuli.xyz/` 200，HTML 中「进入 AI 智能体」出现 4 次、`href="/agent/"` 5 处；`/agent/` 与 `/wellness` 均 200。
- Edge + Playwright（`demo-recording/check_site_agent.mjs`）：
  - 桌面 1440×950：顶部按钮可见，Hero 主按钮文案「进入 AI 智能体」，页面 `/agent/` 链接共 5 个；截图 `site_home_desktop.png`。
  - 点击 Hero 主按钮 → 跳转 `https://app.zhinengzhuli.xyz/agent/`，标题「健康管理智能体 · WeightMate AI」；无 JS 报错。
  - 手机 390×844：展开菜单出现「进入 AI 智能体」通栏按钮与「立即体验」，截图 `site_home_mobile_menu.png`。
- `tsc --noEmit` 0 错误。
