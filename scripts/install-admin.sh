#!/usr/bin/env bash
# ============================================================================
# 在服务器上安装并运行管理后台（不构建，只运行）
#
# 前提：本地已经下载了 CI 产出的 admin-standalone.tar.gz 并传到服务器
#
# 用法（在服务器上）：
#   bash scripts/install-admin.sh /root/admin-standalone.tar.gz
#
# 结果：
#   - 代码解压到 /opt/wm-admin
#   - systemd 服务 wm-admin（开机自启、崩溃自动重启）
#   - 监听 127.0.0.1:8001（只对本机开放，由 nginx 反代对外）
# ============================================================================
set -euo pipefail

ARCHIVE="${1:-}"
APP_DIR="/opt/wm-admin"
PORT="${PORT:-8001}"
SERVICE="wm-admin"

RED=$'\033[31m'; GREEN=$'\033[32m'; BOLD=$'\033[1m'; RESET=$'\033[0m'
ok()  { echo "${GREEN}✅ $*${RESET}"; }
die() { echo "${RED}❌ $*${RESET}"; exit 1; }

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
[ -f "$APP_DIR/server.js" ] || die "包里没有 server.js，可能不是 standalone 产物"
ok "解压完成（$(du -sh "$APP_DIR" | cut -f1)）"

# 环境变量：有 .env 就加载，没有就只跑 setup 页
if [ -f "$APP_DIR/.env.local" ]; then
  ok "检测到 .env.local"
else
  cat > "$APP_DIR/.env.local" <<'ENV'
# 填了这两项后台才有数据；留空则显示「需要配置 Supabase」引导页
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
ENV
  echo "已生成 $APP_DIR/.env.local（留空 = 只显示配置引导页）"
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
Environment=HOSTNAME=127.0.0.1
Environment=NODE_OPTIONS=--max-old-space-size=320
ExecStart=$(command -v node) $APP_DIR/server.js
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now "$SERVICE"
sleep 3

echo "${BOLD}▶ 健康检查${RESET}"
if curl -sf -o /dev/null --max-time 10 "http://127.0.0.1:$PORT/setup"; then
  ok "服务已启动：http://127.0.0.1:$PORT"
else
  echo "${RED}启动失败，最近日志：${RESET}"
  journalctl -u "$SERVICE" -n 20 --no-pager
  exit 1
fi

echo
echo "${GREEN}${BOLD}完成${RESET}"
echo "  查看状态: systemctl status $SERVICE"
echo "  查看日志: journalctl -u $SERVICE -f"
echo "  重启:     systemctl restart $SERVICE"
echo
echo "下一步（对外访问）：nginx 反代 127.0.0.1:$PORT"
