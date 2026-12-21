<script setup lang="ts">
import { useUnsavedForm } from '@/composables/useUnsavedForm'
import {
  computed,
  defineAsyncComponent,
  getCurrentInstance,
  onMounted,
  reactive,
  ref,
  watch
} from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import draggable from 'vuedraggable'
import { useRoute } from 'vue-router'
import { projectsApi, tasksApi, teamsApi } from '@/api'
import type { ProjectItem } from '@/api/projects'
import type { TaskItem, TaskPriority, TaskStatus } from '@/api/tasks'
import type { TeamMemberItem } from '@/api/teams'
import { isTaskOverdue } from '@/utils/deadline'

/**
 * 壳的能力分两路进来（test/helpers/f3-harness.cjs 只放行 vue / vue-router /
 * element-plus / vuedraggable / @/api / @/utils/deadline，顶层 import 其它模块会在
 * vm 里抛「未声明的看板依赖」）：
 *   - EmptyState 只连 @lucide/vue，走动态引入，渲染时才加载，legacy harness 不渲染模板；
 *   - 页面头 / 作用域胶囊（PageHead / ScopeChip / useScope）还连着 @/api → @/router，
 *     在本页的组件测试里被部分 mock 的 vue-router 掐断，这里用壳的全局样式类
 *     （.pg-head / .scope-select，见 page.css）就地复刻，harness 白名单放开后可换回组件。
 */
const EmptyState = defineAsyncComponent(() => import('@/shell/EmptyState.vue'))

// 负责人 / 评论人可点进个人主页；legacy 回归壳（f3 mountBoard）的依赖白名单里没有它，
// 走异步引入——壳只跑 setup 不渲染模板，加载器不会被触发（同上方 EmptyState 的做法）。
const UserLink = defineAsyncComponent(() => import('@/components/glass/UserLink.vue'))

/** 看板三列的元信息 */
const COLUMNS: { key: TaskStatus; label: string }[] = [
  { key: 'todo', label: '待办' },
  { key: 'doing', label: '进行中' },
  { key: 'done', label: '已完成' }
]

/** 优先级中文名与胶囊配色 */
const PRIORITY_META: Record<TaskPriority, { label: string; chip: 'coral' | 'amber' | 'neutral' }> =
  {
    high: { label: '高', chip: 'coral' },
    medium: { label: '中', chip: 'amber' },
    low: { label: '低', chip: 'neutral' }
  }

// ---------------------------------------------------------------- 数据

const route = useRoute()
const projects = ref<ProjectItem[]>([])
const currentProjectId = ref('')
const tasks = ref<TaskItem[]>([])
const teamMembers = ref<TeamMemberItem[]>([])
const loading = ref(false)
const mineOnly = ref(false)
/** 进页面第一次加载未完成前先出骨架，避免「还没有项目」闪一下 */
const booting = ref(true)

const currentProject = computed(() => projects.value.find((p) => p.id === currentProjectId.value))

/** 立项审批未完成（待审批 / 已驳回）的项目不能新建任务（卡 A-2） */
const approvalBlocked = computed(
  () =>
    currentProject.value?.approvalStatus === 'pending' ||
    currentProject.value?.approvalStatus === 'rejected'
)

/** 拦截提示文案 */
const approvalBlockedHint = computed(() =>
  currentProject.value?.approvalStatus === 'pending'
    ? '项目正在立项审批中，审批通过后才能新建任务'
    : '项目立项审批未通过，查看驳回理由并重提通过后才能新建任务'
)

// ---------------------------------------------------------------- 作用域

/**
 * 作用域只认地址栏 ?projectId=（侧栏入口、页面头胶囊、深链都写它）。
 * useSyncedScope 的最小就地复刻——壳模块不能在顶层引入（见文件头的说明）：
 *   - 进页时 onMounted 取地址栏上的项目（深链优先 taskId 定位）；
 *   - 地址栏换了项目 → 换当前项目，重载由 currentProjectId 的 watch 承接；
 *   - 页面自己换了项目（胶囊切换、深链定位、默认选中第一个）→ 写回地址栏，侧栏跟随；
 *   - 没有作用域时保持原行为：默认选中第一个项目。
 * 单测 / legacy harness 里没有路由器，写地址栏自动降级为跳过。
 */
