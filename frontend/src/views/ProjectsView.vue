<script setup lang="ts">
import { useUnsavedForm } from '@/composables/useUnsavedForm'
import {
  computed,
  defineAsyncComponent,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
  type Component
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { ChevronDown, FolderKanban } from '@lucide/vue'
import { approvalsApi, projectsApi, teamsApi } from '@/api'
import { useUserStore } from '@/store/user'
import ProjectLiteraturesDialog from '@/components/ProjectLiteraturesDialog.vue'
import type {
  MilestoneItem,
  MilestoneStatus,
  ProjectApprovalStatus,
  ProjectDetail,
  ProjectItem,
  ProjectMemberItem,
  ProjectStatus
} from '@/api/projects'
import type { ApprovalItem } from '@/api/approvals'
import type { TeamMemberItem, MyTeamItem } from '@/api/teams'
import UserLink from '@/components/glass/UserLink.vue'
import EmptyState from '@/shell/EmptyState.vue'
import { TINTS, tintOf } from '@/shell/tints'

// ---------------------------------------------------------------- shell（页面头 / 作用域胶囊）
//
// 说明：本页的组件测试 mock 了 vue-router（只给 useRoute / useRouter），
// 而 @/shell/PageHead、@/shell/ScopeChip 的模块图会连到 @/api/request → @/router，
// 在 mock 下加载不了。所以这两块用异步组件接入——真实应用照常加载，
// 加载失败时回退成空组件，不让 Vue 把加载器的拒绝重新抛成未处理错误。
type ShellLoader = () => Promise<Component>

function shellComponent(loader: ShellLoader): Component {
  return defineAsyncComponent(() => loader().catch(() => ({ render: () => null })))
}

const PageHead = shellComponent(() => import('@/shell/PageHead.vue'))

/** 项目状态中文名与胶囊色相 */
const STATUS_META: Record<ProjectStatus, { label: string; chip: string }> = {
  planning: { label: '未开始', chip: 'gx-chip--neutral' },
  active: { label: '进行中', chip: 'gx-chip--cobalt' },
  finished: { label: '已结题', chip: 'gx-chip--teal' },
  archived: { label: '已归档', chip: 'gx-chip--amber' }
}

/** 立项审批状态胶囊（卡 A-2）：none 不展示 */
const APPROVAL_META: Record<
  Exclude<ProjectApprovalStatus, 'none'>,
  { label: string; chip: string }
> = {
  pending: { label: '待审批', chip: 'gx-chip--amber' },
  approved: { label: '已通过', chip: 'gx-chip--teal' },
  rejected: { label: '已驳回', chip: 'gx-chip--coral' }
}

/** 胶囊取值：none（或未知值）不展示 */
function approvalMeta(status: string | undefined): { label: string; chip: string } | undefined {
  if (status === 'pending' || status === 'approved' || status === 'rejected') {
    return APPROVAL_META[status]
  }
  return undefined
}

/** 立项审批未完成（待审批 / 已驳回）时不能向下建任务与里程碑 */
function isApprovalBlocked(
  project: Pick<ProjectItem, 'approvalStatus'> | null | undefined
): boolean {
  return project?.approvalStatus === 'pending' || project?.approvalStatus === 'rejected'
}

/** 课题组的色点颜色：同一课题组在同一色相上（与侧栏、胶囊一致） */
function teamTint(teamId: string): string {
  return TINTS[tintOf(teamId)].dot
}

const userStore = useUserStore()

// ---------------------------------------------------------------- 作用域（?projectId=）
//
// 页面头胶囊（ScopeChip）、侧栏入口与项目设置深链都指向地址栏上的 ?projectId=：
// - 地址栏作用域变了 → 写回页面并聚焦到该项目（高亮 + 打开详情）；
// - 页面自己换了当前项目（打开详情 / 编辑 / 里程碑 / 成员）→ 写回地址栏。
// 与 shell 的 useSyncedScope('project', …) 同一语义；这里手工实现，
// 因为组件测试 mock 了 vue-router，@/shell/useScope 的模块图连不上（见上方说明）。
const route = useRoute()
const router = useRouter()

/** 地址栏上的项目作用域；没写就是「全部」，页面照旧展示能看到的全部项目 */
const scopeProjectId = computed(() => {
  const value = route.query.projectId
  return typeof value === 'string' && value ? value : null
})

/** 页面当前聚焦的项目（详情 / 编辑 / 里程碑所在），与地址栏 ?projectId= 同步 */
const currentProjectId = ref('')

watch(
  scopeProjectId,
  (id, previous) => {
    if (id === null || id === currentProjectId.value) return
    currentProjectId.value = id
    // 进页面那一次只取地址栏上的作用域，不重载：挂载时自己会处理聚焦
    if (previous !== undefined) focusScopeProject()
  },
  { immediate: true }
)

watch(currentProjectId, (id) => {
  // ?id= 深链还在地址栏上时不动 URL：id 用后即清（deep-link 测试断言 replace 的 query 里没有 id）
  if ('id' in route.query) return
  if ((scopeProjectId.value ?? '') === id) return
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(route.query ?? {})) {
    if (typeof value === 'string') query[key] = value
  }
  if (id) query.projectId = id
  else delete query.projectId
  void router.replace({ query })
})

/** 项目有增改后让侧栏的项目列表跟上（shell 的 refreshScope；测试壳里加载不到就跳过） */
function refreshSidebarScope(): void {
  void import('@/shell/useScope')
    .then(({ refreshScope }) => refreshScope())
    .catch(() => {
      // 测试壳里没有 shell 模块：跳过
    })
}

