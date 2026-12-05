#!/usr/bin/env bash
# ============================================================================
# 在服务器上安装并运行管理后台（不构建，只运行）
#
# 前提：CI 产出的 admin-standalone.tar.gz 已传到服务器
#
# 用法（在服务器上）：
#   bash scripts/install-admin.sh /root/admin-standalone.tar.gz
#
# 结果：
#   - 解压到 /opt/wm-admin
#   - systemd 服务 wm-admin（开机自启、崩溃自动重启）
#   - 监听 127.0.0.1:8001（只对本机开放，由 nginx 反代对外）
# ============================================================================
set -euo pipefail

ARCHIVE="${1:-}"
APP_DIR="/opt/wm-admin"
PORT="${PORT:-8001}"
SERVICE="wm-admin"

RED=$'\033[31m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; BOLD=$'\033[1m'; RESET=$'\033[0m'
ok()   { echo "${GREEN}✅ $*${RESET}"; }
warn() { echo "${YELLOW}⚠️  $*${RESET}"; }
die()  { echo "${RED}❌ $*${RESET}"; exit 1; }

[ -n "$ARCHIVE" ] || die "用法: bash install-admin.sh <admin-standalone.tar.gz>"
[ -f "$ARCHIVE" ] || die "找不到文件: $ARCHIVE"
command -v node >/dev/null || die "未安装 node（需要 >= 20）"

NODE_MAJOR=$(node -v | cut -d. -f1 | tr -d v)
[ "$NODE_MAJOR" -ge 20 ] || die "Node 版本过低: $(node -v)，需要 >= 20"

echo "${BOLD}▶ 解压到 $APP_DIR${RESET}"
systemctl stop "$SERVICE" 2>/dev/null || true
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR"
tar -xzf "$ARCHIVE" -C "$APP_DIR"

# Monorepo 产物有两种布局，必须自动识别，否则会启动一个缺依赖的空壳。
if [ -f "$APP_DIR/server.js" ]; then
  ENTRY="server.js"
elif [ -f "$APP_DIR/apps/admin/server.js" ]; then
  ENTRY="apps/admin/server.js"
else
  echo "包内结构："
  find "$APP_DIR" -maxdepth 3 -name server.js 2>/dev/null || true
  die "包里找不到 server.js"
fi
ok "入口: $ENTRY（$(du -sh "$APP_DIR" | cut -f1)）"

# 依赖完整性检查：standalone 必须在 server.js 上方某层带 node_modules。
ENTRY_DIR=$(dirname "$APP_DIR/$ENTRY")
if [ ! -d "$ENTRY_DIR/node_modules" ] && [ ! -d "$APP_DIR/node_modules" ]; then
  warn "包内没有 node_modules —— 启动会报 Cannot find module"
  warn "请确认 CI 打包的是整个 .next/standalone，而不是只打 apps/admin"
fi

# 环境变量：有 .env.local 就保留，没有就生成模板
if [ -f "$APP_DIR/.env.local" ]; then
  ok "检测到已有 .env.local"
else
  cat > "$APP_DIR/.env.local" <<'ENV'
# 注意：NEXT_PUBLIC_* 是构建时内联的，改这里对已构建的包无效。
# 正确做法：在 GitHub Secrets 配好，重新构建后再部署。
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
ENV
  warn "已生成 .env.local 模板（留空 = 只显示配置引导页）"
fi

echo "${BOLD}▶ 写 systemd 服务${RESET}"
cat > "/etc/systemd/system/$SERVICE.service" <<UNIT
[Unit]
Description=WeightMate AI admin console
After=network.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
# 1.7G 内存的机器：限制堆大小，避免和其他服务抢内存
Environment=NODE_ENV=production
Environment=PORT=$PORT
# 0.0.0.0, not 127.0.0.1: Next derives absolute redirect URLs from HOSTNAME, so
# binding to loopback makes /  redirect to http://127.0.0.1:$PORT/login.
# The port is never exposed publicly (nginx proxies to it, security group closed).
Environment=HOSTNAME=0.0.0.0
Environment=NODE_OPTIONS=--max-old-space-size=320
ExecStart=$(command -v node) $APP_DIR/$ENTRY
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now "$SERVICE"
sleep 4

echo "${BOLD}▶ 健康检查${RESET}"
if curl -sf -o /dev/null --max-time 10 "http://127.0.0.1:$PORT/setup"; then
  ok "服务已启动：http://127.0.0.1:$PORT"
else
  echo "${RED}启动失败，最近日志：${RESET}"
  journalctl -u "$SERVICE" -n 25 --no-pager
  exit 1
fi

echo
echo "${GREEN}${BOLD}完成${RESET}"
echo "  状态: systemctl status $SERVICE"
echo "  日志: journalctl -u $SERVICE -f"
echo "  重启: systemctl restart $SERVICE"
