/**
 * 成果列表的名称搜索测试（线②，Issue #139）。
 *
 * 搜索从「拉 100 条在本地筛」改成服务端 keyword：回车或清空时重拉，
 * 换页与 total 都按筛选后的结果算（此前本地筛在分页之后，换页会得出错误结果）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus, { ElMessageBox } from 'element-plus'
import AchievementsView from '@/views/AchievementsView.vue'
import type { AchievementItem } from '@/api/achievements'

const mocks = vi.hoisted(() => ({
  achievementsApi: {
    fetchAchievements: vi.fn(),
    fetchAchievement: vi.fn(),
    createAchievement: vi.fn(),
    deleteAchievement: vi.fn()
  },
  approvalsApi: {
    submitApproval: vi.fn()
  },
  projectsApi: {
    fetchProjects: vi.fn(),
    fetchProject: vi.fn()
  },
  teamsApi: {
    fetchTeamMembers: vi.fn()
  },
  fileApi: {
    uploadFile: vi.fn()
  },
  routeQuery: {} as Record<string, unknown>,
  routerReplace: vi.fn()
}))

const { achievementsApi, projectsApi, teamsApi } = mocks

vi.mock('@/api', () => ({
  achievementsApi: mocks.achievementsApi,
  approvalsApi: mocks.approvalsApi,
  projectsApi: mocks.projectsApi,
  teamsApi: mocks.teamsApi,
  fileApi: mocks.fileApi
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
  status: 'active',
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
  createdAt: '2026-12-05 10:00:00'
}

function row(overrides: Partial<AchievementItem> = {}): AchievementItem {
  return {
    id: '12',
    projectId: '5',
    projectName: '校园二手书平台',
    type: 'paper',
    title: '深度学习综述',
    description: '',
    approvalStatus: 'none',
    fileId: '',
    fileName: '',
    fileUrl: '',
    fileSize: '',
    members: [],
    createdAt: '2026-12-05 10:00:00',
    updatedAt: '2026-12-05 10:00:00',
    ...overrides
  }
}

/** 进页面后的首次列表请求：清掉记录，便于只断言后续动作 */
async function mountView() {
  achievementsApi.fetchAchievements.mockResolvedValue({
    list: [row()],
    total: 1,
    page: 1,
    size: 10
  })
  projectsApi.fetchProjects.mockResolvedValue({ list: [PROJECT_ROW], total: 1 })
  projectsApi.fetchProject.mockResolvedValue({ ...PROJECT_ROW, members: [] })
  teamsApi.fetchTeamMembers.mockResolvedValue({ list: [], total: 0, page: 1, size: 100 })
  const wrapper = mount(AchievementsView, { global: { plugins: [ElementPlus] } })
  await flushPromises()
  achievementsApi.fetchAchievements.mockClear()
  return wrapper
}

/** 搜索框回车（el-input 的原生 input 上触发 keyup） */
async function search(wrapper: Awaited<ReturnType<typeof mountView>>, text: string) {
  const input = wrapper.find('.pg-search input')
  await input.setValue(text)
  await input.trigger('keyup.enter')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.routeQuery = {}
})

describe('AchievementsView 的名称搜索走服务端（Issue #139）', () => {
  it('成果登记关闭保护：未填直接关闭，输入后继续编辑保留，确认放弃才关闭', async () => {
    const confirm = vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const wrapper = await mountView()
    const open = async () => {
      await wrapper
        .findAll('button')
        .find((b) => b.text() === '登记成果')!
        .trigger('click')
      await flushPromises()
    }
    await open()
    const dialog = wrapper.findComponent({ name: 'ElDialog' })
    await dialog
      .findAll('button')
      .find((b) => b.text() === '取消')!
      .trigger('click')
    await flushPromises()
    expect(confirm).not.toHaveBeenCalled()
    await open()
    await dialog.get('textarea').setValue('未保存的成果说明')
    await dialog.get('.el-dialog__headerbtn').trigger('click')
    await flushPromises()
    expect(dialog.props('modelValue')).toBe(true)
    expect(dialog.get('textarea').element).toHaveProperty('value', '未保存的成果说明')
    confirm.mockResolvedValue('confirm')
    await dialog
      .findAll('button')
      .find((b) => b.text() === '取消')!
      .trigger('click')
    await flushPromises()
    expect(dialog.props('modelValue')).toBe(false)
    expect(achievementsApi.createAchievement).not.toHaveBeenCalled()
    wrapper.unmount()
  })
  it('回车：请求带 keyword，页码与每页条数照常（不再为搜索拉 100 条）', async () => {
    const wrapper = await mountView()

    await search(wrapper, '综述')

    expect(achievementsApi.fetchAchievements).toHaveBeenCalledTimes(1)
    expect(achievementsApi.fetchAchievements).toHaveBeenCalledWith({
      projectId: '5',
      approvalStatus: undefined,
      keyword: '综述',
      page: 1,
      size: 10
    })
  })

  it('逐字输入不发请求：回车才查（与项目 / 文献页同一习惯）', async () => {
    const wrapper = await mountView()

    const input = wrapper.find('.pg-search input')
    await input.setValue('深')
    await input.setValue('深度')
    await flushPromises()

    expect(achievementsApi.fetchAchievements).not.toHaveBeenCalled()
  })

  it('搜索结果照常分页：换页带着 keyword 重拉', async () => {
    const wrapper = await mountView()
    achievementsApi.fetchAchievements.mockResolvedValue({
      list: [row()],
      total: 23,
      page: 1,
      size: 10
    })

    // 搜索后分页器仍按筛选后的 total 出现（此前搜索时隐藏分页）
    await search(wrapper, '综述')
    expect(wrapper.find('.pager').exists()).toBe(true)
    expect(wrapper.findAll('.el-pager li')).toHaveLength(3)

    achievementsApi.fetchAchievements.mockClear()
    const pagerButtons = wrapper.findAll('.el-pagination button')
    await pagerButtons[pagerButtons.length - 1].trigger('click')
    await flushPromises()

    expect(achievementsApi.fetchAchievements).toHaveBeenCalledWith(
      expect.objectContaining({ keyword: '综述', page: 2, size: 10 })
    )
  })

  it('清空搜索框：回到第 1 页，请求不带 keyword', async () => {
    const wrapper = await mountView()
    await search(wrapper, '综述')

    await wrapper.find('.pg-search input').setValue('')
    await wrapper.find('.pg-search input').trigger('keyup.enter')
    await flushPromises()

    expect(achievementsApi.fetchAchievements).toHaveBeenLastCalledWith(
      expect.objectContaining({ keyword: undefined, page: 1, size: 10 })
    )
  })

  it('没有匹配的成果：显示搜索空态', async () => {
    const wrapper = await mountView()
    achievementsApi.fetchAchievements.mockResolvedValue({ list: [], total: 0, page: 1, size: 10 })

    await search(wrapper, '不存在的成果')

    expect(wrapper.text()).toContain('没有匹配的成果')
  })
})
