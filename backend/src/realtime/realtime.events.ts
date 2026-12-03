/** 实时通道事件名（卡 W-1，线①；业务侧统一从本文件取，避免字符串散落） */
export const RT_EVENT = {
  /** 新通知（G-1 push 后推给本人，顶栏铃铛实时刷新） */
  NOTIFICATION_NEW: 'notification:new',
  /** 会话新消息（线③ W-2 接入：发消息后推给会话房间） */
  MESSAGE_NEW: 'message:new',
  /** 会话已读（线③ W-2 接入：多端未读角标同步归零） */
  CONVERSATION_READ: 'conversation:read',
  /** 会议 AI 总结就绪（线③ M-1+ 接入） */
  MEETING_SUMMARY_READY: 'meeting:summary_ready',
} as const;

export type RtEvent = (typeof RT_EVENT)[keyof typeof RT_EVENT];
