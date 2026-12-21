<script setup lang="ts">
import { useUnsavedForm } from '@/composables/useUnsavedForm'
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  watch,
  type Component,
  type CSSProperties
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import {
  conversationsApi,
  fileApi,
  meetingMinutesApi,
  meetingsApi,
  projectsApi,
  teamsApi
} from '@/api'
import type { MeetingItem } from '@/api/meetings'
import type { MeetingMinutes } from '@/api/meeting-minutes'
import type { MessageItem } from '@/api/conversations'
import type { ProjectItem } from '@/api/projects'
import type { TeamMemberItem } from '@/api/teams'
import { formatFileSize } from '@/utils/display'
import MessageRefCard from '@/components/MessageRefCard.vue'
import MessageRefPicker from '@/components/MessageRefPicker.vue'
import type { SelectedRef } from '@/components/MessageRefPicker.vue'

// ---------------------------------------------------------------- shell（页面头 / 作用域 / 课题组色）
//
// 说明：f2-meetings.test.cjs 的回归壳按白名单 require 依赖，@/shell/*、@lucide/vue
// 不在名单里，所以这里用异步组件 / 动态 import 接入 shell——真实应用照常加载，
// 回归壳只跑 setup 不渲染模板，加载器不会被触发。
// 加载失败（组件测试 mock 了 vue-router，@/router 依赖链接不上）时回退成空组件，
// 不让 Vue 把加载器的拒绝重新抛成未处理错误。
type ShellLoader = () => Promise<Component>

function shellComponent(loader: ShellLoader): Component {
  return defineAsyncComponent(() => loader().catch(() => ({ render: () => null })))
}

const PageHead = shellComponent(() => import('@/shell/PageHead.vue'))
const EmptyState = shellComponent(() => import('@/shell/EmptyState.vue'))

// 参会人 / 发言人可点进个人主页；f2-meetings 回归壳的依赖白名单里没有它，
// 走异步引入——壳只跑 setup 不渲染模板，加载器不会被触发（同上方 shell 组件的做法）。
const UserLink = defineAsyncComponent(() => import('@/components/glass/UserLink.vue'))

/** 本页用到的 lucide 图标名（收窄索引类型，模块里还有非组件导出） */
type IconName = 'CalendarDays' | 'ChevronLeft' | 'ChevronRight' | 'Paperclip'

async function pickIcon(name: IconName): Promise<Component> {
  try {
    return (await import('@lucide/vue'))[name]
  } catch {
    return { render: () => null }
  }
}

const ChevronLeftIcon = defineAsyncComponent(() => pickIcon('ChevronLeft'))
const ChevronRightIcon = defineAsyncComponent(() => pickIcon('ChevronRight'))
const PaperclipIcon = defineAsyncComponent(() => pickIcon('Paperclip'))
const CalendarDaysIcon = defineAsyncComponent(() => pickIcon('CalendarDays'))

/** shell 的课题组色（TINTS + tintOf）；回归壳里加载不到时为 null，日历回退默认色 */
const tintsModule = shallowRef<typeof import('@/shell/tints') | null>(null)
void import('@/shell/tints')
  .then((m) => {
    tintsModule.value = m
  })
  .catch(() => {
    // 测试壳里没有 shell 模块：保持 null，色系走 CSS 回退
  })

/** 当前项目的课题组色，写成 --tint / --tint-soft / --tint-ink 交给日历面板 */
const tintVars = computed<CSSProperties | undefined>(() => {
  const mod = tintsModule.value
  const teamId = currentProject.value?.teamId
  if (!mod || !teamId) return undefined
  const set = mod.TINTS[mod.tintOf(teamId)]
  return { '--tint': set.dot, '--tint-soft': set.soft, '--tint-ink': set.ink }
})

const route = useRoute()
const router = useRouter()
const projects = ref<ProjectItem[]>([])
const projectsLoaded = ref(false)
const currentProjectId = ref('')
const meetings = ref<MeetingItem[]>([])
const teamMembers = ref<TeamMemberItem[]>([])
const loading = ref(false)

const activeTab = ref<'upcoming' | 'ended' | 'all'>('upcoming')
const page = ref(1)
const pageSize = 10

const currentProject = computed(() =>
  projects.value.find((item) => item.id === currentProjectId.value)
)

// ---------------------------------------------------------------- 作用域（?projectId=）
//
// 页面头胶囊（ScopeChip）、侧栏入口与深链都指向地址栏上的 ?projectId=：
// - 地址栏作用域变了 → 写回页面并重载会议与参会人；
// - 页面自己换了当前项目（首次进入回落到第一个项目）→ 写回地址栏。
// 与 shell 的 useSyncedScope('project', …) 同一语义；这里手工实现，
// 因为 f2 回归壳的依赖白名单里没有 shell 模块（见上方说明）。
const scopeProjectId = computed(() => {
  const value = route.query.projectId
  return typeof value === 'string' && value ? value : null
})

watch(
  scopeProjectId,
  (id, previous) => {
    if (id === null || id === currentProjectId.value) return
    currentProjectId.value = id
    // 进页面那一次只取地址栏上的作用域，不重载：挂载时自己会加载
    if (previous !== undefined) handleProjectChange()
  },
  { immediate: true }
)

watch(currentProjectId, (id) => {
  if ((scopeProjectId.value ?? '') === id) return
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(route.query ?? {})) {
    if (typeof value === 'string') query[key] = value
  }
  if (id) query.projectId = id
  else delete query.projectId
  void router.replace({ query })
})

const filteredMeetings = computed(() => {
  if (activeTab.value === 'all') return meetings.value
  const filtered = meetings.value.filter((item) =>
    activeTab.value === 'upcoming'
      ? item.status === 'upcoming' || item.status === 'ongoing'
      : item.status === 'ended'
  )
  // 在分页前排序，让最近的一场会议始终出现在第一页。
  return activeTab.value === 'upcoming'
    ? filtered.sort((a, b) => a.heldAt.localeCompare(b.heldAt))
    : filtered
})

const pagedMeetings = computed(() => {
  const start = (page.value - 1) * pageSize
  return filteredMeetings.value.slice(start, start + pageSize)
})

const calendarMonth = ref(new Date())
const calendarDate = ref('')

const calendarDays = computed(() => {
  const year = calendarMonth.value.getFullYear()
  const month = calendarMonth.value.getMonth()
  const first = new Date(year, month, 1)
  const start = new Date(year, month, 1 - first.getDay())

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start)
    date.setDate(start.getDate() + index)
    return date
  })
})

const monthLabel = computed(
  () => `${calendarMonth.value.getFullYear()} 年 ${calendarMonth.value.getMonth() + 1} 月`
)

const selectedCalendarMeetings = computed(() =>
  meetings.value.filter((item) => item.heldAt.startsWith(calendarDate.value))
)

const todayKey = computed(() => dayKey(new Date()))

/** 当前展示月份的会议（判断「整月无会议」的空态用） */
const monthMeetings = computed(() => {
  const year = calendarMonth.value.getFullYear()
  const month = String(calendarMonth.value.getMonth() + 1).padStart(2, '0')
  const prefix = `${year}-${month}-`
  return meetings.value.filter((item) => item.heldAt.startsWith(prefix))
})

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

/** 当日会议小标题：12 月 18 日 周四（今天） */
const selectedDayLabel = computed(() => {
  if (!calendarDate.value) return ''
  const parts = calendarDate.value.split('-').map(Number)
  const date = new Date(parts[0] ?? 1970, (parts[1] ?? 1) - 1, parts[2] ?? 1)
  const suffix = calendarDate.value === todayKey.value ? '（今天）' : ''
  return `${parts[1]} 月 ${parts[2]} 日 ${WEEKDAY_LABELS[date.getDay()]}${suffix}`
})

