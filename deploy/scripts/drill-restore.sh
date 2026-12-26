#!/usr/bin/env bash
# ==============================================================================
# 备份恢复演练（卡 O-2，在服务器上手工执行，验证「备份真的能救回来」）
# ------------------------------------------------------------------------------
# 做什么：
#   1. 取最近一次备份（或指定文件），gzip 完整性 + 最小体积预检；
#   2. 起一个一次性 MySQL 容器（无端口映射、随机口令、跑完即删），把备份导入；
#   3. 与生产库逐项比对：表清单 / 外键数 / 索引数 / community_tag 内容（硬校验，
#      不一致=FAIL）；逐表行数（软比对，差异即 RPO 证据——本系统全库逻辑删除，
#      行数只增不减，演练>生产属于可疑反向，单独标出）；
#   4. 记录 RTO（起容器 / 等就绪 / 导入各阶段耗时）与 RPO（备份距今 + 行数差）；
#   5. 抽样打印 user / project / task / community_post 各 3 行供人工目视；
#   6. 报告写到 <backups>/drill-reports/drill-<时间戳>.md，容器与临时数据清理。
#
# 不做什么：不碰生产容器与数据卷（全程只读生产、只写演练容器）。
#
# 用法：
#   /opt/se2026/deploy/scripts/drill-restore.sh                    # 用最近一次备份
#   /opt/se2026/deploy/scripts/drill-restore.sh <备份文件.sql.gz>  # 指定备份
#   KEEP=1 .../drill-restore.sh                                    # 调试：保留演练容器
#
# 退出码：0 演练通过；1 预检失败 / 导入失败 / 任一硬校验失败
# ==============================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/se2026}"
ENV_FILE="${ENV_FILE:-$APP_DIR/deploy/.env.prod}"
BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups/mysql}"
REPORT_DIR="${REPORT_DIR:-$APP_DIR/backups/drill-reports}"
PROD_CONTAINER="${PROD_CONTAINER:-se2026-mysql}"
DRILL_CONTAINER="${DRILL_CONTAINER:-se2026-drill}"
MYSQL_IMAGE="${MYSQL_IMAGE:-mysql:8.0}"
MIN_BYTES="${MIN_BYTES:-1024}"
READY_TIMEOUT="${READY_TIMEOUT:-180}"
KEEP="${KEEP:-0}"

log() { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
die() { log "错误：$*"; FAILED=1; exit 1; }  # 报告与清理统一由 EXIT trap 的 finish 负责，避免二次执行

# get_env 结尾的 || true：ENV_FILE 缺失/无键时不能让 pipefail+set -e 杀脚本
get_env() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true; }

# ---------- 报告收集（无论成败都要落档） ----------
STAMP="$(date '+%Y%m%d-%H%M%S')"
REPORT_FILE="$REPORT_DIR/drill-$STAMP.md"
REPORT=()
R() { REPORT+=("$1"); log "$1"; }
FAILED=0
DRILL_STARTED=0
T_READY=0
T_IMPORT=0

finish() {
  # 先收尾（清理容器、补结论行），再一次性写报告——只写一遍
  if [[ "$DRILL_STARTED" == "1" && "$KEEP" != "1" ]]; then
    docker rm -f "$DRILL_CONTAINER" >/dev/null 2>&1 || true
    log "演练容器 $DRILL_CONTAINER 已清理（KEEP=1 可保留）"
    R "- 演练容器与临时数据：已清理"
  elif [[ "$KEEP" == "1" && "$DRILL_STARTED" == "1" ]]; then
    R "- 演练容器：保留（KEEP=1），调试完请手动 docker rm -f $DRILL_CONTAINER"
  fi
  R ""
  if [[ "$FAILED" == "0" ]]; then
    R "## 结论：**通过** ✅（备份可在约 $(( T_READY + T_IMPORT ))s 内恢复为可用库）"
  else
    R "## 结论：**未通过** ❌（见上方 ❌ 条目；KEEP=1 可保留容器排查）"
  fi
  mkdir -p "$REPORT_DIR"
  { printf '# 备份恢复演练记录 %s\n\n' "$STAMP"; printf '%s\n' "${REPORT[@]}"; } >> "$REPORT_FILE"
  log "报告已写入：$REPORT_FILE"
}
trap finish EXIT

# ---------- 1. 定位备份并预检 ----------
FILE="${1:-$(ls -1t "$BACKUP_DIR"/*.sql.gz 2>/dev/null | head -1 || true)}"
[[ -n "$FILE" ]] || die "未找到备份文件（目录 $BACKUP_DIR 下没有 *.sql.gz），请先执行 backup-mysql.sh 或显式传文件路径"
[[ -f "$FILE" ]] || die "备份文件不存在：$FILE"

