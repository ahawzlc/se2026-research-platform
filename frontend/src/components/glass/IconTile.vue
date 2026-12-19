<script setup lang="ts">
import type { Component } from 'vue'

// 统一描边图标底座：图标来自 @lucide/vue，一种线宽
withDefaults(
  defineProps<{
    icon: Component
    tint?: 'cobalt' | 'sky' | 'teal' | 'amber' | 'coral' | 'violet' | 'peach'
    size?: number
  }>(),
  { tint: 'cobalt', size: 40 }
)
</script>

<template>
  <span
    class="gx-tile"
    :class="`gx-tile--${tint}`"
    :style="{ width: `${size}px`, height: `${size}px` }"
  >
    <component :is="icon" :size="Math.round(size * 0.5)" :stroke-width="2" aria-hidden="true" />
  </span>
</template>
