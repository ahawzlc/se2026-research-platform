# ==============================================================================
# 存量库增量迁移（线② 卡 A-1，2026-12-03）：第三阶段表结构冻结
# ------------------------------------------------------------------------------
# 一次并入四条线第三阶段要用的全部结构（按 12-01 会议约定，此后本阶段不再改表）：
#   ① 新增 approval 表（审批单：项目立项 / 成果上报）；
#   ② project、achievement 各加 approval_status（none / pending / approved / rejected，
#      默认 none——存量数据与未提交审批的新对象行为不变）；
#   ③ meeting 加纪要 7 列（minutes / minutes_status / minutes_source / minutes_error /
#      minutes_file_id / minutes_updated_by / minutes_updated_at），供线③ 卡 M-1+ 使用；
#   ④ message 加可空 refs JSON 列，供线③ 卡 C-2（沟通引用）按需落库；
#   ⑤ notification.type / ref_type 的列注释扩展（新增三类审批通知与 approval 来源），不动数据。
#
# 用法（部署机上，生产库为 se2026；容器方式：
#   docker compose exec -T mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" se2026 < 本文件）
#   本文件开头已带 SET NAMES utf8mb4：新表与新列的注释含中文，客户端默认字符集若是
#   cp1252/latin1，中文会被二次编码写进库（2026-11-30 线上事故，见 20261120-01 头注释）。
#
# 上线顺序：**先迁移、后合并 PR**（与 20261123-01 同口径）。
#   新代码的 Prisma Client 会读写这些新列，合并即自动部署，所以迁移必须在部署之前；
#   反过来，迁移后、部署前仍在运行的旧代码不受影响——它只按显式列名读写，
#   新列全部带默认值或可空，新表没有任何旧代码引用。
#
# 重复执行的正确姿势（沿用 20261123-01 / 20261127-01 的约定）：
#   第一节的 CREATE TABLE IF NOT EXISTS 与第六节的 MODIFY COLUMN 是幂等的；
#   其余 ADD COLUMN / ADD KEY / ADD CONSTRAINT **不是**幂等的——
#   不带 `-f` 重跑会在第一条 ADD COLUMN 就报 1060 并中止，后面的语句不会执行；
#   带 `-f`（--force）重跑才是「报 14 个预期错误、无副作用」：
#     10 条 ADD COLUMN 报 1060（列已存在：project 1 + achievement 1 + meeting 7 + message 1）、
#     2 条 ADD KEY 报 1061（索引已存在）、2 条 ADD CONSTRAINT 报 1826（外键已存在）。
#   approval 表的外键随 CREATE TABLE IF NOT EXISTS 一起被跳过，不报错。
#
# 列顺序：
#   ADD COLUMN 必须带 `AFTER <列名>`，否则新列排在表尾，
#   与全新安装（01-schema.sql）的列顺序不一致。
#   schema-verify 的目标是「升级终态与全新安装同构」，故这里逐列对齐 init SQL 的顺序：
#     project:     … status → approval_status → start_date …
#     achievement: … file_id → approval_status → created_at …
#     meeting:     … content → minutes → minutes_status → minutes_source → minutes_error
#                  → minutes_file_id → minutes_updated_by → minutes_updated_at → created_at …
#     message:     … ref_type → ref_id → refs → created_at …
#
# 索引顺序：meeting 新增的两个 KEY 在 init SQL 里声明在 idx_meeting_project **之后**，
#   与存量库「原有索引在前、本次新增在后」的创建顺序一致，SHOW CREATE TABLE 才逐字相同。
#   两个新外键列上各只建一个索引，外键直接复用它（同 20261127-01 的 message.file_id）。
#
# 计数：新增 1 张表，全库 24 → 25；新增 5 个外键
#   （approval 3 个 + meeting 2 个），全库 39 → 44（口径见 docs/02 外键约束一节）。
#
# 与 01-schema.sql 逐字一致，改口径先改 docs/02 与 init SQL，再同步本文件。
# ==============================================================================

