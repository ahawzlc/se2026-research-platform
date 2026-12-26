/**
 * 课题组成员与退出功能组件测试（Issue #77）。
 *
 * 覆盖：
 *  - 普通成员/管理员点击「退出课题组」二次确认后调用 leaveTeam 并刷新课题组列表；
 *  - 取消二次确认不发请求；
 *  - 多人课题组组长点击「退出课题组」拦截并提示先转让组长，不调 leaveTeam；
 *  - 单人课题组组长按钮文案显示「退出并解散」，确认后调用 leaveTeam；
 *  - 组长点击「设为组长」确认后调用 transferTeamOwner 并刷新列表；
 *  - 组长点击「移除」确认后调用 removeTeamMember 并刷新成员；普通成员不渲染操作列。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ElementPlus, { ElMessage, ElMessageBox } from 'element-plus'
import MembersView from '@/views/MembersView.vue'

const mocks = vi.hoisted(() => ({
  teamsApi: {
    fetchMyTeams: vi.fn(),
    fetchTeamMembers: vi.fn(),
    createTeam: vi.fn(),
    joinTeam: vi.fn(),
    updateMemberRole: vi.fn(),
    leaveTeam: vi.fn(),
    transferTeamOwner: vi.fn(),
    removeTeamMember: vi.fn(),
    fetchTeamInviteCode: vi.fn()
  }
}))

const { teamsApi } = mocks

vi.mock('@/api', () => ({
  teamsApi: mocks.teamsApi
}))

function mountView() {
  return mount(MembersView, {
    global: {
      plugins: [ElementPlus]
    }
  })
}

const ownerMember = {
  userId: '1',
  username: 'zhangsan',
  nickname: '张三',
  avatar: '',
  email: 'z@example.com',
  role: 'owner',
  joinedAt: '2026-11-01 10:00:00'
}

const normalMember = {
  userId: '2',
  username: 'lisi',
  nickname: '李四',
  avatar: '',
  email: 'l@example.com',
  role: 'member',
  joinedAt: '2026-11-02 10:00:00'
}

describe('MembersView 退出与成员管理（Issue #77）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('普通成员点击「退出课题组」：确认后调 leaveTeam 并刷新，取消则不发请求', async () => {
    teamsApi.fetchMyTeams
      .mockResolvedValueOnce([
        { id: '7', name: '智能感知组', description: '', role: 'member', joinedAt: '2026-11-02 10:00:00' }
      ])
      .mockResolvedValueOnce([])
    teamsApi.fetchTeamMembers.mockResolvedValue({
      list: [ownerMember, normalMember],
      total: 2,
      page: 1,
      size: 50
    })
    teamsApi.leaveTeam.mockResolvedValue({ left: true, dissolved: false })

    const confirmSpy = vi
      .spyOn(ElMessageBox, 'confirm')
      .mockRejectedValueOnce('cancel')
      .mockResolvedValueOnce('confirm' as never)
    const successSpy = vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() } as never))

    const wrapper = mountView()
    await flushPromises()

    // 普通成员不显示「设为组长 / 移除」
    expect(wrapper.text()).not.toContain('设为组长')
    const leaveBtn = wrapper.findAll('button').find((b) => b.text().trim() === '退出课题组')
    expect(leaveBtn).toBeTruthy()

    // 第一次取消
    await leaveBtn!.trigger('click')
    await flushPromises()
    expect(teamsApi.leaveTeam).not.toHaveBeenCalled()

    // 第二次确认
    await leaveBtn!.trigger('click')
    await flushPromises()
    expect(confirmSpy).toHaveBeenCalledTimes(2)
    expect(teamsApi.leaveTeam).toHaveBeenCalledWith('7')
    expect(successSpy).toHaveBeenCalledWith('已退出课题组')
    expect(teamsApi.fetchMyTeams).toHaveBeenCalledTimes(2)
  })

  it('多人组组长点击「退出课题组」：提示先转让组长，不直接调用 leaveTeam', async () => {
    teamsApi.fetchMyTeams.mockResolvedValue([
      { id: '7', name: '智能感知组', description: '', role: 'owner', joinedAt: '2026-11-01 10:00:00' }
    ])
    teamsApi.fetchTeamMembers.mockResolvedValue({
      list: [ownerMember, normalMember],
      total: 2,
      page: 1,
      size: 50
    })
    const warnSpy = vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: vi.fn() } as never))

    const wrapper = mountView()
    await flushPromises()

    const leaveBtn = wrapper.findAll('button').find((b) => b.text().trim() === '退出课题组')
    expect(leaveBtn).toBeTruthy()
    await leaveBtn!.trigger('click')
    await flushPromises()

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('先在下方成员列表中将组长转让'))
    expect(teamsApi.leaveTeam).not.toHaveBeenCalled()
  })

  it('仅剩组长本人时显示「退出并解散」，确认后调用 leaveTeam 并提示已解散', async () => {
    teamsApi.fetchMyTeams
      .mockResolvedValueOnce([
        { id: '7', name: '单人组', description: '', role: 'owner', joinedAt: '2026-11-01 10:00:00' }
      ])
      .mockResolvedValueOnce([])
    teamsApi.fetchTeamMembers.mockResolvedValue({
      list: [ownerMember],
      total: 1,
      page: 1,
      size: 50
    })
    teamsApi.leaveTeam.mockResolvedValue({ left: true, dissolved: true })
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as never)
    const successSpy = vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() } as never))

    const wrapper = mountView()
    await flushPromises()

    const dissolveBtn = wrapper.findAll('button').find((b) => b.text().trim() === '退出并解散')
    expect(dissolveBtn).toBeTruthy()
    await dissolveBtn!.trigger('click')
    await flushPromises()

    expect(teamsApi.leaveTeam).toHaveBeenCalledWith('7')
    expect(successSpy).toHaveBeenCalledWith('已退出并解散课题组')
  })

  it('组长可转让组长身份并移除其他成员', async () => {
    teamsApi.fetchMyTeams.mockResolvedValue([
      { id: '7', name: '智能感知组', description: '', role: 'owner', joinedAt: '2026-11-01 10:00:00' }
    ])
    teamsApi.fetchTeamMembers.mockResolvedValue({
      list: [ownerMember, normalMember],
      total: 2,
      page: 1,
      size: 50
    })
    teamsApi.transferTeamOwner.mockResolvedValue({ ...normalMember, role: 'owner' })
    teamsApi.removeTeamMember.mockResolvedValue({ removed: true })
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as never)
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() } as never))

    const wrapper = mountView()
    await flushPromises()

    const transferBtn = wrapper
      .findAll('.el-table__body button')
      .find((b) => b.text().trim() === '设为组长')
    expect(transferBtn).toBeTruthy()
    await transferBtn!.trigger('click')
    await flushPromises()
    expect(teamsApi.transferTeamOwner).toHaveBeenCalledWith('7', '2')

    const removeBtn = wrapper
      .findAll('.el-table__body button')
      .find((b) => b.text().trim() === '移除')
    expect(removeBtn).toBeTruthy()
    await removeBtn!.trigger('click')
    await flushPromises()
    expect(teamsApi.removeTeamMember).toHaveBeenCalledWith('7', '2')
  })
})

describe('MembersView 查看邀请码（Issue #92）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('非组长不渲染「查看邀请码」按钮', async () => {
    teamsApi.fetchMyTeams.mockResolvedValue([
      { id: '7', name: '智能感知组', description: '', role: 'member', joinedAt: '2026-11-02 10:00:00' }
    ])
    teamsApi.fetchTeamMembers.mockResolvedValue({
      list: [ownerMember, normalMember],
      total: 2,
      page: 1,
      size: 50
    })

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).not.toContain('查看邀请码')
    expect(teamsApi.fetchTeamInviteCode).not.toHaveBeenCalled()
  })

  it('组长点击「查看邀请码」后弹窗展示接口返回的邀请码', async () => {
    teamsApi.fetchMyTeams.mockResolvedValue([
      { id: '7', name: '智能感知组', description: '', role: 'owner', joinedAt: '2026-11-01 10:00:00' }
    ])
    teamsApi.fetchTeamMembers.mockResolvedValue({
      list: [ownerMember, normalMember],
      total: 2,
      page: 1,
      size: 50
    })
    teamsApi.fetchTeamInviteCode.mockResolvedValue({ inviteCode: 'A3BK7QXR' })

    const wrapper = mountView()
    await flushPromises()

    const viewBtn = wrapper.findAll('button').find((b) => b.text().trim() === '查看邀请码')
    expect(viewBtn).toBeTruthy()
    await viewBtn!.trigger('click')
    await flushPromises()

    expect(teamsApi.fetchTeamInviteCode).toHaveBeenCalledWith('7')
    // 弹窗内容渲染在组件内（el-dialog 默认不 append-to-body），按样式类断言展示的邀请码
    expect(wrapper.find('.invite-code').text()).toContain('A3BK7QXR')
  })
})
