<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { Component } from 'vue'
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  KeyRound,
  MessageCircle,
  Plus,
  TriangleAlert
} from '@lucide/vue'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import AvatarStack from '@/components/glass/AvatarStack.vue'
import UserLink from '@/components/glass/UserLink.vue'
import IconTile from '@/components/glass/IconTile.vue'
import { ICONS } from '@/components/glass/icons'
import { ROLE_CLS, roleLabel, TINTS, type Tint } from '@/shell/tints'
import { useScopeStore } from '@/store/scope'
import { refreshScope } from '@/shell/useScope'
import { useMe } from '@/shell/useMe'
import {
  approvalsApi,
  literaturesApi,
  meetingsApi,
  notificationsApi,
  projectsApi,
  tasksApi,
  teamsApi
} from '@/api'
import type { ApprovalItem } from '@/api/approvals'
import type { LiteratureItem } from '@/api/literatures'
import type { MeetingItem } from '@/api/meetings'
import type { MilestoneItem } from '@/api/projects'
import type { NotificationItem } from '@/api/notifications'
import type { TaskItem } from '@/api/tasks'
import { fetchFootprint, fetchParticipationDetails, type Footprint } from '@/api/stats'
import { isTaskDueSoon, isTaskOverdue, filterMyTasks, type TodoFilter } from '@/utils/deadline'
import DashGreeting from './DashGreeting.vue'
import ActivityHeatmap from './ActivityHeatmap.vue'
import ProjectCard from './ProjectCard.vue'
import type { GreetAction, GreetStat, HeatDayEvent, TileTint } from './dash'
import { READ_STATE, teamPath } from './dash'
import {
  bjDayShift,
  bjToday,
  dayLabel,
  dayName,
  dimOfEvent,
  hhmm,
  mdLabel,
  monthLabel
} from './format'

// 个人工作台：三层里的第一层。侧栏只放属于「我」的功能，课题组是下一层逐个列出
const scope = useScopeStore()
const { me, name } = useMe()

const EMPTY_FOOTPRINT: Footprint = {
  modelVersion: '',
  days: 371,
  from: '',
  to: '',
  total: 0,
  totals: {},
  list: []
}

/* ---- 数据：每个面板首次响应前用骨架条占位 ---- */
const teamsReady = ref(false)
const tasksReady = ref(false)
const meetingsReady = ref(false)
const approvalsReady = ref(false)
const litsReady = ref(false)
const inboxReady = ref(false)
const myTasks = ref<TaskItem[]>([])
const meetings = ref<MeetingItem[]>([])
const approvals = ref<ApprovalItem[]>([])
const literatures = ref<LiteratureItem[]>([])
const inbox = ref<NotificationItem[]>([])
const footprint = ref<Footprint>(EMPTY_FOOTPRINT)
/** 课题组 → 成员昵称；课题组 → 邀请码（仅组长能拿到） */
const teamMembers = ref<Record<string, Array<{ id: string; name: string; avatar?: string }>>>({})
const inviteCodes = ref<Record<string, string>>({})
/** 项目 → 里程碑与成员昵称（项目卡用） */
const projectMilestones = ref<Record<string, MilestoneItem[]>>({})
const projectMembers = ref<Record<string, Array<{ id: string; name: string; avatar?: string }>>>({})

/* ---- 首页只列还没结题的项目；已结题 / 已归档的在课题组 dashboard 里 ---- */
const visibleProjectsOf = (teamId: string) =>
  scope
    .projectsOf(teamId)
    .filter((project) => project.status === 'active' || project.status === 'planning')
const trayTeams = computed(() =>
  scope.teams.map((team) => ({ ...team, projects: visibleProjectsOf(team.id) }))
)
const teamFilter = ref<'all' | string>('all')
const visibleTeams = computed(() =>
  teamFilter.value === 'all'
    ? trayTeams.value
    : trayTeams.value.filter((team) => team.id === teamFilter.value)
)

/* ---- 我的待办：分派给我且未完成的任务；勾选即在看板同款口径下完成 ---- */
const overdueCount = computed(() => myTasks.value.filter(isTaskOverdue).length)
/**
 * 三档筛选（全部 / 我逾期的 / 本周到期），口径沿用旧概览页（Issue #147）：
 * 列表按筛选结果展示并按截止日排序，头部计数仍是面板总数。
 */