SET NAMES utf8mb4;

# ------------------------------------------------------------------------------
# 第一节：新表 approval（幂等；与 01-schema.sql 第七节一致）
# ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `approval` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '主键',
  `team_id`      BIGINT UNSIGNED NOT NULL                COMMENT '所属课题组 team.id（审批随被审批对象归属，可见性与操作权限按本组校验）',
  `type`         VARCHAR(30)     NOT NULL                COMMENT '审批类型：project_founding 项目立项审批 / achievement_report 成果上报审批',
  `ref_type`     VARCHAR(30)     NOT NULL                COMMENT '被审批对象的表：project / achievement（由 type 决定）；多态引用不建外键',
  `ref_id`       BIGINT UNSIGNED NOT NULL                COMMENT '被审批对象主键（project.id / achievement.id）',
  `applicant_id` BIGINT UNSIGNED NOT NULL                COMMENT '申请人 user.id',
  `approver_id`  BIGINT UNSIGNED NOT NULL                COMMENT '指定审批人 user.id（提交时须为该课题组组长或管理员，且不能是申请人本人）',
  `status`       VARCHAR(20)     NOT NULL DEFAULT 'pending' COMMENT '状态：pending 待审批 / approved 已通过 / rejected 已驳回（通过 / 驳回为终态；驳回后重提新增一行，旧行留作历史）',
  `note`         VARCHAR(500)    NOT NULL DEFAULT ''     COMMENT '申请说明（申请人提交时填写）',
  `comment`      VARCHAR(500)    NOT NULL DEFAULT ''     COMMENT '审批意见（审批人的结论说明；驳回时必填，即驳回理由）',
  `decided_at`   DATETIME        NULL                    COMMENT '审批时间（通过或驳回时写入）',
  `created_at`   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `updated_at`   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  `deleted`      TINYINT UNSIGNED NOT NULL DEFAULT 0     COMMENT '逻辑删除：0 正常，1 已删除',
  PRIMARY KEY (`id`),
  KEY `idx_approval_approver` (`approver_id`, `status`),
  KEY `idx_approval_applicant` (`applicant_id`, `status`),
  KEY `idx_approval_ref` (`ref_type`, `ref_id`),
  KEY `idx_approval_team` (`team_id`),
  CONSTRAINT `approval_team_id_fkey` FOREIGN KEY (`team_id`) REFERENCES `team` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `approval_applicant_id_fkey` FOREIGN KEY (`applicant_id`) REFERENCES `user` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `approval_approver_id_fkey` FOREIGN KEY (`approver_id`) REFERENCES `user` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='审批单（项目立项 / 成果上报）';

# ------------------------------------------------------------------------------
# 第二节：project / achievement 加审批状态列（存量行全部是 none，不需要回填）
# ------------------------------------------------------------------------------
ALTER TABLE `project`
  ADD COLUMN `approval_status` VARCHAR(20) NOT NULL DEFAULT 'none' COMMENT '审批状态：none 未走审批 / pending 审批中 / approved 已通过 / rejected 已驳回；由审批服务随审批单同步维护（卡 A-1）' AFTER `status`;

ALTER TABLE `achievement`
  ADD COLUMN `approval_status` VARCHAR(20) NOT NULL DEFAULT 'none' COMMENT '审批状态：none 未走审批 / pending 审批中 / approved 已通过 / rejected 已驳回；由审批服务随审批单同步维护（卡 A-1）' AFTER `file_id`;

# ------------------------------------------------------------------------------
# 第三节：meeting 加纪要列（线③ 卡 M-1+；存量行：无纪要、状态 none，不需要回填）
# ------------------------------------------------------------------------------
ALTER TABLE `meeting`
  ADD COLUMN `minutes` LONGTEXT NULL COMMENT '会议纪要 / AI 总结正文（Markdown；待办行写作 - [ ]，转任务后回写 - [x]（#任务id））' AFTER `content`;