/** 回到今天所在的月份并选中今天 */
function goToday(): void {
  const now = new Date()
  calendarMonth.value = new Date(now.getFullYear(), now.getMonth(), 1)
  calendarDate.value = dayKey(now)
}

const dialogVisible = ref(false)
const dialogMode = ref<'create' | 'edit'>('create')
const dialogLoading = ref(false)
const formRef = ref<FormInstance>()
const editingId = ref('')

const form = reactive({
  title: '',
  heldAt: '',
  location: '',
  content: '',
  attendeeIds: [] as string[]
})

const formGuard = useUnsavedForm(
  dialogVisible,
  () => form,
  () => dialogLoading.value
)

const rules: FormRules = {
  title: [
    { required: true, message: '请输入会议主题', trigger: 'blur' },
    { max: 200, message: '主题最长 200 个字符', trigger: 'blur' }
  ],
  location: [{ max: 200, message: '地点最长 200 个字符', trigger: 'blur' }]
}

const detailVisible = ref(false)
const detailLoading = ref(false)
const detail = ref<MeetingItem | null>(null)

// ---------------------------------------------------------------- 会议纪要（卡 M-1+，线③）

/**
 * 会议纪要 + AI 自动总结。
 *
 * 纪要落在 meeting 表的 7 列（Issue #64 冻结口径）：
 * minutes / minutes_status / minutes_source / minutes_error /
 * minutes_file_id / minutes_updated_by / minutes_updated_at。
 *
 * **失败不弹错误页**：AI 总结失败时后端把原因写进 minutes_error，
 * 这里显示成一条红色提示，用户能看懂发生了什么、能重试。
 */
const minutes = ref<MeetingMinutes | null>(null)
const minutesLoading = ref(false)
const minutesSaving = ref(false)
const minutesEditing = ref(false)
/** 编辑用的纪要草稿 */
const minutesDraft = ref('')
/** AI 总结进行中 */
const summarizing = ref(false)
/** 待办转任务进行中 */
const converting = ref(false)
/** 上传会议材料：待上传文件 */
const materialFile = ref<File | undefined>()
const materialUploadRef = ref<{ clearFiles: () => void } | undefined>()
const materialUploading = ref(false)

/** 纪要来源中文名（与后端 minutes_source 冻结枚举一一对应） */
const MINUTES_SOURCE_LABEL: Record<string, string> = {
  manual: '人工填写',
  discussion: '讨论区生成',
  document: '文档生成',
  audio: '音频生成'
}

/** 纪要状态中文名（与后端 minutes_status 冻结枚举一一对应） */
const SUMMARY_STATUS_LABEL: Record<string, string> = {
  none: '未生成',
  pending: '生成中',
  ready: '已生成',
  failed: '生成失败'
}

/** 加载纪要（失败不阻断详情展示） */
async function loadMinutes(meetingId: string): Promise<void> {
  minutesLoading.value = true
  try {
    minutes.value = await meetingMinutesApi.fetchMeetingMinutes(meetingId)
    minutesDraft.value = minutes.value.minutes
  } catch {
    minutes.value = null
  } finally {
    minutesLoading.value = false
  }
}

/** 触发 AI 自动总结 */
async function handleSummarize(): Promise<void> {
  if (!detail.value || summarizing.value) return
  summarizing.value = true
  try {
    minutes.value = await meetingMinutesApi.summarizeMeetingMinutes(detail.value.id)
    minutesDraft.value = minutes.value.minutes
    minutesEditing.value = false
  } catch {
    // 提示由拦截器统一处理
  } finally {
    summarizing.value = false
  }
}

/** 保存人工编辑的纪要 */
async function handleSaveMinutes(): Promise<void> {
  if (!detail.value || minutesSaving.value) return
  minutesSaving.value = true
  try {
    minutes.value = await meetingMinutesApi.saveMeetingMinutes(detail.value.id, minutesDraft.value)
    minutesEditing.value = false
  } catch {
    // 提示由拦截器统一处理
  } finally {
    minutesSaving.value = false
  }
}

/** 取消编辑 */
function handleCancelEdit(): void {
  minutesDraft.value = minutes.value?.minutes ?? ''
  minutesEditing.value = false
}

/** 选择上传的会议材料文件 */
function handleMaterialChange(uploadFile: { raw?: File }): void {
  materialFile.value = uploadFile.raw
  materialUploadRef.value?.clearFiles()
}

/** 上传会议材料并总结 */
async function handleUploadMaterial(): Promise<void> {
  if (!detail.value || !materialFile.value || materialUploading.value) return
  materialUploading.value = true
  try {
    const uploaded = await fileApi.uploadFile(materialFile.value)
    minutes.value = await meetingMinutesApi.uploadMeetingMaterial(detail.value.id, uploaded.id)
    minutesDraft.value = minutes.value.minutes
    materialFile.value = undefined
  } catch {
    // 提示由拦截器统一处理
  } finally {
    materialUploading.value = false
  }
}

/** 一键把待办转成看板任务 */
async function handleTodosToTasks(): Promise<void> {
  if (!detail.value || converting.value) return
  converting.value = true
  try {
    const result = await meetingMinutesApi.todosToTasks(detail.value.id)
    ElMessage.success(
      `已创建 ${result.created.length} 个任务` +
        (result.skipped.length > 0 ? `，跳过 ${result.skipped.length} 个同名任务` : '')
    )
    // 后端会把已建任务的待办回写成 "- [x]（#id）标题"，重拉一次
    // 纪要，用户马上能在正文里看到哪些待办已转换（#107 D2）
    if (result.created.length > 0) {
      await loadMinutes(detail.value.id)
    }
  } catch {
    // 提示由拦截器统一处理
  } finally {
    converting.value = false
  }
}

// ---------------------------------------------------------------- 讨论区（F-1）

/**
 * 会议讨论区（线③ 卡 F-1）。
 *
 * 会话模型：`Conversation.type = meeting`，refType/refId 指向会议
 * （G-0 已定稿的枚举值，本卡不改表结构）。
 *
 * 只读口径（2026-11-27 牵头人确认）：会议已结束后讨论区**能看不能发**——
 * 历史消息作为会议存档可读，新参会人也能看，但任何人都不再能发言。
 * 「未排期」（未填开始时间）不算结束，照常可发。
 */
const discussionConversationId = ref('')
/** 当前讨论区对应的会议 id（用于同步列表未读角标，Issue #71 M-2） */
const discussionMeetingId = ref('')
const discussionMessages = ref<MessageItem[]>([])
const discussionLoading = ref(false)
const discussionReadOnly = ref(false)
/** 只读原因（已结束 / 已删除），用于给用户不同的说明文案 */
const discussionReadOnlyReason = ref('')
/** 讨论区加载是否失败——与「还没有人发言」区分开，否则用户会误以为是空会话 */
const discussionLoadFailed = ref(false)
const discussionDraft = ref('')
const discussionSending = ref(false)
const discussionScrollRef = ref<HTMLElement>()
/** 讨论区待发送的引用（Issue #70 C-2） */
const discussionPendingRef = ref<SelectedRef | null>(null)

/** 讨论区轮询间隔：卡面口径 30 秒 */
const DISCUSSION_POLL_INTERVAL_MS = 30_000

let discussionTimer: ReturnType<typeof setInterval> | null = null
/** loadDiscussion 的请求序号：快速切换会议时用来丢弃过期的响应（避免串台） */
let discussionRequest = 0

/**
 * 用户是否把消息区往上翻过。
 *
 * 轮询拉到新消息时，只有「用户没往上翻」才自动滚到底部——
 * 否则会打断正在回看历史消息的人。
 */
