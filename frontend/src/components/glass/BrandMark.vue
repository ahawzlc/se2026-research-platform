<script setup lang="ts">
// 品牌锁字：冻结的 labloom-icon.svg（1:1，不旋转不变形）+ 「Labloom」字标（docs/27）
import brandIcon from '@/assets/brand/labloom-icon.svg'

withDefaults(
  defineProps<{
    /** 图标边长（px） */
    size?: number
    /** 是否显示字标 */
    wordmark?: boolean
    /** 可点击时作为链接目标（缺省渲染为 span） */
    to?: string
  }>(),
  { size: 32, wordmark: true }
)
</script>

<template>
  <component
    :is="to ? 'router-link' : 'span'"
    class="gx-brand"
    :to="to"
    :style="{ '--gx-brand-size': `${size}px` }"
  >
    <img :src="brandIcon" alt="" :width="size" :height="size" />
    <span v-if="wordmark" class="gx-brand-word">Labloom</span>
  </component>
</template>
