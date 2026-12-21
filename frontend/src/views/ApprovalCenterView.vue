<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, watch, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Stamp } from '@lucide/vue'
import { approvalsApi } from '@/api'
import type { ApprovalItem, ApprovalStatus, ApprovalType } from '@/api/approvals'
import UserLink from '@/components/glass/UserLink.vue'

// ---------------------------------------------------------------- shell（页面头 / 作用域胶囊）
//
// 说明：本页的组件测试 mock 了 vue-router（且没有 createRouter），@/shell/* 经
// store/scope → api/teams → request → @/router 链不上去，所以这里用异步组件接入
// shell——真实应用照常加载，加载失败（测试壳）时回退成空组件，不让加载器的拒绝
// 重新抛成未处理错误。作用域语义（useScope 的 ?teamId= 口径）在下面手工实现。
type ShellLoader = () => Promise<Component>

function shellComponent(loader: ShellLoader): Component {
  return defineAsyncComponent(() => loader().catch(() => ({ render: () => null })))
}

const PageHead = shellComponent(() => import('@/shell/PageHead.vue'))
const EmptyState = shellComponent(() => import('@/shell/EmptyState.vue'))

/** 审批类型中文名与胶囊配色（与后端 APPROVAL_TYPES 对齐） */
const TYPE_LABEL: Record<ApprovalType, string> = {
  project_founding: '立项审批',
  achievement_report: '上报审批'
}
const TYPE_CHIP: Record<ApprovalType, string> = {
  project_founding: 'gx-chip--cobalt',
  achievement_report: 'gx-chip--violet'
}

/** 审批状态胶囊 */
const STATUS_META: Record<ApprovalStatus, { label: string; chip: string }> = {
  pending: { label: '待审批', chip: 'gx-chip--amber' },
  approved: { label: '已通过', chip: 'gx-chip--teal' },
  rejected: { label: '已驳回', chip: 'gx-chip--coral' }
}

/**
 * 三个页签对应后端列表口径（docs/01 审批中心 · 列表口径）：
 *  - 待我审批 = box=inbox&status=pending（指定给我审批且未处理的单）
 *  - 我发起的 = box=outbox
 *  - 已处理   = box=inbox&status=approved,rejected（我经手的终态单）
 */
const TABS = [
  { key: 'inbox', label: '待我审批' },
  { key: 'outbox', label: '我发起的' },
  { key: 'done', label: '已处理' }
] as const

type TabKey = (typeof TABS)[number]['key']

const route = useRoute()
const router = useRouter()

// ---------------------------------------------------------------- 作用域（?teamId=）
//
// 页面头胶囊（ScopeChip）、侧栏入口与页面头标题都指向地址栏上的 ?teamId=：
// - 没有 teamId：个人层的「待我审批」（全部课题组的单）；
// - 带 teamId：课题组层的「审批」，只看这一组的单。
// 与 shell 的 useScope() 同一语义；这里手工实现，原因见上方 shell 一节的说明。
const scopeTeamId = computed(() => {
  const value = route.query.teamId
  return typeof value === 'string' && value ? value : null
})

/** 页面头标题：个人层是「待我审批」，落到具体课题组后是「审批」 */
const pageTitle = computed(() => (scopeTeamId.value ? '审批' : '待我审批'))

// 页面头胶囊切换课题组时重拉列表（首次进页面由 onMounted 加载）
watch(scopeTeamId, (_teamId, previous) => {
  if (previous === undefined) return
  page.value = 1
  void loadList()
})

const activeTab = ref<TabKey>('inbox')
const list = ref<ApprovalItem[]>([])
const total = ref(0)
const page = ref(1)
const size = ref(10)
const loading = ref(false)

/** 各页签的列表查询口径 */
function queryOf(tab: TabKey): { box: 'inbox' | 'outbox'; status?: string } {
  if (tab === 'outbox') return { box: 'outbox' }
  if (tab === 'done') return { box: 'inbox', status: 'approved,rejected' }
  return { box: 'inbox', status: 'pending' }
}

async function loadList(): Promise<void> {
  loading.value = true
  try {
    const result = await approvalsApi.fetchApprovals({
      ...queryOf(activeTab.value),
      page: page.value,
      size: size.value
    })
    // 后端列表还没有按课题组过滤的入参，URL 带 teamId 时先在前端按单子的课题组筛
    const teamId = scopeTeamId.value
    list.value = teamId ? result.list.filter((item) => item.team.id === teamId) : result.list
    total.value = result.total
  } finally {
    loading.value = false
  }
}

function handleTabChange(tab: TabKey): void {
  if (tab === activeTab.value) return
  activeTab.value = tab
  page.value = 1
  // tab 同步进地址栏：刷新与「在新标签页打开」都停留当前页签
  void router.replace({ query: { ...route.query, tab } })
  void loadList()
}

function handlePageChange(next: number): void {
  page.value = next
  void loadList()
}

// ---------------------------------------------------------------- 行内审批