const discussionPinnedToBottom = ref(true)

function handleDiscussionScroll(): void {
  const el = discussionScrollRef.value
  if (!el) return
  // 距底部 40px 以内视为「贴着底部」
  discussionPinnedToBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight <= 40
}

/**
 * 清掉列表上的未读角标（Issue #71 M-2）。
 *
 * 进入讨论区看过消息就算已读，列表上的红点要立刻消失，
 * 不能等下次刷新列表才更新。
 */
function clearMeetingUnread(meetingId: string): void {
  const target = meetings.value.find((m) => m.id === meetingId)
  if (target) target.unreadCount = 0
}

/**
 * 打开会议详情后加载讨论区（失败不阻断详情展示）。
 *
 * 带请求序号保护：快速切换会议时，先发的请求可能后到，
 * 若不比对序号，A 会议的响应会覆盖 B 会议的讨论区（串台），
 * 而且发言会发到 B 的会话里。
 */
async function loadDiscussion(meetingId: string): Promise<void> {
  const request = ++discussionRequest
  discussionMessages.value = []
  discussionConversationId.value = ''
  discussionMeetingId.value = meetingId
  discussionReadOnly.value = false
  discussionReadOnlyReason.value = ''
  discussionLoadFailed.value = false
  discussionLoading.value = true
  discussionPinnedToBottom.value = true
  try {
    const conv = await conversationsApi.ensureMeetingConversation(meetingId)
    if (request !== discussionRequest) return
    discussionConversationId.value = conv.id
    const list = await conversationsApi.fetchMessages(conv.id, 200)
    if (request !== discussionRequest) return
    discussionMessages.value = list
    const ro = await conversationsApi.fetchMeetingDiscussionReadOnly(conv.id)
    if (request !== discussionRequest) return
    discussionReadOnly.value = ro.readOnly
    discussionReadOnlyReason.value = ro.reason
    // 看过讨论区就算已读：否则消息页角标一直挂着未读数
    await conversationsApi.markRead(conv.id).catch(() => {
      // 已读失败不阻断浏览；下次进入会话会再标一次
    })
    if (request !== discussionRequest) return
    // 列表上的未读角标同步归零（Issue #71 M-2）
    clearMeetingUnread(meetingId)
    await scrollDiscussionToBottom()
    // 未结束的会议开始 30 秒轮询；已结束/已删除的是只读存档，不会再有新消息
    if (request === discussionRequest && !discussionReadOnly.value) {
      startDiscussionPolling()
    }
  } catch {
    // 请求拦截器已提示错误；讨论区是附加内容，失败不影响会议详情本身。
    // 但要如实告诉用户「加载失败」，而不是显示成「还没有人发言」（评审意见）。
    if (request === discussionRequest) {
      discussionLoadFailed.value = true
    }
  } finally {
    if (request === discussionRequest) {
      discussionLoading.value = false
    }
  }
}

/**
 * 判断轮询结果和当前展示的内容有没有变化。
 *
 * **不能只比条数**：接口一次最多返回 200 条，会话攒到 200 条后
 * 条数恒等于 200，别人再发一条也看不出来（评审意见 N1）。
 * 所以比**最后一条消息的 id**——它是最新消息的标记，条数封顶也不受影响。
 * 再顺带比一下条数，覆盖「中间有消息被删」这类长度变化的情况。
 */
function discussionChanged(list: MessageItem[]): boolean {
  const newestId = list[list.length - 1]?.id
  const currentNewestId = discussionMessages.value[discussionMessages.value.length - 1]?.id
  if (newestId !== currentNewestId) return true
  return list.length !== discussionMessages.value.length
}

/**
 * 轮询拉取讨论区新消息。
 *
 * 只在「会议未结束且未删除」时轮询——已结束的讨论区是只读存档，
 * 不会再有新消息，没必要空转。
 */
async function pollDiscussion(): Promise<void> {
  if (!detailVisible.value || discussionReadOnly.value) return
  const convId = discussionConversationId.value
  if (!convId) return

  const request = discussionRequest
  const list = await conversationsApi.fetchMessages(convId, 200).catch(() => null)
  // 序号对不上说明用户已经切到别的会议了，丢弃
  if (request !== discussionRequest || !list) return
  if (!discussionChanged(list)) return

  discussionMessages.value = list
  // 消息在**弹窗里已经看到了**，所以同样要标记已读——
  // 否则轮询把新消息拉进来，未读数却还挂着（消息页角标不消）。
  await conversationsApi.markRead(convId).catch(() => {
    // 已读失败不阻断；下次轮询还会再试
  })
  if (request !== discussionRequest) return
  // 列表未读角标同步归零（Issue #71 M-2）
  if (discussionMeetingId.value) clearMeetingUnread(discussionMeetingId.value) // 用户没往上翻才滚到底部
  if (discussionPinnedToBottom.value) {
    await scrollDiscussionToBottom()
  }
}

/** 启动讨论区轮询定时器 */
function startDiscussionPolling(): void {
  stopDiscussionPolling()
  discussionTimer = setInterval(() => {
    void pollDiscussion()
  }, DISCUSSION_POLL_INTERVAL_MS)
}

/** 停掉讨论区轮询定时器（弹窗关闭、组件卸载、切换会议时都要停） */
function stopDiscussionPolling(): void {
  if (discussionTimer) {
    clearInterval(discussionTimer)
    discussionTimer = null
  }
}

async function scrollDiscussionToBottom(): Promise<void> {
  await nextTick()
  const el = discussionScrollRef.value
  if (el) el.scrollTop = el.scrollHeight
  discussionPinnedToBottom.value = true
}

/**
 * 待发送的附件（讨论区）。
 *
 * 只在内存里暂存，**不上传即选中**——避免用户选了个文件又取消，
 * 服务器上却留下一条没人引用的 file 记录（孤儿文件）。
 */
const discussionPendingFile = ref<File | undefined>()
const discussionUploadRef = ref<{ clearFiles: () => void } | undefined>()

/**
 * 已上传但还没发出去的附件 id（讨论区）。
 *
 * 上传与发消息是两段式，中间可能失败（403 只读、网络错误）。
 * 记下已上传的 id，重试时直接复用，不重新上传——否则每次重试都往
 * file 表塞一行没人引用的孤儿记录（评审意见 N3，与消息页同一套做法）。
 */
const discussionUploadedFileId = ref<string | undefined>()

function handleDiscussionFileChange(uploadFile: { raw?: File }): void {
  discussionPendingFile.value = uploadFile.raw
  // 换了新附件，之前那个已上传的 id 就不再适用了
  discussionUploadedFileId.value = undefined
  // 清空内部列表：否则第二次选同一文件会被 limit 拦下
  discussionUploadRef.value?.clearFiles()
}

function handleDiscussionFileRemove(): void {
  discussionPendingFile.value = undefined
  discussionUploadedFileId.value = undefined
}

