<script setup lang="ts">
import { computed } from 'vue'

// 首字头像：没有图片时按姓名取一个品牌色系渐变底
const HUES = [226, 262, 172, 28, 350, 198, 248]

const props = withDefaults(
  defineProps<{
    name: string
    avatar?: string
    size?: number
  }>(),
  { avatar: '', size: 28 }
)

const hue = computed(() => {
  let sum = 0
  for (const ch of props.name) sum = (sum * 31 + ch.charCodeAt(0)) % 9973
  return HUES[sum % HUES.length]
})
// 小尺寸只放姓氏之外的单字，放大后才放两字
const initial = computed(() => {
  const n = props.name.trim()
  if (!n) return '?'
  return props.size >= 40 ? n.slice(-2) : n.slice(-1)
})
</script>

<template>
  <img
    v-if="avatar"
    class="gx-avatar gx-avatar--img"
    :src="avatar"
    :alt="name"
    :style="{ '--gx-avatar-size': `${size}px` }"
  />
  <span
    v-else
    class="gx-avatar"
    :style="{ '--gx-avatar-size': `${size}px`, '--gx-avatar-hue': String(hue) }"
    :title="name"
  >
    {{ initial }}
  </span>
</template>
