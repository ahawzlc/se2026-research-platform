import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { nextTick } from 'vue'
import ElementPlus, { ElMessageBox } from 'element-plus'
import ProjectsView from '@/views/ProjectsView.vue'
import LiteraturesView from '@/views/LiteraturesView.vue'
import ProjectLiteraturesDialog from '@/components/ProjectLiteraturesDialog.vue'
import type { LiteratureItem } from '@/api/literatures'
import type { ProjectItem } from '@/api/projects'

enableAutoUnmount(afterEach)
const mocks = vi.hoisted(() => ({
  literaturesApi: {
    fetchLiteratures: vi.fn(),
    fetchLiterature: vi.fn(),
    createLiterature: vi.fn(),
    updateLiterature: vi.fn()
  },
  projectsApi: { fetchProjects: vi.fn(), fetchProject: vi.fn() },
  teamsApi: { fetchMyTeams: vi.fn() },
  approvalsApi: {},
  fileApi: {}
}))
vi.mock('@/api', () => mocks)
vi.mock('@/store/user', () => ({ useUserStore: () => ({ userInfo: { id: '1' } }) }))
// 保留新版页面头动作槽，隔离与本卡无关的动态模块图。
vi.mock('@/shell/PageHead.vue', () => ({
  __esModule: true,
  default: {
    template: '<header class="pg-head"><slot name="scope" /><slot name="actions" /></header>'
  }
}))

function project(id = '5', name = '机器学习研究'): ProjectItem {
  return {
    id,
    name,
    teamId: '1',
    description: '',
    status: 'active',
    approvalStatus: 'none',
    startDate: '',
    endDate: '',
    memberCount: 1,
    milestoneDone: 0,
    milestoneTotal: 0,
    taskTotal: 0,
    taskTodo: 0,
    taskDoing: 0,
    taskDone: 0,
    createdAt: ''
  }
}
function literature(id = '12', projectId = '5'): LiteratureItem {
  return {
    id,
    projectId,
    teamId: '1',
    title: `论文 ${id}`,
    tags: ['模型'],
    readStatus: 'reading',
    sourceUrl: 'https://example.com/paper',
    fileId: '',
    fileName: '',
    fileUrl: '',
    fileSize: '',
    uploaderId: '1',
    uploaderName: '演示成员',
    createdAt: '2026-12-17 10:00:00',
    updatedAt: ''
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { resolve, promise }
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.projectsApi.fetchProjects.mockResolvedValue({
    list: [project(), project('6', '生物信息研究')],
    total: 2
  })
  mocks.projectsApi.fetchProject.mockResolvedValue({ ...project(), members: [] })
  mocks.teamsApi.fetchMyTeams.mockResolvedValue([])
  mocks.literaturesApi.fetchLiteratures.mockResolvedValue({ list: [literature()], total: 1 })
  mocks.literaturesApi.fetchLiterature.mockResolvedValue(literature())
})

async function routerAt(url: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/projects', component: { template: '<div />' } },
      { path: '/literatures', component: { template: '<div />' } }
    ]
  })
  await router.push(url)
  await router.isReady()
  return router
}
async function mountLiteratures(url = '/literatures') {
  const router = await routerAt(url)
  const wrapper = mount(LiteraturesView, {
    attachTo: document.body,
    global: { plugins: [ElementPlus, router] }
  })
  await flushPromises()
  return { wrapper, router }
}
async function mountDialog() {
  const router = await routerAt('/projects')
  const wrapper = mount(ProjectLiteraturesDialog, {
    props: { projectId: '5', projectName: '机器学习研究', modelValue: true },
    global: { plugins: [ElementPlus, router] }
  })
  await flushPromises()
  return wrapper
}

