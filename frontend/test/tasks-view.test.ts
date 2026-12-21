import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import ElementPlus, { ElMessageBox } from 'element-plus'
import TasksView from '@/views/TasksView.vue'
import type { TaskItem, TaskPayload, TaskStatus } from '@/api/tasks'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({
  tasksApi: {
    fetchTasks: vi.fn(),
    fetchAllTasks: vi.fn(),
    updateTask: vi.fn(),
    updateTaskStatus: vi.fn(),
    updateTaskOrder: vi.fn(),
    createTask: vi.fn()
  },
  projectsApi: { fetchProjects: vi.fn(), fetchProject: vi.fn() },
  teamsApi: { fetchTeamMembers: vi.fn() }
}))

vi.mock('@/api', () => mocks)
vi.mock('@/api/tasks', () => ({ fetchTasks: mocks.tasksApi.fetchTasks }))
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }) }))

let task: TaskItem

function project() {
  return {
    id: '3',
    teamId: '1',
    name: '状态编辑验收项目',
    approvalStatus: 'none',
    taskTotal: 1,
    taskDone: task.status === 'done' ? 1 : 0
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  task = {
    id: '7',
    projectId: '3',
    projectName: '状态编辑验收项目',
    title: '待编辑的任务',
    description: '',
    assignees: [],
    status: 'todo',
    priority: 'medium',
    dueDate: '',
    sortOrder: 100,
    createdAt: '2026-12-14 10:00:00'
  }
  mocks.projectsApi.fetchProjects.mockImplementation(async () => ({ list: [project()], total: 1 }))
  mocks.projectsApi.fetchProject.mockImplementation(async () => project())
  mocks.teamsApi.fetchTeamMembers.mockResolvedValue({ list: [], total: 0 })
  mocks.tasksApi.fetchTasks.mockImplementation(async () => ({ list: [{ ...task }], total: 1 }))
  // 看板经 tasksApi.fetchAllTasks 取全量；逐页读取由 legacy f3 回归覆盖，这里一页取完
  mocks.tasksApi.fetchAllTasks.mockImplementation(
    async () => (await mocks.tasksApi.fetchTasks()).list
  )
  mocks.tasksApi.updateTask.mockImplementation(async (_id: string, payload: Partial<TaskItem>) => {
    Object.assign(task, payload)
    return { ...task }
  })
  mocks.tasksApi.updateTaskStatus.mockImplementation(async (_id: string, status: TaskStatus) => {
    task.status = status
    return { ...task }
  })
  mocks.tasksApi.updateTaskOrder.mockImplementation(async () => ({ ...task }))
  mocks.tasksApi.createTask.mockImplementation(async (payload: TaskPayload) => {
    Object.assign(task, payload)
    return { ...task }
  })
})

