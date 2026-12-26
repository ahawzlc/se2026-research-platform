<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowLeft, Bell, ChevronDown, ChevronRight, Heart, MessageCircle } from '@lucide/vue'
import { ICONS } from '@/components/glass/icons'
import { conversationsApi, friendsApi, notificationsApi } from '@/api'
import type { NotificationItem } from '@/api/notifications'
import { useUserStore } from '@/store/user'
import { useScopeStore } from '@/store/scope'
import { useRealtime } from '@/composables/useRealtime'
import { RT_EVENT } from '@/utils/realtime'
import { LAYER_LABEL, LAYER_NAV, scopedPath, type ScopeKind } from './nav'
import { TINTS } from './tints'
import { useOptionalRoute, useScope } from './useScope'
import { useTrail } from './useTrail'

// 顶栏：返回、所在位置（首页 › 课题组 › 项目 › 当前页）、功能搜索、私信 / 通知 / 好友与它们的实时角标
const router = useRouter()
const route = useOptionalRoute()
const userStore = useUserStore()
const scopeStore = useScopeStore()
const { projectId, teamId, team } = useScope()
const trail = useTrail()

// ---------------------------------------------------------------- 所在位置与返回
function goBack(): void {
  // 站内来过一页就退回去（保留滚动位置与之前的选择）；直接打开或登录进来时退到上一级
  const back = (history.state as { back?: string | null } | null)?.back
  if (back) router.back()
  else void router.push(trail.value.parentTo)
}

// ---------------------------------------------------------------- 切换课题组 / 项目
// 课题组、项目这两级面包屑带一个下拉：换一个课题组 / 项目。当前页吃这种作用域就留在本页，
// 否则去它的主页。两层共用的页面（审批 / 文献 / 协作消息 / 广场 / 项目管理）还可以选回「全部」
type Crumb = { label: string; to: string | null; tint?: string; pick?: ScopeKind }
const picker = ref<ScopeKind | null>(null)
const menuLeft = ref(8)
const dualLayer = computed(() => Array.isArray(route?.meta?.layer))
const menuLabel = computed(() => (picker.value ? LAYER_LABEL[picker.value] : ''))
const menuLabelText = (kind: ScopeKind): string => LAYER_LABEL[kind]
// 面包屑：到当前页的完整路径；课题组、项目这两级带下拉，其余前面每一级都能点回去
const crumbs = computed<Crumb[]>(() => [
  ...trail.value.nodes.map((node, index): Crumb => ({
    label: node.label,
    to: node.to,
    tint: node.tint || undefined,
    pick: index > 0 ? (node.layer as ScopeKind) : undefined
  })),
  ...trail.value.pages
])

function togglePicker(kind: ScopeKind, event: MouseEvent): void {
  const button = event.currentTarget as HTMLElement | null
  const bar = button?.closest('.topbar')?.getBoundingClientRect()
  menuLeft.value = button && bar ? button.getBoundingClientRect().left - bar.left : 8
  picker.value = picker.value === kind ? null : kind
}
const options = computed(() => {
  if (picker.value === 'team') {
    return [
      {
        key: 'team',
        label: '',
        items: scopeStore.teams.map((item) => ({
          id: item.id,
          name: item.name,
          tint: TINTS[item.tint].dot
        }))
      }
    ]
  }
  return scopeStore.teams.map((team) => ({
    key: team.id,
    label: team.name,
    items: scopeStore.projectsOf(team.id).map((item) => ({
      id: item.id,
      name: item.name,
      tint: TINTS[item.tint].dot
    }))
  }))
})
const currentPickId = computed(() => {
  const node = trail.value.nodes[trail.value.nodes.length - 1]
  return picker.value && node.layer === picker.value ? node.key.replace(/^\D+-/, '') : ''
})
/** 换作用域时带不走的参数：它们指向的是上一个课题组 / 项目里的某一条 */
const LEFT_BEHIND = new Set([
  'taskId',
  'comments',
  'meetingId',
  'id',
  'milestoneId',
  'conversation',
  'peer'
])
function pick(kind: ScopeKind, id: string | null): void {
  picker.value = null
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(route?.query ?? {})) {
    if (typeof value === 'string' && !LEFT_BEHIND.has(key)) query[key] = value
  }
  delete query.projectId
  if (kind === 'team') delete query.teamId
  if (id === null) {
    void router.push({ path: route?.path ?? '/home', query })
  } else if (route?.meta?.scope !== kind) {
    void router.push(kind === 'team' ? `/teams/${id}` : `/projects/${id}`)
  } else {
    query[kind === 'team' ? 'teamId' : 'projectId'] = id
    void router.push({ path: route?.path ?? '/home', query })
  }
}

