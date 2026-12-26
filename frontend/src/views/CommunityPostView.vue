<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowLeft, Handshake } from '@lucide/vue'
import { communityApi } from '@/api'
import type { ApplicationStatus, CommunityPostItem, PostStatus } from '@/api/community'
import { displayNickname } from '@/utils/display'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import UserLink from '@/components/glass/UserLink.vue'
import EmptyState from '@/shell/EmptyState.vue'
import PageHead from '@/shell/PageHead.vue'
import PostFormDialog from '@/components/community/PostFormDialog.vue'
import ApplicationsPanel from '@/components/community/ApplicationsPanel.vue'

/**
 * 招募帖详情（卡 E-1 / E-2，线②）：全站登录用户可见。
 * 发帖人在此管理帖子（编辑 / 停止招募 / 删除）并处理申请；其他人可以「申请加入」与「私信 TA」。
 * 页签（帖子内容 / 申请管理）随 URL 保存，铃铛的「有人申请」通知可直达申请管理。
 */

/** 状态中文名与玻璃胶囊配色（与广场页同一口径） */
const STATUS_META: Record<PostStatus, { label: string; chip: string }> = {
  recruiting: { label: '招募中', chip: 'gx-chip--teal' },
  full: { label: '已满员', chip: 'gx-chip--amber' },
  closed: { label: '已停止', chip: 'gx-chip--neutral' }
}

/** 申请状态文案：按钮置灰时说明当前进度 */
const MY_APPLICATION_LABELS: Record<ApplicationStatus, string> = {
  pending: '已申请 · 待处理',
  approved: '已通过 · 已入组',
  rejected: '已被拒绝'
}

/** 发帖人可见的页签 */
type PageTab = 'detail' | 'applications'
const APPLICATIONS_TAB = 'applications'

const route = useRoute()
const router = useRouter()

const post = ref<CommunityPostItem | null>(null)
const loading = ref(false)
const notFound = ref(false)
const activeTab = ref<PageTab>(route.query.tab === APPLICATIONS_TAB ? APPLICATIONS_TAB : 'detail')

const postId = computed(() => String(route.params.id ?? ''))
const percent = computed(() => {
  if (!post.value || post.value.recruitTotal <= 0) return 0
  return Math.round((post.value.recruitedCount / post.value.recruitTotal) * 100)
})

/** 只有「招募中、且我还没申请过」的他人帖子可以申请 */
const canApply = computed(
  () =>
    post.value !== null && post.value.status === 'recruiting' && post.value.myApplication === null
)

/** 「申请加入」按钮文案：已有申请看申请状态，否则看帖子状态 */
const joinLabel = computed(() => {
  const current = post.value
  if (!current) return ''
  const mine = current.myApplication
  if (mine) return MY_APPLICATION_LABELS[mine.status]
  if (current.status === 'full') return '已满员'
  if (current.status === 'closed') return '已停止招募'
  return '申请加入'
})

async function load(): Promise<void> {
  loading.value = true
  notFound.value = false
  try {
    post.value = await communityApi.fetchCommunityPost(postId.value)
    // 申请管理只对发帖人开放：带 tab 参数打开他人帖子时回到详情
    if (!post.value.isAuthor && activeTab.value === APPLICATIONS_TAB) {
      syncTab('detail')
    }
  } catch {
    // 提示由拦截器统一处理；帖子不存在或已删除时展示返回入口
    post.value = null
    notFound.value = true
  } finally {
    loading.value = false
  }
}

// 同一页面内切到另一篇帖子（如从通知跳转）时重新加载
watch(postId, () => {
  void load()
})

/** 切换页签并把当前页签写回 URL；回到详情时清掉参数，默认状态就是干净的详情地址 */
function syncTab(name: string | number): void {
  activeTab.value = name === APPLICATIONS_TAB ? APPLICATIONS_TAB : 'detail'
  void router.replace({
    query: activeTab.value === APPLICATIONS_TAB ? { tab: APPLICATIONS_TAB } : {}
  })
}

function backToSquare(): void {
  // 从广场进入时原路返回可保留筛选；直接打开详情（新标签页）则回到广场
  if (window.history.state?.back) {
    router.back()
  } else {
    void router.push('/community')
  }
}

/** 「私信 TA」：跳消息页并带上对方 id，由消息页打开（或新建）与对方的私信会话（线③ E-3 入口） */
function chatWithAuthor(): void {
  if (!post.value) return
  void router.push({ path: '/messages', query: { peer: post.value.author.id } })
}

// ---------------------------------------------------------------- 发帖人：编辑 / 停止 / 删除

const editVisible = ref(false)