SIZE=$(stat -c%s "$FILE" 2>/dev/null || echo 0)
gzip -t "$FILE" 2>/dev/null || die "备份 gzip 完整性校验失败：$FILE"
(( SIZE >= MIN_BYTES )) || die "备份文件异常（仅 ${SIZE} 字节，<${MIN_BYTES}），疑似空备份"

MTIME=$(stat -c%Y "$FILE" 2>/dev/null || echo 0)
AGE_H=$(( ( $(date +%s) - MTIME ) / 3600 ))
AGE_M=$(( ( ( $(date +%s) - MTIME ) % 3600 ) / 60 ))

R "## 基本信息"
R "- 备份文件：\`$FILE\`（$(numfmt --to=iec "$SIZE" 2>/dev/null || echo "${SIZE}B")）"
R "- 备份时间：$(date -d "@$MTIME" '+%F %T' 2>/dev/null || echo "?")（距今 ${AGE_H} 小时 ${AGE_M} 分 → **RPO 上限**）"

# ---------- 2. 生产侧凭据与容器 ----------
PROD_PW="$(get_env MYSQL_ROOT_PASSWORD)"
[[ -n "$PROD_PW" ]] || die "未能从 $ENV_FILE 读取 MYSQL_ROOT_PASSWORD"
docker inspect -f '{{.State.Running}}' "$PROD_CONTAINER" 2>/dev/null | grep -q true \
  || die "生产容器 $PROD_CONTAINER 未运行"

# 查询连接必须显式 utf8mb4：不指定时客户端 character_set_results 协商可能落到
# 拉丁系，服务端把中文转成 '?' 再下发（本地实测）——且两侧同样丢字会让 diff 假通过
prod_q() { docker exec -e MYSQL_PWD="$PROD_PW" "$PROD_CONTAINER" mysql -uroot --default-character-set=utf8mb4 -N -B se2026 -e "$1" 2>/dev/null || true; }

# ---------- 3. 起演练容器（无端口、随机口令、无卷） ----------
DRILL_PW="$(openssl rand -hex 16 2>/dev/null || printf '%s%d' "$(date +%s)"$RANDOM)"
docker rm -f "$DRILL_CONTAINER" >/dev/null 2>&1 || true

T0=$SECONDS
docker run -d --name "$DRILL_CONTAINER" \
  -e MYSQL_ROOT_PASSWORD="$DRILL_PW" \
  "$MYSQL_IMAGE" >/dev/null || die "演练容器启动失败（镜像 $MYSQL_IMAGE 存在吗？）"
DRILL_STARTED=1

# 就绪探测：mysql 官方镜像首次初始化会起临时服务，必须连续两次查询成功才算真就绪
ok=0
for i in $(seq 1 $(( READY_TIMEOUT / 3 ))); do
  if docker exec -e MYSQL_PWD="$DRILL_PW" "$DRILL_CONTAINER" mysql -uroot -N -B -e 'SELECT 1' >/dev/null 2>&1; then
    sleep 2
    if docker exec -e MYSQL_PWD="$DRILL_PW" "$DRILL_CONTAINER" mysql -uroot -N -B -e 'SELECT 1' >/dev/null 2>&1; then
      ok=1; break
    fi
  fi
  sleep 1
done
[[ "$ok" == "1" ]] || die "演练容器 ${READY_TIMEOUT}s 内未就绪"
T_READY=$(( SECONDS - T0 ))

drill_q() { docker exec -e MYSQL_PWD="$DRILL_PW" "$DRILL_CONTAINER" mysql -uroot --default-character-set=utf8mb4 -N -B se2026 -e "$1" 2>/dev/null || true; }

R "- 演练容器：$DRILL_CONTAINER（镜像 $MYSQL_IMAGE，无端口映射、随机口令、无数据卷），就绪耗时 ${T_READY}s"

# ---------- 4. 导入备份（RTO 的主体） ----------
T1=$SECONDS
if ! gunzip -c "$FILE" | docker exec -i -e MYSQL_PWD="$DRILL_PW" "$DRILL_CONTAINER" mysql -uroot --default-character-set=utf8mb4 2>/tmp/drill-import-err.$$; then
  cat /tmp/drill-import-err.$$ >&2 || true; rm -f /tmp/drill-import-err.$$
  die "备份导入演练容器失败（上方为 mysql 报错）"
fi
rm -f /tmp/drill-import-err.$$
T_IMPORT=$(( SECONDS - T1 ))

R "## RTO（从备份文件到可用库）"
R "- 起容器+就绪：${T_READY}s；导入：${T_IMPORT}s；**合计 ${T_READY}s + ${T_IMPORT}s ≈ $(( T_READY + T_IMPORT ))s**（不含从异地取回备份文件的传输时间）"