const appRouter = getCurrentInstance()?.appContext.config.globalProperties.$router
const urlProjectId = computed(() =>
  typeof route.query.projectId === 'string' && route.query.projectId ? route.query.projectId : ''
)

/**
 * 写回地址栏：保留普通参数，清掉已消费的深链参数（taskId / comments，用后即清）。
 */
function writeProjectParam(id: string): void {
  if (!appRouter) return
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(route.query ?? {})) {
    if (typeof value === 'string' && key !== 'taskId' && key !== 'comments') query[key] = value
  }
  if (id) query.projectId = id
  void appRouter.replace({ query })
}

/** 地址栏换了项目（侧栏入口 / 深链）→ 换当前项目 */
watch(urlProjectId, (id) => {
  if (id && id !== currentProjectId.value) currentProjectId.value = id
})

/**
 * 按列分组的任务（**可写**，供 vuedraggable 双向绑定）。
 *
 * 这里必须用 ref 持有可变数组而不是 computed：
 * computed 每次求值都会返回新数组，vuedraggable 拖拽时的原地修改会丢失。
 * 服务端数据仍是 tasks，columns 只是渲染视图，拖拽结束后统一回写。
 */
const columns = ref<Record<TaskStatus, TaskItem[]>>({
  todo: [],
  doing: [],
  done: []
})

/** 把服务端返回的任务按状态与排序值分列 */
function groupTasks(list: TaskItem[]): Record<TaskStatus, TaskItem[]> {
  const grouped: Record<TaskStatus, TaskItem[]> = { todo: [], doing: [], done: [] }
  for (const task of list) {
    grouped[task.status].push(task)
  }
  for (const key of Object.keys(grouped) as TaskStatus[]) {
    grouped[key].sort((a, b) => a.sortOrder - b.sortOrder)
  }
  return grouped
}

async function loadProjects(preferredProjectId?: string): Promise<void> {
  const result = await projectsApi.fetchProjects({ page: 1, size: 100 })
  projects.value = result.list
  if (preferredProjectId) {
    if (!projects.value.some((project) => project.id === preferredProjectId))
      projects.value.push(await projectsApi.fetchProject(preferredProjectId))
    currentProjectId.value = preferredProjectId
    return
  }
  if (!projects.value.some((p) => p.id === currentProjectId.value)) {
    currentProjectId.value = projects.value[0]?.id ?? ''
  }
}

async function loadTasks(): Promise<void> {
  if (!currentProjectId.value) {
    tasks.value = []
    columns.value = { todo: [], doing: [], done: [] }
    return
  }
  loading.value = true
  try {
    const list = await tasksApi.fetchAllTasks({
      projectId: currentProjectId.value,
      mine: mineOnly.value ? true : undefined
    })
    tasks.value = list
    columns.value = groupTasks(list)
  } finally {
    loading.value = false
  }
}

async function loadMembers(): Promise<void> {
  if (!currentProjectId.value) return
  const info = await projectsApi.fetchProject(currentProjectId.value)
  const team = await teamsApi.fetchTeamMembers(info.teamId, { page: 1, size: 100 })
  teamMembers.value = team.list
}

/** 弹窗保存与拖拽共用：重读任务分列及项目统计，避免顶部完成数滞后。 */
async function refreshBoard(): Promise<void> {
  const projectId = currentProjectId.value
  await Promise.all([
    loadTasks(),
    projectId
      ? projectsApi.fetchProject(projectId).then((project) => {
          const index = projects.value.findIndex((item) => item.id === projectId)
          if (index >= 0) projects.value[index] = project
        })
      : Promise.resolve()
  ])
}

function handleMineToggle(): void {
  void loadTasks()
}

function goProjects(): void {
  if (appRouter) void appRouter.push('/projects')
}

// ---------------------------------------------------------------- 拖拽

/**
 * 拖拽换列 / 换位。
 *
 * 处理流程：
 *   1. 记录拖动前的任务快照（用于失败回滚）；
 *   2. 拖动结束后先乐观更新本地状态（vuedraggable 已经改过 DOM 数组）；
 *   3. 调后端接口持久化：
 *      - 换列时调 `/status`（后端在此写 task_done 埋点）；
 *      - 同列换位时调 `/order`。
 *   4. 接口失败则回滚到快照并重新拉取，避免界面与数据库不一致。
 */
