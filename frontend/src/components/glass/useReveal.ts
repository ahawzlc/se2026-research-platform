import { nextTick, onBeforeUnmount, onMounted, type Ref } from 'vue'

/**
 * 进场动效驱动：观察 root 内匹配 selector 的元素，进入视口时加 .is-in、离开时移除，
 * 这样回滚到某一屏会重放该屏的编排。root 上的 .gx-armed 表示 JS 已接管
 * （未接管时 .gx-rise 保持可见，脚本失败不会把内容藏起来）。
 */
export function useReveal(
  root: Ref<HTMLElement | null>,
  selector: string,
  threshold = 0.35,
  /** 为 true 时不播进场（例如带锚点直达某一屏） */
  immediate = false
) {
  let observer: IntersectionObserver | null = null

  onMounted(async () => {
    const el = root.value
    if (!el) return
    const calm =
      immediate ||
      !('IntersectionObserver' in window) ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // 减弱动效或不支持观察器：不隐藏内容，直接进入
    if (calm) {
      el.classList.add('is-in')
      return
    }
    el.classList.add('gx-armed')
    await nextTick()
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) entry.target.classList.toggle('is-in', entry.isIntersecting)
      },
      { threshold, rootMargin: '0px 0px -8% 0px' }
    )
    el.querySelectorAll(selector).forEach((node) => observer?.observe(node))
  })

  onBeforeUnmount(() => observer?.disconnect())
}
