# ==============================================================================
# 存量库增量迁移（个人画像 v1，2026-12-19）：
#   1. user 表新增 1 列：profile_portrait_visibility
#   2. 新建 user_profile_tag 表（本人勾选展示的研究方向标签）
# ------------------------------------------------------------------------------
# 用法（部署机上，生产库为 se2026；容器方式：
#   docker compose exec -T mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" se2026 < 本文件）
#   本文件不带 USE：库名由部署命令指定（沿用 20261103-01 起的惯例）。
#   开头带 SET NAMES utf8mb4：新列注释含中文，客户端默认字符集若是
#   cp1252/latin1，中文会被二次编码写进库（2026-11-30 线上事故）。
#
# 非幂等提示：
#   ADD COLUMN **不是**幂等的（建表那句是 CREATE TABLE IF NOT EXISTS，幂等）——
#   不带 `-f` 重跑会在第一条 ADD COLUMN 报 1060 并中止。
#   带 `-f`（--force）重跑：「列已存在」一条预期错误，无副作用。
#
# 列顺序：
#   ADD COLUMN 必须带 `AFTER <列名>`，否则新列排在表尾，
#   与全新安装（01-schema.sql）的列顺序不一致。
#   schema-verify 的目标是「升级终态与全新安装同构」，故对齐 init SQL 的顺序：
#     profile_show_stats → profile_portrait_visibility → created_at
#
# 默认值：
#   'full'（完全可见）与三个 show 开关默认 1 的口径一致；
#   存量行由 DEFAULT 自动补齐，本脚本无需数据回填。
#
# 对接口径（三档可见度，仅约束「他人视角」）：
#   full   完全可见：日粒度方格 + 数字 + 方向标签明细
#   coarse 仅粗粒度：同样的方格形状，但不给任何数字、提示与图例
#   hidden 完全不可见：画像板块整体不返回
#   本人视角永远返回全量，不受本列影响（与 profile_show_* 的规则一致）。
#
# 上线顺序：**先迁移、后合并 PR**（与 20261203-01 / 20261217-01 同口径）。
#   旧代码不引用新列/新表，先迁移不影响仍在运行的旧版本。
#
# 与 01-schema.sql 的定义逐字一致；改口径先改 docs/02 与 init SQL，再同步本文件。
# 本次新增 1 张表、1 个外键：全库表数 27 → 28，外键总数 47 → 48。
# ==============================================================================

SET NAMES utf8mb4;

# ------------------------------------------------------------------------------
# 第一节：user 表加列（带 AFTER，保证列顺序与全新安装一致）
# ------------------------------------------------------------------------------
ALTER TABLE `user`
  ADD COLUMN `profile_portrait_visibility` VARCHAR(20) NOT NULL DEFAULT 'full' COMMENT '个人画像可见度：full 完全可见 / coarse 仅粗粒度 / hidden 不可见' AFTER `profile_show_stats`;

# ------------------------------------------------------------------------------
# 第二节：新建 user_profile_tag 表
# ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `user_profile_tag` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '主键',
  `user_id`    BIGINT UNSIGNED NOT NULL                COMMENT '用户',
  `tag`        VARCHAR(50)     NOT NULL                COMMENT '展示的研究方向标签（取自本人文献标签原文）',
  `sort_order` INT             NOT NULL DEFAULT 0      COMMENT '展示顺序，升序',
  `created_at` DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `updated_at` DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  `deleted`    TINYINT UNSIGNED NOT NULL DEFAULT 0      COMMENT '逻辑删除：0 正常，1 已删除',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_profile_tag` (`user_id`, `tag`),
  KEY `idx_user_profile_tag_user` (`user_id`),
  CONSTRAINT `user_profile_tag_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `user` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='个人画像展示标签';

# ------------------------------------------------------------------------------
# 第三节：校验（逐条执行，期望值见注释）
# ------------------------------------------------------------------------------
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'user'
#     AND column_name = 'profile_portrait_visibility'
#     AND column_type = 'varchar(20)' AND is_nullable = 'NO' AND column_default = 'full';   -- 期望 1
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'user';                                -- 期望 16
# SELECT GROUP_CONCAT(column_name ORDER BY ordinal_position SEPARATOR ' ')
#   FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'user'
#     AND column_name IN ('profile_show_stats','profile_portrait_visibility','created_at');
#   -- 期望 profile_show_stats profile_portrait_visibility created_at
# SELECT COUNT(*) FROM information_schema.tables
#   WHERE table_schema = DATABASE() AND table_name = 'user_profile_tag';                    -- 期望 1
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'user_profile_tag';                    -- 期望 7
# SELECT COUNT(*) FROM information_schema.referential_constraints
#   WHERE constraint_schema = DATABASE();                                                   -- 期望 48
