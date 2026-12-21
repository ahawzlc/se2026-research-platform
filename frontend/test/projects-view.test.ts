/**
 * 项目编辑弹窗的待审批状态锁（Issue #121）。
 *
 * 覆盖：
 *  - 编辑 approvalStatus=pending 的项目：状态下拉禁用、显示锁定提示，提交 payload 不含 status；
 *  - 编辑 none 项目：状态下拉可用、无提示，提交 payload 带 status；
 *  - 编辑 approved / rejected 项目：状态下拉同样可用；
 *  - 编辑完 pending 项目后再点「新建项目」：状态锁已重置；
 *  - 课题组层入口 /projects?teamId=：只有带 create=1 才弹新建窗口（Issue #130 排查发现）。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import ElementPlus, { ElMessageBox } from 'element-plus'
import ProjectsView from '@/views/ProjectsView.vue'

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
  approvalsApi: {
    fetchApprovals: vi.fn(),
    fetchApproval: vi.fn(),
    decideApproval: vi.fn()
  },
  routeQuery: {} as Record<string, unknown>,
  routerReplace: vi.fn()
}))

const { projectsApi, teamsApi } = mocks

vi.mock('@/api', () => ({
  projectsApi: mocks.projectsApi,
  teamsApi: mocks.teamsApi,
  approvalsApi: mocks.approvalsApi
}))

vi.mock('@/store/user', () => ({
  useUserStore: () => ({ userInfo: { id: '1' } })
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.routeQuery }),
  useRouter: () => ({ replace: mocks.routerReplace, push: vi.fn() })
}))

function projectRow(overrides: Record<string, unknown> = {}) {
  return {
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
    createdAt: '2026-12-05 10:00:00',
    ...overrides
  }
}

function mountView() {
  return mount(ProjectsView, { global: { plugins: [ElementPlus] } })
}

/** 点列表行里的「编辑」按钮，打开编辑弹窗 */
async function openEditOf(wrapper: ReturnType<typeof mountView>, rowIndex = 0): Promise<void> {
  const editButtons = wrapper.findAll('button').filter((button) => button.text() === '编辑')
  await editButtons[rowIndex].trigger('click')
  await flushPromises()
}

/** 弹窗里「状态」表单项内的下拉（按 form-item label 定位，不靠位置猜测） */
function statusSelectOf(wrapper: ReturnType<typeof mountView>) {
  const dialog = wrapper.find('.el-dialog')
  const statusItem = dialog
    .findAllComponents({ name: 'ElFormItem' })
    .find((item) => item.props('label') === '状态')
  if (!statusItem) throw new Error('找不到「状态」表单项')
  const status = statusItem.findComponent({ name: 'ElSelect' })
  if (!status.exists()) throw new Error('找不到状态下拉')
  return status
}

/** 点「保存」并等待提交完成 */
async function save(wrapper: ReturnType<typeof mountView>): Promise<void> {
  const saveButton = wrapper.findAll('button').find((button) => button.text() === '保存')
  if (!saveButton) throw new Error('找不到保存按钮')
  await saveButton.trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.routeQuery = {}
  teamsApi.fetchMyTeams.mockResolvedValue([])
  teamsApi.fetchTeamMembers.mockResolvedValue({
    list: [],
    total: 0,
    page: 1,
    size: 100
  })
  projectsApi.fetchProjects.mockResolvedValue({
    list: [projectRow()],
    total: 1
  })
  projectsApi.updateProject.mockResolvedValue(projectRow())
  projectsApi.createProject.mockResolvedValue(projectRow())
})

