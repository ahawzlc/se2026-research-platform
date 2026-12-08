/**
 * 会议纪要 + AI 自动总结的前端测试（线③ 卡 M-1+，Issue #69）。
 *
 * 覆盖：
 *  - 打开会议详情时加载纪要；
 *  - AI 总结失败 → 显示红色提示 + 能重试（不弹错误页）；
 *  - 手动编辑保存 → 来源变成「人工填写」；
 *  - 待办转任务 → 调用接口并提示新建/跳过数量；
 *  - 上传材料 → 先传文件再调总结接口。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import { ElMessage } from 'element-plus'
import MeetingsView from '@/views/MeetingsView.vue'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => {
  const conversationsApi = {
    ensureMeetingConversation: vi.fn(),
    fetchMessages: vi.fn(),
    fetchMeetingDiscussionReadOnly: vi.fn(),
    sendMessage: vi.fn(),
    markRead: vi.fn()
  }
  const meetingsApi = {
    fetchMeetings: vi.fn(),
    fetchMeeting: vi.fn(),
    createMeeting: vi.fn(),
    updateMeeting: vi.fn(),
    deleteMeeting: vi.fn()
  }
  const meetingMinutesApi = {
    fetchMeetingMinutes: vi.fn(),
    saveMeetingMinutes: vi.fn(),
    summarizeMeetingMinutes: vi.fn(),
    uploadMeetingMaterial: vi.fn(),
    todosToTasks: vi.fn()
  }
  const projectsApi = { fetchProjects: vi.fn(), fetchProject: vi.fn() }
  const teamsApi = { fetchMyTeams: vi.fn(), fetchTeamMembers: vi.fn() }
  const fileApi = { uploadFile: vi.fn() }
  return {
    conversationsApi,
    meetingsApi,
    meetingMinutesApi,
    projectsApi,
    teamsApi,
    fileApi
  }
})

const { conversationsApi, meetingsApi, meetingMinutesApi, projectsApi, teamsApi, fileApi } = mocks

vi.mock('@/api', () => ({
  conversationsApi: mocks.conversationsApi,
  meetingsApi: mocks.meetingsApi,
  meetingMinutesApi: mocks.meetingMinutesApi,
  projectsApi: mocks.projectsApi,
  teamsApi: mocks.teamsApi,
  fileApi: mocks.fileApi
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ currentRoute: { value: { fullPath: '/meetings' } }, push: vi.fn(), replace: vi.fn() })
}))

const MEETING = {
  id: '7',
  projectId: '3',
  projectName: '科研项目',
  title: '第三次讨论会',
  heldAt: '2026-11-27 10:00:00',
  location: '会议室 A',
  content: '',
  status: 'ongoing',
  attendees: [],
  createdAt: '2026-11-27 09:00:00'
}

const MINUTES_DETAIL = {
  minutes: '## 主题\n模型选型\n\n## 结论\n先跑基线\n\n## 待办\n- [ ] 整理数据',
  // 取值与卡 A-1 冻结版枚举一致（discussion / ready）
  minutesSource: 'discussion' as const,
  minutesUpdatedBy: '1',
  minutesUpdatedAt: '2026-12-04 10:00:00',
  // 与后端真实返回字段对齐（Issue #107 D1）：minutes_status / minutes_error
  minutesStatus: 'ready' as const,
  minutesError: '',
  todos: ['- [ ] 整理数据'],
  topic: '模型选型',
  conclusion: '先跑基线',
  aiEnabled: true
}

beforeEach(() => {
  vi.clearAllMocks()
  projectsApi.fetchProjects.mockResolvedValue({
    list: [{ id: '3', name: '科研项目', teamId: '1', status: 'planning' }],
    total: 1
  })
  meetingsApi.fetchMeetings.mockResolvedValue({ list: [MEETING], total: 1 })
  meetingsApi.fetchMeeting.mockResolvedValue(MEETING)
  teamsApi.fetchMyTeams.mockResolvedValue([])
  teamsApi.fetchTeamMembers.mockResolvedValue({ list: [], total: 0 })
  projectsApi.fetchProject.mockResolvedValue({
    id: '3',
    name: '科研项目',
    teamId: '1',
    status: 'planning'
  })
  conversationsApi.ensureMeetingConversation.mockResolvedValue({ id: '20', type: 'meeting' })
  conversationsApi.fetchMessages.mockResolvedValue([])
  conversationsApi.fetchMeetingDiscussionReadOnly.mockResolvedValue({ readOnly: false, reason: '' })
  conversationsApi.markRead.mockResolvedValue({ ok: true })
  fileApi.uploadFile.mockResolvedValue({ id: '88' })

  meetingMinutesApi.fetchMeetingMinutes.mockResolvedValue({ ...MINUTES_DETAIL })
  meetingMinutesApi.saveMeetingMinutes.mockResolvedValue({
    ...MINUTES_DETAIL,
    minutesSource: 'manual' as const
  })
  meetingMinutesApi.summarizeMeetingMinutes.mockResolvedValue({ ...MINUTES_DETAIL })
  meetingMinutesApi.uploadMeetingMaterial.mockResolvedValue({ ...MINUTES_DETAIL })
  meetingMinutesApi.todosToTasks.mockResolvedValue({ created: ['101'], skipped: ['整理数据'] })
})

async function mountView() {
  const wrapper = mount(MeetingsView, {
    global: { plugins: [createPinia(), ElementPlus] }
  })
  await flushPromises()
  return wrapper
}

async function openDetail(wrapper: Awaited<ReturnType<typeof mountView>>) {
  const detailBtn = wrapper.findAll('button').find((b) => b.text().includes('详情'))
  if (detailBtn) {
    await detailBtn.trigger('click')
    await flushPromises()
  }
}

describe('会议纪要 + AI 自动总结（M-1+）', () => {
  it('打开会议详情时加载纪要，并展示主题 / 结论 / 待办', async () => {
    const wrapper = await mountView()
    await openDetail(wrapper)

    expect(meetingMinutesApi.fetchMeetingMinutes).toHaveBeenCalledWith('7')
    expect(wrapper.text()).toContain('会议纪要')
    expect(wrapper.text()).toContain('模型选型')
    expect(wrapper.text()).toContain('先跑基线')
    expect(wrapper.text()).toContain('整理数据')
    // 来源与状态标签
    expect(wrapper.text()).toContain('讨论区生成')
    expect(wrapper.text()).toContain('已生成')
  })

  it('AI 总结失败 → 显示红色提示而不是空白页，并能重试', async () => {
    meetingMinutesApi.fetchMeetingMinutes.mockResolvedValue({
      ...MINUTES_DETAIL,
      minutesStatus: 'failed',
      minutesError: 'AI 服务暂时不可用，请稍后重试'
    })

    const wrapper = await mountView()
    await openDetail(wrapper)

    expect(wrapper.text()).toContain('AI 服务暂时不可用，请稍后重试')

    // 重试成功 → 错误提示消失
    meetingMinutesApi.summarizeMeetingMinutes.mockResolvedValue({
      ...MINUTES_DETAIL,
      minutesStatus: 'ready',
      minutesError: ''
    })
    const summarizeBtn = wrapper.findAll('button').find((b) => b.text().includes('AI 总结'))
    await summarizeBtn?.trigger('click')
    await flushPromises()

    expect(meetingMinutesApi.summarizeMeetingMinutes).toHaveBeenCalledWith('7')
    expect(wrapper.text()).not.toContain('AI 服务暂时不可用，请稍后重试')
  })

  it('手动编辑纪要 → 保存后来源变为「人工填写」', async () => {
    const wrapper = await mountView()
    await openDetail(wrapper)

    const editBtn = wrapper.findAll('button').find((b) => b.text().includes('手动编辑'))
    expect(editBtn).toBeTruthy()
    await editBtn?.trigger('click')
    await flushPromises()

    const textarea = wrapper.find('.minutes textarea')
    expect(textarea.exists()).toBe(true)
    await textarea.setValue('## 主题\n手写的主题')

    const saveBtn = wrapper.findAll('button').find((b) => b.text().includes('保存'))
    await saveBtn?.trigger('click')
    await flushPromises()

    expect(meetingMinutesApi.saveMeetingMinutes).toHaveBeenCalledWith('7', '## 主题\n手写的主题')
    expect(wrapper.text()).toContain('人工填写')
  })

  it('待办转任务 → 调接口并提示新建 / 跳过数量', async () => {
    const success = vi.spyOn(ElMessage, 'success').mockImplementation(() => undefined)
    const wrapper = await mountView()
    await openDetail(wrapper)

    const convertBtn = wrapper.findAll('button').find((b) => b.text().includes('待办转任务'))
    expect(convertBtn).toBeTruthy()
    await convertBtn?.trigger('click')
    await flushPromises()

    expect(meetingMinutesApi.todosToTasks).toHaveBeenCalledWith('7')
    expect(success).toHaveBeenCalledWith(
      '已创建 1 个任务，跳过 1 个同名任务'
    )
    // 转换后要刷新纪要：回写的「已转换」态要立刻可见（#107 D2）
    expect(meetingMinutesApi.fetchMeetingMinutes).toHaveBeenCalledTimes(2)
    expect(meetingMinutesApi.fetchMeetingMinutes).toHaveBeenLastCalledWith('7')
  })

  it('上传会议材料 → 先传文件再调总结接口', async () => {
    const wrapper = await mountView()
    await openDetail(wrapper)

    const upload = wrapper.findComponent('.minutes-upload')
    const onChange = (upload.props() as Record<string, unknown>)['onChange'] as
      | ((f: unknown) => void)
      | undefined
    expect(typeof onChange).toBe('function')
    onChange?.({ raw: new File(['录音'], '会议录音.mp3', { type: 'audio/mpeg' }) })
    await flushPromises()

    expect(wrapper.text()).toContain('会议录音.mp3')

    const uploadBtn = wrapper.findAll('button').find((b) => b.text().includes('上传并总结'))
    await uploadBtn?.trigger('click')
    await flushPromises()

    expect(fileApi.uploadFile).toHaveBeenCalledTimes(1)
    expect(meetingMinutesApi.uploadMeetingMaterial).toHaveBeenCalledWith('7', '88')
  })

  it('AI 未配置时隐藏「AI 总结」按钮（不给出用不了的入口）', async () => {
    meetingMinutesApi.fetchMeetingMinutes.mockResolvedValue({
      ...MINUTES_DETAIL,
      aiEnabled: false
    })

    const wrapper = await mountView()
    await openDetail(wrapper)

    const summarizeBtn = wrapper.findAll('button').find((b) => b.text().includes('AI 总结'))
    expect(summarizeBtn).toBeUndefined()
  })
})

/**
 * Issue #107 D1 防复发：后端返回的是 minutes_status / minutes_error
 * （见 meeting-summary.service.ts 的 MeetingMinutesItem），
 * 前端必须按真实字段名渲染，否则状态 Tag 空白、失败原因丢失。
 */
