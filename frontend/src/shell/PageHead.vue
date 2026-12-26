<script setup lang="ts">
import { computed } from 'vue'
import IconTile from '@/components/glass/IconTile.vue'
import { ICONS } from '@/components/glass/icons'
import { PAGE_FACE, type TileTint } from './nav'
import { useOptionalRoute } from './useScope'

// 页面头：色块图标 + 标题 + 作用域 + 至多两个动作（主动作靠右）
const props = defineProps<{
  title?: string
  icon?: string
  tint?: TileTint
}>()

const route = useOptionalRoute()
const face = computed(() => {
  const fromRoute = PAGE_FACE[String(route?.name ?? '')]
  return {
    icon: props.icon ?? fromRoute?.icon ?? 'LayoutDashboard',
    tint: props.tint ?? fromRoute?.tint ?? ('cobalt' as TileTint)
  }
})
const title = computed(() => props.title ?? route?.meta?.title ?? '')
</script>

<template>
  <header class="pg-head">
    <IconTile :icon="ICONS[face.icon]" :tint="face.tint" :size="36" />
    <h1 class="pg-title">{{ title }}</h1>
    <div v-if="$slots.scope" class="pg-scope"><slot name="scope"></slot></div>
    <div v-if="$slots.actions" class="pg-actions"><slot name="actions"></slot></div>
  </header>
</template>