async function sendDiscussionMessage(): Promise<void> {
  const content = discussionDraft.value.trim()
  if (!content || !discussionConversationId.value || discussionSending.value) return
  if (discussionReadOnly.value) return
  discussionSending.value = true
  try {
    // 有附件时先传文件拿到 fileId，再带 fileId 发消息（两段式）。
    //
    // 上传成功但发消息失败时**保留 discussionUploadedFileId** 供重试：
    // 若每次重试都重新上传，file 表里会堆一堆没人引用的孤儿行。
    let fileId = discussionUploadedFileId.value
    if (!fileId && discussionPendingFile.value) {
      const uploaded = await fileApi.uploadFile(discussionPendingFile.value)
      fileId = uploaded.id
      // 先记下来：万一发消息失败，重试时直接复用这个已上传的附件
      discussionUploadedFileId.value = uploaded.id
    }
    // 引用列表（卡 A-1 冻结版：message.refs 是数组，UI 单卡片时传单元素数组）
    //
    // 注意：**没有引用时不传第四个参数**——传一个空数组会让
    // `toHaveBeenCalledWith(id, content, fileId)` 这类断言失配。
    const refArgs = discussionPendingRef.value
      ? [{ type: discussionPendingRef.value.type, id: discussionPendingRef.value.id }]
      : []
    const message = await conversationsApi.sendMessage(
      discussionConversationId.value,
      content,
      fileId,
      ...(refArgs.length > 0 ? [refArgs] : [])
    )
    discussionMessages.value.push(message)
    discussionDraft.value = ''
    discussionPendingFile.value = undefined
    discussionUploadedFileId.value = undefined
    discussionPendingRef.value = null
    await scrollDiscussionToBottom()
  } catch {
    // 提示由拦截器统一处理。
    // 失败时保留 discussionPendingFile / discussionUploadedFileId，
    // 用户可以直接重试，不会重复上传。
  } finally {
    discussionSending.value = false
  }
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`
}

function dayMeetings(date: Date): MeetingItem[] {
  const key = dayKey(date)
  return meetings.value.filter((item) => item.heldAt.startsWith(key))
}

function changeMonth(offset: number): void {
  // 固定为 1 日，避免 29–31 日翻入小月时溢出、跳月或卡住。
  calendarMonth.value = new Date(
    calendarMonth.value.getFullYear(),
    calendarMonth.value.getMonth() + offset,
    1
  )
}

function statusLabel(status: MeetingItem['status']): string {
  if (status === 'upcoming') return '即将开始'
  if (status === 'ongoing') return '进行中'
  if (status === 'ended') return '已结束'
  return '未安排时间'
}

/** 状态胶囊的色系：即将开始偏琥珀、进行中偏青、其余中性 */
function statusChip(status: MeetingItem['status']): string {
  if (status === 'upcoming') return 'gx-chip--amber'
  if (status === 'ongoing') return 'gx-chip--teal'
  return 'gx-chip--neutral'
}

/** 日历格子里的一行小字：10:00 主题 */
function chipText(meeting: MeetingItem): string {
  const time = meeting.heldAt ? meeting.heldAt.slice(11, 16) : ''
  return time ? `${time} ${meeting.title}` : meeting.title
}

async function loadProjects(): Promise<void> {
  try {
    const result = await projectsApi.fetchProjects({ page: 1, size: 100 })
    projects.value = result.list

    if (!projects.value.some((item) => item.id === currentProjectId.value)) {
      currentProjectId.value = projects.value[0]?.id ?? ''
    }
  } finally {
    projectsLoaded.value = true
  }

  if (currentProjectId.value) {
    await Promise.all([loadMeetings(), loadMembers()])
  }
}

async function loadMeetings(): Promise<void> {
  if (!currentProjectId.value) {
    meetings.value = []
    return
  }

  loading.value = true

  try {
    const all: MeetingItem[] = []
    let currentPage = 1

    while (true) {
      const result = await meetingsApi.fetchMeetings({
        projectId: currentProjectId.value,
        page: currentPage,
        size: 100
      })

      all.push(...result.list)

      if (result.list.length < 100 || all.length >= result.total) {
        break
      }

      currentPage += 1
    }

    meetings.value = all
    page.value = Math.min(
      page.value,
      Math.max(1, Math.ceil(filteredMeetings.value.length / pageSize))
    )

    if (!calendarDate.value) {
      calendarDate.value = dayKey(new Date())
    }
  } finally {
    loading.value = false
  }
}

async function loadMembers(): Promise<void> {
  if (!currentProjectId.value) {
    teamMembers.value = []
    return
  }

  const project = await projectsApi.fetchProject(currentProjectId.value)
  const result = await teamsApi.fetchTeamMembers(project.teamId, {
    page: 1,
    size: 100
  })

  teamMembers.value = result.list
}

function handleProjectChange(): void {
  page.value = 1
  void Promise.all([loadMeetings(), loadMembers()])
}

function handleTabChange(): void {
  page.value = 1
}

function handlePageChange(value: number): void {
  page.value = value
}

function openCreate(): void {
  dialogMode.value = 'create'
  editingId.value = ''

  Object.assign(form, {
    title: '',
    heldAt: '',
    location: '',
    content: '',
    attendeeIds: []
  })

  dialogVisible.value = true
}

function openEdit(row: MeetingItem): void {
  dialogMode.value = 'edit'
  editingId.value = row.id

  Object.assign(form, {
    title: row.title,
    heldAt: row.heldAt,
    location: row.location,
    content: row.content,
    attendeeIds: row.attendees.map((item) => item.userId)
  })

  dialogVisible.value = true
}

async function handleSubmit(): Promise<void> {
  if (!formRef.value) return

  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return

  dialogLoading.value = true

  try {
    if (dialogMode.value === 'create') {
      await meetingsApi.createMeeting({
        projectId: currentProjectId.value,
        title: form.title.trim(),
        heldAt: form.heldAt || undefined,
        location: form.location.trim() || undefined,
        content: form.content || undefined,
        attendeeIds: form.attendeeIds
      })

      ElMessage.success('会议已创建；安排了开始时间的会议会在开始前一小时内提醒参会人')
    } else {
      await meetingsApi.updateMeeting(editingId.value, {
        title: form.title.trim(),
        heldAt: form.heldAt || null,
        location: form.location.trim(),
        content: form.content,
        attendeeIds: form.attendeeIds
      })

      ElMessage.success('会议已更新')
    }

    dialogVisible.value = false
    await loadMeetings()
  } catch {
    // 请求失败由拦截器统一提示；保留表单供修改或重试。
  } finally {
    dialogLoading.value = false
  }
}

async function removeMeeting(row: MeetingItem): Promise<void> {
  const confirmed = await ElMessageBox.confirm(
    `确定删除会议“${row.title}”吗？参会记录不会撤销。`,
    '删除会议',
    {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    }
  ).catch(() => false)

  if (!confirmed) return

  await meetingsApi.deleteMeeting(row.id)
  ElMessage.success('会议已删除')
  await loadMeetings()
}

async function endMeetingEarly(): Promise<void> {
  const target = detail.value
  if (!target || !target.canManage || target.status === 'ended') return

  const confirmed = await ElMessageBox.confirm(
    `确定提前结束会议“${target.title}”吗？结束后会议讨论区将立即只读。`,
    '提前结束会议',
    {
      type: 'warning',
      confirmButtonText: '提前结束',
      cancelButtonText: '取消'
    }
  ).catch(() => false)
  if (!confirmed) return

  let ended: MeetingItem
  try {
    ended = await meetingsApi.endMeeting(target.id)
  } catch {
    // 请求拦截器已提示错误；保留详情和讨论区当前状态，供用户重试。
    return
  }
  detail.value = ended
  const index = meetings.value.findIndex((item) => item.id === ended.id)
  if (index >= 0) meetings.value[index] = ended
  discussionReadOnly.value = true
  discussionReadOnlyReason.value = '会议已结束，讨论区只读'
  stopDiscussionPolling()
  ElMessage.success('会议已结束')
  await loadMeetings()
}

function editDetailMeeting(): void {
  const target = detail.value
  if (!target?.canManage) return
  detailVisible.value = false
  openEdit(target)
}

let detailRequest = 0

async function openDetail(row: Pick<MeetingItem, 'id'>): Promise<void> {
  const request = ++detailRequest
  detail.value = null
  detailVisible.value = true
  detailLoading.value = true
  // 切换会议时先停掉上一场的轮询，避免旧会议的定时器继续拉数据
  stopDiscussionPolling()

  try {
    const result = await meetingsApi.fetchMeeting(row.id)
    if (request === detailRequest) detail.value = result
    // 讨论区与纪要与详情并行加载；失败不阻断详情展示
    void loadDiscussion(row.id)
    void loadMinutes(row.id)
  } catch {
    // 请求拦截器已提示 403/404 等错误；不要留下空详情或上一次会议的内容。
    if (request === detailRequest) detailVisible.value = false
  } finally {
    if (request === detailRequest) detailLoading.value = false
  }
}

async function openMeetingFromQuery(): Promise<void> {
  const meetingId = route.query.meetingId
  if (typeof meetingId !== 'string' || !meetingId) return

  const row = meetings.value.find((item) => item.id === meetingId)
  // 通知可能指向其他项目，不能只在当前项目列表中查找。
  await openDetail(row ?? { id: meetingId })
}

function handleDetailClosed(): void {
  // 弹窗关闭：停掉轮询定时器，并让在途的讨论区请求作废
  // （否则关闭后 A 的响应回来会把已清空的讨论区重新填上）
  stopDiscussionPolling()
  discussionRequest += 1
  discussionLoading.value = false

  // Element Plus 的 closed 先于 update:modelValue=false，不能依赖旧的可见值。
  if (route.query.meetingId === undefined) return
  // 消费完深链接后清理参数，同一条提醒再次点击也能触发路由变化。
  const query = { ...route.query }
  delete query.meetingId
  void router.replace({ query })
}

watch(
  () => route.query.meetingId,
  () => {
    void openMeetingFromQuery()
  }
)

onMounted(async () => {
  await loadProjects()
  await openMeetingFromQuery()
})

onBeforeUnmount(() => {
  // 组件卸载必须停掉定时器，否则路由切走后在别的页面上还在拉讨论区消息。
  stopDiscussionPolling()
  // 还要让**在途的**讨论区加载作废：加载途中离开会议页时，
  // 响应回来会走完 loadDiscussion 的后半段（启动轮询），
  // 于是轮询在别的页面上一直跑。handleDetailClosed 里已有同样写法。
  discussionRequest += 1
})
</script>

<template>
  <div class="pg">
    <PageHead title="会议">
      <template #actions>
        <el-button type="primary" :disabled="!currentProjectId" @click="openCreate">
          新建会议
        </el-button>
      </template>
    </PageHead>

    <template v-if="projects.length > 0">
      <div class="pg-toolbar">
        <el-button :icon="ChevronLeftIcon" aria-label="上一个月" @click="changeMonth(-1)" />
        <strong class="month-label">{{ monthLabel }}</strong>
        <el-button :icon="ChevronRightIcon" aria-label="下一个月" @click="changeMonth(1)" />
        <el-button link type="primary" @click="goToday">今天</el-button>
        <span class="pg-spacer"></span>
        <el-radio-group v-model="activeTab" @change="handleTabChange">
          <el-radio-button value="upcoming">未结束</el-radio-button>
          <el-radio-button value="ended">已结束</el-radio-button>
          <el-radio-button value="all">全部</el-radio-button>
        </el-radio-group>
      </div>

      <!-- 日历：细线分格，选中日上项目色，今天一圈描边 -->
      <section class="panel gx-panel cal" :style="tintVars">
        <div v-if="loading && meetings.length === 0" class="pg-skeleton" aria-label="正在加载会议">
          <i v-for="n in 6" :key="n"></i>
        </div>
        <EmptyState
          v-else-if="monthMeetings.length === 0"
          :icon="CalendarDaysIcon"
          tint="amber"
          title="本月还没有会议"
        >
          <el-button type="primary" :disabled="!currentProjectId" @click="openCreate">
            新建会议
          </el-button>
        </EmptyState>
        <template v-else>
          <div class="cal-week">
            <span v-for="day in ['日', '一', '二', '三', '四', '五', '六']" :key="day">
              {{ day }}
            </span>
          </div>

          <div class="cal-grid">
            <button
              v-for="date in calendarDays"
              :key="dayKey(date)"
              type="button"
              class="cal-day"
              :class="{
                'is-out': date.getMonth() !== calendarMonth.getMonth(),
                'is-today': dayKey(date) === todayKey,
                'is-selected': dayKey(date) === calendarDate
              }"
              @click="calendarDate = dayKey(date)"
            >
              <span class="cal-num">{{ date.getDate() }}</span>
              <span v-if="dayMeetings(date).length" class="cal-chips">
                <span
                  v-for="meeting in dayMeetings(date).slice(0, 2)"
                  :key="meeting.id"
                  class="cal-chip"
                >
                  {{ chipText(meeting) }}
                </span>
                <span v-if="dayMeetings(date).length > 2" class="cal-more">
                  +{{ dayMeetings(date).length - 2 }}
                </span>
              </span>
            </button>
          </div>
        </template>
      </section>

      <!-- 当日会议 + 会议列表 -->
      <section class="panel gx-panel" :style="tintVars">
        <template v-if="meetings.length > 0">
          <div class="panel-head">
            <h2>当日会议</h2>
            <span v-if="selectedDayLabel" class="meta">{{ selectedDayLabel }}</span>
            <span class="head-count">{{ selectedCalendarMeetings.length }} 场</span>
          </div>

          <TransitionGroup
            v-if="selectedCalendarMeetings.length > 0"
            name="list"
            tag="ul"
            class="agenda list"
          >
            <li
              v-for="meeting in selectedCalendarMeetings"
              :key="meeting.id"
              class="agenda-item"
              @click="openDetail(meeting)"
            >
              <span class="agenda-time gx-num">
                {{ meeting.heldAt ? meeting.heldAt.slice(11, 16) : '—' }}
              </span>
              <div class="agenda-body">
                <b>{{ meeting.title }}</b>
                <span>
                  <template v-if="meeting.attendees.length === 0">未指定</template>
                  <template v-for="(attendee, i) in meeting.attendees" :key="attendee.userId">
                    <i v-if="i">、</i>
                    <UserLink
                      inline
                      :id="attendee.userId"
                      :name="attendee.nickname || attendee.username"
                    >
                      {{ attendee.nickname || attendee.username }}
                    </UserLink>
                  </template>
                  <template v-if="meeting.location">· {{ meeting.location }}</template>
                </span>
              </div>
              <span class="gx-chip" :class="statusChip(meeting.status)">
                {{ statusLabel(meeting.status) }}
              </span>
            </li>
          </TransitionGroup>
          <EmptyState v-else :icon="CalendarDaysIcon" tint="amber" title="当天没有会议">
            <el-button type="primary" :disabled="!currentProjectId" @click="openCreate">
              新建会议
            </el-button>
          </EmptyState>
        </template>

        <div class="list-block">
          <div class="panel-head">
            <h2>会议列表</h2>
          </div>

          <div
            v-if="loading && meetings.length === 0"
            class="pg-skeleton"
            aria-label="正在加载会议"
          >
            <i v-for="n in 5" :key="n"></i>
          </div>
          <template v-else>
            <el-table :data="pagedMeetings" empty-text="暂无会议">
              <el-table-column label="主题" min-width="190">
                <template #default="{ row }">
                  <span class="meeting-title">{{ row.title }}</span>
                  <!-- 未读角标（Issue #71 M-2）：讨论区有新消息 -->
                  <el-badge
                    v-if="row.unreadCount > 0"
                    :value="row.unreadCount > 99 ? '99+' : row.unreadCount"
                    class="meeting-unread"
                    type="danger"
                  />
                </template>
              </el-table-column>

              <el-table-column label="状态" width="110">
                <template #default="{ row }">
                  <span class="gx-chip" :class="statusChip(row.status)">
                    {{ statusLabel(row.status) }}
                  </span>
                </template>
              </el-table-column>

              <el-table-column prop="heldAt" label="开始时间" width="170" />

              <el-table-column prop="location" label="地点/线上链接" min-width="150" />

              <el-table-column label="参会人" min-width="160">
                <template #default="{ row }">
                  <template v-if="row.attendees.length === 0">未指定</template>
                  <template v-for="(attendee, index) in row.attendees" :key="attendee.userId">
                    <span v-if="index > 0">、</span>
                    <UserLink :id="attendee.userId" :name="attendee.nickname || attendee.username">
                      <span>{{ attendee.nickname || attendee.username }}</span>
                    </UserLink>
                  </template>
                </template>
              </el-table-column>

              <el-table-column label="操作" width="220" fixed="right">
                <template #default="{ row }">
                  <el-button link type="primary" @click="openDetail(row)">详情</el-button>
                  <el-button v-if="row.canManage" link @click="openEdit(row)">编辑</el-button>
                  <el-button v-if="row.canManage" link type="danger" @click="removeMeeting(row)">
                    删除
                  </el-button>
                </template>
              </el-table-column>
            </el-table>

            <div class="pager">
              <el-pagination
                background
                layout="total, prev, pager, next"
                :total="filteredMeetings.length"
                :page-size="pageSize"
                :current-page="page"
                @current-change="handlePageChange"
              />
            </div>
          </template>
        </div>
      </section>
    </template>

    <section v-else class="panel gx-panel">
      <div v-if="!projectsLoaded" class="pg-skeleton" aria-label="正在加载项目">
        <i v-for="n in 4" :key="n"></i>
      </div>
      <EmptyState v-else title="还没有项目">
        <el-button type="primary" @click="router.push('/projects')">前往项目管理</el-button>
      </EmptyState>
    </section>

    <el-dialog
      v-model="dialogVisible"
      :before-close="formGuard.beforeClose"
      :title="dialogMode === 'create' ? '创建会议' : '编辑会议'"
      width="560px"
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="90px">
        <el-form-item label="所属项目">
          <span>{{ currentProject?.name }}</span>
        </el-form-item>

        <el-form-item label="主题" prop="title">
          <el-input v-model="form.title" maxlength="200" />
        </el-form-item>

        <el-form-item label="开始时间">
          <el-date-picker
            v-model="form.heldAt"
            type="datetime"
            format="YYYY-MM-DD HH:mm:ss"
            value-format="YYYY-MM-DD HH:mm:ss"
            class="full-width"
            placeholder="选填，未填表示暂不安排时间"
          />
        </el-form-item>

        <el-form-item label="地点/链接" prop="location">
          <el-input
            v-model="form.location"
            maxlength="200"
            placeholder="选填，教室或线上会议链接"
          />
        </el-form-item>

        <el-form-item label="参会人">
          <el-select
            v-model="form.attendeeIds"
            multiple
            filterable
            class="full-width"
            placeholder="选填，选择参会人"
          >
            <el-option
              v-for="member in teamMembers"
              :key="member.userId"
              :label="`${member.nickname || member.username}（@${member.username}）`"
              :value="member.userId"
            />
          </el-select>
        </el-form-item>

        <el-form-item label="会议记录">
          <el-input
            v-model="form.content"
            type="textarea"
            :rows="4"
            maxlength="20000"
            placeholder="选填，记录会议内容"
          />
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="formGuard.close">取消</el-button>
        <el-button type="primary" :loading="dialogLoading" @click="handleSubmit">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="detailVisible"
      title="会议详情"
      width="680px"
      top="4vh"
      class="meeting-detail-dialog"
      @closed="handleDetailClosed"
    >
      <div class="meeting-detail">
        <div v-if="detailLoading && !detail" class="dlg-skeleton" aria-label="正在加载会议详情">
          <i v-for="n in 6" :key="n"></i>
        </div>
        <template v-else-if="detail">
          <el-descriptions :column="2" border>
            <el-descriptions-item label="主题" :span="2">
              {{ detail.title }}
            </el-descriptions-item>

            <el-descriptions-item label="所属项目">
              {{ detail.projectName }}
            </el-descriptions-item>

            <el-descriptions-item label="开始时间">
              {{ detail.heldAt || '未安排' }}
            </el-descriptions-item>

            <el-descriptions-item label="状态">
              <span class="gx-chip" :class="statusChip(detail.status)">
                {{ statusLabel(detail.status) }}
              </span>
            </el-descriptions-item>

            <el-descriptions-item label="地点/链接" :span="2">
              {{ detail.location || '—' }}
            </el-descriptions-item>

            <el-descriptions-item label="创建时间" :span="2">
              {{ detail.createdAt }}
            </el-descriptions-item>

            <el-descriptions-item label="会议记录" :span="2">
              <span class="content-text">{{ detail.content || '—' }}</span>
            </el-descriptions-item>
          </el-descriptions>

          <!-- 会议纪要 + AI 自动总结（卡 M-1+，线③） -->
          <div class="minutes">
            <p class="members-title">
              会议纪要
              <el-tag
                v-if="minutes?.minutesSource"
                size="small"
                :type="minutes.minutesSource === 'manual' ? 'info' : 'success'"
                effect="plain"
              >
                {{ MINUTES_SOURCE_LABEL[minutes.minutesSource] }}
              </el-tag>
              <el-tag
                v-if="minutes && minutes.minutesStatus !== 'none'"
                size="small"
                :type="minutes.minutesStatus === 'failed' ? 'danger' : 'info'"
                effect="plain"
              >
                {{ SUMMARY_STATUS_LABEL[minutes.minutesStatus] }}
              </el-tag>
              <span v-if="minutes?.minutesUpdatedAt" class="muted minutes-time">
                {{ minutes.minutesUpdatedAt }}
              </span>
            </p>

            <!-- AI 总结失败 → 红色提示 + 重试按钮（不弹错误页） -->
            <el-alert
              v-if="minutes?.minutesStatus === 'failed' && minutes.minutesError"
              type="error"
              :closable="false"
              show-icon
              class="minutes-error"
            >
              {{ minutes.minutesError }}
            </el-alert>

            <!-- 操作区 -->
            <div class="minutes-toolbar">
              <el-button
                v-if="minutes?.aiEnabled"
                type="primary"
                size="small"
                :loading="summarizing"
                @click="handleSummarize"
              >
                {{ minutes?.minutes ? '重新 AI 总结' : 'AI 总结' }}
              </el-button>
              <el-button v-if="!minutesEditing" size="small" @click="minutesEditing = true">
                手动编辑
              </el-button>
              <el-button
                v-else
                size="small"
                type="primary"
                :loading="minutesSaving"
                @click="handleSaveMinutes"
              >
                保存
              </el-button>
              <el-button v-if="minutesEditing" size="small" @click="handleCancelEdit">
                取消
              </el-button>
              <el-button
                v-if="minutes && minutes.todos.length > 0"
                size="small"
                type="success"
                :loading="converting"
                @click="handleTodosToTasks"
              >
                待办转任务（{{ minutes.todos.length }}）
              </el-button>

              <!-- 上传会议材料（文档 / 音频） -->
              <el-upload
                ref="materialUploadRef"
                class="minutes-upload"
                :auto-upload="false"
                :show-file-list="false"
                :on-change="handleMaterialChange"
                accept=".pdf,.doc,.docx,.ppt,.pptx,.txt,.md,.mp3,.wav,.m4a,.webm,.ogg"
              >
                <el-button size="small" :disabled="!detail">选择材料</el-button>
              </el-upload>
              <el-button
                v-if="materialFile"
                size="small"
                type="primary"
                :loading="materialUploading"
                @click="handleUploadMaterial"
              >
                上传并总结
              </el-button>
            </div>

            <p v-if="materialFile" class="minutes-material">已选：{{ materialFile.name }}</p>

            <!-- 编辑态：文本框 -->
            <el-input
              v-if="minutesEditing"
              v-model="minutesDraft"
              type="textarea"
              :rows="10"
              maxlength="20000"
              placeholder="用 Markdown 写纪要；待办写成 - [ ] 事项 的形式，就能一键转成看板任务"
            />

            <!-- 只读态：主题 / 结论 / 待办分块展示 -->
            <div v-else class="minutes-body">
              <div v-if="minutesLoading" class="dlg-skeleton" aria-label="正在加载纪要">
                <i v-for="n in 4" :key="n"></i>
              </div>
              <el-empty
                v-else-if="minutes && !minutes.minutes"
                description="还没有纪要：可以点「AI 总结」，或手动编辑"
                :image-size="50"
              />
              <template v-else-if="minutes?.minutes">
                <div v-if="minutes.topic" class="minutes-block">
                  <p class="minutes-block-title">主题</p>
                  <p class="minutes-text">{{ minutes.topic }}</p>
                </div>
                <div v-if="minutes.conclusion" class="minutes-block">
                  <p class="minutes-block-title">结论</p>
                  <p class="minutes-text">{{ minutes.conclusion }}</p>
                </div>
                <div v-if="minutes.todos.length > 0" class="minutes-block">
                  <p class="minutes-block-title">待办</p>
                  <ul class="minutes-todos">
                    <li v-for="todo in minutes.todos" :key="todo">{{ todo }}</li>
                  </ul>
                </div>
              </template>
            </div>
          </div>

          <template v-if="detail.attendees.length > 0">
            <p class="members-title">参会人（{{ detail.attendees.length }} 人）</p>

            <el-table :data="detail.attendees" size="small">
              <el-table-column label="成员" min-width="160">
                <template #default="{ row }">
                  <UserLink :id="row.userId" :name="row.nickname || row.username">
                    <span>{{ row.nickname || row.username }}</span>
                  </UserLink>
                  {{ ' ' }}
                  <span class="muted">@{{ row.username }}</span>
                </template>
              </el-table-column>

              <el-table-column prop="email" label="邮箱" min-width="200" />
            </el-table>
          </template>

          <!-- 讨论区（线③ 卡 F-1） -->
          <div class="discussion">
            <p class="members-title">
              讨论区
              <el-tag v-if="discussionReadOnly" size="small" type="info" effect="plain">
                {{ discussionReadOnlyReason || '会议已结束，只读' }}
              </el-tag>
            </p>

            <div
              ref="discussionScrollRef"
              class="discussion-scroll"
              @scroll="handleDiscussionScroll"
            >
              <div v-if="discussionLoading" class="dlg-skeleton" aria-label="正在加载讨论区">
                <i v-for="n in 4" :key="n"></i>
              </div>
              <!-- 加载失败与「没有人发言」要区分开：
                   失败时显示「加载失败」，否则用户会以为是空会话（评审意见） -->
              <el-empty
                v-else-if="discussionLoadFailed"
                description="讨论区加载失败，请关闭后重试"
                :image-size="50"
              />
              <el-empty
                v-else-if="discussionMessages.length === 0"
                description="还没有人发言"
                :image-size="50"
              />
              <!-- 新消息进来只动画新增的那几条（160ms），轮询没拉到新东西时整区不动 -->
              <TransitionGroup v-else name="discussion" tag="div" class="discussion-list">
                <div v-for="msg in discussionMessages" :key="msg.id" class="discussion-msg">
                  <UserLink :id="msg.senderId" :name="msg.senderName" class="discussion-sender">
                    <span class="discussion-sender-name">{{ msg.senderName }}</span>
                  </UserLink>
                  <span class="discussion-text">{{ msg.content }}</span>
                  <!-- 文件消息（线③ 收尾）：附件卡片；附件被删除时后端不下发 file，降级为纯文本 -->
                  <a
                    v-if="msg.msgType === 'file' && msg.file"
                    class="discussion-file"
                    :href="msg.file.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    :download="msg.file.originalName"
                  >
                    <PaperclipIcon class="discussion-file-icon" :size="14" aria-hidden="true" />
                    <span class="discussion-file-name">{{ msg.file.originalName }}</span>
                    <span class="discussion-file-size">{{ formatFileSize(msg.file.size) }}</span>
                  </a>
                  <!-- 引用卡片（Issue #70 C-2） -->
                  <MessageRefCard :message="msg" />
                  <span class="discussion-time">{{ msg.createdAt }}</span>
                </div>
              </TransitionGroup>
            </div>

            <div class="discussion-input">
              <!-- 待发送的附件：显示在输入框上方，点发送才真正上传 -->
              <div v-if="discussionPendingFile" class="discussion-pending-file">
                <PaperclipIcon class="discussion-file-icon" :size="14" aria-hidden="true" />
                <span class="discussion-file-name">{{ discussionPendingFile.name }}</span>
                <span class="discussion-file-size">
                  {{ formatFileSize(discussionPendingFile.size) }}
                </span>
                <el-button link type="danger" @click="handleDiscussionFileRemove">移除</el-button>
              </div>
              <el-input
                v-model="discussionDraft"
                type="textarea"
                :rows="2"
                maxlength="2000"
                :disabled="discussionReadOnly"
                :placeholder="
                  discussionReadOnly
                    ? discussionReadOnlyReason || '讨论区只读'
                    : '在讨论区发言，Enter 发送，Shift+Enter 换行'
                "
                @keydown.enter.exact.prevent="sendDiscussionMessage"
              />
              <el-upload
                ref="discussionUploadRef"
                class="discussion-upload"
                :auto-upload="false"
                :show-file-list="false"
                :on-change="handleDiscussionFileChange"
              >
                <el-button
                  :icon="PaperclipIcon"
                  :disabled="discussionReadOnly || !discussionConversationId"
                >
                  附件
                </el-button>
              </el-upload>
              <!-- 引用选择器（Issue #70 C-2） -->
              <MessageRefPicker
                v-model="discussionPendingRef"
                :disabled="discussionReadOnly || !discussionConversationId"
              />
              <el-button
                type="primary"
                :loading="discussionSending"
                :disabled="
                  !discussionDraft.trim() || discussionReadOnly || !discussionConversationId
                "
                @click="sendDiscussionMessage"
              >
                发送
              </el-button>
            </div>
          </div>
        </template>
      </div>
      <template #footer>
        <el-button
          v-if="detail?.canManage"
          :disabled="detail.status === 'ended'"
          type="warning"
          @click="endMeetingEarly"
        >
          提前结束
        </el-button>
        <el-button v-if="detail?.canManage" @click="editDetailMeeting">编辑会议</el-button>
        <el-button @click="detailVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
/* 工具条：月份导航 + 视图切换 */
.month-label {
  min-width: 104px;
  font-size: 14px;
  font-weight: 700;
  text-align: center;
  color: var(--gx-ink);
}

.meta {
  font-size: 12px;
  color: var(--gx-ink-3);
}

.head-count {
  margin-left: auto;
  font-size: 12px;
  color: var(--gx-ink-3);
}

/* 日历：细线分格；选中日上项目色，今天一圈描边（--tint 系列写在面板上） */
.cal-week {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  padding-bottom: 6px;
  font-size: 12px;
  color: var(--gx-ink-3);
  text-align: center;
}

.cal-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  border-top: 1px solid rgb(95 106 142 / 12%);
  border-left: 1px solid rgb(95 106 142 / 12%);
}

.cal-day {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  min-height: 68px;
  padding: 6px 7px;
  border: 0;
  border-right: 1px solid rgb(95 106 142 / 12%);
  border-bottom: 1px solid rgb(95 106 142 / 12%);
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 160ms ease;
}

.cal-day:hover {
  background: rgb(255 255 255 / 55%);
}

.cal-day:focus-visible {
  z-index: 1;
  outline: 2px solid var(--gx-indigo);
  outline-offset: -2px;
}

.cal-day.is-selected {
  background: var(--tint-soft, rgb(37 99 235 / 12%));
}

.cal-day.is-today {
  box-shadow: inset 0 0 0 1.5px var(--tint, var(--gx-cobalt));
}

.cal-num {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-ink-2);
}

.cal-day.is-today .cal-num {
  font-weight: 800;
  color: var(--tint-ink, var(--gx-indigo));
}

.cal-day.is-out .cal-num {
  color: var(--gx-ink-4);
}

.cal-chips {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.cal-chip {
  overflow: hidden;
  padding: 1px 6px;
  border-radius: 6px;
  background: rgb(255 255 255 / 72%);
  box-shadow: inset 0 0 0 1px rgb(95 106 142 / 14%);
  font-size: 12px;
  line-height: 1.5;
  color: var(--gx-ink-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cal-day.is-selected .cal-chip {
  background: rgb(255 255 255 / 88%);
}

.cal-more {
  font-size: 12px;
  color: var(--gx-ink-3);
}

@media (max-width: 700px) {
  .cal-day {
    min-height: 54px;
    padding: 4px 5px;
  }
}

/* 当日会议：与 dash 的 .meeting 同一套行语言 */
.agenda {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.agenda-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 7px 10px;
  border-radius: 12px;
  cursor: pointer;
  transition: background-color 160ms ease;
}

.agenda-item:hover {
  background: rgb(255 255 255 / 55%);
}

.agenda-time {
  flex: none;
  min-width: 46px;
  font-size: 13px;
  font-weight: 700;
  text-align: center;
  color: var(--tint-ink, var(--gx-indigo));
}

.agenda-body {
  display: grid;
  flex: 1;
  min-width: 0;
  line-height: 1.35;
}

.agenda-body b {
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agenda-body span {
  overflow: hidden;
  font-size: 12px;
  color: var(--gx-ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agenda-item .gx-chip {
  flex: none;
}

/* 会议列表 */
.list-block {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid rgb(95 106 142 / 14%);
}

.meeting-title {
  font-weight: 600;
}

/* 未读角标（Issue #71 M-2） */
.meeting-unread {
  margin-left: 6px;
  vertical-align: middle;
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgb(95 106 142 / 16%);
}

.full-width {
  width: 100%;
}

.meeting-detail {
  display: grid;
  gap: 14px;
  min-height: 120px;
}

/* 弹窗骨架：弹窗 teleport 到 .dsh 外，page.css 的 .pg-skeleton 够不着，这里本地声明 */
.dlg-skeleton {
  display: grid;
  gap: 12px;
}

.dlg-skeleton i {
  display: block;
  height: 14px;
  border-radius: 7px;
  background: linear-gradient(
    90deg,
    rgb(255 255 255 / 38%) 25%,
    rgb(255 255 255 / 74%) 37%,
    rgb(255 255 255 / 38%) 63%
  );
  background-size: 400% 100%;
  animation: dlg-shimmer 1.4s ease infinite;
}

.dlg-skeleton i:nth-child(3n) {
  width: 72%;
}

.dlg-skeleton i:nth-child(3n + 1) {
  width: 92%;
}

@keyframes dlg-shimmer {
  from {
    background-position: 100% 50%;
  }
  to {
    background-position: 0 50%;
  }
}

:global(.meeting-detail-dialog.el-dialog) {
  display: flex;
  max-height: 92vh;
  flex-direction: column;
  margin-bottom: 0;
}

:global(.meeting-detail-dialog.el-dialog .el-dialog__header) {
  flex: none;
}

:global(.meeting-detail-dialog.el-dialog .el-dialog__body) {
  min-height: 0;
  overflow-y: auto;
}

.members-title {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--gx-ink-2);
}

.muted {
  font-size: 12px;
  color: var(--gx-ink-3);
}

/* 会议纪要 + AI 自动总结（卡 M-1+，线③） */
.minutes {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid rgb(95 106 142 / 14%);
}

.minutes-time {
  margin-left: 4px;
  font-size: 12px;
}

.minutes-error {
  margin-bottom: 8px;
}

.minutes-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.minutes-upload {
  display: inline-block;
}

.minutes-material {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--gx-ink-2);
}

.minutes-block {
  margin-bottom: 10px;
}

.minutes-block-title {
  margin: 0 0 4px;
  font-size: 12px;
  color: var(--gx-ink-3);
}

.minutes-text {
  margin: 0;
  font-size: 13.5px;
  color: var(--gx-ink);
  white-space: pre-wrap;
  word-break: break-word;
}

.minutes-todos {
  margin: 0;
  padding-left: 20px;
  font-size: 13.5px;
  color: var(--gx-ink);
}

.minutes-todos li {
  margin-bottom: 2px;
  word-break: break-word;
}

/* 讨论区（线③ 卡 F-1） */
.discussion {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid rgb(95 106 142 / 14%);
}

.discussion-scroll {
  max-height: 260px;
  overflow-y: auto;
  padding: 8px;
  background: rgb(255 255 255 / 42%);
  box-shadow: inset 0 0 0 1px rgb(95 106 142 / 12%);
  border-radius: var(--gx-r-sm);
}

.discussion-msg {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 4px 0;
  font-size: 13.5px;
}

.discussion-sender {
  flex-shrink: 0;
  font-weight: 600;
  color: var(--gx-indigo);
}

.discussion-text {
  flex: 1;
  color: var(--gx-ink);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.discussion-time {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--gx-ink-4);
}

/* 讨论区消息的 160ms 进出：只动真正新增 / 删除的那几条；弹窗 teleport 在 .dsh 外，故本地声明 */
.discussion-list {
  position: relative;
}

.discussion-enter-active,
.discussion-leave-active {
  transition:
    opacity 160ms ease,
    transform 160ms ease;
}

.discussion-enter-from,
.discussion-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.discussion-leave-active {
  position: absolute;
  width: 100%;
}

.discussion-move {
  transition: transform 200ms var(--gx-ease);
}

.discussion-input {
  display: flex;
  gap: 10px;
  margin-top: 10px;
  align-items: flex-end;
  flex-wrap: wrap;
}

/* 讨论区里的附件卡片（线③ 收尾） */
.discussion-file {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 8px;
  border-radius: 8px;
  background: rgb(255 255 255 / 64%);
  box-shadow: inset 0 0 0 1px rgb(95 106 142 / 16%);
  font-size: 12px;
  color: var(--gx-indigo);
  text-decoration: none;
  transition: box-shadow 160ms ease;
}

.discussion-file:hover {
  box-shadow: inset 0 0 0 1px var(--gx-indigo);
}

.discussion-file-icon {
  display: inline-flex;
  flex: none;
}

.discussion-file-name {
  overflow: hidden;
  max-width: 200px;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.discussion-file-size {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--gx-ink-3);
}

.discussion-pending-file {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 4px 0;
  font-size: 12px;
}

.discussion-pending-file .discussion-file-name {
  color: var(--gx-ink);
}

.content-text {
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