describe('纪要状态字段名与后端对齐（#107 D1）', () => {
  it('minutesStatus 为 none 时不渲染空白状态 Tag', async () => {
    meetingMinutesApi.fetchMeetingMinutes.mockResolvedValue({
      ...MINUTES_DETAIL,
      minutesStatus: 'none',
      minutesError: ''
    })

    const wrapper = await mountView()
    await openDetail(wrapper)

    // 来源 Tag 仍显示，但不能出现空白的状态 Tag
    expect(wrapper.text()).toContain('讨论区生成')
    const tags = wrapper.findAll('.minutes .el-tag')
    expect(tags.length).toBeGreaterThan(0)
    expect(tags.every((t) => t.text().trim().length > 0)).toBe(true)
    expect(wrapper.text()).not.toContain('已生成')
  })

  it('minutesStatus 为 ready 时渲染「已生成」', async () => {
    const wrapper = await mountView()
    await openDetail(wrapper)

    expect(wrapper.text()).toContain('已生成')
  })

  it('minutesStatus 为 failed 且带 minutesError 时渲染错误提示且文案可见', async () => {
    meetingMinutesApi.fetchMeetingMinutes.mockResolvedValue({
      ...MINUTES_DETAIL,
      minutesStatus: 'failed',
      minutesError: 'AI 服务暂时不可用，请稍后重试'
    })

    const wrapper = await mountView()
    await openDetail(wrapper)

    const alert = wrapper.find('.minutes-error')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('AI 服务暂时不可用，请稍后重试')
  })
})

// 让 ElMessage 不往控制台刷屏
vi.spyOn(ElMessage, 'success')
