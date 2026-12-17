/**
 * 课题组申请审批面板组件测试（Issue #133）。
 *
 * 覆盖：
 *  - 申请列表渲染出申请人昵称；
 *  - 点击申请人（头像 / 昵称区域）跳转到对应个人主页 `/profile/:id`；
 *  - 缺少申请人 id 时不崩溃也不跳转。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import ApplicationsPanel from '@/components/community/ApplicationsPanel.vue'
import type { ApplicationItem, CommunityPostItem } from '@/api/community'

const mocks = vi.hoisted(() => ({
  communityApi: {
    fetchPostApplications: vi.fn()
  },
  routerPush: vi.fn()
}))

const { communityApi, routerPush } = mocks

vi.mock('@/api', () => ({
  communityApi: mocks.communityApi
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.routerPush })
}))

const post: CommunityPostItem = {
  id: 'p1',
  title: '智能感知课题组招募',
  content: '',
  recruitTotal: 3,
  recruitedCount: 1,
  status: 'recruiting',
  tags: [],
  author: { id: '1', nickname: '发帖人', avatar: '' },
  team: null,
  isAuthor: true,
  myApplication: null,
  pendingCount: 1,
  createdAt: '2026-12-01 10:00:00',
  updatedAt: '2026-12-01 10:00:00'
}

function makeApplication(applicantId: string): ApplicationItem {
  return {
    id: 'a1',
    postId: post.id,
    status: 'pending',
    note: '有相关项目经验',
    createdAt: '2026-12-02 10:00:00',
    handledAt: '',
    applicant: { id: applicantId, nickname: '李四', avatar: '' }
  }
}

function mountPanel() {
  return mount(ApplicationsPanel, {
    props: { post },
    global: {
      plugins: [ElementPlus]
    }
  })
}

describe('ApplicationsPanel 申请人主页跳转（Issue #133）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    communityApi.fetchPostApplications.mockResolvedValue({
      list: [makeApplication('u2')],
      total: 1,
      page: 1,
      size: 10
    })
  })

  it('申请列表渲染出申请人昵称', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.text()).toContain('李四')
    expect(communityApi.fetchPostApplications).toHaveBeenCalledWith('p1', {
      status: 'pending',
      page: 1,
      size: 10
    })
  })

  it('点击申请人昵称跳转到 /profile/u2', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.find('.applicant-name').trigger('click')

    expect(routerPush).toHaveBeenCalledWith({ path: '/profile/u2' })
  })

  it('点击申请人头像同样跳转到 /profile/u2', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.find('.applicant .el-avatar').trigger('click')

    expect(routerPush).toHaveBeenCalledWith({ path: '/profile/u2' })
  })

  it('申请人 id 缺失时不跳转也不报错', async () => {
    communityApi.fetchPostApplications.mockResolvedValue({
      list: [makeApplication('')],
      total: 1,
      page: 1,
      size: 10
    })
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.find('.applicant').trigger('click')

    expect(routerPush).not.toHaveBeenCalled()
  })
})
