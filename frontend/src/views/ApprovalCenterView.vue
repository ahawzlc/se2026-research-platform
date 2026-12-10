<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { approvalsApi } from '@/api'
import type { ApprovalItem, ApprovalStatus, ApprovalType } from '@/api/approvals'

/** 审批类型中文名（与后端 APPROVAL_TYPES 对齐） */
const TYPE_LABEL: Record<ApprovalType, string> = {
  project_founding: '立项审批',
  achievement_report: '上报审批'
}

/** 审批状态徽标 */
const STATUS_META: Record<
  ApprovalStatus,
  { label: string; tag: 'warning' | 'success' | 'danger' }
> = {
  pending: { label: '待审批', tag: 'warning' },
  approved: { label: '已通过', tag: 'success' },
  rejected: { label: '已驳回', tag: 'danger' }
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
    list.value = result.list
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
  <el-card shadow="never">
    <template #header>
      <div class="toolbar">
        <div class="tab-buttons">
          <el-button
            v-for="tab in TABS"
            :key="tab.key"
            :type="activeTab === tab.key ? 'primary' : ''"
            @click="handleTabChange(tab.key)"
          >
            {{ tab.label }}
          </el-button>
        </div>
        <span class="toolbar-hint">
          {{ activeTab === 'inbox' ? '指定给你审批、且尚未处理的单子' : '' }}
          {{ activeTab === 'outbox' ? '你提交的全部审批单（含被驳回的历史）' : '' }}
          {{ activeTab === 'done' ? '你经手处理过的已通过与已驳回' : '' }}
        </span>
      </div>
    </template>

    <el-table v-loading="loading" :data="list">
      <el-table-column label="类型" width="110">
        <template #default="{ row }">
          <el-tag size="small" type="info">
            {{ TYPE_LABEL[row.type as ApprovalType] ?? row.type }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="审批对象" min-width="220">
        <template #default="{ row }">
          <span class="ref-title">{{ row.ref.title || '（对象已删除）' }}</span>
          <el-tag v-if="row.ref.deleted" size="small" type="danger" class="deleted-tag">
            已删除
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="课题组" min-width="140" prop="team.name" />
      <el-table-column label="申请人 → 审批人" min-width="180">
        <template #default="{ row }">
          <span>{{ row.applicant.nickname || row.applicant.id }}</span>
          <span class="arrow">→</span>
          <span>{{ row.approver.nickname || row.approver.id }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="STATUS_META[row.status as ApprovalStatus]?.tag">
            {{ STATUS_META[row.status as ApprovalStatus]?.label ?? row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="createdAt" label="发起时间" width="170" />
      <el-table-column label="操作" width="90" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail(row.id)">详情</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-empty
      v-if="list.length === 0 && !loading"
      description="这里还没有审批单"
      :image-size="80"
    />

    <div class="pager">
      <el-pagination
        layout="total, prev, pager, next"
        :total="total"
        :page-size="size"
        :current-page="page"
        @current-change="handlePageChange"
      />
    </div>

    <!-- 审批单详情：通过（意见选填）/ 驳回（理由必填） -->
    <el-dialog v-model="detailVisible" title="审批单详情" width="560px" top="8vh">
      <div v-loading="detailLoading">
        <template v-if="detail">
          <el-descriptions :column="2" border>
            <el-descriptions-item label="类型">{{ TYPE_LABEL[detail.type] }}</el-descriptions-item>
            <el-descriptions-item label="状态">
              <el-tag size="small" :type="STATUS_META[detail.status]?.tag">
                {{ STATUS_META[detail.status]?.label }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="审批对象" :span="2">
              {{ detail.ref.title || '（对象已删除）' }}
              <el-tag v-if="detail.ref.deleted" size="small" type="danger" class="deleted-tag">
                对象已删除，不能再审批
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="课题组">{{ detail.team.name }}</el-descriptions-item>
            <el-descriptions-item label="发起时间">{{ detail.createdAt }}</el-descriptions-item>
            <el-descriptions-item label="申请人">
              {{ detail.applicant.nickname || detail.applicant.id }}
            </el-descriptions-item>
            <el-descriptions-item label="审批人">
              {{ detail.approver.nickname || detail.approver.id }}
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
  </el-card>
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.tab-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tab-buttons :deep(.el-button) {
  margin-left: 0;
  border-radius: var(--app-radius-pill);
}

.toolbar-hint {
  font-size: 13px;
  color: var(--app-text-muted);
}

.ref-title {
  font-weight: 500;
  color: var(--app-text);
}

.deleted-tag {
  margin-left: 6px;
}

.arrow {
  margin: 0 4px;
  color: var(--app-text-muted);
}

.pager {
  margin-top: 18px;
  padding-top: 12px;
  border-top: 1px solid var(--app-border);
  display: flex;
  justify-content: flex-end;
}

.decision-input {
  margin-top: 14px;
}

.decision-actions {
  margin-top: 10px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.readonly-hint {
  margin: 14px 0 0;
  font-size: 13px;
  color: #909399;
}

.decided-at {
  color: #909399;
  font-size: 12px;
}
</style>
