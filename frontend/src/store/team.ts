import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { teamsApi } from '@/api'
import type { MyTeamItem } from '@/api/teams'

const TEAM_STORAGE_KEY = 'se2026_current_team_id'

/**
 * 全局课题组上下文（Issue #60 U-1）：
 * 供顶栏课题组切换器与后续各业务页（消息多组筛选、项目/审批等）共享当前选中的课题组。
 * currentTeamId 为空串表示「全部课题组」。
 */
export const useTeamStore = defineStore('team', () => {
  const teams = ref<MyTeamItem[]>([])
  const currentTeamId = ref<string>(localStorage.getItem(TEAM_STORAGE_KEY) ?? '')
  const loaded = ref(false)

  const currentTeam = computed<MyTeamItem | null>(
    () => teams.value.find((t) => t.id === currentTeamId.value) ?? null
  )

  function setCurrentTeamId(id: string): void {
    currentTeamId.value = id
    if (id) {
      localStorage.setItem(TEAM_STORAGE_KEY, id)
    } else {
      localStorage.removeItem(TEAM_STORAGE_KEY)
    }
  }

  async function loadTeams(): Promise<void> {
    try {
      const list = await teamsApi.fetchMyTeams()
      teams.value = list
      loaded.value = true
      // 若缓存的课题组已退出或解散，自动回落到「全部课题组」
      if (currentTeamId.value && !list.some((t) => t.id === currentTeamId.value)) {
        setCurrentTeamId('')
      }
    } catch {
      // 静默失败，不阻断页面主流程
    }
  }

  function reset(): void {
    teams.value = []
    loaded.value = false
    setCurrentTeamId('')
  }

  return { teams, currentTeamId, currentTeam, loaded, setCurrentTeamId, loadTeams, reset }
})
