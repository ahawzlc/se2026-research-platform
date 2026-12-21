# ==============================================================================
# 存量库增量迁移（Issue #132 个人主页板块级展示开关，2026-12-17）：
#   user 表新增 3 列：profile_show_teams / profile_show_achievements / profile_show_stats
# ------------------------------------------------------------------------------
# 用法（部署机上，生产库为 se2026；容器方式：
#   docker compose exec -T mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" se2026 < 本文件）
#   本文件不带 USE：库名由部署命令指定（沿用 20261103-01 起的惯例）。
#   开头带 SET NAMES utf8mb4：新列注释含中文，客户端默认字符集若是
#   cp1252/latin1，中文会被二次编码写进库（2026-11-30 线上事故）。
#
# 非幂等提示：
#   本文件里的 ADD COLUMN **不是**幂等的——
#   不带 `-f` 重跑会在第一条 ADD COLUMN 就报 1060 并中止，
#   后面几条语句根本不会执行。
#   带 `-f`（--force）重跑才是「报 3 个预期错误、无副作用」：
#   3 条 ADD COLUMN 均报 1060（列已存在），其余语句继续执行完毕。
#
# 列顺序：
#   ADD COLUMN 必须带 `AFTER <列名>`，否则新列排在表尾，
#   与全新安装（01-schema.sql）的列顺序不一致。
#   schema-verify 的目标是「升级终态与全新安装同构」，故这里对齐 init SQL 的顺序：
#     profile_visibility → profile_show_teams → profile_show_achievements
#     → profile_show_stats → created_at
#
# 默认值：
#   三开关默认展示（1），与 profile_visibility 默认 public 一致；
#   存量行由 DEFAULT 1 自动补齐，本脚本无需数据回填。
#
# 对接口径：板块开关叠加在主页可见范围（profile_visibility）档位之上；
#   开关仅控制「是否对他人展示」，本人始终可见。
#
# 上线顺序：**先迁移、后合并 PR**（与 20261203-01 / 20261205-01 / 20261213-01 同口径）。
#   旧代码不引用新列，先迁移不影响仍在运行的旧版本。
#
# 与 01-schema.sql 的 user 表定义逐字一致，改口径先改 docs/02 与 init SQL，再同步本文件；
# 本次不新增索引与外键，全库外键总数仍为 47。
# ==============================================================================

SET NAMES utf8mb4;

# ------------------------------------------------------------------------------
# 第一节：加列（带 AFTER，保证列顺序与全新安装一致）
# ------------------------------------------------------------------------------
ALTER TABLE `user`
  ADD COLUMN `profile_show_teams` TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '个人主页板块展示开关：1 展示 / 0 仅本人可见（Issue #132）' AFTER `profile_visibility`;

ALTER TABLE `user`
  ADD COLUMN `profile_show_achievements` TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '个人主页板块展示开关：1 展示 / 0 仅本人可见（Issue #132）' AFTER `profile_show_teams`;

ALTER TABLE `user`
  ADD COLUMN `profile_show_stats` TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '个人主页板块展示开关：1 展示 / 0 仅本人可见（Issue #132）' AFTER `profile_show_achievements`;

# ------------------------------------------------------------------------------
# 第二节：校验（逐条执行，期望值见注释）
# ------------------------------------------------------------------------------
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'user'
#     AND column_name IN ('profile_show_teams','profile_show_achievements','profile_show_stats'); -- 期望 3
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'user'
#     AND column_name IN ('profile_show_teams','profile_show_achievements','profile_show_stats')
#     AND column_type = 'tinyint unsigned' AND is_nullable = 'NO' AND column_default = '1';        -- 期望 3
# SELECT GROUP_CONCAT(column_name ORDER BY ordinal_position SEPARATOR ' ')
#   FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'user'
#     AND column_name IN ('profile_visibility','profile_show_teams','profile_show_achievements','profile_show_stats','created_at');
#   -- 期望 profile_visibility profile_show_teams profile_show_achievements profile_show_stats created_at
# SELECT COUNT(*) FROM information_schema.referential_constraints
#   WHERE constraint_schema = DATABASE();                                    -- 期望 47（本次未加外键）
# SELECT COUNT(*) FROM `user` WHERE `profile_show_teams` <> 1 OR `profile_show_achievements` <> 1 OR `profile_show_stats` <> 1;
#   -- 期望 0（存量行默认均为展示）
