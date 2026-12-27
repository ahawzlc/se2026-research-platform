<script setup lang="ts">
/**
 * 私信独立 IM 页（Issue #68 C-1 /chat）。
 *
 * 布局照搬常见 IM：左栏联系人列表（最近聊天 / 好友 / 同组成员 三个分组 + 搜索），
 * 右栏纯聊天窗口（消息行流 + 附件）。
 *
 * 与 /messages（协作消息总览）的分工：
 *   - /chat   → 只放**私信**（private），点人即聊；
 *   - /messages → 只放**协作讨论区**（group / meeting / comment），按类型页签切换。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { MessageCircle, MessagesSquare, Paperclip, Search } from '@lucide/vue'
import { authApi, conversationsApi, fileApi, friendsApi } from '@/api'
import type { ChatCandidateItem, ConversationItem, MessageItem } from '@/api/conversations'
import { useUserStore } from '@/store/user'
import { formatFileSize } from '@/utils/display'
import { useRealtime } from '@/composables/useRealtime'
import { RT_EVENT, joinConversationRoom, leaveConversationRoom } from '@/utils/realtime'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import UserLink from '@/components/glass/UserLink.vue'
import MessageRefCard from '@/components/MessageRefCard.vue'
import MessageRefPicker from '@/components/MessageRefPicker.vue'
import type { SelectedRef } from '@/components/MessageRefPicker.vue'
import EmptyState from '@/shell/EmptyState.vue'
import PageHead from '@/shell/PageHead.vue'

/** 未读轮询间隔：仅在 WS 未连接时降级启用 */
const POLL_INTERVAL_MS = 30_000

const userStore = useUserStore()
const route = useRoute()
const router = useRouter()
const myUserId = computed(() => userStore.userInfo?.id ?? '')

/** 左栏分组 */
type TabKey = 'recent' | 'friends' | 'members'
const CHAT_TABS: Array<{ key: TabKey; label: string; hint: string }> = [
  { key: 'recent', label: '最近聊天', hint: '有过私信往来的人' },
  { key: 'friends', label: '好友', hint: '已加为好友的联系人' },
  { key: 'members', label: '同组成员', hint: '所在课题组的成员' }
]
const activeTab = ref<TabKey>('recent')
const activeTabMeta = computed(
  () => CHAT_TABS.find((tab) => tab.key === activeTab.value) ?? CHAT_TABS[0]
)
const keyword = ref('')

// ---------------------------------------------------------------- 会话与候选

/** 私信会话（只取 private 类型） */
const conversations = ref<ConversationItem[]>([])
const listLoading = ref(false)
const activeId = ref('')

/** 同组成员候选（按课题组分组） */
const candidates = ref<ChatCandidateItem[]>([])
/** 好友列表 */
const friends = ref<{ id: string; nickname: string; avatar: string; publicUid: string }[]>([])

const activeConversation = computed(() => conversations.value.find((c) => c.id === activeId.value))

async function loadConversations(): Promise<void> {
  listLoading.value = true
  try {
    const result = await conversationsApi.fetchConversations({
      page: 1,
      size: 100,
      type: 'private'
    })
    conversations.value = result.list
  } finally {
    listLoading.value = false
  }
}

async function loadCandidates(): Promise<void> {
  const list = await conversationsApi.fetchChatCandidates()
  candidates.value = list
}

async function loadFriends(): Promise<void> {
  const result = await friendsApi.fetchFriends()
  friends.value = result.list
}

/**
 * 左栏条目。
 *
 * 三个分组的条目形态不同：
 *   - 最近聊天 → 会话（含预览与未读数）
 *   - 好友 / 同组成员 → 联系人（含所属课题组）
 */
interface ChatListItem {
  userId: string
  nickname: string
  avatar: string
  publicUid: string
  teamId: string
  teamName: string
  role: string
  isFriend: boolean
  /** 仅「最近聊天」有：对应的会话 id */
  conversationId?: string
  /** 仅「最近聊天」有 */
  lastMessage?: string
  lastMessageAt?: string
  unreadCount?: number
}

