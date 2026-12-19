<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Users } from '@lucide/vue'
import { communityApi } from '@/api'
import type { ApplicationItem, ApplicationStatus, CommunityPostItem } from '@/api/community'
import { displayNickname } from '@/utils/display'
import EmptyState from '@/shell/EmptyState.vue'

/**
 * 申请管理面板（卡 E-2，线②）：发帖人在帖子详情的「申请管理」页签里处理申请。
 * 通过 / 拒绝都不可逆，操作前二次确认；首次通过时后端会自动建组并返回邀请码（组长之后可在成员管理页重看）。
 * 处理完的申请以 160ms 进出动画就地离开列表。
 */
const props = defineProps<{ post: CommunityPostItem }>()
const router = useRouter()
/** 帖子的进度 / 状态 / 待处理数可能变化，请父级重新拉取详情 */
const emit = defineEmits<{ changed: [] }>()

/** 申请状态中文名（枚举与后端 APPLICATION_STATUSES 对齐，不得自造） */
const STATUS_LABELS: Record<ApplicationStatus, string> = {
  pending: '待处理',
  approved: '已通过',
  rejected: '已拒绝'
}
const TABS: ApplicationStatus[] = ['pending', 'approved', 'rejected']

const status = ref<ApplicationStatus>('pending')
const list = ref<ApplicationItem[]>([])
const total = ref(0)
const page = ref(1)
const size = ref(10)
const loading = ref(false)
/** 正在处理中的申请 id：防止同一行被重复点击 */
const busyId = ref('')

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await communityApi.fetchPostApplications(props.post.id, {
      status: status.value,
      page: page.value,
      size: size.value
    })
    list.value = result.list
    total.value = result.total
  } catch {
    // 提示由拦截器统一处理
  } finally {
    loading.value = false
  }
}

// 切换状态页签回到第一页；从通知跳到另一篇帖子的详情时（同一组件实例）重新加载
watch([status, () => props.post.id], () => {
  page.value = 1
  void load()
})

function handlePageChange(next: number): void {
  page.value = next
  void load()
}

// ---------------------------------------------------------------- 通过 / 拒绝

/** 首次通过时后端自动建组：邀请码随本次响应返回，弹窗提示组长之后可在成员管理页重看 */
const createdTeamVisible = ref(false)
const inviteCode = ref('')
const teamName = ref('')

async function handleApprove(row: ApplicationItem): Promise<void> {
  const applicant = displayNickname(row.applicant.nickname)
  const confirmed = await ElMessageBox.confirm(
    props.post.team
      ? `通过后「${applicant}」将加入课题组「${props.post.team.name}」。确定通过？`
      : `这是第一个被通过的申请：系统会自动创建课题组「${props.post.title}」（你为组长），并让「${applicant}」加入。确定通过？`,
    '通过申请',
    { type: 'warning', confirmButtonText: '通过', cancelButtonText: '取消' }
  ).catch(() => false)
  if (!confirmed) return
  busyId.value = row.id
  try {
    const result = await communityApi.approveApplication(row.id)
    if (result.inviteCode) {
      inviteCode.value = result.inviteCode
      teamName.value = result.post.team?.name ?? props.post.title
      createdTeamVisible.value = true
    }
    ElMessage.success(`已通过「${applicant}」的申请`)
    emit('changed')
    await load()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    busyId.value = ''
  }
}

async function handleReject(row: ApplicationItem): Promise<void> {
  const applicant = displayNickname(row.applicant.nickname)
  const confirmed = await ElMessageBox.confirm(
    `拒绝后「${applicant}」不能再次申请本帖，且无法撤销。确定拒绝？`,
    '拒绝申请',
    { type: 'warning', confirmButtonText: '拒绝', cancelButtonText: '取消' }
  ).catch(() => false)
  if (!confirmed) return
  busyId.value = row.id
  try {
    await communityApi.rejectApplication(row.id)
    ElMessage.success(`已拒绝「${applicant}」的申请`)
    emit('changed')
    await load()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    busyId.value = ''
  }
}

// ---------------------------------------------------------------- 查看申请人主页

/** 点击申请人头像 / 昵称进入个人主页（可见性由个人主页既有后端守卫决定） */
function openProfile(applicant: { id?: string }): void {
  if (!applicant?.id) return
  void router.push({ path: `/profile/${applicant.id}` })
}

async function copyInviteCode(): Promise<void> {
  await navigator.clipboard.writeText(inviteCode.value)
  ElMessage.success('邀请码已复制')
}

onMounted(() => {
  void load()
})
</script>

