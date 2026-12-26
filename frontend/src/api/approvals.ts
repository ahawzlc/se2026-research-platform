import { http } from './request'
import type { PageQuery, PageResult } from './types'

/** 审批类型：项目立项 / 成果上报（卡 A-1 冻结口径） */
export type ApprovalType = 'project_founding' | 'achievement_report'

/** 审批单状态 */
export type ApprovalStatus = 'pending' | 'approved' | 'rejected'

/** 审批箱：inbox 指定给我审批的 / outbox 我发起的 */
export type ApprovalBox = 'inbox' | 'outbox'

/** 审批单里的双方卡片（只给昵称与头像） */
export interface ApprovalUserCard {
  id: string
  nickname: string
  avatar: string
}

/** 被审批对象摘要 */
export interface ApprovalRefItem {
  type: 'project' | 'achievement'
  id: string
  /** 对象已被删除时为空串 */
  title: string
  projectId: string
  deleted: boolean
}

/** 审批单条目 */
export interface ApprovalItem {
  id: string
  type: ApprovalType
  status: ApprovalStatus
  team: { id: string; name: string }
  ref: ApprovalRefItem
  applicant: ApprovalUserCard
  approver: ApprovalUserCard
  /** 申请说明；未填为空串 */
  note: string
  /** 审批意见（驳回时即驳回理由）；未处理为空串 */
  comment: string
  /** 当前用户能否处理这条审批 */
  canDecide: boolean
  createdAt: string
  /** 未处理为空串 */
  decidedAt: string
}

export interface SubmitApprovalPayload {
  type: ApprovalType
  refId: string
  approverId: string
  /** 申请说明（驳回后重提时建议写明修改点） */
  note?: string
}

export interface DecideApprovalPayload {
  decision: 'approved' | 'rejected'
  /** 驳回时必填（后端校验） */
  comment?: string
}

/** 审批列表（分页；box 默认 inbox；status 逗号分隔多值；teamId 限定到本人所在的课题组） */
export function fetchApprovals(
  query?: PageQuery & { box?: ApprovalBox; status?: string; teamId?: string }
) {
  return http.get<PageResult<ApprovalItem>>('/api/v1/approvals', { params: query })
}

/** 提交审批（存量对象首次提交，或驳回后修改重提） */
export function submitApproval(payload: SubmitApprovalPayload) {
  return http.post<ApprovalItem>('/api/v1/approvals', payload)
}

/** 审批单详情（申请人查看驳回理由即走这里） */
export function fetchApproval(id: string) {
  return http.get<ApprovalItem>(`/api/v1/approvals/${id}`)
}

/** 审批决定（通过 / 驳回；驳回理由必填） */
export function decideApproval(id: string, payload: DecideApprovalPayload) {
  return http.put<ApprovalItem>(`/api/v1/approvals/${id}/decide`, payload)
}
