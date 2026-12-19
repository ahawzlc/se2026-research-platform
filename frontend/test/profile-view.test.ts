/**
 * 个人主页板块级展示开关组件测试（Issue #132）。
 *
 * 覆盖：
 *  - 本人视角：三个板块渲染 + 开关 off 的板块带「已对他人隐藏」标记；
 *  - 空数据：课题组 / 成果 / 参与足迹显示空态文案；
 *  - 他人视角：接口只返回 on 板块时只渲染对应板块，无「已对他人隐藏」标记；
 *  - 编辑资料弹窗：含三个板块开关，保存时 payload 携带三开关。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import ProfileView from '@/views/ProfileView.vue'

const mocks = vi.hoisted(() => ({
  friendsApi: {
    fetchMyProfile: vi.fn(),
    fetchUserProfile: vi.fn(),
    fetchProfileSections: vi.fn(),
    updateMyProfile: vi.fn(),
    createFriendRequest: vi.fn(),
    removeFriend: vi.fn()
  },
  fileApi: {
    uploadFile: vi.fn()
  },
  conversationsApi: {
    openPrivateConversationByUid: vi.fn()
  },
  route: { params: {} as Record<string, string> },
  router: {
    back: vi.fn(),
    push: vi.fn()
  }
}))

const { friendsApi } = mocks

vi.mock('@/api', () => ({
  friendsApi: mocks.friendsApi,
  fileApi: mocks.fileApi,
  conversationsApi: mocks.conversationsApi
}))

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => mocks.router
}))

const SELF_PROFILE = {
  id: '1',
  username: 'zhangsan',
  nickname: '张三',
  avatar: '',
  publicUid: 'U0000000001',
  bio: '你好',
  profileVisibility: 'public',
  profileShowTeams: 1,
  profileShowAchievements: 0,
  profileShowStats: 1,
  createdAt: '2026-11-23 10:00:00',
  relation: 'none',
  isSelf: true
}

const SECTIONS_ALL = {
  showSettings: { teams: true, achievements: false, stats: true },
  teams: [{ id: '7', name: '智能感知组', role: 'owner', joinedAt: '2026-11-01 10:00:00' }],
  achievements: {
    total: 2,
    list: [
      {
        id: '9',
        title: '论文A',
        type: 'paper',
        projectName: '项目A',
        approvalStatus: 'approved',
        createdAt: '2026-12-01 08:00:00'
      }
    ]
  },
  stats: {
    totalEvents: 6,
    activeDays: 2,
    dimensions: [
      { key: 'task', label: '任务推进', count: 4 },
      { key: 'achievement', label: '成果沉淀', count: 2 },
      { key: 'milestone', label: '里程碑达成', count: 0 },
      { key: 'meeting', label: '会议参与', count: 0 },
      { key: 'literature', label: '文献工作', count: 0 },
      { key: 'discussion', label: '讨论互动', count: 0 }
    ],
    teams: [{ name: '智能感知组', count: 6 }]
  }
}

function mountView() {
  return mount(ProfileView, {
    global: {
      plugins: [createPinia(), ElementPlus]
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.route.params = {}
  friendsApi.fetchMyProfile.mockResolvedValue(SELF_PROFILE)
  friendsApi.fetchProfileSections.mockResolvedValue(SECTIONS_ALL)
  friendsApi.updateMyProfile.mockResolvedValue(SELF_PROFILE)
})

describe('ProfileView 主页板块（Issue #132）', () => {
  it('本人视角：三个板块都渲染，off 板块带「已对他人隐藏」标记', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(friendsApi.fetchMyProfile).toHaveBeenCalled()
    expect(friendsApi.fetchProfileSections).toHaveBeenCalledWith('1')

    const cards = wrapper.findAll('.profile-section')
    expect(cards).toHaveLength(3)

    // 课题组
    expect(cards[0].text()).toContain('加入的课题组')
    expect(cards[0].text()).toContain('智能感知组')
    expect(cards[0].text()).toContain('组长')
    expect(cards[0].text()).not.toContain('已对他人隐藏')

    // 成果：本人开关 off → 照常显示内容 + 隐藏标记
    expect(cards[1].text()).toContain('取得的成果')
    expect(cards[1].text()).toContain('共 2 项')
    expect(cards[1].text()).toContain('论文A')
    expect(cards[1].text()).toContain('论文')
    expect(cards[1].text()).toContain('项目A')
    expect(cards[1].text()).toContain('已对他人隐藏')

    // 参与足迹
    expect(cards[2].text()).toContain('参与足迹')
    expect(cards[2].text()).toContain('总活跃天数：2 天')
    expect(cards[2].text()).toContain('总事件数：6')
    expect(cards[2].text()).toContain('任务推进')
    expect(cards[2].text()).toContain('智能感知组')
    // 主视觉里不放解释性文字（负责人 2026-12-18 的要求：不写「不用于评价贡献」这类说明）
    expect(cards[2].text()).not.toContain('不用于评价贡献')
    expect(cards[2].text()).not.toContain('已对他人隐藏')
  })

  it('空数据：三个板块显示空态文案', async () => {
    friendsApi.fetchProfileSections.mockResolvedValue({
      showSettings: { teams: true, achievements: true, stats: true },
      teams: [],
      achievements: { total: 0, list: [] },
      stats: {
        totalEvents: 0,
        activeDays: 0,
        dimensions: [
          { key: 'task', label: '任务推进', count: 0 },
          { key: 'achievement', label: '成果沉淀', count: 0 },
          { key: 'milestone', label: '里程碑达成', count: 0 },
          { key: 'meeting', label: '会议参与', count: 0 },
          { key: 'literature', label: '文献工作', count: 0 },
          { key: 'discussion', label: '讨论互动', count: 0 }
        ],
        teams: []
      }
    })

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).toContain('还没有加入任何课题组')
    expect(wrapper.text()).toContain('还没有登记的成果')
    expect(wrapper.text()).toContain('还没有参与记录')
  })

  it('他人视角：只渲染接口返回的 on 板块，不显示隐藏标记', async () => {
    mocks.route.params = { userId: '2' }
    const otherProfile = {
      id: '2',
      nickname: '李四',
      avatar: '',
      publicUid: 'U0000000002',
      bio: '对方简介',
      profileVisibility: 'public',
      createdAt: '2026-11-24 10:00:00',
      relation: 'none',
      isSelf: false
    }
    friendsApi.fetchUserProfile.mockResolvedValue(otherProfile)
    friendsApi.fetchProfileSections.mockResolvedValue({
      teams: SECTIONS_ALL.teams,
      stats: SECTIONS_ALL.stats
    })

    const wrapper = mountView()
    await flushPromises()

    expect(friendsApi.fetchUserProfile).toHaveBeenCalledWith('2')
    expect(friendsApi.fetchProfileSections).toHaveBeenCalledWith('2')

    const cards = wrapper.findAll('.profile-section')
    expect(cards).toHaveLength(2)
    const text = wrapper.text()
    expect(text).toContain('加入的课题组')
    expect(text).toContain('参与足迹')
    expect(text).not.toContain('取得的成果')
    expect(text).not.toContain('已对他人隐藏')
  })

  it('编辑弹窗：含三个板块开关，保存 payload 携带三开关', async () => {
    const wrapper = mountView()
    await flushPromises()

    const editBtn = wrapper.findAll('button').find((button) => button.text().trim() === '编辑资料')
    expect(editBtn).toBeTruthy()
    await editBtn!.trigger('click')
    await flushPromises()

    const dialog = wrapper.findAllComponents({ name: 'ElDialog' })[0]
    expect(dialog).toBeTruthy()
    expect(dialog.text()).toContain('主页板块展示')
    expect(dialog.text()).toContain('加入的课题组')
    expect(dialog.text()).toContain('取得的成果')
    expect(dialog.text()).toContain('参与足迹')

    const switches = dialog.findAllComponents({ name: 'ElSwitch' })
    expect(switches).toHaveLength(3)
    // 初始值来自本人主页开关（1 / 0 / 1）
    expect(switches[0].props('modelValue')).toBe(1)
    expect(switches[1].props('modelValue')).toBe(0)
    expect(switches[2].props('modelValue')).toBe(1)

    // 把三个开关都设成关闭，再保存
    await switches[0].vm.$emit('update:modelValue', 0)
    await switches[1].vm.$emit('update:modelValue', 0)
    await switches[2].vm.$emit('update:modelValue', 0)
    await flushPromises()

    const saveBtn = dialog.findAll('button').find((button) => button.text().trim() === '保存')
    expect(saveBtn).toBeTruthy()
    await saveBtn!.trigger('click')
    await flushPromises()

    expect(friendsApi.updateMyProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        nickname: '张三',
        profileShowTeams: 0,
        profileShowAchievements: 0,
        profileShowStats: 0
      })
    )
  })
})