const snapshot = ref<TaskItem[]>([])

function handleDragStart(): void {
  snapshot.value = tasks.value.map((t) => ({ ...t }))
}

/** vuedraggable 的 `change` 事件载荷 */
interface DragChangeEvent {
  added?: { element: TaskItem; newIndex: number }
  removed?: { element: TaskItem; oldIndex: number }
  moved?: { element: TaskItem; oldIndex: number; newIndex: number }
}

/**
 * 列内容变化回调。
 *
 * 用 `change` 而不是 `add` / `update`：
 *   - `change` 的载荷是 vuedraggable 归一化过的 `{added, removed, moved}`，
 *     其中 `element` 是**数组里的那个对象**（含 id / sortOrder），可直接使用；
 *   - `add` / `update` 拿到的是 Sortable 原始事件，`evt.item` 只是 DOM 节点，
 *     拿不到任务 id。
 *
 * 三种情况：
 *   - `added`   跨列拖入本列 → 改状态 + 持久化本列顺序；
 *   - `removed` 本列拖出到别的列 → 交给目标列的 `added` 处理，这里不管；
 *   - `moved`   本列内换位 → 只持久化顺序。
 */
async function handleColumnChange(status: TaskStatus, event: DragChangeEvent): Promise<void> {
  // 跨列拖入：先改状态（后端在此写 task_done 埋点），再持久化顺序
  if (event.added) {
    const moved = event.added.element
    try {
      const updated = await tasksApi.updateTaskStatus(moved.id, status)
      Object.assign(moved, updated)
      await persistColumnOrder(status, moved)
      await refreshBoard()
      ElMessage.success(
        updated.status === 'done'
          ? '任务已完成'
          : `任务已移至「${COLUMNS.find((c) => c.key === status)?.label}」`
      )
    } catch {
      await rollback()
    }
    return
  }

  // 同列换位：只持久化顺序
  if (event.moved) {
    const moved = event.moved.element
    try {
      await persistColumnOrder(status, moved)
    } catch {
      await rollback()
    }
  }
}

/**
 * 持久化某一列的排序。
 *
 * 做法：把被移动任务在列中的**前一个**与**后一个**邻居的 sort_order 报给后端，
 * 后端取中值作为新排序值（整数间隔策略，见 docs/01 任务章节）。
 *
 * 拖到列首时没有前邻居 → beforeSortOrder 传 null；
 * 拖到列尾时没有后邻居 → afterSortOrder 传 null。
 */
async function persistColumnOrder(status: TaskStatus, moved: TaskItem): Promise<void> {
  const list = columns.value[status]
  const index = list.findIndex((t) => t.id === moved.id)
  if (index < 0) return

  const before = index > 0 ? list[index - 1] : undefined
  const after = index < list.length - 1 ? list[index + 1] : undefined

  const updated = await tasksApi.updateTaskOrder(moved.id, {
    beforeSortOrder: before ? before.sortOrder : null,
    afterSortOrder: after ? after.sortOrder : null
  })
  Object.assign(moved, updated)
}

/** 拖拽失败回滚：恢复快照并重新拉取 */
async function rollback(): Promise<void> {
  tasks.value = snapshot.value.map((t) => ({ ...t }))
  columns.value = groupTasks(tasks.value)
  await refreshBoard()
}

// ---------------------------------------------------------------- 任务表单

const formVisible = ref(false)
const formLoading = ref(false)
const formRef = ref<FormInstance>()
const editingId = ref('')
const editingStatus = ref<TaskStatus>('todo')

const form = reactive({
  title: '',
  description: '',
  assigneeIds: [] as string[],
  priority: 'medium' as TaskPriority,
  dueDate: '',
  status: 'todo' as TaskStatus
})

const formGuard = useUnsavedForm(
  formVisible,
  () => form,
  () => formLoading.value
)

const rules: FormRules = {
  title: [
    { required: true, message: '请输入任务标题', trigger: 'blur' },
    { max: 200, message: '标题最长 200 个字符', trigger: 'blur' }
  ]
}

