import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import { useUserStore } from '@/store/user'

export type AppDomain = 'workspace' | 'community'

declare module 'vue-router' {
  interface RouteMeta {
    /** 页面标题，同时用于浏览器标题与顶栏 */
    title?: string
    /** 是否免登录 */
    public?: boolean
    /** 所属顶栏大类（workspace=项目与课题组，community=广场与沟通；缺省表示通用个人页） */
    domain?: AppDomain
    /** 模块负责人，便于对照分工 */
    owner?: string
  }
}

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { title: '登录', public: true }
  },
  {
    // 忘记密码（Issue #117）：公开页，两步自助找回，不经过 BasicLayout
    path: '/forgot-password',
    name: 'forgot-password',
    component: () => import('@/views/ForgotPasswordView.vue'),
    meta: { title: '忘记密码', public: true }
  },
  {
    path: '/',
    component: () => import('@/layouts/BasicLayout.vue'),
    redirect: '/overview',
    children: [
      {
        // 旧 /dashboard 已退役（Issue #60），保留重定向兼容老书签与深链
        path: 'dashboard',
        name: 'dashboard',
        redirect: '/overview'
      },
      {
        path: 'community',
        name: 'community',
        component: () => import('@/views/CommunityView.vue'),
        meta: { title: '组队广场', domain: 'community', owner: '线②' }
      },
      {
        path: 'community/:id',
        name: 'community-post',
        component: () => import('@/views/CommunityPostView.vue'),
        meta: { title: '招募帖详情', domain: 'community', owner: '线②' }
      },
      {
        path: 'overview',
        name: 'overview',
        component: () => import('@/views/OverviewView.vue'),
        meta: { title: '项目概览', domain: 'workspace', owner: 'B' }
      },
      {
        path: 'projects',
        name: 'projects',
        component: () => import('@/views/ProjectsView.vue'),
        meta: { title: '项目管理', domain: 'workspace', owner: 'B' }
      },
      {
        path: 'tasks',
        name: 'tasks',
        component: () => import('@/views/TasksView.vue'),
        meta: { title: '任务看板', domain: 'workspace', owner: 'B' }
      },
      {
        path: 'gantt',
        name: 'gantt',
        component: () => import('@/views/GanttView.vue'),
        meta: { title: '甘特图', domain: 'workspace', owner: 'B' }
      },
      {
        path: 'literatures',
        name: 'literatures',
        component: () => import('@/views/LiteraturesView.vue'),
        meta: { title: '文献管理', domain: 'workspace', owner: 'C' }
      },
      {
        path: 'meetings',
        name: 'meetings',
        component: () => import('@/views/MeetingsView.vue'),
        meta: { title: '会议与讨论', domain: 'community', owner: 'C' }
      },
      {
        path: 'achievements',
        name: 'achievements',
        component: () => import('@/views/AchievementsView.vue'),
        meta: { title: '成果管理', domain: 'workspace', owner: 'C' }
      },
      {
        path: 'chat',
        name: 'chat',
        component: () => import('@/views/ChatView.vue'),
        meta: { title: '私信聊天', domain: 'community', owner: 'C' }
      },
      {
        path: 'messages',
        name: 'messages',
        component: () => import('@/views/MessagesView.vue'),
        meta: { title: '协作消息', domain: 'community', owner: 'C' }
      },
      {
        path: 'contribution',
        name: 'contribution',
        component: () => import('@/views/ParticipationView.vue'),
        meta: { title: '参与度分析', domain: 'workspace', owner: 'D' }
      },
      {
        path: 'members',
        name: 'members',
        component: () => import('@/views/MembersView.vue'),
        meta: { title: '课题组成员', domain: 'workspace', owner: 'A' }
      },
      {
        // 线② 卡 A-4：审批中心；通知深链 /approvals?tab=inbox|outbox&id=<审批单 id>
        path: 'approvals',
        name: 'approvals',
        component: () => import('@/views/ApprovalCenterView.vue'),
        meta: { title: '审批中心', domain: 'workspace', owner: '线②' }
      },
      {
        path: 'notifications',
        name: 'notifications',
        component: () => import('@/views/NotificationsView.vue'),
        meta: { title: '通知中心' }
      },
      {
        path: 'profile',
        name: 'profile',
        component: () => import('@/views/ProfileView.vue'),
        meta: { title: '个人主页' }
      },
      {
        path: 'profile/settings',
        name: 'profile-settings',
        component: () => import('@/views/ProfileSettingsView.vue'),
        meta: { title: '账号与安全' }
      },
      {
        path: 'profile/:userId',
        name: 'user-profile',
        component: () => import('@/views/ProfileView.vue'),
        meta: { title: '个人主页' }
      },
      {
        path: 'friends',
        name: 'friends',
        component: () => import('@/views/FriendsView.vue'),
        meta: { title: '好友', domain: 'community' }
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

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 })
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
  const base = import.meta.env.VITE_APP_TITLE || '校园科研项目协作与成果管理平台'
  document.title = to.meta.title ? `${to.meta.title} · ${base}` : base
})

export default router
