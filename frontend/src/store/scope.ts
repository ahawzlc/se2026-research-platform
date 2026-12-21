import { computed, reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import type { MyTeamItem } from '@/api/teams'
import type { ProjectItem } from '@/api/projects'
import { tintOf, type Tint } from '@/shell/tints'

/**
 * 全站作用域（第 4 轮）：我加入的课题组、我能看到的项目，以及每一层最近一次选中的对象。
 * 页面里的作用域本身放在 URL（?projectId= / ?teamId=），这里只负责「名字去哪查」和「上次选的是谁」。
 */
export interface TeamScope extends MyTeamItem {
  tint: Tint
}

export interface ProjectScope extends ProjectItem {
  /** 所属课题组的色相，随课题组变 */
  tint: Tint
}

const STORE_KEY = 'se2026_scope'

function readLast(kind: 'project' | 'team'): string {
  try {
    return sessionStorage.getItem(`${STORE_KEY}.${kind}`) ?? ''
  } catch {
    return ''
  }
}
function writeLast(kind: 'project' | 'team', id: string): void {
  try {
    if (id) sessionStorage.setItem(`${STORE_KEY}.${kind}`, id)
    else sessionStorage.removeItem(`${STORE_KEY}.${kind}`)
  } catch {
    /* 隐私模式等场景下不可写：只影响「记住上次选择」 */
  }
}

export const useScopeStore = defineStore('scope', () => {
  const teams = ref<TeamScope[]>([])
  const projects = ref<ProjectScope[]>([])
  const loaded = ref(false)
  /** 每一层最近一次的作用域，只在本次浏览器会话内记住 */
  const last = reactive({ project: readLast('project'), team: readLast('team') })
  let inflight: Promise<void> | null = null

  const teamById = (id: string | null | undefined): TeamScope | null =>
    id ? (teams.value.find((team) => team.id === id) ?? null) : null
  const projectById = (id: string | null | undefined): ProjectScope | null =>
    id ? (projects.value.find((project) => project.id === id) ?? null) : null
  /** 某个课题组下的项目（不含待审批以外的过滤：立项中的项目也列出来，入口上标状态） */
  const projectsOf = (teamId: string | null | undefined): ProjectScope[] =>
    teamId ? projects.value.filter((project) => project.teamId === teamId) : []

  const hasTeams = computed(() => teams.value.length > 0)
  const hasProjects = computed(() => projects.value.length > 0)

  async function load(force = false): Promise<void> {
    if (inflight) return inflight
    if (loaded.value && !force) return
    inflight = (async () => {
      try {
        // 接口按需加载：页面单测只挂视图时，导入本 store 不会把请求层和路由一起拉进来
        const [{ fetchMyTeams }, { fetchProjects }] = await Promise.all([
          import('@/api/teams'),
          import('@/api/projects')
        ])
        const [teamList, projectPage] = await Promise.all([
          fetchMyTeams(),
          fetchProjects({ page: 1, size: 100 })
        ])
        teams.value = teamList.map((team) => ({ ...team, tint: tintOf(team.id) }))
        const tintOfTeam = (teamId: string): Tint =>
          teams.value.find((team) => team.id === teamId)?.tint ?? tintOf(teamId)
        projects.value = projectPage.list.map((project) => ({
          ...project,
          tint: tintOfTeam(project.teamId)
        }))
      } catch {
        // 提示由 Axios 拦截器统一给；外壳保持可用，页面各自呈现空态
      } finally {
        inflight = null
        loaded.value = true
      }
    })()
    return inflight
  }

  /** 记住某一层最近一次的作用域（空串表示清掉） */
  function remember(kind: 'project' | 'team', id: string): void {
    if (last[kind] === id) return
    last[kind] = id
    writeLast(kind, id)
  }

  return {
    teams,
    projects,
    loaded,
    last,
    hasTeams,
    hasProjects,
    teamById,
    projectById,
    projectsOf,
    load,
    remember
  }
})
