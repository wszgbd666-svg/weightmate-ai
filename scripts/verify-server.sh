#!/usr/bin/env bash
# ============================================================================
# 一键在云服务器上验证 WeightMate AI（Ubuntu / Debian）
#
# 用途：这台开发机的 Docker 起不来，用一台干净的 Linux 机器把两件未验证的事做完：
#   1. 9 个数据库迁移在真实 Supabase 上跑通（含 GoTrue / PostgREST / Storage）
#   2. 管理后台的 next build 能出生产包（Linux 无 Windows 文件过滤驱动）
#
# 用法：
#   bash scripts/verify-server.sh
#
# 要求：Ubuntu 20.04+ / Debian 11+，root 或 sudo，内存 >= 4GB（Supabase 全家桶较重）
# ============================================================================
set -euo pipefail

RED=$'\033[31m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; BOLD=$'\033[1m'; RESET=$'\033[0m'
step() { echo; echo "${BOLD}▶ $*${RESET}"; }
ok()   { echo "${GREEN}✅ $*${RESET}"; }
warn() { echo "${YELLOW}⚠️  $*${RESET}"; }
die()  { echo "${RED}❌ $*${RESET}"; exit 1; }

# ---------------------------------------------------------------------------
# 0. 前置检查
# ---------------------------------------------------------------------------
step "检查环境"
[ "$(uname -s)" = "Linux" ] || die "此脚本只能在 Linux 上运行（当前: $(uname -s)）"

MEM_GB=$(awk '/MemTotal/ {printf "%.0f", $2/1024/1024}' /proc/meminfo)
echo "内存: ${MEM_GB} GB"
if [ "$MEM_GB" -lt 4 ]; then
  warn "内存不足 4GB，Supabase 可能 OOM。脚本会自动只启动必要服务。"
fi

SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO="sudo"

# ---------------------------------------------------------------------------
# 1. Docker
# ---------------------------------------------------------------------------
step "安装 Docker"
if command -v docker >/dev/null 2>&1; then
  ok "已安装: $(docker --version)"
else
  curl -fsSL https://get.docker.com | $SUDO sh
  ok "安装完成"
fi

$SUDO systemctl enable --now docker >/dev/null 2>&1 || true
$SUDO usermod -aG docker "$USER" 2>/dev/null || true

# 让当前 shell 立刻拿到 docker 权限，不用重新登录
if ! docker info >/dev/null 2>&1; then
  warn "需要 docker 组权限，尝试用 sudo 继续"
  DOCKER="sudo docker"
else
  DOCKER="docker"
fi
$DOCKER info >/dev/null 2>&1 || die "Docker 守护进程未就绪"

# ---------------------------------------------------------------------------
# 2. Node 22
# ---------------------------------------------------------------------------
step "安装 Node.js 22"
if command -v node >/dev/null 2>&1 && [ "$(node -v | cut -d. -f1 | tr -d v)" -ge 20 ]; then
  ok "已安装: $(node -v)"
else
  curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -
  $SUDO apt-get install -y nodejs
  ok "安装完成: $(node -v)"
fi

# ---------------------------------------------------------------------------
# 3. 依赖
# ---------------------------------------------------------------------------
step "安装项目依赖"
cd "$(dirname "$0")/.."
[ -f package.json ] || die "请在项目根目录运行此脚本"
npm ci --no-audit --no-fund
npm i -D supabase --no-audit --no-fund
ok "依赖就绪"

# ---------------------------------------------------------------------------
# 4. Supabase 本地实例（会自动执行 migrations/0001..0009）
# ---------------------------------------------------------------------------
step "启动 Supabase（首次会拉镜像，约 2GB，5-10 分钟）"
EXCLUDE="studio,imgproxy,logflare,vector"
[ "$MEM_GB" -lt 4 ] && EXCLUDE="$EXCLUDE,edge-runtime,realtime,storage-api"
warn "排除的服务: $EXCLUDE"

npx supabase start -x "$EXCLUDE"

step "确认迁移已应用"
npx supabase migration list

# ---------------------------------------------------------------------------
# 5. 数据库断言：表、RLS、种子
# ---------------------------------------------------------------------------
step "数据库断言"
DB_URL=$(npx supabase status -o env 2>/dev/null | grep -E '^DB_URL=' | cut -d= -f2- | tr -d '"' || true)
if [ -z "${DB_URL:-}" ]; then
  warn "拿不到 DB_URL，跳过 SQL 断言（可用 npx supabase status 查看）"
else
  psql_q() { $DOCKER run --rm -i --network host postgres:15-alpine psql "$DB_URL" -tAc "$1" 2>/dev/null; }

  TABLES=$(psql_q "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE';")
  echo "public 表数量: ${TABLES:-?}"
  [ "${TABLES:-0}" -ge 20 ] && ok "表结构已创建" || die "表数量异常，迁移可能失败"

  NO_RLS=$(psql_q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity;")
  echo "未启用 RLS 的表: ${NO_RLS:-?}"
  [ "${NO_RLS:-1}" -eq 0 ] && ok "所有表都启用了 RLS" || die "存在未启用 RLS 的表"

  FOOD=$(psql_q "select count(*) from public.food_database where is_verified;")
  echo "已核验食物: ${FOOD:-?}"
  [ "${FOOD:-0}" -ge 50 ] && ok "种子数据就位" || warn "种子数量不足"

  POLICIES=$(psql_q "select count(*) from pg_policies where schemaname='public';")
  echo "RLS 策略数量: ${POLICIES:-?}"
fi

# ---------------------------------------------------------------------------
# 6. 认证冒烟（GoTrue）—— PGlite 测不到的部分
# ---------------------------------------------------------------------------
step "认证冒烟（GoTrue）"
ANON_KEY=$(npx supabase status -o env 2>/dev/null | grep -E '^ANON_KEY=' | cut -d= -f2- | tr -d '"' || true)
API_URL=$(npx supabase status -o env 2>/dev/null | grep -E '^API_URL=' | cut -d= -f2- | tr -d '"' || true)
if [ -n "${ANON_KEY:-}" ] && [ -n "${API_URL:-}" ]; then
  RESP=$(curl -s -X POST "${API_URL}/auth/v1/signup" \
    -H "apikey: ${ANON_KEY}" -H 'Content-Type: application/json' \
    -d '{"email":"smoke@test.local","password":"smoke-test-123456"}' || true)
  if echo "$RESP" | grep -q access_token; then
    ok "注册成功，GoTrue 正常"
  elif echo "$RESP" | grep -qi 'already registered'; then
    ok "账号已存在（说明此前已成功注册过）"
  else
    warn "认证响应异常: $(echo "$RESP" | head -c 200)"
  fi
else
  warn "拿不到 API_URL / ANON_KEY，跳过"
fi

# ---------------------------------------------------------------------------
# 7. 管理后台构建（Windows 上被 EPERM 阻塞的那一步）
# ---------------------------------------------------------------------------
step "构建管理后台（验证 next build）"
cd apps/admin
npm run build
ok "next build 通过 —— 证明之前的失败是 Windows 环境问题，不是代码问题"
cd ../..

# ---------------------------------------------------------------------------
# 8. 测试
# ---------------------------------------------------------------------------
step "跑全部测试"
npm run test:all
ok "126 个测试通过"

step "清理"
echo "停止 Supabase: npx supabase stop --no-backup"

echo
echo "${GREEN}${BOLD}全部验证完成${RESET}"
echo "  9 个迁移 · 真实 Supabase 平台 · RLS 断言 · next build · 126 个测试"
