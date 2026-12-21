/**
 * 个人主页与好友相关接口（线③ 卡 E-3）。
 *
 * 术语说明：
 *   - publicUid：对外展示的 UID（形如 U0000000123），创建后不可变，可用于搜索与加好友；
 *   - profileVisibility：主页可见范围 public / friends / private；
 *   - relation：我与该用户的关系 none / pending_sent / pending_received / friends。
 */
import { http } from './request'

/** 主页可见范围 */
export type ProfileVisibility = 'public' | 'friends' | 'private'

/** 个人主页板块展示开关取值：1 展示 / 0 仅本人可见（Issue #132） */
export type ProfileSectionToggle = 0 | 1

/** 我与某用户的关系 */
export type UserRelation = 'none' | 'pending_sent' | 'pending_received' | 'friends'

export interface UserProfile {
  id: string
  /**
   * 登录名。
   *
   * **只有看自己时后端才返回**（`isSelf === true`），
   * 看别人的主页时是 undefined —— 引入 UID 的理由之一就是「登录名不愿被展示」。
   * 展示时用 `nickname || publicUid` 兜底。
   */
  username?: string
  nickname: string
  avatar: string
  publicUid: string
  /**
   * 简介 / 注册时间 / 可见范围。
   *
   * **只有本人、好友、同课题组的查看者能拿到**（Issue #79）：
   * 无关登录用户（含按自增 id 枚举）只返回基础身份字段，这几个是 undefined。
   */
  bio?: string
  profileVisibility?: ProfileVisibility
  createdAt?: string
  /** 个人主页板块展示开关（仅本人视角返回）：1 展示 / 0 仅本人可见 */
  profileShowTeams?: ProfileSectionToggle
  profileShowAchievements?: ProfileSectionToggle
  profileShowStats?: ProfileSectionToggle
  /** 个人画像可见度（仅本人视角返回）：full / coarse / hidden */
  profilePortraitVisibility?: ProfilePortraitVisibility
  relation: UserRelation
  isSelf: boolean
}

/** 个人画像三档可见度 */
export type ProfilePortraitVisibility = 'full' | 'coarse' | 'hidden'

export interface UpdateProfilePayload {
  nickname?: string
  avatar?: string
  bio?: string
  profileVisibility?: ProfileVisibility
  profileShowTeams?: ProfileSectionToggle
  profileShowAchievements?: ProfileSectionToggle
  profileShowStats?: ProfileSectionToggle
  profilePortraitVisibility?: ProfilePortraitVisibility
}

/** 主页「加入的课题组」板块条目 */
export interface ProfileSectionTeam {
  id: string
  name: string
  role: string
  joinedAt: string
}

/** 主页「取得的成果」板块条目 */
export interface ProfileSectionAchievement {
  id: string
  title: string
  type: string
  projectName: string
  approvalStatus: string
  createdAt: string
}

export interface ProfileSectionAchievements {
  total: number
  list: ProfileSectionAchievement[]
}

export interface ProfileSectionDimension {
  key: string
  label: string
  count: number
}

export interface ProfileSectionTeamStat {
  name: string
  count: number
}

export interface ProfileSectionStats {
  totalEvents: number
  activeDays: number
  dimensions: ProfileSectionDimension[]
  teams: ProfileSectionTeamStat[]
}

/** 画像热力图里的一格 */
export interface ProfilePortraitDay {
  date: string
  /** 0-4 档位 */
  level: number
  /** 当日事件数：coarse 档不返回 */
  count?: number
  /** 六维拆分：coarse 档不返回 */
  counts?: Record<string, number>
}

/** 画像里的方向标签 */
export interface ProfilePortraitTag {
  tag: string
  count: number
  selected: boolean
}

/** 个人画像板块 */
export interface ProfileSectionPortrait {
  /** 他人视角的粒度；本人恒为 full */
  mode: 'full' | 'coarse'
  days: ProfilePortraitDay[]
  months: { column: number; label: string }[]
  tags: ProfilePortraitTag[]
  /** 以下仅 full 档返回 */
  totalEvents?: number
  activeDays?: number
  streak?: number
  bestDay?: { date: string; count: number }
}

/** 标签候选（本人设置面板） */
export interface ProfileTagCandidates {
  available: { tag: string; count: number }[]
  /** 预设研究方向（只作可选清单，不自动填充） */
  presets: string[]
  selected: string[]
  defaults: string[]
}

