import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import GanttView from '@/views/GanttView.vue'

const mocks = vi.hoisted(() => {
  const resizeHeights: string[] = []
  const chart = {
    getDom: vi.fn(),
    resize: vi.fn(),
    setOption: vi.fn(),
    off: vi.fn(),
    on: vi.fn(),
    dispose: vi.fn()
  }
  return {
    projectsApi: {
      fetchProjects: vi.fn(),
      fetchProject: vi.fn(),
      fetchMilestones: vi.fn()
    },
    routerPush: vi.fn(),
    resizeHeights,
    chart,
    init: vi.fn()
  }
})

vi.mock('@/api', () => ({ projectsApi: mocks.projectsApi }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: mocks.routerPush }) }))
vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: mocks.init,
  graphic: { clipRectByRect: vi.fn() }
}))
vi.mock('echarts/charts', () => ({ CustomChart: {} }))
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {} }))
vi.mock('echarts/renderers', () => ({ CanvasRenderer: {} }))

const PROJECTS = [
  { id: 'many', teamId: '1', name: '多里程碑项目', startDate: '2026-12-01' },
  { id: 'few', teamId: '1', name: '少里程碑项目', startDate: '2026-12-01' }
].map((project) => ({
  ...project,
  description: '',
  status: 'planning' as const,
  approvalStatus: 'none' as const,
  endDate: '',
  memberCount: 1,
  milestoneTotal: 0,
  milestoneDone: 0,
  taskTotal: 0,
  taskTodo: 0,
  taskDoing: 0,
  taskDone: 0,
  createdAt: '2026-12-09 10:00:00'
}))

function milestones(projectId: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${projectId}-${index}`,
    projectId,
    name: `${projectId} 里程碑 ${index + 1}`,
    dueDate: `2026-12-${String(index + 10).padStart(2, '0')}`,
    status: 'pending' as const,
    createdAt: '2026-12-09 10:00:00'
  }))
}

describe('GanttView project height changes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.resizeHeights.length = 0
    mocks.chart.getDom.mockImplementation(() => mocks.init.mock.results[0]?.value?.dom)
    mocks.chart.resize.mockImplementation(() => {
      mocks.resizeHeights.push(mocks.init.mock.results[0]?.value?.dom.style.height ?? '')
    })
    mocks.init.mockImplementation((dom: HTMLElement) => ({
      ...mocks.chart,
      dom
    }))
    mocks.projectsApi.fetchProjects.mockResolvedValue({ list: PROJECTS, total: PROJECTS.length })
    mocks.projectsApi.fetchProject.mockImplementation(async (id: string) => ({
      ...PROJECTS.find((project) => project.id === id)!,
      members: []
    }))
    mocks.projectsApi.fetchMilestones.mockImplementation(async (id: string) =>
      id === 'many' ? milestones(id, 8) : milestones(id, 2)
    )
  })

  it('resizes the existing chart when switching from many milestones to few', async () => {
    const wrapper = mount(GanttView, { global: { plugins: [ElementPlus] } })
    await flushPromises()
    await vi.waitFor(() =>
      expect(wrapper.find('.chart-box').attributes('style')).toContain('612px')
    )

    const chartElement = wrapper.find('.chart-box').element
    expect(mocks.init).toHaveBeenCalledTimes(1)
    expect(mocks.resizeHeights).toContain('612px')

    await wrapper.findComponent({ name: 'ElSelect' }).setValue('few')
    await flushPromises()

    expect(wrapper.find('.chart-box').element).toBe(chartElement)
    expect(wrapper.find('.chart-box').attributes('style')).toContain('420px')
    expect(mocks.init).toHaveBeenCalledTimes(1)
    expect(mocks.resizeHeights.at(-1)).toBe('420px')

    await wrapper.findComponent({ name: 'ElSelect' }).setValue('many')
    await flushPromises()

    expect(wrapper.find('.chart-box').element).toBe(chartElement)
    expect(wrapper.find('.chart-box').attributes('style')).toContain('612px')
    expect(mocks.init).toHaveBeenCalledTimes(1)
    expect(mocks.resizeHeights.at(-1)).toBe('612px')
    wrapper.unmount()
  })
})
