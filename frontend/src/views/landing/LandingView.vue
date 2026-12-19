<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import GlassBackdrop from '@/components/glass/GlassBackdrop.vue'
import BrandMark from '@/components/glass/BrandMark.vue'
import { useReveal } from '@/components/glass/useReveal'
import HeroSlide from './slides/HeroSlide.vue'
import PlanSlide from './slides/PlanSlide.vue'
import ReadSlide from './slides/ReadSlide.vue'
import MeetSlide from './slides/MeetSlide.vue'
import BloomSlide from './slides/BloomSlide.vue'
import ReflectSlide from './slides/ReflectSlide.vue'
import ConnectSlide from './slides/ConnectSlide.vue'
import StartSlide from './slides/StartSlide.vue'
import '@/styles/glass.css'
import './landing.css'

// 对外首页：一屏一个功能场景，上下翻页观看（画面全部为演示数据，不调用接口）
// id 即地址栏锚点：/welcome#meet 直达「会议与纪要」一屏
const SLIDES = [
  { id: 'labloom', title: 'Labloom', comp: HeroSlide },
  { id: 'plan', title: '项目与任务', comp: PlanSlide },
  { id: 'read', title: '文献沉淀', comp: ReadSlide },
  { id: 'meet', title: '会议与纪要', comp: MeetSlide },
  { id: 'bloom', title: '成果与审批', comp: BloomSlide },
  { id: 'reflect', title: '参与度画像', comp: ReflectSlide },
  { id: 'connect', title: '组队与沟通', comp: ConnectSlide },
  { id: 'start', title: '开始使用', comp: StartSlide }
]

const root = ref<HTMLElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
const active = ref(0)
// 翻到哪一屏，锚点跟着换，方便把某个功能分享给别人
watch(active, (index) => {
  history.replaceState(null, '', index === 0 ? location.pathname : `#${SLIDES[index]?.id}`)
})
// 带锚点进入时内容直接可见，不播进场
useReveal(root, '.ld-slide', 0.3, location.hash !== '')

// 首屏与末屏自带操作按钮，悬浮导航只在中段出现；演示数据标注只挂在功能屏上
const navOn = computed(() => active.value >= 1 && active.value < SLIDES.length - 1)
const demoOn = computed(() => active.value >= 1 && active.value <= 5)

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/* ---- 滚动视差：把每屏相对视口的位置写进 --py / --po ---- */
let frame = 0
function paint() {
  frame = 0
  const el = scroller.value
  if (!el) return
  const h = el.clientHeight || 1
  el.querySelectorAll<HTMLElement>('.ld-slide').forEach((slide) => {
    const top = slide.getBoundingClientRect().top
    if (top < -h - 120 || top > h + 120) return
    const py = top / h
    slide.style.setProperty('--py', py.toFixed(4))
    slide.style.setProperty('--po', Math.max(0, Math.min(1, 1 - Math.abs(py) * 1.1)).toFixed(3))
  })
}
function onScroll() {
  if (!frame) frame = requestAnimationFrame(paint)
}

/* ---- 指针视差：首屏的悬浮卡片按景深轻微跟随 ---- */
let pframe = 0
function onPointer(e: PointerEvent) {
  if (calm() || e.pointerType !== 'mouse') return
  const x = (e.clientX / window.innerWidth - 0.5) * 2
  const y = (e.clientY / window.innerHeight - 0.5) * 2
  cancelAnimationFrame(pframe)
  pframe = requestAnimationFrame(() => {
    root.value?.style.setProperty('--mx', x.toFixed(3))
    root.value?.style.setProperty('--my', y.toFixed(3))
  })
}
function onPointerLeave() {
  cancelAnimationFrame(pframe)
  root.value?.style.setProperty('--mx', '0')
  root.value?.style.setProperty('--my', '0')
}

/* ---- 翻页 ---- */
// 窄屏或矮窗口下各屏改为竖排（见 landing.css），翻页按各屏自身位置滚动
const stacked = () => window.innerWidth <= 900 || window.innerHeight <= 600

function slides(): HTMLElement[] {
  return Array.from(scroller.value?.querySelectorAll<HTMLElement>('.ld-slide') ?? [])
}