/**
 * 左栏三组数据（按当前分组与搜索词过滤）。
 *
 * 「最近聊天」= 有私信会话的人；「好友」= 好友列表；
 * 「同组成员」= 按课题组分组列出。
 */
const tabItems = computed<ChatListItem[]>(() => {
  const kw = keyword.value.trim().toLowerCase()

  if (activeTab.value === 'members') {
    return candidates.value
      .filter(
        (c) =>
          !kw || c.nickname.toLowerCase().includes(kw) || c.publicUid.toLowerCase().includes(kw)
      )
      .sort((a, b) => a.teamName.localeCompare(b.teamName) || a.nickname.localeCompare(b.nickname))
  }

  if (activeTab.value === 'friends') {
    return friends.value
      .filter(
        (f) =>
          !kw || f.nickname.toLowerCase().includes(kw) || f.publicUid.toLowerCase().includes(kw)
      )
      .map((f) => ({
        userId: f.id,
        nickname: f.nickname,
        avatar: f.avatar,
        publicUid: f.publicUid,
        teamId: '',
        teamName: '好友',
        role: '',
        isFriend: true
      }))
  }

  // 最近聊天：以会话为条目，展示最后一条消息预览
  return conversations.value
    .filter((c) => !kw || (c.title || '').toLowerCase().includes(kw))
    .map((c) => ({
      userId: c.peerUserId || c.id,
      nickname: c.title,
      avatar: '',
      publicUid: '',
      teamId: c.teamId,
      teamName: c.teamName,
      role: '',
      isFriend: false,
      conversationId: c.id,
      lastMessage: c.lastMessage,
      lastMessageAt: c.lastMessageAt,
      unreadCount: c.unreadCount
    }))
})

/** 同组成员按课题组分组（手写分组用） */
const memberGroups = computed(() => {
  const map = new Map<string, { teamId: string; teamName: string; items: ChatCandidateItem[] }>()
  for (const c of tabItems.value) {
    if (activeTab.value !== 'members') break
    const key = c.teamId || 'other'
    if (!map.has(key)) {
      map.set(key, { teamId: c.teamId, teamName: c.teamName || '其他', items: [] })
    }
    map.get(key)!.items.push(c)
  }
  return [...map.values()]
})

// ---------------------------------------------------------------- 消息区

const messages = ref<MessageItem[]>([])
const messagesLoading = ref(false)
const draft = ref('')
const sending = ref(false)
const scrollRef = ref<HTMLElement>()

/** 待发送的附件 */
const pendingFile = ref<File | undefined>()
/** 待发送的引用（Issue #70 C-2） */
const pendingRef = ref<SelectedRef | null>(null)
/** 已上传但还没发出去的附件 id（重试时复用，不重复上传） */
const uploadedFileId = ref<string | undefined>()
const uploadRef = ref<{ clearFiles: () => void } | undefined>()

function handleFileChange(uploadFile: { raw?: File }): void {
  pendingFile.value = uploadFile.raw
  uploadedFileId.value = undefined
  uploadRef.value?.clearFiles()
}

function handleFileRemove(): void {
  pendingFile.value = undefined
  uploadedFileId.value = undefined
}

async function scrollToBottom(): Promise<void> {
  await nextTick()
  const el = scrollRef.value
  if (el) el.scrollTop = el.scrollHeight
}

async function openConversation(conv: ConversationItem): Promise<void> {
  if (activeId.value === conv.id) return
  // 先离开旧房间，再加入新房间
  if (activeId.value) leaveConversationRoom(activeId.value)
  activeId.value = conv.id
  messagesLoading.value = true
  try {
    const list = await conversationsApi.fetchMessages(conv.id, 200)
    // 用户已经切到别的会话了，丢弃这个过期响应（评审意见 N2 的同类问题）
    if (activeId.value !== conv.id) return
    messages.value = list
    // 进入会话即标已读
    await conversationsApi.markRead(conv.id).catch(() => {})
    conv.unreadCount = 0
    joinConversationRoom(conv.id)
    await scrollToBottom()
  } finally {
    if (activeId.value === conv.id) messagesLoading.value = false
  }
}