describe('文献管理项目归属与过滤', () => {
  it('编辑的预填不算修改；更改后取消保留内容，放弃才关闭', async () => {
    const confirm = vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const { wrapper } = await mountLiteratures()
    const edit = () => wrapper.findAll('button').find((b) => b.text() === '编辑')!
    await edit().trigger('click')
    await flushPromises()
    const dialog = wrapper
      .findAllComponents({ name: 'ElDialog' })
      .find((d) => d.props('title') === '编辑文献')!
    await dialog
      .findAll('button')
      .find((b) => b.text() === '取消')!
      .trigger('click')
    await flushPromises()
    expect(confirm).not.toHaveBeenCalled()
    await edit().trigger('click')
    await flushPromises()
    await dialog.get('input').setValue('文献未保存的标题')
    await dialog
      .findAll('button')
      .find((b) => b.text() === '取消')!
      .trigger('click')
    await flushPromises()
    expect(dialog.props('modelValue')).toBe(true)
    expect(dialog.get('input').element).toHaveProperty('value', '文献未保存的标题')
    confirm.mockResolvedValue('confirm')
    await dialog
      .findAll('button')
      .find((b) => b.text() === '取消')!
      .trigger('click')
    await flushPromises()
    expect(dialog.props('modelValue')).toBe(false)
    expect(mocks.literaturesApi.updateLiterature).not.toHaveBeenCalled()
  })
  it('显示所属项目并可返回项目详情；未关联显示课题组通用文献说明', async () => {
    mocks.literaturesApi.fetchLiteratures.mockResolvedValue({
      list: [literature(), literature('13', '')],
      total: 2
    })
    const { wrapper } = await mountLiteratures()
    expect(wrapper.find('.el-table__body').text()).toContain('机器学习研究')
    expect(wrapper.find('.el-table__body').text()).toContain('未关联项目')
    expect(wrapper.find('.project-link').attributes('href')).toBe('/projects?id=5')
  })

  it('项目筛选与标题/普通标签/阅读状态组合；回到第一页，清除后恢复全部项目', async () => {
    const { wrapper } = await mountLiteratures()
    wrapper.findComponent({ name: 'ElPagination' }).vm.$emit('current-change', 3)
    await flushPromises()
    await wrapper.find('.filter-keyword input').setValue('论文')
    await wrapper.find('.filter-tag input').setValue('模型')
    wrapper.findComponent('.filter-status').vm.$emit('update:modelValue', 'reading')
    wrapper.findComponent('.filter-project').vm.$emit('update:modelValue', '6')
    await nextTick()
    wrapper.findComponent('.filter-project').vm.$emit('change', '6')
    await flushPromises()
    expect(mocks.literaturesApi.fetchLiteratures).toHaveBeenLastCalledWith({
      page: 1,
      size: 10,
      keyword: '论文',
      tag: '模型',
      readStatus: 'reading',
      projectId: '6'
    })
    await wrapper.find('.active-project-filter .el-tag__close').trigger('click')
    await flushPromises()
    expect(mocks.literaturesApi.fetchLiteratures).toHaveBeenLastCalledWith(
      expect.objectContaining({ projectId: undefined, keyword: '论文' })
    )
  })

  it('项目超过100个继续读取后续页；重名项目选项保留各自 ID', async () => {
    const first = Array.from({ length: 100 }, (_, index) => project(String(index + 1), '同名项目'))
    mocks.projectsApi.fetchProjects
      .mockResolvedValueOnce({ list: first, total: 101 })
      .mockResolvedValueOnce({ list: [project('101', '末页项目')], total: 101 })
    const { wrapper } = await mountLiteratures()
    expect(mocks.projectsApi.fetchProjects).toHaveBeenLastCalledWith({ page: 2, size: 100 })
    const select = wrapper.findComponent('.filter-project')
    expect(select.findAllComponents({ name: 'ElOption' })).toHaveLength(101)
    expect(select.findAllComponents({ name: 'ElOption' }).at(-1)?.props('value')).toBe('101')
    expect(select.findAllComponents({ name: 'ElOption' })[0].text()).toContain('#1')
  })

  it('项目筛选深链支持跨页文献定位；当前组件内换路由仍定位新目标', async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
    mocks.literaturesApi.fetchLiterature
      .mockResolvedValueOnce(literature('42'))
      .mockResolvedValueOnce(literature('43', '6'))
    mocks.literaturesApi.fetchLiteratures
      .mockResolvedValueOnce({ list: [literature()], total: 12 })
      .mockResolvedValueOnce({ list: [literature('42')], total: 12 })
      .mockResolvedValueOnce({ list: [literature('43', '6')], total: 1 })
    const { wrapper, router } = await mountLiteratures(
      '/literatures?projectId=5&id=42&source=review'
    )
    expect(mocks.literaturesApi.fetchLiteratures).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: '5' })
    )
    expect(wrapper.find('.lit-linked [data-lit-id="42"]').exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'ElPagination' }).props()).toMatchObject({
      currentPage: 2,
      total: 12
    })
    expect(wrapper.findAll('.el-table__body .el-table__row')).toHaveLength(1)
    expect(scroll).toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({ projectId: '5', source: 'review' })
    expect(mocks.literaturesApi.fetchLiterature).toHaveBeenCalledExactlyOnceWith('42')
    expect(mocks.literaturesApi.fetchLiteratures).toHaveBeenCalledTimes(2)
    await router.push('/literatures?projectId=6&id=43')
    await flushPromises()
    expect(wrapper.find('.lit-linked [data-lit-id="43"]').exists()).toBe(true)
    expect(wrapper.find('[data-lit-id="42"]').exists()).toBe(false)
    expect(router.currentRoute.value.query).toEqual({ projectId: '6' })
  })

  it('按 #109 自动切换到目标实际所属项目，查询与计数均属于新项目', async () => {
    mocks.literaturesApi.fetchLiterature.mockResolvedValue(literature('42', '6'))
    mocks.literaturesApi.fetchLiteratures.mockResolvedValue({
      list: [literature('42', '6')],
      total: 1
    })
    const { wrapper, router } = await mountLiteratures('/literatures?projectId=5&id=42')
    expect(mocks.literaturesApi.fetchLiteratures).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: '6' })
    )
    expect(wrapper.findComponent('.filter-project').props('modelValue')).toBe('6')
    expect(wrapper.find('.lit-linked [data-lit-id="42"]').exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'ElPagination' }).props('total')).toBe(1)
    expect(router.currentRoute.value.query).toEqual({ projectId: '6' })
  })

  it('快速切换项目时旧列表响应不能覆盖新列表', async () => {
    const old = deferred<{ list: LiteratureItem[]; total: number }>()
    mocks.literaturesApi.fetchLiteratures
      .mockImplementationOnce(() => old.promise)
      .mockResolvedValueOnce({ list: [literature('99', '6')], total: 1 })
    const { wrapper } = await mountLiteratures()
    wrapper.findComponent('.filter-project').vm.$emit('update:modelValue', '6')
    await nextTick()
    wrapper.findComponent('.filter-project').vm.$emit('change', '6')
    await flushPromises()
    old.resolve({ list: [literature('12')], total: 1 })
    await flushPromises()
    expect(wrapper.find('[data-lit-id="99"]').exists()).toBe(true)
    expect(wrapper.find('[data-lit-id="12"]').exists()).toBe(false)
  })

  it('项目选项加载失败不阻断文献，可重试', async () => {
    mocks.projectsApi.fetchProjects.mockRejectedValueOnce(new Error('请求失败'))
    const { wrapper } = await mountLiteratures()
    expect(wrapper.find('[data-lit-id="12"]').exists()).toBe(true)
    const retry = wrapper.findAll('button').find((button) => button.text() === '重新加载项目')!
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.find('.project-link').text()).toBe('机器学习研究')
  })

  it('上传/登记选择项目时提交实际课题组；编辑可改项目或清空为通用文献', async () => {
    mocks.projectsApi.fetchProjects.mockResolvedValue({
      list: [project(), { ...project('6', '另组项目'), teamId: '2' }],
      total: 2
    })
    mocks.teamsApi.fetchMyTeams.mockResolvedValue([
      { id: '1', name: '首组' },
      { id: '2', name: '另组' }
    ])
    const { wrapper } = await mountLiteratures()
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '上传文献')!
      .trigger('click')
    await flushPromises()
    await wrapper.find('.el-dialog input').setValue('新文献')
    const items = wrapper.findAllComponents({ name: 'ElFormItem' })
    const projectSelect = items
      .find((item) => item.props('label') === '关联项目')!
      .findComponent({ name: 'ElSelect' })
    projectSelect.vm.$emit('update:modelValue', '6')
    await items
      .find((item) => item.props('label') === '外链')!
      .find('input')
      .setValue('https://example.com/new')
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '登记')!
      .trigger('click')
    await flushPromises()
    expect(mocks.literaturesApi.createLiterature).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: '6', teamId: '2' })
    )
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '编辑')!
      .trigger('click')
    await flushPromises()
    const editProject = wrapper
      .findAllComponents({ name: 'ElFormItem' })
      .find((item) => item.props('label') === '关联项目')!
      .findComponent({ name: 'ElSelect' })
    expect(editProject.props('modelValue')).toBe('5')
    editProject.vm.$emit('update:modelValue', '')
    await nextTick()
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '保存')!
      .trigger('click')
    await flushPromises()
    expect(mocks.literaturesApi.updateLiterature).toHaveBeenCalledWith(
      '12',
      expect.objectContaining({ projectId: '' })
    )
  })

  it('目标详情返回较慢时切换筛选，不能再切回旧项目或高亮旧目标', async () => {
    const old = deferred<LiteratureItem>()
    mocks.literaturesApi.fetchLiterature.mockImplementationOnce(() => old.promise)
    const { wrapper } = await mountLiteratures('/literatures?id=42')
    wrapper.findComponent('.filter-project').vm.$emit('update:modelValue', '6')
    await nextTick()
    wrapper.findComponent('.filter-project').vm.$emit('change', '6')
    await flushPromises()
    old.resolve(literature('42', '5'))
    await flushPromises()
    expect(wrapper.findComponent('.filter-project').props('modelValue')).toBe('6')
    expect(wrapper.find('.lit-linked').exists()).toBe(false)
  })

  it('新版项目作用域 URL 与下拉双向同步，不重复请求或重置普通筛选', async () => {
    const { wrapper, router } = await mountLiteratures('/literatures?projectId=5&source=shell')
    await wrapper.find('.filter-keyword input').setValue('论文')
    mocks.literaturesApi.fetchLiteratures.mockClear()
    wrapper.findComponent('.filter-project').vm.$emit('update:modelValue', '6')
    await nextTick()
    wrapper.findComponent('.filter-project').vm.$emit('change', '6')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ projectId: '6', source: 'shell' })
    expect(mocks.literaturesApi.fetchLiteratures).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ projectId: '6', keyword: '论文' })
    )
    await router.push('/literatures?projectId=5&source=shell')
    await flushPromises()
    expect(wrapper.findComponent('.filter-project').props('modelValue')).toBe('5')
    expect(mocks.literaturesApi.fetchLiteratures).toHaveBeenLastCalledWith(
      expect.objectContaining({ projectId: '5' })
    )
    wrapper.findComponent('.filter-project').vm.$emit('update:modelValue', '')
    await nextTick()
    wrapper.findComponent('.filter-project').vm.$emit('change', '')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ source: 'shell' })
  })

  it('消费深链后重新打开干净URL，不再读详情或滚动；其它query变化也不重定位', async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
    const first = await mountLiteratures('/literatures?projectId=5&id=12&source=review')
    expect(first.router.currentRoute.value.query).toEqual({ projectId: '5', source: 'review' })
    expect(first.wrapper.find('.lit-linked').exists()).toBe(true)
    expect(first.wrapper.find('.pg .panel.gx-panel').exists()).toBe(true)
    mocks.literaturesApi.fetchLiterature.mockClear()
    scroll.mockClear()
    await first.router.replace({
      query: { ...first.router.currentRoute.value.query, source: 'changed' }
    })
    await flushPromises()
    expect(mocks.literaturesApi.fetchLiterature).not.toHaveBeenCalled()
    const cleanUrl = first.router.currentRoute.value.fullPath
    first.wrapper.unmount()
    const refreshed = await mountLiteratures(cleanUrl)
    expect(mocks.literaturesApi.fetchLiterature).not.toHaveBeenCalled()
    expect(scroll).not.toHaveBeenCalled()
    expect(refreshed.wrapper.find('.lit-linked').exists()).toBe(false)
  })

  it('目标失效后清除一次性id并保留项目与其它参数，正常列表仍可用', async () => {
    mocks.literaturesApi.fetchLiterature.mockRejectedValueOnce(new Error('目标不存在'))
    const { wrapper, router } = await mountLiteratures(
      '/literatures?projectId=5&id=42&source=review'
    )
    expect(router.currentRoute.value.query).toEqual({ projectId: '5', source: 'review' })
    expect(wrapper.find('[data-lit-id="12"]').exists()).toBe(true)
    expect(wrapper.find('.lit-linked').exists()).toBe(false)
  })
})

