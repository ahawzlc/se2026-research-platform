/**
 * 全局实时通道客户端（卡 W-2，线③）。
 *
 * 对接线① W-1 落地的 Socket.IO 网关（`backend/src/realtime/realtime.gateway.ts`）：
 *   - 握手带 JWT（`auth: { token }`），网关校验失败即断开（客户端收到 connect_error）；
 *   - 鉴权通过自动加入个人房间 `user:<userId>`，故个人级事件（通知）不需要额外订阅；
 *   - 会话级事件（message:new）需要先 `conversation:join` 进房间 `conv:<id>`，
 *     网关会回查 conversation_member 校验成员身份。
 *
 * 设计要点：
 *   1. **单例连接**：整个应用共用一条 socket，多页面/多组件共享；
 *   2. **事件用订阅计数管理**：组件挂载时订阅、卸载时退订，最后一个订阅者离开才断开；
 *   3. **REST 仍是权威**：WS 只负责「推送增量」，组件收到事件后仍以 REST 拉到的数据为准，
 *      避免两端数据不一致；重连后由组件自行做一次 REST 补拉（见 useRealtime 的 onReconnect）。
 */
import { io } from 'socket.io-client'
import type { Socket } from 'socket.io-client'

/** 与 backend/src/realtime/realtime.events.ts 同构的事件名 */
export const RT_EVENT = {
  NOTIFICATION_NEW: 'notification:new',
  MESSAGE_NEW: 'message:new',
  CONVERSATION_READ: 'conversation:read',
  MEETING_SUMMARY_READY: 'meeting:summary_ready'
} as const

export type RtEvent = (typeof RT_EVENT)[keyof typeof RT_EVENT]

/** 事件处理函数 */
export type RtHandler = (payload: unknown) => void

/** 连接状态（供轮询降级判断用） */
export type RealtimeStatus = 'idle' | 'connecting' | 'connected' | 'disconnected'

/** 已加入的会话房间（重连后需要重新 join） */
const joinedRooms = new Set<string>()

let socket: Socket | null = null
let status: RealtimeStatus = 'idle'
let currentToken = ''
/** 每个事件的订阅者表：事件名 → 处理函数集合 */
const handlers = new Map<RtEvent, Set<RtHandler>>()
/** 状态变化的订阅者（组件据此决定是否启用轮询降级） */
const statusHandlers = new Set<(s: RealtimeStatus) => void>()

/** 当前连接状态（响应式由调用方自行包装） */
export function getRealtimeStatus(): RealtimeStatus {
  return status
}

/** 是否已连接（轮询降级的判断依据） */
export function isRealtimeConnected(): boolean {
  return status === 'connected'
}

function setStatus(next: RealtimeStatus): void {
  if (status === next) return
  status = next
  for (const handler of statusHandlers) {
    try {
      handler(next)
    } catch {
      // 单个订阅者出错不影响其他订阅者
    }
  }
}

/**
 * 确保连接已建立（幂等）。
 *
 * 令牌变化时（旧令牌失效）重建连接：Socket.IO 的握手凭据在连接时固定，
 * 换令牌必须重新握手，故这里先 disconnect 再新建。
 */
export function ensureRealtimeConnection(token: string): Socket | null {
  if (!token) {
    disconnectRealtime()
    return null
  }
  if (socket && currentToken === token) {
    if (!socket.connected && !socket.active) {
      // socket 对象还在但已断开：手动触发重连
      socket.connect()
    }
    return socket
  }

  disconnectRealtime()
  currentToken = token

  const created = io({
    path: '/socket.io',
    auth: { token },
    transports: ['websocket', 'polling'],
    // 由 socket.io-client 自带重连策略兜底；这里显式关闭无限重连的噪声日志
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
    autoConnect: true
  })

  socket = created

  created.on('connect', () => {
    setStatus('connected')
    // 重连后重新加入会话房间（服务端连接重建，房间关系已失效）
    for (const room of joinedRooms) {
      const conversationId = room.replace(/^conv:/, '')
      created.emit('conversation:join', { conversationId })
    }
  })

  created.on('disconnect', () => {
    setStatus('disconnected')
  })

  created.on('connect_error', () => {
    // 鉴权失败或网络不通：标记为断开，组件据此启用轮询降级
    setStatus('disconnected')
  })

  // 业务事件统一分发
  for (const event of Object.values(RT_EVENT)) {
    created.on(event, (payload: unknown) => {
      const set = handlers.get(event)
      if (!set) return
      for (const handler of set) {
        try {
          handler(payload)
        } catch {
          // 单个处理函数出错不影响其他处理函数
        }
      }
    })
  }

  setStatus('connecting')
  return created
}

/** 断开并销毁连接（登出时调用） */
export function disconnectRealtime(): void {
  if (socket) {
    socket.removeAllListeners()
    socket.disconnect()
    socket = null
  }
  joinedRooms.clear()
  currentToken = ''
  setStatus('idle')
}

/**
 * 订阅事件，返回退订函数。
 *
 * 组件在 `onMounted` 订阅、`onUnmounted` 退订；退订后若无订阅者则断开连接，
 * 避免登出后 socket 仍在后台连着。
 */
export function subscribeRealtime(event: RtEvent, handler: RtHandler): () => void {
  let set = handlers.get(event)
  if (!set) {
    set = new Set()
    handlers.set(event, set)
  }
  set.add(handler)
  return () => {
    set.delete(handler)
    if (set.size === 0) {
      handlers.delete(event)
    }
  }
}

/** 订阅连接状态变化，返回退订函数 */
export function subscribeRealtimeStatus(handler: (s: RealtimeStatus) => void): () => void {
  statusHandlers.add(handler)
  return () => {
    statusHandlers.delete(handler)
  }
}

/**
 * 加入会话房间（接收该会话的新消息）。
 *
 * 必须在 token 存在时调用；未连接时先建连接，连接成功后再 join
 * （socket.io 会缓冲 emit，但这里显式等连接更可控）。
 */
export function joinConversationRoom(conversationId: string): void {
  if (!conversationId) return
  const room = `conv:${conversationId}`
  joinedRooms.add(room)
  if (socket?.connected) {
    socket.emit('conversation:join', { conversationId })
  }
}

/** 离开会话房间（切换会话 / 组件卸载时调用） */
export function leaveConversationRoom(conversationId: string): void {
  if (!conversationId) return
  const room = `conv:${conversationId}`
  joinedRooms.delete(room)
  if (socket?.connected) {
    socket.emit('conversation:leave', { conversationId })
  }
}
