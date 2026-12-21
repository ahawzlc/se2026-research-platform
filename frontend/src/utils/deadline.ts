/**
 * 截止日判断与待办筛选（看板、首页、甘特图、项目卡共用）。
 * 与 TasksView 看板标红同一口径：截止日早于今天且未完成即逾期。
 * 首页待办的三档筛选与临期判断按旧概览页口径原样恢复（Issue #147）。
 */
import type { MilestoneItem } from '@/api/projects'
import type { TaskItem } from '@/api/tasks'

/** 今天（yyyy-MM-dd，取本地日期，与库里 dueDate 同格式） */
export function today(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`
}

function daysLater(n: number, from = new Date()): string {
  const date = new Date(from)
  date.setDate(date.getDate() + n)
  return today(date)
}

/** 已逾期：截止日期早于今天且未完成 */
export function isTaskOverdue(task: TaskItem): boolean {
  return !!task.dueDate && task.status !== 'done' && task.dueDate < today()
}

/** 临期：今天起 3 天内截止且未完成 */
export function isTaskDueSoon(task: TaskItem): boolean {
  return (
    !!task.dueDate &&
    task.status !== 'done' &&
    task.dueDate >= today() &&
    task.dueDate <= daysLater(3)
  )
}

/** 里程碑逾期：未完成且截止日早于今天 */
export function isMilestoneOverdue(milestone: MilestoneItem): boolean {
  return milestone.status !== 'done' && milestone.dueDate < today()
}

/** 首页待办的三档筛选：全部 / 我逾期的 / 本周到期 */
export type TodoFilter = 'all' | 'overdue' | 'week'

/**
 * 首页待办列表的筛选与排序（口径沿用旧概览页）：
 *   - overdue：截止日早于今天；week：今天至本周日（含）；all：全部；
 *   - 按截止日升序，同日按标题，无日期的置底；不改输入数组。
 */
export function filterMyTasks(tasks: TaskItem[], filter: TodoFilter, now = new Date()): TaskItem[] {
  const current = today(now)
  const sunday = new Date(now)
  sunday.setDate(sunday.getDate() + ((7 - sunday.getDay()) % 7))
  const end = today(sunday)
  return tasks
    .filter((task) => {
      if (filter === 'overdue') return !!task.dueDate && task.dueDate < current
      if (filter === 'week') return !!task.dueDate && task.dueDate >= current && task.dueDate <= end
      return true
    })
    .sort((a, b) => {
      if (!a.dueDate && !b.dueDate) return a.title.localeCompare(b.title)
      if (!a.dueDate) return 1
      if (!b.dueDate) return -1
      return a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title)
    })
}