ALTER TABLE `meeting`
  ADD COLUMN `minutes_status` VARCHAR(20) NOT NULL DEFAULT 'none' COMMENT '纪要状态：none 无 / pending 生成中（异步任务处理中）/ ready 已生成 / failed 生成失败' AFTER `minutes`;

ALTER TABLE `meeting`
  ADD COLUMN `minutes_source` VARCHAR(20) NOT NULL DEFAULT '' COMMENT '纪要来源：manual 人工编辑 / discussion 由讨论区消息生成 / document 由上传文档经 AI 生成 / audio 由上传音频经 AI 生成；无纪要为空串' AFTER `minutes_status`;

ALTER TABLE `meeting`
  ADD COLUMN `minutes_error` VARCHAR(500) NOT NULL DEFAULT '' COMMENT '生成失败的原因（minutes_status = failed 时写入，可直接展示给用户）' AFTER `minutes_source`;

ALTER TABLE `meeting`
  ADD COLUMN `minutes_file_id` BIGINT UNSIGNED NULL COMMENT '生成纪要所用的会议文档 / 音频附件 file.id（走统一文件上传）' AFTER `minutes_error`;

ALTER TABLE `meeting`
  ADD COLUMN `minutes_updated_by` BIGINT UNSIGNED NULL COMMENT '最后编辑纪要的人 user.id（人工保存或发起 AI 生成的人）' AFTER `minutes_file_id`;

ALTER TABLE `meeting`
  ADD COLUMN `minutes_updated_at` DATETIME NULL COMMENT '纪要最后更新时间' AFTER `minutes_updated_by`;

# ------------------------------------------------------------------------------
# 第四节：meeting 纪要列的索引与外键
#   外键口径：两列都可空 → ON DELETE SET NULL（附件或用户被物理删除后纪要正文保留，
#   指针置空），与 literature.file_id / message.file_id 同一套写法。
# ------------------------------------------------------------------------------
ALTER TABLE `meeting`
  ADD KEY `idx_meeting_minutes_file` (`minutes_file_id`);

ALTER TABLE `meeting`
  ADD KEY `idx_meeting_minutes_editor` (`minutes_updated_by`);

