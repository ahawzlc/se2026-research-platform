#!/usr/bin/env bash
# 在服务器上执行一次：备份 → 录入自举数据（四个账号 + SE2026 课题组与项目）→ 打印计数
#
#   export SEED_PASSWORD='<四个账号的密码>'      # 或 SEED_PASSWORD_FILE=存密码的文件
#   bash run-on-server.sh
#
# 可选：RUN_IN_CONTAINER=1 强制借 node 容器跑（服务器上没有 node 时自动走这条路）
set -euo pipefail
umask 077
cd "$(dirname "$0")"

APP_DIR="${APP_DIR:-/opt/se2026}"
ENV_FILE="${ENV_FILE:-$APP_DIR/deploy/.env.prod}"
BACKUP_SCRIPT="${BACKUP_SCRIPT:-$APP_DIR/deploy/scripts/backup-mysql.sh}"
[[ -f "$ENV_FILE" ]] || { echo "缺少 $ENV_FILE"; exit 1; }
if [[ -z "${SEED_PASSWORD:-}" && -f "${SEED_PASSWORD_FILE:-}" ]]; then
  SEED_PASSWORD="$(tr -d '\r\n' < "$SEED_PASSWORD_FILE")"
fi
: "${SEED_PASSWORD:?请先 export SEED_PASSWORD=<四个账号的密码>}"
export SEED_PASSWORD

# .env.prod 里的值原样读出（去掉可能有的引号），不回显
get_env() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }

DB_CONTAINER="${DB_CONTAINER:-se2026-mysql}"
DB_NAME="${DB_NAME:-$(get_env MYSQL_DATABASE)}"
DB_ROOT_PASSWORD="${DB_ROOT_PASSWORD:-$(get_env MYSQL_ROOT_PASSWORD)}"
WEB_PORT="${WEB_PORT:-$(get_env WEB_PORT)}"; WEB_PORT="${WEB_PORT:-80}"
BASE="${BASE:-http://127.0.0.1:${WEB_PORT}/api/v1}"
export BASE DB_CONTAINER DB_NAME DB_ROOT_PASSWORD SEED_SCOPED=1

run_seed() { # run_seed [status]
  if [[ "${RUN_IN_CONTAINER:-0}" != "1" ]] && command -v node >/dev/null 2>&1; then
    STATE_FILE="$PWD/.state.prod.json" node seed.mjs "$@"
  else
    # 没有 node：借 node 容器跑脚本。挂 docker 套接字是为了能 docker exec 进数据库盖时间戳
    docker run --rm --network host \
      -v /var/run/docker.sock:/var/run/docker.sock \
      -v "$PWD:/work" -w /work \
      -e BASE -e DB_CONTAINER -e DB_NAME -e DB_ROOT_PASSWORD -e SEED_SCOPED -e SEED_PASSWORD \
      -e STATE_FILE=/work/.state.prod.json \
      node:22-alpine sh -c 'apk add --no-cache docker-cli >/dev/null && node seed.mjs '"$@"
  fi
}

echo '== 1/3 备份数据库'
if [[ -x "$BACKUP_SCRIPT" ]]; then
  CONTAINER="$DB_CONTAINER" "$BACKUP_SCRIPT"
else
  echo "跳过：找不到 $BACKUP_SCRIPT"
fi

echo '== 2/3 录入'
run_seed

echo '== 3/3 核对'
run_seed status