/** 作用域项目变化（页面头胶囊切换、项目设置入口）：聚焦到该项目 */
function focusScopeProject(): void {
  const id = scopeProjectId.value
  if (!id) return
  highlightId.value = id
  if (projects.value.some((project) => project.id === id)) {
    void openDetail({ id } as ProjectItem)
  }
}

// ---------------------------------------------------------------- 列表

const projects = ref<ProjectItem[]>([])
/** 深链定位的项目行高亮（卡 A-4：/projects?id=<项目 id>） */
const highlightId = ref('')
const total = ref(0)
const page = ref(1)
const size = ref(10)
const loading = ref(false)
const keyword = ref('')
const statusFilter = ref<ProjectStatus | ''>('')
const literatureProject = ref<Pick<ProjectItem, 'id' | 'name'> | null>(null)
const literatureVisible = ref(false)

function openLiteratures(project: Pick<ProjectItem, 'id' | 'name'>): void {
  literatureProject.value = project
  literatureVisible.value = true
}

/**
 * 窄屏（≤1440px）下取消操作列的固定定位：
 * 固定列会盖住表格右侧「任务」「成员」数据列，窄屏改为横向滚动查看操作列（Issue #102）。
 */
const FIXED_ACTION_MIN_WIDTH = 1441
const actionColumnFixed = ref(
  typeof window === 'undefined' || window.innerWidth >= FIXED_ACTION_MIN_WIDTH
)

function syncActionColumnFixed(): void {
  actionColumnFixed.value = window.innerWidth >= FIXED_ACTION_MIN_WIDTH
}

onMounted(() => {
  syncActionColumnFixed()
  window.addEventListener('resize', syncActionColumnFixed)
})

onUnmounted(() => {
  window.removeEventListener('resize', syncActionColumnFixed)
})

async function loadProjects(): Promise<void> {
  loading.value = true
  try {
    const result = await projectsApi.fetchProjects({
      page: page.value,
      size: size.value,
      status: statusFilter.value || undefined,
      keyword: keyword.value.trim() || undefined
    })
    projects.value = result.list
    total.value = result.total
  } finally {
    loading.value = false
  }
}

function handleSearch(): void {
  page.value = 1
  void loadProjects()
}

function setStatus(status: ProjectStatus | ''): void {
  statusFilter.value = status
  page.value = 1
  void loadProjects()
}

function handlePageChange(next: number): void {
  page.value = next
  void loadProjects()
}

/** 任务完成度：细条里的完成占比 */
function taskPercent(row: Pick<ProjectItem, 'taskDone' | 'taskTotal'>): string {
  return `${row.taskTotal ? Math.round((row.taskDone / row.taskTotal) * 100) : 0}%`
}

// ---------------------------------------------------------------- 表单

const formVisible = ref(false)
const formLoading = ref(false)
const formRef = ref<FormInstance>()
const editingId = ref('')
const editingApprovalStatus = ref<ProjectApprovalStatus>('none')
const isEditingPendingProject = computed(
  () => Boolean(editingId.value) && editingApprovalStatus.value === 'pending'
)
const teams = ref<MyTeamItem[]>([])

const form = reactive({
  name: '',
  description: '',
  teamId: '',
  status: 'planning' as ProjectStatus,
  startDate: '',
  endDate: '',
  submitApproval: false,
  approverId: ''
})

const formGuard = useUnsavedForm(
  formVisible,
  () => form,
  () => formLoading.value
)

/** 审批人候选：所选课题组的组长 / 管理员（申请人本人由后端兜底拦截，前端直接过滤掉） */
const approverOptions = ref<TeamMemberItem[]>([])

const eligibleApprovers = computed(() =>
  approverOptions.value.filter(
    (m) => (m.role === 'owner' || m.role === 'admin') && m.userId !== userStore.userInfo?.id
  )
)

/** 审批人下拉的展示名 */
function approverLabel(m: TeamMemberItem): string {
  const roleLabel = m.role === 'owner' ? '组长' : '管理员'
  return `${m.nickname || m.username}（${roleLabel}）`
}

/** 拉取所选课题组的成员，过滤出可当审批人的人 */
async function loadApprovers(teamId: string): Promise<void> {
  approverOptions.value = []
  form.approverId = ''
  if (!teamId) return
  try {
    const result = await teamsApi.fetchTeamMembers(teamId, { page: 1, size: 100 })
    approverOptions.value = result.list
    // 只有一位候选（如创建者自己是组长）时保留空让用户显式选，避免误提交
  } catch {
    // 拉取失败不阻塞建项目：提交后端会校验审批人资格
  }
}

function handleTeamChange(teamId: string): void {
  if (form.submitApproval) void loadApprovers(teamId)
}

function handleApprovalToggle(value: boolean | string | number): void {
  if (value) void loadApprovers(form.teamId)
  else form.approverId = ''
}

const rules: FormRules = {
  name: [
    { required: true, message: '请输入项目名称', trigger: 'blur' },
    { max: 100, message: '名称最长 100 个字符', trigger: 'blur' }
  ]
}

/** 打开新建弹窗；preselectTeamId 用于课题组层「新建项目」入口（/projects?teamId=&create=1）预选课题组 */
function openCreate(preselectTeamId = ''): void {
  editingId.value = ''
  editingApprovalStatus.value = 'none'
  form.name = ''
  form.description = ''
  form.teamId =
    preselectTeamId && teams.value.some((team) => team.id === preselectTeamId)
      ? preselectTeamId
      : (teams.value[0]?.id ?? '')
  form.status = 'planning'
  form.startDate = ''
  form.endDate = ''
  form.submitApproval = false
  form.approverId = ''
  approverOptions.value = []
  formVisible.value = true
}

