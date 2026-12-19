import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import { useUserStore } from '@/store/user'

import type { Layer, ScopeKind } from '@/shell/nav'

declare module 'vue-router' {
  interface RouteMeta {
    /** 页面标题，同时用于浏览器标题与页面头 */
    title?: string
    /** 是否免登录 */
    public?: boolean
    /** 页面属于哪一层（个人 / 课题组 / 项目）；两层共用的页面写两层，按 URL 带的作用域参数判定 */
    layer?: Layer | Layer[]
    /** 页面的作用域参数是哪一种 */
    scope?: ScopeKind
    /** 满高页面：主列自己滚，不撑长整页 */
    fill?: boolean
    /** 三个 dashboard 自带面板入场，页面交接只做淡入 */
    entrance?: 'stagger'
    /** 模块负责人，便于对照分工 */
    owner?: string
  }
}

const routes: RouteRecordRaw[] = [
  {
    // 对外首页：公开页；未登录访问 / 时进入（见下方根路径重定向）
    path: '/welcome',
    name: 'welcome',
    component: () => import('@/views/landing/LandingView.vue'),
    meta: { title: '首页', public: true }
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { title: '登录', public: true }
  },
  {
    // 忘记密码（Issue #117）：公开页，两步自助找回
    path: '/forgot-password',
    name: 'forgot-password',
    component: () => import('@/views/ForgotPasswordView.vue'),
    meta: { title: '忘记密码', public: true }
  },
  {
    // 登录后的所有页面共用一个玻璃外壳（侧栏 + 顶栏），只换主列里的内容
    path: '/',
    component: () => import('@/shell/AppShell.vue'),
    // 已登录进个人工作台；未登录去对外首页
    redirect: () => (useUserStore().token ? '/home' : '/welcome'),
    children: [
      {
        // 个人 dashboard：个人 › 课题组 › 项目 的第一层
        path: 'home',
        name: 'home',
        component: () => import('@/views/home/HomeView.vue'),
        meta: { title: '首页', layer: 'me', entrance: 'stagger' }
      },
      {
        // 旧 /dashboard 已退役（Issue #60），保留重定向兼容老书签与深链
        path: 'dashboard',
        name: 'dashboard',
        redirect: '/home'
      },
      {
        // 旧「项目概览」由项目 dashboard 接管：带 projectId 的老链接直达该项目
        path: 'overview',
        name: 'overview',
        redirect: (to) =>
          typeof to.query.projectId === 'string' && to.query.projectId
            ? `/projects/${encodeURIComponent(to.query.projectId)}`
            : '/home'
      },
      {
        // 课题组 dashboard：第二层
        path: 'teams/:teamId',
        name: 'team',
        component: () => import('@/views/home/TeamView.vue'),
        meta: { title: '课题组', layer: 'team', entrance: 'stagger' }
      },
      {
        // 项目 dashboard：第三层；路径多一段，不影响旧的 /projects?id=… 深链
        path: 'projects/:projectId',
        name: 'project',
        component: () => import('@/views/home/ProjectView.vue'),
        meta: { title: '项目', layer: 'project', entrance: 'stagger' }
      },
      {
        path: 'community',
        name: 'community',
        component: () => import('@/views/CommunityView.vue'),
        meta: { title: '组队广场', layer: ['me', 'team'], scope: 'team', owner: '线②' }
      },
      {
        path: 'community/:id',
        name: 'community-post',
        component: () => import('@/views/CommunityPostView.vue'),
        meta: { title: '招募帖详情', layer: ['me', 'team'], owner: '线②' }
      },
      {
        // 项目管理：带 projectId 时是「项目设置」，带 teamId 时从课题组层进入（新建项目）
        path: 'projects',
        name: 'projects',
        component: () => import('@/views/ProjectsView.vue'),
        meta: { title: '项目管理', layer: ['project', 'team'], scope: 'project', owner: 'B' }
      },
      {
        path: 'tasks',
        name: 'tasks',
        component: () => import('@/views/TasksView.vue'),
        meta: { title: '任务看板', layer: 'project', scope: 'project', fill: true, owner: 'B' }
      },
      {
        path: 'gantt',
        name: 'gantt',
        component: () => import('@/views/GanttView.vue'),
        meta: { title: '甘特图', layer: 'project', scope: 'project', owner: 'B' }
      },
      {
        path: 'literatures',
        name: 'literatures',
        component: () => import('@/views/LiteraturesView.vue'),
        meta: { title: '文献管理', layer: ['me', 'project'], scope: 'project', owner: 'C' }
      },
      {
        path: 'meetings',
        name: 'meetings',
        component: () => import('@/views/MeetingsView.vue'),
        meta: { title: '会议与讨论', layer: 'project', scope: 'project', owner: 'C' }
      },
      {
        path: 'achievements',
        name: 'achievements',
        component: () => import('@/views/AchievementsView.vue'),
        meta: { title: '成果管理', layer: 'project', scope: 'project', owner: 'C' }
      },
      {
        path: 'chat',
        name: 'chat',
        component: () => import('@/views/ChatView.vue'),
        meta: { title: '私信聊天', layer: 'me', fill: true, owner: 'C' }
      },
      {
        path: 'messages',
        name: 'messages',
        component: () => import('@/views/MessagesView.vue'),
        meta: {
          title: '协作消息',
          layer: ['me', 'project'],
          scope: 'project',
          fill: true,
          owner: 'C'
        }
      },
      {
        path: 'contribution',
        name: 'contribution',
        component: () => import('@/views/ParticipationView.vue'),
        meta: { title: '参与度分析', layer: 'team', scope: 'team', owner: 'D' }
      },
      {
        path: 'members',
        name: 'members',
        component: () => import('@/views/MembersView.vue'),
        meta: { title: '课题组成员', layer: 'team', scope: 'team', owner: 'A' }
      },
      {
        // 线② 卡 A-4：审批中心；通知深链 /approvals?tab=inbox|outbox&id=<审批单 id>
        path: 'approvals',
        name: 'approvals',
        component: () => import('@/views/ApprovalCenterView.vue'),
        meta: { title: '审批中心', layer: ['me', 'team'], scope: 'team', owner: '线②' }
      },
      {
        path: 'notifications',
        name: 'notifications',
        component: () => import('@/views/NotificationsView.vue'),
        meta: { title: '通知中心', layer: 'me' }
      },
      {
        path: 'profile',
        name: 'profile',
        component: () => import('@/views/ProfileView.vue'),
        meta: { title: '个人主页', layer: 'me' }
      },
      {
        path: 'profile/settings',
        name: 'profile-settings',
        component: () => import('@/views/ProfileSettingsView.vue'),
        meta: { title: '账号与安全', layer: 'me' }
      },
      {
        path: 'profile/:userId',
        name: 'user-profile',
        component: () => import('@/views/ProfileView.vue'),
        meta: { title: '个人主页', layer: 'me' }
      },
      {
        path: 'friends',
        name: 'friends',
        component: () => import('@/views/FriendsView.vue'),
        meta: { title: '好友', layer: 'me' }
      }
    ]
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { title: '页面不存在', public: true }
  }
]

