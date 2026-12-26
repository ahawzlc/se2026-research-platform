/**
 * 协作消息（C-5）。接口契约见 docs/01「协作沟通」一节：
 * 消息不产生任何埋点（红线 1）；未读汇总按 SRS 口径前端 30 秒轮询。
 * B-3 任务评论复用的 comment 类型会话也会出现在会话列表里（unreadCount 恒为 0）。
 */
import { http } from './request'
import type { PageQuery, PageResult } from './types'

/** 会话类型（docs/02 conversation.type） */
export type ConversationType = 'comment' | 'group' | 'private' | 'meeting'

/** 会话条目（含最后一条消息预览与未读数） */
export interface ConversationItem {
  id: string
  type: ConversationType
  title: string
  refType: string
  refId: string
  /** 无消息时为空字符串 */
  lastMessage: string
  lastMessageAt: string
  /** comment 类型恒为 0 */
  unreadCount: number
  updatedAt: string
  /**
   * 所属课题组 id（Issue #68 C-1）。
   *
   * 锚定在项目 / 会议 / 任务上的会话有唯一归属；私信没有（双方可能同属多个组），
   * 故私信与「无归属」的会话这里为空串。
   */
  teamId: string
  /** 所属课题组名称；查不到时为空字符串 */
  teamName: string
  /**
   * 私信对端 userId（Issue #138）；非 private 会话为空字符串。
   * 会话列表用它把头像/昵称链到 /profile/:userId。
   */
  peerUserId: string
}

/**
 * 私信候选条目（Issue #68 C-1）。
 *
 * 按课题组分组返回：同一个人可能同时在多个课题组，
 * 所以同一人会出现多次，各挂各的组。
 */
export interface ChatCandidateItem {
  userId: string
  nickname: string
  avatar: string
  publicUid: string
  teamId: string
  teamName: string
  /** **他在该组里的角色**：owner / admin / member（不是「我与他的关系」） */
  role: string
  /** 是否是我的好友 */
  isFriend: boolean
}

/** 可被消息引用的对象类型（Issue #70 C-2） */
export type MessageRefType = 'project' | 'achievement' | 'literature' | 'task'

/**
 * 消息引用的对象（Issue #70 C-2）。
 *
 * 落在 `message.refs` JSON 列（卡 A-1 冻结版）：一条消息可引用多个对象。
 * 引用目标被删除时 `deleted` 为 true 且没有 title / projectName——
 * 前端此时显示「引用内容已删除」，不给死链。
 */
export interface MessageRef {
  type: MessageRefType
  id: string
  title: string
  /** 引用对象所属项目名（卡片副标题）；项目本身为空串 */
  projectName: string
  /** 目标已被删除 → true */
  deleted: boolean
}

/**
 * 引用目标检索结果（Issue #70 C-2）。
 *
 * 与 `MessageRef` 同结构但**没有 deleted**——检索结果必然存在。
 */
export interface MessageRefSearchItem {
  type: MessageRefType
  id: string
  title: string
  /** 引用对象所属项目名（卡片副标题）；项目本身为空串 */
  projectName: string
}

/** 消息条目（按时间正序返回） */
export interface MessageItem {
  id: string
  conversationId: string
  senderId: string
  senderName: string
  content: string
  msgType: string
  /** 附件（msgType=file 时有值）；附件被删除后后端不下发此字段 */
  file?: {
    id: string
    originalName: string
    url: string
    /** 字节数，后端 BIGINT 序列化后为字符串 */
    size: string
    mimeType: string
  }
  /**
   * 引用的对象列表（Issue #70 C-2）。
   *
   * 没有引用时为空数组。目标已被删除的条目仍在（`deleted: true`），
   * 前端据此显示「引用内容已删除」而不是静默吞掉。
   */
  refs: MessageRef[]
  createdAt: string
}

/** 未读汇总条目（30s 轮询返回体） */
export interface UnreadItem {
  conversationId: string
  unreadCount: number
}

