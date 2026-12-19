<script setup lang="ts">
import { computed } from 'vue'
import { ArrowUpRight, Milestone } from '@lucide/vue'
import AvatarStack from '@/components/glass/AvatarStack.vue'
import { ICONS } from '@/components/glass/icons'
import { TINTS } from '@/shell/tints'
import type { ProjectScope } from '@/store/scope'
import type { MilestoneItem } from '@/api/projects'
import { isMilestoneOverdue } from '@/utils/overview'
import { projectChip, projectEntries, projectPath } from './dash'
import { mdLabel } from './format'

// 项目卡：挂在某个课题组下，颜色跟随课题组；点标题进项目 dashboard，快捷入口直达各功能页
const props = defineProps<{
  project: ProjectScope
  /** 项目成员（卡片头像组，每个都能点进个人主页） */
  people: Array<{ id: string; name: string; avatar?: string }>
  /** 下一个未完成的里程碑；没有排期时为 null */
  nextMilestone: MilestoneItem | null
}>()

const tint = computed(() => TINTS[props.project.tint])
const chip = computed(() => projectChip(props.project))
const pending = computed(() => props.project.approvalStatus === 'pending')
const rejected = computed(() => props.project.approvalStatus === 'rejected')
const total = computed(() => props.project.taskTotal)
const done = computed(() => props.project.taskDone)
const pct = computed(() => (total.value ? Math.round((done.value / total.value) * 100) : 0))
const entries = computed(() => projectEntries(props.project.id))
const mile = computed(() => {
  const next = props.nextMilestone
  return next
    ? { name: next.name, date: mdLabel(next.dueDate), overdue: isMilestoneOverdue(next) }
    : null
})
</script>

<template>
  <article
    class="pc gx-panel gx-tight"
    :style="{
      '--tint': tint.dot,
      '--tint-soft': tint.soft,
      '--tint-ink': tint.ink,
      '--cover': tint.cover
    }"
  >
    <span class="pc-cover" aria-hidden="true"></span>
    <header class="pc-head">
      <h3>
        <router-link class="pc-title" :to="projectPath(project.id)">{{ project.name }}</router-link>
      </h3>
      <span class="gx-chip" :class="chip.cls">{{ chip.text }}</span>
    </header>

    <div v-if="total > 0" class="pc-progress">
      <div class="pc-bar"><i :style="{ transform: `scaleX(${pct / 100})` }"></i></div>
      <span class="gx-num pc-count">任务 {{ done }}/{{ total }}</span>
    </div>
    <p v-if="mile" class="pc-mile" :class="{ 'is-overdue': mile.overdue }">
      <Milestone :size="14" aria-hidden="true" />
      <span>{{ mile.name }}</span>
      <b>{{ mile.date }}</b>
    </p>
    <p v-else-if="pending" class="pc-mile is-empty">审批通过后可创建任务与里程碑</p>
    <p v-else-if="rejected" class="pc-mile is-empty">立项审批未通过，重新提审后开始排期</p>

    <footer class="pc-foot">
      <AvatarStack :people="people" :size="24" :max="4" />
      <router-link v-if="pending" class="pc-pending" to="/approvals?tab=outbox">
        审批进度
        <ArrowUpRight :size="13" aria-hidden="true" />
      </router-link>
      <router-link
        v-else-if="rejected"
        class="pc-pending"
        :to="`/projects?projectId=${project.id}`"
      >
        重新提审
        <ArrowUpRight :size="13" aria-hidden="true" />
      </router-link>
      <nav v-else class="pc-entries" aria-label="项目快捷入口">
        <router-link
          v-for="entry in entries"
          :key="entry.title"
          class="pc-entry"
          :to="entry.path"
          :title="entry.title"
        >
          <component :is="ICONS[entry.icon]" :size="15" aria-hidden="true" />
        </router-link>
      </nav>
    </footer>
  </article>
</template>

<style scoped>
.pc {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 16px 12px 18px;
  border-radius: var(--gx-r-lg);
  transition:
    box-shadow 260ms var(--gx-ease),
    background-color 260ms ease;
}
.pc:hover {
  box-shadow:
    0 1px 0 rgb(255 255 255 / 92%) inset,
    0 34px 60px -32px rgb(30 41 92 / 48%),
    0 14px 28px -18px rgb(30 41 92 / 22%);
  background-color: rgb(255 255 255 / 12%);
}
.pc-cover {
  position: absolute;
  top: 0;
  left: 18px;
  right: 18px;
  height: 4px;
  border-radius: 0 0 4px 4px;
  background: var(--cover);
  opacity: 0.85;
  transition: opacity 200ms ease;
}
.pc:hover .pc-cover {
  opacity: 1;
}
.pc-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.pc-head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.4;
  letter-spacing: -0.005em;
  color: var(--gx-ink);
}
.pc-title {
  color: inherit;
  text-decoration: none;
  transition: color 160ms ease;
}
.pc-title:hover {
  color: var(--tint-ink);
}
.pc-head .gx-chip {
  margin-top: 1px;
  flex: none;
}
.pc-progress {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 10px;
}
.pc-bar {
  height: 8px;
  border-radius: 4px;
  background: var(--tint-soft);
  overflow: hidden;
}
.pc-bar i {
  display: block;
  height: 100%;
  border-radius: 4px;
  background: var(--tint);
  transform-origin: left center;
  transition: transform 700ms var(--gx-ease);
}
.pc-count {
  font-size: 12.5px;
  color: var(--gx-ink-3);
}
.pc-mile {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12.5px;
  color: var(--gx-ink-2);
}
.pc-mile svg {
  color: var(--tint-ink);
}
.pc-mile b {
  margin-left: auto;
  font-family: var(--gx-font-display);
  font-weight: 700;
  font-size: 12.5px;
  color: var(--gx-ink);
}
.pc-mile.is-overdue,
.pc-mile.is-overdue b {
  color: #be123c;
}
.pc-mile.is-empty {
  color: var(--gx-ink-3);
}
.pc-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px dashed rgb(95 106 142 / 22%);
}
.pc-entries {
  display: flex;
  gap: 2px;
}
.pc-entry {
  display: grid;
  place-items: center;
  width: 30px;
  height: 28px;
  border-radius: 9px;
  color: var(--gx-ink-3);
  transition:
    background-color 160ms ease,
    color 160ms ease,
    transform 160ms var(--gx-ease);
}
.pc-entry:hover {
  background: var(--tint-soft);
  color: var(--tint-ink);
}
.pc-entry:active {
  transform: scale(0.94);
}
.pc-pending {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--tint-ink);
}
.pc-pending:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
