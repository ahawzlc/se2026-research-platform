<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { authApi, conversationsApi, friendsApi, notificationsApi } from '@/api'
import type { NotificationItem } from '@/api/notifications'
import ProfileSettingsDialog from '@/components/ProfileSettingsDialog.vue'
import { useUserStore } from '@/store/user'
import { useTeamStore } from '@/store/team'
import { DOMAIN_CONFIGS, DOMAIN_LIST, resolveActiveMenu } from './nav-config'
import type { AppDomain } from '@/router'
import { useRealtime } from '@/composables/useRealtime'
import { RT_EVENT } from '@/utils/realtime'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const teamStore = useTeamStore()

const ROLE_LABELS: Record<string, string> = {
  owner: '组长',
  admin: '管理员',
  member: '成员'
}

// token 持久化在 localStorage，userInfo 只在内存：刷新后凭 token 重新拉取；
// 失败（401）由 Axios 响应拦截器统一清态并跳登录，这里无需额外处理
onMounted(() => {
  if (userStore.token && !userStore.userInfo) {
    authApi
      .fetchMe()
      .then((info) => userStore.setUserInfo(info))
      .catch(() => {})
  }
  void teamStore.loadTeams()
  // 顶栏角标（Issue #60 U-1）：通知 / 好友申请 / 消息未读 30s 轮询
  // 卡 W-2：WS 连上后角标实时刷新，轮询降级为断线兜底
  void pollBadges()
  pollTimer = setInterval(() => {
    void pollBadges()
  }, POLL_INTERVAL_MS)
})

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer)
})

// ---------------------------------------------------------------- 顶栏角标轮询
const POLL_INTERVAL_MS = 30_000
const unreadCount = ref(0)
const recentList = ref<NotificationItem[]>([])
const friendPendingCount = ref(0)
const messageUnreadCount = ref(0)
let pollTimer: ReturnType<typeof setInterval> | null = null

async function pollBadges(): Promise<void> {
  if (!userStore.token) return
  // 三项各自容错：任一失败不影响其余角标
  void pollUnread()
  void pollFriendPending()
  void pollMessageUnread()
}

async function pollUnread(): Promise<void> {
  try {
    const data = await notificationsApi.fetchUnreadCount()
    unreadCount.value = data.count
  } catch {
    // 轮询失败静默处理，不打扰用户
  }
}

async function pollFriendPending(): Promise<void> {
  try {
    const data = await friendsApi.fetchFriendRequests()
    friendPendingCount.value = data.incoming.length
  } catch {
    // 静默
  }
}

async function pollMessageUnread(): Promise<void> {
  try {
    const data = await conversationsApi.fetchUnread()
    messageUnreadCount.value = data.reduce((sum, item) => sum + item.unreadCount, 0)
  } catch {
    // 静默
  }
}

async function loadRecent(): Promise<void> {
  try {
    const data = await notificationsApi.fetchNotifications({ page: 1, size: 5 })
    recentList.value = data.list
  } catch {
    // 提示由拦截器统一处理
  }
}

// ---------------------------------------------------------------- 实时通道（卡 W-2）

/**
 * 通知到达：铃铛未读数 +1，并把新通知塞进最近列表顶部。
 *
 * 走的是线① W-1 的 `notification:new` 事件——通知推给个人房间，
 * 这里不需要额外订阅会话房间。
 */
useRealtime(RT_EVENT.NOTIFICATION_NEW, () => {
  unreadCount.value += 1
  void loadRecent()
})

/**
 * 消息到达：顶栏消息角标 +1。
 *
 * 自己的消息不计未读（后端在 payload 里带 unreadIncrement）。
 */
useRealtime(RT_EVENT.MESSAGE_NEW, (payload) => {
  const data = payload as { unreadIncrement?: number } | null
  const increment = data?.unreadIncrement ?? 0
  if (increment > 0) {
    messageUnreadCount.value += increment
  }
})