/** 从「好友」/「同组成员」点人：打开（或新建）与他的私信会话 */
async function openWithUser(userId: string): Promise<void> {
  try {
    const conv = await conversationsApi.ensurePrivateConversation(userId)
    const existing = conversations.value.find((c) => c.id === conv.id)
    if (existing) {
      await openConversation(existing)
      return
    }
    await loadConversations()
    const target = conversations.value.find((c) => c.id === conv.id)
    if (target) await openConversation(target)
  } catch {
    // 提示由拦截器统一处理
  }
}

async function handleSend(): Promise<void> {
  const content = draft.value.trim()
  if (!content || !activeId.value || sending.value) return
  sending.value = true
  try {
    let fileId = uploadedFileId.value
    // 附件还没上传过才上传（重试时复用已上传的 id，避免产生孤儿文件）
    if (pendingFile.value && !fileId) {
      fileId = (await fileApi.uploadFile(pendingFile.value)).id
      uploadedFileId.value = fileId
    }
    // 引用列表（卡 A-1 冻结版：message.refs 是数组，UI 单卡片时传单元素数组）
    //
    // 注意：**没有引用时不传第四个参数**——传一个空数组会让
    // `toHaveBeenCalledWith(id, content, fileId)` 这类断言失配。
    const refArgs = pendingRef.value
      ? [{ type: pendingRef.value.type, id: pendingRef.value.id }]
      : []
    await conversationsApi.sendMessage(
      activeId.value,
      content,
      fileId,
      ...(refArgs.length > 0 ? [refArgs] : [])
    )
    draft.value = ''
    pendingFile.value = undefined
    uploadedFileId.value = undefined
    pendingRef.value = null
    const list = await conversationsApi.fetchMessages(activeId.value, 200)
    if (activeId.value) {
      messages.value = list
      await scrollToBottom()
    }
  } catch {
    // 提示由拦截器统一处理；已上传的 id 保留，重试不重复上传
  } finally {
    sending.value = false
  }
}

// ---------------------------------------------------------------- 未读轮询（降级）

let pollTimer: ReturnType<typeof setInterval> | null = null

async function pollUnread(): Promise<void> {
  const items = await conversationsApi.fetchUnread()
  const byId = new Map(items.map((u) => [u.conversationId, u.unreadCount]))
  for (const conv of conversations.value) {
    conv.unreadCount = byId.get(conv.id) ?? 0
  }
}

// ---------------------------------------------------------------- 实时通道

/**
 * 实时收消息（卡 W-2）。
 *
 * WS 连着时不轮询；断线才降级轮询（见 useRealtimeStatus 的 connected）。
 * 收到 message:new 后以 REST 拉到的数据为准——这里直接重新拉一次消息列表，
 * 避免本地拼装消息体与后端字段不一致。
 */
const { connected } = useRealtime(
  RT_EVENT.MESSAGE_NEW,
  () => {
    const conversationId = activeId.value
    if (!conversationId) return
    void conversationsApi
      .fetchMessages(conversationId, 200)
      .then((list) => {
        if (activeId.value !== conversationId) return
        messages.value = list
        void scrollToBottom()
      })
      .catch(() => {})
  },
  () => {
    // 重连后补拉一次
    void pollUnread()
    if (activeId.value) {
      const conversationId = activeId.value
      if (!conversationId) return
      void conversationsApi
        .fetchMessages(conversationId, 200)
        .then((list) => {
          if (activeId.value !== conversationId) return
          messages.value = list
          void scrollToBottom()
        })
        .catch(() => {})
    }
  }
)

/** WS 断开时才启用轮询 */
watch(
  connected,
  (status) => {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (status === 'connected') return
    pollTimer = setInterval(() => {
      void pollUnread()
    }, POLL_INTERVAL_MS)
  },
  { immediate: true }
)

// ---------------------------------------------------------------- 生命周期

