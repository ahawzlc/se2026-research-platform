import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

/**
 * 分镜循环：某一屏处于激活状态时按固定节拍在 n 个状态间轮转，离开即停。
 * 用于落地页里「任务卡穿过看板」「纪要逐行生成」这类可循环的小剧场。
 */
export function useLoop(active: Ref<boolean>, steps: number, interval = 2600) {
  const step = ref(0)
  const cycle = ref(0)
  let timer: number | undefined

  watch(
    active,
    (on) => {
      window.clearInterval(timer)
      timer = undefined
      if (!on) return
      timer = window.setInterval(() => {
        if (step.value + 1 >= steps) {
          step.value = 0
          cycle.value += 1
        } else {
          step.value += 1
        }
      }, interval)
    },
    { immediate: true }
  )

  onBeforeUnmount(() => window.clearInterval(timer))
  return { step, cycle }
}
