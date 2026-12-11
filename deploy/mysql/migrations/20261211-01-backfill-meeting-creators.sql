# V-3 (#94): backfill meeting creators from immutable creation activity records.
# The schema (meeting.ended_at / creator_id and its FK) is supplied by PR #98.
# This migration changes data only; meetings without a matching event remain NULL.
# NULL creator_id intentionally means any current team member may manage the legacy meeting.
# If duplicate meeting_create events exist, choose the earliest timestamp, then lowest id.

SET NAMES utf8mb4;

UPDATE `meeting` AS m
JOIN `project` AS p ON p.`id` = m.`project_id`
SET m.`creator_id` = (
  SELECT al.`user_id`
  FROM `activity_log` AS al
  WHERE al.`type` = 'meeting_create'
    AND al.`ref_type` = 'meeting'
    AND al.`ref_id` = m.`id`
    AND al.`team_id` = p.`team_id`
  ORDER BY al.`created_at` ASC, al.`id` ASC
  LIMIT 1
)
WHERE m.`creator_id` IS NULL
  AND EXISTS (
    SELECT 1
    FROM `activity_log` AS al
    WHERE al.`type` = 'meeting_create'
      AND al.`ref_type` = 'meeting'
      AND al.`ref_id` = m.`id`
      AND al.`team_id` = p.`team_id`
  );
