<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { Users } from '@lucide/vue'
import { teamsApi } from '@/api'
import type { AssignableRole, CreatedTeam, MyTeamItem, TeamMemberItem } from '@/api/teams'
import UserLink from '@/components/glass/UserLink.vue'
import EmptyState from '@/shell/EmptyState.vue'
import PageHead from '@/shell/PageHead.vue'
import { refreshScope, useSyncedScope } from '@/shell/useScope'

/** 我的课题组列表与当前选中组 */
const teams = ref<MyTeamItem[]>([])
const currentTeamId = ref('')
const currentTeam = computed(() => teams.value.find((team) => team.id === currentTeamId.value))
/** 是否组长：控制角色修改、转让组长与移除成员入口的显隐 */
const isOwner = computed(() => currentTeam.value?.role === 'owner')
// 当前课题组跟地址栏的 ?teamId= 同步：侧栏入口、页面头胶囊、深链都指向同一个组
useSyncedScope('team', currentTeamId, handleTeamChange)

/** 成员表格状态（组规模小，固定每页 50，翻页仍走分页接口） */
const members = ref<TeamMemberItem[]>([])
const total = ref(0)
const page = ref(1)
const size = ref(50)
const loading = ref(false)
const leaveLoading = ref(false)
const actionUserId = ref('')

/** 仅剩组长本人时，退出会一并解散该课题组 */
const isSoleOwner = computed(() => isOwner.value && !loading.value && total.value <= 1)

async function loadTeams(): Promise<void> {
  teams.value = await teamsApi.fetchMyTeams()
  // 侧栏的课题组列表与本页同一份名单
  refreshScope()
  if (!teams.value.some((team) => team.id === currentTeamId.value)) {
    currentTeamId.value = teams.value[0]?.id ?? ''
    page.value = 1
  }
  if (currentTeamId.value) {
    await loadMembers()
  } else {
    members.value = []
    total.value = 0
  }
}

async function loadMembers(): Promise<void> {
  if (!currentTeamId.value) return
  loading.value = true
  try {
    const result = await teamsApi.fetchTeamMembers(currentTeamId.value, {
      page: page.value,
      size: size.value
    })
    members.value = result.list
    total.value = result.total
  } finally {
    loading.value = false
  }
}

function handleTeamChange(): void {
  page.value = 1
  void loadMembers()
}

function handlePageChange(next: number): void {
  page.value = next
  void loadMembers()
}

/** 角色中文名（表格展示用；owner 不可修改） */
const ROLE_LABELS: Record<string, string> = {
  owner: '组长',
  admin: '管理员',
  member: '成员'
}

async function handleRoleChange(row: TeamMemberItem, role: AssignableRole): Promise<void> {
  if (!currentTeamId.value) return
  try {
    await teamsApi.updateMemberRole(currentTeamId.value, row.userId, role)
    row.role = role
    ElMessage.success(`已将「${row.nickname || row.username}」设为${ROLE_LABELS[role]}`)
  } catch {
    // 失败提示由拦截器统一处理；回拉列表还原下拉状态
    await loadMembers()
  }
}

// ---------------------------------------------------------------- 退出 / 转让 / 移除

