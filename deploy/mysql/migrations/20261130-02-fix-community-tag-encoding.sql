# ==============================================================================
# 存量库增量迁移（2026-11-30 全量自测缺陷 2）：
#   修复 community_tag 标签字典的中文乱码
# ------------------------------------------------------------------------------
# 现象：组队广场的标签 chip 与筛选下拉显示 äº’è­”ç½‘+ / æŒ‘æˆ˜æ¯ 之类字符，不可读。
# 成因：migrations/20261120-01-add-community-notify.sql 的第三节 INSERT 之前没有
#       SET NAMES utf8mb4。若执行时客户端连接字符集是 cp1252（Windows 控制台默认），
#       MySQL 会把脚本里的 UTF-8 中文按单字节解释、再以 utf8mb4 编码存库，等于编了
#       两遍（'互' = E4 BA 92 → 'ä' 'º' '\u0092'）。
#       init/01-schema.sql 因为开头自带 SET NAMES utf8mb4 未受影响，故只有增量环境坏。
#       根因已在该文件开头补上 SET NAMES utf8mb4。
# 影响范围：仅 community_tag.name 的 8 行字典。community_post_tag 通过 tag_id 关联，
#           id 不变，因此无需动关联表，帖子与标签的对应关系自动恢复。
# 用法（部署机上，生产库为 se2026）：
#   docker compose -f docker-compose.prod.yml exec -T mysql \
#     mysql -uroot -p"$MYSQL_ROOT_PASSWORD" se2026 < 本文件
# 幂等：每条 UPDATE 都带 name <> 目标值 条件，可重复执行。
# ==============================================================================

SET NAMES utf8mb4;

# 第一节：执行前自检（建议先单独跑这一句，确认 id 与乱码的对应关系符合预期）
# SELECT `id`, `name`, `category` FROM `community_tag` ORDER BY `id`;

# 第二节：按 id + category 双重校验回填正确中文
#   id 与 20261120-01 第三节 VALUES 的顺序一一对应（1..8）。
#   若某实例的 id 与此不符（例如中途删过行），先按第一节的输出调整条件，或改用
#   文末注释里的通用还原语句。category 一并校验，避免 id 漂移时改错行。
UPDATE `community_tag` SET `name` = '互联网+'  WHERE `id` = 1 AND `category` = 'competition' AND `name` <> '互联网+';
UPDATE `community_tag` SET `name` = '挑战杯'   WHERE `id` = 2 AND `category` = 'competition' AND `name` <> '挑战杯';
UPDATE `community_tag` SET `name` = '数学建模' WHERE `id` = 3 AND `category` = 'competition' AND `name` <> '数学建模';
UPDATE `community_tag` SET `name` = '大创项目' WHERE `id` = 4 AND `category` = 'competition' AND `name` <> '大创项目';
UPDATE `community_tag` SET `name` = '蓝桥杯'   WHERE `id` = 5 AND `category` = 'competition' AND `name` <> '蓝桥杯';
UPDATE `community_tag` SET `name` = '软件工程' WHERE `id` = 6 AND `category` = 'course'      AND `name` <> '软件工程';
UPDATE `community_tag` SET `name` = '毕业设计' WHERE `id` = 7 AND `category` = 'course'      AND `name` <> '毕业设计';
UPDATE `community_tag` SET `name` = '课程设计' WHERE `id` = 8 AND `category` = 'course'      AND `name` <> '课程设计';

# 第三节：校验（逐条执行，期望值见注释）
# 期望：8 行，name 全部为正确中文
# SELECT `id`, `name`, `category` FROM `community_tag` ORDER BY `id`;
# 期望：0
# SELECT COUNT(*) AS unexpected FROM `community_tag`
#  WHERE `category` IN ('competition','course')
#    AND `name` NOT IN ('互联网+','挑战杯','数学建模','大创项目','蓝桥杯','软件工程','毕业设计','课程设计');

# ------------------------------------------------------------------------------
# 附：若 id 与第二节假设不符，可用下面的通用还原语句（先备份该表再执行）。
#     原理是把 cp1252 单字节还原成原始字节序列，再按 UTF-8 解码；只更新「还原后
#     正好等于某个字典名」的行，因此不会误伤本就正确的行。
#     注意：MySQL 对 cp1252 中未定义字节（0x81/0x8D/0x8F/0x90/0x9D）的处理依版本
#     而异，执行前务必先跑 SELECT 预览：
#
#   SELECT `id`, `name`,
#          CONVERT(BINARY(CONVERT(`name` USING cp1252)) USING utf8mb4) AS fixed
#     FROM `community_tag` WHERE `category` IN ('competition','course');
#
#   UPDATE `community_tag` t
#     JOIN (SELECT `id`,
#                  CONVERT(BINARY(CONVERT(`name` USING cp1252)) USING utf8mb4) AS fixed
#             FROM `community_tag`
#            WHERE `category` IN ('competition','course')) x ON x.`id` = t.`id`
#     JOIN (SELECT '互联网+' AS n, 'competition' AS c
#           UNION ALL SELECT '挑战杯',   'competition'
#           UNION ALL SELECT '数学建模', 'competition'
#           UNION ALL SELECT '大创项目', 'competition'
#           UNION ALL SELECT '蓝桥杯',   'competition'
#           UNION ALL SELECT '软件工程', 'course'
#           UNION ALL SELECT '毕业设计', 'course'
#           UNION ALL SELECT '课程设计', 'course') d
#       ON d.n = x.fixed AND d.c = t.`category`
#      SET t.`name` = d.n;
# ------------------------------------------------------------------------------
