<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Inbox, MessageCircle, MessagesSquare, Paperclip } from '@lucide/vue'
import { authApi, conversationsApi, fileApi, projectsApi, teamsApi } from '@/api'
import type { ConversationItem, ConversationType, MessageItem } from '@/api/conversations'
import type { MyTeamItem } from '@/api/teams'
import type { ProjectItem } from '@/api/projects'
import { useUserStore } from '@/store/user'
import { formatFileSize } from '@/utils/display'
import UserLink from '@/components/glass/UserLink.vue'
import IconTile from '@/components/glass/IconTile.vue'
import { ICONS } from '@/components/glass/icons'
import MessageRefCard from '@/components/MessageRefCard.vue'
import MessageRefPicker from '@/components/MessageRefPicker.vue'
import type { SelectedRef } from '@/components/MessageRefPicker.vue'
import EmptyState from '@/shell/EmptyState.vue'

/** 会话类型中文名与标签配色（comment 为 B-3 任务评论复用的锚定会话，零未读） */
const TYPE_META: Record<
  ConversationType,
  { label: string; tag: 'info' | 'success' | 'warning' | 'danger' }
> = {
  comment: { label: '任务评论', tag: 'info' },
  group: { label: '项目讨论区', tag: 'success' },
  private: { label: '私信', tag: 'warning' },
  meeting: { label: '会议讨论区', tag: 'danger' }
}

/** 未读轮询间隔：SRS 口径 30 秒（docs/01 已废弃旧 3–5 秒） */
const POLL_INTERVAL_MS = 30_000

const userStore = useUserStore()
const route = useRoute()
const router = useRouter()

// ---------------------------------------------------------------- 作用域

/**
 * 筛选来自地址栏（全站外壳的口径）：
 *   ?projectId= → 项目讨论（只看锚定在该项目上的讨论区）；
 *   ?teamId=    → 按课题组筛（页面头胶囊之外的第二维，工具条上的安静下拉）。
 * 都没有 = 「全部」，照旧展示用户能看到的所有协作讨论区。
 *
 * 注意：作用域直接从 useRoute().query 读写，**不引 @/shell/useScope**——
 * 本页的组件测试（test/messages-view.test.ts）把 vue-router mock 成只有
 * useRoute / useRouter 两个导出，而壳的作用域链会连到真实 router
 * （@/store/scope → @/api/teams → request → @/router），单测里模块一加载就崩。
 * 这里的行为与 useScope / useSyncedScope 一致：读 URL、写回 URL、互相跟随。
 */
const myUserId = computed(() => userStore.userInfo?.id ?? '')

function readScopeId(key: string): string {
  const value = route.query[key]
  return typeof value === 'string' && value ? value : ''
}

const projectId = computed(() => readScopeId('projectId'))
const teamIdOnUrl = computed(() => readScopeId('teamId'))
/** 带项目作用域时页面就是「项目讨论」 */
const pageTitle = computed(() => (projectId.value ? '项目讨论' : '协作消息'))

/** 我加入的课题组（筛选下拉与项目胶囊色点的选项） */
const teams = ref<MyTeamItem[]>([])
/** 我能看到的项目（页面头项目胶囊的选项） */
const projects = ref<ProjectItem[]>([])

/** 改作用域 = 改地址栏参数（保留 conversation / peer 等其他参数） */
function replaceScope(patch: { projectId?: string | null; teamId?: string | null }): void {
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(route.query ?? {})) {
    if (typeof value === 'string') query[key] = value
  }
  if (patch.projectId !== undefined) {
    if (patch.projectId) query.projectId = patch.projectId
    else delete query.projectId
  }
  if (patch.teamId !== undefined) {
    if (patch.teamId) query.teamId = patch.teamId
    else delete query.teamId
  }
  void router.replace({ query })
}

/** 课题组筛选与地址栏 ?teamId= 互相跟随（下拉、侧栏入口、深链指向同一个组） */
const teamFilter = ref('')
watch(
  teamIdOnUrl,
  (id) => {
    if (teamFilter.value !== id) teamFilter.value = id
  },
  { immediate: true }
)
watch(teamFilter, (id) => {
  if (teamIdOnUrl.value !== id) replaceScope({ teamId: id || null })
})

