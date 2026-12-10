<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { authApi, meetingsApi } from '@/api'
import type { ProjectItem } from '@/api/projects'
import type { MeetingItem } from '@/api/meetings'
import type { TaskItem, TaskPriority, TaskStatus } from '@/api/tasks'
import { filterMyTasks, isTaskOverdue, loadMyTasks, loadOverview, today } from '@/utils/overview'
import type { OverviewSnapshot, TodoFilter } from '@/utils/overview'
import { useUserStore } from '@/store/user'

/**
 * 项目概览（卡 B-补1，SRS 故事 B07）：一屏回答「谁在做什么、哪些逾期」。
 * 逾期专区同时是 C-补1 逾期提醒的常驻入口；数据由 utils/overview 聚合既有接口。
 *
 * Issue #60（U-1）：原「工作台 /dashboard」退役，本页成为默认落地页——
 * 我的待办（F-3）与未来 7 天会议（F-2）两张实时卡片从工作台原样迁入。
 */
const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

const snapshot = ref<OverviewSnapshot | null>(null)
const loading = ref(false)

/** 概览跳转参数：?projectId= 时过滤到单项目（从项目卡片点「查看任务」进来） */
const focusProjectId = ref((route.query.projectId as string) || '')

// ---------------------------------------------------------------- 我的待办（F-3 迁入）
const myTasks = ref<TaskItem[]>([])
const todoFilter = ref<TodoFilter>('all')
const todosLoading = ref(true)
const todosFailed = ref(false)

const filteredMyTasks = computed(() => filterMyTasks(myTasks.value, todoFilter.value))

function openTaskBoard(task: TaskItem): void {
  void router.push({ path: '/tasks', query: { projectId: task.projectId } })
}

async function loadTodos(): Promise<void> {
  todosLoading.value = true
  todosFailed.value = false
  try {
    if (!userStore.userInfo) {
      const info = await authApi.fetchMe()
      userStore.setUserInfo(info)
    }
    myTasks.value = await loadMyTasks(userStore.userInfo?.id)
  } catch {
    myTasks.value = []
    todosFailed.value = true
  } finally {
    todosLoading.value = false
  }
}

// ---------------------------------------------------------------- 未来 7 天会议（F-2 迁入）
const recentMeetings = ref<MeetingItem[]>([])

async function loadMeetings(): Promise<void> {
  try {
    const now = Date.now()
    const week = now + 7 * 24 * 60 * 60 * 1000
    const all: MeetingItem[] = []
    let page = 1
    while (true) {
      const result = await meetingsApi.fetchMeetings({ page, size: 100 })
      all.push(...result.list)
      const last = result.list[result.list.length - 1]
      // 接口按开始时间倒序；过去/未安排时间之后不再有未来会议。
      const lastStart = last?.heldAt
        ? new Date(last.heldAt.replace(' ', 'T') + '+08:00').getTime()
        : 0
      if (result.list.length < 100 || all.length >= result.total || lastStart < now) break
      page += 1
    }
    recentMeetings.value = all
      .filter((meeting) => {
        if (!meeting.heldAt) return false
        const startsAt = new Date(meeting.heldAt.replace(' ', 'T') + '+08:00').getTime()
        return startsAt >= now && startsAt <= week
      })
      .sort((a, b) => a.heldAt.localeCompare(b.heldAt))
      .slice(0, 8)
  } catch {
    recentMeetings.value = []
  }
}

// ---------------------------------------------------------------- 概览主体
/** 逾期计数（供测试与展示；明细在 snapshot 里） */
const overdueTasks = ref(0)
const overdueMilestones = ref(0)

const visibleTasks = computed<TaskItem[]>(() => {
  if (!snapshot.value) return []
  const tasks = snapshot.value.activeTasks
  return focusProjectId.value ? tasks.filter((t) => t.projectId === focusProjectId.value) : tasks
})

const PRIORITY_META: Record<TaskPriority, { label: string; type: 'danger' | 'warning' | 'info' }> =
  {
    high: { label: '高', type: 'danger' },
    medium: { label: '中', type: 'warning' },
    low: { label: '低', type: 'info' }
  }

const STATUS_META: Record<TaskStatus, { label: string; type: 'info' | 'warning' }> = {
  todo: { label: '待办', type: 'info' },
  doing: { label: '进行中', type: 'warning' },
  done: { label: '已完成', type: 'info' }
}

