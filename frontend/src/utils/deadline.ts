/**
 * 截止日与逾期判断（看板、首页、甘特图、项目卡共用）。
 * 与 TasksView 看板标红同一口径：截止日早于今天且未完成即逾期。
 */
import type { MilestoneItem } from '@/api/projects'
import type { TaskItem } from '@/api/tasks'

/** 今天（yyyy-MM-dd，取本地日期，与库里 dueDate 同格式） */
export function today(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`
}

/** 已逾期：截止日期早于今天且未完成 */
export function isTaskOverdue(task: TaskItem): boolean {
  return !!task.dueDate && task.status !== 'done' && task.dueDate < today()
}

/** 里程碑逾期：未完成且截止日早于今天 */
export function isMilestoneOverdue(milestone: MilestoneItem): boolean {
  return milestone.status !== 'done' && milestone.dueDate < today()
}