// ---------------------------------------------------------------- 会话列表

const conversations = ref<ConversationItem[]>([])
const listLoading = ref(false)
const activeId = ref('')

/**
 * 类型 Tab（Issue #68 C-1）：私信已剥离到 /chat，
 * 这里只留协作讨论区三类——项目讨论区 / 会议讨论区 / 任务评论。
 */
type ScopeKey = 'all' | 'group' | 'meeting' | 'comment'
const TYPE_TABS: Array<{ key: ScopeKey; label: string; type?: ConversationType }> = [
  { key: 'all', label: '全部' },
  { key: 'group', label: '项目讨论区', type: 'group' },
  { key: 'meeting', label: '会议讨论区', type: 'meeting' },
  { key: 'comment', label: '任务评论', type: 'comment' }
]
const activeScope = ref<ScopeKey>('all')
const activeType = computed(() => TYPE_TABS.find((tab) => tab.key === activeScope.value)?.type)

const activeConversation = computed(() => conversations.value.find((c) => c.id === activeId.value))

/** 按类型 Tab + 课题组 / 项目作用域筛选后的会话 */
const visibleConversations = computed(() => {
  const type = activeType.value
  return conversations.value.filter((c) => {
    // 私信归 /chat：本页「全部」页签也不能漏出来（#108 D3）
    if (c.type === 'private') return false
    if (type && c.type !== type) return false
    if (teamFilter.value && c.teamId !== teamFilter.value) return false
    // 项目作用域：只看锚定在该项目上的讨论区（会话的 ref 指向项目本身）
    if (projectId.value && !(c.refType === 'project' && c.refId === projectId.value)) {
      return false
    }
    return true
  })
})

async function loadConversations(): Promise<void> {
  listLoading.value = true
  try {
    // size 给足：会话列表**只取第 1 页**，条数不够时新会话会看不到。
    // ⚠️ 上限是 100（后端 DTO 的 @Max(100)），超了会被 400 拒掉、列表直接空。
    const result = await conversationsApi.fetchConversations({ page: 1, size: 100 })
    conversations.value = result.list
    // 列表刷新后当前会话可能更新（预览/时间），消息区不动
  } finally {
    listLoading.value = false
  }
}

/**
 * 30 秒未读轮询（docs/01 指定走轻量的 unread 汇总接口）：
 * 只合并未读数；若出现列表里没有的会话 id（别人新发起的私信），才整表刷新。
 */
async function pollUnread(): Promise<void> {
  const items = await conversationsApi.fetchUnread()
  const known = new Set(conversations.value.map((c) => c.id))
  const hasNew = items.some((u) => !known.has(u.conversationId))
  if (hasNew) {
    await loadConversations()
    return
  }
  const byId = new Map(items.map((u) => [u.conversationId, u.unreadCount]))
  for (const conv of conversations.value) {
    conv.unreadCount = byId.get(conv.id) ?? 0
  }
}

// ---------------------------------------------------------------- 消息区

const messages = ref<MessageItem[]>([])
const messagesLoading = ref(false)
const draft = ref('')
const sending = ref(false)
const scrollRef = ref<HTMLElement>()

/** 待发送的引用（Issue #70 C-2）：项目 / 成果 / 文献 */
const pendingRef = ref<SelectedRef | null>(null)

/**
 * 当前会话是否只读。
 *
 * 只有**会议讨论区**可能是只读的（会议已结束或已删除）。
 * 消息页不查这个接口的话，用户在这里选附件 → 写说明 → 回车，
 * 会先上传成功（201）再被发消息接口拒掉（403），
 * file 表里就多一行没人引用的孤儿文件——按一次多一行。
 */
const activeReadOnly = ref(false)
const activeReadOnlyReason = ref('')

/**
 * 查询会话是否只读。
 *
 * 非会议会话恒为 false，不发请求。
 *
 * 注意**必须确认当前还是不是这个会话**（评审意见 N2）：
 * 快速切换会话时，上一个会话的只读查询还在路上，
 * 响应回来直接写 activeReadOnly 会把新会话误锁成只读
 * （实测：点开已结束的讨论区后马上切到私信，私信输入框被禁用）。
 */
