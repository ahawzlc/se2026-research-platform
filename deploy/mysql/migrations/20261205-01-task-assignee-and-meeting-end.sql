# ==============================================================================
# 存量库增量迁移（V-2 / V-3 表结构补丁，2026-12-05）：任务多负责人与会议提前结束
# ------------------------------------------------------------------------------
# 本脚本只做纯 DDL，为验收反馈卡 #93（任务多负责人）与 #94（会议提前结束）
# 预先落结构；业务读写与数据搬迁归后续 V-2 / V-3 业务 PR，本脚本**不含任何数据回填**：
#   ① 新增 task_assignee 表（多对多；task.assignee_id 列本脚本**不删**，仍保留不动）；
#   ② meeting 加 ended_at（实际结束时间；NULL=未手动结束，仍按 held_at+120 分钟推导）；
#   ③ meeting 加 creator_id（创建人；历史会议回填归 V-3 业务 PR，无法回填为 NULL）；
#   ④ meeting 加 idx_meeting_creator 索引与 meeting_creator_id_fkey 外键。
#
# 用法（部署机上，生产库为 se2026；容器方式：
#   docker compose exec -T mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" se2026 < 本文件）
#   本文件开头已带 SET NAMES utf8mb4：新表与新列的注释含中文，客户端默认字符集若是
#   cp1252/latin1，中文会被二次编码写进库（2026-11-30 线上事故，见 20261120-01 头注释）。
#
# 上线顺序：**先迁移、后合并 PR**（与 20261203-01 同口径，执行方式沿用其 runbook）。
#   合并即自动部署；部署前迁移完成、旧代码仍在跑也不受影响——本脚本只加新表与新可空列，
#   旧代码按显式列名读写，不引用新表新列。**task.assignee_id 本脚本不删**：
#   等 V-2 业务 PR 把代码切到 task_assignee 后，删列与数据搬迁在同一 PR 内完成。
#
# 重复执行的正确姿势（沿用 20261123-01 / 20261127-01 / 20261203-01 的约定）：
#   第一节的 CREATE TABLE IF NOT EXISTS 是幂等的；
#   其余 ADD COLUMN / ADD KEY / ADD CONSTRAINT **不是**幂等的——
#   不带 `-f` 重跑会在第一条 ADD COLUMN 就报 1060 并中止，后面的语句不会执行；
#   带 `-f`（--force）重跑才是「报 4 个预期错误、无副作用」：
#     2 条 ADD COLUMN 报 1060（列已存在：meeting.ended_at、meeting.creator_id）、
#     1 条 ADD KEY 报 1061（索引已存在）、1 条 ADD CONSTRAINT 报 1826（外键已存在）。
#   task_assignee 表及其外键随 CREATE TABLE IF NOT EXISTS 一起被跳过，不报错。
#
# 列顺序：
#   ADD COLUMN 必须带 `AFTER <列名>`，否则新列排在表尾，
#   与全新安装（01-schema.sql）的列顺序不一致。
#   schema-verify 的目标是「升级终态与全新安装同构」，故这里逐列对齐 init SQL 的顺序：
#     meeting: … held_at → ended_at → location …
#     meeting: … minutes_updated_at → creator_id → created_at …
#
# 索引顺序：meeting 新增的 idx_meeting_creator 在 init SQL 里声明在
#   idx_meeting_minutes_editor **之后**，与存量库「原有索引在前、本次新增在后」
#   的创建顺序一致，SHOW CREATE TABLE 才逐字相同。
#   新外键列 creator_id 只建一个索引，外键直接复用它（同 20261203-01 的 meeting 写法）。
#
# 计数：新增 1 张表，全库 25 → 26；新增 3 个外键
#   （task_assignee 2 个 + meeting.creator_id 1 个），全库 44 → 47
#   （口径见 docs/02 外键约束一节）。
#
# 与 01-schema.sql 逐字一致，改口径先改 docs/02 与 init SQL，再同步本文件。
# ==============================================================================

SET NAMES utf8mb4;

# ------------------------------------------------------------------------------
# 第一节：新表 task_assignee（幂等；与 01-schema.sql 任务表之后一致）
#   task.assignee_id 本脚本保留不动，双轨期由业务侧决定读写哪一列。
# ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `task_assignee` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '主键',
  `task_id`    BIGINT UNSIGNED NOT NULL                COMMENT 'task.id',
  `user_id`    BIGINT UNSIGNED NOT NULL                COMMENT 'user.id',
  `created_at` DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `deleted`    TINYINT UNSIGNED NOT NULL DEFAULT 0     COMMENT '逻辑删除：0 正常，1 已删除',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_task_assignee` (`task_id`, `user_id`),
  KEY `idx_task_assignee_user` (`user_id`),
  CONSTRAINT `task_assignee_task_id_fkey` FOREIGN KEY (`task_id`) REFERENCES `task` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `task_assignee_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `user` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='任务负责人（多人对多）';

