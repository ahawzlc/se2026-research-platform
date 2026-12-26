<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Handshake, Search } from '@lucide/vue'
import { communityApi } from '@/api'
import type {
  ApplicationStatus,
  CommunityPostItem,
  CommunityTag,
  PostStatus,
  TagCategory
} from '@/api/community'
import { displayNickname } from '@/utils/display'
import UserLink from '@/components/glass/UserLink.vue'
import EmptyState from '@/shell/EmptyState.vue'
import PageHead from '@/shell/PageHead.vue'
import { useScope } from '@/shell/useScope'
import PostFormDialog from '@/components/community/PostFormDialog.vue'

/**
 * 组队广场（卡 E-1 / E-2，线②）：卡片流浏览 + 标签/关键词/状态筛选 + 发布招募。
 * 卡片上标出「我在这篇帖子上的申请进度」与自己帖子的「待处理申请数」。
 * 筛选条件随 URL 保存，从帖子详情返回时筛选不丢。
 * 作用域：从课题组层的「招募」入口进入时 URL 带 ?mine=true&teamId=<id>，
 * 此时页面是该课题组的招募页——标题为「招募」并挂课题组胶囊，列表收窄到该组的帖子。
 */

/** 状态中文名与玻璃胶囊配色（枚举与后端 POST_STATUSES 对齐，不得自造） */
const STATUS_META: Record<PostStatus, { label: string; chip: string }> = {
  recruiting: { label: '招募中', chip: 'gx-chip--teal' },
  full: { label: '已满员', chip: 'gx-chip--amber' },
  closed: { label: '已停止', chip: 'gx-chip--neutral' }
}

/** 申请状态文案与胶囊配色（枚举与后端 APPLICATION_STATUSES 对齐） */
const MY_APPLICATION_META: Record<ApplicationStatus, { label: string; chip: string }> = {
  pending: { label: '已申请', chip: 'gx-chip--amber' },
  approved: { label: '已通过', chip: 'gx-chip--teal' },
  rejected: { label: '已被拒绝', chip: 'gx-chip--neutral' }
}

/** 标签类别中文名与胶囊配色（竞赛 / 课程），用于筛选与卡片展示 */
const CATEGORY_META: Record<TagCategory, { label: string; chip: string }> = {
  competition: { label: '竞赛', chip: 'gx-chip--coral' },
  course: { label: '课程', chip: 'gx-chip--cobalt' }
}

/** 卡片摘要长度（一行截断，完整说明在详情页） */
const EXCERPT_LENGTH = 80

const route = useRoute()
const router = useRouter()
const scope = useScope()

/** 课题组作用域（URL ?teamId=）：存在时页面只展示该课题组名下的招募帖 */
const teamId = computed(() => scope.teamId.value ?? '')
const teamScoped = computed(() => teamId.value !== '')

const list = ref<CommunityPostItem[]>([])
const total = ref(0)
const page = ref(1)
const size = ref(12)
const loading = ref(false)

const filters = reactive({
  tags: [] as string[],
  q: '',
  status: '' as '' | PostStatus,
  mine: false
})

const hasFilters = computed(
  () => filters.tags.length > 0 || filters.q.trim() !== '' || filters.status !== '' || filters.mine
)
/** 除「只看我的」以外的筛选（团队招募页据此区分「组里还没发」和「筛完没了」） */
const hasNarrowFilters = computed(
  () => filters.tags.length > 0 || filters.q.trim() !== '' || filters.status !== ''
)

/** 空状态文案：区分「广场还没内容」「筛选无结果」「我没发过」「本组还没发」四种情况 */
const onlyMine = computed(
  () =>
    filters.mine && filters.tags.length === 0 && filters.q.trim() === '' && filters.status === ''
)
const emptyText = computed(() => {
  if (teamScoped.value && !hasNarrowFilters.value) return '本课题组还没有发布招募'
  if (!hasFilters.value) return '还没有招募帖'
  return onlyMine.value ? '你还没有发布过招募帖' : '没有符合条件的招募帖'
})
/** 空态给哪个动作：没有内容可筛时直接给「发布招募」，筛完没结果给「清除筛选」 */
const emptyPublishable = computed(
  () =>
    (!hasFilters.value && !teamScoped.value) ||
    onlyMine.value ||
    (teamScoped.value && !hasNarrowFilters.value)
)

/** 页面标题：广场默认「组队广场」；课题组招募入口（?mine=true / ?teamId=）是「招募」 */
const pageTitle = computed(() => (teamScoped.value || filters.mine ? '招募' : '组队广场'))

const tags = ref<CommunityTag[]>([])
const groupedTags = computed(() =>
  (Object.keys(CATEGORY_META) as TagCategory[]).map((category) => ({
    category,
    label: CATEGORY_META[category].label,
    tags: tags.value.filter((tag) => tag.category === category)
  }))
)

