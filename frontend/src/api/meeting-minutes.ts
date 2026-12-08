import { http } from './request'

/** 纪要来源：manual 人工填写 / discussion 讨论区生成 / document 上传文档生成 / audio 上传音频生成 */
export type MinutesSource = 'manual' | 'discussion' | 'document' | 'audio'

/** 纪要生成状态：none 未生成 / pending 生成中 / ready 已生成 / failed 失败 */
export type SummaryStatus = 'none' | 'pending' | 'ready' | 'failed'

/** 会议纪要详情 */
export interface MeetingMinutes {
  /** 纪要正文（Markdown） */
  minutes: string
  /** 来源；无纪要时为空串 */
  minutesSource: MinutesSource | ''
  /** 最后更新人 id */
  minutesUpdatedBy: string
  /** 最后更新时间 */
  minutesUpdatedAt: string
  /** 生成状态（后端字段 minutes_status） */
  minutesStatus: SummaryStatus
  /** 失败原因；成功时为空串（后端字段 minutes_error） */
  minutesError: string
  /** 结构化待办（每条带 "- [ ] " 前缀） */
  todos: string[]
  /** 主题 */
  topic: string
  /** 结论 */
  conclusion: string
  /** 是否已配置 AI（前端据此显示/隐藏「AI 总结」按钮） */
  aiEnabled: boolean
}

/** 待办转任务的结果 */
export interface TodosToTasksResult {
  /** 新建的任务 id */
  created: string[]
  /** 因同名已存在而跳过的待办标题 */
  skipped: string[]
}

/** 读取会议纪要 */
export function fetchMeetingMinutes(meetingId: string) {
  return http.get<MeetingMinutes>(`/api/v1/meetings/${meetingId}/minutes`)
}

/** 人工填写 / 编辑纪要 */
export function saveMeetingMinutes(meetingId: string, minutes: string) {
  return http.put<MeetingMinutes>(`/api/v1/meetings/${meetingId}/minutes`, { minutes })
}

/** AI 自动总结（失败时后端写 minutes_error，不抛 500） */
export function summarizeMeetingMinutes(meetingId: string) {
  return http.post<MeetingMinutes>(`/api/v1/meetings/${meetingId}/minutes/summarize`)
}

/** 上传会议材料（文档 / 音频）并总结 */
export function uploadMeetingMaterial(meetingId: string, fileId: string) {
  return http.post<MeetingMinutes>(`/api/v1/meetings/${meetingId}/minutes/upload`, { fileId })
}

/** 一键把纪要待办转成看板任务 */
export function todosToTasks(meetingId: string) {
  return http.post<TodosToTasksResult>(`/api/v1/meetings/${meetingId}/minutes/todos-to-tasks`)
}