function handleSaved(saved: CommunityPostItem): void {
  post.value = saved
  ElMessage.success('已保存')
}

async function handleClose(): Promise<void> {
  if (!post.value) return
  const confirmed = await ElMessageBox.confirm(
    '停止后不能再接收新申请，且无法恢复；已有的申请仍可处理。确定停止招募？',
    '停止招募',
    { type: 'warning', confirmButtonText: '停止招募', cancelButtonText: '取消' }
  ).catch(() => false)
  if (!confirmed) return
  try {
    post.value = await communityApi.closeCommunityPost(post.value.id)
    ElMessage.success('已停止招募')
  } catch {
    // 提示由拦截器统一处理
  }
}

async function handleRemove(): Promise<void> {
  if (!post.value) return
  const confirmed = await ElMessageBox.confirm(
    '删除后广场与详情立即不可见；已组建的课题组不受影响。确定删除这篇帖子？',
    '删除帖子',
    { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
  ).catch(() => false)
  if (!confirmed) return
  try {
    await communityApi.deleteCommunityPost(post.value.id)
    ElMessage.success('帖子已删除')
    void router.replace('/community')
  } catch {
    // 提示由拦截器统一处理（还有待处理申请时后端返回 409 并说明条数）
  }
}

// ---------------------------------------------------------------- 其他人：申请加入

const applyVisible = ref(false)
const applyNote = ref('')
const applying = ref(false)

function openApply(): void {
  applyNote.value = ''
  applyVisible.value = true
}

async function handleApply(): Promise<void> {
  if (!post.value) return
  applying.value = true
  try {
    await communityApi.applyCommunityPost(post.value.id, {
      note: applyNote.value.trim() || undefined
    })
    applyVisible.value = false
    ElMessage.success('申请已提交，发帖人处理后会通过铃铛通知你')
    await load()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    applying.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="pg">
    <PageHead title="招募帖">
      <!-- 其他人：私信 + 申请加入；发帖人：停止招募 + 编辑 -->
      <template v-if="post" #actions>
        <template v-if="post.isAuthor">
          <el-button :disabled="post.status === 'closed'" @click="handleClose">停止招募</el-button>
          <el-button
            type="primary"
            :disabled="post.status !== 'recruiting'"
            @click="editVisible = true"
          >
            编辑
          </el-button>
        </template>
        <template v-else>
          <el-button :disabled="post.isAuthor" @click="chatWithAuthor">私信 TA</el-button>
          <el-button type="primary" :disabled="!canApply" @click="openApply">
            {{ joinLabel }}
          </el-button>
        </template>
      </template>
    </PageHead>

    <!-- 发布人一行：头像 + 昵称 + 发布时间 -->
    <div v-if="post" class="post-byline">
      <UserLink
        :id="post.author.id"
        :name="displayNickname(post.author.nickname)"
        :avatar="post.author.avatar"
        :size="24"
      >
        <AvatarFace
          :name="displayNickname(post.author.nickname)"
          :avatar="post.author.avatar"
          :size="24"
        />
        <b>{{ displayNickname(post.author.nickname) }}</b>
      </UserLink>
      <em>发布人</em>
      <em>发布于 {{ post.createdAt }}</em>
    </div>

    <div class="pg-toolbar">
      <el-button link class="back-link" @click="backToSquare">
        <ArrowLeft :size="14" />
        返回广场
      </el-button>
      <!-- 发帖人：帖子内容 / 申请管理 两个页签（胶囊式），随 URL 保存 -->
      <template v-if="post?.isAuthor">
        <span class="pg-spacer"></span>
        <button
          type="button"
          class="tab-chip"
          :class="{ 'is-on': activeTab === 'detail' }"
          @click="syncTab('detail')"
        >
          帖子内容
        </button>
        <button
          type="button"
          class="tab-chip"
          :class="{ 'is-on': activeTab === 'applications' }"
          @click="syncTab(APPLICATIONS_TAB)"
        >
          申请管理
          <span v-if="post.pendingCount > 0" class="tab-count gx-num">{{ post.pendingCount }}</span>
        </button>
      </template>
    </div>

    <!-- 帖子不存在或已被删除 -->
    <section v-if="notFound" class="panel gx-panel">
      <EmptyState :icon="Handshake" tint="coral" title="帖子不存在或已被删除">
        <el-button @click="backToSquare">返回广场</el-button>
      </EmptyState>
    </section>

    <template v-else>
      <!-- 帖子内容：标题 / 标签 / 说明 / 名额进度 -->
      <section v-show="activeTab === 'detail'" class="panel gx-panel">
        <div v-if="loading && !post" class="pg-skeleton" aria-label="正在加载招募帖">
          <i></i>
          <i></i>
          <i></i>
          <i></i>
          <i></i>
        </div>
        <template v-else-if="post">
          <div class="post-heading">
            <h2 class="post-title">{{ post.title }}</h2>
            <span class="gx-chip" :class="STATUS_META[post.status].chip">
              {{ STATUS_META[post.status].label }}
            </span>
            <span v-if="post.isAuthor" class="gx-chip gx-chip--neutral">我发布的</span>
          </div>

          <div v-if="post.tags.length > 0" class="post-tags">
            <span
              v-for="tag in post.tags"
              :key="tag.id"
              class="gx-chip"
              :class="tag.category === 'competition' ? 'gx-chip--coral' : 'gx-chip--cobalt'"
            >
              {{ tag.name }}
            </span>
          </div>

          <div class="post-progress">
            <span class="progress-text">
              已招
              <b class="gx-num">{{ post.recruitedCount }} / {{ post.recruitTotal }}</b>
              人
            </span>
            <el-progress
              :percentage="percent"
              :status="post.status === 'full' ? 'success' : undefined"
              :stroke-width="8"
            />
          </div>

          <div class="post-content">{{ post.content || '（发布人暂未填写项目说明）' }}</div>

          <div class="post-foot">
            <span v-if="post.team">已组建课题组：{{ post.team.name }}</span>
            <el-button
              v-if="post.isAuthor"
              link
              type="danger"
              size="small"
              class="remove-link"
              @click="handleRemove"
            >
              删除
            </el-button>
          </div>

          <!-- 已通过的申请人看到的状态说明（按钮置灰的原因） -->
          <p v-if="!post.isAuthor && post.myApplication?.status === 'approved'" class="join-hint">
            你已加入课题组「{{ post.team?.name }}」，可在「课题组成员」中查看
          </p>
        </template>
      </section>

      <!-- 申请管理：处理后会改变帖子进度与待处理数，组件通过 changed 通知本页重新拉取 -->
      <ApplicationsPanel
        v-if="post?.isAuthor && activeTab === 'applications'"
        :post="post"
        @changed="load"
      />
    </template>

    <PostFormDialog v-model="editVisible" :post="post" @saved="handleSaved" />

    <!-- 申请加入 -->
    <el-dialog v-model="applyVisible" title="申请加入" width="480px" :close-on-click-modal="false">
      <p v-if="post" class="apply-hint">
        向
        <UserLink :id="post.author.id" :name="displayNickname(post.author.nickname)">
          <b>{{ displayNickname(post.author.nickname) }}</b>
        </UserLink>
        说明你能贡献什么，发帖人会在「申请管理」里处理。
      </p>
      <el-input
        v-model="applyNote"
        type="textarea"
        :rows="4"
        maxlength="200"
        show-word-limit
        placeholder="如：我会前端，做过两个 Vue 项目（可不填）"
      />
      <template #footer>
        <el-button @click="applyVisible = false">取消</el-button>
        <el-button type="primary" :loading="applying" @click="handleApply">提交申请</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
/* 发布人一行：页面标题下的小字元信息 */
.post-byline {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 0 6px;
  margin-top: -10px;
}
.post-byline b {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  color: var(--gx-ink-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.post-byline em {
  flex: none;
  font-style: normal;
  font-size: 12px;
  color: var(--gx-ink-3);
}

.back-link {
  padding-left: 0;
}
.back-link :deep(svg) {
  margin-right: 4px;
}

/* 页签胶囊（仅发帖人可见） */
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

/* 帖子正文面板 */
.post-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  min-width: 0;
}
.post-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.4;
  color: var(--gx-ink);
  overflow-wrap: anywhere;
}

.post-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}
.post-tags .gx-chip {
  height: 22px;
}

.post-progress {
  margin: 14px 0 4px;
}
.progress-text {
  display: block;
  margin-bottom: 6px;
  font-size: 13px;
  color: var(--gx-ink-2);
}

.post-content {
  margin-top: 12px;
  padding: 14px 0 18px;
  border-top: 1px solid rgb(95 106 142 / 14%);
  font-size: 14px;
  line-height: 1.8;
  color: var(--gx-ink-2);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.post-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  padding-top: 12px;
  border-top: 1px solid rgb(95 106 142 / 14%);
  font-size: 12px;
  color: var(--gx-ink-3);
}
.remove-link {
  margin-left: auto;
}
.join-hint {
  margin: 10px 0 0;
  padding-top: 10px;
  border-top: 1px dashed rgb(95 106 142 / 24%);
  font-size: 12px;
  line-height: 1.6;
  color: var(--gx-ink-3);
}

.apply-hint {
  margin: 0 0 10px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--gx-ink-2);
}
</style>
