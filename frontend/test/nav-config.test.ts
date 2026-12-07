/**
 * 双大类导航配置测试（Issue #60 U-1）。
 *
 * 覆盖：
 *  - 恰好两大类（项目与课题组 / 广场与沟通），且各有默认落地页；
 *  - 菜单项跨大类不重复；退役的 /dashboard 与移到顶栏的 /friends 不再出现在侧边栏；
 *  - resolveActiveMenu 对精确路径与子路由（/community/12）都能解析出高亮项。
 */
import { describe, expect, it } from 'vitest'
import { DOMAIN_CONFIGS, DOMAIN_LIST, resolveActiveMenu } from '@/layouts/nav-config'

describe('双大类导航配置（Issue #60）', () => {
  it('恰好两大类：项目与课题组 / 广场与沟通，各有默认落地页', () => {
    expect(DOMAIN_LIST.map((d) => d.key)).toEqual(['workspace', 'community'])
    expect(DOMAIN_LIST.map((d) => d.label)).toEqual(['项目与课题组', '广场与沟通'])
    expect(DOMAIN_CONFIGS.workspace.defaultPath).toBe('/overview')
    expect(DOMAIN_CONFIGS.community.defaultPath).toBe('/community')
  })

  it('侧边栏菜单项跨大类不重复', () => {
    const all = DOMAIN_LIST.flatMap((d) => d.groups.flatMap((g) => g.items.map((i) => i.path)))
    expect(new Set(all).size).toBe(all.length)
  })

  it('退役的 /dashboard 与移到顶栏的 /friends 不在侧边栏', () => {
    const all = DOMAIN_LIST.flatMap((d) => d.groups.flatMap((g) => g.items.map((i) => i.path)))
    expect(all).not.toContain('/dashboard')
    expect(all).not.toContain('/friends')
  })

  it('线② 审批中心挂在 workspace「课题组治理」分组（卡 A-4）', () => {
    const governance = DOMAIN_CONFIGS.workspace.groups.find((g) => g.label === '课题组治理')
    expect(governance?.items.map((i) => i.path)).toContain('/approvals')
    expect(governance?.items.find((i) => i.path === '/approvals')?.title).toBe('审批中心')
  })

  it('resolveActiveMenu：精确路径与子路由都能高亮，未匹配返回空串', () => {
    expect(resolveActiveMenu('/overview', 'workspace')).toBe('/overview')
    expect(resolveActiveMenu('/community/12', 'community')).toBe('/community')
    expect(resolveActiveMenu('/community', 'workspace')).toBe('')
    expect(resolveActiveMenu('/notifications', 'workspace')).toBe('')
  })
})
