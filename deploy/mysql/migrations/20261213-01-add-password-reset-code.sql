# ==============================================================================
# 存量库增量迁移（Issue #117 忘记密码，2026-12-13）：新增 password_reset_code 表
# ------------------------------------------------------------------------------
# 目的：
#   「忘记密码」需要短期一次性验证码。验证码只存 HMAC-SHA256(JWT_SECRET,
#   userId:code) 的 hex，不存明文；有效期 10 分钟，使用后写 used_at 作废。
#
# 前提：
#   - 线上库为 MySQL 8.0（与 deploy/mysql/init/01-schema.sql 同源）；
#   - 本脚本只做纯 DDL，不含数据回填；
#   - 新表 Structure、索引、外键与 01-schema.sql 第八节逐字一致，
#     改口径先改 docs/02 与 init SQL，再同步本文件。
#
# 用法（部署机上，生产库为 se2026；容器方式：
#   docker compose exec -T mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" se2026 < 本文件）
#   本文件不带 USE：库名由部署命令指定（沿用 20261103-01 起的惯例）。
#   开头带 SET NAMES utf8mb4：新表注释含中文，客户端默认字符集若是
#   cp1252/latin1，中文会被二次编码写进库（2026-11-30 线上事故）。
#
# 变更清单：
#   ① 新增 password_reset_code 表（6 列、3 个索引含主键、1 个外键）；
#   ② 时间列全部 DATETIME(3)：验证码 TTL 仅 10 分钟，必须保留毫秒精度
#      （#115 曾因 DATETIME(0) 毫秒进位出过事故）。
#
# 上线顺序：**先迁移、后合并 PR**（与 20261203-01 / 20261205-01 同口径）。
#   旧代码不引用新表，先迁移不影响仍在运行的旧版本。
#
# 重复执行：CREATE TABLE IF NOT EXISTS 幂等，重跑安全（表已存在则跳过）。
#
# 计数：新增 1 张表，全库 26 → 27；新增 1 个外键，全库 46 → 47
#   （46 为 20261210-01 任务多负责人切换移除旧 task.assignee_id 外键后的现值，
#    口径见 docs/02 外键约束一节与 schema-verify 断言）。
# ==============================================================================

SET NAMES utf8mb4;

# ------------------------------------------------------------------------------
# 第一节：新表 password_reset_code（幂等；与 01-schema.sql 第八节一致）
# ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `password_reset_code` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '主键',
  `user_id`    BIGINT UNSIGNED NOT NULL                COMMENT '用户 user.id',
  `code_hash`  VARCHAR(100)    NOT NULL                COMMENT 'HMAC-SHA256(JWT_SECRET, userId:code) hex',
  `expires_at` DATETIME(3)     NOT NULL                COMMENT '过期时间（10 分钟 TTL）',
  `used_at`    DATETIME(3)     NULL                    COMMENT '使用时间；NULL 表示未使用',
  `created_at` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  PRIMARY KEY (`id`),
  KEY `idx_prc_user` (`user_id`),
  KEY `idx_prc_expires` (`expires_at`),
  CONSTRAINT `password_reset_code_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `user` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='密码重置验证码';

# ------------------------------------------------------------------------------
# 第二节：校验（逐条执行，期望值见注释；全部与全新安装同构）
# ------------------------------------------------------------------------------
# 全库表数 / 外键数：
# SELECT COUNT(*) FROM information_schema.tables
#   WHERE table_schema = DATABASE();                                                 -- 期望 27（本次 +1）
# SELECT COUNT(*) FROM information_schema.referential_constraints
#   WHERE constraint_schema = DATABASE();                                            -- 期望 47（本次 +1）
#
# 新表（6 列、3 个索引含主键、1 个外键）：
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'password_reset_code';          -- 期望 6
# SELECT COUNT(DISTINCT index_name) FROM information_schema.statistics
#   WHERE table_schema = DATABASE() AND table_name = 'password_reset_code';          -- 期望 3
# SELECT COUNT(*) FROM information_schema.referential_constraints
#   WHERE constraint_schema = DATABASE()
#     AND constraint_name = 'password_reset_code_user_id_fkey';                                           -- 期望 1
#
# 毫秒精度（#115 防复发）：三个时间列必须都是 DATETIME(3)
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'password_reset_code'
#     AND column_name IN ('expires_at', 'used_at', 'created_at')
#     AND data_type = 'datetime' AND datetime_precision = 3;                          -- 期望 3
#
# 可空性 / 默认值：
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'password_reset_code'
#     AND column_name = 'used_at' AND is_nullable = 'YES';                            -- 期望 1
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'password_reset_code'
#     AND column_name = 'expires_at' AND is_nullable = 'NO';                          -- 期望 1
#
# 存量数据不受影响（本脚本无 DML）：
# SELECT COUNT(*) FROM password_reset_code;                                          -- 期望 0