/** 行内通过 / 驳回的处理中标记（行按钮 loading） */
const actionId = ref('')

/** 行内审批：通过（意见选填）/ 驳回（理由必填），与详情弹窗同一后端口径 */
async function decideInline(row: ApprovalItem, decision: 'approved' | 'rejected'): Promise<void> {
  const isReject = decision === 'rejected'
  let comment: string
  try {
    const { value } = await ElMessageBox.prompt(
      isReject
        ? '驳回后单子维持原状，理由会随通知发给申请人'
        : '通过后单子落到「已处理」，申请人会收到通知',
      isReject ? '驳回审批' : '通过审批',
      {
        type: isReject ? 'warning' : 'info',
        confirmButtonText: isReject ? '确认驳回' : '确认通过',
        cancelButtonText: '取消',
        inputPlaceholder: isReject ? '请填写驳回理由（必填）' : '审批意见（选填）',
        inputValidator: (input: string) => {
          const text = (input ?? '').trim()
          if (isReject && !text) return '驳回时必须填写理由'
          return true
        }
      }
    )
    comment = (value ?? '').trim()
  } catch {
    return
  }

  actionId.value = row.id
  try {
    await approvalsApi.decideApproval(row.id, { decision, comment: comment || undefined })
    ElMessage.success(decision === 'approved' ? '已通过该审批' : '已驳回该审批')
    await loadList()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    actionId.value = ''
  }
}

// ---------------------------------------------------------------- 详情与审批

const detailVisible = ref(false)
const detailLoading = ref(false)
const detail = ref<ApprovalItem | null>(null)
const decideLoading = ref(false)
const comment = ref('')

async function openDetail(id: string): Promise<void> {
  detailVisible.value = true
  detailLoading.value = true
  detail.value = null
  comment.value = ''
  try {
    detail.value = await approvalsApi.fetchApproval(id)
  } catch {
    // 跨组 404 等由拦截器统一提示；关掉空弹窗
    detailVisible.value = false
  } finally {
    detailLoading.value = false
  }
}

/** 已处理 / 不是当前可批的人：只读查看 */
const canDecide = computed(() => detail.value?.canDecide === true)

/** 驳回理由必填（与后端口径一致）；通过时意见选填 */
async function handleDecide(decision: 'approved' | 'rejected'): Promise<void> {
  if (!detail.value || !canDecide.value) return
  const reason = comment.value.trim()
  if (decision === 'rejected' && !reason) {
    ElMessage.warning('驳回时必须填写理由')
    return
  }
  decideLoading.value = true
  try {
    await approvalsApi.decideApproval(detail.value.id, {
      decision,
      comment: reason || undefined
    })
    ElMessage.success(decision === 'approved' ? '已通过该审批' : '已驳回该审批')
    detailVisible.value = false
    await loadList()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    decideLoading.value = false
  }
}

onMounted(async () => {
  // 通知深链：/approvals?tab=inbox|outbox&id=<审批单 id>
  const tab = route.query.tab
  if (tab === 'outbox' || tab === 'done') {
    activeTab.value = tab
  }
  const deepLinkId = typeof route.query.id === 'string' ? route.query.id : ''
  await loadList()
  if (deepLinkId) {
    await openDetail(deepLinkId)
    // 弹过一次就清掉 id 参数，避免刷新页面反复弹窗
    const { id: _ignored, ...rest } = route.query
    void _ignored
    void router.replace({ query: rest })
  }
})
</script>

