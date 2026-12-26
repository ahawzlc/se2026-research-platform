/**
 * 文献列表「来源」列下载入口组件测试（Issue #95）。
 *
 * 背景：旧实现用 `v-if / v-else-if` 让外链与附件互斥，同时登记两者时附件链接
 * 被隐藏；附件链接也没有 `download` 属性，点开只是浏览器内联预览而非下载。
 *
 * 覆盖：
 *  - 仅附件：来源列渲染附件下载链接，带 download 属性（值为原文件名）与大小；
 *  - 外链 + 附件同时存在：两个链接都要渲染（旧实现只显示「外链」）；
 *  - 两者都没有：显示「—」占位；
 *  - 操作列有附件时提供「下载」入口，同样按原文件名下载。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import LiteraturesView from '@/views/LiteraturesView.vue'
import type { LiteratureItem } from '@/api/literatures'
import { formatFileSize } from '@/utils/display'

const mocks = vi.hoisted(() => ({
  route: { query: {} as Record<string, string> },
  router: { replace: vi.fn().mockResolvedValue(undefined) },
  literaturesApi: {
    fetchLiteratures: vi.fn(),
    fetchLiterature: vi.fn(),
    updateReadStatus: vi.fn(),
    createLiterature: vi.fn(),
    updateLiterature: vi.fn(),
    deleteLiterature: vi.fn()
  },
  projectsApi: {
    fetchProjects: vi.fn()
  },
  teamsApi: {
    fetchMyTeams: vi.fn()
  },
  fileApi: {
    uploadFile: vi.fn()
  }
}))

const { literaturesApi, projectsApi, teamsApi } = mocks

vi.mock('vue-router', () => ({ useRoute: () => mocks.route, useRouter: () => mocks.router }))

vi.mock('@/api', () => ({
  literaturesApi: mocks.literaturesApi,
  projectsApi: mocks.projectsApi,
  teamsApi: mocks.teamsApi,
  fileApi: mocks.fileApi
}))

/** 构造一条文献；默认无外链无附件，按用例覆盖字段 */
function makeRow(overrides: Partial<LiteratureItem> = {}): LiteratureItem {
  return {
    id: '1',
    teamId: 't1',
    projectId: '',
    title: 'Attention Is All You Need',
    sourceUrl: '',
    fileId: '',
    fileName: '',
    fileUrl: '',
    fileSize: '',
    readStatus: 'unread',
    uploaderId: 'u1',
    uploaderName: '张三',
    tags: [],
    createdAt: '2026-12-04 10:00:00',
    updatedAt: '2026-12-04 10:00:00',
    ...overrides
  }
}

/** 挂载列表页并让列表接口返回给定行 */
async function mountWithRows(rows: LiteratureItem[]) {
  literaturesApi.fetchLiteratures.mockResolvedValue({
    list: rows,
    total: rows.length,
    page: 1,
    size: 10
  })
  projectsApi.fetchProjects.mockResolvedValue({ list: [], total: 0, page: 1, size: 100 })
  teamsApi.fetchMyTeams.mockResolvedValue([])

  const wrapper = mount(LiteraturesView, {
    attachTo: document.body,
    global: {
      plugins: [ElementPlus]
    }
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

const wrappers: Array<ReturnType<typeof mount>> = []
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
})

describe('LiteraturesView 文献下载入口（Issue #95）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.route.query = {}
  })

  it('仅有附件时渲染下载链接：download 为原文件名，并展示文件大小', async () => {
    const wrapper = await mountWithRows([
      makeRow({
        fileId: 'f1',
        fileName: '论文.pdf',
        fileUrl: '/api/v1/files/f1',
        fileSize: '2202009'
      })
    ])

    const links = wrapper.findAll('.el-table__body a')
    const downloadLink = links.find((a) => a.attributes('download') === '论文.pdf')
    expect(downloadLink).toBeTruthy()
    expect(downloadLink!.attributes('href')).toBe('/api/v1/files/f1')
    expect(downloadLink!.text()).toContain('论文.pdf')
    expect(downloadLink!.text()).toContain(formatFileSize('2202009'))
  })

  it('外链与附件同时存在时两个链接都渲染（旧实现互斥隐藏附件）', async () => {
    const wrapper = await mountWithRows([
      makeRow({
        sourceUrl: 'https://arxiv.org/abs/1706.03762',
        fileId: 'f1',
        fileName: '论文.pdf',
        fileUrl: '/api/v1/files/f1',
        fileSize: '1024'
      })
    ])

    const links = wrapper.findAll('.el-table__body a')
    expect(links.some((a) => a.attributes('href') === 'https://arxiv.org/abs/1706.03762')).toBe(
      true
    )
    expect(links.some((a) => a.attributes('download') === '论文.pdf')).toBe(true)
  })

  it('外链与附件都没有时显示「—」占位', async () => {
    const wrapper = await mountWithRows([makeRow()])

    expect(wrapper.find('.el-table__body').text()).toContain('—')
  })

  it('操作列在有条目附件时提供「下载」入口，同样按原文件名下载', async () => {
    const wrapper = await mountWithRows([
      makeRow({
        fileId: 'f1',
        fileName: '论文.pdf',
        fileUrl: '/api/v1/files/f1',
        fileSize: '1024'
      })
    ])

    const downloadBtn = wrapper.findAll('.el-table__body a').find((a) => a.text().trim() === '下载')
    expect(downloadBtn).toBeTruthy()
    expect(downloadBtn!.attributes('href')).toBe('/api/v1/files/f1')
    expect(downloadBtn!.attributes('download')).toBe('论文.pdf')
  })
})