<template>
  <section class="panel gx-panel">
    <div class="panel-head">
      <div class="status-tabs">
        <button
          v-for="key in TABS"
          :key="key"
          type="button"
          class="tab-chip"
          :class="{ 'is-on': status === key }"
          @click="status = key"
        >
          {{ STATUS_LABELS[key] }}
          <span v-if="key === 'pending' && post.pendingCount > 0" class="tab-count gx-num">
            {{ post.pendingCount }}
          </span>
        </button>
      </div>
      <span class="capacity">
        名额
        <b class="gx-num">{{ post.recruitedCount }} / {{ post.recruitTotal }}</b>
      </span>
    </div>

    <!-- 加载：骨架条，不转圈 -->
    <div v-if="loading && list.length === 0" class="pg-skeleton" aria-label="正在加载申请">
      <i></i>
      <i></i>
      <i></i>
      <i></i>
    </div>
    <EmptyState
      v-else-if="list.length === 0"
      :icon="Users"
      tint="violet"
      :title="`暂无${STATUS_LABELS[status]}的申请`"
    />
    <!-- 处理完的申请从列表里就地离开（160ms） -->
    <TransitionGroup v-else name="list" tag="ul" class="app-list">
      <li v-for="row in list" :key="row.id" class="app-row">
        <div
          class="applicant"
          role="link"
          tabindex="0"
          :title="`查看 ${displayNickname(row.applicant.nickname)} 的个人主页`"
          @click="openProfile(row.applicant)"
          @keydown.enter="openProfile(row.applicant)"
        >
          <el-avatar :size="30" :src="row.applicant.avatar">
            {{ displayNickname(row.applicant.nickname).charAt(0) }}
          </el-avatar>
          <span class="applicant-id">
            <b class="applicant-name">{{ displayNickname(row.applicant.nickname) }}</b>
            <span class="applicant-more">查看主页</span>
          </span>
        </div>
        <div class="app-note" :title="row.note || undefined">
          <span v-if="row.note">{{ row.note }}</span>
          <span v-else class="muted">（未填写）</span>
        </div>
        <em class="app-time">{{ row.createdAt }}</em>
        <div class="app-ops">
          <template v-if="row.status === 'pending'">
            <!-- 帖子满员时这里不禁用：申请人若已在课题组里，后端照常通过且不占名额；
                 不在组里的由后端返回 409「帖子已满员，无法再通过申请」 -->
            <el-button link type="primary" :loading="busyId === row.id" @click="handleApprove(row)">
              通过
            </el-button>
            <el-button link type="danger" :disabled="busyId !== ''" @click="handleReject(row)">
              拒绝
            </el-button>
          </template>
          <span v-else-if="row.handledAt" class="muted">
            {{ row.handledAt }} {{ STATUS_LABELS[row.status as ApplicationStatus] }}
          </span>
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

    <!-- 首次通过：课题组已自动创建，邀请码随响应返回（之后可在成员管理页重看，与建组后的展示同口径） -->
    <el-dialog
      :model-value="createdTeamVisible"
      title="课题组已自动创建"
      width="460px"
      @close="createdTeamVisible = false"
    >
      <p class="invite-tip">
        课题组「
        <b>{{ teamName }}</b>
        」已创建，你是组长。邀请码如下，请复制后发给组员，
        <b>之后可随时在成员管理页重新查看</b>
        ：
      </p>
      <div class="invite-code" @click="copyInviteCode">{{ inviteCode }}</div>
      <p class="invite-hint">点击邀请码即可复制</p>
      <template #footer>
        <el-button type="primary" @click="createdTeamVisible = false">我已保存</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.panel-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.status-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.capacity {
  flex: none;
  margin-left: auto;
  font-size: 13px;
  color: var(--gx-ink-3);
}

/* 状态页签胶囊 */
.tab-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: rgb(255 255 255 / 50%);
  box-shadow:
    0 1px 0 rgb(255 255 255 / 90%) inset,
    0 0 0 1px rgb(255 255 255 / 70%);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  color: var(--gx-ink-3);
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 160ms ease,
    box-shadow 160ms ease,
    color 160ms ease;
}
.tab-chip:hover {
  background: rgb(255 255 255 / 72%);
  color: var(--gx-ink);
}
.tab-chip.is-on {
  background: rgb(37 99 235 / 12%);
  box-shadow: inset 0 0 0 1.5px var(--gx-cobalt);
  color: var(--gx-cobalt-deep);
}
.tab-count {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--gx-coral);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
  color: #fff;
}

/* 申请行：面板里的一排发丝行；处理完的申请以 160ms 就地离开 */
.app-list {
  position: relative;
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.app-row {
  display: grid;
  grid-template-columns: minmax(150px, auto) minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 9px 12px;
  border-radius: 12px;
  background: rgb(255 255 255 / 40%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 74%);
}

.applicant {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  cursor: pointer;
}
.applicant-id {
  display: grid;
  min-width: 0;
  line-height: 1.3;
}
.applicant-name {
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.applicant-more {
  font-size: 11.5px;
  color: var(--gx-ink-4);
}
.applicant:hover .applicant-name,
.applicant:hover .applicant-more,
.applicant:focus-visible .applicant-name,
.applicant:focus-visible .applicant-more {
  color: var(--gx-indigo);
  text-decoration: underline;
}

.app-note {
  overflow: hidden;
  font-size: 13px;
  color: var(--gx-ink-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-time {
  flex: none;
  font-style: normal;
  font-size: 12px;
  color: var(--gx-ink-3);
  white-space: nowrap;
}
.app-ops {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

.muted {
  font-size: 12px;
  color: var(--gx-ink-3);
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}

.invite-tip {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--gx-ink-2);
}
/* 邀请码：面板里的一块浅色区，不是卡片套卡片 */
.invite-code {
  padding: 14px;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: 6px;
  text-align: center;
  color: var(--gx-ink);
  cursor: pointer;
  user-select: all;
  background: rgb(37 99 235 / 8%);
  border-radius: var(--gx-r-sm);
}
.invite-hint {
  margin: 8px 0 0;
  font-size: 12px;
  text-align: center;
  color: var(--gx-ink-3);
}

@media (max-width: 720px) {
  .app-row {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .app-note {
    grid-column: 1 / -1;
    grid-row: 2;
    white-space: normal;
  }
}
</style>