async function loadTags(): Promise<void> {
  try {
    tags.value = await communityApi.fetchCommunityTags()
  } catch {
    // 提示由拦截器统一处理
  }
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await communityApi.fetchCommunityPosts({
      page: page.value,
      size: size.value,
      tags: filters.tags.join(',') || undefined,
      q: filters.q.trim() || undefined,
      status: filters.status || undefined,
      // 团队招募页看的是「该组名下的帖子」（不限发帖人），不带 mine；按组收窄由服务端 teamId 完成
      mine: (!teamScoped.value && filters.mine) || undefined,
      teamId: teamId.value || undefined
    })
    // 按组收窄在服务端完成（docs/01 组队广场 · 筛选）：筛选在分页之前，total 才是对的
    list.value = result.list
    total.value = result.total
  } catch {
    // 提示由拦截器统一处理
  } finally {
    loading.value = false
  }
}

/** 把筛选条件写回 URL；只保留有值的项，默认状态就是干净的 /community（团队作用域参数原样带回） */
function syncQuery(): void {
  void router.replace({
    query: {
      ...(teamId.value ? { teamId: teamId.value } : {}),
      ...(filters.tags.length > 0 ? { tags: filters.tags.join(',') } : {}),
      ...(filters.q.trim() ? { q: filters.q.trim() } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.mine ? { mine: 'true' } : {})
    }
  })
}

function isPostStatus(value: unknown): value is PostStatus {
  return value === 'recruiting' || value === 'full' || value === 'closed'
}

/** 从 URL 还原筛选条件（详情页返回、或带参进入时生效） */
function readQuery(): void {
  const query = route.query
  filters.tags = typeof query.tags === 'string' ? query.tags.split(',').filter(Boolean) : []
  filters.q = typeof query.q === 'string' ? query.q : ''
  filters.status = isPostStatus(query.status) ? query.status : ''
  filters.mine = query.mine === 'true'
}

/**
 * 地址栏换了课题组（面包屑切换、侧栏里另一个课题组的「招募」入口）：页面实例被复用，
 * 筛选条件按新地址还原后重拉；进页面那一次由 onMounted 加载。
 */
watch(teamId, (_id, previous) => {
  if (previous === undefined) return
  readQuery()
  page.value = 1
  void load()
})

function toggleTag(tagId: string): void {
  const index = filters.tags.indexOf(tagId)
  if (index >= 0) filters.tags.splice(index, 1)
  else filters.tags.push(tagId)
  applyFilters()
}

function applyFilters(): void {
  page.value = 1
  syncQuery()
  void load()
}

function resetFilters(): void {
  filters.tags = []
  filters.q = ''
  filters.status = ''
  filters.mine = false
  applyFilters()
}

function handlePageChange(next: number): void {
  page.value = next
  void load()
}

function openPost(post: CommunityPostItem): void {
  void router.push(`/community/${post.id}`)
}

/** 发布成功后直接进入新帖详情 */
function handleSaved(post: CommunityPostItem): void {
  openPost(post)
}

