/**
 * 审批勾选框文案（Issue #122）：系统角色只有 owner / admin / member，
 * SRS 全文无「导师」——用户可见文案里的「导师」统一改为「组长 / 管理员」。
 *
 * 覆盖：
 *  - 新建项目弹窗「立项审批」勾选框文案；
 *  - 登记成果弹窗「上报审批」勾选框文案；
 *  - 两个弹窗的用户可见文案中「导师」清零。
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
  }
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
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() })
}))

const PROJECT_ROW = {
  id: '5',
  teamId: '7',
  name: '校园二手书平台',
  description: '',
  status: 'planning',
  approvalStatus: 'none',
  startDate: '',
  endDate: '',
  memberCount: 1,
  milestoneTotal: 0,
  milestoneDone: 0,
  taskTotal: 0,
  taskTodo: 0,
  taskDoing: 0,
  taskDone: 0,
  createdAt: '2026-12-14 10:00:00'
}

beforeEach(() => {
  vi.clearAllMocks()
  teamsApi.fetchMyTeams.mockResolvedValue([])
  projectsApi.fetchProjects.mockResolvedValue({ list: [PROJECT_ROW], total: 1 })
  // AchievementsView 挂载链 loadProjects → loadMembers 会取项目详情（缺 mock 会产生未处理 rejection）
  projectsApi.fetchProject.mockResolvedValue({ ...PROJECT_ROW, members: [] })
  teamsApi.fetchTeamMembers.mockResolvedValue({ list: [], total: 0, page: 1, size: 100 })
  achievementsApi.fetchAchievements.mockResolvedValue({ list: [], total: 0, page: 1, size: 10 })
})

/** 点页面上的某个按钮并等待弹窗流程完成 */
async function clickButton(wrapper: ReturnType<typeof mount>, label: string): Promise<void> {
  const button = wrapper.findAll('button').find((item) => item.text() === label)
  if (!button) throw new Error(`找不到按钮：${label}`)
  await button.trigger('click')
  await flushPromises()
}

describe('审批勾选框文案（Issue #122）', () => {
  it('新建项目：立项审批勾选框使用「组长 / 管理员」口径，弹窗无「导师」', async () => {
    const wrapper = mount(ProjectsView, { global: { plugins: [ElementPlus] } })
    await flushPromises()

    await clickButton(wrapper, '新建项目')

    const dialog = wrapper.find('.el-dialog')
    expect(dialog.text()).toContain('提交组长 / 管理员审批（通过后才能推进任务与里程碑）')
    expect(dialog.text()).not.toContain('导师')
  })

  it('登记成果：上报审批勾选框使用「组长 / 管理员」口径，弹窗无「导师」', async () => {
    const wrapper = mount(AchievementsView, { global: { plugins: [ElementPlus] } })
    await flushPromises()

    await clickButton(wrapper, '登记成果')

    const dialog = wrapper.find('.el-dialog')
    expect(dialog.text()).toContain('提交组长 / 管理员审核（通过后才计入参与度「成果沉淀」）')
    expect(dialog.text()).not.toContain('导师')
  })
})