async function fetchReadOnly(conv: ConversationItem): Promise<void> {
  if (conv.type !== 'meeting') {
    activeReadOnly.value = false
    activeReadOnlyReason.value = ''
    return
  }
  try {
    const ro = await conversationsApi.fetchMeetingDiscussionReadOnly(conv.id)
    // 用户已经切到别的会话了，丢弃这个过期响应
    if (activeId.value !== conv.id) return
    activeReadOnly.value = ro.readOnly
    activeReadOnlyReason.value = ro.reason
  } catch {
    // 查不到只读状态时保守处理：不锁死输入框（后端发消息时还会再拦一次）
    if (activeId.value !== conv.id) return
    activeReadOnly.value = false
    activeReadOnlyReason.value = ''
  }
}

async function openConversation(conv: ConversationItem): Promise<void> {
  if (activeId.value === conv.id) return
  activeId.value = conv.id
  messagesLoading.value = true
  messages.value = []
  activeReadOnly.value = false
  activeReadOnlyReason.value = ''
  try {
    const list = await conversationsApi.fetchMessages(conv.id, 200)
    // 同样要确认当前还是不是这个会话：快速切换时，
    // 上一个会话的响应回来会把它的消息盖到当前会话下面
    // （实测：私信会话下面显示成会议讨论的消息）。
    if (activeId.value !== conv.id) return
    messages.value = list
    await scrollToBottom()
  } finally {
    if (activeId.value === conv.id) {
      messagesLoading.value = false
    }
  }
  // 进入会话即标记已读；comment 类型后端恒为 0，无副作用
  if (conv.unreadCount > 0) {
    conv.unreadCount = 0
    await conversationsApi.markRead(conv.id).catch(() => {
      // 已读失败不阻塞浏览；下次轮询会纠正未读数
    })
  }
  // 查只读状态（只有会议讨论区可能只读）
  await fetchReadOnly(conv)
}

async function handleSend(): Promise<void> {
  const content = draft.value.trim()
  if (!content || !activeId.value || sending.value) return
  if (activeReadOnly.value) return
  sending.value = true
  try {
    // 有附件时先传文件拿到 fileId，再带 fileId 发消息（两段式）。
    //
    // 上传成功但发消息失败时**保留 uploadedFileId** 供重试：
    // 若每次重试都重新上传，file 表里会堆一堆没人引用的孤儿文件。
    let fileId = uploadedFileId.value
    if (!fileId && pendingFile.value) {
      const uploaded = await fileApi.uploadFile(pendingFile.value)
      fileId = uploaded.id
      // 先记下来：万一发消息失败，重试时直接复用这个已上传的附件
      uploadedFileId.value = uploaded.id
    }
    // 引用列表（卡 A-1 冻结版：message.refs 是数组，UI 单卡片时传单元素数组）
    //
    // 注意：**没有引用时不传第四个参数**——传一个空数组会让
    // `toHaveBeenCalledWith(id, content, fileId)` 这类断言失配。
    const refArgs = pendingRef.value
      ? [{ type: pendingRef.value.type, id: pendingRef.value.id }]
      : []
    const message = await conversationsApi.sendMessage(
      activeId.value,
      content,
      fileId,
      ...(refArgs.length > 0 ? [refArgs] : [])
    )
    messages.value.push(message)
    draft.value = ''
    pendingFile.value = undefined
    uploadedFileId.value = undefined
    pendingRef.value = null
    await scrollToBottom()
    // 同步左侧预览（消息零埋点，无需其他联动）
    const conv = conversations.value.find((c) => c.id === activeId.value)
    if (conv) {
      conv.lastMessage = content
      conv.lastMessageAt = message.createdAt
    }
  } catch {
    // 提示由拦截器统一处理。
    // 失败时保留 pendingFile / uploadedFileId，用户可以直接重试，不会重复上传。
  } finally {
    sending.value = false
  }
}

/**
 * 待发送的附件（线③ 收尾）。
 *
 * 只在内存里暂存，**不上传即选中**——避免用户选了个文件又取消，
 * 服务器上却留下一条没人引用的 file 记录（孤儿文件）。
 * 真正的上传发生在点「发送」那一刻。
 */
