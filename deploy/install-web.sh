#!/usr/bin/env bash
# Installs the marketing site alongside the admin console.
#   admin : 127.0.0.1:8001  (wm.zhinengzhuli.xyz)
#   web   : 127.0.0.1:8002
set -euo pipefail

ARCHIVE="${1:-/root/web-standalone.tar.gz}"
APP_DIR=/opt/wm-web
SERVICE=wm-web
PORT=8002

[[ -f "$ARCHIVE" ]] || { echo "缺少 $ARCHIVE" >&2; exit 1; }

echo "▶ 解压到 $APP_DIR"
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR"
tar -xzf "$ARCHIVE" -C "$APP_DIR"

ENTRY=$(find "$APP_DIR" -maxdepth 4 -name server.js -not -path '*/node_modules/*' | head -1)
[[ -n "$ENTRY" ]] || { echo "找不到 server.js" >&2; find "$APP_DIR" -maxdepth 4 -name server.js >&2; exit 1; }
WORK_DIR=$(dirname "$ENTRY")
echo "✅ 入口: $ENTRY ($(du -sh "$APP_DIR" | cut -f1))"

echo "▶ 写 systemd 服务"
cat > "/etc/systemd/system/$SERVICE.service" <<UNIT
[Unit]
Description=WeightMate marketing site
After=network.target

[Service]
Type=simple
WorkingDirectory=$WORK_DIR
Environment=NODE_ENV=production
Environment=PORT=$PORT
Environment=HOSTNAME=127.0.0.1
ExecStart=/usr/bin/node $ENTRY
Restart=always
RestartSec=3
MemoryMax=700M
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1 || true
systemctl restart "$SERVICE"

echo "▶ 健康检查"
for i in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:$PORT/" -o /dev/null 2>/dev/null; then
    echo "✅ 服务已启动：http://127.0.0.1:$PORT"
    break
  fi
  sleep 1
  if [[ $i -eq 40 ]]; then
    echo "❌ 启动失败，日志：" >&2
    journalctl -u "$SERVICE" -n 30 --no-pager >&2
    exit 1
  fi
done
echo
echo "完成。接下来给 Nginx 加站点，把域名反代到 127.0.0.1:$PORT。"
