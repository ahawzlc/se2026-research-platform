import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ProjectView from '@/views/home/ProjectView.vue'
import TeamView from '@/views/home/TeamView.vue'

enableAutoUnmount(afterEach)
const mocks = vi.hoisted(() => ({
  api: {
    tasksApi: { fetchTasks: vi.fn() },
    projectsApi: { fetchMilestones: vi.fn(), fetchProjectMembers: vi.fn() },
    achievementsApi: { fetchAchievements: vi.fn() },
    literaturesApi: { fetchLiteratures: vi.fn() },
    meetingsApi: { fetchMeetings: vi.fn() },
    teamsApi: { fetchTeamMembers: vi.fn() },
    approvalsApi: { fetchApprovals: vi.fn() }
  },
  stats: { fetchParticipation: vi.fn(), fetchParticipationDetails: vi.fn() }
}))
const project = {
  id: 'p1',
  name: '项目甲',
  teamId: 't1',
  status: 'active',
  approvalStatus: 'none',
  taskTotal: 1,
  taskTodo: 1,
  taskDoing: 0,
  taskDone: 0,
  milestoneTotal: 0,
  milestoneDone: 0
}
const team = { id: 't1', name: '课题组甲', role: 'member', tint: 'violet', memberCount: 0 }
vi.mock('@/api', () => mocks.api)
vi.mock('@/api/stats', () => mocks.stats)
vi.mock('@/shell/useScope', () => ({
  useScope: () => ({ projectId: ref('p1'), teamId: ref('t1') })
}))
vi.mock('@/store/scope', () => ({
  useScopeStore: () => ({
    load: async () => {},
    projectById: () => project,
    teamById: () => team,
    projectsOf: () => [project]
  })
}))
vi.mock('@/components/glass/UserLink.vue', () => ({
  default: { template: '<span><slot /></span>' }
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.api.tasksApi.fetchTasks.mockResolvedValue({
    list: [{ id: 'task7', title: '具体任务', status: 'todo' }],
    total: 1
  })
  mocks.api.projectsApi.fetchMilestones.mockResolvedValue([])
  mocks.api.projectsApi.fetchProjectMembers.mockResolvedValue([])
  mocks.api.achievementsApi.fetchAchievements.mockResolvedValue({
    list: [{ id: 'ach8', title: '具体成果', type: 'paper', approvalStatus: 'none', members: [] }],
    total: 1
  })
  mocks.api.literaturesApi.fetchLiteratures.mockResolvedValue({
    list: [{ id: 'lit9', title: '具体文献', readStatus: 'unread', createdAt: '2026-12-01' }],
    total: 1
  })
  mocks.api.meetingsApi.fetchMeetings.mockResolvedValue({
    list: [
      {
        id: 'mtg10',
        projectId: 'p1',
        title: '具体会议',
        heldAt: '2026-12-22 10:00:00',
        location: ''
      }
    ],
    total: 1
  })
  mocks.api.teamsApi.fetchTeamMembers.mockResolvedValue({ list: [], total: 0 })
  mocks.api.approvalsApi.fetchApprovals.mockResolvedValue({ list: [], total: 0 })
  mocks.stats.fetchParticipation.mockResolvedValue({ members: [] })
  mocks.stats.fetchParticipationDetails.mockResolvedValue({ list: [], total: 0 })
})

async function render(component: typeof ProjectView | typeof TeamView, url: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { render: () => null } }]
  })
  await router.push(url)
  const wrapper = mount(component, {
    global: {
      plugins: [router],
      stubs: { DashGreeting: true, ProjectCard: true, AvatarStack: true, AvatarFace: true }
    }
  })
  await flushPromises()
  return { wrapper, router }
}

describe('概览具体记录直达', () => {
  it('项目四类记录都带具体 id；栏目仍只带项目范围', async () => {
    const { wrapper, router } = await render(ProjectView, '/projects/p1')
    expect(wrapper.get('.board-card').attributes('href')).toBe('/tasks?projectId=p1&taskId=task7')
    expect(wrapper.get('.meeting').attributes('href')).toBe(
      '/meetings?projectId=p1&meetingId=mtg10'
    )
    expect(wrapper.get('[aria-labelledby="h-achievements"] .row').attributes('href')).toBe(
      '/achievements?projectId=p1&id=ach8'
    )
    expect(wrapper.get('[aria-labelledby="h-literature"] .row').attributes('href')).toBe(
      '/literatures?projectId=p1&id=lit9'
    )
    for (const [heading, path] of [
      ['h-board', 'tasks'],
      ['h-meetings', 'meetings'],
      ['h-achievements', 'achievements'],
      ['h-literature', 'literatures']
    ]) {
      expect(wrapper.get(`[aria-labelledby="${heading}"] .panel-more`).attributes('href')).toBe(
        `/${path}?projectId=p1`
      )
    }
    await wrapper.get('.meeting').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ projectId: 'p1', meetingId: 'mtg10' })
  })

  it('课题组近期会议也直达该场会议', async () => {
    const { wrapper } = await render(TeamView, '/teams/t1')
    expect(wrapper.get('.meeting').attributes('href')).toBe(
      '/meetings?projectId=p1&meetingId=mtg10'
    )
  })
})
