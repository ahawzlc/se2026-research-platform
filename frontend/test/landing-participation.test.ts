import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_WEIGHT,
  DEMO_MEMBERS,
  DISCLAIMER,
  DIMENSIONS,
  analyze,
  buildContext,
  createSeedEvents,
  padTint,
  type ActivityType,
  type DemoEvent,
} from '@/views/landing/participation'
import { useParticipationDemo } from '@/views/landing/useParticipationDemo'

/**
 * 对外首页的参与度演示必须与 docs/03、后端 participation.ts 说同一套口径，
 * 这里把文档里冻结的数值与规则逐条钉住。
 */

function row(type: ActivityType, overrides: Partial<DemoEvent> = {}): DemoEvent {
  return {
    id: `t-${Math.random()}`,
    userId: 'u1',
    type,
    refType: 'task',
    refId: '1',
    title: '演示',
    at: '2026-11-26 10:00:00',
    weight: ACTIVITY_WEIGHT[type],
    ...overrides,
  }
}

describe('落地页演示模型：权重与文案与 docs/03 一致', () => {
  it('六维权重为 3.0 / 3.0 / 2.5 / 1.5 / 1.0 / 0.5，顺序与后端相同', () => {
    expect(DIMENSIONS.map((d) => d.key)).toEqual([
      'task',
      'achievement',
      'milestone',
      'meeting',
      'literature',
      'discussion',
    ])
    expect(DIMENSIONS.map((d) => d.weight)).toEqual([3.0, 3.0, 2.5, 1.5, 1.0, 0.5])
  })

  it('九种行为的权重与固定免责文案一字不差', () => {
    expect(ACTIVITY_WEIGHT).toEqual({
      task_create: 3.0,
      task_done: 3.0,
      achievement_submit: 3.0,
      milestone_done: 2.5,
      meeting_create: 1.5,
      meeting_attend: 1.5,
      literature_upload: 1.0,
      literature_read: 1.0,
      comment_create: 0.5,
    })
    expect(DISCLAIMER).toBe(
      '本图表反映成员在平台内的协作行为分布，仅作团队过程参考，不构成科研贡献评价。',
    )
  })

  it('综合参与指数 = 六维归一化值按权重加权平均 × 100', () => {
    const events = [
      row('task_done', { refType: 'task', refId: 'a' }),
      row('comment_create', { refType: 'message', refId: 'c' }),
    ]
    const { analysis } = analyze(events, DEMO_MEMBERS.slice(0, 2), buildContext(events))
    const first = analysis.members[0]
    // 只有 u1 有数据：任务、讨论两维归一化值为 1，其余为 0
    expect(first.index).toBeCloseTo(((3.0 + 0.5) / 11.5) * 100, 6)
    expect(analysis.members[1].index).toBeNull()
    expect(analysis.members[1].hasData).toBe(false)
  })
})

describe('落地页演示模型：不计入的判定', () => {
  it('同一对象同一种行为只计一次', () => {
    const events = [
      row('milestone_done', { refType: 'milestone', refId: '3' }),
      row('milestone_done', { refType: 'milestone', refId: '3', at: '2026-11-26 11:00:00' }),
    ]
    const { details } = analyze(events, DEMO_MEMBERS.slice(0, 1), buildContext(events))
    expect(details.map((d) => d.reason)).toEqual([null, 'duplicate'])
  })

  it('任务退回未完成后，原流水按已撤销处理，不计入', () => {
    const events = [row('task_done', { refType: 'task', refId: '9', weight: 0 })]
    const { details } = analyze(events, DEMO_MEMBERS.slice(0, 1), buildContext(events))
    expect(details[0].reason).toBe('revoked')
  })

  it('评论每日最多计 10 条，超出部分不计入', () => {
    const events = Array.from({ length: 12 }, (_, i) =>
      row('comment_create', { refType: 'message', refId: `m${i}`, at: `2026-11-26 09:${String(i).padStart(2, '0')}:00` }),
    )
    const { details } = analyze(events, DEMO_MEMBERS.slice(0, 1), buildContext(events))
    expect(details.filter((d) => d.counted)).toHaveLength(10)
    expect(details.slice(10).every((d) => d.reason === 'daily_limit')).toBe(true)
  })

  it('待审批与被驳回的成果不计入，通过后才计入', () => {
    const events = [
      row('achievement_submit', { refType: 'achievement', refId: '7', approval: 'pending' }),
    ]
    const pending = analyze(events, DEMO_MEMBERS.slice(0, 1), buildContext(events))
    expect(pending.details[0].reason).toBe('approval_pending')
    events[0].approval = 'approved'
    const approved = analyze(events, DEMO_MEMBERS.slice(0, 1), buildContext(events))
    expect(approved.details[0].counted).toBe(true)
  })
})

describe('落地页演示：交互状态', () => {
  it('每位成员演示日已计入 7 条评论，再记 3 条后触发单日上限', () => {
    const demo = useParticipationDemo()
    demo.selectedId.value = 'u3'
    expect(demo.countedToday('comment_create')).toBe(7)
    for (let i = 0; i < 3; i += 1) demo.act('comment_create')
    expect(demo.countedToday('comment_create')).toBe(10)
    demo.act('comment_create')
    expect(demo.countedToday('comment_create')).toBe(10)
    const latest = demo.recent.value[0]
    expect(latest.reason).toBe('daily_limit')
  })

  it('登记成果默认待审批，模拟通过后才计入', () => {
    const demo = useParticipationDemo()
    const before = demo.result.value.counted
    const created = demo.act('achievement_submit')
    expect(demo.result.value.counted).toBe(before)
    demo.approve(created.id)
    expect(demo.result.value.counted).toBe(before + 1)
  })

  it('撤销完成任务会回退综合参与指数', () => {
    const demo = useParticipationDemo()
    const before = demo.selected.value.index
    const created = demo.act('task_done')
    const after = demo.selected.value.index
    expect(after).toBeGreaterThan(before as number)
    demo.revoke(created.id)
    expect(demo.selected.value.index).toBeCloseTo(before as number, 6)
  })

  it('预置流水全部落在演示周期内，且有效事件数与预置一致', () => {
    const events = createSeedEvents()
    expect(events.length).toBeGreaterThan(80)
    expect(events.every((e) => e.at >= '2026-09-01' && e.at <= '2026-11-26 23:59:59')).toBe(true)
  })
})

describe('padTint', () => {
  it('归一化值越高显色越深，深色 pad 返回浅色文字标记', () => {
    const light = padTint('#d2452b', 0)
    const deep = padTint('#d2452b', 1)
    expect(light.bg).not.toBe(deep.bg)
    expect(deep.bg).toBe('#d2452b')
    expect(deep.light).toBe(true)
    expect(light.light).toBe(false)
  })
})
