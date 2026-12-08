/**
 * 项目 / 成果深链定位测试（线② 卡 A-4）。
 *
 * 沟通引用卡片在新标签页打开 `/projects?id=<id>` 与 `/achievements?id=<id>`：
 *  - 页面加载后按 id 自动弹出对应详情；
 *  - 详情拉取完把 id 参数从地址栏清掉（刷新不重复弹窗）；
 *  - 语义与既有 `?projectId=&milestoneId=` 深链兼容（不传 id 时行为不变）。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import ProjectsView from '@/views/ProjectsView.vue'
import AchievementsView from '@/views/AchievementsView.vue'

const mocks = vi.hoisted(() => ({
  projectsApi: {
    fetchProjects: vi.fn(),
    fetchProject: vi.fn(),
    fetchProjectMembers: vi.fn(),
    fetchMilestones: vi.fn(),
    createProject: vi.fn(),
    updateProject: vi.fn(),
    deleteProject: vi.fn(),
    createMilestone: vi.fn()
  },
  teamsApi: {
    fetchMyTeams: vi.fn(),
    fetchTeamMembers: vi.fn()
  },
  achievementsApi: {
    fetchAchievements: vi.fn(),
    fetchAchievement: vi.fn()
  },
  routeQuery: {} as Record<string, unknown>,
  routerReplace: vi.fn()
}))

const { projectsApi, teamsApi, achievementsApi } = mocks

vi.mock('@/api', () => ({
  projectsApi: mocks.projectsApi,
  teamsApi: mocks.teamsApi,
  achievementsApi: mocks.achievementsApi
}))

vi.mock('@/store/user', () => ({
  useUserStore: () => ({ userInfo: { id: '1' } })
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.routeQuery }),
  useRouter: () => ({ replace: mocks.routerReplace, push: vi.fn() })
}))

const PROJECT_ROW = {
  id: '5',
  teamId: '7',
  name: '校园二手书平台',
  description: '',
  status: 'planning',
  approvalStatus: 'pending',
  startDate: '',
  endDate: '',
  memberCount: 1,
  milestoneTotal: 0,
  milestoneDone: 0,
  taskTotal: 0,
  taskTodo: 0,
  taskDoing: 0,
  taskDone: 0,
  createdAt: '2026-12-05 10:00:00'
}

const PROJECT_DETAIL = {
  ...PROJECT_ROW,
  members: []
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.routeQuery = {}
  teamsApi.fetchMyTeams.mockResolvedValue([])
  projectsApi.fetchProjects.mockResolvedValue({ list: [PROJECT_ROW], total: 1 })
  projectsApi.fetchProject.mockResolvedValue(PROJECT_DETAIL)
  teamsApi.fetchTeamMembers.mockResolvedValue({ list: [], total: 0, page: 1, size: 100 })
  achievementsApi.fetchAchievements.mockResolvedValue({ list: [], total: 0, page: 1, size: 10 })
})

describe('项目页深链 /projects?id=（卡 A-4）', () => {
  it('按 id 自动弹出详情抽屉，地址栏清掉 id，并高亮列表行', async () => {
    mocks.routeQuery = { id: '5' }
    const wrapper = mount(ProjectsView, { global: { plugins: [ElementPlus] } })
    await flushPromises()

    expect(projectsApi.fetchProject).toHaveBeenCalledWith('5')
    // 详情抽屉已打开（标题是项目名）
    expect(wrapper.text()).toContain('校园二手书平台')
    // id 参数已清掉
    expect(mocks.routerReplace).toHaveBeenCalled()
    const replaceArg = mocks.routerReplace.mock.calls[0][0] as { query: Record<string, unknown> }
    expect(replaceArg.query.id).toBeUndefined()
    // 列表行带上高亮 class
    expect(wrapper.find('.row-highlight').exists()).toBe(true)
  })

  it('不带 id 参数：行为与历史一致，不弹详情', async () => {
    mount(ProjectsView, { global: { plugins: [ElementPlus] } })
    await flushPromises()
    expect(projectsApi.fetchProject).not.toHaveBeenCalled()
    expect(mocks.routerReplace).not.toHaveBeenCalled()
  })

  it('不存在的 id：详情接口 404 后不弹窗，页面正常渲染', async () => {
    mocks.routeQuery = { id: '404' }
    projectsApi.fetchProject.mockRejectedValue({ code: 404, message: '项目不存在' })
    const wrapper = mount(ProjectsView, { global: { plugins: [ElementPlus] } })
    await flushPromises()
    // 404：详情抽屉收起（el-drawer 关闭后 overlay 隐藏），列表照常渲染
    const overlay = wrapper.find('.el-overlay')
    expect(overlay.attributes('style')).toContain('display: none')
    expect(wrapper.text()).toContain('校园二手书平台')
  })
})

describe('成果页深链 /achievements?id=（卡 A-4）', () => {
  const ACHIEVEMENT_DETAIL = {
    id: '12',
    projectId: '5',
    projectName: '校园二手书平台',
    type: 'paper',
    title: '深度学习综述',
    description: '',
    approvalStatus: 'approved',
    fileId: '',
    fileName: '',
    fileUrl: '',
    fileSize: '',
    members: [],
    createdAt: '2026-12-05 10:00:00',
    updatedAt: '2026-12-05 10:00:00'
  }

  beforeEach(() => {
    projectsApi.fetchProject.mockResolvedValue({ ...PROJECT_DETAIL, teamId: '7' })
  })

  it('按 id 自动弹出成果详情，地址栏清掉 id', async () => {
    mocks.routeQuery = { id: '12' }
    achievementsApi.fetchAchievement.mockResolvedValue(ACHIEVEMENT_DETAIL)
    const wrapper = mount(AchievementsView, { global: { plugins: [ElementPlus] } })
    await flushPromises()

    expect(achievementsApi.fetchAchievement).toHaveBeenCalledWith('12')
    expect(wrapper.text()).toContain('深度学习综述')
    expect(mocks.routerReplace).toHaveBeenCalled()
    const replaceArg = mocks.routerReplace.mock.calls[0][0] as { query: Record<string, unknown> }
    expect(replaceArg.query.id).toBeUndefined()
  })

  it('不带 id 参数：不拉单条详情', async () => {
    mount(AchievementsView, { global: { plugins: [ElementPlus] } })
    await flushPromises()
    expect(achievementsApi.fetchAchievement).not.toHaveBeenCalled()
  })

  /**
   * Issue #109 D5 防复发：成果不属于默认项目时，深链只弹详情不够——
   * 列表还停在默认项目（空列表），既看不到高亮行，也看不出成果归属。
   * 必须自动切到成果所属项目并重拉列表。
   */
  it('成果属于非默认项目 → 自动切到所属项目并以该项目重拉列表、高亮行', async () => {
    const p1 = { ...PROJECT_DETAIL, id: 'p1', name: '项目一号' }
    const p2 = { ...PROJECT_DETAIL, id: 'p2', name: '项目二号' }
    projectsApi.fetchProjects.mockResolvedValue({ list: [p2, p1], total: 2 })

    mocks.routeQuery = { id: '12' }
    achievementsApi.fetchAchievement.mockResolvedValue({
      ...ACHIEVEMENT_DETAIL,
      projectId: 'p1',
      projectName: '项目一号'
    })
    // 默认项目 p2 的成果列表为空；切到 p1 后目标行才出现
    achievementsApi.fetchAchievements.mockImplementation(
      (params: { projectId: string }) =>
        Promise.resolve(
          params.projectId === 'p1'
            ? { list: [{ ...ACHIEVEMENT_DETAIL, projectId: 'p1' }], total: 1, page: 1, size: 10 }
            : { list: [], total: 0, page: 1, size: 10 }
        )
    )

    const wrapper = mount(AchievementsView, { global: { plugins: [ElementPlus] } })
    await flushPromises()

    // 自动把当前项目切到成果所属项目，并以它重拉列表
    expect(achievementsApi.fetchAchievements).toHaveBeenLastCalledWith(
      expect.objectContaining({ projectId: 'p1' })
    )
    // 目标行渲染出来并高亮
    expect(wrapper.find('.row-highlight').exists()).toBe(true)
    expect(wrapper.text()).toContain('深度学习综述')
  })
})
