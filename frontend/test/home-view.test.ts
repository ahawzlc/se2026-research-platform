/**
 * 个人首页（/home）的面板加载测试（线②，Issue #140）。
 *
 * 旧「项目概览」页退役后，原先挂在它上面的 F-2 / F-3 legacy 用例里仍然对应当前行为的部分迁到这里：
 *  - 我的待办按 mine=true 逐页取完，去掉已完成，逾期任务标「已逾期」（原 F-3「待办加载」）；
 *  - 会议请求失败只影响会议面板，待办等其他面板照常加载（原 F-2「会议请求失败保留工作台其他内容」）；
 *  - 待办请求失败不影响会议等其他面板（原 F-3「汇总请求失败不影响待办」的镜像）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import HomeView from '@/views/home/HomeView.vue'
import type { TaskItem } from '@/api/tasks'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({
  tasksApi: { fetchAllTasks: vi.fn(), updateTaskStatus: vi.fn() },
  meetingsApi: { fetchMeetings: vi.fn() },
  authApi: { fetchMe: vi.fn() },
  approvalsApi: { fetchApprovals: vi.fn() },
  literaturesApi: { fetchLiteratures: vi.fn() },
  notificationsApi: { fetchNotifications: vi.fn() },
  stats: { fetchFootprint: vi.fn(), fetchParticipationDetails: vi.fn() }
}))

vi.mock('@/api', () => ({
  tasksApi: mocks.tasksApi,
  meetingsApi: mocks.meetingsApi,
  authApi: mocks.authApi,
  approvalsApi: mocks.approvalsApi,
  literaturesApi: mocks.literaturesApi,
  notificationsApi: mocks.notificationsApi
}))
vi.mock('@/api/stats', () => mocks.stats)
// 作用域 store 按需动态引入这两支接口：首页用例不关心课题组 / 项目面板，给空即可
vi.mock('@/api/teams', () => ({ fetchMyTeams: vi.fn(async () => []), fetchTeamMembers: vi.fn() }))
vi.mock('@/api/projects', () => ({
  fetchProjects: vi.fn(async () => ({ list: [], total: 0, page: 1, size: 100 })),
  fetchMilestones: vi.fn(),
  fetchProjectMembers: vi.fn()
}))
vi.mock('@/store/user', () => ({
  useUserStore: () => ({ userInfo: { id: 'u1', nickname: '甲' } })
}))

/** 本地日期 yyyy-MM-dd（与 utils/deadline 的 today 同算法），按偏移取相对今天的日期 */
function dayFromToday(offset: number): string {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`
}

function task(overrides: Partial<TaskItem> = {}): TaskItem {
  return {
    id: 't1',
    projectId: 'p1',
    projectName: '项目一',
    title: '任务一',
    description: '',
    assignees: [{ userId: 'u1', nickname: '甲' }],
    status: 'todo',
    priority: 'medium',
    dueDate: '',
    sortOrder: 100,
    createdAt: '2026-12-05 10:00:00',
    ...overrides
  }
}

function meeting(id: string) {
  const heldAt = `${dayFromToday(1)} 09:30:00`
  return {
    id,
    projectId: 'p1',
    projectName: '项目一',
    title: `会议 ${id}`,
    heldAt,
    status: 'upcoming',
    attendees: [],
    location: '',
    content: '',
    createdAt: heldAt,
    updatedAt: heldAt
  }
}

async function mountHome() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/home', component: { template: '<div />' } },
      // 其余入口（任务、会议、侧栏链接…）只需要能解析，不渲染
      { path: '/:pathMatch(.*)*', component: { template: '<div />' } }
    ]
  })
  await router.push('/home')
  await router.isReady()
  const wrapper = mount(HomeView, {
    attachTo: document.body,
    // 面板列表是 TransitionGroup：关掉测试工具的默认替身，ul.tasks / ul.meetings 才会真的渲染出来
    global: {
      plugins: [ElementPlus, createPinia(), router],
      stubs: { TransitionGroup: false, Transition: false }
    }
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.authApi.fetchMe.mockResolvedValue({ id: 'u1', nickname: '甲' })
  mocks.tasksApi.fetchAllTasks.mockResolvedValue([])
  mocks.meetingsApi.fetchMeetings.mockResolvedValue({ list: [], total: 0, page: 1, size: 50 })
  mocks.approvalsApi.fetchApprovals.mockResolvedValue({ list: [], total: 0, page: 1, size: 50 })
  mocks.literaturesApi.fetchLiteratures.mockResolvedValue({ list: [], total: 0, page: 1, size: 6 })
  mocks.notificationsApi.fetchNotifications.mockResolvedValue({
    list: [],
    total: 0,
    page: 1,
    size: 6
  })
  mocks.stats.fetchFootprint.mockResolvedValue({
    modelVersion: '',
    days: 371,
    from: '',
    to: '',
    total: 0,
    totals: {},
    list: []
  })
})

describe('HomeView 我的待办（迁自旧概览页 F-3）', () => {
  it('具体任务、会议、文献直达记录；栏目入口仍查看全部', async () => {
    mocks.tasksApi.fetchAllTasks.mockResolvedValue([task()])
    mocks.meetingsApi.fetchMeetings.mockResolvedValue({ list: [meeting('m1')], total: 1 })
    mocks.literaturesApi.fetchLiteratures.mockResolvedValue({
      list: [
        {
          id: 'l1',
          title: '项目文献',
          projectId: 'p1',
          createdAt: '2026-12-01 10:00:00',
          readStatus: 'unread'
        },
        {
          id: 'l2',
          title: '通用文献',
          projectId: '',
          createdAt: '2026-12-01 10:00:00',
          readStatus: 'unread'
        }
      ],
      total: 2
    })
    const wrapper = await mountHome()
    expect(wrapper.get('.task-body').attributes('href')).toBe('/tasks?projectId=p1&taskId=t1')
    expect(wrapper.get('.meeting').attributes('href')).toBe('/meetings?projectId=p1&meetingId=m1')
    expect(wrapper.get('[aria-labelledby="h-literature"] .row').attributes('href')).toBe(
      '/literatures?id=l1&projectId=p1'
    )
    expect(wrapper.findAll('[aria-labelledby="h-literature"] .row')[1].attributes('href')).toBe(
      '/literatures?id=l2'
    )
    expect(wrapper.get('[aria-labelledby="h-literature"] .panel-more').attributes('href')).toBe(
      '/literatures'
    )
  })
  it('按 mine=true 取回（分页由 tasksApi.fetchAllTasks 负责），去掉已完成，逾期标「已逾期」', async () => {
    mocks.tasksApi.fetchAllTasks.mockResolvedValue([
      task({ id: 'late', title: '逾期任务', dueDate: dayFromToday(-1) }),
      task({ id: 'soon', title: '明天任务', dueDate: dayFromToday(1) }),
      task({ id: 'finished', title: '已完成任务', dueDate: dayFromToday(-3), status: 'done' })
    ])

    const wrapper = await mountHome()

    expect(mocks.tasksApi.fetchAllTasks).toHaveBeenCalledTimes(1)
    expect(mocks.tasksApi.fetchAllTasks).toHaveBeenCalledWith({ mine: true })
    const items = wrapper.findAll('ul.tasks > li:not(.is-empty)')
    expect(items.map((item) => item.text())).toEqual(['逾期任务项目一已逾期', '明天任务项目一明天'])
  })
})

describe('HomeView 面板互不阻塞（迁自旧概览页 F-2 / F-3）', () => {
  it('会议请求失败：待办等其他面板照常加载，会议列表为空', async () => {
    mocks.tasksApi.fetchAllTasks.mockResolvedValue([task({ id: 't1', title: '任务一' })])
    mocks.meetingsApi.fetchMeetings.mockRejectedValue(new Error('网络失败'))

    const wrapper = await mountHome()

    expect(wrapper.findAll('ul.tasks > li:not(.is-empty)')).toHaveLength(1)
    // 会议面板已出骨架（meetingsReady），列表为空而不是卡在加载
    expect(wrapper.find('ul.meetings').exists()).toBe(true)
    expect(wrapper.findAll('ul.meetings .meeting')).toHaveLength(0)
    expect(wrapper.find('ul.meetings > li.is-empty').exists()).toBe(true)
  })

  it('待办请求失败：会议、审批、文献、通知等面板照常加载', async () => {
    mocks.tasksApi.fetchAllTasks.mockRejectedValue(new Error('网络失败'))
    mocks.meetingsApi.fetchMeetings.mockResolvedValue({
      list: [meeting('m1')],
      total: 1,
      page: 1,
      size: 50
    })

    const wrapper = await mountHome()

    expect(wrapper.findAll('ul.meetings .meeting')).toHaveLength(1)
    expect(wrapper.text()).toContain('会议 m1')
    // 待办面板不再停留在骨架
    expect(wrapper.find('ul.tasks').exists()).toBe(true)
    expect(wrapper.find('ul.tasks > li.is-empty').exists()).toBe(true)
    expect(mocks.approvalsApi.fetchApprovals).toHaveBeenCalledTimes(1)
  })
})

describe('HomeView 待办筛选与临期标识（Issue #147）', () => {
  /** 面板头里的三档筛选（与旧概览页同一组件口径）：直接勾选原生 radio，并等列表过渡结算 */
  async function pickFilter(
    wrapper: Awaited<ReturnType<typeof mountHome>>,
    value: 'all' | 'overdue' | 'week'
  ) {
    const values = ['all', 'overdue', 'week']
    const inputs = wrapper.findAll('.todo-filter input[type="radio"]')
    if (inputs.length !== 3) throw new Error(`待办筛选数量不对：${inputs.length}`)
    await inputs[values.indexOf(value)].setValue()
    await flushPromises()
    // TransitionGroup 的离场项要再走两帧动画帧才从 DOM 摘除（jsdom 没有 transitionend）
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await flushPromises()
  }

  function taskTitles(wrapper: Awaited<ReturnType<typeof mountHome>>): string[] {
    return wrapper
      .findAll('ul.tasks > li:not(.is-empty)')
      .map((item) => item.find('.task-body b').text())
  }

  it('默认「全部」：按截止日升序、无日期置底，计数芯片仍是面板总数', async () => {
    mocks.tasksApi.fetchAllTasks.mockResolvedValue([
      task({ id: 'a', title: '无日期', dueDate: '' }),
      task({ id: 'b', title: '昨天', dueDate: dayFromToday(-1) }),
      task({ id: 'c', title: '后天', dueDate: dayFromToday(2) })
    ])

    const wrapper = await mountHome()

    expect(taskTitles(wrapper)).toEqual(['昨天', '后天', '无日期'])
    expect(wrapper.find('.panel-head .gx-chip').text()).toBe('3')
  })

  it('「我逾期的」：只剩逾期任务', async () => {
    mocks.tasksApi.fetchAllTasks.mockResolvedValue([
      task({ id: 'a', title: '逾期任务', dueDate: dayFromToday(-1) }),
      task({ id: 'b', title: '明天任务', dueDate: dayFromToday(1) })
    ])

    const wrapper = await mountHome()
    await pickFilter(wrapper, 'overdue')

    expect(taskTitles(wrapper)).toEqual(['逾期任务'])
  })

  it('「本周到期」：今天保留，下周与无日期的排除', async () => {
    // 今天 +8 天必然落到本周日之后（一周至多 7 天），不依赖运行日是周几
    mocks.tasksApi.fetchAllTasks.mockResolvedValue([
      task({ id: 'a', title: '今天到期', dueDate: dayFromToday(0) }),
      task({ id: 'b', title: '下周的任务', dueDate: dayFromToday(8) }),
      task({ id: 'c', title: '无日期', dueDate: '' })
    ])

    const wrapper = await mountHome()
    await pickFilter(wrapper, 'week')

    expect(taskTitles(wrapper)).toEqual(['今天到期'])
  })

  it('筛选后没有任务：空态文案切到「当前筛选下没有待办任务。」', async () => {
    mocks.tasksApi.fetchAllTasks.mockResolvedValue([
      task({ id: 'a', title: '下周的任务', dueDate: dayFromToday(8) })
    ])

    const wrapper = await mountHome()
    await pickFilter(wrapper, 'week')

    expect(wrapper.find('ul.tasks > li.is-empty').text()).toContain('当前筛选下没有待办任务。')
  })

  it('临期（今天起 3 天内截止）任务的截止胶囊给提示色，未临期保持中性', async () => {
    mocks.tasksApi.fetchAllTasks.mockResolvedValue([
      task({ id: 'a', title: '临期任务', dueDate: dayFromToday(2), status: 'todo' }),
      task({ id: 'b', title: '远期任务', dueDate: dayFromToday(9), status: 'todo' })
    ])

    const wrapper = await mountHome()

    const chips = wrapper.findAll('ul.tasks > li:not(.is-empty) .gx-chip')
    expect(chips).toHaveLength(2)
    expect(chips[0].classes()).toContain('gx-chip--amber')
    expect(chips[1].classes()).not.toContain('gx-chip--amber')
  })
})
