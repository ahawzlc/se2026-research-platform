/**
 * 三个 dashboard 共用的时间格式化。
 *
 * 接口里的日期与时刻都是北京时间（yyyy-MM-dd 或 yyyy-MM-dd HH:mm:ss），
 * 展示时直接按字面量取年月日与时分，与浏览器所在的时区无关；
 * 「今天 / 昨天」按北京日历日算。
 */
import type { DimensionKey } from '@/views/landing/participation'
import type { ParticipationEvent } from '@/api/stats'

/** 北京时间「今天」，yyyy-MM-dd，与浏览器时区无关 */
export function bjToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now)
}

const pad2 = (value: number): string => String(value).padStart(2, '0')

/** 北京日历日平移 n 天（可为负），yyyy-MM-dd → yyyy-MM-dd */
export function bjDayShift(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const next = new Date(Date.UTC(y, m - 1, d + days))
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`
}

export const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** yyyy-MM-dd 是星期几（按日历日算，与时区无关） */
export function weekdayOf(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return WEEKDAYS[new Date(y, m - 1, d).getDay()]
}

/** 会议行上的日子：今天 / 明天 / 周一… */
export function dayName(date: string, today = bjToday()): string {
  if (date === today) return '今天'
  if (date === bjDayShift(today, 1)) return '明天'
  return weekdayOf(date)
}

/** 北京时刻（yyyy-MM-dd HH:mm:ss → HH:mm） */
export function hhmm(at: string): string {
  return at.slice(11, 16)
}

/** 短日期（yyyy-MM-dd → M/d；空串原样返回） */
export function mdLabel(date: string): string {
  if (!date) return ''
  const [, m, d] = date.split('-').map(Number)
  if (!m || !d) return date
  return `${m}/${d}`
}

/** 月份块上的「12月」 */
export function monthLabel(date: string): string {
  return `${Number(date.slice(5, 7))}月`
}

/** 「最近留痕」的时间标签：今天只写时刻，昨天加「昨天」，更早写 M/d */
export function dayLabel(at: string, today = bjToday()): string {
  const date = at.slice(0, 10)
  if (date === today) return hhmm(at)
  if (date === bjDayShift(today, -1)) return `昨天 ${hhmm(at)}`
  return mdLabel(date)
}

/** source.kind 与参与度维度的对应；讨论互动没有自己的 kind，兜底进 discussion */
const KIND_DIM: Record<string, DimensionKey> = {
  task: 'task',
  milestone: 'milestone',
  literature: 'literature',
  meeting: 'meeting',
  achievement: 'achievement'
}

/** 留痕事件的维度：明细接口直接给 dimension，缺省时按 source.kind 推 */
export function dimOfEvent(event: Pick<ParticipationEvent, 'dimension' | 'source'>): DimensionKey {
  const dim = event.dimension
  if (dim && dim in KIND_DIM) return dim as DimensionKey
  return KIND_DIM[event.source?.kind ?? ''] ?? 'discussion'
}
