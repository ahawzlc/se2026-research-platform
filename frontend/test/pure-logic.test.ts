/**
 * 纯逻辑单测（线③ 卡 T-2）。
 *
 * 卡面要求（docs/12 §卡 T-2）：覆盖**逾期日期计算**、**未读数**、
 * **request.ts 拦截器**、**Pinia store** 四类。
 *
 * 拦截器的回归测试沿用线② 的既有资产（test/request-interceptor.test.cjs，
 * Node 原生 runner），这里只补它没覆盖到的新行为。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatFileSize } from '@/utils/display'
import {
  filterMyTasks,
  isMilestoneOverdue,
  isTaskDueSoon,
  isTaskOverdue,
  today
} from '@/utils/deadline'
import {
  buildGanttRows,
  formatGanttAxisDate,
  ganttRangeCrossesYear,
  ganttStatusLabel,
  getGanttDateRange,
  getGanttRowForClick,
  toGanttTime
} from '@/utils/gantt'
import type { TaskItem } from '@/api/tasks'
import type { MilestoneItem, ProjectItem } from '@/api/projects'

// ---------------------------------------------------------------- 附件大小

describe('formatFileSize', () => {
  it('小于 1KB 显示字节', () => {
    expect(formatFileSize('0')).toBe('0 B')
    expect(formatFileSize('1')).toBe('1 B')
    expect(formatFileSize('1023')).toBe('1023 B')
  })

  it('恰好 1024 进位到 KB（边界含）', () => {
    expect(formatFileSize('1024')).toBe('1.0 KB')
    expect(formatFileSize('1536')).toBe('1.5 KB')
  })

  it('小于 1MB 显示 KB', () => {
    expect(formatFileSize('1048575')).toBe('1024.0 KB')
  })

  it('恰好 1MB 进位到 MB（边界含）', () => {
    expect(formatFileSize('1048576')).toBe('1.0 MB')
  })

  it('更大显示 GB', () => {
    expect(formatFileSize(String(1024 * 1024 * 1024))).toBe('1.0 GB')
  })

  it('非法值回退为 0 B，不抛错', () => {
    // 附件卡片是展示性的，坏的大小不该让整条消息渲染失败
    expect(formatFileSize('abc')).toBe('0 B')
    expect(formatFileSize(undefined)).toBe('0 B')
    expect(formatFileSize(null)).toBe('0 B')
    expect(formatFileSize('-1')).toBe('0 B')
  })

  it('接受数字入参（前端本地 File.size 就是 number）', () => {
    expect(formatFileSize(1024)).toBe('1.0 KB')
    expect(formatFileSize(0)).toBe('0 B')
  })
})

// ---------------------------------------------------------------- 逾期日期

/** 造一条任务，只关心用到的字段 */
function task(overrides: Partial<TaskItem> & { id: string }): TaskItem {
  return {
    title: '任务',
    status: 'todo',
    dueDate: '',
    ...overrides
  } as TaskItem
}

/**
 * 把「今天」固定在 2026-11-27（周五）。
 *
 * isTaskOverdue / isMilestoneOverdue 没有可注入的 now，读的是真实时钟，
 * 而下面用例里的日期是写死的——不固定时钟的话，过了 2026-11-27 这些日期就不再成立，
 * 整套用例会隔天变红（CI 每天都在跑）。
 */
function freezeToday(): void {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-27T10:00:00'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })
}

describe('逾期判定（口径：截止日早于今天且未完成）', () => {
  freezeToday()

  it('今天的截止日不算逾期', () => {
    expect(isTaskOverdue(task({ id: '1', dueDate: '2026-11-27' }))).toBe(false)
  })

  it('昨天截止且未完成 → 逾期', () => {
    expect(isTaskOverdue(task({ id: '1', dueDate: '2026-11-26' }))).toBe(true)
  })

  it('已完成的逾期任务不算逾期', () => {
    expect(isTaskOverdue(task({ id: '1', dueDate: '2026-11-26', status: 'done' }))).toBe(false)
  })

  it('无截止日的任务不算逾期', () => {
    expect(isTaskOverdue(task({ id: '1', dueDate: '' }))).toBe(false)
  })
})

describe('临期判定（今天起 3 天内，口径沿用旧概览页，Issue #147）', () => {
  freezeToday()

  it('今天到期 → 临期', () => {
    expect(isTaskDueSoon(task({ id: '1', dueDate: '2026-11-27' }))).toBe(true)
  })

  it('3 天后到期 → 临期（边界含）', () => {
    expect(isTaskDueSoon(task({ id: '1', dueDate: '2026-11-30' }))).toBe(true)
  })

  it('4 天后到期 → 不临期', () => {
    expect(isTaskDueSoon(task({ id: '1', dueDate: '2026-12-01' }))).toBe(false)
  })

  it('昨天到期 → 不临期（那是逾期，不是临期）', () => {
    expect(isTaskDueSoon(task({ id: '1', dueDate: '2026-11-26' }))).toBe(false)
  })
})