export interface ProfileShowSettings {
  teams: boolean
  achievements: boolean
  stats: boolean
  /** 画像三档当前值（旧快照可能不带，缺省按 full 处理） */
  portrait?: string
}

/** GET /users/:id/profile-sections 返回体 */
export interface ProfileSections {
  /** 仅本人视角返回 */
  showSettings?: ProfileShowSettings
  teams?: ProfileSectionTeam[]
  achievements?: ProfileSectionAchievements
  stats?: ProfileSectionStats
  /** 个人画像：hidden 档不返回 */
  portrait?: ProfileSectionPortrait
}

export interface FriendItem {
  id: string
  /** 后端不返回登录名（好友列表可能被他人看到） */
  nickname: string
  avatar: string
  publicUid: string
  bio: string
}

export interface FriendRequestItem extends FriendItem {
  /** 申请记录 id，同意/拒绝时传这个 */
  requestId: string
  createdAt: string
  /** incoming = 对方申请我；outgoing = 我申请对方 */
  direction: 'incoming' | 'outgoing'
}

/** 我的主页 */
export function fetchMyProfile() {
  return http.get<UserProfile>('/api/v1/users/me')
}

/** 更新我的主页资料（UID 与用户名不可改） */
export function updateMyProfile(payload: UpdateProfilePayload) {
  return http.put<UserProfile>('/api/v1/users/me', payload)
}

/** 按 UID 查用户（加好友前先确认对方存在） */
export function fetchUserByUid(uid: string) {
  return http.get<UserProfile>('/api/v1/users/by-uid', { params: { uid } })
}

/** 查看他人主页（可见范围由对方设置决定） */
export function fetchUserProfile(id: string) {
  return http.get<UserProfile>(`/api/v1/users/${id}`)
}

/** 个人主页内容板块（课题组/成果/参与足迹/画像；Issue #132、个人画像 v1） */
export function fetchProfileSections(userId: string) {
  return http.get<ProfileSections>(`/api/v1/users/${userId}/profile-sections`)
}

/** 画像下钻里的一条事件 */
export interface ProfilePortraitEvent {
  /** 北京时间 yyyy-MM-dd HH:mm:ss */
  at: string
  type: string
  dimension: string | null
  title: string
  projectName: string
}

/** 画像下钻：某一天的汇总与明细 */
export interface ProfilePortraitDayDetail {
  date: string
  count: number
  counts: Record<string, number>
  /** coarse 档为空数组 */
  events: ProfilePortraitEvent[]
}

/** 画像热力图某一天的明细（date 为北京时间 yyyy-MM-dd） */
export function fetchProfilePortraitDay(userId: string, date: string) {
  return http.get<ProfilePortraitDayDetail>(
    `/api/v1/users/${userId}/profile-portrait/day`,
    { params: { date } }
  )
}

/** 画像标签候选（我的文献标签 + 已勾选 + 默认值） */
export function fetchProfileTagCandidates() {
  return http.get<ProfileTagCandidates>('/api/v1/users/me/profile-tag-candidates')
}

/** 保存画像展示标签（全量覆盖，幂等） */
export function updateProfileTags(tags: string[]) {
  return http.put<ProfileTagCandidates>('/api/v1/users/me/profile-tags', { tags })
}

/** 我的好友列表 */
export function fetchFriends() {
  return http.get<{ list: FriendItem[]; total: number }>('/api/v1/friends')
}

/** 好友申请列表（收到的 + 发出的） */
export function fetchFriendRequests() {
  return http.get<{ incoming: FriendRequestItem[]; outgoing: FriendRequestItem[] }>(
    '/api/v1/friends/requests'
  )
}

/** 通过 UID 发起好友申请 */
export function createFriendRequest(uid: string) {
  return http.post<FriendRequestItem>('/api/v1/friends/requests', { uid })
}

/** 同意好友申请 */
export function acceptFriendRequest(requestId: string) {
  return http.post<FriendItem>(`/api/v1/friends/requests/${requestId}/accept`)
}

/** 拒绝好友申请 */
export function rejectFriendRequest(requestId: string) {
  return http.post<void>(`/api/v1/friends/requests/${requestId}/reject`)
}

/** 撤回我发出的好友申请（仅申请方本人、仅 pending） */
export function withdrawFriendRequest(requestId: string) {
  return http.delete<void>(`/api/v1/friends/requests/${requestId}`)
}

/** 删除好友（逻辑删除，双方同时不可见） */
export function removeFriend(id: string) {
  return http.delete<void>(`/api/v1/friends/${id}`)
}