function excerpt(post: CommunityPostItem): string {
  const text = post.content.replace(/\s+/g, ' ').trim()
  return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH)}…` : text
}

const publishVisible = ref(false)

onMounted(() => {
  readQuery()
  void loadTags()
  void load()
})
</script>

<template>
  <div class="pg">
    <PageHead :title="pageTitle">
      <template #actions>
        <el-button type="primary" @click="publishVisible = true">发布招募</el-button>
      </template>
    </PageHead>

    <div class="pg-toolbar">
      <template v-for="group in groupedTags" :key="group.category">
        <span class="tl-label">{{ group.label }}</span>
        <button
          v-for="tag in group.tags"
          :key="tag.id"
          type="button"
          class="tag-chip"
          :class="{ 'is-on': filters.tags.includes(tag.id) }"
          @click="toggleTag(tag.id)"
        >
          {{ tag.name }}
        </button>
      </template>
      <div class="toolbar-right">
        <el-checkbox v-if="!teamScoped" v-model="filters.mine" @change="applyFilters">
          只看我的发布
        </el-checkbox>
        <el-select
          v-model="filters.status"
          placeholder="全部状态"
          clearable
          class="filter-status"
          @change="applyFilters"
        >
          <el-option
            v-for="(meta, key) in STATUS_META"
            :key="key"
            :label="meta.label"
            :value="key"
          />
        </el-select>
        <el-button v-if="hasFilters" link @click="resetFilters">重置</el-button>
        <el-input
          v-model="filters.q"
          placeholder="搜索标题或正文"
          clearable
          class="pg-search"
          @keyup.enter="applyFilters"
          @clear="applyFilters"
        >
          <template #prefix><Search :size="14" /></template>
        </el-input>
      </div>
    </div>

    <!-- 加载：骨架卡片，不转圈 -->
    <div v-if="loading && list.length === 0" class="post-grid" aria-label="正在加载招募帖">
      <div v-for="n in 6" :key="n" class="panel gx-panel skel-card">
        <div class="pg-skeleton">
          <i></i>
          <i></i>
          <i></i>
          <i></i>
        </div>
      </div>
    </div>

    <!-- 空态 -->
    <section v-else-if="list.length === 0" class="panel gx-panel">
      <EmptyState :icon="Handshake" tint="coral" :title="emptyText">
        <el-button v-if="emptyPublishable" type="primary" @click="publishVisible = true">
          发布招募
        </el-button>
        <el-button v-else @click="resetFilters">清除筛选</el-button>
      </EmptyState>
    </section>

    <template v-else>
      <div class="post-grid">
        <article
          v-for="post in list"
          :key="post.id"
          class="panel gx-panel post-card"
          tabindex="0"
          @click="openPost(post)"
          @keydown.enter="openPost(post)"
        >
          <div class="post-card-top">
            <span class="gx-chip" :class="STATUS_META[post.status].chip">
              {{ STATUS_META[post.status].label }}
            </span>
            <span
              v-if="post.myApplication"
              class="gx-chip"
              :class="MY_APPLICATION_META[post.myApplication.status].chip"
            >
              {{ MY_APPLICATION_META[post.myApplication.status].label }}
            </span>
            <span class="post-card-side">
              <!-- 自己的帖子：有待处理的申请就标出来 -->
              <span v-if="post.isAuthor && post.pendingCount > 0" class="gx-chip gx-chip--coral">
                {{ post.pendingCount }} 条待处理
              </span>
              <span class="post-progress">
                已招
                <b class="gx-num">{{ post.recruitedCount }}/{{ post.recruitTotal }}</b>
              </span>
            </span>
          </div>
          <h3 class="post-title">{{ post.title }}</h3>
          <div v-if="post.tags.length > 0" class="post-tags">
            <span
              v-for="tag in post.tags"
              :key="tag.id"
              class="gx-chip"
              :class="CATEGORY_META[tag.category].chip"
            >
              {{ tag.name }}
            </span>
          </div>
          <p v-if="post.content" class="post-excerpt">{{ excerpt(post) }}</p>
          <div class="post-card-foot">
            <UserLink
              inline
              :id="post.author.id"
              :name="displayNickname(post.author.nickname)"
              :avatar="post.author.avatar"
              :size="22"
              show-name
              class="post-author"
            />
            <em class="post-time">{{ post.createdAt }}</em>
          </div>
        </article>
      </div>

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

    <PostFormDialog v-model="publishVisible" @saved="handleSaved" />
  </div>
</template>

<style scoped>
/* 工具条：类别小标 + 标签胶囊；右侧控件（只看我的 / 状态 / 重置 / 搜索）作为一组换行靠右 */
.toolbar-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.tl-label {
  padding: 0 2px;
  font-size: 12px;
  font-weight: 700;
  color: var(--gx-ink-4);
}
.tag-chip {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: rgb(255 255 255 / 50%);
  box-shadow:
    0 1px 0 rgb(255 255 255 / 90%) inset,
    0 0 0 1px rgb(255 255 255 / 70%);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-ink-3);
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 160ms ease,
    box-shadow 160ms ease,
    color 160ms ease;
}
.tag-chip:hover {
  background: rgb(255 255 255 / 72%);
  color: var(--gx-ink);
}
.tag-chip.is-on {
  background: rgb(37 99 235 / 12%);
  box-shadow: inset 0 0 0 1.5px var(--gx-cobalt);
  color: var(--gx-cobalt-deep);
}
.filter-status {
  width: 118px;
}
.pg-toolbar :deep(.el-checkbox) {
  height: 26px;
}

/* 帖子卡片流：每张卡就是一块玻璃面板 */
.post-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}
.skel-card {
  padding: 16px;
}
.skel-card .pg-skeleton i + i {
  margin-top: 12px;
}

.post-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  cursor: pointer;
  transition:
    transform var(--gx-dur-2) var(--gx-ease),
    box-shadow var(--gx-dur-2) var(--gx-ease);
}
.post-card:hover,
.post-card:focus-visible {
  transform: translateY(-2px);
  box-shadow: var(--gx-shadow-tight);
  outline: none;
}

.post-card-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.post-card-side {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.post-progress {
  font-size: 12px;
  color: var(--gx-ink-3);
}
.post-progress .gx-num {
  color: var(--gx-ink-2);
}

.post-title {
  margin: 0;
  overflow: hidden;
  font-size: 15px;
  font-weight: 700;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.post-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.post-tags .gx-chip {
  height: 22px;
}
.post-excerpt {
  margin: 0;
  overflow: hidden;
  font-size: 13px;
  color: var(--gx-ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.post-card-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid rgb(95 106 142 / 14%);
}
.post-author {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-ink-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.post-time {
  flex: none;
  margin-left: auto;
  font-style: normal;
  font-size: 12px;
  color: var(--gx-ink-3);
}

.pager {
  display: flex;
  justify-content: flex-end;
  padding: 0 4px;
}
</style>