const todoFilter = ref<TodoFilter>('all')
const filteredMyTasks = computed(() => filterMyTasks(myTasks.value, todoFilter.value))
const todoEmptyText = computed(() =>
  todoFilter.value === 'all' ? '待办已全部完成。' : '当前筛选下没有待办任务。'
)
const ticking = new Set<string>()
async function toggleTask(task: TaskItem): Promise<void> {
  if (ticking.has(task.id)) return
  ticking.add(task.id)
  try {
    await tasksApi.updateTaskStatus(task.id, 'done')
    myTasks.value = myTasks.value.filter((item) => item.id !== task.id)
  } catch {
    // 失败提示由 Axios 拦截器统一给出
  } finally {
    ticking.delete(task.id)
  }
}
const today = bjToday()
function dueLabel(task: TaskItem): string {
  if (isTaskOverdue(task)) return '已逾期'
  if (!task.dueDate) return '未排期'
  if (task.dueDate === today) return '今天'
  if (task.dueDate === bjDayShift(today, 1)) return '明天'
  return mdLabel(task.dueDate)
}
function dueCls(task: TaskItem): string {
  if (isTaskOverdue(task)) return 'gx-chip--coral'
  // 临期（今天起 3 天内截止）与进行中一样给琥珀提示色（Issue #147）
  if (isTaskDueSoon(task) || task.status === 'doing') return 'gx-chip--amber'
  return 'gx-chip--neutral'
}