const pendingFile = ref<File | undefined>()

/**
 * 已上传但还没发出去的附件 id。
 *
 * 上传与发消息是两段式，中间可能失败（403 只读、403 非好友限发等）。
 * 记下已上传的 id，重试时直接复用，不重新上传——否则每次重试都往
 * file 表塞一行没人引用的孤儿记录。
 */
const uploadedFileId = ref<string | undefined>()

/** 上传组件实例：选中后立刻清空内部列表，才能重复选同一个文件 */
const uploadRef = ref<{ clearFiles: () => void } | undefined>()

/**
 * 附件选择回调。
 *
 * `on-change` 在 auto-upload=false 时于「选中文件」时触发，
 * 原始 File 对象在 `raw` 里（`uploadFile` 是 el-upload 的包装对象，不是浏览器 File）。
 */
function handleFileChange(uploadFile: { raw?: File }): void {
  pendingFile.value = uploadFile.raw
  // 换了新附件，之前那个已上传的 id 就不再适用了
  uploadedFileId.value = undefined
  // 清空内部列表：否则第二次选同一文件会被 limit 拦下
  uploadRef.value?.clearFiles()
}

/** 移除待发送的附件（连同已上传的 id） */
function handleFileRemove(): void {
  pendingFile.value = undefined
  uploadedFileId.value = undefined
}

async function scrollToBottom(): Promise<void> {
  await nextTick()
  const el = scrollRef.value
  if (el) el.scrollTop = el.scrollHeight
}

// ---------------------------------------------------------------- 发起会话

const groupVisible = ref(false)
const groupLoading = ref(false)
const groupProjectId = ref('')

/**
 * 入口接缝（线② 卡 E-1「私信 TA」）：带 /messages?peer=<userId> 进入时，
 * 直接打开（或新建）与该用户的私信会话。打开（或新建）本身幂等——已有会话直接定位，
 * 所以刷新页面再次进入也不会多建会话。
 */
async function openPeerFromRoute(): Promise<void> {
  const peer = route.query.peer
  if (typeof peer !== 'string' || !peer) return
  try {
    const conv = await conversationsApi.ensurePrivateConversation(peer)
    await loadConversations()
    const target = conversations.value.find((c) => c.id === conv.id)
    if (target) await openConversation(target)
  } catch {
    // 不满足私信条件时提示由拦截器统一处理
  }
}

function openGroupDialog(): void {
  // 项目作用域下默认就选当前项目
  groupProjectId.value = projectId.value ?? ''
  groupVisible.value = true
}

async function handleGroupCreate(): Promise<void> {
  if (!groupProjectId.value) return
  groupLoading.value = true
  try {
    const conv = await conversationsApi.ensureGroupConversation(groupProjectId.value)
    groupVisible.value = false
    await loadConversations()
    const target = conversations.value.find((c) => c.id === conv.id)
    if (target) await openConversation(target)
  } catch {
    // 提示由拦截器统一处理
  } finally {
    groupLoading.value = false
  }
}

// ---------------------------------------------------------------- 生命周期

let pollTimer: ReturnType<typeof setInterval> | null = null

/**
 * 支持从好友页 / 个人主页跳过来时直接打开指定会话：
 * 路由带 ?conversation=<id> 时，会话列表加载完成后自动打开该会话。
 */

async function openFromRoute(): Promise<void> {
  const target = route.query.conversation
  if (typeof target !== 'string' || !target) return
  const conv = conversations.value.find((c) => c.id === target)
  if (conv) {
    await openConversation(conv)
    // 打开后清掉 query，避免刷新时重复触发
    await router.replace({ path: '/messages' })
  }
}