// ---------------------------------------------------------------- 搜索跳转
const jump = ref('')
const jumpOpen = ref(false)
const entries = computed(() => {
  // 当前页有作用域就用它，没有就沿用它上次在这一层选的，再没有就不带（页面里再选）
  const base = {
    projectId: projectId.value || scopeStore.last.project || null,
    teamId: teamId.value || team.value?.id || scopeStore.last.team || null
  }
  const list: { title: string; to: string; icon: string; scope: string }[] = []
  for (const layer of ['me', 'team', 'project'] as const) {
    for (const group of LAYER_NAV[layer]) {
      for (const item of group.items) {
        list.push({
          title: item.title,
          to: scopedPath(item.path, item.scope, item.query, base),
          icon: item.icon,
          scope: LAYER_LABEL[layer]
        })
      }
    }
  }
  for (const item of scopeStore.teams) {
    list.push({
      title: item.name,
      to: `/teams/${item.id}`,
      icon: 'LayoutDashboard',
      scope: '课题组'
    })
  }
  for (const item of scopeStore.projects) {
    list.push({ title: item.name, to: `/projects/${item.id}`, icon: 'FolderKanban', scope: '项目' })
  }
  return list
})
const jumpMatches = computed(() => {
  const q = jump.value.trim()
  if (!q) return []
  return entries.value.filter((item) => item.title.includes(q)).slice(0, 6)
})
function go(to: string): void {
  jump.value = ''
  jumpOpen.value = false
  picker.value = null
  void router.push(to)
}
// 失焦稍后再收起，保证列表项的 click（含键盘触发）先落到
function onJumpBlur(): void {
  setTimeout(() => {
    jumpOpen.value = false
  }, 140)
}
function onJumpKey(event: KeyboardEvent): void {
  if (event.key === 'Enter' && jumpMatches.value[0]) go(jumpMatches.value[0].to)
  if (event.key === 'Escape') jumpOpen.value = false
}

// ---------------------------------------------------------------- 角标（30s 轮询 + 实时事件兜底刷新）
const POLL_INTERVAL_MS = 30_000
const unreadCount = ref(0)
const messageUnread = ref(0)
const friendPending = ref(0)
const recentList = ref<NotificationItem[]>([])
let pollTimer: ReturnType<typeof setInterval> | null = null

async function pollUnread(): Promise<void> {
  try {
    unreadCount.value = (await notificationsApi.fetchUnreadCount()).count
  } catch {
    // 轮询失败静默处理，不打扰用户
  }
}
async function pollFriendPending(): Promise<void> {
  try {
    friendPending.value = (await friendsApi.fetchFriendRequests()).incoming.length
  } catch {
    // 静默
  }
}
async function pollMessageUnread(): Promise<void> {
  try {
    const list = await conversationsApi.fetchUnread()
    messageUnread.value = list.reduce((sum, item) => sum + item.unreadCount, 0)
  } catch {
    // 静默
  }
}
async function loadRecent(): Promise<void> {
  try {
    recentList.value = (await notificationsApi.fetchNotifications({ page: 1, size: 5 })).list
  } catch {
    // 提示由拦截器统一处理
  }
}
function pollBadges(): void {
  if (!userStore.token) return
  // 三项各自容错：任一失败不影响其余角标
  void pollUnread()
  void pollFriendPending()
  void pollMessageUnread()
}
onMounted(() => {
  pollBadges()
  pollTimer = setInterval(pollBadges, POLL_INTERVAL_MS)
  document.addEventListener('pointerdown', onDocPointerDown)
  document.addEventListener('keydown', onDocKey)
})
onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer)
  document.removeEventListener('pointerdown', onDocPointerDown)
  document.removeEventListener('keydown', onDocKey)
})