describe('ProjectsView 编辑弹窗的待审批状态锁（Issue #121）', () => {
  it('项目描述修改后关闭会询问；继续编辑保留长文本，放弃后才关闭', async () => {
    const confirm = vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const wrapper = mountView()
    await flushPromises()
    await openEditOf(wrapper)
    const dialog = wrapper.findComponent({ name: 'ElDialog' })
    await dialog.get('textarea').setValue('尚未保存的项目简介')
    await dialog.get('.el-dialog__headerbtn').trigger('click')
    await flushPromises()
    expect(dialog.props('modelValue')).toBe(true)
    expect(dialog.get('textarea').element).toHaveProperty('value', '尚未保存的项目简介')
    confirm.mockResolvedValue('confirm')
    await dialog
      .findAll('button')
      .find((b) => b.text() === '取消')!
      .trigger('click')
    await flushPromises()
    expect(dialog.props('modelValue')).toBe(false)
    expect(projectsApi.updateProject).not.toHaveBeenCalled()
    wrapper.unmount()
  })
  it('pending 项目：状态下拉禁用并显示提示，提交 payload 不含 status', async () => {
    projectsApi.fetchProjects.mockResolvedValue({
      list: [projectRow({ approvalStatus: 'pending' })],
      total: 1
    })
    const wrapper = mountView()
    await flushPromises()

    await openEditOf(wrapper)

    const statusSelect = statusSelectOf(wrapper)
    expect(statusSelect.props('disabled')).toBe(true)
    expect(wrapper.find('.status-lock-hint').exists()).toBe(true)
    expect(wrapper.text()).toContain('项目审批中，暂不能变更状态')

    const nameInput = wrapper.find('.el-dialog input')
    await nameInput.setValue('新名称')
    await save(wrapper)

    expect(projectsApi.updateProject).toHaveBeenCalledTimes(1)
    const payload = projectsApi.updateProject.mock.calls[0][1] as Record<string, unknown>
    expect(payload.name).toBe('新名称')
    expect(payload).not.toHaveProperty('status')
  })

  it('none 项目：状态下拉可用、无锁定提示，提交 payload 带 status', async () => {
    const wrapper = mountView()
    await flushPromises()

    await openEditOf(wrapper)

    const statusSelect = statusSelectOf(wrapper)
    expect(statusSelect.props('disabled')).toBe(false)
    expect(wrapper.find('.status-lock-hint').exists()).toBe(false)

    statusSelect.vm.$emit('update:modelValue', 'active')
    await nextTick()
    await save(wrapper)

    expect(projectsApi.updateProject).toHaveBeenCalledTimes(1)
    const payload = projectsApi.updateProject.mock.calls[0][1] as Record<string, unknown>
    expect(payload.status).toBe('active')
  })

  it('approved / rejected 项目：状态下拉均未禁用', async () => {
    for (const approvalStatus of ['approved', 'rejected']) {
      projectsApi.fetchProjects.mockResolvedValue({
        list: [projectRow({ approvalStatus })],
        total: 1
      })
      const wrapper = mountView()
      await flushPromises()

      await openEditOf(wrapper)

      expect(statusSelectOf(wrapper).props('disabled')).toBe(false)
      expect(wrapper.find('.status-lock-hint').exists()).toBe(false)
      wrapper.unmount()
    }
  })

  it('编辑完 pending 项目后再点「新建项目」：状态锁已重置', async () => {
    projectsApi.fetchProjects.mockResolvedValue({
      list: [projectRow({ approvalStatus: 'pending' })],
      total: 1
    })
    const wrapper = mountView()
    await flushPromises()
    await openEditOf(wrapper)
    expect(statusSelectOf(wrapper).props('disabled')).toBe(true)

    const createButton = wrapper.findAll('button').find((button) => button.text() === '新建项目')
    if (!createButton) throw new Error('找不到新建项目按钮')
    await createButton.trigger('click')
    await flushPromises()

    expect(wrapper.find('.el-dialog .el-dialog__title').text()).toContain('新建项目')
    expect(statusSelectOf(wrapper).props('disabled')).toBe(false)
    expect(statusSelectOf(wrapper).props('modelValue')).toBe('planning')
    expect(wrapper.find('.status-lock-hint').exists()).toBe(false)
  })
})

describe('ProjectsView 课题组层入口（/projects?teamId=，Issue #130 排查发现）', () => {
  /** 弹窗里某个 label 的表单项内的下拉 */
  function selectOf(wrapper: ReturnType<typeof mountView>, label: string) {
    const item = wrapper
      .find('.el-dialog')
      .findAllComponents({ name: 'ElFormItem' })
      .find((formItem) => formItem.props('label') === label)
    if (!item) throw new Error(`找不到「${label}」表单项`)
    const select = item.findComponent({ name: 'ElSelect' })
    if (!select.exists()) throw new Error(`找不到「${label}」下拉`)
    return select
  }

  it('只带 teamId（课题组 dashboard 的「进行中项目」「项目管理」）：不弹新建窗口，只把 teamId 从地址栏清掉', async () => {
    mocks.routeQuery = { teamId: '7' }
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('.el-dialog').exists()).toBe(false)
    expect(projectsApi.fetchProjects).toHaveBeenCalled()
    expect(mocks.routerReplace).toHaveBeenCalledWith({ query: {} })
  })

  it('带 create=1（「新建项目」入口）：弹出新建窗口、预选该课题组，用后把 teamId 与 create 清掉', async () => {
    mocks.routeQuery = { teamId: '7', create: '1' }
    teamsApi.fetchMyTeams.mockResolvedValue([{ id: '7', name: 'AI4Science 课题组', role: 'owner' }])
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('.el-dialog .el-dialog__title').text()).toContain('新建项目')
    expect(selectOf(wrapper, '所属课题组').props('modelValue')).toBe('7')
    expect(mocks.routerReplace).toHaveBeenCalledWith({ query: {} })
  })
})
