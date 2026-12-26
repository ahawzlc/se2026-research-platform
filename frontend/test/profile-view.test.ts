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
    fetchProfileTagCandidates: vi.fn(),
    updateProfileTags: vi.fn(),
    fetchProfilePortraitDay: vi.fn(),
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
  friendsApi.fetchProfileTagCandidates.mockResolvedValue({
    available: [
      { tag: 'LLM', count: 9 },
      { tag: 'CSV', count: 4 }
    ],
    presets: ['机器学习', '知识图谱'],
    selected: [],
    defaults: ['LLM', 'CSV']
  })
  friendsApi.updateProfileTags.mockResolvedValue({
    available: [],
    presets: [],
    selected: ['LLM'],
    defaults: []
  })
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

// ---------------------------------------------------------------- 个人画像

/** 造 371 天的方格：只有指定下标有活动 */
function buildDays(activeIndexes: number[], level = 2) {
  return Array.from({ length: 371 }, (_, i) => {
    const date = new Date(Date.UTC(2025, 11, 15) + i * 86_400_000).toISOString().slice(0, 10)
    return activeIndexes.includes(i)
      ? { date, level, count: 3, counts: { task: 3 } }
      : { date, level: 0, count: 0 }
  })
}

const PORTRAIT_FULL = {
  mode: 'full',
  days: buildDays([0, 370]),
  months: [
    { column: 0, label: '12月' },
    { column: 4, label: '1月' }
  ],
  tags: [
    { tag: 'LLM', count: 9, selected: true },
    { tag: 'CSV', count: 4, selected: false }
  ],
  totalEvents: 47,
  activeDays: 12,
  streak: 3,
  bestDay: { date: '2026-12-14', count: 9 }
}

const PORTRAIT_COARSE = {
  mode: 'coarse',
  days: buildDays([0, 370]),
  months: [{ column: 0, label: '12月' }],
  tags: []
}