# ------------------------------------------------------------------------------
# 第二节：meeting 加结束时间列（卡 #94 会议提前结束）
#   存量行全部 NULL：未手动结束，API 仍按 held_at+120 分钟推导状态，行为不变。
# ------------------------------------------------------------------------------
ALTER TABLE `meeting`
  ADD COLUMN `ended_at` DATETIME NULL COMMENT '实际结束时间；NULL=未手动结束，仍按 held_at+120 分钟推导' AFTER `held_at`;

# ------------------------------------------------------------------------------
# 第三节：meeting 加创建人列（卡 #93/#94 权限判定用；历史回填归 V-3 业务 PR）
#   存量行全部 NULL：无法回填，按文档口径 NULL = 全组可管，行为不变。
# ------------------------------------------------------------------------------
ALTER TABLE `meeting`
  ADD COLUMN `creator_id` BIGINT UNSIGNED NULL COMMENT '创建人 user.id；历史会议回填归 V-3 业务 PR，无法回填为 NULL（全组可管）' AFTER `minutes_updated_at`;

# ------------------------------------------------------------------------------
# 第四节：meeting 创建人列的外键与索引
#   可空 → ON DELETE SET NULL（创建人被物理删除后会议保留，指针置空），
#   与 meeting.minutes_updated_by / literature.file_id 同一套写法。
# ------------------------------------------------------------------------------
ALTER TABLE `meeting`
  ADD KEY `idx_meeting_creator` (`creator_id`);

ALTER TABLE `meeting`
  ADD CONSTRAINT `meeting_creator_id_fkey` FOREIGN KEY (`creator_id`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

# ------------------------------------------------------------------------------
# 第五节：校验（逐条执行，期望值见注释；全部与全新安装同构）
# ------------------------------------------------------------------------------
# SELECT COUNT(*) FROM information_schema.tables
#   WHERE table_schema = DATABASE();                                                 -- 期望 26（本次 +1）
# SELECT COUNT(*) FROM information_schema.referential_constraints
#   WHERE constraint_schema = DATABASE();                                            -- 期望 47（本次 +3）
#
# 新表（5 列、3 个索引含主键、2 个外键）：
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'task_assignee';                 -- 期望 5
# SELECT COUNT(DISTINCT index_name) FROM information_schema.statistics
#   WHERE table_schema = DATABASE() AND table_name = 'task_assignee';                 -- 期望 3
# SELECT COUNT(*) FROM information_schema.referential_constraints
#   WHERE constraint_schema = DATABASE() AND constraint_name IN (
#     'task_assignee_task_id_fkey', 'task_assignee_user_id_fkey');                    -- 期望 2
#
# 新列：
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'meeting'
#     AND column_name IN ('ended_at', 'creator_id') AND is_nullable = 'YES';          -- 期望 2
#
# task.assignee_id 保留（本脚本不删）：
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'task'
#     AND column_name = 'assignee_id';                                                -- 期望 1
#
# 存量数据不受影响（本脚本无回填语句）：
# SELECT COUNT(*) FROM meeting WHERE ended_at IS NOT NULL OR creator_id IS NOT NULL;  -- 期望 0
# SELECT COUNT(*) FROM task_assignee;                                                 -- 期望 0
#
# 列顺序（与全新安装同构）：
# SELECT GROUP_CONCAT(column_name ORDER BY ordinal_position SEPARATOR ' ')
#   FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'meeting'
#     AND column_name IN ('held_at', 'ended_at', 'location');                         -- 期望 "held_at ended_at location"
# SELECT GROUP_CONCAT(column_name ORDER BY ordinal_position SEPARATOR ' ')
#   FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'meeting'
#     AND column_name IN ('minutes_updated_at', 'creator_id', 'created_at');          -- 期望 "minutes_updated_at creator_id created_at"
#
# 索引与外键（meeting 新增 1 个索引、1 个外键，与全新安装同构）：
# SELECT COUNT(DISTINCT index_name) FROM information_schema.statistics
#   WHERE table_schema = DATABASE() AND table_name = 'meeting';                       -- 期望 5（PRIMARY / idx_meeting_project / idx_meeting_minutes_file / idx_meeting_minutes_editor / idx_meeting_creator）
# SELECT COUNT(*) FROM information_schema.referential_constraints
#   WHERE constraint_schema = DATABASE()
#     AND constraint_name = 'meeting_creator_id_fkey';                                -- 期望 1
