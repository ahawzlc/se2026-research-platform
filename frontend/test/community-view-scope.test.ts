/**
 * 组队广场的课题组作用域测试（线②，Issue #139）。
 *
 * 覆盖：
 *  - URL 带 ?teamId=（课题组层的「招募」）：请求带 teamId，列表与 total 直接采用接口结果，
 *    不再拿一页数据在前端按组筛；
 *  - 不带 ?teamId=（广场）：请求不带 teamId；
 *  - 地址栏换了课题组（面包屑切换 / 侧栏里另一个课题组的「招募」入口）：页面实例被复用，
 *    筛选条件按新地址还原并重拉。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import ElementPlus from 'element-plus'
import CommunityView from '@/views/CommunityView.vue'
import type { CommunityPostItem } from '@/api/community'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({
  communityApi: {
    fetchCommunityTags: vi.fn(),
    fetchCommunityPosts: vi.fn()
  }
}))

const { communityApi } = mocks

vi.mock('@/api', () => ({ communityApi: mocks.communityApi }))
vi.mock('@/store/user', () => ({
  useUserStore: () => ({ userInfo: { id: '1' } })
}))
// 页面头只认作用域（由 useScope 提供），这里换成空壳，隔离与本卡无关的模块图
vi.mock('@/shell/PageHead.vue', () => ({
  __esModule: true,
  default: { template: '<header class="pg-head"><slot name="actions" /></header>' }
}))

function post(overrides: Partial<CommunityPostItem> = {}): CommunityPostItem {
  return {
    id: '5',
    title: '互联网+项目招前端',
    content: '',
    recruitTotal: 4,
    recruitedCount: 2,
    status: 'recruiting',
    tags: [],
    author: { id: '1', nickname: '张三', avatar: '' },
    team: { id: '7', name: 'AI4Science 课题组' },
    isAuthor: true,
    myApplication: null,
    pendingCount: 0,
    createdAt: '2026-11-23 10:00:00',
    updatedAt: '2026-11-23 10:00:00',
    ...overrides
  }
}

/** 真路由（内存历史）：useScope 从 $router.currentRoute 读作用域，换地址即换作用域 */
async function routerAt(url: string): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/community', component: { template: '<div />' } }]
  })
  await router.push(url)
  await router.isReady()
  return router
}

async function mountView(url = '/community') {
  const router = await routerAt(url)
  const wrapper = mount(CommunityView, {
    attachTo: document.body,
    global: { plugins: [ElementPlus, router] }
  })
  await flushPromises()
  return { wrapper, router }
}

beforeEach(() => {
  vi.clearAllMocks()
  communityApi.fetchCommunityTags.mockResolvedValue([])
  communityApi.fetchCommunityPosts.mockResolvedValue({ list: [], total: 0, page: 1, size: 12 })
})

describe('CommunityView 的课题组作用域（Issue #139）', () => {
  it('?teamId=：请求带 teamId，列表原样采用接口结果', async () => {
    // 接口返回一张别组的帖：证明前端没有再按组过滤（过滤已在服务端完成）
    communityApi.fetchCommunityPosts.mockResolvedValue({
      list: [post({ team: { id: '9', name: '别的组' } })],
      total: 1,
      page: 1,
      size: 12
    })

    const { wrapper } = await mountView('/community?teamId=7&mine=true')

    // 团队招募页看的是「该组名下的帖子」（不限发帖人），不带 mine
    expect(communityApi.fetchCommunityPosts).toHaveBeenCalledWith({
      page: 1,
      size: 12,
      tags: undefined,
      q: undefined,
      status: undefined,
      mine: undefined,
      teamId: '7'
    })
    expect(wrapper.text()).toContain('互联网+项目招前端')
  })

  it('不带 ?teamId=（广场）：请求不带 teamId', async () => {
    await mountView()

    const query = communityApi.fetchCommunityPosts.mock.calls[0][0] as Record<string, unknown>
    expect(query.teamId).toBeUndefined()
  })

  it('地址栏换了课题组：筛选按新地址还原、回到第 1 页重拉', async () => {
    // 先翻到第 2 页，确认换组后会回到第 1 页
    communityApi.fetchCommunityPosts.mockResolvedValue({
      list: [post()],
      total: 24,
      page: 2,
      size: 12
    })
    const { wrapper, router } = await mountView('/community?teamId=7')
    wrapper.findComponent({ name: 'ElPagination' }).vm.$emit('current-change', 2)
    await flushPromises()
    expect(communityApi.fetchCommunityPosts).toHaveBeenLastCalledWith(
      expect.objectContaining({ teamId: '7', page: 2 })
    )

    // 面包屑切到课题组 9
    await router.replace('/community?teamId=9')
    await flushPromises()

    expect(communityApi.fetchCommunityPosts).toHaveBeenLastCalledWith(
      expect.objectContaining({ teamId: '9', page: 1 })
    )
  })

  it('地址栏去掉了课题组（回到广场）：按「全部」重拉', async () => {
    communityApi.fetchCommunityPosts.mockResolvedValue({ list: [], total: 0, page: 1, size: 12 })
    const { router } = await mountView('/community?teamId=7')
    expect(communityApi.fetchCommunityPosts).toHaveBeenLastCalledWith(
      expect.objectContaining({ teamId: '7' })
    )

    await router.replace('/community')
    await flushPromises()

    const query = communityApi.fetchCommunityPosts.mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(query.teamId).toBeUndefined()
  })
})
