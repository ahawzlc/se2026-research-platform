<script setup lang="ts">
import { computed, type Component } from 'vue'
import { hasPinia } from '@/store/optional'
import { ArrowUpRight } from '@lucide/vue'
import { useScopeStore } from '@/store/scope'
import { TINTS } from './tints'
import { useOptionalRouter, useScope } from './useScope'

// 作用域胶囊：显示当前项目 / 课题组，点开可切换；选中了具体对象时右侧可回它的 dashboard
const props = withDefaults(defineProps<{ kind: 'project' | 'team'; allLabel?: string }>(), {
  allLabel: ''
})
const scope = useScope()
const store = hasPinia() ? useScopeStore() : null
const router = useOptionalRouter()

const label = computed(() =>
  props.kind === 'project'
    ? (scope.project.value?.name ?? scope.projectId.value ?? '')
    : (scope.team.value?.name ?? scope.teamId.value ?? '')
)
const value = computed({
  get: () => (props.kind === 'project' ? scope.projectId.value : scope.teamId.value) ?? '',
  set: (id: string | number | boolean | undefined) => {
    const picked = id ? String(id) : null
    if (props.kind === 'project') scope.set({ projectId: picked })
    else scope.set({ teamId: picked })
  }
})
const allLabel = computed(
  () => props.allLabel || (props.kind === 'project' ? '全部项目' : '全部课题组')
)
const groups = computed(() => {
  if (!store) return []
  if (props.kind === 'team') {
    return [
      {
        key: 'team',
        label: '',
        tint: '',
        items: store.teams.map((item) => ({
          id: item.id,
          name: item.name,
          tint: TINTS[item.tint].dot
        }))
      }
    ]
  }
  return store.teams.map((team) => ({
    key: team.id,
    label: team.name,
    tint: TINTS[team.tint].dot,
    items: store
      .projectsOf(team.id)
      .map((item) => ({ id: item.id, name: item.name, tint: TINTS[item.tint].dot }))
  }))
})
const listed = computed(() =>
  groups.value.some((group) => group.items.some((item) => item.id === value.value))
)
const currentTint = computed(() =>
  props.kind === 'project'
    ? scope.project.value
      ? TINTS[scope.project.value.tint].dot
      : ''
    : scope.team.value
      ? TINTS[scope.team.value.tint].dot
      : ''
)
const homeTo = computed(() => {
  if (props.kind === 'project')
    return scope.project.value ? `/projects/${scope.project.value.id}` : ''
  return scope.team.value ? `/teams/${scope.team.value.id}` : ''
})
const ArrowIcon: Component = ArrowUpRight
</script>

<template>
  <div class="scope-chip" :style="{ '--tint': currentTint }">
    <el-select
      v-model="value"
      class="scope-select"
      :aria-label="kind === 'project' ? '选择项目' : '选择课题组'"
      :placeholder="allLabel"
      :style="{
        width: `${Math.min(280, Math.max(136, (label || allLabel).length * 13.5 + 64))}px`
      }"
    >
      <el-option :label="allLabel" value="" />
      <!-- 作用域在地址栏里、名单还没回来时先显示名字，不露 id -->
      <el-option v-if="value && !listed" :label="label || value" :value="value" />
      <el-option-group v-for="group in groups" :key="group.key" :label="group.label">
        <el-option v-for="item in group.items" :key="item.id" :label="item.name" :value="item.id">
          <span class="scope-option">
            <i class="scope-dot" :style="{ background: item.tint }" aria-hidden="true"></i>
            {{ item.name }}
          </span>
        </el-option>
      </el-option-group>
    </el-select>
    <a
      v-if="homeTo && router"
      class="scope-home"
      :href="homeTo"
      title="打开主页"
      aria-label="打开主页"
      @click.prevent="router.push(homeTo)"
    >
      <component :is="ArrowIcon" :size="14" aria-hidden="true" />
    </a>
  </div>
</template>
