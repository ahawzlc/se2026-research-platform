import type { Component } from 'vue'
import type { AchievementApprovalStatus, AchievementType } from '@/api/achievements'
import type { ReadStatus } from '@/api/literatures'
import type { ProjectApprovalStatus, ProjectStatus } from '@/api/projects'
import type { DimensionKey } from '@/views/landing/participation'

// 三个 dashboard 共用的入参类型、状态文案与项目卡快捷入口

/** 图标底座的色相，与 IconTile 的 tint 取值一致 */
export type TileTint = 'cobalt' | 'sky' | 'teal' | 'amber' | 'coral' | 'violet' | 'peach'

export interface GreetStat {
  label: string
  value: number | string
  to: string
  icon: Component
  tint: TileTint
}

export interface GreetAction {
  title: string
  to: string
  icon?: Component
  primary?: boolean
}

/** 热力图选中某一天后，这一天里的协作动作（由个人 dashboard 按各课题组明细汇出） */
export interface HeatDayEvent {
  dim: DimensionKey
  title: string
  projectName: string
  /** 北京时间 yyyy-MM-dd HH:mm:ss */
  at: string
}

export const teamPath = (teamId: string): string => `/teams/${teamId}`
export const projectPath = (projectId: string): string => `/projects/${projectId}`

/** 项目卡上的快捷入口 */
export const PROJECT_ENTRIES = [
  { title: '看板', path: '/tasks', icon: 'SquareKanban' },
  { title: '甘特', path: '/gantt', icon: 'ChartGantt' },
  { title: '文献', path: '/literatures', icon: 'BookOpen' },
  { title: '会议', path: '/meetings', icon: 'CalendarDays' },
  { title: '成果', path: '/achievements', icon: 'Award' }
] as const

/** 出了 dashboard 的入口都带上项目作用域 */
export function projectEntries(projectId: string): { title: string; path: string; icon: string }[] {
  return PROJECT_ENTRIES.map((entry) => ({
    ...entry,
    path: `${entry.path}?projectId=${projectId}`
  }))
}

/** 项目状态的 chip 文案与色 */
export const PROJECT_STATUS: Record<ProjectStatus, { label: string; cls: string }> = {
  planning: { label: '未开始', cls: 'gx-chip--neutral' },
  active: { label: '进行中', cls: 'gx-chip--cobalt' },
  finished: { label: '已结题', cls: 'gx-chip--neutral' },
  archived: { label: '已归档', cls: 'gx-chip--neutral' }
}

/** 立项审批状态优先于项目状态：待审批 / 已驳回单独成 chip */
export function projectChip(project: {
  status: ProjectStatus
  approvalStatus: ProjectApprovalStatus
}): { text: string; cls: string } {
  if (project.approvalStatus === 'pending') return { text: '待审批', cls: 'gx-chip--amber' }
  if (project.approvalStatus === 'rejected') return { text: '已驳回', cls: 'gx-chip--coral' }
  const meta = PROJECT_STATUS[project.status]
  return { text: meta.label, cls: meta.cls }
}

export const READ_STATE: Record<ReadStatus, { label: string; cls: string }> = {
  unread: { label: '未读', cls: 'gx-chip--neutral' },
  reading: { label: '阅读中', cls: 'gx-chip--amber' },
  read: { label: '已读', cls: 'gx-chip--teal' }
}

export const ACH_TYPE: Record<AchievementType, string> = {
  paper: '论文',
  patent: '专利',
  software: '软件',
  award: '奖项',
  other: '其他'
}

export const ACH_STATE: Record<AchievementApprovalStatus, { label: string; cls: string }> = {
  none: { label: '已登记', cls: 'gx-chip--neutral' },
  pending: { label: '待审批', cls: 'gx-chip--amber' },
  approved: { label: '已通过', cls: 'gx-chip--teal' },
  rejected: { label: '已驳回', cls: 'gx-chip--coral' }
}