<template>
  <div class="pg">
    <PageHead :title="pageTitle"></PageHead>

    <div class="pg-toolbar">
      <div class="tab-buttons">
        <el-button
          v-for="tab in TABS"
          :key="tab.key"
          round
          :type="activeTab === tab.key ? 'primary' : ''"
          @click="handleTabChange(tab.key)"
        >
          {{ tab.label }}
        </el-button>
      </div>
    </div>

    <section class="panel gx-panel">
      <div v-if="loading && list.length === 0" class="pg-skeleton" aria-label="正在加载审批单">
        <i v-for="n in 5" :key="n"></i>
      </div>
      <EmptyState
        v-else-if="list.length === 0"
        :icon="Stamp"
        tint="amber"
        title="这里还没有审批单"
      />
      <TransitionGroup v-else name="list" tag="ul" class="ap-list list">
        <li v-for="row in list" :key="row.id" class="approval">
          <span class="gx-chip" :class="TYPE_CHIP[row.type] ?? 'gx-chip--neutral'">
            {{ TYPE_LABEL[row.type] ?? row.type }}
          </span>
          <div class="ap-body">
            <b>
              {{ row.ref.title || '（对象已删除）' }}
              <span v-if="row.ref.deleted" class="gx-chip gx-chip--coral gx-chip--bare deleted">
                已删除
              </span>
            </b>
            <span>
              {{ row.team.name }} ·
              <UserLink :id="row.applicant.id" :name="row.applicant.nickname || row.applicant.id">
                <span>{{ row.applicant.nickname || row.applicant.id }}</span>
              </UserLink>
              →
              <UserLink :id="row.approver.id" :name="row.approver.nickname || row.approver.id">
                <span>{{ row.approver.nickname || row.approver.id }}</span>
              </UserLink>
            </span>
          </div>
          <span class="gx-chip" :class="STATUS_META[row.status]?.chip">
            {{ STATUS_META[row.status]?.label ?? row.status }}
          </span>
          <em class="gx-num">{{ row.createdAt }}</em>
          <div class="ap-actions">
            <template v-if="row.canDecide && row.status === 'pending'">
              <el-button
                link
                type="danger"
                size="small"
                :loading="actionId === row.id"
                @click="decideInline(row, 'rejected')"
              >
                驳回
              </el-button>
              <el-button
                link
                type="primary"
                size="small"
                :loading="actionId === row.id"
                @click="decideInline(row, 'approved')"
              >
                通过
              </el-button>
            </template>
            <el-button link type="primary" size="small" @click="openDetail(row.id)">详情</el-button>
          </div>
        </li>
      </TransitionGroup>

      <div class="pager">
        <el-pagination
          layout="total, prev, pager, next"
          :total="total"
          :page-size="size"
          :current-page="page"
          @current-change="handlePageChange"
        />
      </div>
    </section>

    <!-- 审批单详情：通过（意见选填）/ 驳回（理由必填） -->
    <el-dialog v-model="detailVisible" title="审批单详情" width="560px" top="8vh">
      <div v-loading="detailLoading">
        <template v-if="detail">
          <el-descriptions :column="2" border>
            <el-descriptions-item label="类型">{{ TYPE_LABEL[detail.type] }}</el-descriptions-item>
            <el-descriptions-item label="状态">
              <span class="gx-chip" :class="STATUS_META[detail.status]?.chip">
                {{ STATUS_META[detail.status]?.label }}
              </span>
            </el-descriptions-item>
            <el-descriptions-item label="审批对象" :span="2">
              {{ detail.ref.title || '（对象已删除）' }}
              <span v-if="detail.ref.deleted" class="deleted-note">对象已删除，不能再审批</span>
            </el-descriptions-item>
            <el-descriptions-item label="课题组">{{ detail.team.name }}</el-descriptions-item>
            <el-descriptions-item label="发起时间">{{ detail.createdAt }}</el-descriptions-item>
            <el-descriptions-item label="申请人">
              <UserLink
                :id="detail.applicant.id"
                :name="detail.applicant.nickname || detail.applicant.id"
              >
                <span>{{ detail.applicant.nickname || detail.applicant.id }}</span>
              </UserLink>
            </el-descriptions-item>
            <el-descriptions-item label="审批人">
              <UserLink
                :id="detail.approver.id"
                :name="detail.approver.nickname || detail.approver.id"
              >
                <span>{{ detail.approver.nickname || detail.approver.id }}</span>
              </UserLink>
            </el-descriptions-item>
            <el-descriptions-item label="申请说明" :span="2">
              {{ detail.note || '—' }}
            </el-descriptions-item>
            <el-descriptions-item label="审批意见" :span="2">
              {{ detail.comment || '—' }}
              <span v-if="detail.decidedAt" class="decided-at">（{{ detail.decidedAt }}）</span>
            </el-descriptions-item>
          </el-descriptions>

          <template v-if="canDecide">
            <el-input
              v-model="comment"
              type="textarea"
              :rows="3"
              maxlength="500"
              class="decision-input"
              placeholder="审批意见：通过时选填；驳回时必填（将作为驳回理由通知申请人）"
            />
            <div class="decision-actions">
              <el-button
                type="danger"
                plain
                :loading="decideLoading"
                @click="handleDecide('rejected')"
              >
                驳回
              </el-button>
              <el-button type="primary" :loading="decideLoading" @click="handleDecide('approved')">
                通过
              </el-button>
            </div>
          </template>
          <p v-else-if="detail.status === 'pending'" class="readonly-hint">
            你当前不能处理这张单（仅指定审批人或课题组组长可处理）
          </p>
        </template>
      </div>
    </el-dialog>
  </div>
</template>

<style scoped>
.tab-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tab-buttons :deep(.el-button + .el-button) {
  margin-left: 0;
}

.ap-list {
  gap: 8px;
}

.deleted {
  height: 20px;
  margin-left: 8px;
  font-size: 11px;
}

.ap-actions {
  display: flex;
  flex: none;
  align-items: center;
}
.ap-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgb(95 106 142 / 16%);
}

.decision-input {
  margin-top: 14px;
}

.decision-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 10px;
}

.deleted-note {
  margin-left: 8px;
  font-size: 12px;
  color: var(--gx-coral);
}

.readonly-hint {
  margin: 14px 0 0;
  font-size: 13px;
  color: var(--gx-ink-3);
}

.decided-at {
  font-size: 12px;
  color: var(--gx-ink-3);
}
</style>
