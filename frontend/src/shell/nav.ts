// 全站外壳的导航定义（单一来源）：三层各自的侧栏入口、层级判定、作用域参数的拼法

export type Layer = 'me' | 'team' | 'project'
export type ScopeKind = 'project' | 'team'

/** 层级深度：个人 › 课题组 › 项目；页面过渡的方向由深浅差决定 */
export const LAYER_DEPTH: Record<Layer, number> = { me: 0, team: 1, project: 2 }
export const LAYER_LABEL: Record<Layer, string> = { me: '个人', team: '课题组', project: '项目' }

/** 图标底座的色相，与 IconTile 的 tint 取值一致 */
export type TileTint = 'cobalt' | 'sky' | 'teal' | 'amber' | 'coral' | 'violet' | 'peach'

export interface NavItem {
  /** 对应路由 name */
  key: string
  title: string
  path: string
  /** 图标名（components/glass/icons 的键） */
  icon: string
  /** 入口带哪种作用域参数；缺省表示不带 */
  scope?: ScopeKind
  /** 入口固定携带的参数 */
  query?: Record<string, string>
  /** 子层级条目（课题组 / 项目）用色点代替图标 */
  tint?: string
  /** 右侧的小字：我的角色、项目状态 */
  meta?: string
}

/** 侧栏里实际画出来的入口：路径已拼好作用域，子层级条目用色点代替图标 */
export interface SideItem {
  key: string
  title: string
  to: string
  /** 图标名；为空时画 tint 色点 */
  icon: string
  tint?: string
  /** 右侧的小字：我的角色、项目状态 */
  meta?: string
}

export interface SideGroup {
  label: string
  items: SideItem[]
  action?: { title: string; to: string }
}

export interface NavGroup {
  label: string
  items: NavItem[]
  /** 分组标题右侧的「+」入口 */
  action?: { title: string; to: string }
}

/** 私信 / 通知 / 好友：顶栏有带角标的入口，也挂在个人层的树里（当前页永远有一项亮着） */
export const SOCIAL_LINKS = [
  { key: 'chat', title: '私信', path: '/chat', icon: 'MessageCircle' },
  { key: 'notifications', title: '通知', path: '/notifications', icon: 'Bell' },
  { key: 'friends', title: '好友', path: '/friends', icon: 'Heart' }
] as const

/** 每一层的侧栏只列本层拥有的功能；同一个功能在两层各有一个入口时标题不同（审批 / 讨论 / 招募） */
export const LAYER_NAV: Record<Layer, NavGroup[]> = {
  me: [
    {
      label: '我',
      items: [
        {
          key: 'approvals',
          title: '待我审批',
          path: '/approvals',
          icon: 'Stamp',
          scope: 'team',
          query: { tab: 'inbox' }
        },
        {
          key: 'literatures',
          title: '文献',
          path: '/literatures',
          icon: 'BookOpen'
        },
        { key: 'messages', title: '协作消息', path: '/messages', icon: 'Inbox' },
        { key: 'community', title: '组队广场', path: '/community', icon: 'Handshake' },
        ...SOCIAL_LINKS.map((item) => ({
          key: item.key,
          title: item.title,
          path: item.path,
          icon: item.icon
        }))
      ]
    }
  ],
  team: [
    {
      label: '课题组',
      items: [
        { key: 'members', title: '成员', path: '/members', icon: 'Users', scope: 'team' },
        {
          key: 'approvals',
          title: '审批',
          path: '/approvals',
          icon: 'Stamp',
          scope: 'team',
          query: { tab: 'inbox' }
        },
        {
          key: 'contribution',
          title: '参与度画像',
          path: '/contribution',
          icon: 'Radar',
          scope: 'team'
        },
        {
          key: 'community',
          title: '招募',
          path: '/community',
          icon: 'Handshake',
          scope: 'team',
          query: { mine: 'true' }
        }
      ]
    }
  ],
  project: [
    {
      label: '项目',
      items: [
        { key: 'tasks', title: '任务看板', path: '/tasks', icon: 'SquareKanban', scope: 'project' },
        { key: 'gantt', title: '甘特图', path: '/gantt', icon: 'ChartGantt', scope: 'project' },
        {
          key: 'meetings',
          title: '会议',
          path: '/meetings',
          icon: 'CalendarDays',
          scope: 'project'
        },
        {
          key: 'achievements',
          title: '成果',
          path: '/achievements',
          icon: 'Award',
          scope: 'project'
        },
        {
          key: 'messages',
          title: '讨论',
          path: '/messages',
          icon: 'MessageCircle',
          scope: 'project'
        },
        {
          key: 'projects',
          title: '项目管理',
          path: '/projects',
          icon: 'Settings',
          scope: 'project'
        }
      ]
    }
  ]
}

