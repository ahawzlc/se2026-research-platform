<script setup lang="ts">
import { computed, getCurrentInstance } from 'vue'
import AvatarFace from './AvatarFace.vue'
import { useUserStore } from '@/store/user'

// 一个人：头像（可带名字），点了进个人主页——自己是 /profile，他人是 /profile/:userId。
// 没有 id、或环境里没有路由（视图单测）时，只是一段普通内容，行为与包一层 span 相同。
const props = withDefaults(
  defineProps<{
    /** 用户 id（接口里的 userId / senderId / id 等）；没有就不可点 */
    id?: string | number | null
    name?: string
    avatar?: string
    size?: number
    /** 头像右侧带名字 */
    showName?: boolean
    /**
     * 用在本身就能点的行里（整行打开详情的卡片、列表行）：不生成链接，只拦下点击去个人主页，
     * 免得链接套链接
     */
    inline?: boolean
  }>(),
  { id: null, name: '', avatar: '', size: 28, showName: false, inline: false }
)

// 路由器从全局属性取（不 inject）：视图单测里没有装路由，这里按最小可用降级；基础组件也不反向依赖外壳
const router = getCurrentInstance()?.appContext.config.globalProperties.$router ?? null
const pinia = getCurrentInstance()?.appContext.config.globalProperties.$pinia
// 「我是谁」可能在本组件挂载后才回来，放进 computed 里跟着变
const myId = computed(() => (pinia ? useUserStore(pinia).userInfo?.id : null))

const to = computed(() => {
  const id =
    props.id === null || props.id === undefined || props.id === '' ? null : String(props.id)
  if (!id) return null
  return id === myId.value ? '/profile' : `/profile/${encodeURIComponent(id)}`
})

function go(event: Event): void {
  // 有路由就走前端路由；没有路由（单测）时拦住整页跳转，行为保持可预期
  event.preventDefault()
  if (to.value && router) void router.push(to.value)
}
</script>

<template>
  <a
    v-if="to && !inline"
    class="user-link"
    :href="to"
    :title="`${name || '成员'}的个人主页`"
    :aria-label="`${name || '成员'}的个人主页`"
    @click="go"
  >
    <slot>
      <AvatarFace :name="name || '?'" :avatar="avatar" :size="size" />
      <span v-if="showName" class="user-link-name">{{ name }}</span>
    </slot>
  </a>
  <span
    v-else-if="to"
    class="user-link is-inline"
    role="link"
    tabindex="0"
    :title="`${name || '成员'}的个人主页`"
    :aria-label="`${name || '成员'}的个人主页`"
    @click.stop="go"
    @keydown.enter.stop.prevent="go"
    @keydown.space.stop.prevent="go"
  >
    <slot>
      <AvatarFace :name="name || '?'" :avatar="avatar" :size="size" />
      <span v-if="showName" class="user-link-name">{{ name }}</span>
    </slot>
  </span>
  <span v-else class="user-link is-static">
    <slot>
      <AvatarFace :name="name || '?'" :avatar="avatar" :size="size" />
      <span v-if="showName" class="user-link-name">{{ name }}</span>
    </slot>
  </span>
</template>

<style scoped>
.user-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: inherit;
  text-decoration: none;
  cursor: pointer;
  border-radius: 999px;
}
/* 头像本身就是按钮：悬停 / 键盘聚焦时描一圈靛蓝，名字下加下划线 */
.user-link:not(.is-static):hover,
.user-link:not(.is-static):focus-visible {
  outline: 2px solid rgb(79 70 229 / 55%);
  outline-offset: 2px;
}
.user-link-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.user-link:not(.is-static):hover .user-link-name {
  color: var(--gx-indigo);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.is-static {
  cursor: inherit;
}
</style>