onMounted(async () => {
  // userInfo 只在内存，刷新后凭 token 回填（同外壳顶栏的做法）
  if (userStore.token && !userStore.userInfo) {
    await authApi
      .fetchMe()
      .then((info) => userStore.setUserInfo(info))
      .catch(() => {})
  }
  // 课题组下拉与项目胶囊的选项（顶栏切换器已不存在，这里自行拉一份）
  void teamsApi
    .fetchMyTeams()
    .then((list) => (teams.value = list))
    .catch(() => {})
  void projectsApi
    .fetchProjects({ page: 1, size: 100 })
    .then((r) => (projects.value = r.list))
    .catch(() => {})
  await loadConversations()
  // 两个直达参数都要处理：
  //   ?conversation=<id> → 本卡（线③ E-3）：从好友页 / 个人主页跳过来
  //   ?peer=<uid>       → 线②：按 UID 打开私信会话
  await openFromRoute()
  await openPeerFromRoute()
  void pollUnread()
  pollTimer = setInterval(() => {
    void pollUnread()
  }, POLL_INTERVAL_MS)
})

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer)
})
</script>

<template>
  <div class="pg pg--fill">
    <!-- 页面头：与外壳 PageHead / ScopeChip 同一套类名与公式（详见 script「作用域」一节：
         本页组件测试 mock 了 vue-router，壳的作用域组件链在单测环境加载即崩，故就地拼装） -->
    <header class="pg-head">
      <IconTile :icon="ICONS.Inbox" tint="violet" :size="36" />
      <h1 class="pg-title">{{ pageTitle }}</h1>
      <div class="pg-actions">
        <el-button type="primary" @click="openGroupDialog">发起讨论</el-button>
      </div>
    </header>

    <!-- 筛选：类型页签 + 课题组下拉；项目作用域下列表只有一个讨论区，不再摆筛选 -->
    <div v-if="!projectId" class="pg-toolbar">
      <div class="type-tabs" role="tablist" aria-label="会话类型">
        <button
          v-for="tab in TYPE_TABS"
          :key="tab.key"
          type="button"
          class="type-chip"
          :class="{ 'is-on': activeScope === tab.key }"
          @click="activeScope = tab.key"
        >
          {{ tab.label }}
        </button>
      </div>
      <span class="pg-spacer"></span>
      <el-select
        v-model="teamFilter"
        size="small"
        clearable
        placeholder="全部课题组"
        class="team-select"
        aria-label="按课题组筛选"
      >
        <el-option v-for="team in teams" :key="team.id" :label="team.name" :value="team.id" />
      </el-select>
    </div>

    <div class="msg-layout">
      <!-- 左栏：会话列表 -->
      <section class="panel gx-panel msg-side" aria-label="会话列表">
        <div
          v-if="listLoading && visibleConversations.length === 0"
          class="pg-skeleton side-skeleton"
          aria-label="正在加载会话"
        >
          <i v-for="n in 5" :key="n"></i>
        </div>
        <div v-else-if="visibleConversations.length === 0" class="side-empty">
          <EmptyState
            :icon="Inbox"
            tint="violet"
            :title="projectId ? '该项目还没有讨论区' : '还没有会话'"
          >
            <el-button type="primary" @click="openGroupDialog">发起讨论</el-button>
          </EmptyState>
        </div>
        <div v-else class="conv-list">
          <div
            v-for="conv in visibleConversations"
            :key="conv.id"
            class="conv-item"
            :class="{ 'is-active': conv.id === activeId }"
            @click="openConversation(conv)"
          >
            <div class="conv-line">
              <el-tag
                size="small"
                :type="TYPE_META[conv.type as ConversationType].tag"
                effect="plain"
              >
                {{ TYPE_META[conv.type as ConversationType].label }}
              </el-tag>
              <span class="conv-name">
                <a
                  v-if="conv.type === 'private' && conv.peerUserId"
                  :href="`/profile/${conv.peerUserId}`"
                  class="peer-link"
                  title="查看对方个人主页"
                  @click.stop
                >
                  {{ conv.title || TYPE_META[conv.type as ConversationType].label }}
                </a>
                <template v-else>
                  {{ conv.title || TYPE_META[conv.type as ConversationType].label }}
                </template>
              </span>
              <!-- 课题组标签（Issue #68 C-1）：同一会话在不同人视角下所属组可能不同 -->
              <span v-if="conv.teamName" class="conv-team">{{ conv.teamName }}</span>
              <el-badge
                v-if="conv.unreadCount > 0"
                :value="conv.unreadCount > 99 ? '99+' : conv.unreadCount"
                class="conv-badge"
              />
            </div>
            <div class="conv-preview">
              <span class="preview-text">{{ conv.lastMessage || '还没有消息' }}</span>
              <span class="preview-time">{{ conv.lastMessageAt || conv.updatedAt }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- 右栏：消息区 -->
      <section class="panel gx-panel msg-main">
        <template v-if="activeConversation">
          <header class="msg-head">
            <el-tag
              size="small"
              :type="TYPE_META[activeConversation.type as ConversationType].tag"
              effect="plain"
            >
              {{ TYPE_META[activeConversation.type as ConversationType].label }}
            </el-tag>
            <h2 class="msg-title">
              <a
                v-if="activeConversation.type === 'private' && activeConversation.peerUserId"
                :href="`/profile/${activeConversation.peerUserId}`"
                class="peer-link"
                title="查看对方个人主页"
              >
                {{
                  activeConversation.title ||
                  TYPE_META[activeConversation.type as ConversationType].label
                }}
              </a>
              <template v-else>
                {{
                  activeConversation.title ||
                  TYPE_META[activeConversation.type as ConversationType].label
                }}
              </template>
            </h2>
            <span v-if="activeConversation.teamName" class="msg-team">
              {{ activeConversation.teamName }}
            </span>
          </header>

          <div ref="scrollRef" class="msg-scroll">
            <div v-if="messagesLoading" class="pg-skeleton msg-skeleton" aria-label="正在加载消息">
              <i v-for="n in 4" :key="n"></i>
            </div>
            <EmptyState
              v-else-if="messages.length === 0"
              :icon="MessageCircle"
              tint="violet"
              title="还没有消息，发第一条吧"
            />
            <TransitionGroup v-else name="list" tag="div" class="msg-flow">
              <div
                v-for="msg in messages"
                :key="msg.id"
                class="msg-row"
                :class="{ 'is-mine': msg.senderId === myUserId }"
              >
                <UserLink
                  :id="msg.senderId"
                  :name="msg.senderName || '?'"
                  :size="28"
                  class="msg-avatar"
                />
                <div class="msg-body">
                  <div class="msg-meta">
                    <UserLink :id="msg.senderId" :name="msg.senderName">
                      <b>{{ msg.senderName }}</b>
                    </UserLink>
                    <span class="msg-time">{{ msg.createdAt }}</span>
                  </div>
                  <div class="msg-zone">
                    <div class="msg-content">{{ msg.content }}</div>
                    <!-- 文件消息（线③ 收尾）：附件卡片；附件被删除时后端不下发 file，降级为纯文本 -->
                    <a
                      v-if="msg.msgType === 'file' && msg.file"
                      class="msg-file"
                      :href="msg.file.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      :download="msg.file.originalName"
                    >
                      <Paperclip :size="14" aria-hidden="true" />
                      <span class="msg-file-name">{{ msg.file.originalName }}</span>
                      <span class="msg-file-size">{{ formatFileSize(msg.file.size) }}</span>
                    </a>
                    <!-- 引用（Issue #70 C-2）：引用项目 / 成果 / 文献，新标签页打开 -->
                    <MessageRefCard :message="msg" />
                  </div>
                </div>
              </div>
            </TransitionGroup>
          </div>

          <div class="msg-input">
            <!-- 只读会话（会议已结束/已删除）：禁用输入框并说明原因。
                 不这样做的话，用户在这里选附件 → 回车，会先上传成功再被 403 拒掉，
                 file 表里多一行没人引用的孤儿文件。 -->
            <p v-if="activeReadOnly" class="msg-readonly-hint">
              {{ activeReadOnlyReason || '该讨论区只读，不能发言' }}
            </p>
            <!-- 待发送的附件（线③ 收尾）：显示在输入框上方，点发送才真正上传 -->
            <div v-if="pendingFile" class="msg-pending-file">
              <Paperclip :size="14" aria-hidden="true" />
              <span class="msg-file-name">{{ pendingFile.name }}</span>
              <span class="msg-file-size">{{ formatFileSize(pendingFile.size) }}</span>
              <el-button link type="danger" @click="handleFileRemove">移除</el-button>
            </div>
            <el-input
              v-model="draft"
              type="textarea"
              :rows="2"
              maxlength="2000"
              :disabled="activeReadOnly"
              :placeholder="
                activeReadOnly
                  ? activeReadOnlyReason || '该讨论区只读，不能发言'
                  : '输入消息，Enter 发送，Shift+Enter 换行'
              "
              @keydown.enter.exact.prevent="handleSend"
            />
            <div class="msg-tools">
              <el-upload
                ref="uploadRef"
                class="msg-upload"
                :auto-upload="false"
                :show-file-list="false"
                :on-change="handleFileChange"
              >
                <el-button :disabled="!activeId || activeReadOnly">
                  <Paperclip :size="14" aria-hidden="true" />
                  <span class="msg-upload-text">附件</span>
                </el-button>
              </el-upload>
              <!-- 引用选择器（Issue #70 C-2） -->
              <MessageRefPicker v-model="pendingRef" :disabled="!activeId || activeReadOnly" />
              <span class="tools-spacer"></span>
              <el-button
                type="primary"
                :loading="sending"
                :disabled="!draft.trim() || !activeId || activeReadOnly"
                @click="handleSend"
              >
                发送
              </el-button>
            </div>
          </div>
        </template>
        <EmptyState
          v-else
          class="msg-none"
          :icon="MessagesSquare"
          tint="violet"
          title="从左侧选择一个讨论区"
        >
          <el-button type="primary" @click="openGroupDialog">发起讨论</el-button>
        </EmptyState>
      </section>
    </div>

    <!-- 进入项目讨论区 -->
    <el-dialog v-model="groupVisible" title="项目讨论区" width="440px">
      <el-select v-model="groupProjectId" filterable class="full-width" placeholder="选择项目">
        <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
      </el-select>
      <p class="dialog-hint">一个项目一个讨论区，组内成员都可见；重复进入会复用已有讨论区</p>
      <template #footer>
        <el-button @click="groupVisible = false">取消</el-button>
        <el-button
          type="primary"
          :disabled="!groupProjectId"
          :loading="groupLoading"
          @click="handleGroupCreate"
        >
          进入讨论区
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
/* 两栏填满页头以下的空间，各自在内部滚动（外壳占视口，页面不再算高度） */
.msg-layout {
  display: flex;
  flex: 1;
  gap: 12px;
  min-height: 0;
}
.msg-side {
  flex: none;
  width: 320px;
  min-height: 0;
  padding: 0;
  overflow: hidden;
}
.msg-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 0;
}