/** 谁在做什么：按负责人归组（跨项目），逾期任务排最前 */
const memberGroups = computed(() => {
  const groups = new Map<string, TaskItem[]>()
  for (const task of visibleTasks.value) {
    const key = task.assignees.map((assignee) => assignee.nickname).join('、') || '待认领'
    groups.set(key, [...(groups.get(key) ?? []), task])
  }
  return [...groups.entries()]
    .map(([name, tasks]) => ({
      name,
      tasks: [...tasks].sort((a, b) => {
        const aOver = a.dueDate && a.dueDate < today() ? 0 : 1
        const bOver = b.dueDate && b.dueDate < today() ? 0 : 1
        return aOver - bOver || a.dueDate.localeCompare(b.dueDate)
      })
    }))
    .sort((a, b) => b.tasks.length - a.tasks.length)
})

const overdueCount = computed(
  () => (snapshot.value?.overdueTasks.length ?? 0) + (snapshot.value?.overdueMilestones.length ?? 0)
)

/** 项目卡片排序：逾期的项目排前 */
const sortedProjects = computed<ProjectItem[]>(() => {
  if (!snapshot.value) return []
  const overdue = new Set([
    ...snapshot.value.overdueTasks.map((t) => t.projectId),
    ...snapshot.value.overdueMilestones.map((m) => m.projectId)
  ])
  return [...snapshot.value.projects].sort(
    (a, b) => Number(overdue.has(b.id)) - Number(overdue.has(a.id))
  )
})

function projectOverdue(id: string): number {
  if (!snapshot.value) return 0
  const tasks = snapshot.value.overdueTasks.filter((t) => t.projectId === id).length
  const milestones = snapshot.value.overdueMilestones.filter((m) => m.projectId === id).length
  return tasks + milestones
}

function projectProgress(project: ProjectItem): number {
  if (project.taskTotal === 0) return 0
  return Math.round((project.taskDone / project.taskTotal) * 100)
}

/** 项目截止临期/逾期提示（B-补1 对项目本身的截止日也给出提示） */
function projectEndDateHint(
  project: ProjectItem
): { text: string; type: 'danger' | 'warning' } | null {
  if (!project.endDate) return null
  if (project.endDate < today()) return { text: `已过截止 ${project.endDate}`, type: 'danger' }
  const in7 = new Date()
  in7.setDate(in7.getDate() + 7)
  if (project.endDate <= today(in7)) {
    return { text: `临近截止 ${project.endDate}`, type: 'warning' }
  }
  return null
}

function clearFocus(): void {
  focusProjectId.value = ''
  void router.replace({ query: {} })
}

function goTasks(projectId: string): void {
  void router.push({ path: '/tasks', query: { projectId } })
}

async function refresh(): Promise<void> {
  loading.value = true
  try {
    const snap = await loadOverview()
    snapshot.value = snap
    overdueTasks.value = snap.overdueTasks.length
    overdueMilestones.value = snap.overdueMilestones.length
  } catch {
    // 汇总失败不影响待办/会议卡片，也不依赖 /auth/me（沿用原工作台口径）
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  await Promise.all([refresh(), loadTodos(), loadMeetings()])
})
</script>

