/**
 * 课题组上下文 store 测试（Issue #60 U-1）。
 *
 * 覆盖：
 *  - setCurrentTeamId 持久化到 localStorage，空串清除；
 *  - loadTeams 后缓存 id 失效（已退出/解散）时回落「全部课题组」；
 *  - loadTeams 失败静默不抛错；reset 清空并清除持久化。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mocks = vi.hoisted(() => ({
  teamsApi: { fetchMyTeams: vi.fn() }
}))

vi.mock('@/api', () => ({ teamsApi: mocks.teamsApi }))

import { useTeamStore } from '@/store/team'
import type { MyTeamItem } from '@/api/teams'

function team(id: string, role = 'member'): MyTeamItem {
  return { id, name: `组${id}`, description: '', role, joinedAt: '2026-12-01 10:00:00' }
}

describe('team store（Issue #60）', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('setCurrentTeamId 持久化，空串清除', () => {
    const store = useTeamStore()
    store.setCurrentTeamId('7')
    expect(store.currentTeamId).toBe('7')
    expect(localStorage.getItem('se2026_current_team_id')).toBe('7')

    store.setCurrentTeamId('')
    expect(store.currentTeamId).toBe('')
    expect(localStorage.getItem('se2026_current_team_id')).toBeNull()
  })

  it('loadTeams：缓存 id 已失效时回落全部课题组', async () => {
    localStorage.setItem('se2026_current_team_id', 'gone')
    mocks.teamsApi.fetchMyTeams.mockResolvedValue([team('1', 'owner'), team('2')])
    const store = useTeamStore()

    await store.loadTeams()

    expect(store.teams.map((t) => t.id)).toEqual(['1', '2'])
    expect(store.currentTeamId).toBe('')
    expect(localStorage.getItem('se2026_current_team_id')).toBeNull()
  })

  it('loadTeams：有效缓存保持选中并能解析 currentTeam', async () => {
    localStorage.setItem('se2026_current_team_id', '2')
    mocks.teamsApi.fetchMyTeams.mockResolvedValue([team('1', 'owner'), team('2')])
    const store = useTeamStore()

    await store.loadTeams()

    expect(store.currentTeam?.id).toBe('2')
    expect(store.currentTeam?.name).toBe('组2')
  })

  it('loadTeams 失败静默不抛错', async () => {
    mocks.teamsApi.fetchMyTeams.mockRejectedValue(new Error('网络失败'))
    const store = useTeamStore()
    await expect(store.loadTeams()).resolves.toBeUndefined()
    expect(store.loaded).toBe(false)
  })

  it('reset 清空列表与持久化', async () => {
    mocks.teamsApi.fetchMyTeams.mockResolvedValue([team('1')])
    const store = useTeamStore()
    await store.loadTeams()
    store.setCurrentTeamId('1')

    store.reset()

    expect(store.teams).toHaveLength(0)
    expect(store.currentTeamId).toBe('')
    expect(localStorage.getItem('se2026_current_team_id')).toBeNull()
  })
})