ALTER TABLE `meeting`
  ADD CONSTRAINT `meeting_minutes_file_id_fkey` FOREIGN KEY (`minutes_file_id`) REFERENCES `file` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `meeting`
  ADD CONSTRAINT `meeting_minutes_updated_by_fkey` FOREIGN KEY (`minutes_updated_by`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

# ------------------------------------------------------------------------------
# 第五节：message 加引用卡片列（线③ 卡 C-2 按需落库；存量行全部为 NULL）
# ------------------------------------------------------------------------------
ALTER TABLE `message`
  ADD COLUMN `refs` JSON NULL COMMENT '引用卡片数组（线③ 卡 C-2）：[{"type":"project|achievement|literature","id":"…"}]；未引用为 NULL，多态引用不建外键（卡 A-1 预留）' AFTER `ref_id`;

# ------------------------------------------------------------------------------
# 第六节：notification 列注释扩展（仅注释，不动类型与数据；幂等）
#   全新安装的 init SQL 已是新注释，这里用 MODIFY COLUMN 同步，使升级库的
#   SHOW CREATE TABLE 与全新安装逐字一致（同 20261120-01 的 conversation.type）。
# ------------------------------------------------------------------------------
ALTER TABLE `notification`
  MODIFY COLUMN `type` VARCHAR(30) NOT NULL
  COMMENT '类型：team_apply / team_apply_approved / team_apply_rejected / friend_request / friend_accepted / meeting_upcoming（F-2 占位）/ approval_submitted / approval_approved / approval_rejected（卡 A-1 审批流）';

ALTER TABLE `notification`
  MODIFY COLUMN `ref_type` VARCHAR(30) NULL
  COMMENT '跳转来源对象类型（community_post / friendship / meeting / conversation / approval），多态引用不建外键';

# ------------------------------------------------------------------------------
# 第七节：校验（逐条执行，期望值见注释；全部与全新安装同构）
# ------------------------------------------------------------------------------
# SELECT COUNT(*) FROM information_schema.tables
#   WHERE table_schema = DATABASE();                                                 -- 期望 25（本次 +1）
# SELECT COUNT(*) FROM information_schema.referential_constraints
#   WHERE constraint_schema = DATABASE();                                            -- 期望 44（本次 +5）
#
# 新表（14 列、5 个索引含主键、3 个外键）：
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'approval';                      -- 期望 14
# SELECT COUNT(DISTINCT index_name) FROM information_schema.statistics
#   WHERE table_schema = DATABASE() AND table_name = 'approval';                      -- 期望 5
# SELECT COUNT(*) FROM information_schema.referential_constraints
#   WHERE constraint_schema = DATABASE() AND constraint_name IN (
#     'approval_team_id_fkey', 'approval_applicant_id_fkey', 'approval_approver_id_fkey');  -- 期望 3
#
# 新列：
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name IN ('project', 'achievement')
#     AND column_name = 'approval_status' AND column_default = 'none';                -- 期望 2
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'meeting'
#     AND column_name LIKE 'minutes%';                                               -- 期望 7
# SELECT COUNT(*) FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'message'
#     AND column_name = 'refs' AND data_type = 'json';                                -- 期望 1
#
# 存量数据不受影响：
# SELECT COUNT(*) FROM project WHERE approval_status <> 'none'
#   UNION ALL SELECT COUNT(*) FROM achievement WHERE approval_status <> 'none'
#   UNION ALL SELECT COUNT(*) FROM meeting WHERE minutes IS NOT NULL OR minutes_status <> 'none'
#   UNION ALL SELECT COUNT(*) FROM message WHERE refs IS NOT NULL;                    -- 期望四行全是 0
#
# 列顺序（与全新安装同构）：
# SELECT GROUP_CONCAT(column_name ORDER BY ordinal_position SEPARATOR ' ')
#   FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'project'
#     AND column_name IN ('status', 'approval_status', 'start_date');                 -- 期望 "status approval_status start_date"
# SELECT GROUP_CONCAT(column_name ORDER BY ordinal_position SEPARATOR ' ')
#   FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'achievement'
#     AND column_name IN ('file_id', 'approval_status', 'created_at');                -- 期望 "file_id approval_status created_at"
# SELECT GROUP_CONCAT(column_name ORDER BY ordinal_position SEPARATOR ' ')
#   FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'meeting'
#     AND column_name IN ('content', 'minutes', 'minutes_status', 'minutes_source',
#                         'minutes_error', 'minutes_file_id', 'minutes_updated_by',
#                         'minutes_updated_at', 'created_at');                        -- 期望 "content minutes minutes_status minutes_source minutes_error minutes_file_id minutes_updated_by minutes_updated_at created_at"
# SELECT GROUP_CONCAT(column_name ORDER BY ordinal_position SEPARATOR ' ')
#   FROM information_schema.columns
#   WHERE table_schema = DATABASE() AND table_name = 'message'
#     AND column_name IN ('ref_type', 'ref_id', 'refs', 'created_at');                -- 期望 "ref_type ref_id refs created_at"
#
# 索引与外键（meeting 新增 2 个索引、2 个外键，与全新安装同构）：
# SELECT COUNT(DISTINCT index_name) FROM information_schema.statistics
#   WHERE table_schema = DATABASE() AND table_name = 'meeting';                       -- 期望 4（PRIMARY / idx_meeting_project / idx_meeting_minutes_file / idx_meeting_minutes_editor）
# SELECT COUNT(*) FROM information_schema.referential_constraints
#   WHERE constraint_schema = DATABASE()
#     AND constraint_name IN ('meeting_minutes_file_id_fkey', 'meeting_minutes_updated_by_fkey');  -- 期望 2