function openEdit(row: ProjectItem): void {
  editingId.value = row.id
  editingApprovalStatus.value = row.approvalStatus
  form.name = row.name
  form.description = row.description
  form.teamId = row.teamId
  form.status = row.status
  form.startDate = row.startDate
  form.endDate = row.endDate
  currentProjectId.value = row.id
  formVisible.value = true
}

async function handleSubmit(): Promise<void> {
  if (!formRef.value) return
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return

  const payload = {
    name: form.name,
    description: form.description || undefined,
    ...(isEditingPendingProject.value ? {} : { status: form.status }),
    startDate: form.startDate || undefined,
    endDate: form.endDate || undefined
  }

  formLoading.value = true
  try {
    if (editingId.value) {
      await projectsApi.updateProject(editingId.value, payload)
      ElMessage.success('项目已更新')
    } else {
      await projectsApi.createProject({
        ...payload,
        teamId: form.teamId || undefined,
        // 勾选审批则同事务提交立项审批（卡 A-2）；不勾与历史行为完全一致
        submitApproval: form.submitApproval || undefined,
        approverId: form.submitApproval ? form.approverId || undefined : undefined
      })
      ElMessage.success(form.submitApproval ? '项目已创建，立项审批已提交' : '项目已创建')
    }
    formVisible.value = false
    // 项目有增改：侧栏的项目列表跟着刷新
    refreshSidebarScope()
    await loadProjects()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    formLoading.value = false
  }
}

