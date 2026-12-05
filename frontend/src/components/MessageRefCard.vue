<script setup lang="ts">
/**
 * 消息气泡里的引用卡片（Issue #70 C-2）。
 *
 * 三种形态：
 *   1. 目标还在 → 可点击的卡片，**在新标签页**打开对应模块（target="_blank"）；
 *   2. 目标已删除 → 灰色提示「引用内容已删除」，不给死链；
 *   3. 没有引用 → 不渲染。
 *
 * 一条消息可以引用多个对象（`message.refs` JSON 列，卡 A-1 冻结版），
 * 所以本组件渲染**一组**卡片，而不是单个。
 *
 * 为什么用 `target="_blank"`：
 * 引用是从讨论区跳到项目 / 成果 / 文献页，若同标签页打开，
 * 用户会丢失当前的对话上下文（讨论区在 SPA 里，浏览器后退要重新拉数据）。
 * 新标签页打开、原页面不动，是聊天工具的通行做法。
 */
import { computed } from 'vue'
import type { MessageItem, MessageRef } from '@/api/conversations'

const props = defineProps<{
  /** 消息条目 */
  message: MessageItem
}>()

const TYPE_LABEL: Record<string, string> = {
  project: '项目',
  achievement: '成果',
  literature: '文献'
}

/** 引用列表（没有引用时为空数组） */
const refs = computed<MessageRef[]>(() => props.message.refs ?? [])

/** 类型中文名 */
function typeLabel(type: string): string {
  return TYPE_LABEL[type] ?? '引用'
}

/** 目标模块的路由（新标签页打开）；目标已删除时为空串 */
function targetPath(ref: MessageRef): string {
  if (ref.deleted) return ''
  switch (ref.type) {
    case 'project':
      return `/projects/${ref.id}`
    case 'achievement':
      return `/achievements/${ref.id}`
    case 'literature':
      return `/literatures/${ref.id}`
    default:
      return ''
  }
}
</script>

<template>
  <!-- 多个引用 → 每个一张卡片 -->
  <template v-for="ref in refs" :key="`${ref.type}-${ref.id}`">
    <!-- 目标已删除：给提示，不给死链 -->
    <div v-if="ref.deleted" class="ref-card is-deleted">
      <span class="ref-type">{{ typeLabel(ref.type) }}</span>
      <span class="ref-title">引用内容已删除</span>
    </div>

    <!-- 目标还在：可点击，新标签页打开 -->
    <a
      v-else-if="targetPath(ref)"
      class="ref-card"
      :href="targetPath(ref)"
      target="_blank"
      rel="noopener noreferrer"
    >
      <span class="ref-type">{{ typeLabel(ref.type) }}</span>
      <span class="ref-title">{{ ref.title }}</span>
      <span v-if="ref.projectName" class="ref-project">
        {{ ref.projectName }}
      </span>
      <span class="ref-open">在新标签页打开 ↗</span>
    </a>
  </template>
</template>

<style scoped>
.ref-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  padding: 8px 10px;
  border: 1px solid #dcdfe6;
  border-left: 3px solid #409eff;
  border-radius: 6px;
  background: #fafcff;
  text-decoration: none;
  color: inherit;
}

.ref-card:hover {
  border-color: #409eff;
  background: #f2f7fd;
}

.ref-card.is-deleted {
  border-left-color: #c0c4cc;
  background: #f5f5f5;
  color: #909399;
  cursor: default;
}

.ref-type {
  font-size: 12px;
  color: #409eff;
  border: 1px solid #d9ecff;
  background: #ecf5ff;
  border-radius: 4px;
  padding: 0 6px;
}

.is-deleted .ref-type {
  color: #909399;
  border-color: #e4e7ed;
  background: #f5f5f5;
}

.ref-title {
  font-size: 14px;
  color: #303133;
  max-width: 300px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.is-deleted .ref-title {
  color: #909399;
}

.ref-project {
  font-size: 12px;
  color: #909399;
}

.ref-open {
  margin-left: auto;
  font-size: 12px;
  color: #409eff;
}
</style>