/* ---- 问候区 ---- */
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const todayDate = computed(() => {
  const date = bjToday()
  const label = weekdayLabelOf(date)
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日 ${label}`
})
function weekdayLabelOf(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return WEEKDAYS[new Date(y, m - 1, d).getDay()]
}
const line = computed(() => {
  const parts: string[] = []
  parts.push(myTasks.value.length ? `${myTasks.value.length} 项待办待处理` : '待办已清空')
  if (overdueCount.value) parts.push(`${overdueCount.value} 项已逾期`)
  parts.push(`近 7 天 ${meetings.value.length} 场会议`)
  return parts.join('，')
})
const nextLine = computed(() => {
  const next = meetings.value[0]
  if (!next) return undefined
  return `${dayName(next.heldAt.slice(0, 10))} ${hhmm(next.heldAt)} · ${next.title}`
})
const actions: GreetAction[] = [
  { title: '新建项目', to: '/projects', icon: Plus, primary: true },
  { title: '邀请码入组', to: '/members', icon: KeyRound }
]
const stats = computed<GreetStat[]>(
  () =>
    [
      {
        label: '我的待办',
        value: myTasks.value.length,
        to: '/tasks',
        icon: ICONS.ListChecks,
        tint: 'cobalt'
      },
      {
        label: '已逾期',
        value: overdueCount.value,
        to: '/tasks',
        icon: TriangleAlert,
        tint: 'coral'
      },
      {
        label: '近 7 天会议',
        value: meetings.value.length,
        to: '/meetings',
        icon: CalendarDays,
        tint: 'violet'
      },
      {
        label: '待我审批',
        value: approvals.value.length,
        to: '/approvals?tab=inbox',
        icon: ICONS.Stamp,
        tint: 'teal'
      }
    ] as const
)

/* ---- 项目卡与会议行的课题组色 ---- */
function tintStyleOf(projectId: string | null): Record<string, string> {
  const project = projectId ? scope.projectById(projectId) : null
  const set = TINTS[(project?.tint ?? 'cobalt') as Tint]
  return { '--tint': set.dot, '--tint-soft': set.soft, '--tint-ink': set.ink }
}
const nextMilestoneOf = (projectId: string): MilestoneItem | null => {
  const pending = (projectMilestones.value[projectId] ?? []).filter(
    (milestone) => milestone.status === 'pending'
  )
  if (!pending.length) return null
  return [...pending].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'))[0]
}
const projectNameOf = (projectId: string | null): string =>
  (projectId ? scope.projectById(projectId)?.name : '') ?? ''

/* ---- 参与足迹：选中某一天后，从各课题组明细里取当天的动作 ---- */
async function loadDay(date: string): Promise<HeatDayEvent[]> {
  await scope.load()
  const pages = await Promise.all(
    scope.teams.map((team) =>
      fetchParticipationDetails({ teamId: team.id, page: 1, size: 100 }).catch(() => null)
    )
  )
  const events: HeatDayEvent[] = []
  for (const page of pages) {
    for (const event of page?.list ?? []) {
      if (event.createdAt.slice(0, 10) !== date) continue
      events.push({
        dim: dimOfEvent(event),
        title: event.source?.title ?? '',
        projectName: projectNameOf(event.source?.projectId ?? null),
        at: event.createdAt
      })
    }
  }
  return events.sort((a, b) => a.at.localeCompare(b.at))
}

/* ---- 通知行的去向与图标 ---- */
function inboxMeta(item: NotificationItem): { icon: Component; tint: TileTint; to: string } {
  if (item.refType === 'approval')
    return { icon: ICONS.Stamp, tint: 'amber', to: '/approvals?tab=inbox' }
  if (item.refType === 'friendship') return { icon: ICONS.Handshake, tint: 'peach', to: '/friends' }
  if (item.refType === 'community_post')
    return { icon: ICONS.Handshake, tint: 'peach', to: '/community' }
  if (item.refType === 'conversation')
    return { icon: MessageCircle, tint: 'sky', to: `/messages?conversation=${item.refId}` }
  return { icon: ICONS.Inbox, tint: 'sky', to: '/notifications' }
}

/* ---- 加载：所有面板并行取数，各自空态兜底 ---- */
onMounted(() => {
  refreshScope()
  void loadTeams()
  void loadTasks()
  void loadMeetings()
  void loadApprovals()
  void loadLiteratures()
  void loadInbox()
  void loadFootprint()
})

async function loadTeams(): Promise<void> {
  await scope.load(true)
  const teams = scope.teams
  const projectIds = Array.from(
    new Set(teams.flatMap((team) => visibleProjectsOf(team.id).map((project) => project.id)))
  )
  await Promise.all([
    ...teams.map(async (team) => {
      try {
        const members = await teamsApi.fetchTeamMembers(team.id, { page: 1, size: 100 })
        teamMembers.value[team.id] = members.list.map((member) => ({
          id: member.userId,
          name: member.nickname,
          avatar: member.avatar
        }))
      } catch {
        // 失败提示由拦截器统一给出；头像组留空
      }
      if (roleLabel(team.role) === '组长') {
        try {
          inviteCodes.value[team.id] = (await teamsApi.fetchTeamInviteCode(team.id)).inviteCode
        } catch {
          // 非组长拿不到邀请码：不展示
        }
      }
    }),
    ...projectIds.map(async (projectId) => {
      const [milestones, members] = await Promise.all([
        projectsApi.fetchMilestones(projectId).catch(() => [] as MilestoneItem[]),
        projectsApi
          .fetchProjectMembers(projectId)
          .then((list) =>
            list.map((member) => ({
              id: member.userId,
              name: member.nickname,
              avatar: member.avatar
            }))
          )
          .catch(() => [] as Array<{ id: string; name: string; avatar?: string }>)
      ])
      projectMilestones.value[projectId] = milestones
      projectMembers.value[projectId] = members
    })
  ])
  teamsReady.value = true
}

async function loadTasks(): Promise<void> {
  try {
    const all = await tasksApi.fetchAllTasks({ mine: true })
    myTasks.value = all.filter((task) => task.status !== 'done')
  } catch {
    // 失败提示由拦截器统一给出
  } finally {
    tasksReady.value = true
  }
}

async function loadMeetings(): Promise<void> {
  try {
    const result = await meetingsApi.fetchMeetings({
      from: today,
      to: bjDayShift(today, 6),
      order: 'asc',
      page: 1,
      size: 50
    })
    meetings.value = result.list
  } catch {
    // 失败提示由拦截器统一给出
  } finally {
    meetingsReady.value = true
  }
}

async function loadApprovals(): Promise<void> {
  try {
    const result = await approvalsApi.fetchApprovals({
      box: 'inbox',
      status: 'pending',
      page: 1,
      size: 50
    })
    approvals.value = result.list.filter((item) => item.canDecide)
  } catch {
    // 失败提示由拦截器统一给出
  } finally {
    approvalsReady.value = true
  }
}

async function loadLiteratures(): Promise<void> {
  try {
    const result = await literaturesApi.fetchLiteratures({ page: 1, size: 6 })
    literatures.value = result.list
  } catch {
    // 失败提示由拦截器统一给出
  } finally {
    litsReady.value = true
  }
}

async function loadInbox(): Promise<void> {
  try {
    const result = await notificationsApi.fetchNotifications({ page: 1, size: 6 })
    inbox.value = result.list
  } catch {
    // 失败提示由拦截器统一给出
  } finally {
    inboxReady.value = true
  }
}

async function loadFootprint(): Promise<void> {
  try {
    footprint.value = await fetchFootprint(371)
  } catch {
    // 失败提示由拦截器统一给出；热力图保持空格子
  }
}
</script>

<template>
  <div class="pg pg--dash">
    <DashGreeting
      script="Welcome back,"
      :title="name"
      :line="`${todayDate} · ${line}`"
      :next="nextLine"
      :actions="actions"
      :stats="stats"
    >
      <template #face>
        <UserLink :id="me?.id" :name="name" :size="52" class="greet-face greet-avatar">
          <AvatarFace :name="name" :avatar="me?.avatar" :size="52" />
        </UserLink>
      </template>
    </DashGreeting>

    <ActivityHeatmap :footprint="footprint" :load-day="loadDay" />

    <!-- 课题组加载中 / 还没有课题组 / 课题组托盘 -->
    <div v-if="!teamsReady" class="pg-skeleton" aria-hidden="true">
      <i v-for="n in 4" :key="n"></i>
    </div>

    <!-- 还没有课题组：一行 + 两个入口 -->
    <section v-else-if="!scope.teams.length" class="team" aria-label="课题组">
      <header class="team-head gx-panel">
        <span class="team-dot" aria-hidden="true"></span>
        <h2>课题组</h2>
      </header>
      <div class="team-projects">
        <article class="pc gx-panel gx-tight">
          <header class="pc-head">
            <h3>还没有加入课题组</h3>
          </header>
          <footer class="pc-foot">
            <div class="pc-actions">
              <router-link class="gx-btn gx-btn--sm gx-btn--primary" to="/community">
                去组队广场
              </router-link>
              <router-link class="gx-btn gx-btn--sm gx-btn--glass" to="/members">
                凭邀请码入组
              </router-link>
            </div>
          </footer>
        </article>
      </div>
    </section>

    <template v-else>
      <!-- 课题组筛选：全部 / 单个课题组 -->
      <div class="team-filter gx-enter" style="--i: 5" role="group" aria-label="按课题组筛选">
        <button
          type="button"
          class="tf"
          :class="{ 'is-on': teamFilter === 'all' }"
          :aria-pressed="teamFilter === 'all'"
          @click="teamFilter = 'all'"
        >
          全部课题组
          <em class="gx-num">{{ trayTeams.length }}</em>
        </button>
        <button
          v-for="team in trayTeams"
          :key="team.id"
          type="button"
          class="tf"
          :class="{ 'is-on': teamFilter === team.id }"
          :aria-pressed="teamFilter === team.id"
          :style="{
            '--tint': TINTS[team.tint].dot,
            '--tint-soft': TINTS[team.tint].soft,
            '--tint-ink': TINTS[team.tint].ink
          }"
          @click="teamFilter = team.id"
        >
          <i></i>
          {{ team.name }}
          <em class="gx-num">{{ team.projects.length }}</em>
        </button>
      </div>

      <!-- 课题组 → 项目：点课题组条进入课题组 dashboard，点项目卡进入项目 dashboard -->
      <section
        v-for="team in visibleTeams"
        :key="team.id"
        class="team"
        :style="{
          '--tint': TINTS[team.tint].dot,
          '--tint-soft': TINTS[team.tint].soft,
          '--tint-ink': TINTS[team.tint].ink,
          '--cover': TINTS[team.tint].cover
        }"
        :aria-label="team.name"
      >
        <header class="team-head gx-panel">
          <span class="team-dot" aria-hidden="true"></span>
          <router-link class="team-link" :to="teamPath(team.id)">
            <h2>{{ team.name }}</h2>
            <ArrowUpRight :size="14" aria-hidden="true" />
          </router-link>
          <span class="gx-chip" :class="ROLE_CLS[roleLabel(team.role)]">
            {{ roleLabel(team.role) }}
          </span>
          <AvatarStack
            :people="teamMembers[team.id] ?? []"
            :size="24"
            :max="5"
            class="team-members"
          />
          <span v-if="inviteCodes[team.id]" class="team-code">
            邀请码
            <b class="gx-num">{{ inviteCodes[team.id] }}</b>
          </span>
        </header>
        <div v-if="teamsReady" class="team-projects">
          <template v-if="team.projects.length">
            <ProjectCard
              v-for="project in team.projects"
              :key="project.id"
              :project="project"
              :people="projectMembers[project.id] ?? []"
              :next-milestone="nextMilestoneOf(project.id)"
            />
          </template>
          <article v-else class="pc gx-panel gx-tight">
            <header class="pc-head">
              <h3>还没有项目</h3>
            </header>
            <footer class="pc-foot">
              <router-link class="pc-pending" :to="`/projects?teamId=${team.id}&create=1`">
                新建项目
                <ArrowUpRight :size="13" aria-hidden="true" />
              </router-link>
            </footer>
          </article>
        </div>
        <div v-else class="team-projects">
          <article class="pc gx-panel gx-tight">
            <div class="pg-skeleton" aria-hidden="true">
              <i v-for="n in 3" :key="n"></i>
            </div>
          </article>
        </div>
      </section>
    </template>

    <!-- 信息面板 -->
    <div class="panels">
      <section class="panel panel--7 gx-panel" aria-labelledby="h-tasks">
        <header class="panel-head tasks-head">
          <IconTile :icon="ICONS.ListChecks" :size="34" />
          <h2 id="h-tasks">我的待办</h2>
          <span class="gx-chip gx-chip--cobalt gx-chip--bare gx-num">{{ myTasks.length }}</span>
          <el-radio-group
            v-model="todoFilter"
            size="small"
            class="todo-filter"
            aria-label="待办筛选"
          >
            <el-radio-button value="all">全部</el-radio-button>
            <el-radio-button value="overdue">我逾期的</el-radio-button>
            <el-radio-button value="week">本周到期</el-radio-button>
          </el-radio-group>
          <router-link class="panel-more" to="/tasks">
            任务看板
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <TransitionGroup v-if="tasksReady" name="list" tag="ul" class="tasks">
          <li v-for="task in filteredMyTasks" :key="task.id">
            <button
              type="button"
              class="tick"
              :aria-label="`完成「${task.title}」`"
              @click="toggleTask(task)"
            >
              <Check :size="13" aria-hidden="true" />
            </button>
            <router-link
              class="task-body"
              :to="`/tasks?projectId=${task.projectId}&taskId=${task.id}`"
            >
              <b>{{ task.title }}</b>
              <span>{{ task.projectName }}</span>
            </router-link>
            <span class="gx-chip" :class="dueCls(task)">{{ dueLabel(task) }}</span>
          </li>
          <li v-if="!filteredMyTasks.length" key="empty" class="is-empty">{{ todoEmptyText }}</li>
        </TransitionGroup>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 4" :key="n"></i>
        </div>
      </section>

      <section class="panel panel--5 gx-panel" aria-labelledby="h-approvals">
        <header class="panel-head">
          <IconTile :icon="ICONS.Stamp" tint="amber" :size="34" />
          <h2 id="h-approvals">待我审批</h2>
          <span class="gx-chip gx-chip--amber gx-chip--bare gx-num">{{ approvals.length }}</span>
          <router-link class="panel-more" to="/approvals?tab=inbox">
            审批中心
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="approvalsReady" class="approvals">
          <li v-for="item in approvals" :key="item.id">
            <router-link class="approval" :to="`/approvals?tab=inbox&id=${item.id}`">
              <span
                class="gx-chip"
                :class="item.type === 'project_founding' ? 'gx-chip--cobalt' : 'gx-chip--teal'"
              >
                {{ item.type === 'project_founding' ? '立项' : '成果' }}
              </span>
              <span class="ap-body">
                <b>{{ item.ref.title }}</b>
                <span>
                  <UserLink inline :id="item.applicant.id" :name="item.applicant.nickname">
                    {{ item.applicant.nickname }}
                  </UserLink>
                  提交 · {{ item.team.name }}
                </span>
              </span>
              <em>{{ dayLabel(item.createdAt) }}</em>
            </router-link>
          </li>
          <li v-if="!approvals.length" class="is-empty">没有等着我处理的单子。</li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </section>

      <section class="panel panel--4 gx-panel" aria-labelledby="h-meetings">
        <header class="panel-head">
          <IconTile :icon="ICONS.CalendarDays" tint="violet" :size="34" />
          <h2 id="h-meetings">近期会议</h2>
          <router-link class="panel-more" to="/meetings">
            会议与讨论
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="meetingsReady" class="meetings">
          <li v-for="meeting in meetings" :key="meeting.id" :style="tintStyleOf(meeting.projectId)">
            <router-link
              class="meeting"
              :to="`/meetings?projectId=${meeting.projectId}&meetingId=${meeting.id}`"
            >
              <span class="mtg-date">
                <em>{{ monthLabel(meeting.heldAt) }}</em>
                <b class="gx-num">{{ meeting.heldAt.slice(8, 10) }}</b>
              </span>
              <span class="mtg-body">
                <b>{{ meeting.title }}</b>
                <span>
                  {{ dayName(meeting.heldAt.slice(0, 10)) }} {{ hhmm(meeting.heldAt) }}
                  <template v-if="meeting.location">· {{ meeting.location }}</template>
                </span>
                <span class="mtg-project">{{ meeting.projectName }}</span>
              </span>
            </router-link>
          </li>
          <li v-if="!meetings.length" class="is-empty">
            近 7 天没有会议。
            <router-link class="empty-action" to="/meetings">去安排</router-link>
          </li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </section>

      <section class="panel panel--4 gx-panel" aria-labelledby="h-literature">
        <header class="panel-head">
          <IconTile :icon="ICONS.BookOpen" tint="sky" :size="34" />
          <h2 id="h-literature">最近文献</h2>
          <router-link class="panel-more" to="/literatures">
            文献
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="litsReady">
          <li v-for="item in literatures" :key="item.id">
            <router-link
              class="row"
              :to="{
                path: '/literatures',
                query: { id: item.id, ...(item.projectId ? { projectId: item.projectId } : {}) }
              }"
            >
              <span class="row-body">
                <b>{{ item.title }}</b>
                <span>
                  <UserLink inline :id="item.uploaderId" :name="item.uploaderName">
                    {{ item.uploaderName }}
                  </UserLink>
                  · {{ mdLabel(item.createdAt.slice(0, 10)) }}
                  <template v-if="item.projectId">· {{ projectNameOf(item.projectId) }}</template>
                </span>
              </span>
              <span class="gx-chip" :class="READ_STATE[item.readStatus].cls">
                {{ READ_STATE[item.readStatus].label }}
              </span>
            </router-link>
          </li>
          <li v-if="!literatures.length" class="is-empty">
            还没有文献记录。
            <router-link class="empty-action" to="/literatures">去上传</router-link>
          </li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </section>

      <section class="panel panel--4 gx-panel" aria-labelledby="h-inbox">
        <header class="panel-head">
          <IconTile :icon="ICONS.Inbox" tint="sky" :size="34" />
          <h2 id="h-inbox">最新动态</h2>
          <router-link class="panel-more" to="/notifications">
            通知中心
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="inboxReady" class="inbox">
          <li v-for="item in inbox" :key="item.id">
            <router-link class="inbox-row" :to="inboxMeta(item).to">
              <IconTile :icon="inboxMeta(item).icon" :tint="inboxMeta(item).tint" :size="32" />
              <span class="inbox-text">{{ item.title }}</span>
              <em>{{ dayLabel(item.createdAt) }}</em>
            </router-link>
          </li>
          <li v-if="!inbox.length" class="is-empty">还没有新动态。</li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </section>
    </div>

    <footer class="home-foot">
      <span>Labloom · 校园科研项目协作与成果管理平台</span>
    </footer>
  </div>
</template>

<style scoped>
/* 待办筛选：贴着面板头右侧，列表链接之前。
   「更多」的收紧只作用于待办面板头（tasks-head）——全局 dash.css 的
   .panel-more { margin-left: auto } 是其余面板「更多」右对齐的唯一手段，不能清零（PR #150 审查 P1） */
.tasks-head .todo-filter {
  margin-left: auto;
}
.tasks-head .panel-more {
  margin-left: 0;
}

/* 空态里的动作链接：一行文案 + 一个能填上它的动作 */
.empty-action {
  margin-left: 6px;
  font-weight: 600;
  color: var(--gx-indigo);
}
.empty-action:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
/* 还没有课题组 / 还没有项目时的玻璃小卡 */
.pc-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.pc .pg-skeleton {
  padding: 6px 0;
}
</style>