// 通知到达：未读数 +1，并把最近列表重拉
useRealtime(RT_EVENT.NOTIFICATION_NEW, () => {
  unreadCount.value += 1
  void loadRecent()
})
// 消息到达：自己的消息不计未读（后端在 payload 里带 unreadIncrement）
useRealtime(RT_EVENT.MESSAGE_NEW, (payload) => {
  const data = payload as { unreadIncrement?: number } | null
  const increment = data?.unreadIncrement ?? 0
  if (increment > 0) messageUnread.value += increment
})
// 会话在别处被读了：重拉一次未读汇总
useRealtime(RT_EVENT.CONVERSATION_READ, () => void pollMessageUnread())

// ---------------------------------------------------------------- 通知面板
const root = ref<HTMLElement | null>(null)
const noticeOpen = ref(false)
function toggleNotice(): void {
  noticeOpen.value = !noticeOpen.value
  if (noticeOpen.value) void loadRecent()
}
function onDocPointerDown(event: PointerEvent): void {
  if (!root.value || root.value.contains(event.target as Node)) return
  noticeOpen.value = false
  picker.value = null
}
function onDocKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  noticeOpen.value = false
  picker.value = null
}
function refTarget(item: NotificationItem): string {
  // 已知来源跳对应页面；community_post 跳社区帖，friendship 跳好友页
  if (item.refType === 'community_post') {
    // 「有人申请加入」直达该帖的申请管理页签，其余社区通知进详情
    const tab = item.type === 'team_apply' ? '?tab=applications' : ''
    return `/community/${item.refId}${tab}`
  }
  if (item.refType === 'meeting') return `/meetings?meetingId=${encodeURIComponent(item.refId)}`
  // 会话类通知 → 私信页
  if (item.refType === 'conversation') return '/chat'
  // 「申请」类落到「收到的申请」页签，「通过」类落到「好友」页签
  if (item.refType === 'friendship') {
    return item.type === 'friend_request' ? '/friends?tab=requests' : '/friends?tab=friends'
  }
  return ''
}
async function openNotice(item: NotificationItem): Promise<void> {
  if (!item.isRead) {
    try {
      await notificationsApi.markNotificationRead(item.id)
    } catch {
      return
    }
    item.isRead = 1
    unreadCount.value = Math.max(0, unreadCount.value - 1)
  }
  noticeOpen.value = false
  const target = refTarget(item)
  if (target) void router.push(target)
}

const badge = (count: number): string => (count > 99 ? '99+' : String(count))
</script>