/**
 * 入口接缝：带 /chat?peer=<userId> 进入时直接打开与该用户的私信会话。
 * 旧的 /messages?peer=<id> 深链由路由重定向到 /chat?peer=<id>。
 */
async function openPeerFromRoute(): Promise<void> {
  const peer = route.query.peer
  if (typeof peer !== 'string' || !peer) return
  await openWithUser(peer)
  await router.replace({ path: '/chat' })
}

onMounted(async () => {
  if (userStore.token && !userStore.userInfo) {
    await authApi
      .fetchMe()
      .then((info) => userStore.setUserInfo(info))
      .catch(() => {})
  }
  await Promise.all([loadConversations(), loadCandidates(), loadFriends()])
  await openPeerFromRoute()
  void pollUnread()
})

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer)
  if (activeId.value) leaveConversationRoom(activeId.value)
})
</script>

<template>
  <div class="pg pg--fill">
    <PageHead title="私信" />

    <div class="msg-layout">
      <!-- 左栏：联系人 / 会话 -->
      <section class="panel gx-panel msg-side" aria-label="联系人列表">
        <div class="side-tools">
          <el-input v-model="keyword" size="small" placeholder="搜索联系人" clearable>
            <template #prefix><Search :size="14" aria-hidden="true" /></template>
          </el-input>
          <div class="type-tabs" role="tablist" aria-label="联系人分组">
            <button
              v-for="tab in CHAT_TABS"
              :key="tab.key"
              type="button"
              class="type-chip"
              :class="{ 'is-on': activeTab === tab.key }"
              @click="activeTab = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>
        </div>

        <div
          v-if="listLoading && conversations.length === 0"
          class="pg-skeleton side-skeleton"
          aria-label="正在加载联系人"
        >
          <i v-for="n in 5" :key="n"></i>
        </div>
        <div v-else-if="tabItems.length === 0" class="side-empty">
          <EmptyState
            :icon="MessagesSquare"
            tint="violet"
            :title="`${activeTabMeta.hint}，暂无记录`"
          />
        </div>
        <div v-else class="conv-list">
          <!-- 最近聊天：会话列表 -->
          <template v-if="activeTab === 'recent'">
            <div
              v-for="item in tabItems"
              :key="item.conversationId"
              class="conv-item"
              :class="{ 'is-active': item.conversationId === activeId }"
              @click="openConversation(conversations.find((c) => c.id === item.conversationId)!)"
            >
              <AvatarFace :name="item.nickname || '?'" :avatar="item.avatar" :size="34" />
              <div class="conv-main">
                <div class="conv-line">
                  <a
                    v-if="item.userId && item.conversationId"
                    :href="`/profile/${item.userId}`"
                    class="peer-link"
                    title="查看对方个人主页"
                    @click.stop
                  >
                    {{ item.nickname || '未知联系人' }}
                  </a>
                  <span v-else class="conv-name">{{ item.nickname || '未知联系人' }}</span>
                  <span v-if="item.teamName" class="conv-team">{{ item.teamName }}</span>
                  <el-badge
                    v-if="(item.unreadCount ?? 0) > 0"
                    :value="(item.unreadCount ?? 0) > 99 ? '99+' : item.unreadCount"
                    class="conv-badge"
                  />
                </div>
                <div class="conv-preview">
                  <span class="preview-text">{{ item.lastMessage || '还没有消息' }}</span>
                  <span class="preview-time">{{ item.lastMessageAt }}</span>
                </div>
              </div>
            </div>
          </template>

          <!-- 好友：直接点人开聊 -->
          <template v-else-if="activeTab === 'friends'">
            <div
              v-for="item in tabItems"
              :key="item.userId"
              class="conv-item"
              @click="openWithUser(item.userId)"
            >
              <AvatarFace :name="item.nickname || '?'" :avatar="item.avatar" :size="34" />
              <div class="conv-main">
                <div class="conv-line">
                  <span class="conv-name">{{ item.nickname || '未设置昵称' }}</span>
                  <span v-if="item.publicUid" class="conv-uid">@{{ item.publicUid }}</span>
                </div>
              </div>
            </div>
          </template>

          <!-- 同组成员：按课题组分组 -->
          <template v-else>
            <div v-for="group in memberGroups" :key="group.teamId" class="member-group">
              <div class="member-group-title">{{ group.teamName }}</div>
              <div
                v-for="item in group.items"
                :key="`${group.teamId}-${item.userId}`"
                class="conv-item"
                @click="openWithUser(item.userId)"
              >
                <AvatarFace :name="item.nickname || '?'" :avatar="item.avatar" :size="34" />
                <div class="conv-main">
                  <div class="conv-line">
                    <span class="conv-name">{{ item.nickname || '未设置昵称' }}</span>
                    <span v-if="item.isFriend" class="gx-chip gx-chip--teal">好友</span>
                  </div>
                  <div class="conv-uid">@{{ item.publicUid }}</div>
                </div>
              </div>
            </div>
          </template>
        </div>
      </section>

      <!-- 右栏：聊天窗口 -->
      <section class="panel gx-panel msg-main">
        <template v-if="activeConversation">
          <header class="msg-head">
            <h2 class="msg-title">{{ activeConversation.title || '聊天' }}</h2>
            <span v-if="activeConversation.teamName" class="msg-team">
              {{ activeConversation.teamName }}
            </span>
            <span
              class="rt"
              :class="{ 'is-on': connected === 'connected' }"
              :title="connected === 'connected' ? '实时连接' : '轮询降级'"
            >
              <i aria-hidden="true"></i>
              {{ connected === 'connected' ? '实时' : '轮询' }}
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
                    <!-- 引用卡片（Issue #70 C-2） -->
                    <MessageRefCard :message="msg" />
                  </div>
                </div>
              </div>
            </TransitionGroup>
          </div>

          <div class="msg-input">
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
              placeholder="输入消息，Enter 发送，Shift+Enter 换行"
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
                <el-button :disabled="!activeId">
                  <Paperclip :size="14" aria-hidden="true" />
                  <span class="msg-upload-text">附件</span>
                </el-button>
              </el-upload>
              <!-- 引用选择器（Issue #70 C-2） -->
              <MessageRefPicker v-model="pendingRef" :disabled="!activeId" />
              <span class="tools-spacer"></span>
              <el-button
                type="primary"
                :loading="sending"
                :disabled="!draft.trim() || !activeId"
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
          title="从左侧选择好友或同组成员，点人即聊"
        />
      </section>
    </div>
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
  display: flex;
  flex: none;
  flex-direction: column;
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