describe('里程碑逾期', () => {
  freezeToday()

  const milestone = (over: Partial<MilestoneItem>): MilestoneItem =>
    ({ status: 'todo', dueDate: '2026-11-26', ...over }) as MilestoneItem

  it('未完成且截止日早于今天 → 逾期', () => {
    expect(isMilestoneOverdue(milestone({}))).toBe(true)
  })

  it('已完成 → 不逾期', () => {
    expect(isMilestoneOverdue(milestone({ status: 'done' }))).toBe(false)
  })
})

describe('甘特图区间与显示顺序', () => {
  freezeToday()

  const milestone = (id: string, dueDate: string, status: MilestoneItem['status'] = 'pending') =>
    ({ id, name: `节点${id}`, dueDate, status }) as MilestoneItem
  const project = (startDate: string): ProjectItem =>
    ({ startDate, endDate: '', id: 'p1' }) as ProjectItem

  it('项目起始日早于截止日时使用项目起点，并按截止日从早到晚排序', () => {
    const rows = buildGanttRows(project('2026-01-01'), [
      milestone('late', '2026-04-10'),
      milestone('early', '2026-02-05')
    ])
    expect(rows.map((row) => row.id)).toEqual(['early', 'late'])
    expect(rows.map((row) => [row.start, row.end])).toEqual([
      ['2026-01-01', '2026-02-05'],
      ['2026-01-01', '2026-04-10']
    ])
  })

  it.each([
    ['未设置项目起始日', '', '2026-03-01', '2026-02-22'],
    ['项目起始日晚于截止日', '2026-03-10', '2026-03-01', '2026-02-22'],
    ['项目起始日等于截止日', '2026-03-01', '2026-03-01', '2026-02-22']
  ])('%s时回退到截止日前7天', (_label, startDate, dueDate, expectedStart) => {
    const [row] = buildGanttRows(project(startDate), [milestone('m1', dueDate)])
    expect(row).toMatchObject({ start: expectedStart, end: dueDate })
    expect(toGanttTime(row.start)).toBeLessThan(toGanttTime(row.end))
  })

  it('跨月/跨年回退保持日历日期，跳过无截止日期节点', () => {
    const rows = buildGanttRows(project(''), [
      milestone('year', '2026-01-03'),
      milestone('month', '2026-03-02'),
      milestone('none', '')
    ])
    expect(rows.map((row) => [row.id, row.start])).toEqual([
      ['year', '2025-12-27'],
      ['month', '2026-02-23']
    ])
  })

  it('同截止日顺序稳定且逾期状态沿用共享口径', () => {
    const rows = buildGanttRows(project(''), [
      milestone('b', '2026-11-26'),
      milestone('a', '2026-11-26'),
      milestone('done', '2026-11-26', 'done')
    ])
    expect(rows.map((row) => row.id)).toEqual(['a', 'b', 'done'])
    expect(rows.map((row) => row.overdue)).toEqual([true, true, false])
  })

  it('按图表数据索引定位里程碑，忽略今天参考线和无效索引', () => {
    const rows = buildGanttRows(project(''), [
      milestone('later', '2026-12-10'),
      milestone('earlier', '2026-12-08')
    ])
    expect(getGanttRowForClick(rows, 0, 0)?.id).toBe('earlier')
    expect(getGanttRowForClick(rows, 1, 0)).toBeNull()
    expect(getGanttRowForClick(rows, 0, 2)).toBeNull()
    expect(getGanttRowForClick(rows, 0, -1)).toBeNull()
  })

  it('跨年时间轴显示年份，单年时间轴保持紧凑刻度', () => {
    const lastDay = toGanttTime('2026-12-29')
    const firstDay = toGanttTime('2027-01-05')
    const range = { min: lastDay, max: firstDay }

    expect(ganttRangeCrossesYear(range)).toBe(true)
    expect(formatGanttAxisDate(firstDay, true)).toBe('2027-01-05')
    expect(formatGanttAxisDate(lastDay, false)).toBe('12-29')
    expect(ganttRangeCrossesYear({ min: lastDay, max: lastDay + 86400000 })).toBe(false)
  })

  it('状态提示区分已完成、逾期和进行中', () => {
    const [completed, overdue, active] = buildGanttRows(project(''), [
      milestone('completed', '2026-11-26', 'done'),
      milestone('overdue', '2026-11-26'),
      milestone('active', '2026-12-10')
    ])

    expect(ganttStatusLabel(completed)).toBe('已完成')
    expect(ganttStatusLabel(overdue)).toBe('已逾期')
    expect(ganttStatusLabel(active)).toBe('进行中')
  })

  it('图表日期范围始终包含今天参考线，即使所有节点都在过去', () => {
    const rows = buildGanttRows(project('2025-01-01'), [milestone('old', '2025-02-01')])
    const currentDate = '2026-11-27'
    const range = getGanttDateRange(rows, currentDate)
    const todayTime = toGanttTime(currentDate)

    expect(range.min).toBeLessThan(todayTime)
    expect(range.max).toBeGreaterThan(todayTime)
  })

  it('没有里程碑行时仍返回围绕今天的有效时间范围', () => {
    const currentDate = '2026-11-27'
    const range = getGanttDateRange([], currentDate)
    const todayTime = toGanttTime(currentDate)

    expect(range.min).toBeLessThan(todayTime)
    expect(range.max).toBeGreaterThan(todayTime)
  })
})

