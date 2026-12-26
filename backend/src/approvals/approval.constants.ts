/**
 * 审批常量（线②，卡 A-1）。
 *
 * 取值与 docs/01「审批中心」、docs/02 第八节 approval 表的列注释保持一致；
 * 长度上限取自列定义（VARCHAR），改列必须先改 docs/02。
 */

/** 审批类型：project_founding 项目立项审批 / achievement_report 成果上报审批 */
export const APPROVAL_TYPES = [
  'project_founding',
  'achievement_report',
] as const;
export type ApprovalType = (typeof APPROVAL_TYPES)[number];

/** 被审批对象的表（多态引用列 ref_type，不建外键） */
export const APPROVAL_REF_TYPES = ['project', 'achievement'] as const;
export type ApprovalRefType = (typeof APPROVAL_REF_TYPES)[number];

/** 审批单状态：pending 待审批 / approved 已通过 / rejected 已驳回（后两者为终态） */
export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** 可以作为审批结论的状态 */
export const APPROVAL_DECISIONS = ['approved', 'rejected'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/**
 * 被审批对象自己那一列 approval_status 的取值：
 * none 未走审批（存量对象与未提交审批的新对象）/ pending 审批中 / approved / rejected
 */
export const REF_APPROVAL_STATUSES = [
  'none',
  'pending',
  'approved',
  'rejected',
] as const;
export type RefApprovalStatus = (typeof REF_APPROVAL_STATUSES)[number];

/** 列表的两个箱子：inbox 指定给我审批的 / outbox 我发起的 */
export const APPROVAL_BOXES = ['inbox', 'outbox'] as const;
export type ApprovalBox = (typeof APPROVAL_BOXES)[number];

/** approval.note / approval.comment VARCHAR(500) */
export const APPROVAL_TEXT_MAX = 500;

/**
 * 通知标题里被审批对象名称的上限（超长以省略号结尾）。
 * 通知标题总长上限 200：称呼最长 50 + 固定文案约 25 + 《》与省略号，60 是留足余量的取值。
 */
export const APPROVAL_TITLE_SUBJECT_MAX = 60;

/** 有资格审批的组内角色（与 team_member.role 的取值一致） */
export const APPROVER_ROLES = ['owner', 'admin'] as const;

/** 每种审批类型对应的对象表与文案 */
export const APPROVAL_TYPE_META: Record<
  ApprovalType,
  { refType: ApprovalRefType; noun: string; label: string }
> = {
  project_founding: { refType: 'project', noun: '项目', label: '立项审批' },
  achievement_report: {
    refType: 'achievement',
    noun: '成果',
    label: '上报审批',
  },
};
