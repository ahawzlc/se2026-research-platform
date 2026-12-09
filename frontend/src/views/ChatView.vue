<script setup lang="ts">
/**
 * 私信独立 IM 页（Issue #68 C-1 /chat）。
 *
 * 布局照搬常见 IM：左栏会话列表（最近聊天 / 好友 / 同组成员 三个分组 + 搜索），
 * 右栏纯聊天窗口（消息气泡流 + 附件）。
 *
 * 与 /messages（协作消息总览）的分工：
 *   - /chat   → 只放**私信**（private），点人即聊；
 *   - /messages → 只放**协作讨论区**（group / meeting / comment），按类型 Tab 切换。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { authApi, conversationsApi, fileApi, friendsApi } from '@/api'
import type { ChatCandidateItem, ConversationItem, MessageItem } from '@/api/conversations'
import { useUserStore } from '@/store/user'
import { formatFileSize } from '@/utils/display'
import { useRealtime } from '@/composables/useRealtime'
import { RT_EVENT, joinConversationRoom, leaveConversationRoom } from '@/utils/realtime'
import MessageRefCard from '@/components/MessageRefCard.vue'
import MessageRefPicker from '@/components/MessageRefPicker.vue'
import type { SelectedRef } from '@/components/MessageRefPicker.vue'

/** 未读轮询间隔：仅在 WS 未连接时降级启用 */
const POLL_INTERVAL_MS = 30_000

const userStore = useUserStore()
const route = useRoute()
const router = useRouter()
const myUserId = computed(() => userStore.userInfo?.id ?? '')

/** 左栏分组 */
type TabKey = 'recent' | 'friends' | 'members'
const TAB_META: Record<TabKey, { label: string; hint: string }> = {
  recent: { label: '最近聊天', hint: '有过私信往来的人' },
  friends: { label: '好友', hint: '已加为好友的联系人' },
  members: { label: '同组成员', hint: '所在课题组的成员' }
}
const activeTab = ref<TabKey>('recent')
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
 * 左栏三组数据（按当前 Tab 与搜索词过滤）。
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
      userId: c.id,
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

/** 同组成员按课题组分组（el-option-group / 手写分组用） */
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
  <div class="chat-page">
    <!-- 左栏：联系人 / 会话 -->
    <el-card shadow="never" class="conv-card" :body-style="{ padding: 0 }">
      <template #header>
        <div class="conv-header">
          <el-input v-model="keyword" size="small" placeholder="搜索联系人" clearable />
        </div>
      </template>

      <el-tabs v-model="activeTab" size="small" class="conv-tabs">
        <el-tab-pane v-for="(meta, key) in TAB_META" :key="key" :label="meta.label" :name="key" />
      </el-tabs>

      <div v-loading="listLoading" class="conv-list">
        <el-empty
          v-if="tabItems.length === 0 && !listLoading"
          :description="`${TAB_META[activeTab].hint}，暂无记录`"
          :image-size="60"
        />

        <!-- 最近聊天：会话列表 -->
        <template v-if="activeTab === 'recent'">
          <div
            v-for="item in tabItems"
            :key="item.conversationId"
            class="conv-item"
            :class="{ 'is-active': item.conversationId === activeId }"
            @click="openConversation(conversations.find((c) => c.id === item.conversationId)!)"
          >
            <el-avatar :size="36" :src="item.avatar || undefined" class="conv-avatar">
              {{ (item.nickname || '?').slice(0, 1) }}
            </el-avatar>
            <div class="conv-main">
              <div class="conv-line">
                <span class="conv-name">{{ item.nickname || '未知联系人' }}</span>
                <el-tag v-if="item.teamName" size="small" type="info" effect="plain">
                  {{ item.teamName }}
                </el-tag>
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
            <el-avatar :size="36" :src="item.avatar || undefined" class="conv-avatar">
              {{ (item.nickname || '?').slice(0, 1) }}
            </el-avatar>
            <div class="conv-main">
              <div class="conv-line">
                <span class="conv-name">{{ item.nickname || '未设置昵称' }}</span>
                <span class="conv-uid">{{ item.publicUid }}</span>
              </div>
            </div>
          </div>
        </template>

        <!-- 同组成员：按课题组分组 -->
        <template v-else>
          <div v-for="group in memberGroups" :key="group.teamId" class="member-group">
            <div class="member-group-title">
              <el-tag size="small" type="info" effect="plain">{{ group.teamName }}</el-tag>
            </div>
            <div
              v-for="item in group.items"
              :key="`${group.teamId}-${item.userId}`"
              class="conv-item"
              @click="openWithUser(item.userId)"
            >
              <el-avatar :size="36" :src="item.avatar || undefined" class="conv-avatar">
                {{ (item.nickname || '?').slice(0, 1) }}
              </el-avatar>
              <div class="conv-main">
                <div class="conv-line">
                  <span class="conv-name">{{ item.nickname || '未设置昵称' }}</span>
                  <el-tag v-if="item.isFriend" size="small" type="success" effect="plain">
                    好友
                  </el-tag>
                </div>
                <div class="conv-uid">{{ item.publicUid }}</div>
              </div>
            </div>
          </div>
        </template>
      </div>
    </el-card>

    <!-- 右栏：聊天窗口 -->
    <el-card
      shadow="never"
      class="chat-card"
      :body-style="{ padding: 0, display: 'flex', flexDirection: 'column', height: '100%' }"
    >
      <template #header>
        <div class="chat-header">
          <template v-if="activeConversation">
            <span class="chat-name">{{ activeConversation.title || '聊天' }}</span>
            <el-tag v-if="activeConversation.teamName" size="small" type="info" effect="plain">
              {{ activeConversation.teamName }}
            </el-tag>
          </template>
          <span v-else class="chat-name muted">选择左侧联系人开始聊天</span>
          <span class="chat-hint">
            <span v-if="connected === 'connected'" class="rt-online">● 实时</span>
            <span v-else class="rt-offline">○ 轮询</span>
          </span>
        </div>
      </template>

      <div v-if="activeConversation" class="chat-body">
        <div ref="scrollRef" v-loading="messagesLoading" class="msg-scroll">
          <el-empty
            v-if="messages.length === 0 && !messagesLoading"
            description="还没有消息，发第一条吧"
            :image-size="60"
          />
          <div
            v-for="msg in messages"
            :key="msg.id"
            class="msg-row"
            :class="{ 'is-mine': msg.senderId === myUserId }"
          >
            <div class="msg-bubble">
              <div v-if="msg.senderId !== myUserId" class="msg-sender">{{ msg.senderName }}</div>
              <div class="msg-content">{{ msg.content }}</div>
              <a
                v-if="msg.msgType === 'file' && msg.file"
                class="msg-file"
                :href="msg.file.url"
                target="_blank"
                rel="noopener noreferrer"
                :download="msg.file.originalName"
              >
                <span class="msg-file-icon" aria-hidden="true">📎</span>
                <span class="msg-file-name">{{ msg.file.originalName }}</span>
                <span class="msg-file-size">{{ formatFileSize(msg.file.size) }}</span>
              </a>
              <!-- 引用卡片（Issue #70 C-2） -->
              <MessageRefCard :message="msg" />
              <div class="msg-time">{{ msg.createdAt }}</div>
            </div>
          </div>
        </div>
        <div class="msg-input">
          <div v-if="pendingFile" class="msg-pending-file">
            <span class="msg-file-icon" aria-hidden="true">📎</span>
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
          <el-upload
            ref="uploadRef"
            class="msg-upload"
            :auto-upload="false"
            :show-file-list="false"
            :on-change="handleFileChange"
          >
            <el-button :disabled="!activeId">
              <span aria-hidden="true">📎</span>
              <span class="msg-upload-text">附件</span>
            </el-button>
          </el-upload>
          <!-- 引用选择器（Issue #70 C-2） -->
          <MessageRefPicker v-model="pendingRef" :disabled="!activeId" />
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
      <div v-else class="chat-empty">
        <el-empty description="从左侧选择好友或同组成员，点人即聊" />
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.chat-page {
  display: flex;
  gap: 12px;
  height: 100%;
  min-height: 0;
}