/* ---- 工具条 ---- */
.type-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.type-chip {
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-ink-2);
  background: rgb(255 255 255 / 46%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 70%);
  cursor: pointer;
  transition:
    background-color 160ms ease,
    box-shadow 160ms ease,
    color 160ms ease;
}
.type-chip:hover {
  background: rgb(255 255 255 / 66%);
}
.type-chip.is-on {
  background: rgb(37 99 235 / 12%);
  box-shadow: inset 0 0 0 1.5px var(--gx-cobalt);
  color: var(--gx-ink);
}
.team-select {
  width: 168px;
}

/* 项目胶囊的下拉面板挂在 body 下（.dsh 的同名规则够不着），这里按 scoped 再描一遍 */
.scope-option {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.scope-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

/* ---- 左栏：会话列表 ---- */
.side-skeleton {
  padding: 12px 14px;
}
.side-skeleton i {
  height: 40px;
  border-radius: 10px;
}
.side-empty {
  padding: 12px;
}
.conv-list {
  height: 100%;
  overflow-y: auto;
}
.conv-item {
  padding: 10px 14px;
  border-bottom: 1px solid rgb(95 106 142 / 10%);
  cursor: pointer;
  transition: background-color 160ms ease;
}
.conv-item:hover {
  background: rgb(255 255 255 / 50%);
}
.conv-item.is-active {
  background: rgb(37 99 235 / 8%);
  box-shadow: inset 2px 0 0 var(--gx-cobalt);
}
.conv-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.conv-line .el-tag {
  flex: none;
}
.conv-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.peer-link {
  color: inherit;
  text-decoration: none;
  border-bottom: 1px dashed var(--gx-line);
  cursor: pointer;
}
.peer-link:hover {
  color: var(--gx-accent);
  border-bottom-color: var(--gx-accent);
}
.conv-team {
  flex: none;
  max-width: 88px;
  overflow: hidden;
  font-size: 12px;
  color: var(--gx-ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.conv-badge {
  flex: none;
}
.conv-preview {
  display: flex;
  gap: 8px;
  justify-content: space-between;
  margin-top: 4px;
}
.preview-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  color: var(--gx-ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preview-time {
  flex: none;
  font-size: 12px;
  color: var(--gx-ink-4);
}

/* ---- 右栏：头部 ---- */
.msg-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 12px 16px;
  border-bottom: 1px solid rgb(95 106 142 / 14%);
}
.msg-title {
  overflow: hidden;
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.msg-team {
  flex: none;
  overflow: hidden;
  font-size: 12px;
  color: var(--gx-ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---- 右栏：消息流 ---- */
.msg-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px;
}
.msg-skeleton i {
  height: 44px;
  border-radius: 10px;
}
.msg-none {
  flex: 1;
  justify-items: center;
  align-content: center;
}
.msg-flow {
  display: grid;
  gap: 14px;
}
.msg-row {
  display: flex;
  gap: 10px;
  min-width: 0;
}
.msg-avatar {
  flex: none;
  margin-top: 2px;
}
.msg-body {
  flex: 1;
  min-width: 0;
}
.msg-meta {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.msg-meta b {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-ink-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.msg-time {
  flex: none;
  font-size: 12px;
  color: var(--gx-ink-4);
}
/* 自己发的消息用项目色浅浅铺一层；别人的就写在玻璃上 */
.is-mine .msg-zone {
  padding: 8px 12px;
  border-radius: var(--gx-r-sm);
  background: rgb(37 99 235 / 8%);
}
.msg-content {
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--gx-ink);
  white-space: pre-wrap;
  word-break: break-word;
}
/* 附件：一块带发丝边的浅色区，不是气泡里再套卡 */
.msg-file {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  margin-top: 6px;
  padding: 6px 10px;
  border-radius: var(--gx-r-sm);
  background: rgb(255 255 255 / 55%);
  box-shadow: inset 0 0 0 1px rgb(95 106 142 / 16%);
  font-size: 12.5px;
  color: var(--gx-indigo);
  text-decoration: none;
  transition: box-shadow 160ms ease;
}
.msg-file:hover {
  box-shadow: inset 0 0 0 1.5px rgb(79 70 229 / 45%);
}
.msg-file :deep(svg) {
  flex: none;
}
.msg-file-name {
  overflow: hidden;
  max-width: 220px;
  font-weight: 600;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.msg-file-size {
  flex: none;
  font-size: 12px;
  color: var(--gx-ink-3);
}

/* ---- 右栏：输入区 ---- */
.msg-input {
  display: grid;
  flex: none;
  gap: 8px;
  padding: 10px 14px 12px;
  border-top: 1px solid rgb(95 106 142 / 14%);
}
.msg-readonly-hint {
  margin: 0;
  font-size: 12px;
  color: var(--gx-ink-3);
}
.msg-pending-file {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--gx-r-sm);
  background: rgb(255 255 255 / 55%);
  box-shadow: inset 0 0 0 1px rgb(95 106 142 / 16%);
  font-size: 12.5px;
}
.msg-tools {
  display: flex;
  align-items: center;
  gap: 8px;
}
.msg-upload {
  flex: none;
}
.msg-upload :deep(.el-button) {
  margin-right: 0;
}
.msg-upload :deep(.el-button + .el-button) {
  margin-left: 0;
}
.tools-spacer {
  flex: 1;
}
.msg-input :deep(.el-textarea__inner) {
  min-height: 44px;
  resize: vertical;
}

/* ---- 弹窗 ---- */
.full-width {
  width: 100%;
}
.dialog-hint {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--gx-ink-3);
}

@media (max-width: 900px) {
  .msg-layout {
    flex-direction: column;
  }
  .msg-side {
    width: auto;
    flex: none;
    max-height: 40vh;
  }
}
</style>