async function handleLeave(): Promise<void> {
  if (!currentTeam.value || !currentTeamId.value) return
  if (isOwner.value && total.value > 1) {
    ElMessage.warning('您是当前课题组组长，请先在下方成员列表中将组长转让给其他成员后再退出')
    return
  }

  const teamName = currentTeam.value.name
  const confirmText = isSoleOwner.value
    ? `当前课题组「${teamName}」仅剩您一名成员，退出后将自动解散该课题组且原邀请码失效，确定继续吗？`
    : `确定要退出课题组「${teamName}」吗？退出后将无法访问该组下的项目与协作内容，历史记录会保留，日后仍可凭邀请码重新加入。`
  const confirmTitle = isSoleOwner.value ? '退出并解散课题组' : '退出课题组'

  try {
    await ElMessageBox.confirm(confirmText, confirmTitle, {
      type: 'warning',
      confirmButtonText: isSoleOwner.value ? '确认解散并退出' : '确认退出',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }

  leaveLoading.value = true
  try {
    const result = await teamsApi.leaveTeam(currentTeamId.value)
    ElMessage.success(result.dissolved ? '已退出并解散课题组' : '已退出课题组')
    await loadTeams()
  } catch {
    // 失败提示由拦截器统一处理
  } finally {
    leaveLoading.value = false
  }
}

async function handleTransferOwner(row: TeamMemberItem): Promise<void> {
  if (!currentTeamId.value) return
  const displayName = row.nickname || row.username
  try {
    await ElMessageBox.confirm(
      `确定将「${displayName}」设为新组长吗？转让后您的角色将变为管理员。`,
      '转让组长',
      {
        type: 'warning',
        confirmButtonText: '确认转让',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return
  }

  actionUserId.value = row.userId
  try {
    await teamsApi.transferTeamOwner(currentTeamId.value, row.userId)
    ElMessage.success(`已将组长转让给「${displayName}」`)
    await loadTeams()
  } catch {
    // 失败提示由拦截器统一处理
  } finally {
    actionUserId.value = ''
  }
}

async function handleRemoveMember(row: TeamMemberItem): Promise<void> {
  if (!currentTeamId.value) return
  const displayName = row.nickname || row.username
  try {
    await ElMessageBox.confirm(
      `确定将「${displayName}」移出当前课题组吗？其历史记录将保留，日后可凭邀请码重新加入。`,
      '移除成员',
      {
        type: 'warning',
        confirmButtonText: '确认移除',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return
  }

  actionUserId.value = row.userId
  try {
    await teamsApi.removeTeamMember(currentTeamId.value, row.userId)
    ElMessage.success(`已将「${displayName}」移出课题组`)
    if (members.value.length <= 1 && page.value > 1) {
      page.value -= 1
    }
    await loadMembers()
  } catch {
    // 失败提示由拦截器统一处理
  } finally {
    actionUserId.value = ''
  }
}

// ---------------------------------------------------------------- 建组

const createVisible = ref(false)
const createLoading = ref(false)
const createFormRef = ref<FormInstance>()
const createForm = reactive({ name: '', description: '' })
const createRules: FormRules = {
  name: [
    { required: true, message: '请输入课题组名称', trigger: 'blur' },
    { max: 100, message: '名称最长 100 个字符', trigger: 'blur' }
  ]
}

/** 建组成功后展示邀请码的结果弹窗（之后可在成员管理页通过「查看邀请码」重新查看） */
const createdTeam = ref<CreatedTeam | null>(null)

async function handleCreate(): Promise<void> {
  if (!createFormRef.value) return
  const valid = await createFormRef.value.validate().catch(() => false)
  if (!valid) return
  createLoading.value = true
  try {
    createdTeam.value = await teamsApi.createTeam({
      name: createForm.name,
      description: createForm.description || undefined
    })
    createVisible.value = false
    createForm.name = ''
    createForm.description = ''
    await loadTeams()
    currentTeamId.value = createdTeam.value.id
    await loadMembers()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    createLoading.value = false
  }
}

async function copyInviteCode(code: string): Promise<void> {
  if (!code) return
  await navigator.clipboard.writeText(code)
  ElMessage.success('邀请码已复制')
}

// ---------------------------------------------------------------- 查看邀请码

/** 组长随时重看邀请码（Issue #92） */
const inviteCodeVisible = ref(false)
const inviteCodeLoading = ref(false)
const inviteCode = ref('')

async function handleViewInviteCode(): Promise<void> {
  if (!currentTeamId.value) return
  inviteCodeLoading.value = true
  try {
    const result = await teamsApi.fetchTeamInviteCode(currentTeamId.value)
    inviteCode.value = result.inviteCode
    inviteCodeVisible.value = true
  } catch {
    // 提示由拦截器统一处理
  } finally {
    inviteCodeLoading.value = false
  }
}

// ---------------------------------------------------------------- 入组

const joinVisible = ref(false)
const joinLoading = ref(false)
const joinFormRef = ref<FormInstance>()
const joinForm = reactive({ inviteCode: '' })
const joinRules: FormRules = {
  inviteCode: [
    { required: true, message: '请输入邀请码', trigger: 'blur' },
    {
      pattern: /^[A-HJKMNP-Z2-9]{8}$/,
      message: '邀请码为 8 位，不含易混淆的 I/L/O/0/1',
      trigger: 'blur'
    }
  ]
}

async function handleJoin(): Promise<void> {
  if (!joinFormRef.value) return
  const valid = await joinFormRef.value.validate().catch(() => false)
  if (!valid) return
  joinLoading.value = true
  try {
    const team = await teamsApi.joinTeam(joinForm.inviteCode.trim().toUpperCase())
    joinVisible.value = false
    joinForm.inviteCode = ''
    ElMessage.success(`已加入「${team.name}」`)
    await loadTeams()
    currentTeamId.value = team.id
    await loadMembers()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    joinLoading.value = false
  }
}

onMounted(() => {
  void loadTeams()
})
</script>

<template>
  <div class="pg">
    <PageHead>
      <template #actions>
        <el-button v-if="teams.length > 0" type="primary" @click="createVisible = true">
          创建课题组
        </el-button>
      </template>
    </PageHead>

    <div v-if="teams.length > 0" class="pg-toolbar">
      <span v-if="currentTeam" class="meta gx-num">入组时间 {{ currentTeam.joinedAt }}</span>
      <span class="pg-spacer"></span>
      <el-button link @click="joinVisible = true">凭邀请码入组</el-button>
      <el-button
        v-if="isOwner"
        link
        type="primary"
        :loading="inviteCodeLoading"
        @click="handleViewInviteCode"
      >
        查看邀请码
      </el-button>
      <el-button
        v-if="currentTeam"
        link
        type="danger"
        :loading="leaveLoading"
        :disabled="loading"
        @click="handleLeave"
      >
        {{ isSoleOwner ? '退出并解散' : '退出课题组' }}
      </el-button>
    </div>

    <section v-if="teams.length === 0" class="panel gx-panel">
      <EmptyState :icon="Users" tint="violet" title="还没有加入课题组">
        <el-button @click="joinVisible = true">凭邀请码入组</el-button>
        <el-button type="primary" @click="createVisible = true">创建课题组</el-button>
      </EmptyState>
    </section>

    <section v-else class="panel gx-panel">
      <div v-if="loading && members.length === 0" class="pg-skeleton" aria-label="正在加载成员">
        <i v-for="n in 4" :key="n"></i>
      </div>
      <el-table v-else :data="members">
        <el-table-column label="成员" min-width="220">
          <template #default="{ row }">
            <span class="member">
              <UserLink
                :id="row.userId"
                :name="row.nickname || row.username"
                :avatar="row.avatar"
                :size="26"
              >
                <b>{{ row.nickname || row.username }}</b>
              </UserLink>
              <em>@{{ row.username }}</em>
            </span>
          </template>
        </el-table-column>
        <el-table-column prop="email" label="邮箱" min-width="180" />
        <el-table-column label="角色" width="150">
          <template #default="{ row }">
            <span v-if="row.role === 'owner'" class="gx-chip gx-chip--amber">组长</span>
            <el-select
              v-else-if="isOwner"
              :model-value="row.role"
              class="role-select"
              size="small"
              @change="(role: AssignableRole) => handleRoleChange(row, role)"
            >
              <el-option label="管理员" value="admin" />
              <el-option label="成员" value="member" />
            </el-select>
            <span v-else class="gx-chip gx-chip--neutral">
              {{ ROLE_LABELS[row.role] ?? row.role }}
            </span>
          </template>
        </el-table-column>
        <el-table-column prop="joinedAt" label="加入时间" width="180" />
        <el-table-column v-if="isOwner" label="操作" width="160">
          <template #default="{ row }">
            <template v-if="row.role !== 'owner'">
              <el-button
                link
                type="primary"
                size="small"
                :loading="actionUserId === row.userId"
                @click="handleTransferOwner(row)"
              >
                设为组长
              </el-button>
              <el-button
                link
                type="danger"
                size="small"
                :loading="actionUserId === row.userId"
                @click="handleRemoveMember(row)"
              >
                移除
              </el-button>
            </template>
            <span v-else class="self-hint">—</span>
          </template>
        </el-table-column>
      </el-table>

      <div v-if="total > size" class="pager">
        <el-pagination
          layout="total, prev, pager, next"
          :total="total"
          :page-size="size"
          :current-page="page"
          @current-change="handlePageChange"
        />
      </div>
    </section>

    <!-- 建组 -->
    <el-dialog v-model="createVisible" title="创建课题组" width="460px">
      <el-form ref="createFormRef" :model="createForm" :rules="createRules" label-width="90px">
        <el-form-item label="名称" prop="name">
          <el-input v-model="createForm.name" maxlength="100" placeholder="如：智能感知课题组" />
        </el-form-item>
        <el-form-item label="简介" prop="description">
          <el-input
            v-model="createForm.description"
            type="textarea"
            :rows="3"
            maxlength="500"
            placeholder="选填"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createVisible = false">取消</el-button>
        <el-button type="primary" :loading="createLoading" @click="handleCreate">创建</el-button>
      </template>
    </el-dialog>

    <!-- 建组成功：邀请码（之后可在成员管理页重新查看） -->
    <el-dialog
      :model-value="createdTeam !== null"
      title="课题组已创建"
      width="460px"
      @close="createdTeam = null"
    >
      <template v-if="createdTeam">
        <p class="invite-tip">邀请码如下，请复制后发给组员（之后可随时在成员管理页重新查看）：</p>
        <div class="invite-code" @click="copyInviteCode(createdTeam.inviteCode)">
          {{ createdTeam.inviteCode }}
        </div>
        <p class="invite-hint">点击邀请码即可复制</p>
      </template>
      <template #footer>
        <el-button type="primary" @click="createdTeam = null">我已保存</el-button>
      </template>
    </el-dialog>

    <!-- 查看邀请码：组长随时重看（Issue #92） -->
    <el-dialog v-model="inviteCodeVisible" title="课题组邀请码" width="460px">
      <template v-if="inviteCode">
        <p class="invite-tip">把邀请码发给组员，凭此加入「{{ currentTeam?.name }}」：</p>
        <div class="invite-code" @click="copyInviteCode(inviteCode)">{{ inviteCode }}</div>
        <p class="invite-hint">点击邀请码即可复制</p>
      </template>
      <template #footer>
        <el-button type="primary" @click="inviteCodeVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <!-- 入组 -->
    <el-dialog v-model="joinVisible" title="凭邀请码入组" width="460px">
      <el-form
        ref="joinFormRef"
        :model="joinForm"
        :rules="joinRules"
        label-width="90px"
        @submit.prevent
      >
        <el-form-item label="邀请码" prop="inviteCode">
          <el-input
            v-model="joinForm.inviteCode"
            maxlength="8"
            placeholder="8 位，如 A3BK7QXR"
            style="text-transform: uppercase"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="joinVisible = false">取消</el-button>
        <el-button type="primary" :loading="joinLoading" @click="handleJoin">加入</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.meta {
  font-size: 13px;
  color: var(--gx-ink-3);
}
.pg-toolbar :deep(.el-button + .el-button) {
  margin-left: 0;
}
.member {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.member b {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--gx-ink);
}
.member em {
  overflow: hidden;
  font-style: normal;
  font-size: 12px;
  color: var(--gx-ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.role-select {
  width: 104px;
}
.self-hint {
  color: var(--gx-ink-4);
}
.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgb(95 106 142 / 16%);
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
</style>
