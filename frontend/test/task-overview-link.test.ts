import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import ElementPlus, { ElMessageBox } from 'element-plus'
import TasksView from '@/views/TasksView.vue'

enableAutoUnmount(afterEach)
const mocks = vi.hoisted(() => ({
  projectsApi: { fetchProjects: vi.fn(), fetchProject: vi.fn() },
  tasksApi: { fetchTask: vi.fn(), fetchAllTasks: vi.fn() },
  teamsApi: { fetchTeamMembers: vi.fn() }
}))
vi.mock('@/api', () => mocks)

describe('概览任务链接接收与参数消费', () => {
  it('带项目和 taskId 进入时打开准确任务；清参数不会误关表单，刷新不重复弹窗', async () => {
    const project = {
      id: '3',
      teamId: '1',
      name: '项目甲',
      approvalStatus: 'none',
      taskTotal: 1,
      taskDone: 0
    }
    const task = {
      id: '7',
      projectId: '3',
      title: '概览点击的任务',
      description: '任务描述',
      assignees: [],
      priority: 'medium',
      status: 'todo',
      dueDate: '',
      sortOrder: 100
    }
    mocks.projectsApi.fetchProjects.mockResolvedValue({ list: [project], total: 1 })
    mocks.projectsApi.fetchProject.mockResolvedValue(project)
    mocks.tasksApi.fetchTask.mockResolvedValue(task)
    mocks.tasksApi.fetchAllTasks.mockResolvedValue([task])
    mocks.teamsApi.fetchTeamMembers.mockResolvedValue({ list: [] })
    const confirm = vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { render: () => null } }]
    })
    await router.push('/tasks?projectId=3&taskId=7&source=overview')
    const wrapper = mount(TasksView, { global: { plugins: [ElementPlus, router] } })
    await flushPromises()
    expect(mocks.tasksApi.fetchTask).toHaveBeenCalledExactlyOnceWith('7')
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(true)
    expect(wrapper.get('.el-dialog input').element).toHaveProperty('value', '概览点击的任务')
    expect(router.currentRoute.value.query).toEqual({ projectId: '3', source: 'overview' })
    expect(confirm).not.toHaveBeenCalled()
    wrapper.unmount()
    const refreshed = mount(TasksView, { global: { plugins: [ElementPlus, router] } })
    await flushPromises()
    expect(refreshed.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(false)
    expect(mocks.tasksApi.fetchTask).toHaveBeenCalledTimes(1)
  })
})
