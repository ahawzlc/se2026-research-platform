# V-2 (#93): move task assignments to task_assignee and remove the legacy column.
# Apply this migration before deploying the V-2 application code so old and new
# binaries never run against incompatible task tables.

SET NAMES utf8mb4;

# Migrate every existing single assignment. Restore a soft-deleted relation if
# an earlier manual run left the unique key present but the relation inactive.
INSERT INTO `task_assignee` (`task_id`, `user_id`)
SELECT `id`, `assignee_id`
FROM `task`
WHERE `assignee_id` IS NOT NULL
ON DUPLICATE KEY UPDATE `deleted` = 0;

ALTER TABLE `task`
  DROP FOREIGN KEY `task_assignee_id_fkey`,
  DROP INDEX `idx_task_assignee`,
  DROP COLUMN `assignee_id`;