# ---------- 5. 硬校验：表清单 / 外键 / 索引 / 标签字典 ----------
fail_check() { R "- ❌ $1"; FAILED=1; }
pass_check() { R "- ✅ $1"; }

TABLES_SQL="SELECT table_name FROM information_schema.tables WHERE table_schema='se2026' AND table_type='BASE TABLE' ORDER BY table_name"
FK_SQL="SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='se2026'"
IDX_SQL="SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='se2026'"

R "## 结构校验（硬：不一致=FAIL）"
DIFF_OUT="$(diff <(prod_q "$TABLES_SQL") <(drill_q "$TABLES_SQL") || true)"
if [[ -z "$DIFF_OUT" ]]; then
  pass_check "表清单一致（$(drill_q "$TABLES_SQL" | wc -l) 张）"
else
  fail_check "表清单不一致："
  while IFS= read -r l; do R "    $l"; done <<< "$DIFF_OUT"
fi

PF=$(prod_q "$FK_SQL"); DF=$(drill_q "$FK_SQL")
[[ "$PF" == "$DF" && -n "$PF" ]] && pass_check "外键数一致（${PF} 个）" || fail_check "外键数不一致：生产 ${PF:-?} vs 演练 ${DF:-?}"

PI=$(prod_q "$IDX_SQL"); DI=$(drill_q "$IDX_SQL")
[[ "$PI" == "$DI" && -n "$PI" ]] && pass_check "索引数一致（${PI} 个）" || fail_check "索引数不一致：生产 ${PI:-?} vs 演练 ${DI:-?}"

TAGS_SQL="SELECT id, name FROM community_tag WHERE deleted=0 ORDER BY id"
DIFF_OUT="$(diff <(prod_q "$TAGS_SQL") <(drill_q "$TAGS_SQL") || true)"
if [[ -z "$DIFF_OUT" ]]; then
  pass_check "标签字典内容一致（$(drill_q "$TAGS_SQL" | wc -l) 条，含中文比对）"
else
  fail_check "标签字典不一致（差异如下；若备份后新增过标签属预期，人工确认后可放行）："
  while IFS= read -r l; do R "    $l"; done <<< "$(head -10 <<< "$DIFF_OUT")"
fi

# ---------- 6. 软比对：逐表行数（RPO 证据） ----------
# 全库逻辑删除 → 行数只增不减；「演练>生产」为可疑反向，单独标出
R "## RPO 证据：逐表行数差（软比对）"
R '| 表 | 备份(演练) | 生产(现在) | 差 |'
R '| --- | --- | --- | --- |'
SUSPICIOUS=0
while IFS= read -r t; do
  [[ -n "$t" ]] || continue
  dc=$(drill_q "SELECT COUNT(*) FROM \`$t\`"); dc="${dc:-0}"
  pc=$(prod_q "SELECT COUNT(*) FROM \`$t\`"); pc="${pc:-0}"
  d=$(( dc - pc ))
  mark=""
  if (( d > 0 )); then mark=" ⚠️演练>生产（生产侧有物理删除？）"; SUSPICIOUS=1; fi
  R "| $t | $dc | $pc | $d$mark |"
done < <(drill_q "$TABLES_SQL")
(( SUSPICIOUS == 0 )) && R "" && R "（无反向差异；生产≥备份的差值 = 备份后新写入的数据，即真实 RPO 损失）"

# ---------- 7. 中文抽样：CJK 字节检测 + 样例行 ----------
# HEX() RLIKE 'E[4-9]'：UTF-8 里 E4–E9 只可能是三字节字符（CJK 区）的前导字节，
# 不在命令参数里放中文字面量，规避 Windows/ssh 通道的参数编码坑
R "## 中文与样例（人工目视）"
for pair in "user:nickname" "community_post:title"; do
  tbl="${pair%%:*}"; col="${pair##*:}"
  dc=$(drill_q "SELECT COUNT(*) FROM \`$tbl\` WHERE HEX(\`$col\`) RLIKE 'E[4-9]'"); dc="${dc:-0}"
  pc=$(prod_q "SELECT COUNT(*) FROM \`$tbl\` WHERE HEX(\`$col\`) RLIKE 'E[4-9]'"); pc="${pc:-0}"
  extra=""
  if (( dc < pc )); then extra="（差值为备份后新增）"; fi
  R "- $tbl.$col 含中文字符的行：备份(演练) $dc / 生产(现在) $pc$extra"
done
R ""
R '```'
for tbl in user project task community_post; do
  R "-- $tbl 样例（演练库前 3 行）："
  while IFS= read -r l; do R "  $l"; done < <(drill_q "SELECT * FROM \`$tbl\` ORDER BY id LIMIT 3" 2>/dev/null | cut -c1-200)
done
R '```'

# 硬校验有失败则以 1 退出（EXIT trap 的 finish 只写报告不改退出码）
exit "$FAILED"