function openCreate(status: TaskStatus = 'todo'): void {
  // 立项审批未完成的项目不允许新建任务（后端同样拦截，这里提前给出提示）
  if (approvalBlocked.value) {
    ElMessage.warning(approvalBlockedHint.value)
    return
  }
  editingId.value = ''
  form.title = ''
  form.description = ''
  form.assigneeIds = []
  form.priority = 'medium'
  form.dueDate = ''
  form.status = status
  formVisible.value = true
}

function openEdit(task: TaskItem): void {
  editingId.value = task.id
  editingStatus.value = task.status
  form.title = task.title
  form.description = task.description
  form.assigneeIds = task.assignees.map((assignee) => assignee.userId)
  form.priority = task.priority
  form.dueDate = task.dueDate
  form.status = task.status
  formVisible.value = true
}

async function handleSubmit(): Promise<void> {
  if (!formRef.value || formLoading.value) return
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return

  formLoading.value = true
  try {
    const payload = {
      title: form.title,
      description: form.description || undefined,
      assigneeIds: form.assigneeIds,
      priority: form.priority,
      dueDate: form.dueDate || undefined
    }
    if (editingId.value) {
      await tasksApi.updateTask(editingId.value, payload)
      if (form.status !== editingStatus.value) {
        const updated = await tasksApi.updateTaskStatus(editingId.value, form.status)
        // 状态已落库后立即更新基准；后续刷新失败重试时不重复提交流转。
        editingStatus.value = updated.status
      }
    } else {
      await tasksApi.createTask({
        ...payload,
        projectId: currentProjectId.value,
        status: form.status
      })
      // 创建已成功就关闭弹窗，避免刷新失败后再次保存生成重复任务。
      formVisible.value = false
      ElMessage.success('任务已创建')
    }
    await refreshBoard()
    formVisible.value = false
    if (editingId.value) ElMessage.success('任务已更新')
  } catch {
    // 两个写接口不具备原子性；保留弹窗输入，同时尽量同步已落库的基本信息。
    // 原始错误及刷新失败均由请求拦截器提示。
    await refreshBoard().catch(() => {})
  } finally {
    formLoading.value = false
  }
}

