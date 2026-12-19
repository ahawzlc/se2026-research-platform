<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { UserPlus, Users } from '@lucide/vue'
import { conversationsApi, friendsApi } from '@/api'
import type { FriendItem, FriendRequestItem } from '@/api/friends'
import PageHead from '@/shell/PageHead.vue'
import EmptyState from '@/shell/EmptyState.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import { useUserStore } from '@/store/user'

/**
 * 好友页（线③ 卡 E-3）。
 *
 * 两个页签：
 *   - 好友：已互为好友的用户，可发私信 / 移除；
 *   - 申请：收到的申请（可接受 / 拒绝）与我发出的申请（可撤回）。
 *
 * 「添加好友」在页面头，弹窗里输入对方 UID 即可发起申请。
 *
 * ## 从通知跳转（评审意见 E3）
 *
 * 铃铛点「好友申请」通知要落到「申请」页签，
 * 所以挂载时要读 `route.query.tab`（铃铛跳的是 `/friends?tab=requests`）。
 */
const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

type TabName = 'friends' | 'requests'

const activeTab = ref<TabName>('friends')

const friends = ref<FriendItem[]>([])
const incoming = ref<FriendRequestItem[]>([])
const outgoing = ref<FriendRequestItem[]>([])
const loading = ref(false)

// ---------------------------------------------------------------- 加好友

const addVisible = ref(false)
const addUid = ref('')
const adding = ref(false)

function openAdd(): void {
  addVisible.value = true
}

async function handleAddFriend(): Promise<void> {
  const uid = addUid.value.trim()
  if (!uid) {
    ElMessage.warning('请输入对方的 UID')
    return
  }
  adding.value = true
  try {
    await friendsApi.createFriendRequest(uid)
    ElMessage.success('好友申请已发送')
    addUid.value = ''
    addVisible.value = false
    await loadRequests()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    adding.value = false
  }
}

// ---------------------------------------------------------------- 申请处理

const actionLoading = ref('')

/**
 * 展示用的称呼：昵称优先，为空则退到 UID。
 *
 * 后端在他人视角**不返回登录名**（评审意见 C2②），
 * 所以这里不能再用 `nickname || username`。
 */
function displayName(item: { nickname: string; publicUid: string }): string {
  return item.nickname || item.publicUid || '未命名用户'
}

async function handleAccept(item: FriendRequestItem): Promise<void> {
  actionLoading.value = item.requestId
  try {
    await friendsApi.acceptFriendRequest(item.requestId)
    ElMessage.success(`已与 ${displayName(item)} 成为好友`)
    await loadAll()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    actionLoading.value = ''
  }
}

async function handleReject(item: FriendRequestItem): Promise<void> {
  actionLoading.value = item.requestId
  try {
    await friendsApi.rejectFriendRequest(item.requestId)
    ElMessage.success('已拒绝该申请')
    await loadRequests()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    actionLoading.value = ''
  }
}

// ---------------------------------------------------------------- 好友操作

