import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParticipationEvent, ParticipationSummary } from '@/api/stats'
import { fetchAllParticipationDetails } from '@/api/stats'
import {
  buildParticipationCsv,
  buildWeeklyReportMarkdown,
  getBeijingDate,
  getBeijingWeekPeriod,
  parseWeeklyReportPreview
} from '@/utils/participation-export'

const statsMocks = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('@/api/request', () => ({ http: { get: statsMocks.get } }))

const dimensions: ParticipationSummary['dimensions'] = [
  { key: 'task', label: '任务推进', weight: 3, max: 6 },
  { key: 'achievement', label: '成果沉淀', weight: 3, max: 3 },
  { key: 'milestone', label: '里程碑达成', weight: 2.5, max: 2.5 },
  { key: 'meeting', label: '会议参与', weight: 1.5, max: 1.5 },
  { key: 'literature', label: '文献工作', weight: 1, max: 1 },
  { key: 'discussion', label: '讨论互动', weight: 0.5, max: 0.5 }
]

function member(
  userId: string,
  nickname: string,
  index: number | null,
  overrides: Partial<ParticipationSummary['members'][number]> = {}
): ParticipationSummary['members'][number] {
  return {
    userId,
    nickname,
    hasData: index !== null,
    index,
    dimensions: dimensions.map(({ key }) => ({ key, raw: 0, normalized: 0 })),
    ...overrides
  }
}

function summary(overrides: Partial<ParticipationSummary> = {}): ParticipationSummary {
  return {
    teamId: '42',
    modelVersion: 'participation-v1.1-snapshot',
    disclaimer: '仅作团队过程参考',
    hasData: true,
    memberCount: 3,
    sampleSize: 3,
    sampleThreshold: 20,
    insufficientSample: true,
    dimensions,
    members: [
      member('1', '甲', 0.8452, {
        dimensions: [
          { key: 'task', raw: 6, normalized: 0.5 },
          { key: 'achievement', raw: 3, normalized: 1 },
          { key: 'milestone', raw: 0, normalized: 0 },
          { key: 'meeting', raw: 0, normalized: 0 },
          { key: 'literature', raw: 0, normalized: 0 },
          { key: 'discussion', raw: 0, normalized: 0 }
        ]
      }),
      member('2', '=公式昵称', 0.8454, {
        dimensions: [
          { key: 'task', raw: 3, normalized: 0.25 },
          { key: 'achievement', raw: 0, normalized: 0 },
          { key: 'milestone', raw: 0, normalized: 0 },
          { key: 'meeting', raw: 0, normalized: 0 },
          { key: 'literature', raw: 0, normalized: 0 },
          { key: 'discussion', raw: 0, normalized: 0 }
        ]
      }),
      member('3', '丙', null)
    ],
    weekly: [],
    ...overrides
  }
}

function event(
  overrides: Partial<ParticipationEvent> & Pick<ParticipationEvent, 'id' | 'type'>
): ParticipationEvent {
  return {
    userId: '1',
    refType: null,
    refId: null,
    createdAt: '2026-12-01 10:00:00',
    countedWeight: 1,
    counted: true,
    reason: 'counted',
    source: null,
    ...overrides
  }
}