async function handleDelete(task: TaskItem): Promise<void> {
  try {
    await ElMessageBox.confirm(`确定删除任务「${task.title}」吗？`, '删除确认', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  try {
    await tasksApi.deleteTask(task.id)
    ElMessage.success('任务已删除')
    await refreshBoard()
  } catch {
    // 提示由拦截器统一处理
  }
}

// ---------------------------------------------------------------- 评论抽屉

const commentVisible = ref(false)
const commentTask = ref<TaskItem | null>(null)
const comments = ref<Awaited<ReturnType<typeof tasksApi.fetchTaskComments>>>([])
const commentText = ref('')
const commentLoading = ref(false)
const commentSubmitting = ref(false)

async function openComments(task: TaskItem): Promise<void> {
  commentTask.value = task
  commentVisible.value = true
  commentLoading.value = true
  try {
    comments.value = await tasksApi.fetchTaskComments(task.id)
  } catch {
    comments.value = []
  } finally {
    commentLoading.value = false
  }
}

async function submitComment(): Promise<void> {
  const content = commentText.value.trim()
  if (!content || !commentTask.value) return
  commentSubmitting.value = true
  try {
    const message = await tasksApi.createTaskComment(commentTask.value.id, content)
    comments.value.push(message)
    commentText.value = ''
    ElMessage.success('评论已发表')
  } catch {
    // 提示由拦截器统一处理
  } finally {
    commentSubmitting.value = false
  }
}

watch(currentProjectId, (id) => {
  void loadTasks()
  void loadMembers()
  // 页面自己换到别的项目（深链定位、默认选中第一个）→ 写回地址栏，侧栏与页面头跟随
  if (id !== urlProjectId.value) writeProjectParam(id)
})

onMounted(async () => {
  const taskId = typeof route.query.taskId === 'string' ? route.query.taskId : ''
  const showComments = route.query.comments === '1'
  const projectId = typeof route.query.projectId === 'string' ? route.query.projectId : ''
  const task = taskId ? await tasksApi.fetchTask(taskId).catch(() => undefined) : undefined
  // 优先taskId定位到任务；否则支持projectId定位（侧栏入口与项目概览页「查看任务」跳转）
  await loadProjects(task?.projectId ?? projectId)
  booting.value = false
  if (taskId) writeProjectParam(currentProjectId.value)
  if (!task) return
  if (showComments) void openComments(task)
  else openEdit(task)
})
</script>

<template>
  <div class="pg pg--fill">
    <!-- 页面头：与壳的 PageHead / ScopeChip 同一套全局样式类（.pg-head / .scope-select） -->
    <header class="pg-head">
      <span class="gx-tile" style="width: 36px; height: 36px" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <path d="M8 7v7" />
          <path d="M12 7v4" />
          <path d="M16 7v9" />
        </svg>
      </span>
      <h1 class="pg-title">任务看板</h1>
      <div class="pg-actions">
        <el-tooltip :disabled="!approvalBlocked" :content="approvalBlockedHint" placement="top">
          <span>
            <el-button type="primary" :disabled="!currentProjectId" @click="openCreate()">
              新建任务
            </el-button>
          </span>
        </el-tooltip>
      </div>
    </header>

    <div v-if="!booting && projects.length > 0" class="pg-toolbar">
      <el-checkbox v-model="mineOnly" @change="handleMineToggle">只看我负责的</el-checkbox>
      <span v-if="currentProject" class="project-meta gx-num">
        {{ currentProject.taskDone }} / {{ currentProject.taskTotal }} 已完成
      </span>
      <!-- 只在立项审批未完成（待审批 / 已驳回）时提示；已通过是常态，不挂标签 -->
      <el-tooltip
        v-if="currentProject && approvalBlocked"
        :content="currentProject.approvalStatus === 'pending' ? '立项审批待审批' : '立项审批已驳回'"
        placement="top"
      >
        <el-tag
          :type="currentProject.approvalStatus === 'pending' ? 'warning' : 'danger'"
          size="small"
        >
          {{ currentProject.approvalStatus === 'pending' ? '待审批' : '已驳回' }}
        </el-tag>
      </el-tooltip>
    </div>

    <section v-if="booting" class="panel gx-panel pg-grow">
      <div class="pg-skeleton" aria-label="正在加载任务看板"><i v-for="n in 6" :key="n"></i></div>
    </section>

    <section v-else-if="projects.length === 0" class="panel gx-panel pg-grow">
      <EmptyState tint="cobalt" title="还没有项目" hint="请先到「项目管理」创建项目，再来建立任务">
        <el-button type="primary" @click="goProjects">去项目管理</el-button>
      </EmptyState>
    </section>

    <section v-else class="panel gx-panel pg-grow board-panel">
      <div v-if="loading && tasks.length === 0" class="pg-skeleton" aria-label="正在加载任务">
        <i v-for="n in 6" :key="n"></i>
      </div>
      <div v-else class="kb-board">
        <div v-for="column in COLUMNS" :key="column.key" class="kanban-column">
          <header class="column-head">
            <span class="column-name">{{ column.label }}</span>
            <span class="column-count gx-num">{{ columns[column.key].length }}</span>
            <button
              class="column-add"
              type="button"
              aria-label="在此列新建任务"
              @click="openCreate(column.key)"
            >
              <svg
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12h14" />
                <path d="M12 5v14" />
              </svg>
            </button>
          </header>

          <draggable
            v-model="columns[column.key]"
            :group="{ name: 'tasks', pull: true, put: true }"
            item-key="id"
            :animation="150"
            class="column-body"
            ghost-class="drag-ghost"
            :sort="true"
            @start="handleDragStart"
            @change="handleColumnChange(column.key, $event)"
          >
            <template #item="{ element }: { element: TaskItem }">
              <div class="task-card" @click="openComments(element)">
                <div class="task-card-head">
                  <span class="task-title">{{ element.title }}</span>
                  <span
                    class="gx-chip"
                    :class="`gx-chip--${PRIORITY_META[element.priority as TaskPriority]?.chip ?? 'neutral'}`"
                  >
                    {{ PRIORITY_META[element.priority as TaskPriority]?.label ?? element.priority }}
                  </span>
                </div>
                <div class="task-card-meta">
                  <span v-if="element.assignees.length" class="task-assignee">
                    @
                    <template v-for="(assignee, i) in element.assignees" :key="assignee.userId">
                      <i v-if="i">、</i>
                      <UserLink inline :id="assignee.userId" :name="assignee.nickname">
                        {{ assignee.nickname }}
                      </UserLink>
                    </template>
                  </span>
                  <span v-else class="task-assignee task-unassigned">待认领</span>
                  <span
                    v-if="element.dueDate"
                    class="task-due"
                    :class="{ 'task-overdue': isTaskOverdue(element) }"
                  >
                    {{ element.dueDate }}
                  </span>
                </div>
                <div class="task-card-actions">
                  <el-button link type="primary" @click.stop="openEdit(element)">编辑</el-button>
                  <el-button link type="primary" @click.stop="openComments(element)">
                    评论
                  </el-button>
                  <el-button link type="danger" @click.stop="handleDelete(element)">删除</el-button>
                </div>
              </div>
            </template>
          </draggable>

          <EmptyState v-if="columns[column.key].length === 0" tint="cobalt" title="暂无任务">
            <el-button size="small" @click="openCreate(column.key)">新建任务</el-button>
          </EmptyState>
        </div>
      </div>
    </section>

    <!-- 任务表单 -->
    <el-dialog
      v-model="formVisible"
      :before-close="formGuard.beforeClose"
      :title="editingId ? '编辑任务' : '新建任务'"
      width="520px"
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="90px">
        <el-form-item label="标题" prop="title">
          <el-input v-model="form.title" maxlength="200" placeholder="如：完成文献综述初稿" />
        </el-form-item>
        <el-form-item label="负责人">
          <el-select
            v-model="form.assigneeIds"
            placeholder="选择负责人（可多选）"
            clearable
            class="full-width"
            filterable
            multiple
            collapse-tags
            collapse-tags-tooltip
          >
            <el-option
              v-for="member in teamMembers"
              :key="member.userId"
              :label="`${member.nickname || member.username}`"
              :value="member.userId"
            />
          </el-select>
        </el-form-item>
        <!-- 单选组使用 aria-labelledby 关联组名，不把 label.for 指向非原生控件。 -->
        <el-form-item label="优先级" for="">
          <el-radio-group v-model="form.priority">
            <el-radio value="high">高</el-radio>
            <el-radio value="medium">中</el-radio>
            <el-radio value="low">低</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="截止日期">
          <el-date-picker
            v-model="form.dueDate"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择日期"
            class="full-width"
          />
        </el-form-item>
        <el-form-item :label="editingId ? '状态' : '初始状态'" for="">
          <el-radio-group v-model="form.status">
            <el-radio
              v-for="column in editingId ? COLUMNS : COLUMNS.filter((item) => item.key !== 'done')"
              :key="column.key"
              :value="column.key"
            >
              {{ column.label }}
            </el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="描述">
          <el-input
            v-model="form.description"
            type="textarea"
            :rows="3"
            maxlength="2000"
            placeholder="选填"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="formGuard.close">取消</el-button>
        <el-button type="primary" :loading="formLoading" @click="handleSubmit">保存</el-button>
      </template>
    </el-dialog>

    <!-- 评论抽屉 -->
    <el-drawer
      v-model="commentVisible"
      :title="`任务评论 · ${commentTask?.title ?? ''}`"
      size="480px"
    >
      <div v-if="commentTask" class="comment-task-summary">
        <strong>负责人</strong>
        <span>
          <template v-if="commentTask.assignees.length === 0">待认领</template>
          <template v-for="(assignee, index) in commentTask.assignees" :key="assignee.userId">
            <span v-if="index > 0">、</span>
            <UserLink :id="assignee.userId" :name="assignee.nickname">
              <span>{{ assignee.nickname }}</span>
            </UserLink>
          </template>
        </span>
      </div>
      <div v-loading="commentLoading" class="comment-list">
        <el-empty
          v-if="comments.length === 0 && !commentLoading"
          description="还没有评论"
          :image-size="70"
        />
        <!-- 发一条评论 → 160ms 进场（列表原地变化） -->
        <TransitionGroup v-else name="list" tag="div" class="comment-thread">
          <div v-for="comment in comments" :key="comment.id" class="comment-item">
            <div class="comment-head">
              <UserLink :id="comment.senderId" :name="comment.senderName" class="comment-author">
                <span class="comment-name">{{ comment.senderName }}</span>
              </UserLink>
              <span class="comment-time">{{ comment.createdAt }}</span>
            </div>
            <p class="comment-content">{{ comment.content }}</p>
          </div>
        </TransitionGroup>
      </div>

      <div class="comment-editor">
        <el-input
          v-model="commentText"
          type="textarea"
          :rows="3"
          maxlength="2000"
          show-word-limit
          placeholder="说点什么吧…"
        />
        <el-button
          type="primary"
          class="comment-submit"
          :loading="commentSubmitting"
          :disabled="!commentText.trim()"
          @click="submitComment"
        >
          发表
        </el-button>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
/* ---- 工具行 ---- */
.project-meta {
  font-size: 13px;
  color: var(--gx-ink-3);
}

/* ---- 看板：面板里的三条浅底列，列内自己滚，窄屏整块横滚 ---- */
.board-panel {
  overflow: hidden;
}
.kb-board {
  display: flex;
  flex: 1;
  gap: 10px;
  min-height: 0;
  overflow-x: auto;
}
.kanban-column {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 8px;
  min-width: 232px;
  min-height: 0;
  padding: 10px;
  border-radius: 14px;
  background: rgb(255 255 255 / 30%);
}
.column-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 0 2px;
}
.column-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--gx-ink-3);
}
.column-count {
  font-size: 12px;
  color: var(--gx-ink-3);
}
.column-add {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  margin-left: auto;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--gx-ink-3);
  cursor: pointer;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}