describe('ProfileView 个人画像', () => {
  it('full 档：渲染方格、统计数字、图例与方向标签', async () => {
    friendsApi.fetchProfileSections.mockResolvedValue({
      ...SECTIONS_ALL,
      showSettings: { teams: true, achievements: true, stats: true, portrait: 'full' },
      portrait: PORTRAIT_FULL
    })

    const wrapper = mountView()
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('最近活跃')
    expect(text).toContain('过去一年共 47 次活跃')
    expect(text).toContain('连续活跃')
    expect(text).toContain('LLM')

    // 371 格 + 图例 5 格
    const grid = wrapper.find('.heatmap-grid')
    expect(grid.findAll('.heatmap-cell')).toHaveLength(371)
    expect(wrapper.find('.heatmap-legend').exists()).toBe(true)
    expect(wrapper.find('.heatmap--full').exists()).toBe(true)
  })

  it('coarse 档：同样的 371 格，但没有任何数字、图例与标签', async () => {
    mocks.route.params = { userId: '2' }
    friendsApi.fetchUserProfile.mockResolvedValue({
      id: '2',
      nickname: '李四',
      avatar: '',
      publicUid: 'U0000000002',
      relation: 'none',
      isSelf: false
    })
    friendsApi.fetchProfileSections.mockResolvedValue({
      stats: SECTIONS_ALL.stats,
      portrait: PORTRAIT_COARSE
    })

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('.heatmap-grid').findAll('.heatmap-cell')).toHaveLength(371)
    expect(wrapper.find('.heatmap-legend').exists()).toBe(false)
    expect(wrapper.find('.heatmap--coarse').exists()).toBe(true)
    // 没有 tooltip 内容
    expect(wrapper.html()).not.toContain('个事件')
    const text = wrapper.text()
    expect(text).toContain('仅展示活跃概况')
    expect(text).not.toContain('过去一年共')
    expect(text).not.toContain('连续活跃')
    expect(text).not.toContain('LLM')
  })

  it('hidden 档：后端不返回 portrait，板块整块不渲染', async () => {
    friendsApi.fetchProfileSections.mockResolvedValue({
      ...SECTIONS_ALL,
      showSettings: { teams: true, achievements: true, stats: true, portrait: 'hidden' }
    })

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).not.toContain('最近活跃')
    expect(wrapper.findAll('.profile-section')).toHaveLength(3)
  })

  it('没有文献也没有已选：给引导文案，并且仍能挑预设标签', async () => {
    friendsApi.fetchProfileTagCandidates.mockResolvedValue({
      available: [],
      presets: ['机器学习', '知识图谱'],
      selected: [],
      defaults: []
    })
    friendsApi.fetchProfileSections.mockResolvedValue({
      ...SECTIONS_ALL,
      portrait: { ...PORTRAIT_FULL, tags: [] }
    })

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).toContain('还没有选择方向标签')
    // 预设清单照常可挑（不自动填充）
    expect(wrapper.text()).toContain('机器学习')
    expect(wrapper.text()).toContain('知识图谱')
    expect(friendsApi.updateProfileTags).not.toHaveBeenCalled()
  })

  it('本人视角点可添加的标签：追加到已选并保存', async () => {
    friendsApi.fetchProfileSections.mockResolvedValue({
      ...SECTIONS_ALL,
      portrait: PORTRAIT_FULL
    })

    const wrapper = mountView()
    await flushPromises()

    const tag = wrapper.findAll('.me-tag').find((node) => node.text().includes('CSV'))
    expect(tag).toBeTruthy()
    await tag!.trigger('click')
    await flushPromises()

    // 已选本来是空，点 CSV 就是只选它
    expect(friendsApi.updateProfileTags).toHaveBeenCalledWith(['CSV'])
  })

  it('自定义标签：输入后回车提交，保存并清空输入框', async () => {
    friendsApi.fetchProfileSections.mockResolvedValue({
      ...SECTIONS_ALL,
      portrait: PORTRAIT_FULL
    })

    const wrapper = mountView()
    await flushPromises()

    const input = wrapper.find('.me-tag-custom input')
    expect(input.exists()).toBe(true)
    await input.setValue('图神经网络')

    const addBtn = wrapper
      .findAll('.me-tag-custom button')
      .find((button) => button.text().trim() === '添加')
    expect(addBtn).toBeTruthy()
    await addBtn!.trigger('click')
    await flushPromises()

    expect(friendsApi.updateProfileTags).toHaveBeenCalledWith(['图神经网络'])
  })

  it('他人视角标签只读：不可点击、不调保存接口', async () => {
    mocks.route.params = { userId: '2' }
    friendsApi.fetchUserProfile.mockResolvedValue({
      id: '2',
      nickname: '李四',
      avatar: '',
      publicUid: 'U0000000002',
      relation: 'none',
      isSelf: false
    })
    friendsApi.fetchProfileSections.mockResolvedValue({
      stats: SECTIONS_ALL.stats,
      portrait: PORTRAIT_FULL
    })

    const wrapper = mountView()
    await flushPromises()

    const tag = wrapper.findAll('.me-tag')[0]
    expect(tag.attributes('disabled')).toBeDefined()
    await tag.trigger('click')
    await flushPromises()
    expect(friendsApi.updateProfileTags).not.toHaveBeenCalled()
    // 他人视角不拉标签候选
    expect(friendsApi.fetchProfileTagCandidates).not.toHaveBeenCalled()
  })

  it('编辑弹窗：画像三档单选，保存 payload 携带 profilePortraitVisibility', async () => {
    const wrapper = mountView()
    await flushPromises()

    const editBtn = wrapper.findAll('button').find((button) => button.text().trim() === '编辑资料')
    await editBtn!.trigger('click')
    await flushPromises()

    const dialog = wrapper.findAllComponents({ name: 'ElDialog' })[0]
    expect(dialog.text()).toContain('画像可见度')
    expect(dialog.text()).toContain('完全可见')
    expect(dialog.text()).toContain('仅粗粒度')
    expect(dialog.text()).toContain('完全不可见')

    const radios = dialog.findAllComponents({ name: 'ElRadio' })
    // 3 个可见范围 + 3 个画像档位
    const portraitRadios = radios.slice(3)
    expect(portraitRadios).toHaveLength(3)
    // 改值要打在 radio-group 上（el-radio 的 update 不会冒泡成 v-model 的更新）
    const groups = dialog.findAllComponents({ name: 'ElRadioGroup' })
    expect(groups).toHaveLength(2)
    await groups[1].vm.$emit('update:modelValue', 'coarse')
    await flushPromises()

    const saveBtn = dialog.findAll('button').find((button) => button.text().trim() === '保存')
    await saveBtn!.trigger('click')
    await flushPromises()

    expect(friendsApi.updateMyProfile).toHaveBeenCalledWith(
      expect.objectContaining({ profilePortraitVisibility: 'coarse' })
    )
  })

  // ------------------------------------------------------------ 按日下钻
  it('full 档点选某天：拉当日明细并列出事件，再点一次收起', async () => {
    friendsApi.fetchProfileSections.mockResolvedValue({
      ...SECTIONS_ALL,
      portrait: PORTRAIT_FULL
    })
    friendsApi.fetchProfilePortraitDay.mockResolvedValue({
      date: '2026-12-16',
      count: 2,
      counts: { task: 2 },
      events: [
        {
          at: '2026-12-16 10:00:00',
          type: 'task_done',
          dimension: 'task',
          title: '写实验报告',
          projectName: '感知项目'
        },
        {
          at: '2026-12-16 14:30:00',
          type: 'comment_create',
          dimension: 'discussion',
          title: '评审意见',
          projectName: '感知项目'
        }
      ]
    })

    const wrapper = mountView()
    await flushPromises()

    // 第一天（第一格）可点
    const cell = wrapper.find('.heatmap-grid .heatmap-cell')
    expect(cell.classes()).toContain('is-clickable')
    await cell.trigger('click')
    await flushPromises()

    expect(friendsApi.fetchProfilePortraitDay).toHaveBeenCalledTimes(1)
    const text = wrapper.text()
    expect(text).toContain('2 个事件')
    const detail = wrapper.find('.me-day-detail').text()
    expect(detail).toContain('写实验报告')
    expect(detail).toContain('评审意见')
    // 时间只留 HH:mm
    expect(detail).toContain('10:00')
    expect(detail).not.toContain('10:00:00')

    // 再点一次同一天：收起
    await cell.trigger('click')
    await flushPromises()
    expect(wrapper.find('.me-day-detail').exists()).toBe(false)
  })

  it('同一天重复点选走缓存，不重复请求', async () => {
    friendsApi.fetchProfileSections.mockResolvedValue({
      ...SECTIONS_ALL,
      portrait: PORTRAIT_FULL
    })
    friendsApi.fetchProfilePortraitDay.mockResolvedValue({
      date: '2026-12-01',
      count: 0,
      counts: {},
      events: []
    })

    const wrapper = mountView()
    await flushPromises()

    const cell = wrapper.find('.heatmap-grid .heatmap-cell')
    await cell.trigger('click')
    await flushPromises()
    await cell.trigger('click') // 收起
    await flushPromises()
    await cell.trigger('click') // 再打开
    await flushPromises()

    expect(friendsApi.fetchProfilePortraitDay).toHaveBeenCalledTimes(1)
  })

  it('coarse 档不可点选（入口不开放）', async () => {
    mocks.route.params = { userId: '2' }
    friendsApi.fetchUserProfile.mockResolvedValue({
      id: '2',
      nickname: '李四',
      avatar: '',
      publicUid: 'U0000000002',
      relation: 'none',
      isSelf: false
    })
    friendsApi.fetchProfileSections.mockResolvedValue({
      stats: SECTIONS_ALL.stats,
      portrait: PORTRAIT_COARSE
    })

    const wrapper = mountView()
    await flushPromises()

    const cell = wrapper.find('.heatmap-grid .heatmap-cell')
    expect(cell.classes()).not.toContain('is-clickable')
    await cell.trigger('click')
    await flushPromises()
    expect(friendsApi.fetchProfilePortraitDay).not.toHaveBeenCalled()
  })
})
