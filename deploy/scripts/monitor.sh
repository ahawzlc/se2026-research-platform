#!/usr/bin/env bash
# ==============================================================================
# 服务器监控与告警（卡 O-1，在服务器上由 cron 调用）
# ------------------------------------------------------------------------------
# 检查项（7 个）：
#   web      站点首页（Nginx）返回 HTTP 200
#   api      /api/v1/health 返回 200 且 database=connected（数据库连通）
#   docker-* 三个容器（mysql / backend / web）处于 running 状态
#   disk     磁盘使用率 >= 阈值（默认 90%）
#   mem      可用内存 < 阈值（默认 300MB）
#
# 告警策略：
#   - 连续 FAIL_THRESHOLD（默认 2）次失败才告警，避免网络抖动误报
#   - 持续失败期间不重复告警；恢复后补发一条恢复通知
#   - 告警发到飞书 / 企业微信群机器人 webhook，单行文本（服务器无需 jq）
#   - 未配置 webhook 时只记日志，状态机照常运转（脚本可先上、机器人后配）
#
# 用法（服务器 root crontab，两条实现 30 秒一查、满足「1 分钟内告警」）：
#   * * * * * /opt/se2026/deploy/scripts/monitor.sh
#   * * * * * sleep 30 && /opt/se2026/deploy/scripts/monitor.sh
#
# 凭据：ALERT_WEBHOOK_URL / ALERT_WEBHOOK_TYPE 优先取环境变量，
#       否则从 deploy/.env.prod 读取（600 权限，不入库，与备份脚本同口径）
# ==============================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/se2026}"
ENV_FILE="${ENV_FILE:-$APP_DIR/deploy/.env.prod}"
BASE_URL="${BASE_URL:-http://127.0.0.1:80}"
BASE_URL="${BASE_URL%/}"   # 去掉误配的尾部斜杠，避免拼出 // 双斜杠
CONTAINERS="${CONTAINERS:-se2026-mysql se2026-backend se2026-web}"
FAIL_THRESHOLD="${FAIL_THRESHOLD:-2}"
DISK_PATH="${DISK_PATH:-/}"
DISK_THRESHOLD="${DISK_THRESHOLD:-90}"
MEM_MIN_MB="${MEM_MIN_MB:-300}"
STATE_DIR="${STATE_DIR:-$APP_DIR/monitor/state}"
LOG_DIR="${LOG_DIR:-$APP_DIR/monitor/logs}"
LOG_KEEP_DAYS="${LOG_KEEP_DAYS:-30}"
HOST_LABEL="${HOST_LABEL:-82.156.156.94}"
CURL_TIMEOUT="${CURL_TIMEOUT:-10}"

log() { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }

# webhook 凭据：环境变量 > .env.prod > 空（空则降级为只记日志）
# 注意结尾的 || true：ENV_FILE 不存在/无此键时 grep 返回 1，pipefail 下会把
# 赋值语句变失败、set -e 直接杀掉整个脚本（webhook 是可选项，必须兜住）
get_env() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true; }
WEBHOOK_URL="${ALERT_WEBHOOK_URL:-$(get_env ALERT_WEBHOOK_URL)}"
WEBHOOK_TYPE="${ALERT_WEBHOOK_TYPE:-$(get_env ALERT_WEBHOOK_TYPE)}"
WEBHOOK_TYPE="${WEBHOOK_TYPE:-feishu}"   # feishu | wecom

NOW="$(date '+%F %T')"
mkdir -p "$STATE_DIR" "$LOG_DIR"
chmod 700 "$STATE_DIR" 2>/dev/null || true
LOG_FILE="$LOG_DIR/monitor-$(date '+%Y%m%d').log"

# 巡检输出默认写当日日志（cron 无需再配重定向）；
# MONITOR_STDOUT=1 时改为打到标准输出，供手工调试 / 本地测试用
if [[ "${MONITOR_STDOUT:-0}" != "1" ]]; then
  exec >> "$LOG_FILE" 2>&1
fi