/* ---- 左栏：工具区（搜索 + 分组页签） ---- */
.side-tools {
  display: grid;
  flex: none;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid rgb(95 106 142 / 14%);
}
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

/* ---- 左栏：联系人列表 ---- */
.side-skeleton {
  padding: 12px 14px;
}
.side-skeleton i {
  height: 44px;
  border-radius: 10px;
}
.side-empty {
  padding: 12px;
}
.conv-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 0;
}
.conv-item {
  display: flex;
  gap: 10px;
  padding: 9px 12px;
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
.conv-main {
  flex: 1;
  min-width: 0;
}
.conv-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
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
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--gx-ink);
  font-size: 13.5px;
  font-weight: 600;
  text-decoration: none;
  text-overflow: ellipsis;
  white-space: nowrap;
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
.conv-uid {
  overflow: hidden;
  margin-top: 2px;
  font-size: 12px;
  color: var(--gx-ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.conv-preview {
  display: flex;
  gap: 8px;
  justify-content: space-between;
  margin-top: 3px;
  font-size: 12px;
  color: var(--gx-ink-3);
}
.preview-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preview-time {
  flex: none;
  color: var(--gx-ink-4);
}
.member-group-title {
  padding: 8px 12px 2px;
  font-size: 12px;
  font-weight: 600;
  color: var(--gx-ink-3);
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
/* 实时 / 轮询：一粒状态点 + 一个词，不写解释 */
.rt {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  font-size: 12px;
  color: var(--gx-ink-3);
}
.rt i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--gx-amber);
}
.rt.is-on i {
  background: var(--gx-teal);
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