/**
 * 会话已读：别的标签页 / 入口读了会话，顶栏角标同步归零。
 *
 * 直接按会话 id 扣减——不知道之前有多少，只能按「该会话的未读数归零」处理，
 * 这里改为重新拉一次未读汇总（一次轻量请求，比维护增量状态可靠）。
 */
useRealtime(RT_EVENT.CONVERSATION_READ, () => {
  void pollMessageUnread()
})

function refTarget(item: NotificationItem): string {
  // 已知来源跳对应页面；community_post 跳社区帖，friendship 跳好友页
  if (item.refType === 'community_post') {
    // 「有人申请加入」直达该帖的申请管理页签，其余社区通知进详情
    const tab = item.type === 'team_apply' ? '?tab=applications' : ''
    return `/community/${item.refId}${tab}`
  }
  if (item.refType === 'meeting') return `/meetings?meetingId=${encodeURIComponent(item.refId)}`
  // 会话类通知 → 私信页（Issue #68 C-1 私信已独立成 /chat）
  if (item.refType === 'conversation') return '/chat'
  // 好友通知 → 好友页（线③ 卡 E-3）
  // 「申请」类落到「收到的申请」页签，「通过」类落到「好友」页签
  if (item.refType === 'friendship') {
    return item.type === 'friend_request' ? '/friends?tab=requests' : '/friends?tab=friends'
  }
  return ''
}

async function handleNoticeClick(item: NotificationItem): Promise<void> {
  if (!item.isRead) {
    try {
      await notificationsApi.markNotificationRead(item.id)
    } catch {
      return
    }
    item.isRead = 1
    unreadCount.value = Math.max(0, unreadCount.value - 1)
  }
  const target = refTarget(item)
  if (target) void router.push(target)
}

function goAllNotifications(): void {
  void router.push('/notifications')
}

function goFriendRequests(): void {
  void router.push('/friends?tab=requests')
}

// ---------------------------------------------------------------- 双大类导航
/** 当前大类：路由自带 domain 时跟随；通用个人页（通知/主页）保持上一次选择 */
const activeDomain = ref<AppDomain>((route.meta.domain as AppDomain | undefined) ?? 'workspace')

watch(
  () => route.meta.domain,
  (domain) => {
    if (domain) activeDomain.value = domain
  }
)

/** 顶部切换大类：跳到该大类的默认页（侧栏菜单随之切换） */
function handleDomainChange(domain: AppDomain): void {
  void router.push(DOMAIN_CONFIGS[domain].defaultPath)
}

// 子页面（如 /community/12）让所属菜单项保持高亮
const activeMenu = computed(() => resolveActiveMenu(route.path, activeDomain.value))
const pageTitle = computed(() => route.meta.title ?? '')
const displayName = computed(() => userStore.userInfo?.nickname || '未登录')

function handleTeamChange(id: string): void {
  teamStore.setCurrentTeamId(id)
}

function handleCommand(command: string): void {
  if (command === 'logout') {
    userStore.reset()
    teamStore.reset()
    void router.replace({ name: 'login' })
  } else if (command === 'settings') {
    settingsVisible.value = true
  } else if (command === 'profile') {
    void router.push('/profile')
  }
}

/** 个人设置弹窗（卡 A-补1 资料 / A-补2 改密） */
const settingsVisible = ref(false)
</script>

