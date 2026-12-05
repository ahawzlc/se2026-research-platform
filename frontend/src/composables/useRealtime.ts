/**
 * 实时通道的 Vue 组合式封装（卡 W-2，线③）。
 *
 * 组件用它做三件事：
 *   1. 挂载时订阅事件、卸载时退订；
 *   2. 维护「当前是否已连接」的响应式状态，供 30s 轮询**降级**判断；
 *   3. 断线重连后触发一次 REST 补拉，防漏消息（WS 只推增量，REST 才是权威）。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ensureRealtimeConnection,
  isRealtimeConnected,
  subscribeRealtime,
  subscribeRealtimeStatus
} from '@/utils/realtime'
import type { RtEvent, RealtimeStatus } from '@/utils/realtime'
import { useUserStore } from '@/store/user'

/**
 * 订阅实时事件。
 *
 * @param event 事件名
 * @param handler 事件处理函数
 * @param onReconnect 断线重连后的回调（用于做一次 REST 补拉）
 */
export function useRealtime(
  event: RtEvent,
  handler: (payload: unknown) => void,
  onReconnect?: () => void
): { connected: ReturnType<typeof ref<RealtimeStatus>> } {
  const userStore = useUserStore()
  const connected = ref<RealtimeStatus>(isRealtimeConnected() ? 'connected' : 'idle')
  /** 断线次数：用于判断「刚刚重连过」需要补拉 */
  let wasDisconnected = false

  onMounted(() => {
    ensureRealtimeConnection(userStore.token)

    const offEvent = subscribeRealtime(event, handler)

    const offStatus = subscribeRealtimeStatus((status) => {
      connected.value = status
      if (status === 'disconnected') {
        wasDisconnected = true
      } else if (status === 'connected' && wasDisconnected) {
        // 重连成功：做一次 REST 补拉，把断线期间漏掉的消息补上
        wasDisconnected = false
        onReconnect?.()
      }
    })

    onBeforeUnmount(() => {
      offEvent()
      offStatus()
    })
  })

  return { connected }
}

/**
 * 只跟踪连接状态（不订阅具体事件）。
 *
 * 用于「30s 轮询是否需要启用」的判断：WS 连着就不轮询，断开了才降级轮询。
 */
export function useRealtimeStatus(): { connected: ReturnType<typeof ref<RealtimeStatus>> } {
  const userStore = useUserStore()
  const connected = ref<RealtimeStatus>(isRealtimeConnected() ? 'connected' : 'idle')

  onMounted(() => {
    ensureRealtimeConnection(userStore.token)
    const off = subscribeRealtimeStatus((status) => {
      connected.value = status
    })
    onBeforeUnmount(() => {
      off()
    })
  })

  return { connected }
}