async function mountView() {
  const wrapper = mount(TasksView, { global: { plugins: [ElementPlus] } })
  await flushPromises()
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof mountView>>

async function clickButton(wrapper: Wrapper, label: string) {
  const button = wrapper.findAll('button').find((button) => button.text() === label)
  if (!button) throw new Error(`找不到按钮：${label}`)
  await button.trigger('click')
  await flushPromises()
}

function statusGroup(wrapper: Wrapper) {
  const item = wrapper.findAllComponents({ name: 'ElFormItem' }).find((item) => {
    return ['状态', '初始状态'].includes(item.props('label'))
  })
  if (!item) throw new Error('找不到状态表单项')
  return item.findComponent({ name: 'ElRadioGroup' })
}

async function setStatus(wrapper: Wrapper, status: TaskStatus) {
  statusGroup(wrapper).vm.$emit('update:modelValue', status)
  await nextTick()
}

function expectBoard(wrapper: Wrapper, status: TaskStatus) {
  const keys = ['todo', 'doing', 'done']
  for (const [index, column] of wrapper.findAll('.kanban-column').entries()) {
    expect(column.find('.column-count').text()).toBe(keys[index] === status ? '1' : '0')
    expect(column.findAll('.task-card')).toHaveLength(keys[index] === status ? 1 : 0)
  }
  expect(wrapper.find('.project-meta').text()).toBe(`${status === 'done' ? 1 : 0} / 1 已完成`)
}

describe('任务弹窗状态编辑（Issue #120）', () => {
  it('编辑预填内容直接关闭；修改后取消/叉号均提示，继续编辑保留输入，确认放弃才关闭', async () => {
    const confirm = vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const wrapper = await mountView()
    await clickButton(wrapper, '编辑')
    await clickButton(wrapper, '取消')
    expect(confirm).not.toHaveBeenCalled()
    await clickButton(wrapper, '编辑')
    await wrapper.get('.el-dialog input').setValue('保留这段输入')
    await clickButton(wrapper, '取消')
    expect(wrapper.get('.el-dialog input').element).toHaveProperty('value', '保留这段输入')
    await wrapper.get('.el-dialog__headerbtn').trigger('click')
    await flushPromises()
    expect(confirm).toHaveBeenCalledTimes(2)
    confirm.mockResolvedValue('confirm')
    await clickButton(wrapper, '取消')
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(false)
    expect(mocks.tasksApi.updateTask).not.toHaveBeenCalled()
  })

  it('修改后正常保存不询问放弃；保存失败仍保留输入并受保护', async () => {
    const confirm = vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const wrapper = await mountView()
    await clickButton(wrapper, '编辑')
    await wrapper.get('.el-dialog input').setValue('保存的标题')
    mocks.tasksApi.updateTask.mockRejectedValueOnce(new Error('保存失败'))
    await clickButton(wrapper, '保存')
    expect(wrapper.get('.el-dialog input').element).toHaveProperty('value', '保存的标题')
    await clickButton(wrapper, '取消')
    expect(confirm).toHaveBeenCalledOnce()
    confirm.mockClear()
    await clickButton(wrapper, '保存')
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
  })
  it('表单标签关联原生控件；单选组通过 aria-labelledby 关联组名', async () => {
    const wrapper = await mountView()
    await clickButton(wrapper, '编辑')
    for (const label of wrapper.findAll('.el-dialog label[for]')) {
      expect((label.element as HTMLLabelElement).control, label.text()).not.toBeNull()
    }
    const dialog = wrapper.find('.el-dialog').element
    for (const group of wrapper.findAll('.el-dialog [role="radiogroup"]')) {
      const labelledBy = group.attributes('aria-labelledby')
      expect(labelledBy).toBeTruthy()
      expect(dialog.querySelector(`[id="${labelledBy}"]`)?.textContent?.trim()).toMatch(
        /^(优先级|状态)$/
      )
    }
  })

  it('编辑显示全部状态；先保存基本信息，再走状态接口，刷新列与项目完成数', async () => {
    const wrapper = await mountView()
    await clickButton(wrapper, '编辑')
    expect(statusGroup(wrapper).props('modelValue')).toBe('todo')
    expect(statusGroup(wrapper).text()).toBe('待办进行中已完成')
    await wrapper.find('.el-dialog input').setValue('更新后的标题')
    await setStatus(wrapper, 'done')
    await clickButton(wrapper, '保存')

    expect(mocks.tasksApi.updateTask).toHaveBeenCalledWith(
      '7',
      expect.objectContaining({
        title: '更新后的标题'
      })
    )
    expect(mocks.tasksApi.updateTask.mock.calls[0][1]).not.toHaveProperty('status')
    expect(mocks.tasksApi.updateTaskStatus).toHaveBeenCalledExactlyOnceWith('7', 'done')
    expect(mocks.tasksApi.updateTask.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.tasksApi.updateTaskStatus.mock.invocationCallOrder[0]
    )
    expect(wrapper.find('.task-title').text()).toBe('更新后的标题')
    expectBoard(wrapper, 'done')
  })

  it.each(['todo', 'doing'] as const)(
    '已完成改回 %s，列计数与项目完成数同步回退',
    async (status) => {
      task.status = 'done'
      const wrapper = await mountView()
      await clickButton(wrapper, '编辑')
      expect(statusGroup(wrapper).props('modelValue')).toBe('done')
      await setStatus(wrapper, status)
      await clickButton(wrapper, '保存')
      expect(mocks.tasksApi.updateTaskStatus).toHaveBeenCalledExactlyOnceWith('7', status)
      expectBoard(wrapper, status)
    }
  )

  it('未改状态，以及改选后选回原状态，均不额外调用状态接口', async () => {
    const wrapper = await mountView()
    await clickButton(wrapper, '编辑')
    await clickButton(wrapper, '保存')
    expect(mocks.tasksApi.updateTaskStatus).not.toHaveBeenCalled()

    await clickButton(wrapper, '编辑')
    await setStatus(wrapper, 'done')
    await setStatus(wrapper, 'todo')
    await clickButton(wrapper, '保存')
    expect(mocks.tasksApi.updateTask).toHaveBeenCalledTimes(2)
    expect(mocks.tasksApi.updateTaskStatus).not.toHaveBeenCalled()
    expectBoard(wrapper, 'todo')
  })

  it('基本信息保存失败时不提交状态，保留弹窗与用户选择', async () => {
    mocks.tasksApi.updateTask.mockRejectedValueOnce(new Error('保存失败'))
    const wrapper = await mountView()
    await clickButton(wrapper, '编辑')
    await setStatus(wrapper, 'done')
    await clickButton(wrapper, '保存')
    expect(mocks.tasksApi.updateTaskStatus).not.toHaveBeenCalled()
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(true)
    expect(statusGroup(wrapper).props('modelValue')).toBe('done')
    expectBoard(wrapper, 'todo')
  })

  it('基本信息已保存但状态失败时刷新真实看板，保留选择，重试可完成状态变更', async () => {
    mocks.tasksApi.updateTaskStatus.mockRejectedValueOnce(new Error('状态更新失败'))
    const wrapper = await mountView()
    await clickButton(wrapper, '编辑')
    await wrapper.find('.el-dialog input').setValue('已保存的标题')
    await setStatus(wrapper, 'done')
    await clickButton(wrapper, '保存')
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(true)
    expect(statusGroup(wrapper).props('modelValue')).toBe('done')
    expect(wrapper.find('.task-title').text()).toBe('已保存的标题')
    expectBoard(wrapper, 'todo')

    await clickButton(wrapper, '保存')
    expect(mocks.tasksApi.updateTaskStatus).toHaveBeenCalledTimes(2)
    expectBoard(wrapper, 'done')
  })

  it('状态已保存但刷新失败，再保存不重复提交状态', async () => {
    const wrapper = await mountView()
    await clickButton(wrapper, '编辑')
    await setStatus(wrapper, 'done')
    mocks.projectsApi.fetchProject.mockRejectedValueOnce(new Error('刷新失败'))
    await clickButton(wrapper, '保存')
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(true)
    await clickButton(wrapper, '保存')
    expect(mocks.tasksApi.updateTaskStatus).toHaveBeenCalledTimes(1)
    expectBoard(wrapper, 'done')
  })

  it.each(['todo', 'doing'] as const)(
    '新建仍只提供初始状态待办/进行中，%s 随创建请求提交',
    async (status) => {
      const wrapper = await mountView()
      await clickButton(wrapper, '新建任务')
      expect(statusGroup(wrapper).text()).toBe('待办进行中')
      await wrapper.find('.el-dialog input').setValue('新建任务验收')
      await setStatus(wrapper, status)
      await clickButton(wrapper, '保存')
      expect(mocks.tasksApi.createTask).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: '3',
          title: '新建任务验收',
          status
        })
      )
      expect(mocks.tasksApi.updateTask).not.toHaveBeenCalled()
      expect(mocks.tasksApi.updateTaskStatus).not.toHaveBeenCalled()
      expectBoard(wrapper, status)
    }
  )

  it('创建成功后即使统计刷新失败，也关闭弹窗以免重复创建', async () => {
    const wrapper = await mountView()
    await clickButton(wrapper, '新建任务')
    await wrapper.find('.el-dialog input').setValue('新建任务验收')
    mocks.projectsApi.fetchProject.mockRejectedValueOnce(new Error('刷新失败'))
    await clickButton(wrapper, '保存')
    expect(mocks.tasksApi.createTask).toHaveBeenCalledTimes(1)
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(false)
  })

  it('拖拽换列仍走原状态与排序接口，完成后同步项目完成数', async () => {
    const wrapper = await mountView()
    const lists = wrapper.findAllComponents({ name: 'draggable' })
    lists[0].vm.$emit('start')
    const moved = { ...task }
    lists[0].vm.$emit('update:modelValue', [])
    lists[2].vm.$emit('update:modelValue', [moved])
    await nextTick()
    lists[2].vm.$emit('change', { added: { element: moved, newIndex: 0 } })
    await flushPromises()
    expect(mocks.tasksApi.updateTaskStatus).toHaveBeenCalledExactlyOnceWith('7', 'done')
    expect(mocks.tasksApi.updateTaskOrder).toHaveBeenCalledWith('7', {
      beforeSortOrder: null,
      afterSortOrder: null
    })
    expectBoard(wrapper, 'done')
  })
})

describe('立项审批状态标签', () => {
  async function mountWith(approvalStatus: string) {
    const item = { ...project(), approvalStatus }
    mocks.projectsApi.fetchProjects.mockImplementation(async () => ({ list: [item], total: 1 }))
    mocks.projectsApi.fetchProject.mockImplementation(async () => item)
    return mountView()
  }

  it('已通过的项目不挂审批标签，更不会显示「已驳回」', async () => {
    const wrapper = await mountWith('approved')
    expect(wrapper.find('.pg-toolbar .el-tag').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('已驳回')
  })

  it('待审批的项目挂「待审批」', async () => {
    const wrapper = await mountWith('pending')
    expect(wrapper.find('.pg-toolbar .el-tag').text()).toBe('待审批')
  })
})