/** 会话列表（按最近活动倒序，含未读数；仅自己参与的会话） */
export function fetchConversations(
  query?: PageQuery & { type?: ConversationType; teamId?: string }
) {
  return http.get<PageResult<ConversationItem>>('/api/v1/conversations', { params: query })
}

/**
 * 私信候选列表（Issue #68 C-1 /chat 左栏「同组成员」）。
 *
 * 按课题组分组返回，同一个人可能出现在多个组里。
 */
export function fetchChatCandidates() {
  return http.get<ChatCandidateItem[]>('/api/v1/conversations/chat/candidates')
}

/** 创建/获取项目讨论区（一个项目一个 group 会话） */
export function ensureGroupConversation(projectId: string) {
  return http.post<ConversationItem>('/api/v1/conversations/group', { projectId })
}

/** 创建/获取会议讨论区（线③ 卡 F-1；一个会议一个 meeting 会话） */
export function ensureMeetingConversation(meetingId: string) {
  return http.post<ConversationItem>('/api/v1/conversations/meeting', { meetingId })
}

/**
 * 会议讨论区是否只读（会议已结束或已删除 → true，前端据此禁用输入框）
 *
 * reason 用于给用户不同的说明文案（已结束 / 已删除），空串表示可发言。
 */
export function fetchMeetingDiscussionReadOnly(conversationId: string) {
  return http.get<{ readOnly: boolean; reason: string }>(
    `/api/v1/conversations/meeting/${conversationId}/readonly`
  )
}

/** 创建/获取私信会话（线③ 卡 E-3：不再要求同组；非好友每方向限发 1 条） */
export function ensurePrivateConversation(peerUserId: string) {
  return http.post<ConversationItem>('/api/v1/conversations/private', { peerUserId })
}

/**
 * 按 UID 打开/创建私信会话（线③ 卡 E-3）。
 * 好友页与个人主页只有对方 UID，故提供按 UID 的入口。
 */
export function openPrivateConversationByUid(uid: string) {
  return http.post<ConversationItem>('/api/v1/conversations/private-with', { uid })
}

/** 会话详情（含未读数） */
export function fetchConversation(id: string) {
  return http.get<ConversationItem>(`/api/v1/conversations/${id}`)
}

/** 会话消息列表（时间正序；limit 1–200，默认 50） */
export function fetchMessages(id: string, limit = 50) {
  return http.get<MessageItem[]>(`/api/v1/conversations/${id}/messages`, { params: { limit } })
}

/**
 * 发送消息（content 1–2000 字符；零埋点）
 *
 * 带 `fileId` 时为**文件消息**（线③ 收尾）：附件本体在 file 表，
 * content 存一句说明（如「会议纪要」）。fileId 必须是**自己**上传的附件。
 *
 * 带 `refs` 时为**引用消息**（Issue #70 C-2）：引用项目 / 成果 / 文献，
 * 后端写入 `message.refs` JSON 列（卡 A-1 冻结版），不新增表结构。
 * 一条消息可引用多个对象；UI 单卡片时传单元素数组即可。
 */
export function sendMessage(
  id: string,
  content: string,
  fileId?: string,
  refs?: Array<{ type: MessageRefType; id: string }>
) {
  return http.post<MessageItem>(`/api/v1/conversations/${id}/messages`, {
    content,
    ...(fileId ? { fileId } : {}),
    ...(refs && refs.length > 0 ? { refs } : {})
  })
}
/**
 * 引用目标检索（Issue #70 C-2）。
 *
 * 一次拿回项目 / 成果 / 文献三类候选，只含当前用户可见的。
 */
export function fetchMessageRefs(query?: { keyword?: string; type?: MessageRefType }) {
  return http.get<MessageRefSearchItem[]>('/api/v1/conversations/refs/search', { params: query })
}

/** 未读消息汇总（前端 30s 轮询） */
export function fetchUnread() {
  return http.get<UnreadItem[]>('/api/v1/conversations/unread')
}

/** 标记会话已读（推进 lastReadAt） */
export function markRead(id: string) {
  return http.post<{ ok: boolean }>(`/api/v1/conversations/${id}/read`)
}
