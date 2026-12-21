<script setup lang="ts">
import { CalendarDays, Plus } from '@lucide/vue'
import IconTile from '@/components/glass/IconTile.vue'
import type { GreetAction, GreetStat } from './dash'

// 三个 dashboard 共用的问候区：手写体穿过玻璃、标题行（头像 / 成员 / 项目图标 + 名称 + 状态片）、
// 一行摘要；右侧玻璃小板接住花体的尾巴；下方四个关键数字
defineProps<{
  script: string
  title: string
  line: string
  chip?: { text: string; cls: string }
  next?: string
  actions: GreetAction[]
  stats: GreetStat[]
}>()
</script>

<template>
  <div class="greet">
    <div class="greet-text gx-enter" style="--i: 1">
      <span class="gx-script greet-script" aria-hidden="true">{{ script }}</span>
      <h1 class="greet-name">
        <slot name="face"></slot>
        <span class="greet-title">{{ title }}</span>
        <span v-if="chip" class="gx-chip" :class="chip.cls">{{ chip.text }}</span>
      </h1>
      <p class="greet-line">{{ line }}</p>
    </div>

    <aside class="greet-side gx-panel gx-sheen gx-enter" style="--i: 2">
      <p v-if="next" class="greet-next">
        <CalendarDays :size="15" aria-hidden="true" />
        <span>{{ next }}</span>
      </p>
      <div class="greet-actions">
        <router-link
          v-for="action in actions"
          :key="action.to + action.title"
          class="gx-btn gx-btn--sm"
          :class="action.primary ? 'gx-btn--primary' : 'gx-btn--glass'"
          :to="action.to"
        >
          <component :is="action.icon ?? Plus" :size="15" aria-hidden="true" />
          {{ action.title }}
        </router-link>
      </div>
    </aside>

    <div class="greet-stats">
      <router-link
        v-for="stat in stats"
        :key="stat.label"
        class="stat gx-panel gx-tight gx-enter"
        :to="stat.to"
        :style="{ '--i': 4 }"
      >
        <IconTile :icon="stat.icon" :tint="stat.tint" :size="40" />
        <span class="stat-body">
          <em>{{ stat.label }}</em>
          <b class="gx-num">{{ stat.value }}</b>
        </span>
      </router-link>
    </div>
  </div>
</template>

<style scoped>
.greet {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  gap: 12px 0;
  padding-top: 6px;
}
.greet-text {
  position: relative;
  z-index: 1;
  padding-left: 4px;
  /* 右侧玻璃小板左移 120px 压在名字行上：给名字行留出这段，长名字时状态片换行而不是钻到板下 */
  padding-right: 132px;
}
.greet-script {
  display: block;
  margin-left: -6px;
  font-size: 132px;
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
}
.greet-name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  margin: 10px 0 0;
  font-size: 40px;
  font-weight: 800;
  letter-spacing: -0.01em;
  line-height: 1.1;
  color: var(--gx-ink);
}
.greet-title {
  min-width: 0;
}
.greet-name :slotted(.greet-avatar),
.greet-name :slotted(.greet-stack) {
  flex: none;
}
.greet-name :slotted(.greet-avatar) {
  box-shadow:
    0 0 0 3px rgb(255 255 255 / 85%),
    0 10px 20px -12px rgb(30 41 92 / 50%);
}
.greet-name .gx-chip {
  flex: none;
  margin-top: 4px;
}
.greet-line {
  margin: 8px 0 0;
  font-size: 14.5px;
  color: var(--gx-ink-3);
}

.greet-side {
  position: relative;
  z-index: 2;
  display: grid;
  gap: 12px;
  min-width: 300px;
  margin-left: -120px;
  margin-bottom: 6px;
  padding: 16px 18px;
  border-radius: var(--gx-r-lg);
}
.greet-next {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 13px;
  color: var(--gx-ink-2);
}
.greet-next svg {
  flex: none;
  color: var(--gx-indigo);
}
.greet-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.greet-stats {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-top: 14px;
}
.stat {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px 12px 12px;
  border-radius: var(--gx-r-md);
  text-decoration: none;
  transition:
    box-shadow 240ms var(--gx-ease),
    background-color 240ms ease;
}
.stat:hover {
  background-color: rgb(255 255 255 / 14%);
  box-shadow:
    0 1px 0 rgb(255 255 255 / 92%) inset,
    0 24px 44px -28px rgb(30 41 92 / 44%);
}
.stat-body {
  display: grid;
  line-height: 1.2;
}
.stat-body em {
  font-style: normal;
  font-size: 13px;
  color: var(--gx-ink-3);
}
.stat-body b {
  font-size: 26px;
  font-weight: 800;
  color: var(--gx-ink);
}

@media (max-width: 900px) {
  .greet {
    grid-template-columns: 1fr;
  }
  .greet-script {
    font-size: 88px;
  }
  .greet-name {
    flex-wrap: wrap;
    gap: 10px;
    font-size: 26px;
  }
  /* 成员头像组单独占一行，课题组名和项目名才有地方排（单人的头像不受影响） */
  .greet-name :slotted(.greet-stack) {
    flex-basis: 100%;
  }
  .greet-side {
    min-width: 0;
    margin-left: 0;
    margin-top: 12px;
  }
  .greet-text {
    padding-right: 0;
  }
  .greet-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
