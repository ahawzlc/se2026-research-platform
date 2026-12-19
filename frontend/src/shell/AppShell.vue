<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import GlassBackdrop from '@/components/glass/GlassBackdrop.vue'
import ShellSidebar from './ShellSidebar.vue'
import ShellTopbar from './ShellTopbar.vue'
import { authApi } from '@/api'
import { useUserStore } from '@/store/user'
import { useScopeStore } from '@/store/scope'
import { isFill, routeId } from './nav'
import '@/styles/glass.css'
import '@/styles/dash.css'
import '@/styles/page.css'

// 登录后所有页面共用的外壳：背景、侧栏、顶栏与主列；页面之间只换主列里的内容
const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const scopeStore = useScopeStore()

onMounted(() => {
  // token 持久化在 localStorage，userInfo 只在内存：刷新后凭 token 重新拉取；
  // 失败（401）由 Axios 响应拦截器统一清态并跳登录，这里无需额外处理
  if (userStore.token && !userStore.userInfo) {
    authApi
      .fetchMe()
      .then((info) => userStore.setUserInfo(info))
      .catch(() => {})
  }
  void scopeStore.load()
})

// 记住每一层最近一次的作用域；回到 dashboard 时把课题组和项目重拉一遍
watch(
  () => route.fullPath,
  () => {
    const projectId = routeId(route, 'projectId')
    const teamId = routeId(route, 'teamId')
    if (projectId) scopeStore.remember('project', projectId)
    if (teamId) scopeStore.remember('team', teamId)
    if (route.meta.entrance === 'stagger') void scopeStore.load(true)
  },
  { immediate: true }
)

// 首次打开之后站内再怎么跳都算「热」导航：首页的面板不再逐个重播入场（每次都闪一遍）
const warm = ref(false)
router.afterEach((_to, from) => {
  if (from.name) warm.value = true
})

/**
 * 页面交接：旧页的「照片」留在原处，等新页取到数据再一次性让位。
 * - 留的是 DOM 克隆而不是活的旧页：旧页还在响应路由（参数变了会清空自己），活页会在交接中闪空白；
 * - 不对整页做透明度动画——满页的毛玻璃面板一进合成层就容易空帧；
 * - 新页就绪前不画：页面底色是透的，否则两页叠在一起看出重影；
 * - 「就绪」= 页面里已经没有骨架条；超过上限就不再等。
 * 这样任何一刻主列里都有内容，也不闪。
 */
const HAND_HOLD_MS = 110
const HAND_MAX_MS = 450
const handTimers: ReturnType<typeof setTimeout>[] = []
let handFrame = 0
let hand: { ghost: HTMLElement; done: () => void } | null = null

/** 撤掉照片、放旧页走；没有进行中的交接时什么都不做 */
function finishHand(): void {
  const current = hand
  hand = null
  if (!current) return
  current.ghost.remove()
  current.done()
}

function holdLeave(el: Element, done: () => void): void {
  // 上一次交接还没结束就开始了下一次：先把上一张照片撤掉
  finishHand()
  const source = el as HTMLElement
  const ghost = source.cloneNode(true) as HTMLElement
  ghost.style.position = 'absolute'
  ghost.style.top = '0'
  ghost.style.left = '0'
  ghost.style.right = '0'
  ghost.style.height = `${source.offsetHeight}px`
  ghost.style.zIndex = '1'
  ghost.style.pointerEvents = 'none'
  // 这页可能自己还没「露出」（刚进来就又要走了），照片必须是可见的
  ghost.style.visibility = ''
  ghost.setAttribute('aria-hidden', 'true')
  source.replaceWith(ghost)
  hand = { ghost, done }
  // 兜底：新页迟迟不就绪时也按时让位
  handTimers.push(setTimeout(finishHand, HAND_MAX_MS + 60))
}

function holdEnter(el: Element, done: () => void): void {
  const node = el as HTMLElement
  node.style.visibility = 'hidden'
  const started = performance.now()
  const poll = (): void => {
    const loading = node.querySelector('.pg-skeleton')
    if (loading && performance.now() - started < HAND_MAX_MS) {
      handFrame = requestAnimationFrame(poll)
      return
    }
    finishHand()
    node.style.visibility = ''
    done()
  }
  handTimers.push(
    setTimeout(() => {
      handFrame = requestAnimationFrame(poll)
    }, HAND_HOLD_MS)
  )
}
onBeforeUnmount(() => {
  for (const timer of handTimers) clearTimeout(timer)
  cancelAnimationFrame(handFrame)
})

const fill = computed(() => isFill(route))
</script>

<template>
  <div class="gx dsh" :class="{ 'is-fill': fill, 'is-warm': warm }">
    <GlassBackdrop variant="app" />
    <ShellSidebar />

    <main class="home-main">
      <ShellTopbar />
      <div class="shell-view" :class="{ 'is-fill': fill }">
        <RouterView v-slot="{ Component, route: view }">
          <Transition :css="false" @enter="holdEnter" @leave="holdLeave">
            <component :is="Component" :key="view.path" />
          </Transition>
        </RouterView>
      </div>
    </main>
  </div>
</template>
