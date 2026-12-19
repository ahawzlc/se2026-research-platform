import { computed, getCurrentInstance, watch, type ComputedRef, type Ref } from 'vue'
import { hasPinia } from '@/store/optional'
import { useScopeStore, type ProjectScope, type TeamScope } from '@/store/scope'
import { resolveLayer, routeId, type Layer, type ScopeKind } from './nav'

/**
 * 页面手里的作用域：只读 URL（?projectId= / ?teamId=，或 dashboard 的路径参数），
 * 改作用域就是改 URL 的这两个参数，侧栏、路径与页面头随之保持一致。
 * 没有参数就是「全部」，页面照旧展示自己能看到的全部内容。
 */
export interface Scope {
  /** 当前页面属于哪一层 */
  layer: ComputedRef<Layer>
  projectId: ComputedRef<string | null>
  teamId: ComputedRef<string | null>
  project: ComputedRef<ProjectScope | null>
  /** URL 里的课题组；没写时取所用项目所属的课题组 */
  team: ComputedRef<TeamScope | null>
  /** 改作用域：值为 null 表示去掉参数（全部），undefined 表示不动 */
  set(next: { projectId?: string | null; teamId?: string | null }): void
}

type RouteLike = {
  name?: unknown
  path?: string
  meta?: { title?: string; layer?: Layer | Layer[]; scope?: ScopeKind; fill?: boolean }
  query?: Record<string, unknown>
  params?: Record<string, unknown>
}

const appGlobals = () => getCurrentInstance()?.appContext.config.globalProperties

/**
 * 当前路由；没有路由（视图单测）时给一个空对象。
 * 全局属性上的 $route 是一次导航一份的快照，存下来之后只改地址参数（换作用域）时它不再更新，
 * 位置和高亮就停在旧页面上。所以这里返回一个「读属性时才去看当前路由」的代理：
 * 路由器的 currentRoute 是 ref，在 computed / watch 里读它会跟着每次导航更新。
 */
export function useOptionalRoute(): RouteLike {
  const router = appGlobals()?.$router as { currentRoute?: Ref<RouteLike> } | undefined
  const current = router?.currentRoute
  if (!current) return {}
  return new Proxy({} as RouteLike, {
    get: (_target, key: string | symbol) => current.value[key as keyof RouteLike],
    has: (_target, key: string | symbol) => key in current.value
  })
}

/** 路由器；没有路由时为 null */
export function useOptionalRouter() {
  return appGlobals()?.$router ?? null
}

export function useScope(): Scope {
  // 从全局属性取路由与地址栏：视图单测里既没装路由也没装 pinia，这里按最小可用降级，页面逻辑不受影响
  const route: RouteLike = useOptionalRoute()
  const router = useOptionalRouter()
  const store = hasPinia() ? useScopeStore() : null

  const layer = computed<Layer>(() => resolveLayer(route))
  const projectId = computed(() => routeId(route, 'projectId'))
  const teamId = computed(() => routeId(route, 'teamId'))
  const project = computed(() =>
    store && projectId.value ? store.projectById(projectId.value) : null
  )
  const team = computed(() => {
    if (!store) return null
    const own = teamId.value ? store.teamById(teamId.value) : null
    if (own) return own
    const fromProject = project.value?.teamId ?? null
    return fromProject ? store.teamById(fromProject) : null
  })

  function set(next: { projectId?: string | null; teamId?: string | null }): void {
    if (!router) return
    const query: Record<string, string> = {}
    for (const [key, value] of Object.entries(route.query ?? {})) {
      if (typeof value === 'string') query[key] = value
    }
    for (const key of ['projectId', 'teamId'] as const) {
      const value = next[key]
      if (value === undefined) continue
      if (value) query[key] = value
      else delete query[key]
    }
    void router.replace({ query })
  }

  return { layer, projectId, teamId, project, team, set }
}

/**
 * 把页面自己的「当前项目 / 当前课题组」和 URL 接起来：
 * - 进页面时先取 URL 上的（深链、侧栏入口带的作用域），页面再按自己的规则补默认值；
 * - 地址栏上的作用域变了（页面头胶囊切换）→ 写回页面并触发重载；
 * - 页面自己换了当前对象（新建后选中、列表里没有而回落）→ 写回地址栏，侧栏与路径随之同步。
 */
export function useSyncedScope(
  kind: 'project' | 'team',
  current: Ref<string>,
  reload?: () => void
): void {
  const scope = useScope()
  watch(
    kind === 'project' ? scope.projectId : scope.teamId,
    (id, previous) => {
      if (id === null || id === current.value) return
      current.value = id
      // 进页面那一次（previous 还没有值）只取地址栏上的作用域，不重载：页面挂载时自己会加载
      if (previous !== undefined) reload?.()
    },
    { immediate: true }
  )
  watch(current, (id) => {
    const onUrl = (kind === 'project' ? scope.projectId.value : scope.teamId.value) ?? ''
    if (onUrl !== id)
      scope.set(kind === 'project' ? { projectId: id || null } : { teamId: id || null })
  })
}

/** 课题组和项目有增减（建组 / 入组 / 退出 / 新建项目）后调一次，让侧栏与跳转列表跟上 */
export function refreshScope(): void {
  if (hasPinia()) void useScopeStore().load(true)
}
