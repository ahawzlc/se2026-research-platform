/**
 * 通知中心常量（卡 G-1）。
 *
 * type 取值与 docs/01「通知中心」、docs/02 notification 表注释保持一致；
 * 新增类型必须三处同步（docs/01 → docs/02 → 本文件），并知会调用方所在的线。
 */

/** 通知类型；meeting_upcoming 由线④ F-2 的 Cron 在会前一小时推送；approval_* 由线② 卡 A-1 的审批流推送。 */
export const NOTIFICATION_TYPES = [
  'team_apply',
  'team_apply_approved',
  'team_apply_rejected',
  'friend_request',
  'friend_accepted',
  'meeting_upcoming',
  'approval_submitted',
  'approval_approved',
  'approval_rejected',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** 跳转来源对象类型（多态引用列，不建外键，见 docs/02）；approval 为审批单，refId 即审批单 id */
export const NOTIFICATION_REF_TYPES = [
  'community_post',
  'friendship',
  'meeting',
  'conversation',
  'approval',
] as const;

export type NotificationRefType = (typeof NOTIFICATION_REF_TYPES)[number];

/** 通知标题长度上限（与 notification.title VARCHAR(200) 对齐） */
export const NOTIFICATION_TITLE_MAX = 200;