// 离滚动位置最近的一屏即当前屏
function nearestIndex(): number {
  const el = scroller.value
  if (!el) return 0
  let best = 0
  let bestDist = Number.POSITIVE_INFINITY
  slides().forEach((slide, index) => {
    const dist = Math.abs(slide.offsetTop - el.scrollTop)
    if (dist < bestDist) {
      bestDist = dist
      best = index
    }
  })
  return best
}

function goTo(index: number): void {
  const el = scroller.value
  const slide = slides()[index]
  if (!el || !slide) return
  el.scrollTo({ top: slide.offsetTop, behavior: calm() ? 'auto' : 'smooth' })
}

// 鼠标滚轮 / 触控板：一次手势只翻一屏；屏已对齐时才接管，其余情况交给原生滚动
let busy = 0
function onWheel(e: WheelEvent) {
  const el = scroller.value
  if (!el || e.ctrlKey || calm() || stacked()) return
  const current = nearestIndex()
  const slide = slides()[current]
  if (!slide || Math.abs(el.scrollTop - slide.offsetTop) > 24) return
  if (Math.abs(e.deltaY) < 16 || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return
  const next = current + (e.deltaY > 0 ? 1 : -1)
  if (next < 0 || next >= SLIDES.length) return
  e.preventDefault()
  if (Date.now() < busy) return
  busy = Date.now() + 900
  goTo(next)
}

function onKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'BUTTON', 'A'].includes(target.tagName)) return
  const current = nearestIndex()
  const map: Record<string, number> = {
    ArrowDown: current + 1,
    PageDown: current + 1,
    PageUp: current - 1,
    ArrowUp: current - 1,
    Home: 0,
    End: SLIDES.length - 1
  }
  const next = e.key === ' ' ? current + 1 : map[e.key]
  if (next === undefined) return
  e.preventDefault()
  goTo(next)
}

let observer: IntersectionObserver | null = null
onMounted(() => {
  const el = scroller.value
  if (!el) return
  el.addEventListener('wheel', onWheel, { passive: false })
  window.addEventListener('keydown', onKey)
  el.addEventListener('scroll', onScroll, { passive: true })
  // 带锚点进入时直接落到对应的一屏（不播动画）
  const linked = SLIDES.findIndex((slide) => `#${slide.id}` === location.hash)
  if (linked > 0) el.scrollTop = linked * el.clientHeight
  paint()
  if (!('IntersectionObserver' in window)) return
  const slides = Array.from(el.querySelectorAll<HTMLElement>('.ld-slide'))
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) active.value = slides.indexOf(entry.target as HTMLElement)
      }
    },
    { threshold: 0.55, root: el }
  )
  slides.forEach((slide) => observer?.observe(slide))
})

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  cancelAnimationFrame(pframe)
  observer?.disconnect()
  scroller.value?.removeEventListener('wheel', onWheel)
  scroller.value?.removeEventListener('scroll', onScroll)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div ref="root" class="gx ld" @pointermove="onPointer" @pointerleave="onPointerLeave">
    <GlassBackdrop />

    <nav class="ld-nav gx-panel" :class="{ 'is-on': navOn }" aria-label="主导航">
      <BrandMark :size="30" />
      <div class="ld-nav-links">
        <router-link class="gx-btn gx-btn--glass gx-btn--sm" to="/login">登录</router-link>
        <router-link class="gx-btn gx-btn--primary gx-btn--sm" to="/login?mode=register">
          注册
        </router-link>
      </div>
    </nav>

    <div class="ld-rail" aria-label="页面导航">
      <button
        v-for="(slide, index) in SLIDES"
        :key="slide.title"
        type="button"
        :class="{ 'is-on': index === active }"
        :aria-label="slide.title"
        :aria-current="index === active ? 'true' : undefined"
        @click="goTo(index)"
      >
        <span>{{ slide.title }}</span>
      </button>
    </div>

    <span class="ld-demo" :style="{ opacity: demoOn ? 1 : 0 }">画面为演示数据</span>

    <div ref="scroller" class="ld-scroll">
      <section
        v-for="(slide, index) in SLIDES"
        :id="slide.id"
        :key="slide.id"
        class="ld-slide"
        :aria-label="slide.title"
      >
        <component :is="slide.comp" :active="active === index" />
        <div v-if="index === 0" class="ld-cue" aria-hidden="true">
          <i></i>
          <span>向下滑动，看看 Labloom 能做什么</span>
        </div>
      </section>
    </div>
  </div>
</template>