async function handleRemove(item: FriendItem): Promise<void> {
  // 删除好友不可撤销：二次确认（评审意见 E4）
  try {
    await ElMessageBox.confirm(
      `确定删除好友「${displayName(item)}」吗？删除后对方也会从你的好友列表消失，且需要重新发起申请才能恢复。`,
      '删除好友',
      {
        type: 'warning',
        confirmButtonText: '删除',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return // 用户取消
  }

  actionLoading.value = item.id
  try {
    await friendsApi.removeFriend(item.id)
    ElMessage.success('已删除好友')
    await loadFriends()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    actionLoading.value = ''
  }
}

/** 撤回我发出的申请（评审意见 E4） */
async function handleWithdraw(item: FriendRequestItem): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `确定撤回发给「${displayName(item)}」的好友申请吗？撤回后可以随时重新申请。`,
      '撤回申请',
      {
        type: 'warning',
        confirmButtonText: '撤回',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return // 用户取消
  }

  actionLoading.value = item.requestId
  try {
    await friendsApi.withdrawFriendRequest(item.requestId)
    ElMessage.success('已撤回申请')
    await loadRequests()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    actionLoading.value = ''
  }
}

async function handleChat(item: FriendItem): Promise<void> {
  actionLoading.value = item.id
  try {
    const conv = await conversationsApi.openPrivateConversationByUid(item.publicUid)
    await router.push({ path: '/messages', query: { conversation: conv.id } })
  } catch {
    // 提示由拦截器统一处理
  } finally {
    actionLoading.value = ''
  }
}

function openProfile(item: { id: string }): void {
  void router.push({ path: `/profile/${item.id}` })
}

// ---------------------------------------------------------------- 加载

async function loadFriends(): Promise<void> {
  const result = await friendsApi.fetchFriends()
  friends.value = result.list
}

async function loadRequests(): Promise<void> {
  const result = await friendsApi.fetchFriendRequests()
  incoming.value = result.incoming
  outgoing.value = result.outgoing
}

async function loadAll(): Promise<void> {
  loading.value = true
  try {
    await Promise.all([loadFriends(), loadRequests()])
  } finally {
    loading.value = false
  }
}

onMounted(loadAll)

/**
 * 从 URL 读初始页签（评审意见 E3）。
 *
 * 铃铛点「好友申请」通知跳的是 `/friends?tab=requests`，
 * 若不读这个 query，用户会落在默认的「好友」页签，还得自己点一次。
 * 旧链接里的 `tab=outgoing` 并入「申请」页签展示。
 */
function syncTabFromQuery(): void {
  const tab = route.query.tab
  if (tab === 'friends' || tab === 'requests') {
    activeTab.value = tab
  } else if (tab === 'outgoing') {
    activeTab.value = 'requests'
  }
}

watch(() => route.query.tab, syncTabFromQuery, { immediate: true })

/** 页签写回地址栏：分享出去的链接停在同一个页签 */
function switchTab(tab: TabName): void {
  activeTab.value = tab
  void router.replace({ query: { ...route.query, tab } })
}

/** 待处理申请数（给页签角标） */
const pendingCount = computed(() => incoming.value.length)
</script>

<template>
  <div class="pg friends-page">
    <PageHead>
      <template #actions>
        <el-button type="primary" @click="openAdd">添加好友</el-button>
      </template>
    </PageHead>

    <!-- 页签：两颗胶囊，申请带待处理数 -->
    <div class="pg-toolbar">
      <button
        type="button"
        class="tab-chip"
        :class="{ 'is-on': activeTab === 'friends' }"
        @click="switchTab('friends')"
      >
        好友
        <em v-if="friends.length > 0" class="gx-num">{{ friends.length }}</em>
      </button>
      <button
        type="button"
        class="tab-chip"
        :class="{ 'is-on': activeTab === 'requests' }"
        @click="switchTab('requests')"
      >
        申请
        <span v-if="pendingCount > 0" class="gx-chip gx-chip--coral">{{ pendingCount }}</span>
      </button>
    </div>

    <section class="panel gx-panel">
      <div v-if="loading" class="pg-skeleton" aria-label="正在加载好友">
        <i v-for="n in 4" :key="n"></i>
      </div>

      <!-- 好友 -->
      <template v-else-if="activeTab === 'friends'">
        <EmptyState
          v-if="friends.length === 0"
          :icon="Users"
          tint="coral"
          title="还没有好友，去加一个吧"
        >
          <el-button type="primary" @click="openAdd">添加好友</el-button>
        </EmptyState>
        <TransitionGroup v-else name="list" tag="ul" class="friend-list list">
          <li v-for="item in friends" :key="item.id" class="row friend-row">
            <UserAvatar
              :src="item.avatar"
              :nickname="item.nickname"
              :public-uid="item.publicUid"
              :size="40"
              :user-id="item.id"
            />
            <button type="button" class="row-body friend-body" @click="openProfile(item)">
              <b>{{ displayName(item) }}</b>
              <span>
                @{{ item.publicUid }}
                <template v-if="item.bio">· {{ item.bio }}</template>
              </span>
            </button>
            <el-button
              type="primary"
              size="small"
              :loading="actionLoading === item.id"
              @click="handleChat(item)"
            >
              私信
            </el-button>
            <el-button
              size="small"
              :loading="actionLoading === item.id"
              @click="handleRemove(item)"
            >
              移除
            </el-button>
          </li>
        </TransitionGroup>
      </template>

      <!-- 申请：收到的在上面，发出的在下面 -->
      <template v-else>
        <EmptyState
          v-if="incoming.length === 0 && outgoing.length === 0"
          :icon="UserPlus"
          tint="amber"
          title="没有待处理的申请"
        >
          <el-button type="primary" @click="openAdd">添加好友</el-button>
        </EmptyState>
        <template v-else>
          <div v-if="incoming.length === 0" class="is-empty">没有待处理的申请</div>
          <TransitionGroup v-else name="list" tag="ul" class="request-list list">
            <li v-for="item in incoming" :key="item.requestId" class="row request-row">
              <UserAvatar
                :src="item.avatar"
                :nickname="item.nickname"
                :public-uid="item.publicUid"
                :size="36"
                :user-id="item.id"
              />
              <button type="button" class="row-body friend-body" @click="openProfile(item)">
                <b>{{ displayName(item) }}</b>
                <span>@{{ item.publicUid }} · {{ item.createdAt }}</span>
              </button>
              <el-button
                type="primary"
                size="small"
                :loading="actionLoading === item.requestId"
                @click="handleAccept(item)"
              >
                接受
              </el-button>
              <el-button
                size="small"
                :loading="actionLoading === item.requestId"
                @click="handleReject(item)"
              >
                拒绝
              </el-button>
            </li>
          </TransitionGroup>

          <template v-if="outgoing.length > 0">
            <div class="out-head">我发出的申请</div>
            <TransitionGroup name="list" tag="ul" class="request-list list">
              <li v-for="item in outgoing" :key="item.requestId" class="row request-row">
                <UserAvatar
                  :src="item.avatar"
                  :nickname="item.nickname"
                  :public-uid="item.publicUid"
                  :size="36"
                  :user-id="item.id"
                />
                <button type="button" class="row-body friend-body" @click="openProfile(item)">
                  <b>{{ displayName(item) }}</b>
                  <span>@{{ item.publicUid }} · {{ item.createdAt }} · 等待对方处理</span>
                </button>
                <el-button
                  size="small"
                  :loading="actionLoading === item.requestId"
                  @click="handleWithdraw(item)"
                >
                  撤回
                </el-button>
              </li>
            </TransitionGroup>
          </template>
        </template>
      </template>
    </section>

    <!-- 添加好友：按 UID 找人 -->
    <el-dialog v-model="addVisible" title="添加好友" width="440px">
      <el-form @submit.prevent>
        <el-form-item label="对方 UID">
          <el-input
            v-model="addUid"
            placeholder="如 U0000000123"
            clearable
            @keyup.enter="handleAddFriend"
          />
        </el-form-item>
      </el-form>
      <p class="add-hint">
        UID 在对方的个人主页上可以看到。我的 UID：
        <code>{{ userStore.userInfo?.publicUid || '未分配' }}</code>
      </p>
      <template #footer>
        <el-button @click="addVisible = false">取消</el-button>
        <el-button type="primary" :loading="adding" @click="handleAddFriend">加好友</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.friends-page {
  max-width: 860px;
}

/* ---- 页签胶囊 ---- */
.tab-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: rgb(255 255 255 / 46%);
  box-shadow:
    0 1px 0 rgb(255 255 255 / 90%) inset,
    0 0 0 1px rgb(255 255 255 / 70%);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  color: var(--gx-ink-2);
  cursor: pointer;
  transition:
    background-color 160ms ease,
    box-shadow 160ms ease,
    color 160ms ease;
}
.tab-chip em {
  font-style: normal;
  font-size: 12.5px;
  color: var(--gx-ink-3);
}
.tab-chip .gx-chip {
  height: 20px;
  padding: 0 8px;
  font-size: 11.5px;
}
.tab-chip.is-on {
  background: rgb(37 99 235 / 10%);
  box-shadow: inset 0 0 0 1.5px var(--gx-cobalt);
  color: var(--gx-ink);
}
.tab-chip.is-on em {
  color: var(--gx-ink-2);
}

