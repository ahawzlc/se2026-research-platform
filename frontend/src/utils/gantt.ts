import type { MilestoneItem, ProjectItem } from '@/api/projects'
import { isMilestoneOverdue, today } from '@/utils/overview'

const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000

export interface GanttRow {
  id: string
  name: string
  start: string
  end: string
  status: MilestoneItem['status']
  overdue: boolean
}

/** 展示状态：已完成优先于日期，未完成才可能逾期。 */
export function ganttStatusLabel(row: Pick<GanttRow, 'status' | 'overdue'>): string {
  if (row.status === 'done') return '已完成'
  return row.overdue ? '已逾期' : '进行中'
}

/** 通过图表数据索引取得里程碑行；today 等非里程碑 series 不产生跳转目标。 */
export function getGanttRowForClick(
  rows: readonly GanttRow[],
  seriesIndex: number,
  dataIndex: number
): GanttRow | null {
  if (seriesIndex !== 0 || !Number.isInteger(dataIndex)) return null
  return rows[dataIndex] ?? null
}

/** 跨年时间轴使用完整日期，避免 01-05 在 12-29 之后造成歧义。 */
export function formatGanttAxisDate(value: number, includeYear: boolean): string {
  const date = new Date(value)
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return includeYear ? `${year}-${month}-${day}` : `${month}-${day}`
}

export function ganttRangeCrossesYear(range: { min: number; max: number }): boolean {
  return new Date(range.min).getUTCFullYear() !== new Date(range.max).getUTCFullYear()
}

/** 项目无有效跨度时，为里程碑构造可见且有上下文的7日回溯区间。 */
export function buildGanttRows(project: ProjectItem, milestones: MilestoneItem[]): GanttRow[] {
  return milestones
    .filter((milestone) => !!milestone.dueDate)
    .map((milestone) => {
      const startDate = project.startDate
      const hasValidProjectRange = !!startDate && startDate < milestone.dueDate
      return {
        id: milestone.id,
        name: milestone.name,
        start: hasValidProjectRange ? startDate : daysBefore(milestone.dueDate, 7),
        end: milestone.dueDate,
        status: milestone.status,
        overdue: isMilestoneOverdue(milestone)
      }
    })
    .sort(
      (a, b) =>
        a.end.localeCompare(b.end) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
    )
}

function daysBefore(value: string, days: number): string {
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day - days))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(
    date.getUTCDate()
  ).padStart(2, '0')}`
}

export function toGanttTime(value: string): number {
  return new Date(`${value}T00:00:00.000Z`).getTime()
}

/** 保证“今天”参考线位于图表范围内，并在两侧留出可读边距。 */
export function getGanttDateRange(
  rows: readonly GanttRow[],
  currentDate = today()
): { min: number; max: number } {
  const currentTime = toGanttTime(currentDate)
  if (rows.length === 0) {
    return {
      min: currentTime - 7 * DAY_IN_MILLISECONDS,
      max: currentTime + 30 * DAY_IN_MILLISECONDS
    }
  }

  const { min, max } = rows.reduce(
    (range, row) => ({
      min: Math.min(range.min, toGanttTime(row.start)),
      max: Math.max(range.max, toGanttTime(row.end))
    }),
    { min: currentTime, max: currentTime }
  )

  return {
    min: min - 7 * DAY_IN_MILLISECONDS,
    max: max + 7 * DAY_IN_MILLISECONDS
  }
}
