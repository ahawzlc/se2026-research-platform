<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import draggable from 'vuedraggable'
import { useRoute } from 'vue-router'
import { projectsApi, tasksApi, teamsApi } from '@/api'
import type { ProjectItem } from '@/api/projects'
import type { TaskItem, TaskPriority, TaskStatus } from '@/api/tasks'
import type { TeamMemberItem } from '@/api/teams'
import { fetchAllTasks, isTaskOverdue } from '@/utils/overview'

/** 看板三列的元信息 */
const COLUMNS: { key: TaskStatus; label: string; type: 'info' | 'warning' | 'success' }[] = [
  { key: 'todo', label: '待办', type: 'info' },
  { key: 'doing', label: '进行中', type: 'warning' },
  { key: 'done', label: '已完成', type: 'success' }
]

/** 优先级中文名与配色 */
const PRIORITY_META: Record<TaskPriority, { label: string; type: 'danger' | 'warning' | 'info' }> =
  {
    high: { label: '高', type: 'danger' },
    medium: { label: '中', type: 'warning' },
    low: { label: '低', type: 'info' }
  }

// ---------------------------------------------------------------- 数据

const route = useRoute()
const projects = ref<ProjectItem[]>([])
const currentProjectId = ref('')
const tasks = ref<TaskItem[]>([])
const teamMembers = ref<TeamMemberItem[]>([])
const loading = ref(false)
const mineOnly = ref(false)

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
    const list = await fetchAllTasks({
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

function handleProjectChange(): void {
  void loadTasks()
  void loadMembers()
}

function handleMineToggle(): void {
  void loadTasks()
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

watch(currentProjectId, () => {
  void loadTasks()
  void loadMembers()
})

onMounted(async () => {
  const taskId = typeof route.query.taskId === 'string' ? route.query.taskId : ''
  const projectId = typeof route.query.projectId === 'string' ? route.query.projectId : ''
  const task = taskId ? await tasksApi.fetchTask(taskId).catch(() => undefined) : undefined
  // 优先taskId定位到任务；否则支持projectId定位（项目概览页「查看任务」跳转）
  await loadProjects(task?.projectId ?? projectId)
  if (!task) return
  if (route.query.comments === '1') void openComments(task)
  else openEdit(task)
})
</script>

<template>
  <div class="kanban-page">
    <el-card shadow="never">
      <template #header>
        <div class="toolbar">
          <el-select
            v-model="currentProjectId"
            placeholder="选择项目"
            class="project-select"
            :disabled="projects.length === 0"
            @change="handleProjectChange"
          >
            <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
          <el-checkbox v-model="mineOnly" @change="handleMineToggle">只看我负责的</el-checkbox>
          <span v-if="currentProject" class="project-meta">
            {{ currentProject.taskDone }} / {{ currentProject.taskTotal }} 已完成
          </span>
          <el-tooltip
            v-if="
              currentProject &&
              currentProject.approvalStatus &&
              currentProject.approvalStatus !== 'none'
            "
            :content="
              currentProject.approvalStatus === 'pending' ? '立项审批待审批' : '立项审批已驳回'
            "
            placement="top"
          >
            <el-tag
              :type="currentProject.approvalStatus === 'pending' ? 'warning' : 'danger'"
              size="small"
            >
              {{ currentProject.approvalStatus === 'pending' ? '待审批' : '已驳回' }}
            </el-tag>
          </el-tooltip>
          <el-tooltip :disabled="!approvalBlocked" :content="approvalBlockedHint" placement="top">
            <span>
              <el-button
                type="primary"
                class="toolbar-primary"
                :disabled="!currentProjectId"
                @click="openCreate()"
              >
                新建任务
              </el-button>
            </span>
          </el-tooltip>
        </div>
      </template>

      <el-empty v-if="projects.length === 0 && !loading" description="还没有项目">
        <p class="empty-hint">请先到「项目管理」创建项目，再来建立任务</p>
      </el-empty>

      <el-skeleton v-else-if="loading" :rows="6" animated />

      <div v-else class="kanban">
        <div v-for="column in COLUMNS" :key="column.key" class="kanban-column">
          <div class="column-header">
            <el-tag :type="column.type" size="small">{{ column.label }}</el-tag>
            <span class="column-count">{{ columns[column.key].length }}</span>
            <el-button link type="primary" class="column-add" @click="openCreate(column.key)">
              ＋
            </el-button>
          </div>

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
                  <el-tag
                    :type="PRIORITY_META[element.priority as TaskPriority]?.type ?? 'info'"
                    size="small"
                  >
                    {{ PRIORITY_META[element.priority as TaskPriority]?.label ?? element.priority }}
                  </el-tag>
                </div>
                <div class="task-card-meta">
                  <span v-if="element.assignees.length" class="task-assignee">
                    @{{ element.assignees.map((assignee) => assignee.nickname).join('、') }}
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

          <el-empty
            v-if="columns[column.key].length === 0"
            description="暂无任务"
            :image-size="50"
          />
        </div>
      </div>
    </el-card>

    <!-- 任务表单 -->
    <el-dialog v-model="formVisible" :title="editingId ? '编辑任务' : '新建任务'" width="520px">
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
        <el-button @click="formVisible = false">取消</el-button>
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
          {{ commentTask.assignees.map((assignee) => assignee.nickname).join('、') || '待认领' }}
        </span>
      </div>
      <div v-loading="commentLoading" class="comment-list">
        <el-empty
          v-if="comments.length === 0 && !commentLoading"
          description="还没有评论"
          :image-size="70"
        />
        <div v-for="comment in comments" :key="comment.id" class="comment-item">
          <div class="comment-head">
            <span class="comment-author">{{ comment.senderName }}</span>
            <span class="comment-time">{{ comment.createdAt }}</span>
          </div>
          <p class="comment-content">{{ comment.content }}</p>
        </div>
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
        <p class="comment-hint">评论每天最多计入 10 条参与度（超出仍可发言，仅不计入统计）</p>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  gap: 12px;
  align-items: center;
}

.project-select {
  width: 240px;
}

.project-meta {
  font-size: 13px;
  color: #909399;
}

.toolbar-primary {
  margin-left: auto;
}

.empty-hint {
  margin: 4px 0 0;
  font-size: 13px;
  color: #909399;
}

.kanban {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px;
  align-items: start;
}

@media (max-width: 960px) {
  .kanban {
    grid-template-columns: 1fr;
  }
}

.kanban-column {
  background: #f5f7fa;
  border: 1px solid var(--app-border);
  border-radius: 8px;
  padding: 12px;
  min-height: 320px;
}

.column-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.column-count {
  font-size: 13px;
  color: #909399;
}

.column-add {
  margin-left: auto;
  font-size: 16px;
  line-height: 1;
  padding: 0 4px;
}

.column-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 60px;
}

.task-card {
  background: #ffffff;
  border: 1px solid var(--app-border);
  border-radius: 6px;
  padding: 10px 12px;
  cursor: pointer;
  transition: box-shadow 0.15s ease;
}

.task-card:hover {
  box-shadow: 0 2px 8px rgb(0 0 0 / 8%);
}

.drag-ghost {
  opacity: 0.5;
  background: #ecf5ff;
}

.task-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.task-title {
  font-size: 14px;
  font-weight: 500;
  color: #303133;
  line-height: 1.5;
  word-break: break-word;
}

.task-card-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  font-size: 12px;
  color: #909399;
}

