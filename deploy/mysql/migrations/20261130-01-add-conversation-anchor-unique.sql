# ==============================================================================
# 存量库增量迁移（线③ PR #51 评审 N5，2026-11-30）：conversation 加锚定唯一索引
# ------------------------------------------------------------------------------
# 用途：让「一个业务对象只有一个锚定会话」由数据库保证。
#   背景：ensureAnchorConversation 是「先查、查不到再建」，注释里写的是
#   「并发创建时唯一索引兜底」，但 conversation 表上并没有唯一索引——
#   并发时两个请求都查不到、都插入，于是同一个会议/项目/任务
#   被建出两个会话，之后的消息散在两个会话里。
#   实测：6 场还没有讨论区的会议各同时发两个「创建/获取讨论区」，
#   6 场全部建出了两个会话（PR #51 的 CDP 黄金路径脚本也栽在这里）。
#
# 覆盖的锚定类型（ref 非空的会话）：
#   type='meeting'  ref_type='meeting'  ref_id=meeting.id
#   type='group'    ref_type='project'  ref_id=project.id
#   type='comment'  ref_type='task'     ref_id=task.id
# 私信（type='private'）的 ref_type / ref_id 都是 NULL，
# MySQL 的唯一索引允许多行 NULL，故不受影响。
#
# ⚠️ 有存量重复时建唯一索引会直接报 1062 并中止。本脚本第一节自带检查：
#   有重复就以「表不存在」的错误主动中止（报错信息里是
#   __conversation_anchor_duplicates_found_dedupe_first__）。
#   真出现重复时，先把重复会话合并（保留 id 最小的那个，把 message 与
#   conversation_member 迁过去）再重跑本脚本。
#
# 用法（部署机上，生产库为 se2026；容器方式：
#   docker compose exec -T mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" se2026 < 本文件）
#   本文件开头已带 SET NAMES utf8mb4。
#
# 重复执行：ADD UNIQUE KEY 不是幂等的——
#   不带 `-f` 重跑会在第一节的重复检查通过后、于第二节报 1061 并中止；
#   带 `-f`（--force）重跑是「报预期错误、无副作用」。
#
# 索引声明顺序：init SQL 里本索引排在 idx_conversation_ref 之后，
#   与存量库「原有索引在前、本次新增在后」的创建顺序一致，
#   SHOW CREATE TABLE 才逐字相同（schema-verify 断言两条路径同构）。
# ==============================================================================

SET NAMES utf8mb4;

# ------------------------------------------------------------------------------
# 第一节：存量重复检查（幂等；有重复就主动报错中止，提示先合并）
#   ref 为 NULL 的私信不参与唯一性，这里也一并排除。
# ------------------------------------------------------------------------------
SET @dup_rows := (
  SELECT COUNT(*) FROM (
    SELECT `type`, `ref_type`, `ref_id`
    FROM `conversation`
    WHERE `ref_type` IS NOT NULL AND `ref_id` IS NOT NULL
    GROUP BY `type`, `ref_type`, `ref_id`
    HAVING COUNT(*) > 1
  ) d
);
SET @guard := IF(
  @dup_rows = 0,
  'SELECT 1',
  'SELECT * FROM `__conversation_anchor_duplicates_found_dedupe_first__`'
);
PREPARE guard FROM @guard;
EXECUTE guard;
DEALLOCATE PREPARE guard;

# ------------------------------------------------------------------------------
# 第二节：加唯一索引
# ------------------------------------------------------------------------------
ALTER TABLE `conversation`
  ADD UNIQUE KEY `uk_conversation_anchor` (`type`, `ref_type`, `ref_id`);

# ------------------------------------------------------------------------------
# 第三节：校验（逐条执行，期望值见注释）
# ------------------------------------------------------------------------------
# 索引在、且唯一（non_unique = 0）：
# SELECT COUNT(DISTINCT index_name) FROM information_schema.statistics
#   WHERE table_schema = DATABASE() AND table_name = 'conversation'
#     AND index_name = 'uk_conversation_anchor';                                -- 期望 1
# SELECT non_unique FROM information_schema.statistics
#   WHERE table_schema = DATABASE() AND table_name = 'conversation'
#     AND index_name = 'uk_conversation_anchor' LIMIT 1;                        -- 期望 0
# 索引总数（与全新安装同构）：
# SELECT COUNT(DISTINCT index_name) FROM information_schema.statistics
#   WHERE table_schema = DATABASE() AND table_name = 'conversation';            -- 期望 3（PRIMARY / idx_conversation_ref / uk_conversation_anchor）
#
# 重复检查（期望 0）：
# SELECT COUNT(*) FROM (
#   SELECT type, ref_type, ref_id FROM conversation
#   WHERE ref_type IS NOT NULL AND ref_id IS NOT NULL
#   GROUP BY type, ref_type, ref_id HAVING COUNT(*) > 1
# ) d;
