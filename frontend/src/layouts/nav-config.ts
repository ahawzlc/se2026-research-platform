import type { AppDomain } from '@/router'

export interface NavItem {
  path: string
  title: string
}

export interface NavGroup {
  label: string
  items: NavItem[]
}

export interface DomainConfig {
  key: AppDomain
  label: string
  defaultPath: string
  groups: NavGroup[]
}

/**
 * 顶栏两大类与对应侧边栏分组定义（Issue #60 U-1）。
 *
 * 约定：
 *  - 「工作台(/dashboard)」已退役，默认落地页为「项目概览(/overview)」；
 *  - 「好友(/friends)」移至顶栏右上角角标，不再占用侧边栏；
 *  - 后续线②审批中心(/approvals)挂入 workspace「课题组治理」，
 *    线③独立私信(/chat)挂入 community「社区与沟通」。
 */
export const DOMAIN_CONFIGS: Record<AppDomain, DomainConfig> = {
  workspace: {
    key: 'workspace',
    label: '项目与课题组',
    defaultPath: '/overview',
    groups: [
      {
        label: '项目协作',
        items: [
          { path: '/overview', title: '项目概览' },
          { path: '/projects', title: '项目管理' },
          { path: '/tasks', title: '任务看板' },
          { path: '/gantt', title: '甘特图' }
        ]
      },
      {
        label: '科研资产',
        items: [
          { path: '/literatures', title: '文献管理' },
          { path: '/achievements', title: '成果管理' }
        ]
      },
      {
        label: '课题组治理',
        items: [
          { path: '/members', title: '课题组成员' },
          { path: '/approvals', title: '审批中心' },
          { path: '/contribution', title: '参与度分析' }
        ]
      }
    ]
  },
  community: {
    key: 'community',
    label: '广场与沟通',
    defaultPath: '/community',
    groups: [
      {
        label: '社区与沟通',
        items: [
          { path: '/community', title: '组队广场' },
          { path: '/chat', title: '私信聊天' },
          { path: '/messages', title: '协作消息' },
          { path: '/meetings', title: '会议与讨论' }
        ]
      }
    ]
  }
}

export const DOMAIN_LIST: DomainConfig[] = [DOMAIN_CONFIGS.workspace, DOMAIN_CONFIGS.community]

/** 根据当前路由路径在对应大类的菜单中解析高亮项（子路由如 /community/12 高亮父项） */
export function resolveActiveMenu(path: string, domain: AppDomain): string {
  const items = DOMAIN_CONFIGS[domain].groups.flatMap((group) => group.items)
  return items.find((item) => path === item.path || path.startsWith(`${item.path}/`))?.path ?? ''
}