if (import.meta.env.DEV) {
  // 设计语言样本墙（实验）：只在开发态挂载，不进入构建产物
  routes.push({
    path: '/design-lab',
    name: 'design-lab',
    component: () => import('@/views/landing/StyleTilesView.vue'),
    meta: { title: '设计语言样本墙（实验）', public: true }
  })
}

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    // 同一页只改参数：立刻回顶。换页：等旧页面退场（100ms）后再回顶，
    // 否则旧页面会先跳回顶部再淡出。
    if (to.path === from.path) return { top: 0 }
    return new Promise((resolve) => {
      setTimeout(() => resolve({ top: 0 }), 110)
    })
  }
})

router.beforeEach((to) => {
  const userStore = useUserStore()
  if (to.meta.public) return true
  if (!userStore.token) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }
  // 兼容旧深链：私信已独立成 /chat（Issue #68 C-1），
  // 老的 /messages?peer=<id> 自动重定向到 /chat?peer=<id>，老书签不失效。
  if (to.name === 'messages' && typeof to.query.peer === 'string' && to.query.peer) {
    return { name: 'chat', query: { peer: to.query.peer } }
  }
  return true
})

router.afterEach((to) => {
  const base = import.meta.env.VITE_APP_TITLE || 'Labloom'
  document.title = to.meta.title ? `${to.meta.title} · ${base}` : base
})

export default router