/** 详情页的上一级页面：面包屑里补上它，侧栏里高亮它 */
export const DETAIL_PARENT: Record<string, { title: string; to: string }> = {
  'community-post': { title: '组队广场', to: '/community' }
}

/** 当前路由在某一层侧栏里的入口（面包屑与侧栏同一个名字）；没有就返回 null */
export function navItemOf(route: RouteLike, layer: Layer): NavItem | null {
  const name = String(route.name ?? '')
  for (const group of LAYER_NAV[layer]) {
    const hit = group.items.find((item) => item.key === name)
    if (hit) return hit
  }
  return null
}

/** 页面头的图标与色相（按路由 name） */
export const PAGE_FACE: Record<string, { icon: string; tint: TileTint }> = {
  home: { icon: 'House', tint: 'cobalt' },
  team: { icon: 'Users', tint: 'violet' },
  project: { icon: 'FolderKanban', tint: 'teal' },
  approvals: { icon: 'Stamp', tint: 'amber' },
  literatures: { icon: 'BookOpen', tint: 'sky' },
  messages: { icon: 'Inbox', tint: 'violet' },
  community: { icon: 'Handshake', tint: 'coral' },
  'community-post': { icon: 'Handshake', tint: 'coral' },
  members: { icon: 'Users', tint: 'violet' },
  contribution: { icon: 'Radar', tint: 'sky' },
  tasks: { icon: 'SquareKanban', tint: 'cobalt' },
  gantt: { icon: 'ChartGantt', tint: 'teal' },
  meetings: { icon: 'CalendarDays', tint: 'amber' },
  achievements: { icon: 'Award', tint: 'peach' },
  projects: { icon: 'Settings', tint: 'sky' },
  chat: { icon: 'MessageCircle', tint: 'violet' },
  notifications: { icon: 'Bell', tint: 'amber' },
  friends: { icon: 'Heart', tint: 'coral' },
  profile: { icon: 'User', tint: 'cobalt' },
  'user-profile': { icon: 'User', tint: 'cobalt' },
  'profile-settings': { icon: 'ShieldCheck', tint: 'sky' }
}

/** 三个 dashboard（个人 / 课题组 / 项目） */
export const DASH: Record<Layer, { name: string; title: string; icon: string }> = {
  me: { name: 'home', title: '首页', icon: 'House' },
  team: { name: 'team', title: '概览', icon: 'LayoutDashboard' },
  project: { name: 'project', title: '概览', icon: 'LayoutDashboard' }
}

export interface ScopeValues {
  projectId?: string | null
  teamId?: string | null
}

const SCOPE_KEY: Record<ScopeKind, keyof ScopeValues> = { project: 'projectId', team: 'teamId' }

/** 把入口与当前作用域拼成一条路径：有作用域就带上，没有就保持「全部」 */
export function scopedPath(
  path: string,
  scopeKind: ScopeKind | undefined,
  query: Record<string, string> | undefined,
  scope: ScopeValues
): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) params.set(key, value)
  const value = scopeKind ? scope[SCOPE_KEY[scopeKind]] : null
  if (scopeKind && value) params.set(SCOPE_KEY[scopeKind], value)
  const text = params.toString()
  return text ? `${path}?${text}` : path
}

type RouteLike = {
  name?: unknown
  path?: string
  meta?: { layer?: Layer | Layer[]; fill?: boolean }
  query?: Record<string, unknown>
  params?: Record<string, unknown>
}

/**
 * 当前页面属于哪一层：路由 meta.layer 只有一层就是它；写了两层（审批 / 消息 / 文献 / 广场这类
 * 两层共用的页面）时，看 URL 带的是哪一层的参数，都没带则落回第一层。
 */
export function resolveLayer(route: RouteLike): Layer {
  const meta = route.meta?.layer
  if (!meta) return 'me'
  if (!Array.isArray(meta)) return meta
  if (meta.length === 1) return meta[0]
  for (const layer of meta) {
    const key = layer === 'team' ? 'teamId' : layer === 'project' ? 'projectId' : null
    if (key && (route.query?.[key] || route.params?.[key])) return layer
  }
  return meta[0]
}

/** 满高页面（看板 / 消息 / 私信）：主列自己滚，不撑长整页 */
export function isFill(route: RouteLike): boolean {
  return route.meta?.fill === true
}

/** 从 URL（query 或路径参数）读一个字符串 id */
export function routeId(
  route: { query?: Record<string, unknown>; params?: Record<string, unknown> },
  key: string
): string | null {
  const value = route.query?.[key] ?? route.params?.[key]
  return typeof value === 'string' && value ? value : null
}
