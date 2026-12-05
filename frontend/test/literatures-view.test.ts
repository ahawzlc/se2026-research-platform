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
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import LiteraturesView from '@/views/LiteraturesView.vue'
import type { LiteratureItem } from '@/api/literatures'
import { formatFileSize } from '@/utils/display'

const mocks = vi.hoisted(() => ({
  literaturesApi: {
    fetchLiteratures: vi.fn(),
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
    global: {
      plugins: [ElementPlus]
    }
  })
  await flushPromises()
  return wrapper
}

describe('LiteraturesView 文献下载入口（Issue #95）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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

    const downloadBtn = wrapper
      .findAll('.el-table__body a')
      .find((a) => a.text().trim() === '下载')
    expect(downloadBtn).toBeTruthy()
    expect(downloadBtn!.attributes('href')).toBe('/api/v1/files/f1')
    expect(downloadBtn!.attributes('download')).toBe('论文.pdf')
  })
})
