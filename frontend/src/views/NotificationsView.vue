<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { Component } from 'vue'
import { Bell, CalendarDays, Handshake, Heart, MessageCircle, Stamp } from '@lucide/vue'
import { notificationsApi } from '@/api'
import type { NotificationItem } from '@/api/notifications'
import type { TileTint } from '@/shell/nav'
import EmptyState from '@/shell/EmptyState.vue'
import IconTile from '@/components/glass/IconTile.vue'
import PageHead from '@/shell/PageHead.vue'

/**
 * 通知中心页（卡 G-1，线①）。
 * 点击通知：标记已读并按 refType 跳来源；线②③页面落地前未知来源只标已读不跳转。
 */
const router = useRouter()

const list = ref<NotificationItem[]>([])
const total = ref(0)
const page = ref(1)
const size = ref(20)
const unreadOnly = ref(false)
const loading = ref(false)
const readAllLoading = ref(false)

async function load() {
  loading.value = true
  try {
    const data = await notificationsApi.fetchNotifications({
      page: page.value,
      size: size.value,
      unreadOnly: unreadOnly.value
    })
    list.value = data.list
    total.value = data.total
  } catch {
    // 提示由拦截器统一处理
  } finally {
    loading.value = false
  }
}

/** 通知来源的图标底座：按 refType 上色 */
const REF_FACE: Record<string, { icon: Component; tint: TileTint }> = {
  community_post: { icon: Handshake, tint: 'coral' },
  meeting: { icon: CalendarDays, tint: 'amber' },
  conversation: { icon: MessageCircle, tint: 'violet' },
  approval: { icon: Stamp, tint: 'amber' },
  friendship: { icon: Heart, tint: 'coral' }
}
const FALLBACK_FACE = { icon: Bell, tint: 'amber' as TileTint }

function faceOf(item: NotificationItem): { icon: Component; tint: TileTint } {
  return REF_FACE[item.refType] ?? FALLBACK_FACE
}

function refTarget(item: NotificationItem): string {
  // 已知来源跳对应页面；community_post 跳社区帖，friendship 跳好友页
  if (item.refType === 'community_post') {
    // 「有人申请加入」直达该帖的申请管理页签，其余社区通知进详情
    const tab = item.type === 'team_apply' ? '?tab=applications' : ''
    return `/community/${item.refId}${tab}`
  }
  if (item.refType === 'meeting') return `/meetings?meetingId=${encodeURIComponent(item.refId)}`
  if (item.refType === 'conversation') return '/messages'
  // 审批通知 → 审批中心（线② 卡 A-4）：提交类落到审批人的「待我审批」，
  // 通过 / 驳回落到申请人的「我发起的」；id 打开审批单详情弹窗
  if (item.refType === 'approval') {
    const tab = item.type === 'approval_submitted' ? 'inbox' : 'outbox'
    return `/approvals?tab=${tab}&id=${encodeURIComponent(item.refId)}`
  }
  // 好友通知 → 好友页（线③ 卡 E-3，评审意见 E2）
  // 「申请」类落到「收到的申请」页签，「通过」类落到「好友」页签
  if (item.refType === 'friendship') {
    return item.type === 'friend_request' ? '/friends?tab=requests' : '/friends?tab=friends'
  }
  return ''
}

async function handleClick(item: NotificationItem) {
  if (!item.isRead) {
    try {
      await notificationsApi.markNotificationRead(item.id)
      item.isRead = 1
    } catch {
      return
    }
    // 「未读」筛选下，已读的行就地离场（160ms list 过渡），计数同步减一
    if (unreadOnly.value) {
      list.value = list.value.filter((row) => row.id !== item.id)
      total.value = Math.max(0, total.value - 1)
    }
  }
  const target = refTarget(item)
  if (target) void router.push(target)
}

async function handleReadAll() {
  readAllLoading.value = true
  try {
    await notificationsApi.markAllNotificationsRead()
    await load()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    readAllLoading.value = false
  }
}

function toggleUnread() {
  page.value = 1
  void load()
}

function changePage(p: number) {
  page.value = p
  void load()
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="pg">
    <PageHead title="通知">
      <template #actions>
        <el-button :disabled="total === 0" :loading="readAllLoading" @click="handleReadAll">
          全部已读
        </el-button>
      </template>
    </PageHead>

    <div class="pg-toolbar">
      <el-radio-group v-model="unreadOnly" @change="toggleUnread">
        <el-radio-button :value="false">全部</el-radio-button>
        <el-radio-button :value="true">未读</el-radio-button>
      </el-radio-group>
      <span class="pg-spacer"></span>
      <span v-if="total > 0" class="meta gx-num">共 {{ total }} 条</span>
    </div>

    <section class="panel gx-panel">
      <div v-if="loading && list.length === 0" class="pg-skeleton" aria-label="正在加载通知">
        <i v-for="n in 6" :key="n"></i>
      </div>
      <EmptyState v-else-if="list.length === 0" :icon="Bell" tint="amber" title="暂无通知" />
      <TransitionGroup v-else name="list" tag="div" class="notice-list list" aria-label="通知列表">
        <button
          v-for="item in list"
          :key="item.id"
          type="button"
          class="notice-item"
          :class="{ 'is-unread': !item.isRead }"
          @click="handleClick(item)"
        >
          <span class="notice-dot" aria-hidden="true"></span>
          <IconTile :icon="faceOf(item).icon" :tint="faceOf(item).tint" :size="32" />
          <div class="notice-body">
            <b>{{ item.title }}</b>
            <em class="gx-num">{{ item.createdAt }}</em>
          </div>
        </button>
      </TransitionGroup>

      <div class="pager">
        <el-pagination
          background
          layout="total, prev, pager, next"
          :total="total"
          :current-page="page"
          :page-size="size"
          @current-change="changePage"
        />
      </div>
    </section>
  </div>
</template>

<style scoped>
.meta {
  font-size: 12.5px;
  color: var(--gx-ink-3);
}

.notice-list {
  padding: 2px 0 4px;
}

/* 行里多了图标底座：整行垂直居中，圆点不再顶格 */
.notice-item {
  align-items: center;
}
.notice-item .notice-dot {
  margin-top: 0;
}
.notice-item em {
  color: var(--gx-ink-3);
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgb(95 106 142 / 16%);
}
</style>