describe('LiteraturesView 文献引用深链（Issue #75）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.route.query = { id: '42' }
    literaturesApi.fetchLiterature.mockResolvedValue(makeRow({ id: '42' }))
  })

  it('按详情解析项目，等待列表和目标行渲染后再滚动，只读取一次详情', async () => {
    let resolveList!: (result: { list: LiteratureItem[]; total: number }) => void
    literaturesApi.fetchLiteratures.mockImplementationOnce(
      () => new Promise((resolve) => (resolveList = resolve))
    )
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
    const wrapper = await mountWithRows([])
    expect(scroll).not.toHaveBeenCalled()
    resolveList({ list: [makeRow({ id: '42', title: '首屏目标文献' })], total: 1 })
    await flushPromises()
    expect(wrapper.find('.lit-linked [data-lit-id="42"]').text()).toBe('首屏目标文献')
    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })
    expect(scroll.mock.instances[0]).toBe(wrapper.find('[data-lit-id="42"]').element)
    expect(literaturesApi.fetchLiterature).toHaveBeenCalledExactlyOnceWith('42')
  })

  it('目标不在首屏时定位真实分页，不向首页额外追加目标行', async () => {
    literaturesApi.fetchLiterature.mockResolvedValue(makeRow({ id: '42', title: '跨页目标文献' }))
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
    literaturesApi.fetchLiteratures
      .mockResolvedValueOnce({ list: [makeRow({ id: '1', title: '原首屏文献' })], total: 11 })
      .mockResolvedValueOnce({ list: [makeRow({ id: '42', title: '跨页目标文献' })], total: 11 })
    const wrapper = await mountWithRows([makeRow({ id: '1', title: '原首屏文献' })])
    expect(literaturesApi.fetchLiterature).toHaveBeenCalledExactlyOnceWith('42')
    expect(wrapper.find('[data-lit-id="1"]').exists()).toBe(false)
    expect(wrapper.find('.lit-linked [data-lit-id="42"]').text()).toBe('跨页目标文献')
    expect(scroll.mock.instances[0]).toBe(wrapper.find('[data-lit-id="42"]').element)
    expect(wrapper.findComponent({ name: 'ElPagination' }).props()).toMatchObject({
      currentPage: 2,
      total: 11
    })
  })

  it('目标已删除或不可见时保留正常列表，不伪造高亮行或滚动', async () => {
    literaturesApi.fetchLiterature.mockRejectedValue(new Error('目标文献不存在'))
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
    const wrapper = await mountWithRows([makeRow({ id: '1', title: '正常可见文献' })])
    expect(wrapper.find('[data-lit-id="1"]').text()).toBe('正常可见文献')
    expect(wrapper.find('.lit-linked').exists()).toBe(false)
    expect(scroll).not.toHaveBeenCalled()
  })
})