<template>
  <header ref="root" class="topbar gx-panel">
    <button type="button" class="top-back" title="返回" aria-label="返回" @click="goBack">
      <ArrowLeft :size="17" aria-hidden="true" />
    </button>

    <nav class="crumbs" aria-label="所在位置">
      <template v-for="(crumb, index) in crumbs" :key="index">
        <ChevronRight v-if="index" :size="13" class="crumb-sep" aria-hidden="true" />
        <!-- 课题组 / 项目：名字去它的主页，右侧的箭头换一个 -->
        <span
          v-if="crumb.pick"
          class="crumb is-pick"
          :class="{ 'is-current': !crumb.to, 'is-open': picker === crumb.pick }"
        >
          <a v-if="crumb.to" class="crumb-go" :href="crumb.to" @click.prevent="go(crumb.to)">
            <i
              v-if="crumb.tint"
              class="crumb-dot"
              :style="{ background: crumb.tint }"
              aria-hidden="true"
            ></i>
            <span>{{ crumb.label }}</span>
          </a>
          <span v-else class="crumb-go">
            <span>{{ crumb.label }}</span>
          </span>
          <button
            type="button"
            class="crumb-more"
            :title="`切换${menuLabelText(crumb.pick)}`"
            :aria-label="`切换${menuLabelText(crumb.pick)}`"
            :aria-expanded="picker === crumb.pick"
            @click="togglePicker(crumb.pick, $event)"
          >
            <ChevronDown :size="13" aria-hidden="true" />
          </button>
        </span>
        <a v-else-if="crumb.to" class="crumb" :href="crumb.to" @click.prevent="go(crumb.to)">
          <i
            v-if="crumb.tint"
            class="crumb-dot"
            :style="{ background: crumb.tint }"
            aria-hidden="true"
          ></i>
          <span>{{ crumb.label }}</span>
        </a>
        <span v-else class="crumb is-current" aria-current="page">
          <i
            v-if="crumb.tint"
            class="crumb-dot"
            :style="{ background: crumb.tint }"
            aria-hidden="true"
          ></i>
          <span>{{ crumb.label }}</span>
        </span>
      </template>
    </nav>

    <!-- 切换课题组 / 项目的下拉：压在顶栏下面 -->
    <section
      v-if="picker"
      class="crumb-menu gx-panel gx-panel--strong"
      :style="{ left: `${menuLeft}px` }"
      :aria-label="`切换${menuLabel}`"
    >
      <button
        v-if="dualLayer"
        type="button"
        class="crumb-opt"
        :class="{ 'is-on': !currentPickId }"
        @click="pick(picker, null)"
      >
        全部{{ menuLabel }}
      </button>
      <div v-for="group in options" :key="group.key" class="crumb-group">
        <p v-if="group.label" class="crumb-group-label">{{ group.label }}</p>
        <button
          v-for="item in group.items"
          :key="item.id"
          type="button"
          class="crumb-opt"
          :class="{ 'is-on': item.id === currentPickId }"
          @click="pick(picker, item.id)"
        >
          <i class="crumb-dot" :style="{ background: item.tint }" aria-hidden="true"></i>
          <span>{{ item.name }}</span>
        </button>
      </div>
    </section>

    <div class="jump" :class="{ 'is-open': jumpOpen && jumpMatches.length }">
      <component :is="ICONS.Search" :size="16" class="jump-icon" aria-hidden="true" />
      <input
        v-model="jump"
        type="search"
        placeholder="搜索功能、课题组、项目"
        aria-label="搜索功能、课题组、项目"
        @focus="jumpOpen = true"
        @blur="onJumpBlur"
        @keydown="onJumpKey"
        @input="jumpOpen = true"
      />
      <!-- 下拉层会压在花体字上，用更实的一档玻璃保证可读 -->
      <ul v-if="jumpOpen && jumpMatches.length" class="jump-list gx-panel gx-panel--strong">
        <!-- 同一个功能可能在两层各有一个入口（如审批），键用序号 -->
        <li v-for="(item, index) in jumpMatches" :key="index">
          <button type="button" @click="go(item.to)">
            <component :is="ICONS[item.icon]" :size="15" aria-hidden="true" />
            <span>{{ item.title }}</span>
            <em>{{ item.scope }}</em>
          </button>
        </li>
      </ul>
    </div>

    <nav class="top-links" aria-label="消息入口">
      <router-link class="top-link" to="/chat" title="私信聊天">
        <MessageCircle :size="17" aria-hidden="true" />
        <span>私信</span>
        <i v-if="messageUnread" class="top-badge gx-num">{{ badge(messageUnread) }}</i>
      </router-link>
      <button
        type="button"
        class="top-link"
        title="通知"
        :aria-expanded="noticeOpen"
        @click="toggleNotice"
      >
        <Bell :size="17" aria-hidden="true" />
        <span>通知</span>
        <i v-if="unreadCount" class="top-badge gx-num">{{ badge(unreadCount) }}</i>
      </button>
      <router-link class="top-link" to="/friends?tab=requests" title="好友">
        <Heart :size="17" aria-hidden="true" />
        <span>好友</span>
        <i v-if="friendPending" class="top-badge gx-num">{{ badge(friendPending) }}</i>
      </router-link>
    </nav>

    <section v-if="noticeOpen" class="notice gx-panel gx-panel--strong" aria-label="最近通知">
      <header class="notice-head">
        <b>通知</b>
        <router-link class="panel-more" to="/notifications" @click="noticeOpen = false">
          全部通知
        </router-link>
      </header>
      <p v-if="recentList.length === 0" class="is-empty">暂无通知</p>
      <ul v-else class="notice-list">
        <li v-for="item in recentList" :key="item.id">
          <button
            type="button"
            class="notice-item"
            :class="{ 'is-unread': !item.isRead }"
            @click="openNotice(item)"
          >
            <i class="notice-dot" aria-hidden="true"></i>
            <span class="notice-body">
              <b>{{ item.title }}</b>
              <em>{{ item.createdAt }}</em>
            </span>
          </button>
        </li>
      </ul>
    </section>
  </header>
</template>