<template>
  <div class="overview" v-loading="loading">
    <!-- ① 我的待办 + 未来 7 天会议（原工作台迁移，Issue #60 U-1） -->
    <el-row :gutter="16" class="home-row">
      <el-col :xs="24" :lg="12">
        <el-card shadow="never" class="my-todos">
          <template #header>
            <div class="todo-head">
              <span>我的待办</span>
              <el-radio-group v-model="todoFilter" size="small">
                <el-radio-button value="all">全部</el-radio-button>
                <el-radio-button value="overdue">我逾期的</el-radio-button>
                <el-radio-button value="week">本周到期</el-radio-button>
              </el-radio-group>
            </div>
          </template>

          <p v-if="todosLoading" role="status" class="tip-text">正在加载待办任务…</p>
          <el-alert v-else-if="todosFailed" type="warning" :closable="false" title="待办加载失败">
            <el-button text @click="loadTodos">重试</el-button>
          </el-alert>
          <el-empty
            v-else-if="filteredMyTasks.length === 0"
            description="当前筛选下没有待办任务"
            :image-size="60"
          />
          <button
            v-for="task in filteredMyTasks"
            :key="task.id"
            type="button"
            class="todo-item"
            @click="openTaskBoard(task)"
          >
            <span class="todo-title">{{ task.title }}</span>
            <span class="todo-project">{{ task.projectName }}</span>
            <span
              v-if="task.dueDate"
              class="todo-due"
              :class="{ 'is-overdue': isTaskOverdue(task) }"
            >
              {{ isTaskOverdue(task) ? '已逾期 ' : '' }}{{ task.dueDate }}
            </span>
            <span v-else class="todo-due">未设置截止日期</span>
          </button>
        </el-card>
      </el-col>
      <el-col :xs="24" :lg="12">
        <el-card v-if="recentMeetings.length" shadow="never" class="recent-meetings">
          <template #header>
            <div class="recent-head">
              <span>未来 7 天会议</span>
              <router-link to="/meetings">查看全部</router-link>
            </div>
          </template>
          <div v-for="meeting in recentMeetings" :key="meeting.id" class="recent-item">
            <router-link :to="`/meetings?meetingId=${meeting.id}`">{{ meeting.title }}</router-link>
            <span>{{ meeting.heldAt }} · {{ meeting.projectName }}</span>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <!-- ② 逾期提醒（C-补1 常驻入口） -->
    <h2 class="section-title">逾期提醒</h2>
    <el-alert
      v-if="overdueCount > 0"
      type="error"
      :closable="false"
      show-icon
      :title="`${snapshot?.overdueTasks.length ?? 0} 个任务、${snapshot?.overdueMilestones.length ?? 0} 个里程碑已逾期`"
    >
      <div class="overdue-list">
        <div v-for="task in snapshot?.overdueTasks" :key="'t' + task.id" class="overdue-item">
          <span class="overdue-date">{{ task.dueDate }}</span>
          <span class="overdue-title">{{ task.title }}</span>
          <span class="muted">{{ task.projectName }}</span>
          <span class="muted">
            {{ task.assignees.map((assignee) => assignee.nickname).join('、') || '待认领' }}
          </span>
        </div>
        <div v-for="m in snapshot?.overdueMilestones" :key="'m' + m.id" class="overdue-item">
          <span class="overdue-date">{{ m.dueDate }}</span>
          <span class="overdue-title">里程碑：{{ m.name }}</span>
          <span class="muted">{{ m.projectName }}</span>
        </div>
      </div>
    </el-alert>
    <el-alert
      v-else-if="snapshot"
      type="success"
      :closable="false"
      show-icon
      title="暂无逾期：所有未完成任务与里程碑均未过截止日期"
    />

    <!-- ③ 项目健康 -->
    <h2 class="section-title">项目健康</h2>
    <el-empty v-if="snapshot && snapshot.projects.length === 0" description="还没有项目" />
    <el-row v-else :gutter="16">
      <el-col v-for="project in sortedProjects" :key="project.id" :xs="24" :sm="12" :lg="8">
        <el-card shadow="never" class="project-card">
          <div class="project-head">
            <span class="project-name">{{ project.name }}</span>
            <el-tag v-if="projectOverdue(project.id) > 0" type="danger" size="small">
              逾期 {{ projectOverdue(project.id) }}
            </el-tag>
          </div>
          <div class="project-line">
            <span class="muted">任务进度</span>
            <el-progress
              :percentage="projectProgress(project)"
              :stroke-width="10"
              class="project-progress"
            />
            <span class="muted">{{ project.taskDone }}/{{ project.taskTotal }}</span>
          </div>
          <div class="project-line">
            <span class="muted">里程碑</span>
            <span>{{ project.milestoneDone }}/{{ project.milestoneTotal }}</span>
            <span
              v-if="projectEndDateHint(project)"
              class="end-hint"
              :class="projectEndDateHint(project)!.type"
            >
              {{ projectEndDateHint(project)!.text }}
            </span>
          </div>
          <div class="project-actions">
            <el-button size="small" @click="goTasks(project.id)">查看任务</el-button>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <!-- ④ 谁在做什么 -->
    <h2 class="section-title">
      谁在做什么
      <el-button v-if="focusProjectId" link type="primary" size="small" @click="clearFocus">
        显示全部项目
      </el-button>
    </h2>
    <el-empty v-if="snapshot && visibleTasks.length === 0" description="没有进行中的任务" />
    <el-card
      v-for="group in memberGroups"
      v-else
      :key="group.name"
      shadow="never"
      class="member-card"
    >
      <template #header>
        <span class="member-name">{{ group.name }}</span>
        <span class="muted member-count">{{ group.tasks.length }} 项未完成</span>
      </template>
      <div v-for="task in group.tasks" :key="task.id" class="work-item">
        <el-tag size="small" :type="STATUS_META[task.status].type">
          {{ STATUS_META[task.status].label }}
        </el-tag>
        <el-tag
          size="small"
          :type="PRIORITY_META[task.priority as TaskPriority].type"
          effect="plain"
        >
          {{ PRIORITY_META[task.priority as TaskPriority].label }}
        </el-tag>
        <span class="work-title">{{ task.title }}</span>
        <span class="muted">{{ task.projectName }}</span>
        <span
          v-if="task.dueDate"
          class="work-due"
          :class="{ 'is-overdue': task.dueDate < today() }"
        >
          截止 {{ task.dueDate }}
        </span>
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.overview {
  display: flex;
  flex-direction: column;
}