# 发送一条告警/恢复消息（单行文本，去掉会破坏 JSON 的字符，不依赖 jq）
send() {
  local msg="$1"
  if [[ -z "$WEBHOOK_URL" ]]; then
    log "（未配置 ALERT_WEBHOOK_URL，仅记日志）$msg"
    return 0
  fi
  local safe payload code
  safe=$(printf '%s' "$msg" | tr -d '"\\')
  if [[ "$WEBHOOK_TYPE" == "wecom" ]]; then
    payload=$(printf '{"msgtype":"text","text":{"content":"%s"}}' "$safe")
  else
    payload=$(printf '{"msg_type":"text","content":{"text":"%s"}}' "$safe")
  fi
  # payload 走 stdin（--data-binary @-）：绕开 Windows 下 curl 参数会被按 ANSI
  # 代码页转码、中文变 U+FFFD 的坑；Linux 上行为与 -d 完全一致
  code=$(printf '%s' "$payload" | curl -m "$CURL_TIMEOUT" -s -o /dev/null -w '%{http_code}' \
    -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK_URL" || true)
  if [[ "$code" == "200" ]]; then
    log "webhook 已发送（HTTP $code）：$msg"
  else
    log "webhook 发送失败（HTTP ${code:-000}）：$msg"
  fi
}

# 状态机：记一次检查结果，决定是否告警 / 发恢复通知
#   用法：record <id> <中文名> <0成功|1失败> <当前值> <目标>
record() {
  local id="$1" name="$2" ok="$3" value="$4" target="$5"
  local f="$STATE_DIR/$id.fail" a="$STATE_DIR/$id.alerted"
  if [[ "$ok" == "0" ]]; then
    if [[ -f "$a" ]]; then
      send "【SE2026 监控恢复】检查项=$name | 当前值=$value | 服务器=$HOST_LABEL | 时间=$NOW"
      rm -f "$a"
      log "恢复正常：$name（$value）"
    fi
    rm -f "$f"
    SUMMARY="$SUMMARY $id=OK"
  else
    local n=0
    if [[ -f "$f" ]]; then
      n=$(tr -cd '0-9' < "$f" || true)
      n="${n:-0}"
    fi
    n=$((n + 1))
    printf '%s\n' "$n" > "$f"
    if (( n >= FAIL_THRESHOLD )) && [[ ! -f "$a" ]]; then
      touch "$a"
      send "【SE2026 监控告警】检查项=$name | 状态=连续${n}次失败 | 当前值=$value | 目标=$target | 服务器=$HOST_LABEL | 时间=$NOW"
      log "触发告警：$name 连续${n}次失败（$value，目标 $target）"
    fi
    SUMMARY="$SUMMARY $id=FAIL($n)"
  fi
}

SUMMARY=""

# --- 1. 站点首页（Nginx + 前端静态资源）---
http_code=$(curl -m "$CURL_TIMEOUT" -s -o /dev/null -w '%{http_code}' "$BASE_URL/" 2>/dev/null || true)
if [[ "$http_code" == "200" ]]; then
  record web "站点首页" 0 "HTTP $http_code" "$BASE_URL/"
else
  record web "站点首页" 1 "HTTP ${http_code:-000}" "$BASE_URL/"
fi

# --- 2. 后端健康检查（含数据库连通性）---
health=$(curl -m "$CURL_TIMEOUT" -s -w '\n%{http_code}' "$BASE_URL/api/v1/health" 2>/dev/null || true)
health_code="${health##*$'\n'}"
if [[ "$health_code" == "200" ]] && printf '%s' "$health" | grep -q '"database": *"connected"'; then
  record api "后端健康检查" 0 "HTTP $health_code 数据库连通" "$BASE_URL/api/v1/health"
else
  record api "后端健康检查" 1 "HTTP ${health_code:-000} 未连通" "$BASE_URL/api/v1/health"
fi

# --- 3. 容器状态（docker 命令不可用时跳过，不误报）---
if command -v docker >/dev/null 2>&1; then
  for c in $CONTAINERS; do
    status=$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null || true)
    if [[ "$status" == "running" ]]; then
      record "docker-$c" "容器 $c" 0 "running" "docker inspect $c"
    else
      record "docker-$c" "容器 $c" 1 "state=${status:-不存在}" "docker inspect $c"
    fi
  done
else
  log "跳过容器检查（docker 命令不可用）"
fi

# --- 4. 磁盘使用率 ---
# 不固定取第 5 列：部分环境（如 Git Bash 的 df）列数与 POSIX 不同，取带 % 的那一列
disk_pct=$(df -P "$DISK_PATH" 2>/dev/null | awk 'NR==2{for(i=1;i<=NF;i++) if($i ~ /%/){gsub(/%/,"",$i); print $i; exit}}' || true)
if [[ -n "$disk_pct" ]] && (( disk_pct < DISK_THRESHOLD )); then
  record disk "磁盘使用率" 0 "${disk_pct}% (<${DISK_THRESHOLD}%)" "$DISK_PATH"
elif [[ -n "$disk_pct" ]]; then
  record disk "磁盘使用率" 1 "已用 ${disk_pct}% (>=${DISK_THRESHOLD}%)" "$DISK_PATH"
else
  log "跳过磁盘检查（df 未返回 $DISK_PATH 的数据）"
fi

# --- 5. 可用内存（free 不可用时跳过，不误报）---
mem_avail=$(free -m 2>/dev/null | awk '/^Mem:/{print $7}' || true)
if [[ -n "$mem_avail" ]]; then
  if (( mem_avail >= MEM_MIN_MB )); then
    record mem "可用内存" 0 "${mem_avail}MB (>=${MEM_MIN_MB}MB)" "free -m"
  else
    record mem "可用内存" 1 "仅剩 ${mem_avail}MB (<${MEM_MIN_MB}MB)" "free -m"
  fi
else
  log "跳过内存检查（free 命令不可用）"
fi

# --- 收尾：记一行巡检摘要，清理过期日志 ---
log "巡检完成：$SUMMARY"
deleted=$(find "$LOG_DIR" -maxdepth 1 -name 'monitor-*.log' -type f -mtime +"$LOG_KEEP_DAYS" -print -delete 2>/dev/null | wc -l || true)
if (( deleted > 0 )); then
  log "清理过期日志 ${deleted} 个（保留 ${LOG_KEEP_DAYS} 天）"
fi

exit 0
