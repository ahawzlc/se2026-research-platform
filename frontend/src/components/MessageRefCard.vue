<script setup lang="ts">
/**
 * 消息气泡里的引用卡片（Issue #70 C-2）。
 *
 * 三种形态：
 *   1. 目标还在 → 可点击的卡片，**在新标签页**打开对应模块（target="_blank"）；
 *   2. 目标已删除 → 灰色提示「引用内容已删除」，不给死链；
 *   3. 没有引用 → 不渲染。
 *
 * 为什么用 `target="_blank"`：
 * 引用是从讨论区跳到项目 / 成果 / 文献页，若同标签页打开，
 * 用户会丢失当前的对话上下文（讨论区在 SPA 里，浏览器后退要重新拉数据）。
 * 新标签页打开、原页面不动，是聊天工具的通行做法。
 */
import { computed } from 'vue'
import type { MessageItem } from '@/api/conversations'

const props = defineProps<{
  /** 消息条目 */
  message: MessageItem
}>()

const TYPE_LABEL: Record<string, string> = {
  project: '项目',
  achievement: '成果',
  literature: '文献'
}

const refType = computed(() => props.message.refType ?? '')
const refLabel = computed(() => TYPE_LABEL[refType.value] ?? '引用')

/** 目标是否已被删除（后端不下发 ref） */
const deleted = computed(() => Boolean(props.message.refType) && !props.message.ref)

/** 目标模块的路由（新标签页打开） */
const targetPath = computed(() => {
  if (!props.message.ref) return ''
  switch (props.message.refType) {
    case 'project':
      return `/projects/${props.message.ref.refId}`
    case 'achievement':
      return `/achievements/${props.message.ref.refId}`
    case 'literature':
      return `/literatures/${props.message.ref.refId}`
    default:
      return ''
  }
})
</script>

<template>
  <!-- 目标已删除：给提示，不给死链 -->
  <div v-if="deleted" class="ref-card is-deleted">
    <span class="ref-type">{{ refLabel }}</span>
    <span class="ref-title">引用内容已删除</span>
  </div>

  <!-- 目标还在：可点击，新标签页打开 -->
  <a
    v-else-if="message.ref && targetPath"
    class="ref-card"
    :href="targetPath"
    target="_blank"
    rel="noopener noreferrer"
  >
    <span class="ref-type">{{ refLabel }}</span>
    <span class="ref-title">{{ message.ref.title }}</span>
    <span v-if="message.ref.projectName" class="ref-project">
      {{ message.ref.projectName }}
    </span>
    <span class="ref-open">在新标签页打开 ↗</span>
  </a>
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