.column-add:hover {
  background: rgb(37 99 235 / 8%);
  color: var(--gx-indigo);
}
.column-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-height: 64px;
  padding: 2px;
  border-radius: 10px;
  overflow-y: auto;
}
/* 空列的空态占满剩余高度并垂直居中 */
.kanban-column :deep(.pg-empty) {
  flex: 1;
  align-content: center;
}

/* ---- 任务卡：列里的一行玻璃条，不是卡套卡 ---- */
.task-card {
  padding: 9px 10px;
  border-radius: 10px;
  background: rgb(255 255 255 / 64%);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 92%);
  cursor: pointer;
  transition: background-color 160ms ease;
}
.task-card:hover {
  background: rgb(255 255 255 / 92%);
}
.drag-ghost {
  opacity: 0.5;
  background: rgb(37 99 235 / 8%);
}
.task-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.task-title {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--gx-ink);
  word-break: break-word;
}
.task-card .gx-chip {
  flex: none;
  height: 22px;
  font-size: 12px;
}
.task-card-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 6px;
  font-size: 12px;
  color: var(--gx-ink-3);
}
.task-assignee {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.task-unassigned {
  color: var(--gx-ink-4);
}
.task-due {
  flex: none;
  margin-left: auto;
}
.task-overdue {
  font-weight: 600;
  color: var(--gx-coral);
}
.task-card-actions {
  display: flex;
  gap: 2px;
  margin-top: 6px;
  opacity: 0;
  transition: opacity 160ms ease;
}
.task-card:hover .task-card-actions {
  opacity: 1;
}
.full-width {
  width: 100%;
}

/* ---- 评论抽屉 ---- */
.comment-list {
  min-height: 200px;
}
.comment-task-summary {
  display: flex;
  gap: 10px;
  margin-bottom: 16px;
  font-size: 13px;
  color: var(--gx-ink-2);
}
.comment-task-summary strong {
  font-weight: 500;
  color: var(--gx-ink);
}
.comment-item {
  padding: 10px 0;
  border-bottom: 1px solid rgb(95 106 142 / 16%);
}
.comment-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.comment-author {
  font-size: 13px;
  font-weight: 500;
  color: var(--gx-ink);
}
.comment-time {
  font-size: 12px;
  color: var(--gx-ink-4);
}
.comment-content {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--gx-ink-2);
  white-space: pre-wrap;
  word-break: break-word;
}
.comment-editor {
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid rgb(95 106 142 / 16%);
}
.comment-submit {
  margin-top: 10px;
  width: 100%;
}
</style>