.section-title {
  margin: 24px 0 14px;
  padding-left: 10px;
  border-left: 3px solid var(--app-primary);
  font-size: 16px;
  font-weight: 650;
  color: var(--app-text);
}

.section-title:first-child {
  margin-top: 0;
}

.home-row {
  margin-bottom: 4px;
}

.my-todos,
.recent-meetings {
  margin-bottom: 18px;
  border-radius: var(--app-radius-lg);
}

.todo-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.tip-text {
  margin: 8px 0;
  color: var(--app-text-muted);
  font-size: 13px;
}

.todo-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 180px 150px;
  align-items: center;
  width: 100%;
  padding: 10px 4px;
  border: 0;
  border-bottom: 1px solid var(--app-border);
  background: transparent;
  color: var(--app-text);
  text-align: left;
  cursor: pointer;
}

.todo-item:hover {
  background: var(--app-surface-soft);
}

.todo-title {
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.todo-project,
.todo-due {
  overflow: hidden;
  color: var(--app-text-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.todo-due {
  text-align: right;
}

.todo-due.is-overdue {
  color: #f56c6c;
  font-weight: 600;
}

.recent-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.recent-item {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px dashed #ebeef5;
  font-size: 13px;
}

.recent-item span {
  color: #909399;
}

@media (max-width: 720px) {
  .todo-head {
    align-items: flex-start;
    flex-direction: column;
  }

  .todo-item {
    grid-template-columns: 1fr;
    gap: 4px;
  }

  .todo-due {
    text-align: left;
  }
}

.overdue-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 6px;
}

.overdue-item {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}

.overdue-date {
  font-weight: 600;
  color: var(--el-color-danger);
}

.overdue-title {
  color: var(--app-text);
}

.muted {
  color: var(--app-text-muted);
  font-size: 12px;
}

.project-card {
  margin-bottom: 16px;
  border-radius: 8px;
}

.project-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.project-name {
  font-size: 14px;
  font-weight: 500;
  color: var(--app-text);
}

.project-line {
  margin-top: 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--app-text-secondary);
}

.project-progress {
  flex: 1;
}

.end-hint {
  font-size: 12px;
}

.end-hint.danger {
  color: var(--el-color-danger);
}

.end-hint.warning {
  color: var(--el-color-warning);
}

.project-actions {
  margin-top: 10px;
  display: flex;
  justify-content: flex-end;
}

.member-card {
  margin-bottom: 12px;
}

.member-name {
  font-size: 14px;
  font-weight: 500;
  color: #303133;
}

.member-count {
  margin-left: 8px;
}

.work-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px solid var(--app-border);
  font-size: 13px;
}

.work-item:last-child {
  border-bottom: none;
}

.work-title {
  color: var(--app-text);
}

.work-due {
  margin-left: auto;
  font-size: 12px;
  color: var(--app-text-muted);
  flex-shrink: 0;
}

.work-due.is-overdue {
  color: var(--el-color-danger);
  font-weight: 600;
}
</style>
