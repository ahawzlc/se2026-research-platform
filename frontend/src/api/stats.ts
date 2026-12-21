import { http } from './request'
import type { PageQuery, PageResult } from './types'

export interface ParticipationDimension {
  key: string
  label: string
  weight: number
  max: number
}

export interface ParticipationMember {
  userId: string
  nickname: string
  hasData: boolean
  index: number | null
  dimensions: { key: string; raw: number; normalized: number }[]
}

export interface ParticipationSummary {
  teamId: string
  modelVersion: string
  disclaimer: string
  hasData: boolean
  memberCount: number
  sampleSize: number
  sampleThreshold: number
  insufficientSample: boolean
  dimensions: ParticipationDimension[]
  members: ParticipationMember[]
  weekly: { weekStart: string; count: number; weight: number }[]
}

export interface ParticipationEvent {
  id: string
  userId: string
  type: string
  refType: string | null
  refId: string | null
  createdAt: string
  countedWeight: number
  counted: boolean
  reason: string
  /** 归入的参与度维度（task / achievement / milestone / meeting / literature / discussion） */
  dimension?: string
  source: {
    kind: 'task' | 'milestone' | 'literature' | 'meeting' | 'achievement'
    id: string
    title: string
    projectId: string | null
  } | null
}

export function fetchParticipation(teamId: string, signal?: AbortSignal) {
  return http.get<ParticipationSummary>('/api/v1/stats/contribution', {
    params: { teamId },
    signal
  })
}

export function fetchParticipationDetails(
  params: PageQuery & { teamId: string; userId?: string; dimension?: string; weekStart?: string },
  signal?: AbortSignal
) {
  return http.get<PageResult<ParticipationEvent>>('/api/v1/stats/contribution/details', {
    params,
    signal
  })
}

/** 复用既有分页明细接口读取完整筛选结果，不截断周报。 */
export async function fetchAllParticipationDetails(
  params: Omit<PageQuery, 'page' | 'size'> & {
    teamId: string
    userId?: string
    dimension?: string
    weekStart?: string
  },
  signal?: AbortSignal
): Promise<ParticipationEvent[]> {
  const pageSize = 100
  const events: ParticipationEvent[] = []
  let expectedTotal: number | null = null

  for (let page = 1; page <= 500; page += 1) {
    const result = await fetchParticipationDetails({ ...params, page, size: pageSize }, signal)
    if (expectedTotal === null) expectedTotal = result.total
    else if (result.total !== expectedTotal) {
      throw new Error('统计数据在读取期间发生变化，请重试生成周报')
    }

    events.push(...result.list)
    if (events.length >= expectedTotal) return events
    if (result.list.length === 0) throw new Error('参与度明细分页不完整，请重试')
  }

  throw new Error('参与度明细超过分页读取上限，请联系维护者')
}

/** 个人协作足迹（docs/01 §七「个人协作足迹」）：按北京日聚合，六个维度的键同参与度画像 */
export interface FootprintDay {
  /** yyyy-MM-dd */
  date: string
  counts: Record<string, number>
  total: number
}

export interface Footprint {
  modelVersion: string
  days: number
  from: string
  to: string
  total: number
  totals: Record<string, number>
  /** 升序，只含有动作的日子 */
  list: FootprintDay[]
}

/** 个人协作足迹；days 取 7–731，默认 371 */
export function fetchFootprint(days?: number, signal?: AbortSignal) {
  return http.get<Footprint>('/api/v1/stats/footprint', { params: { days }, signal })
}
