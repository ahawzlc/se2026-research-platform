/**
 * 消息引用卡片（Issue #70 C-2）的跳转口径。
 *
 * 这条用例钉的是一个曾经真实存在的死链 bug：
 * 卡片拼的是 REST 风格子路径 `/achievements/<id>` / `/literatures/<id>`，
 * 而路由表里根本没有这两条路由（只有 `/projects/:projectId` 项目 dashboard），
 * 点开必然落到末尾的 catch-all「页面不存在」。
 *
 * 正确口径是各页 onMounted 里读的 **query 深链**：
 *   /achievements?id=<成果 id>   → AchievementsView 弹出详情并高亮行
 *   /literatures?id=<文献 id>    → LiteraturesView 定位列表行
 *   /projects?id=<项目 id>       → ProjectsView 弹出详情抽屉
 *   /tasks?taskId=<任务 id>      → TasksView 定位到任务所在项目并打开该任务
 *
 * 覆盖分支：
 *  - 四种类型都拼成 query 口径（不是子路径）；
 *  - 目标已删除 → 灰条「引用内容已删除」，不给链接；
 *  - 类型未知 → 灰条「引用内容不可用」，不静默消失；
 *  - 没有引用 → 不渲染任何节点。
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import MessageRefCard from '@/components/MessageRefCard.vue'
import type { MessageRef } from '@/api/conversations'

function makeRef(overrides: Partial<MessageRef> = {}): MessageRef {
  return {
    type: 'project',
    id: '12',
    title: '智能感知平台',
    projectName: '',
    deleted: false,
    ...overrides
  }
}

function mountWith(refs: MessageRef[]) {
  return mount(MessageRefCard, {
    props: { message: { refs } as never }
  })
}

describe('引用卡片的跳转链接', () => {
  it.each([
    ['project', '/projects?id=12'],
    ['achievement', '/achievements?id=12'],
    ['literature', '/literatures?id=12'],
    ['task', '/tasks?taskId=12']
  ] as const)('%s 类型拼成 query 深链 %s', (type, expected) => {
    const wrapper = mountWith([makeRef({ type })])
    const anchor = wrapper.find('a.ref-zone')
    expect(anchor.exists()).toBe(true)
    expect(anchor.attributes('href')).toBe(expected)
    // 新标签页打开，保留当前对话上下文
    expect(anchor.attributes('target')).toBe('_blank')
    expect(anchor.attributes('rel')).toBe('noopener noreferrer')
  })

  it('不再拼 REST 风格子路径（路由表里没有这些路由）', () => {
    for (const type of ['achievement', 'literature'] as const) {
      const wrapper = mountWith([makeRef({ type })])
      const href = wrapper.find('a.ref-zone').attributes('href') ?? ''
      expect(href).not.toMatch(new RegExp(`^/${type}s/\\d+$`))
    }
  })

  it('id 里的特殊字符会被编码', () => {
    const wrapper = mountWith([makeRef({ type: 'literature', id: 'a b&c' })])
    expect(wrapper.find('a.ref-zone').attributes('href')).toBe('/literatures?id=a%20b%26c')
  })

  it('目标已删除 → 灰条提示，不给死链', () => {
    const wrapper = mountWith([makeRef({ deleted: true })])
    expect(wrapper.find('a.ref-zone').exists()).toBe(false)
    expect(wrapper.text()).toContain('引用内容已删除')
  })

  it('类型未知 → 灰条「引用内容不可用」，不静默消失', () => {
    const wrapper = mountWith([makeRef({ type: 'unknown' as never })])
    expect(wrapper.find('a.ref-zone').exists()).toBe(false)
    expect(wrapper.text()).toContain('引用内容不可用')
  })

  it('没有引用 → 不渲染任何节点', () => {
    const wrapper = mountWith([])
    expect(wrapper.find('.ref-zone').exists()).toBe(false)
    expect(wrapper.text().trim()).toBe('')
  })

  it('一条消息多个引用 → 每个都渲染', () => {
    const wrapper = mountWith([
      makeRef({ type: 'project', id: '1' }),
      makeRef({ type: 'achievement', id: '2' }),
      makeRef({ type: 'literature', id: '3' }),
      makeRef({ type: 'task', id: '4' })
    ])
    const anchors = wrapper.findAll('a.ref-zone')
    expect(anchors).toHaveLength(4)
    expect(anchors.map((a) => a.attributes('href'))).toEqual([
      '/projects?id=1',
      '/achievements?id=2',
      '/literatures?id=3',
      '/tasks?taskId=4'
    ])
  })
})