describe('我的待办筛选（口径沿用旧概览页，Issue #147）', () => {
  const tasks = [
    task({ id: '1', title: '无日期', dueDate: '' }),
    task({ id: '2', title: '昨天', dueDate: '2026-11-26' }),
    task({ id: '3', title: '今天', dueDate: '2026-11-27' }),
    task({ id: '4', title: '周日', dueDate: '2026-11-29' }),
    task({ id: '5', title: '下周一', dueDate: '2026-11-30' })
  ]
  // 2026-11-27 是周五，本周日是 11-29
  const now = new Date('2026-11-27T10:00:00')

  it('「我逾期的」只取早于今天的', () => {
    const result = filterMyTasks(tasks, 'overdue', now)
    expect(result.map((t) => t.title)).toEqual(['昨天'])
  })

  it('「本周」取今天至本周日', () => {
    const result = filterMyTasks(tasks, 'week', now)
    expect(result.map((t) => t.title)).toEqual(['今天', '周日'])
  })

  it('「全部」保留无日期的任务', () => {
    const result = filterMyTasks(tasks, 'all', now)
    expect(result).toHaveLength(5)
  })

  it('排序：无日期的排在最后', () => {
    const result = filterMyTasks(tasks, 'all', now)
    expect(result[result.length - 1].title).toBe('无日期')
  })

  it('无日期任务出现在输入中段时仍排在所有有日期任务之后', () => {
    const interleaved = [
      task({ id: '6', title: '周日', dueDate: '2026-11-29' }),
      task({ id: '7', title: '无日期', dueDate: '' }),
      task({ id: '8', title: '昨天', dueDate: '2026-11-26' })
    ]
    const result = filterMyTasks(interleaved, 'all', now)
    expect(result.map((item) => item.title)).toEqual(['昨天', '周日', '无日期'])
  })
})

// 旧概览页 legacy 用例（f3-todos）的周边界部分，随筛选恢复迁入 Vitest。
for (const boundary of [
  {
    name: '周五凌晨',
    now: new Date(2026, 10, 27, 0, 30),
    today: '2026-11-27',
    yesterday: '2026-11-26',
    end: '2026-11-29',
    outside: '2026-11-30'
  },
  {
    name: '周日',
    now: new Date(2026, 10, 29, 23, 30),
    today: '2026-11-29',
    yesterday: '2026-11-28',
    end: '2026-11-29',
    outside: '2026-11-30'
  },
  {
    name: '周一',
    now: new Date(2026, 10, 30, 0, 30),
    today: '2026-11-30',
    yesterday: '2026-11-29',
    end: '2026-12-06',
    outside: '2026-12-07'
  },
  {
    name: '跨年周',
    now: new Date(2026, 11, 31, 1),
    today: '2026-12-31',
    yesterday: '2026-12-30',
    end: '2027-01-03',
    outside: '2027-01-04'
  }
]) {
  describe(`我的待办筛选：固定时钟 ${boundary.name}`, () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(boundary.now)
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('周边界闭合：昨天逾期、下周排除，同日按标题排序', () => {
      const rows = [
        task({ id: '1', title: 'yesterday', dueDate: boundary.yesterday }),
        task({ id: '2', title: 'today', dueDate: boundary.today }),
        task({ id: '3', title: 'sunday', dueDate: boundary.end }),
        task({ id: '4', title: 'next-week', dueDate: boundary.outside }),
        task({ id: '5', title: 'none', dueDate: '' })
      ]
      expect(filterMyTasks(rows, 'overdue', boundary.now).map((t) => t.title)).toEqual([
        'yesterday'
      ])
      const expected = boundary.today === boundary.end ? ['sunday', 'today'] : ['today', 'sunday']
      expect(filterMyTasks(rows, 'week', boundary.now).map((t) => t.title)).toEqual(expected)
    })
  })
}

describe('today', () => {
  it('输出 yyyy-MM-dd 且月日补零', () => {
    expect(today(new Date('2026-01-05T00:00:00'))).toBe('2026-01-05')
    expect(today(new Date('2026-11-27T23:59:59'))).toBe('2026-11-27')
  })
})