<template>
  <el-container
    class="app-layout"
    :class="{ 'participation-layout': route.name === 'contribution' }"
  >
    <el-aside width="var(--app-aside-width)" class="app-aside">
      <div class="app-brand">科研协作平台</div>
      <el-menu :default-active="activeMenu" router class="app-menu">
        <el-menu-item-group
          v-for="group in DOMAIN_CONFIGS[activeDomain].groups"
          :key="group.label"
          :title="group.label"
        >
          <el-menu-item v-for="item in group.items" :key="item.path" :index="item.path">
            {{ item.title }}
          </el-menu-item>
        </el-menu-item-group>
      </el-menu>
    </el-aside>

    <el-container>
      <el-header class="app-header">
        <div class="app-header-left">
          <el-radio-group
            :model-value="activeDomain"
            size="small"
            @change="(v: string | number | boolean) => handleDomainChange(v as AppDomain)"
          >
            <el-radio-button v-for="d in DOMAIN_LIST" :key="d.key" :value="d.key">
              {{ d.label }}
            </el-radio-button>
          </el-radio-group>
          <el-select
            v-if="teamStore.teams.length > 0"
            :model-value="teamStore.currentTeamId || 'all'"
            class="team-switcher"
            size="small"
            @change="
              (v: string | number | boolean | undefined) =>
                handleTeamChange(v === 'all' ? '' : String(v ?? ''))
            "
          >
            <el-option label="全部课题组" value="all" />
            <el-option
              v-for="team in teamStore.teams"
              :key="team.id"
              :label="`${team.name}（${ROLE_LABELS[team.role] ?? team.role}）`"
              :value="team.id"
            />
          </el-select>
        </div>

        <div class="app-header-right">
          <span class="app-header-title">{{ pageTitle }}</span>

          <!-- 消息未读角标：私信独立成 /chat（Issue #68 C-1）后指向 /chat -->
          <el-badge
            :value="messageUnreadCount"
            :hidden="messageUnreadCount === 0"
            :max="99"
            class="bell-badge"
          >
            <span class="bell-icon" title="私信聊天" @click="router.push('/chat')">💬</span>
          </el-badge>

          <!-- 好友入口从侧边栏移到顶栏（Issue #60）：角标为待处理申请数 -->
          <el-badge
            :value="friendPendingCount"
            :hidden="friendPendingCount === 0"
            :max="99"
            class="bell-badge"
          >
            <span class="bell-icon" title="好友" @click="goFriendRequests">👥</span>
          </el-badge>

          <el-popover placement="bottom-end" :width="360" trigger="click" @show="loadRecent">
            <template #reference>
              <el-badge
                :value="unreadCount"
                :hidden="unreadCount === 0"
                :max="99"
                class="bell-badge"
              >
                <span class="bell-icon">🔔</span>
              </el-badge>
            </template>
            <div class="bell-panel">
              <div class="bell-panel-head">
                <span>通知</span>
                <el-button link type="primary" size="small" @click="goAllNotifications">
                  查看全部
                </el-button>
              </div>
              <div v-if="recentList.length === 0" class="bell-empty">暂无通知</div>
              <div
                v-for="item in recentList"
                :key="item.id"
                class="bell-item"
                :class="{ 'is-unread': !item.isRead }"
                @click="handleNoticeClick(item)"
              >
                <div class="bell-item-title">{{ item.title }}</div>
                <div class="bell-item-time">{{ item.createdAt }}</div>
              </div>
            </div>
          </el-popover>
          <el-dropdown @command="handleCommand">
            <span class="app-user">{{ displayName }}</span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="profile">个人主页</el-dropdown-item>
                <el-dropdown-item command="settings">个人设置</el-dropdown-item>
                <el-dropdown-item command="logout" divided>退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </el-header>

      <el-main class="app-main">
        <router-view />
      </el-main>
    </el-container>

    <!-- 个人设置（资料/改密），全局入口挂在顶栏用户下拉 -->
    <ProfileSettingsDialog v-model="settingsVisible" />
  </el-container>
</template>

<style scoped>
.app-layout {
  height: 100%;
  min-width: 320px;
}

.app-aside {
  display: flex;
  flex-direction: column;
  background: var(--app-surface);
  border-right: 1px solid var(--app-border);
}

.app-brand {
  height: var(--app-header-height);
  display: flex;
  align-items: center;
  padding: 0 20px;
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.01em;
  color: var(--app-text);
  border-bottom: 1px solid var(--app-border);
}

.app-menu {
  flex: 1;
  border-right: none;
  background: transparent;
}