.conv-card {
  width: 320px;
  flex: none;
  display: flex;
  flex-direction: column;
}

.conv-header {
  padding: 0;
}

.conv-tabs {
  padding: 0 12px;
}

.conv-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.conv-item {
  display: flex;
  gap: 10px;
  padding: 10px 12px;
  cursor: pointer;
  border-bottom: 1px solid #f0f2f5;
}

.conv-item:hover {
  background: #f5f7fa;
}

.conv-item.is-active {
  background: #ecf5ff;
}

.conv-avatar {
  flex: none;
}

.conv-main {
  flex: 1;
  min-width: 0;
}

.conv-line {
  display: flex;
  align-items: center;
  gap: 6px;
}

.conv-name {
  font-size: 14px;
  color: #303133;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.conv-uid {
  font-size: 12px;
  color: #909399;
}

.conv-preview {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
  font-size: 12px;
  color: #909399;
}

.preview-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-time {
  flex: none;
}

.member-group-title {
  padding: 6px 12px 2px;
}

.chat-card {
  flex: 1;
  min-width: 0;
}

.chat-header {
  display: flex;
  align-items: center;
  gap: 8px;
}

.chat-name {
  font-size: 15px;
  color: #303133;
}

.chat-name.muted {
  color: #909399;
}

.chat-hint {
  margin-left: auto;
  font-size: 12px;
}

.rt-online {
  color: #67c23a;
}

.rt-offline {
  color: #e6a23c;
}

.chat-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.msg-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
}

.msg-row {
  display: flex;
  margin-bottom: 12px;
}

.msg-row.is-mine {
  justify-content: flex-end;
}

.msg-bubble {
  max-width: 70%;
  padding: 8px 12px;
  border-radius: 8px;
  background: #f4f4f5;
}

.msg-row.is-mine .msg-bubble {
  background: #ecf5ff;
}

.msg-sender {
  font-size: 12px;
  color: #909399;
  margin-bottom: 4px;
}

.msg-content {
  font-size: 14px;
  color: #303133;
  white-space: pre-wrap;
  word-break: break-word;
}

.msg-time {
  margin-top: 4px;
  font-size: 11px;
  color: #c0c4cc;
  text-align: right;
}

.msg-file {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  padding: 6px 8px;
  border: 1px solid #dcdfe6;
  border-radius: 6px;
  background: #fff;
  text-decoration: none;
}

.msg-file-name {
  font-size: 13px;
  color: #303133;
}

.msg-file-size {
  font-size: 11px;
  color: #909399;
}

.msg-input {
  border-top: 1px solid #ebeef5;
  padding: 8px 10px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  align-items: end;
  gap: 8px;
}

.msg-upload {
  min-width: max-content;
}

.msg-input > :deep(.el-textarea) {
  min-width: 0;
}

.msg-input > :deep(.el-textarea .el-textarea__inner) {
  min-height: 40px !important;
  max-height: 96px;
  resize: vertical;
}

.msg-input > .msg-pending-file {
  grid-column: 1 / -1;
}

@media (max-width: 640px) {
  .msg-input {
    grid-template-columns: minmax(0, 1fr) auto auto;
  }

  .msg-input > :deep(.el-textarea) {
    grid-column: 1 / -1;
  }
}

.msg-pending-file {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: 1px dashed #dcdfe6;
  border-radius: 6px;
}

.chat-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