describe('参与度导出纯逻辑', () => {
  beforeEach(() => statsMocks.get.mockReset())

  it('按北京时间计算周界，覆盖周日午夜与周一零点', () => {
    expect(getBeijingDate(new Date('2026-12-06T15:59:59Z'))).toBe('2026-12-06')
    expect(getBeijingWeekPeriod(new Date('2026-12-06T15:59:59Z'))).toEqual({
      weekStart: '2026-11-30',
      weekEnd: '2026-12-06'
    })
    expect(getBeijingWeekPeriod(new Date('2026-12-06T16:00:00Z'))).toEqual({
      weekStart: '2026-12-07',
      weekEnd: '2026-12-13'
    })
  })

  it('CSV 带 UTF-8 BOM、六维页面分数、事件数、并列排名和公式防护', () => {
    const csv = buildParticipationCsv('软件工程组', summary(), '2026-12-05')
    const lines = csv.slice(1).trimEnd().split('\r\n')

    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(lines[0]).toContain('任务推进分（0–100）')
    expect(lines[0]).toContain('统计周期')
    expect(lines[1]).toContain('全历史（截至 2026-12-05）')
    expect(lines[1]).toContain('"甲"')
    expect(lines[1]).toContain('"3"')
    expect(lines[1]).toContain('"84.5"')
    expect(lines[1]).toContain('"1"')
    expect(lines[1]).toContain('"50"')
    expect(lines[2]).toContain("'=公式昵称")
    expect(lines[2]).toContain('"84.5"')
    expect(lines[2]).toContain('"1"')
    expect(lines[3]).toContain('"丙"')
    expect(lines[3]).toContain('""')
  })

  it('没有有效数据时只导出列头', () => {
    const csv = buildParticipationCsv(
      '空组',
      summary({ hasData: false, sampleSize: 0, members: [] }),
      '2026-12-05'
    )
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv.slice(1).trimEnd().split('\r\n')).toHaveLength(1)
    expect(csv).toContain('综合参与指数（0–100）')
  })

  it('周报只列已计入的本周类型，A-3 待审/驳回成果不计，且声明私信口径', () => {
    const events = [
      event({
        id: '1',
        type: 'task_done',
        source: { kind: 'task', id: '8', title: '任务甲', projectId: '2' }
      }),
      event({
        id: '2',
        type: 'achievement_submit',
        source: { kind: 'achievement', id: '9', title: '成果甲', projectId: '2' }
      }),
      event({
        id: '3',
        type: 'achievement_submit',
        counted: false,
        reason: 'approval_pending',
        source: { kind: 'achievement', id: '10', title: '待审成果不能列出', projectId: '2' }
      }),
      event({
        id: '4',
        type: 'meeting_attend',
        source: { kind: 'meeting', id: '11', title: '周会', projectId: '2' }
      }),
      event({
        id: '5',
        type: 'literature_read',
        source: { kind: 'literature', id: '12', title: '论文甲', projectId: '2' }
      }),
      event({
        id: '6',
        type: 'comment_create',
        source: { kind: 'task', id: '8', title: '任务甲', projectId: '2' }
      }),
      event({ id: '7', type: 'comment_create', counted: false, reason: 'daily_limit' })
    ]
    const markdown = buildWeeklyReportMarkdown(
      '软件工程组',
      { weekStart: '2026-11-30', weekEnd: '2026-12-06' },
      events,
      new Map([['1', '甲']])
    )

    expect(markdown).toContain('2026-11-30 至 2026-12-06')
    expect(markdown).toContain('本周周报收录行为：5 条')
    expect(markdown).toContain('完成任务《任务甲》')
    expect(markdown).toContain('提交成果《成果甲》')
    expect(markdown).toContain('待审核或已驳回的成果不计入新增成果')
    expect(markdown).toContain('私信不计入参与度')
    expect(markdown).not.toContain('待审成果不能列出')
    expect(markdown).not.toContain('daily_limit')
  })

  it('预览解析标准标题、列表和说明块', () => {
    expect(parseWeeklyReportPreview('# 标题\n\n- 一\n- 二\n\n> 说明')).toEqual([
      { type: 'heading', level: 1, text: '标题' },
      { type: 'list', items: ['一', '二'] },
      { type: 'quote', text: '说明' }
    ])
  })

  it('周报分页读取所有页，且侦测读取期间 total 变化', async () => {
    statsMocks.get
      .mockResolvedValueOnce({
        list: [event({ id: '1', type: 'task_done' })],
        total: 2,
        page: 1,
        size: 100
      })
      .mockResolvedValueOnce({
        list: [event({ id: '2', type: 'task_done' })],
        total: 2,
        page: 2,
        size: 100
      })
    const all = await fetchAllParticipationDetails({ teamId: '42', weekStart: '2026-11-30' })
    expect(all.map((item) => item.id)).toEqual(['1', '2'])
    expect(statsMocks.get).toHaveBeenCalledTimes(2)
    expect(statsMocks.get.mock.calls.map((call) => call[1].params.page)).toEqual([1, 2])

    statsMocks.get
      .mockResolvedValueOnce({
        list: [event({ id: '1', type: 'task_done' })],
        total: 2,
        page: 1,
        size: 100
      })
      .mockResolvedValueOnce({
        list: [event({ id: '2', type: 'task_done' })],
        total: 3,
        page: 2,
        size: 100
      })
    await expect(
      fetchAllParticipationDetails({ teamId: '42', weekStart: '2026-11-30' })
    ).rejects.toThrow('统计数据在读取期间发生变化')
  })
})