async function handleDelete(row: ProjectItem): Promise<void> {
  try {
    await ElMessageBox.confirm(`确定删除项目「${row.name}」吗？`, '删除确认', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  try {
    await projectsApi.deleteProject(row.id)
    ElMessage.success('项目已删除')
    refreshSidebarScope()
    await loadProjects()
  } catch {
    // 提示由拦截器统一处理（待审批中的项目后端返回 409）
  }
}

// ---------------------------------------------------------------- 行内更多菜单

/** 操作列只留「详情 / 编辑 / 更多」，其余收进下拉 */
function handleRowCommand(command: string, row: ProjectItem): void {
  if (command === 'milestones') void openMilestones(row.id)
  else if (command === 'members') void openMembers(row.id)
  else if (command === 'resubmit') void openResubmit(row)
  else if (command === 'delete') void handleDelete(row)
}

// ---------------------------------------------------------------- 立项审批：驳回理由与重提（卡 A-2）

const resubmitVisible = ref(false)
const resubmitLoading = ref(false)
const resubmitProject = ref<ProjectItem | null>(null)
/** 最近一次被驳回的审批单（驳回理由从这里看） */
const rejectedApproval = ref<ApprovalItem | null>(null)
const resubmitFormRef = ref<FormInstance>()
const resubmitForm = reactive({
  approverId: '',
  note: ''
})

const resubmitRules: FormRules = {
  approverId: [{ required: true, message: '请选择审批人', trigger: 'change' }]
}

/** 打开重提对话框：查该项目最近一张被驳回的审批单（驳回理由在 comment 里） */
async function openResubmit(row: ProjectItem): Promise<void> {
  resubmitProject.value = row
  rejectedApproval.value = null
  resubmitForm.approverId = ''
  resubmitForm.note = ''
  approverOptions.value = []
  resubmitVisible.value = true
  try {
    const page = await approvalsApi.fetchApprovals({
      box: 'outbox',
      status: 'rejected',
      page: 1,
      size: 100
    })
    rejectedApproval.value =
      page.list.find((item) => item.ref.type === 'project' && item.ref.id === row.id) ?? null
    await loadApprovers(row.teamId)
  } catch {
    // 查不到历史审批单不阻塞重提
  }
}

/** 提交重提：走 A-1 冻结的 POST /approvals（新增一张审批单，旧行留作历史） */
async function handleResubmit(): Promise<void> {
  if (!resubmitFormRef.value || !resubmitProject.value) return
  const valid = await resubmitFormRef.value.validate().catch(() => false)
  if (!valid) return

  resubmitLoading.value = true
  try {
    await approvalsApi.submitApproval({
      type: 'project_founding',
      refId: resubmitProject.value.id,
      approverId: resubmitForm.approverId,
      note: resubmitForm.note || undefined
    })
    ElMessage.success('已重新提交立项审批')
    resubmitVisible.value = false
    await loadProjects()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    resubmitLoading.value = false
  }
}

// ---------------------------------------------------------------- 详情抽屉

const detailVisible = ref(false)
const detail = ref<ProjectDetail | null>(null)
const detailLoading = ref(false)

/** 详情抽屉里指向的项目行（重提入口要用） */
const rejectedApprovalDetail = ref<ApprovalItem | null>(null)

async function openDetail(row: ProjectItem): Promise<void> {
  currentProjectId.value = row.id
  detailVisible.value = true
  detailLoading.value = true
  rejectedApprovalDetail.value = null
  try {
    detail.value = await projectsApi.fetchProject(row.id)
    // 已驳回项目顺带取最近一次驳回理由（从我的发件箱里找这张单）
    if (detail.value?.approvalStatus === 'rejected') {
      const page = await approvalsApi.fetchApprovals({
        box: 'outbox',
        status: 'rejected',
        page: 1,
        size: 100
      })
      rejectedApprovalDetail.value =
        page.list.find((item) => item.ref.type === 'project' && item.ref.id === row.id) ?? null
    }
  } catch {
    // 拉不到详情（不存在 / 深链 404）：提示已由拦截器给出，抽屉不空开着
    detail.value = null
    detailVisible.value = false
  } finally {
    detailLoading.value = false
  }
}

/** 从详情抽屉直接发起重提（先关抽屉再开对话框） */
function openResubmitFromDetail(): void {
  const row = projects.value.find((p) => p.id === detail.value?.id)
  detailVisible.value = false
  if (row) void openResubmit(row)
}

// ---------------------------------------------------------------- 里程碑

const milestoneVisible = ref(false)
const milestoneLoading = ref(false)
const milestoneFormVisible = ref(false)
const milestoneFormRef = ref<FormInstance>()
const milestoneProjectId = ref('')
const milestones = ref<MilestoneItem[]>([])
const milestoneEditingId = ref('')

const milestoneForm = reactive({
  name: '',
  dueDate: '',
  status: 'pending' as MilestoneStatus
})

const milestoneRules: FormRules = {
  name: [{ required: true, message: '请输入里程碑名称', trigger: 'blur' }]
}

async function openMilestones(projectId: string): Promise<void> {
  currentProjectId.value = projectId
  milestoneProjectId.value = projectId
  milestoneVisible.value = true
  await loadMilestones()
}

/** 里程碑抽屉当前的项目（据此判断立项审批是否放行） */
const milestoneProject = computed(
  () => projects.value.find((p) => p.id === milestoneProjectId.value) ?? null
)

async function loadMilestones(): Promise<void> {
  if (!milestoneProjectId.value) return
  milestoneLoading.value = true
  try {
    milestones.value = await projectsApi.fetchMilestones(milestoneProjectId.value)
  } finally {
    milestoneLoading.value = false
  }
}

function openMilestoneCreate(): void {
  milestoneEditingId.value = ''
  milestoneForm.name = ''
  milestoneForm.dueDate = ''
  milestoneForm.status = 'pending'
  milestoneFormVisible.value = true
}

function openMilestoneEdit(row: MilestoneItem): void {
  milestoneEditingId.value = row.id
  milestoneForm.name = row.name
  milestoneForm.dueDate = row.dueDate
  milestoneForm.status = row.status
  milestoneFormVisible.value = true
}

async function handleMilestoneSubmit(): Promise<void> {
  if (!milestoneFormRef.value) return
  const valid = await milestoneFormRef.value.validate().catch(() => false)
  if (!valid) return

  milestoneLoading.value = true
  try {
    if (milestoneEditingId.value) {
      await projectsApi.updateMilestone(milestoneEditingId.value, {
        name: milestoneForm.name,
        dueDate: milestoneForm.dueDate || undefined,
        status: milestoneForm.status
      })
      ElMessage.success('里程碑已更新')
    } else {
      await projectsApi.createMilestone({
        projectId: milestoneProjectId.value,
        name: milestoneForm.name,
        dueDate: milestoneForm.dueDate || undefined
      })
      ElMessage.success('里程碑已创建')
    }
    milestoneFormVisible.value = false
    await loadMilestones()
    await loadProjects()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    milestoneLoading.value = false
  }
}

/** 快速切换里程碑完成状态（后端在此写 milestone_done 埋点） */
async function toggleMilestone(row: MilestoneItem): Promise<void> {
  const next: MilestoneStatus = row.status === 'done' ? 'pending' : 'done'
  try {
    await projectsApi.updateMilestone(row.id, { status: next })
    row.status = next
    await loadMilestones()
    await loadProjects()
  } catch {
    await loadMilestones()
  }
}

async function handleMilestoneDelete(row: MilestoneItem): Promise<void> {
  try {
    await ElMessageBox.confirm(`确定删除里程碑「${row.name}」吗？`, '删除确认', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  try {
    await projectsApi.deleteMilestone(row.id)
    ElMessage.success('里程碑已删除')
    await loadMilestones()
    await loadProjects()
  } catch {
    // 提示由拦截器统一处理
  }
}

// ---------------------------------------------------------------- 成员

const memberVisible = ref(false)
const memberDialogVisible = ref(false)
const memberLoading = ref(false)
const projectMembers = ref<ProjectMemberItem[]>([])
const teamMembers = ref<ProjectMemberItem[]>([])
const memberProjectId = ref('')
const memberTarget = ref('')

async function openMembers(projectId: string): Promise<void> {
  currentProjectId.value = projectId
  memberProjectId.value = projectId
  memberVisible.value = true
  memberLoading.value = true
  try {
    const [pm, tm] = await Promise.all([
      projectsApi.fetchProjectMembers(projectId),
      teamsApi.fetchTeamMembers(await resolveTeamId(projectId))
    ])
    projectMembers.value = pm
    teamMembers.value = tm.list
  } catch {
    projectMembers.value = []
    teamMembers.value = []
  } finally {
    memberLoading.value = false
  }
}

/** 取项目所属课题组 id：先取详情再取其 teamId */
async function resolveTeamId(projectId: string): Promise<string> {
  const info = await projectsApi.fetchProject(projectId)
  return info.teamId
}

/** 可添加的成员 = 组内成员 − 已在项目中的人 */
const addableMembers = computed(() => {
  const joined = new Set(projectMembers.value.map((m) => m.userId))
  return teamMembers.value.filter((m) => !joined.has(m.userId))
})

async function handleAddMember(): Promise<void> {
  if (!memberTarget.value) {
    ElMessage.warning('请先选择要添加的成员')
    return
  }
  memberLoading.value = true
  try {
    await projectsApi.addProjectMember(memberProjectId.value, memberTarget.value)
    ElMessage.success('成员已添加')
    memberTarget.value = ''
    memberDialogVisible.value = false
    await openMembers(memberProjectId.value)
  } catch {
    // 提示由拦截器统一处理
  } finally {
    memberLoading.value = false
  }
}

async function handleRemoveMember(member: ProjectMemberItem): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `确定将「${member.nickname || member.username}」移出项目吗？`,
      '移除确认',
      {
        type: 'warning',
        confirmButtonText: '移除',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return
  }
  try {
    await projectsApi.removeProjectMember(memberProjectId.value, member.userId)
    ElMessage.success('成员已移除')
    await openMembers(memberProjectId.value)
  } catch {
    // 提示由拦截器统一处理
  }
}

/** 列表行高亮：深链 / 项目设置入口定位的那一行 */
function rowClassName({ row }: { row: ProjectItem }): string {
  return row.id === highlightId.value ? 'row-highlight' : ''
}

onMounted(async () => {
  teams.value = await teamsApi.fetchMyTeams()
  await loadProjects()
  const projectId = typeof route.query.projectId === 'string' ? route.query.projectId : ''
  const hasMilestoneLink = projectId !== '' && typeof route.query.milestoneId === 'string'
  if (hasMilestoneLink)
    await openMilestones(projectId).catch(() => {
      milestoneVisible.value = false
    })
  // 沟通引用深链（卡 A-4）：/projects?id=<项目 id> 自动弹出对应详情并高亮该行
  //
  // ⚠️ 这里保留的是 **#104（卡 A-4）的实现**（带行高亮 + id 用后即清），
  //    不是本分支 #70 的初版。两者功能相同、实现不同，
  //    二轮复验已裁定「谁后合谁解，保留 #104 版」——本分支后合，故取 #104 版。
  const deepLinkId = typeof route.query.id === 'string' ? route.query.id : ''
  if (deepLinkId) {
    highlightId.value = deepLinkId
    // openDetail 内部按 id 重新拉详情，只需要 id；不存在时由拦截器提示 404
    await openDetail({ id: deepLinkId } as ProjectItem)
    const { id: _ignored, ...rest } = route.query
    void _ignored
    void router.replace({ query: rest })
  } else if (projectId && !hasMilestoneLink) {
    // 项目设置入口（项目 dashboard → /projects?projectId=<id>）：
    // 项目在列表里就开详情抽屉，行高亮始终保留
    focusScopeProject()
  }
  // 课题组层入口（课题组 dashboard / 首页 → /projects?teamId=<id>）。同一个地址有两种来意：
  //   - 带 create=1 的是「新建项目」：直达新建弹窗并预选该课题组；
  //   - 只带 teamId 的是「进行中项目」「项目管理」：来看列表的，不弹窗。
  // 项目管理页本身不分课题组，两种入口进来后都把这两个参数从地址栏清掉。
  const teamId = typeof route.query.teamId === 'string' ? route.query.teamId : ''
  if (teamId) {
    if (route.query.create === '1') openCreate(teamId)
    const { teamId: _ignoredTeam, create: _ignoredCreate, ...restQuery } = route.query
    void _ignoredTeam
    void _ignoredCreate
    void router.replace({ query: restQuery })
  }
})
</script>

<template>
  <div class="pg">
    <PageHead></PageHead>

    <div class="pg-toolbar">
      <div class="filter-chips" role="group" aria-label="按状态筛选">
        <button
          type="button"
          :class="['fchip', { 'is-on': statusFilter === '' }]"
          @click="setStatus('')"
        >
          全部
        </button>
        <button
          v-for="(meta, key) in STATUS_META"
          :key="key"
          type="button"
          :class="['fchip', { 'is-on': statusFilter === key }]"
          @click="setStatus(key)"
        >
          {{ meta.label }}
        </button>
      </div>
      <span class="pg-spacer"></span>
      <el-input
        v-model="keyword"
        placeholder="搜索项目名称"
        clearable
        class="pg-search"
        @keyup.enter="handleSearch"
        @clear="handleSearch"
      />
      <el-button type="primary" @click="openCreate()">新建项目</el-button>
    </div>

    <section v-if="projects.length === 0 && !loading" class="panel gx-panel">
      <EmptyState :icon="FolderKanban" tint="sky" title="还没有项目">
        <el-button type="primary" @click="openCreate()">新建项目</el-button>
      </EmptyState>
    </section>

    <section v-else class="panel gx-panel">
      <div v-if="loading && projects.length === 0" class="pg-skeleton" aria-label="正在加载项目">
        <i v-for="n in 5" :key="n"></i>
      </div>
      <template v-else>
        <el-table :data="projects" :row-class-name="rowClassName">
          <el-table-column label="项目" min-width="220">
            <template #default="{ row }">
              <span class="project">
                <i
                  class="project-dot"
                  :style="{ background: teamTint(row.teamId) }"
                  aria-hidden="true"
                ></i>
                <a class="project-name" @click="openDetail(row)">{{ row.name }}</a>
              </span>
              <p class="project-desc">{{ row.description || '暂无简介' }}</p>
            </template>
          </el-table-column>

          <el-table-column label="状态" width="150">
            <template #default="{ row }">
              <span
                :class="[
                  'gx-chip',
                  STATUS_META[row.status as ProjectStatus]?.chip ?? 'gx-chip--neutral'
                ]"
              >
                {{ STATUS_META[row.status as ProjectStatus]?.label ?? row.status }}
              </span>
              <span
                v-if="approvalMeta(row.approvalStatus)"
                :class="['gx-chip approval-tag', approvalMeta(row.approvalStatus)?.chip]"
              >
                {{ approvalMeta(row.approvalStatus)?.label }}
              </span>
            </template>
          </el-table-column>

          <el-table-column label="任务" min-width="140">
            <template #default="{ row }">
              <div class="task-cell">
                <div class="task-bar" aria-hidden="true">
                  <i :style="{ width: taskPercent(row) }"></i>
                </div>
                <span class="gx-num">{{ row.taskDone }}/{{ row.taskTotal }}</span>
              </div>
            </template>
          </el-table-column>

          <el-table-column label="里程碑" width="90" align="center">
            <template #default="{ row }">
              <span class="gx-num">{{ row.milestoneDone }}/{{ row.milestoneTotal }}</span>
            </template>
          </el-table-column>

          <el-table-column label="成员" width="70" align="center">
            <template #default="{ row }">
              <span class="gx-num">{{ row.memberCount }}</span>
            </template>
          </el-table-column>

          <el-table-column label="周期" width="185">
            <template #default="{ row }">
              <span class="date-text">
                {{ row.startDate || '未定' }} ~ {{ row.endDate || '未定' }}
              </span>
            </template>
          </el-table-column>

          <el-table-column label="操作" width="170" :fixed="actionColumnFixed ? 'right' : false">
            <template #default="{ row }">
              <el-button link type="primary" @click="openDetail(row)">详情</el-button>
              <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
              <el-dropdown
                trigger="click"
                @command="(command: string) => handleRowCommand(command, row)"
              >
                <el-button link type="primary">
                  更多
                  <ChevronDown :size="13" aria-hidden="true" />
                </el-button>
                <template #dropdown>
                  <el-dropdown-item command="milestones" :disabled="isApprovalBlocked(row)">
                    里程碑
                  </el-dropdown-item>
                  <el-dropdown-item command="members">成员</el-dropdown-item>
                  <el-dropdown-item v-if="row.approvalStatus === 'rejected'" command="resubmit">
                    重提审批
                  </el-dropdown-item>
                  <el-dropdown-item
                    command="delete"
                    divided
                    :disabled="row.approvalStatus === 'pending'"
                  >
                    删除
                  </el-dropdown-item>
                </template>
              </el-dropdown>
            </template>
          </el-table-column>
        </el-table>

        <div class="pager">
          <el-pagination
            layout="total, prev, pager, next"
            :total="total"
            :page-size="size"
            :current-page="page"
            @current-change="handlePageChange"
          />
        </div>
      </template>
    </section>

    <!-- 项目关联文献 -->
    <ProjectLiteraturesDialog
      v-if="literatureProject"
      v-model="literatureVisible"
      :project-id="literatureProject.id"
      :project-name="literatureProject.name"
    />

    <!-- 新建 / 编辑项目 -->
    <el-dialog
      v-model="formVisible"
      :before-close="formGuard.beforeClose"
      :title="editingId ? '编辑项目' : '新建项目'"
      width="520px"
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="90px">
        <el-form-item label="名称" prop="name">
          <el-input v-model="form.name" maxlength="100" placeholder="如：智能感知实验平台" />
        </el-form-item>
        <el-form-item v-if="!editingId" label="所属课题组">
          <el-select
            v-model="form.teamId"
            placeholder="选择课题组"
            class="full-width"
            @change="handleTeamChange"
          >
            <el-option v-for="team in teams" :key="team.id" :label="team.name" :value="team.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="状态">
          <el-select v-model="form.status" class="full-width" :disabled="isEditingPendingProject">
            <el-option
              v-for="(meta, key) in STATUS_META"
              :key="key"
              :label="meta.label"
              :value="key"
            />
          </el-select>
          <p v-if="isEditingPendingProject" class="dialog-hint status-lock-hint">
            项目审批中，暂不能变更状态
          </p>
        </el-form-item>
        <el-form-item label="开始日期">
          <el-date-picker
            v-model="form.startDate"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择日期"
            class="full-width"
          />
        </el-form-item>
        <el-form-item label="结束日期">
          <el-date-picker
            v-model="form.endDate"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择日期"
            class="full-width"
          />
        </el-form-item>
        <el-form-item label="简介">
          <el-input
            v-model="form.description"
            type="textarea"
            :rows="3"
            maxlength="500"
            placeholder="选填"
          />
        </el-form-item>
        <template v-if="!editingId">
          <el-form-item label="立项审批">
            <el-checkbox v-model="form.submitApproval" @change="handleApprovalToggle">
              提交组长 / 管理员审批（通过后才能推进任务与里程碑）
            </el-checkbox>
          </el-form-item>
          <el-form-item
            v-if="form.submitApproval"
            label="审批人"
            prop="approverId"
            :rules="{ required: true, message: '请选择审批人', trigger: 'change' }"
          >
            <el-select v-model="form.approverId" placeholder="选择组长或管理员" class="full-width">
              <el-option
                v-for="m in eligibleApprovers"
                :key="m.userId"
                :label="approverLabel(m)"
                :value="m.userId"
              />
            </el-select>
            <p v-if="eligibleApprovers.length === 0" class="dialog-hint">
              该课题组暂无可选的组长 / 管理员
            </p>
          </el-form-item>
        </template>
      </el-form>
      <template #footer>
        <el-button @click="formGuard.close">取消</el-button>
        <el-button type="primary" :loading="formLoading" @click="handleSubmit">
          {{ form.submitApproval && !editingId ? '创建并提交审批' : '保存' }}
        </el-button>
      </template>
    </el-dialog>

    <!-- 项目详情 -->
    <el-drawer v-model="detailVisible" :title="detail?.name ?? '项目详情'" size="480px">
      <el-skeleton v-if="detailLoading" :rows="5" animated />
      <template v-else-if="detail">
        <el-descriptions :column="1" border>
          <el-descriptions-item label="状态">
            <span :class="['gx-chip', STATUS_META[detail.status]?.chip ?? 'gx-chip--neutral']">
              {{ STATUS_META[detail.status]?.label ?? detail.status }}
            </span>
            <span
              v-if="approvalMeta(detail.approvalStatus)"
              :class="['gx-chip approval-tag', approvalMeta(detail.approvalStatus)?.chip]"
            >
              {{ approvalMeta(detail.approvalStatus)?.label }}
            </span>
          </el-descriptions-item>
          <el-descriptions-item v-if="detail.approvalStatus === 'rejected'" label="驳回说明">
            <p v-if="rejectedApprovalDetail?.comment" class="reject-reason">
              {{ rejectedApprovalDetail.comment }}
            </p>
            <p v-else class="reject-reason">可在「重提审批」里查看最近一次驳回理由</p>
            <el-button link type="warning" @click="openResubmitFromDetail">重提审批</el-button>
          </el-descriptions-item>
          <el-descriptions-item label="周期">
            {{ detail.startDate || '未定' }} ~ {{ detail.endDate || '未定' }}
          </el-descriptions-item>
          <el-descriptions-item label="里程碑">
            <span class="gx-num">{{ detail.milestoneDone }} / {{ detail.milestoneTotal }}</span>
            已完成
          </el-descriptions-item>
          <el-descriptions-item label="任务">
            待办 {{ detail.taskTodo }} · 进行 {{ detail.taskDoing }} · 完成 {{ detail.taskDone }}
          </el-descriptions-item>
          <el-descriptions-item label="简介">
            {{ detail.description || '暂无' }}
          </el-descriptions-item>
          <el-descriptions-item label="创建时间">{{ detail.createdAt }}</el-descriptions-item>
        </el-descriptions>
        <el-button link type="primary" class="drawer-title" @click="openLiteratures(detail)">
          相关文献
        </el-button>
        <el-button
          link
          type="primary"
          class="drawer-title"
          @click="$router.push({ name: 'contribution', query: { teamId: detail.teamId } })"
        >
          查看课题组参与度
        </el-button>

        <h4 class="drawer-title">项目成员</h4>
        <el-empty v-if="detail.members.length === 0" description="暂无成员" :image-size="60" />
        <div v-else class="member-list">
          <div v-for="member in detail.members" :key="member.userId" class="member-row">
            <UserLink :id="member.userId" :name="member.nickname || member.username">
              <span>{{ member.nickname || member.username }}</span>
            </UserLink>
            <span class="member-username">@{{ member.username }}</span>
          </div>
        </div>
      </template>
    </el-drawer>

    <!-- 里程碑管理 -->
    <el-drawer v-model="milestoneVisible" title="里程碑管理" size="520px">
      <el-alert
        v-if="isApprovalBlocked(milestoneProject)"
        :title="
          milestoneProject?.approvalStatus === 'pending'
            ? '项目正在立项审批中，审批通过后才能新建里程碑'
            : '项目立项审批未通过，查看驳回理由并重提通过后才能新建里程碑'
        "
        type="warning"
        :closable="false"
        class="block-alert"
      />
      <div class="milestone-toolbar">
        <el-tooltip
          :disabled="!isApprovalBlocked(milestoneProject)"
          content="项目立项审批未完成，不能新建里程碑"
          placement="top"
        >
          <span>
            <el-button
              type="primary"
              :disabled="isApprovalBlocked(milestoneProject)"
              @click="openMilestoneCreate"
            >
              新建里程碑
            </el-button>
          </span>
        </el-tooltip>
      </div>
      <el-table
        v-loading="milestoneLoading"
        :data="milestones"
        :row-class-name="
          ({ row }: { row: MilestoneItem }) =>
            row.id === route.query.milestoneId ? 'milestone-linked' : ''
        "
      >
        <el-table-column label="名称" prop="name" min-width="160" />
        <el-table-column label="截止日期" width="120">
          <template #default="{ row }">{{ row.dueDate || '未定' }}</template>
        </el-table-column>
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <span
              :class="['gx-chip', row.status === 'done' ? 'gx-chip--teal' : 'gx-chip--neutral']"
            >
              {{ row.status === 'done' ? '已完成' : '进行中' }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="150">
          <template #default="{ row }">
            <el-button link type="primary" @click="toggleMilestone(row)">
              {{ row.status === 'done' ? '撤销完成' : '标记完成' }}
            </el-button>
            <el-button link type="primary" @click="openMilestoneEdit(row)">编辑</el-button>
            <el-button link type="danger" @click="handleMilestoneDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty
        v-if="milestones.length === 0 && !milestoneLoading"
        description="还没有里程碑"
        :image-size="60"
      />
    </el-drawer>

    <!-- 里程碑表单 -->
    <el-dialog
      v-model="milestoneFormVisible"
      :title="milestoneEditingId ? '编辑里程碑' : '新建里程碑'"
      width="440px"
    >
      <el-form
        ref="milestoneFormRef"
        :model="milestoneForm"
        :rules="milestoneRules"
        label-width="80px"
      >
        <el-form-item label="名称" prop="name">
          <el-input v-model="milestoneForm.name" maxlength="100" placeholder="如：完成文献综述" />
        </el-form-item>
        <el-form-item label="截止日期">
          <el-date-picker
            v-model="milestoneForm.dueDate"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择日期"
            class="full-width"
          />
        </el-form-item>
        <el-form-item v-if="milestoneEditingId" label="状态">
          <el-radio-group v-model="milestoneForm.status">
            <el-radio value="pending">进行中</el-radio>
            <el-radio value="done">已完成</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="milestoneFormVisible = false">取消</el-button>
        <el-button type="primary" :loading="milestoneLoading" @click="handleMilestoneSubmit">
          保存
        </el-button>
      </template>
    </el-dialog>

    <!-- 项目成员 -->
    <el-dialog v-model="memberVisible" title="项目成员" width="560px">
      <div class="milestone-toolbar">
        <el-button
          type="primary"
          :disabled="addableMembers.length === 0"
          @click="memberDialogVisible = true"
        >
          添加成员
        </el-button>
      </div>
      <el-table v-loading="memberLoading" :data="projectMembers">
        <el-table-column label="成员">
          <template #default="{ row }">
            <UserLink :id="row.userId" :name="row.nickname || row.username">
              <span>{{ row.nickname || row.username }}</span>
            </UserLink>
            <span class="member-username">@{{ row.username }}</span>
          </template>
        </el-table-column>
        <el-table-column label="加入时间" prop="joinedAt" width="180" />
        <el-table-column label="操作" width="90">
          <template #default="{ row }">
            <el-button
              link
              type="danger"
              :disabled="projectMembers.length === 1"
              :title="projectMembers.length === 1 ? '最后一名成员不可移除' : undefined"
              @click="handleRemoveMember(row)"
            >
              移除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty
        v-if="projectMembers.length === 0 && !memberLoading"
        description="暂无项目成员"
        :image-size="60"
      />
    </el-dialog>

    <!-- 添加成员 -->
    <el-dialog v-model="memberDialogVisible" title="添加项目成员" width="440px">
      <p class="dialog-hint">只能添加本课题组的成员</p>
      <el-select v-model="memberTarget" placeholder="选择成员" class="full-width" filterable>
        <el-option
          v-for="member in addableMembers"
          :key="member.userId"
          :label="`${member.nickname || member.username}（@${member.username}）`"
          :value="member.userId"
        />
      </el-select>
      <template #footer>
        <el-button @click="memberDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="memberLoading" @click="handleAddMember">添加</el-button>
      </template>
    </el-dialog>

    <!-- 立项审批重提（驳回后修改重提；走 A-1 冻结的 POST /approvals） -->
    <el-dialog v-model="resubmitVisible" title="重新提交立项审批" width="480px">
      <el-alert
        v-if="rejectedApproval?.comment"
        :title="`上次驳回理由：${rejectedApproval.comment}`"
        type="warning"
        :closable="false"
        class="block-alert"
      />
      <el-form
        ref="resubmitFormRef"
        :model="resubmitForm"
        :rules="resubmitRules"
        label-width="80px"
      >
        <el-form-item label="项目">
          <span>{{ resubmitProject?.name }}</span>
        </el-form-item>
        <el-form-item label="审批人" prop="approverId">
          <el-select
            v-model="resubmitForm.approverId"
            placeholder="选择组长或管理员"
            class="full-width"
          >
            <el-option
              v-for="m in eligibleApprovers"
              :key="m.userId"
              :label="approverLabel(m)"
              :value="m.userId"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="修改说明">
          <el-input
            v-model="resubmitForm.note"
            type="textarea"
            :rows="3"
            maxlength="500"
            placeholder="向审批人说明按驳回意见做了哪些修改（选填）"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="resubmitVisible = false">取消</el-button>
        <el-button type="primary" :loading="resubmitLoading" @click="handleResubmit">
          提交审批
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
:deep(.milestone-linked) {
  --el-table-tr-bg-color: rgb(37 99 235 / 10%);
}
:deep(.row-highlight) {
  --el-table-tr-bg-color: rgb(37 99 235 / 10%);
}

/* 状态筛选：几颗胶囊，选中的一项描钴蓝边 */
.filter-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.fchip {
  height: 30px;
  padding: 0 13px;
  border: 0;
  border-radius: 999px;
  background: rgb(255 255 255 / 46%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 70%);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-ink-2);
  cursor: pointer;
  transition:
    background-color 160ms ease,
    box-shadow 160ms ease,
    color 160ms ease;
}
.fchip:hover {
  background: rgb(255 255 255 / 66%);
}
.fchip.is-on {
  background: rgb(37 99 235 / 12%);
  box-shadow: inset 0 0 0 1.5px var(--gx-cobalt);
  color: var(--gx-ink);
}

.project {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
}
.project-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.project-name {
  overflow: hidden;
  font-weight: 600;
  color: var(--gx-ink);
  cursor: pointer;
  white-space: nowrap;
}
.project-name:hover {
  color: var(--gx-indigo);
}
.project-desc {
  overflow: hidden;
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--gx-ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}
.task-bar {
  overflow: hidden;
  width: 64px;
  height: 6px;
  border-radius: 999px;
  background: rgb(95 106 142 / 12%);
}
.task-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--gx-cobalt);
  transition: width 300ms var(--gx-ease);
}
.task-cell .gx-num {
  font-size: 12px;
  color: var(--gx-ink-2);
}

.date-text {
  font-size: 12.5px;
  color: var(--gx-ink-3);
  white-space: nowrap;
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgb(95 106 142 / 16%);
}

.full-width {
  width: 100%;
}

.drawer-title {
  margin: 20px 0 10px;
  font-size: 14px;
  font-weight: 600;
  color: var(--gx-ink-2);
}

.member-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.member-row {
  font-size: 13px;
  color: var(--gx-ink-2);
}

.member-username {
  margin-left: 6px;
  font-size: 12px;
  color: var(--gx-ink-3);
}

.milestone-toolbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 12px;
}

.dialog-hint {
  margin: 0 0 10px;
  font-size: 12.5px;
  color: var(--gx-ink-3);
}

.status-lock-hint {
  margin: 4px 0 0;
  line-height: 1.4;
}

.approval-tag {
  margin-left: 6px;
}

.reject-reason {
  margin: 0 0 6px;
  font-size: 13px;
  color: var(--gx-ink-2);
  white-space: pre-wrap;
}

.block-alert {
  margin-bottom: 12px;
}
</style>
