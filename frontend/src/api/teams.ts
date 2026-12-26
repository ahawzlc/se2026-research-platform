import { http } from './request'
import type { PageQuery, PageResult } from './types'

/** 「我的课题组」条目（对应后端 MyTeamItem） */
export interface MyTeamItem {
  id: string
  name: string
  description: string
  /** 本人在该组的角色：owner / admin / member */
  role: string
  joinedAt: string
  /** 在组成员数（GET /teams/my 返回；建组 / 入组返回里没有） */
  memberCount?: number
}

/** 建组返回（组长之后可在成员管理页通过「查看邀请码」随时重看） */
export interface CreatedTeam {
  id: string
  name: string
  description: string
  inviteCode: string
  ownerId: string
  createdAt: string
}

export interface TeamMemberItem {
  /** 用户 id（字符串，勿当数字运算） */
  userId: string
  username: string
  nickname: string
  avatar: string
  email: string
  role: string
  joinedAt: string
}

/** 可分配角色；owner 不通过接口修改 */
export type AssignableRole = 'admin' | 'member'

/** 退出课题组返回（仅剩组长一人时自动解散，dissolved 为 true） */
export interface LeaveTeamResult {
  left: boolean
  dissolved: boolean
}

/** 创建课题组 */
export function createTeam(payload: { name: string; description?: string }) {
  return http.post<CreatedTeam>('/api/v1/teams', payload)
}

/** 凭邀请码入组 */
export function joinTeam(inviteCode: string) {
  return http.post<MyTeamItem>('/api/v1/teams/join', { inviteCode })
}

/** 我加入的课题组列表 */
export function fetchMyTeams() {
  return http.get<MyTeamItem[]>('/api/v1/teams/my')
}

/** 查看课题组邀请码（仅组长；可随时重看） */
export function fetchTeamInviteCode(teamId: string) {
  return http.get<{ inviteCode: string }>(`/api/v1/teams/${teamId}/invite-code`)
}

/** 课题组成员列表（分页） */
export function fetchTeamMembers(teamId: string, query?: PageQuery) {
  return http.get<PageResult<TeamMemberItem>>(`/api/v1/teams/${teamId}/members`, {
    params: query
  })
}

/** 修改成员角色（仅组长） */
export function updateMemberRole(teamId: string, userId: string, role: AssignableRole) {
  return http.put<TeamMemberItem>(`/api/v1/teams/${teamId}/members/${userId}/role`, { role })
}

/** 退出课题组（组长多人需先转让；仅剩组长本人时退出并解散） */
export function leaveTeam(teamId: string) {
  return http.post<LeaveTeamResult>(`/api/v1/teams/${teamId}/leave`)
}

/** 转让组长身份（仅组长；原组长降为管理员） */
export function transferTeamOwner(teamId: string, newOwnerUserId: string) {
  return http.put<TeamMemberItem>(`/api/v1/teams/${teamId}/owner`, { newOwnerUserId })
}

/** 移除课题组成员（仅组长） */
export function removeTeamMember(teamId: string, userId: string) {
  return http.delete<{ removed: boolean }>(`/api/v1/teams/${teamId}/members/${userId}`)
}