/* ---- 列表行 ---- */
.friend-list,
.request-list {
  position: relative;
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.friend-row,
.request-row {
  border-bottom: 1px solid rgb(95 106 142 / 12%);
  border-radius: 0;
}
.friend-list .friend-row:last-child,
.request-list .request-row:last-child {
  border-bottom: none;
}
.friend-row .el-button + .el-button,
.request-row .el-button + .el-button {
  margin-left: 0;
}
.friend-body {
  flex: 1;
  min-width: 0;
  padding: 4px 6px;
  border: 0;
  border-radius: 10px;
  background: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 160ms ease;
}
.friend-body:hover {
  background: rgb(255 255 255 / 55%);
}
.out-head {
  margin: 14px 0 4px;
  padding-top: 12px;
  border-top: 1px dashed rgb(95 106 142 / 24%);
  font-size: 12.5px;
  font-weight: 700;
  color: var(--gx-ink-3);
}

/* ---- 添加好友弹窗 ---- */
.add-hint {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--gx-ink-3);
}
.add-hint code {
  padding: 1px 8px;
  border-radius: 7px;
  background: rgb(37 99 235 / 8%);
  font-family: var(--gx-font-display);
  font-weight: 700;
  letter-spacing: 0.05em;
  color: var(--gx-ink);
}

@media (max-width: 900px) {
  .friend-row,
  .request-row {
    flex-wrap: wrap;
  }
  .friend-body {
    flex-basis: calc(100% - 96px);
  }
}
</style>
