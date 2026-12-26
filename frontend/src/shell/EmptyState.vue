<script setup lang="ts">
import type { Component } from 'vue'
import { FolderOpen } from '@lucide/vue'
import IconTile from '@/components/glass/IconTile.vue'
import type { TileTint } from './nav'

// 空态：一块色块图标、一句话，以及能把它填上的那个动作
withDefaults(
  defineProps<{
    title: string
    /** 只写下一步怎么办（出错时），不写规则和解释 */
    hint?: string
    icon?: Component
    tint?: TileTint
  }>(),
  { icon: () => FolderOpen, tint: 'cobalt' }
)
</script>

<template>
  <div class="pg-empty">
    <IconTile :icon="icon" :tint="tint" :size="44" />
    <b>{{ title }}</b>
    <span v-if="hint">{{ hint }}</span>
    <div v-if="$slots.default" class="pg-empty-action"><slot></slot></div>
  </div>
</template>
