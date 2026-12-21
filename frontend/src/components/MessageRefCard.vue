<script setup lang="ts">
/**
 * 消息行里的引用区（Issue #70 C-2）。
 *
 * 四种形态：
 *   1. 目标还在 → 可点击的浅色区，**在新标签页**打开对应模块（target="_blank"）；
 *   2. 目标已删除 → 灰色提示「引用内容已删除」，不给死链；
 *   3. 没有引用 → 不渲染。
 *
 * 一条消息可以引用多个对象（`message.refs` JSON 列，卡 A-1 冻结版），
 * 所以本组件渲染**一组**，而不是单个。
 *
 * 为什么用 `target="_blank"`：
 * 引用是从讨论区跳到项目 / 成果 / 文献 / 任务页，若同标签页打开，
 * 用户会丢失当前的对话上下文（讨论区在 SPA 里，浏览器后退要重新拉数据）。
 * 新标签页打开、原页面不动，是聊天工具的通行做法。
 */
import { computed } from 'vue'
import { ArrowUpRight } from '@lucide/vue'
import type { MessageItem, MessageRef } from '@/api/conversations'

const props = defineProps<{
  /** 消息条目 */
  message: MessageItem
}>()

const TYPE_LABEL: Record<string, string> = {
  project: '项目',
  achievement: '成果',
  literature: '文献',
  task: '任务'
}

/** 引用列表（没有引用时为空数组） */
const refs = computed<MessageRef[]>(() => props.message.refs ?? [])

/** 类型中文名 */
function typeLabel(type: string): string {
  return TYPE_LABEL[type] ?? '引用'
}

/**
 * 目标模块的路由（新标签页打开）；目标已删除时为空串。
 *
 * ⚠️ 必须用 **query 深链**口径（`/achievements?id=…`），不是 REST 风格的子路径：
 * 路由表里只有 `/projects/:projectId`（项目 dashboard），
 * `/achievements/:id` 与 `/literatures/:id` 根本没有对应路由，
 * 拼成子路径会直接落到末尾的 catch-all「页面不存在」。
 * 各页的深链入口见 AchievementsView / LiteraturesView / ProjectsView 的 onMounted。
 */
function targetPath(ref: MessageRef): string {
  if (ref.deleted) return ''
  switch (ref.type) {
    case 'project':
      return `/projects?id=${encodeURIComponent(ref.id)}`
    case 'achievement':
      return `/achievements?id=${encodeURIComponent(ref.id)}`
    case 'literature':
      return `/literatures?id=${encodeURIComponent(ref.id)}`
    // 任务深链走任务看板：TasksView.onMounted 会按 taskId 拉任务并定位到它的项目，
    // 再打开该任务的编辑面板（/projects?id= 只能到项目概览，定位不到具体任务）。
    case 'task':
      return `/tasks?taskId=${encodeURIComponent(ref.id)}`
    default:
      return ''
  }
}
</script>

<template>
  <!-- 多个引用 → 每个一条 -->
  <template v-for="ref in refs" :key="`${ref.type}-${ref.id}`">
    <!-- 目标已删除：给提示，不给死链 -->
    <div v-if="ref.deleted" class="ref-zone is-deleted">
      <span class="ref-type">{{ typeLabel(ref.type) }}</span>
      <span class="ref-title">引用内容已删除</span>
    </div>

    <!-- 目标还在：可点击，新标签页打开 -->
    <a
      v-else-if="targetPath(ref)"
      class="ref-zone"
      :href="targetPath(ref)"
      target="_blank"
      rel="noopener noreferrer"
    >
      <span class="ref-type">{{ typeLabel(ref.type) }}</span>
      <span class="ref-title">{{ ref.title }}</span>
      <span v-if="ref.projectName" class="ref-project">{{ ref.projectName }}</span>
      <span class="ref-open">
        在新标签页打开
        <ArrowUpRight :size="12" aria-hidden="true" />
      </span>
    </a>

    <!-- 类型未知（没有对应模块）：给提示，不静默消失 -->
    <div v-else class="ref-zone is-deleted">
      <span class="ref-type">{{ typeLabel(ref.type) }}</span>
      <span class="ref-title">引用内容不可用</span>
    </div>
  </template>
</template>

<style scoped>
/* 引用是消息行里的一块带发丝边的浅色区，不是卡里再套卡 */
.ref-zone {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  margin-top: 6px;
  padding: 7px 10px;
  border-radius: var(--gx-r-sm);
  background: rgb(37 99 235 / 8%);
  color: inherit;
  text-decoration: none;
  transition: background-color 160ms ease;
}
a.ref-zone:hover {
  background: rgb(37 99 235 / 13%);
}
.ref-zone.is-deleted {
  background: rgb(255 255 255 / 55%);
  box-shadow: inset 0 0 0 1px rgb(95 106 142 / 14%);
  color: var(--gx-ink-3);
  cursor: default;
}
.ref-type {
  flex: none;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--gx-cobalt-deep);
  background: rgb(37 99 235 / 12%);
}
.is-deleted .ref-type {
  color: var(--gx-ink-3);
  background: rgb(95 106 142 / 12%);
}
.ref-title {
  overflow: hidden;
  max-width: 300px;
  font-size: 13px;
  font-weight: 600;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.is-deleted .ref-title {
  font-weight: 500;
  color: var(--gx-ink-3);
}
.ref-project {
  font-size: 12px;
  color: var(--gx-ink-3);
}
.ref-open {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
  font-size: 12px;
  color: var(--gx-indigo);
}
</style>