.app-menu :deep(.el-menu-item-group__title) {
  padding: 18px 18px 7px;
  color: var(--app-text-subtle);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.app-menu :deep(.el-menu-item) {
  width: calc(100% - 20px);
  height: 42px;
  margin: 2px 10px;
  padding: 0 12px !important;
  border-radius: var(--app-radius-sm);
  color: var(--app-text-secondary);
  transition:
    color 0.16s ease,
    background-color 0.16s ease;
}

.app-menu :deep(.el-menu-item:hover) {
  color: var(--app-primary);
  background: var(--app-surface-soft);
}

.app-menu :deep(.el-menu-item.is-active) {
  color: var(--app-primary);
  background: var(--app-primary-soft);
  font-weight: 600;
}

.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: var(--app-header-height);
  padding: 0 20px;
  background: var(--app-surface);
  border-bottom: 1px solid var(--app-border);
}

.app-header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.app-header :deep(.el-radio-group) {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: var(--app-radius-md);
  background: var(--app-surface-soft);
}

.app-header :deep(.el-radio-button__inner) {
  padding: 7px 12px;
  border: 0 !important;
  border-radius: var(--app-radius-sm) !important;
  background: transparent;
  box-shadow: none !important;
  color: var(--app-text-muted);
  font-size: 12px;
  transition:
    color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease;
}

.app-header :deep(.el-radio-button__original-radio:checked + .el-radio-button__inner) {
  background: var(--app-surface);
  box-shadow: 0 1px 3px rgb(15 23 42 / 12%) !important;
  color: var(--app-primary);
  font-weight: 600;
}

.team-switcher {
  width: 220px;
}

.app-header-title {
  font-size: 15px;
  color: var(--app-text);
  font-weight: 600;
}

.app-user {
  cursor: pointer;
  color: var(--app-text-secondary);
  outline: none;
}

.app-header-right {
  display: flex;
  align-items: center;
  gap: 16px;
}

.bell-icon {
  display: inline-flex;
  width: 34px;
  height: 34px;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
  border-radius: var(--app-radius-pill);
  transition: background-color 0.16s ease;
}

.bell-icon:hover {
  background: var(--app-surface-soft);
}

.bell-panel-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 4px;
  font-weight: 600;
  color: var(--app-text);
}

.bell-empty {
  padding: 12px 0;
  text-align: center;
  color: var(--app-text-muted);
  font-size: 13px;
}

.bell-item {
  padding: 8px 4px;
  border-bottom: 1px dashed #ebeef5;
  cursor: pointer;
}

.bell-item:hover {
  background: var(--app-surface-soft);
}

.is-unread .bell-item-title {
  font-weight: 600;
}

.bell-item-time {
  margin-top: 2px;
  font-size: 12px;
  color: var(--app-text-subtle);
}

.app-main {
  min-width: 0;
  padding: 24px;
  background: var(--app-bg);
  overflow-y: auto;
}

@media (max-width: 900px) {
  .app-aside {
    width: 190px !important;
  }

  .app-main {
    padding: 16px;
  }
}

@media (max-width: 640px) {
  .app-header {
    padding: 0 12px;
  }

  .app-header-left {
    gap: 6px;
  }

  .team-switcher {
    width: 150px;
  }

  .app-header-right {
    gap: 6px;
  }

  .app-header-title {
    display: none;
  }
}
@media (max-width: 720px) {
  .participation-layout {
    flex-direction: column;
  }
  .participation-layout .app-aside {
    width: 100%;
    border-right: 0;
    border-bottom: 1px solid var(--app-border);
  }
  .participation-layout .app-brand {
    height: 38px;
    padding: 0 12px;
  }
  .participation-layout .app-menu {
    display: flex;
    overflow-x: auto;
  }
  .participation-layout .app-menu :deep(.el-menu-item) {
    flex: none;
    height: 40px;
    padding: 0 12px;
  }
  .participation-layout .app-main {
    padding: 10px;
  }
}
</style>