.task-assignee {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.task-unassigned {
  color: #c0c4cc;
}

.task-due {
  margin-left: auto;
}

.task-overdue {
  color: #f56c6c;
  font-weight: 500;
}

.task-card-actions {
  margin-top: 6px;
  display: flex;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.task-card:hover .task-card-actions {
  opacity: 1;
}

.full-width {
  width: 100%;
}

.comment-list {
  min-height: 200px;
}

.comment-task-summary {
  display: flex;
  gap: 10px;
  margin-bottom: 16px;
  color: #606266;
  font-size: 13px;
}

.comment-task-summary strong {
  color: #303133;
  font-weight: 500;
}

.comment-item {
  padding: 10px 0;
  border-bottom: 1px solid var(--app-border);
}

.comment-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.comment-author {
  font-size: 13px;
  font-weight: 500;
  color: #303133;
}

.comment-time {
  font-size: 12px;
  color: #c0c4cc;
}

.comment-content {
  margin: 6px 0 0;
  font-size: 13px;
  color: #606266;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.comment-editor {
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--app-border);
}

.comment-submit {
  margin-top: 10px;
  width: 100%;
}

.comment-hint {
  margin: 8px 0 0;
  font-size: 12px;
  color: #909399;
  line-height: 1.6;
}
</style>