describe('项目文献列表', () => {
  it('项目详情提供“相关文献”，项目列表不额外增加文献按钮', async () => {
    const router = await routerAt('/projects')
    const projects = mount(ProjectsView, { global: { plugins: [ElementPlus, router] } })
    await flushPromises()
    expect(
      projects.findAll('.el-table__row button').some((button) => button.text() === '文献')
    ).toBe(false)
    await projects
      .findAll('button')
      .find((button) => button.text() === '详情')!
      .trigger('click')
    await flushPromises()
    await projects
      .find('.el-drawer')
      .findAll('button')
      .find((button) => button.text() === '相关文献')!
      .trigger('click')
    await flushPromises()
    expect(projects.find('.project-literatures-dialog').text()).toContain('机器学习研究 · 项目文献')
  })

  it('第二个项目详情的“相关文献”使用第二个项目 ID', async () => {
    mocks.projectsApi.fetchProject.mockResolvedValue({
      ...project('6', '生物信息研究'),
      members: []
    })
    const router = await routerAt('/projects')
    const wrapper = mount(ProjectsView, { global: { plugins: [ElementPlus, router] } })
    await flushPromises()
    const buttons = wrapper
      .findAll('.el-table__row button')
      .filter((button) => button.text() === '详情')
    expect(buttons).toHaveLength(2)
    await buttons[1].trigger('click')
    await flushPromises()
    await wrapper
      .find('.el-drawer')
      .findAll('button')
      .find((button) => button.text() === '相关文献')!
      .trigger('click')
    await flushPromises()
    expect(mocks.literaturesApi.fetchLiteratures).toHaveBeenCalledWith({
      projectId: '6',
      page: 1,
      size: 10
    })
    expect(wrapper.find('.project-literatures-dialog').text()).toContain('生物信息研究 · 项目文献')
  })

  it('展示文献详情与定位链接，分页继续查询同一项目', async () => {
    mocks.literaturesApi.fetchLiteratures
      .mockResolvedValueOnce({ list: [literature()], total: 12 })
      .mockResolvedValueOnce({ list: [literature('30')], total: 12 })
    const wrapper = await mountDialog()
    expect(wrapper.text()).toContain('阅读中')
    expect(wrapper.text()).toContain('演示成员')
    expect(wrapper.text()).toContain('模型')
    expect(wrapper.find('a.literature-link').attributes('href')).toBe(
      '/literatures?projectId=5&id=12'
    )
    wrapper.findComponent({ name: 'ElPagination' }).vm.$emit('current-change', 2)
    await flushPromises()
    expect(mocks.literaturesApi.fetchLiteratures).toHaveBeenLastCalledWith({
      projectId: '5',
      page: 2,
      size: 10
    })
    expect(wrapper.find('a.literature-link').text()).toBe('论文 30')
  })

  it('无文献时有明确空态；失败区别于空列表且可重试', async () => {
    mocks.literaturesApi.fetchLiteratures
      .mockRejectedValueOnce(new Error('请求失败'))
      .mockResolvedValueOnce({ list: [], total: 0 })
    const wrapper = await mountDialog()
    expect(wrapper.text()).toContain('项目文献加载失败')
    expect(wrapper.text()).not.toContain('该项目暂无关联文献')
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '重试')!
      .trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('该项目暂无关联文献')
  })

  it('切项目后旧响应不串台；关闭后返回的请求也不会写入', async () => {
    const old = deferred<{ list: LiteratureItem[]; total: number }>()
    const closing = deferred<{ list: LiteratureItem[]; total: number }>()
    mocks.literaturesApi.fetchLiteratures
      .mockImplementationOnce(() => old.promise)
      .mockResolvedValueOnce({ list: [literature('99', '6')], total: 1 })
      .mockImplementationOnce(() => closing.promise)
    const wrapper = await mountDialog()
    await wrapper.setProps({ projectId: '6', projectName: '生物信息研究' })
    await flushPromises()
    old.resolve({ list: [literature('12')], total: 1 })
    await flushPromises()
    expect(wrapper.text()).toContain('论文 99')
    expect(wrapper.text()).not.toContain('论文 12')
    await wrapper.setProps({ projectId: '5' })
    await wrapper.setProps({ modelValue: false })
    closing.resolve({ list: [literature('12')], total: 1 })
    await flushPromises()
    expect(wrapper.text()).not.toContain('论文 12')
  })
})
