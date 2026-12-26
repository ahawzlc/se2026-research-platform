<script setup lang="ts">
import { computed } from 'vue'
import AvatarFace from './AvatarFace.vue'
import UserLink from './UserLink.vue'

// 一摞头像。给了 people（带 userId）时每一个都能点进个人主页；只给 names 时是纯展示（对外首页）
const props = withDefaults(
  defineProps<{
    names?: string[]
    people?: Array<{ id: string; name: string; avatar?: string }>
    size?: number
    max?: number
  }>(),
  { names: () => [], people: () => [], size: 26, max: 4 }
)

const shown = computed(() => props.people.slice(0, props.max))
const shownNames = computed(() => props.names.slice(0, props.max))
const rest = computed(() =>
  props.people.length > 0
    ? props.people.length - shown.value.length
    : props.names.length - shownNames.value.length
)
</script>

<template>
  <span class="gx-stack">
    <template v-if="people.length > 0">
      <UserLink
        v-for="person in shown"
        :key="person.id"
        :id="person.id"
        :name="person.name"
        :avatar="person.avatar"
        :size="size"
      />
    </template>
    <template v-else>
      <AvatarFace v-for="name in shownNames" :key="name" :name="name" :size="size" />
    </template>
    <span
      v-if="rest > 0"
      class="gx-avatar"
      :style="{ '--gx-avatar-size': `${size}px`, '--gx-avatar-hue': '226' }"
    >
      +{{ rest }}
    </span>
  </span>
</template>
