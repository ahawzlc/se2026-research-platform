/**
 * 审批中心页面测试（线② 卡 A-4）。
 *
 * 覆盖：
 *  - 三个页签各自的后端列表口径（待我审批 = inbox&pending / 我发起的 = outbox / 已处理 = inbox&approved,rejected）；
 *  - 切换页签回到第 1 页并重拉列表，分页换页携带页码；
 *  - 详情弹窗：canDecide 时显示通过 / 驳回；通过（意见选填）与驳回（理由必填）调用 decideApproval 后刷新列表；
 *  - 驳回不填理由被前端拦下，不发请求；
 *  - canDecide = false 只读查看，不渲染审批按钮；
 *  - 通知深链 /approvals?tab=outbox&id=9：落在 outbox 页签并按 id 打开详情，随后清掉 id 参数。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ElementPlus, { ElMessage } from 'element-plus'
import ApprovalCenterView from '@/views/ApprovalCenterView.vue'

const mocks = vi.hoisted(() => ({
  approvalsApi: {
    fetchApprovals: vi.fn(),
    fetchApproval: vi.fn(),
    decideApproval: vi.fn()
  },
  routeQuery: {} as Record<string, unknown>,
  routerReplace: vi.fn()
}))

const { approvalsApi } = mocks

vi.mock('@/api', () => ({
  approvalsApi: mocks.approvalsApi
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.routeQuery }),
  useRouter: () => ({ replace: mocks.routerReplace, push: vi.fn() })
}))

function approval(overrides: Record<string, unknown> = {}) {
  return {
    id: '9',
    type: 'project_founding',
    status: 'pending',
    team: { id: '7', name: 'AI4Science 课题组' },
    ref: { type: 'project', id: '5', title: '校园二手书平台', projectId: '5', deleted: false },
    applicant: { id: '2', nickname: '李四', avatar: '' },
    approver: { id: '1', nickname: '张三', avatar: '' },
    note: '请审阅',
    comment: '',
    canDecide: true,
    createdAt: '2026-12-05 10:00:00',
    decidedAt: '',
    ...overrides
  }
}

function emptyPage() {
  return { list: [], total: 0, page: 1, size: 10 }
}

function mountView() {
  return mount(ApprovalCenterView, {
    global: { plugins: [ElementPlus] }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.routeQuery = {}
  approvalsApi.fetchApprovals.mockResolvedValue(emptyPage())
  approvalsApi.fetchApproval.mockResolvedValue(approval())
  approvalsApi.decideApproval.mockResolvedValue(approval())
})

describe('审批中心三个页签的列表口径（卡 A-4）', () => {
  it('默认落在「待我审批」：box=inbox&status=pending', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(approvalsApi.fetchApprovals).toHaveBeenCalledWith({
      box: 'inbox',
      status: 'pending',
      page: 1,
      size: 10
    })
    expect(wrapper.text()).toContain('待我审批')
  })

  it('切换「我发起的」：回到第 1 页、box=outbox、地址栏同步 tab', async () => {
    const wrapper = mountView()
    await flushPromises()
    // 第二次点击前清掉首屏调用记录
    approvalsApi.fetchApprovals.mockClear()
    const buttons = wrapper.findAll('.tab-buttons button')
    await buttons[1].trigger('click')
    await flushPromises()

    expect(approvalsApi.fetchApprovals).toHaveBeenCalledWith({
      box: 'outbox',
      page: 1,
      size: 10
    })
    expect(mocks.routerReplace).toHaveBeenCalled()
    const replaceArg = mocks.routerReplace.mock.calls[0][0] as { query: Record<string, unknown> }
    expect(replaceArg.query.tab).toBe('outbox')
  })

  it('「已处理」页签：box=inbox 且 status 同时取已通过与已驳回', async () => {
    const wrapper = mountView()
    await flushPromises()
    approvalsApi.fetchApprovals.mockClear()
    const buttons = wrapper.findAll('.tab-buttons button')
    await buttons[2].trigger('click')
    await flushPromises()

    expect(approvalsApi.fetchApprovals).toHaveBeenCalledWith({
      box: 'inbox',
      status: 'approved,rejected',
      page: 1,
      size: 10
    })
  })

  it('分页换页携带页码重拉当前页签', async () => {
    approvalsApi.fetchApprovals.mockResolvedValue({
      list: [approval()],
      total: 11,
      page: 1,
      size: 10
    })
    const wrapper = mountView()
    await flushPromises()
    approvalsApi.fetchApprovals.mockClear()
    const pagerButtons = wrapper.findAll('.el-pagination button')
    // 布局 total, prev, pager, next：最后一个按钮是「下一页」
    await pagerButtons[pagerButtons.length - 1].trigger('click')
    await flushPromises()

    expect(approvalsApi.fetchApprovals).toHaveBeenCalledWith({
      box: 'inbox',
      status: 'pending',
      page: 2,
      size: 10
    })
  })
})

describe('审批决定（卡 A-4）', () => {
  async function openDetailOf(canDecide: boolean) {
    approvalsApi.fetchApproval.mockResolvedValue(approval({ canDecide }))
    approvalsApi.fetchApprovals.mockResolvedValue({
      list: [approval({ canDecide })],
      total: 1,
      page: 1,
      size: 10
    })
    const wrapper = mountView()
    await flushPromises()
    const buttons = wrapper.findAll('button')
    const detailBtn = buttons.find((b) => b.text() === '详情')
    await detailBtn!.trigger('click')
    await flushPromises()
    return wrapper
  }

  it('canDecide = true：通过（意见选填）调用 decideApproval 并刷新列表', async () => {
    const wrapper = await openDetailOf(true)
    const dialog = wrapper.findAllComponents({ name: 'ElDialog' })[0]
    const dialogButtons = dialog.findAll('button')
    const approveBtn = dialogButtons.find((b) => b.text() === '通过')
    await approveBtn!.trigger('click')
    await flushPromises()

    expect(approvalsApi.decideApproval).toHaveBeenCalledWith('9', {
      decision: 'approved',
      comment: undefined
    })
    // 决定后刷新列表
    expect(approvalsApi.fetchApprovals).toHaveBeenCalled()
  })

  it('驳回不填理由：前端拦下并提示，不发请求', async () => {
    const warnSpy = vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({}) as never)
    const wrapper = await openDetailOf(true)
    const dialog = wrapper.findAllComponents({ name: 'ElDialog' })[0]
    const dialogButtons = dialog.findAll('button')
    const rejectBtn = dialogButtons.find((b) => b.text() === '驳回')
    await rejectBtn!.trigger('click')
    await flushPromises()

    expect(approvalsApi.decideApproval).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalled()
  })

  it('驳回填了理由：调用 decideApproval（decision=rejected）', async () => {
    const wrapper = await openDetailOf(true)
    const dialog = wrapper.findAllComponents({ name: 'ElDialog' })[0]
    const textarea = dialog.find('textarea')
    await textarea.setValue('研究目标不清晰')
    const dialogButtons = dialog.findAll('button')
    const rejectBtn = dialogButtons.find((b) => b.text() === '驳回')
    await rejectBtn!.trigger('click')
    await flushPromises()

    expect(approvalsApi.decideApproval).toHaveBeenCalledWith('9', {
      decision: 'rejected',
      comment: '研究目标不清晰'
    })
  })

  it('canDecide = false：只读查看，不渲染审批按钮', async () => {
    const wrapper = await openDetailOf(false)
    const dialog = wrapper.findAllComponents({ name: 'ElDialog' })[0]
    const dialogButtons = dialog.findAll('button')
    expect(dialogButtons.find((b) => b.text() === '通过')).toBeUndefined()
    expect(dialogButtons.find((b) => b.text() === '驳回')).toBeUndefined()
    expect(dialog.text()).toContain('仅指定审批人或课题组组长可处理')
  })
})

describe('通知深链（卡 A-4）', () => {
  it('/approvals?tab=outbox&id=9：落在 outbox 页签、按 id 打开详情、随后清掉 id 参数', async () => {
    mocks.routeQuery = { tab: 'outbox', id: '9' }
    approvalsApi.fetchApproval.mockResolvedValue(approval({ canDecide: false }))

    const wrapper = mountView()
    await flushPromises()

    // 列表按 outbox 口径拉取
    expect(approvalsApi.fetchApprovals).toHaveBeenCalledWith(
      expect.objectContaining({ box: 'outbox' })
    )
    // 详情按深链 id 拉取并展示
    expect(approvalsApi.fetchApproval).toHaveBeenCalledWith('9')
    expect(wrapper.text()).toContain('校园二手书平台')
    // id 参数已从地址栏清掉，tab 保留
    expect(mocks.routerReplace).toHaveBeenCalled()
    const replaceArg = mocks.routerReplace.mock.calls[0][0] as { query: Record<string, unknown> }
    expect(replaceArg.query.id).toBeUndefined()
    expect(replaceArg.query.tab).toBe('outbox')
  })

  it('深链详情跨组 404：弹窗收起，不阻塞页签列表', async () => {
    mocks.routeQuery = { tab: 'inbox', id: '404' }
    approvalsApi.fetchApproval.mockRejectedValue({ code: 404, message: '审批不存在' })

    const wrapper = mountView()
    await flushPromises()

    expect(approvalsApi.fetchApprovals).toHaveBeenCalled()
    // 静默收起：不渲染详情内容
    expect(wrapper.text()).not.toContain('校园二手书平台')
  })
})

describe('课题组作用域：按组过滤走服务端（Issue #139）', () => {
  it('地址栏带 ?teamId=：请求带 teamId，列表与 total 直接采用接口结果，不再本地筛', async () => {
    mocks.routeQuery = { teamId: '7' }
    // 接口返回一张别组的单：证明前端没有再按组过滤（过滤已在服务端完成）；
    // total 给 23：分页器按接口的筛选后条数算出 3 页
    approvalsApi.fetchApprovals.mockResolvedValue({
      list: [approval({ team: { id: '9', name: '别的组' } })],
      total: 23,
      page: 1,
      size: 10
    })

    const wrapper = mountView()
    await flushPromises()

    expect(approvalsApi.fetchApprovals).toHaveBeenCalledWith({
      box: 'inbox',
      status: 'pending',
      teamId: '7',
      page: 1,
      size: 10
    })
    expect(wrapper.text()).toContain('别的组')
    expect(wrapper.findAll('.el-pager li')).toHaveLength(3)
  })

  it('不带 ?teamId=（个人层「待我审批」）：请求不带 teamId', async () => {
    mountView()
    await flushPromises()

    const query = approvalsApi.fetchApprovals.mock.calls[0][0] as Record<string, unknown>
    expect(query.teamId).toBeUndefined()
  })
})
