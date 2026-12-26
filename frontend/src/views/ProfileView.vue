<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules, UploadRequestOptions } from 'element-plus'
import { Activity, Award, User, Users } from '@lucide/vue'
import { conversationsApi, fileApi, friendsApi } from '@/api'
import type {
  ProfilePortraitDayDetail,
  ProfilePortraitVisibility,
  ProfileSections,
  ProfileSectionToggle,
  ProfileTagCandidates,
  ProfileVisibility,
  UserProfile
} from '@/api/friends'
import type { FootprintDay } from '@/api/stats'
import UserAvatar from '@/components/UserAvatar.vue'
import ProfileActivityHeatmap from '@/components/ProfileActivityHeatmap.vue'
import EmptyState from '@/shell/EmptyState.vue'
import { useUserStore } from '@/store/user'

/**
 * 个人主页（线③ 卡 E-3）。
 *
 * 两种模式共用一个页面：
 *   - /profile          本人主页（可编辑资料、改密）；
 *   - /profile/:userId  他人主页（只读，按可见范围决定能否访问）。
 *
 * 他人主页上的操作：加好友 / 发私信 / 删除好友。
 */
const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

/** 路由上的用户 id；为空表示看自己的主页 */
const routeUserId = computed(() => {
  const raw = route.params.userId
  return typeof raw === 'string' ? raw : ''
})

const isSelfView = computed(() => routeUserId.value === '')

const profile = ref<UserProfile | null>(null)
const sections = ref<ProfileSections | null>(null)
const loading = ref(false)
const notFound = ref(false)

// ---------------------------------------------------------------- 参与足迹按日图

/**
 * 近 28 天的协作动作（仅本人主页有：按日接口只有自己的数据）。
 *
 * 模块用动态 import 懒加载：他人主页用不到它，也不必在页面上多常驻一个依赖；
 * 拉取失败（模块加载或接口报错）就只展示维度分布，不打断页面。
 */
const footprint = ref<FootprintDay[] | null>(null)

async function loadFootprint(): Promise<void> {
  if (!isSelfView.value) return
  try {
    const { fetchFootprint } = await import('@/api/stats')
    const data = await fetchFootprint(28)
    footprint.value = data.list
  } catch {
    footprint.value = null
  }
}

/** 近 28 天的连续日列（接口只含有动作的日子，这里补齐空白天） */
const footprintDays = computed(() => {
  if (!footprint.value) return []
  const byDate = new Map(footprint.value.map((day) => [day.date, day.total]))
  const columns: { date: string; total: number }[] = []
  const cursor = new Date()
  for (let i = 0; i < 28; i += 1) {
    const date = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`
    columns.unshift({ date, total: byDate.get(date) ?? 0 })
    cursor.setDate(cursor.getDate() - 1)
  }
  return columns
})

const footprintMax = computed(() => Math.max(1, ...footprintDays.value.map((day) => day.total)))

// ---------------------------------------------------------------- 个人画像

/** 画像可见度三档的文案（与后端取值域一致） */
const PORTRAIT_OPTIONS: Array<{
  value: ProfilePortraitVisibility
  label: string
  hint: string
}> = [
  { value: 'full', label: '完全可见', hint: '他人能看到活跃方格、统计数字与方向标签' },
  { value: 'coarse', label: '仅粗粒度', hint: '他人只能看到活跃方格的颜色，看不到任何数字' },
  { value: 'hidden', label: '完全不可见', hint: '他人看不到画像板块' }
]

/** 画像三档的当前值（本人视角取资料接口；他人视角取板块设置） */
const portraitVisibility = computed<ProfilePortraitVisibility>(() => {
  const own = profile.value?.profilePortraitVisibility
  if (own) return own
  const fromSections = sections.value?.showSettings?.portrait
  return (fromSections as ProfilePortraitVisibility) ?? 'full'
})

/** 标签候选（只在本人视角拉） */
const tagCandidates = ref<ProfileTagCandidates | null>(null)
const tagSaving = ref(false)
/** 自定义标签输入框 */
const tagInput = ref('')

async function loadTagCandidates(): Promise<void> {
  if (!isSelfView.value) return
  try {
    tagCandidates.value = await friendsApi.fetchProfileTagCandidates()
  } catch {
    tagCandidates.value = null
  }
}

// ---------------------------------------------------------------- 画像按日下钻

/**
 * 点选热力图某天后的当日明细（Issue #131「某天做了什么」）。
 *
 * 只在画像为 full 档时开放：coarse 档后端本就只给维度计数，
 * 下钻过去也只是一串数字，不如不显示入口。
 * 明细按日期缓存，来回点选不重复请求。
 */
const activeDay = ref<string | null>(null)
const dayDetail = ref<ProfilePortraitDayDetail | null>(null)
const dayLoading = ref(false)
const dayCache = new Map<string, ProfilePortraitDayDetail>()

/** 六维中文名（与热力图提示一致） */
const DIM_LABEL: Record<string, string> = {
  task: '任务推进',
  achievement: '成果沉淀',
  milestone: '里程碑',
  meeting: '会议参与',
  literature: '文献积累',
  discussion: '讨论交流'
}

async function selectDay(date: string): Promise<void> {
  // 再点一次同一天就收起
  if (activeDay.value === date) {
    activeDay.value = null
    dayDetail.value = null
    return
  }
  activeDay.value = date
  const cached = dayCache.get(date)
  if (cached) {
    dayDetail.value = cached
    return
  }
  dayDetail.value = null
  dayLoading.value = true
  const target = routeUserId.value || profile.value?.id || ''
  try {
    const detail = await friendsApi.fetchProfilePortraitDay(target, date)
    dayCache.set(date, detail)
    if (activeDay.value === date) dayDetail.value = detail
  } catch {
    // 失败只收起明细，不打断整个页面
    if (activeDay.value === date) {
      activeDay.value = null
      ElMessage.error('当日明细加载失败')
    }
  } finally {
    if (activeDay.value === date) dayLoading.value = false
  }
}

/** 明细里的时间只留 HH:mm，日期已在标题上 */
const hhmm = (at: string): string => at.slice(11, 16)


/** 已展示的标签（本人视角以候选接口为准，他人视角用画像板块返回的） */
const shownTags = computed(() => {
  if (!isSelfView.value || !tagCandidates.value) {
    return sections.value?.portrait?.tags ?? []
  }
  const { selected, available } = tagCandidates.value
  const countOf = new Map(available.map((row) => [row.tag, row.count]))
  return selected.map((tag) => ({ tag, count: countOf.get(tag) ?? 0, selected: true }))
})

/** 可添加的标签：我的文献标签 + 预设清单，去掉已选的 */
const addableTags = computed(() => {
  if (!tagCandidates.value) return []
  const { available, presets, selected } = tagCandidates.value
  const chosen = new Set(selected)
  const rows = [
    ...available.map((row) => ({ tag: row.tag, count: row.count })),
    ...presets.map((tag) => ({ tag, count: 0 }))
  ]
  const seen = new Set<string>()
  return rows.filter((row) => {
    if (chosen.has(row.tag) || seen.has(row.tag)) return false
    seen.add(row.tag)
    return true
  })
})

/** 还能再加几个 */
const tagRemaining = computed(() => 12 - (tagCandidates.value?.selected.length ?? 0))

/**
 * 保存一组标签并刷新候选。
 *
 * 返回 false 表示没保存（超限或请求失败），调用方据此决定是否清输入框。
 */
async function saveTags(next: string[]): Promise<boolean> {
  if (tagSaving.value) return false
  if (next.length > 12) {
    ElMessage.warning('最多展示 12 个标签')
    return false
  }
  tagSaving.value = true
  try {
    tagCandidates.value = await friendsApi.updateProfileTags(next)
    // 画像板块里的标签也一起刷新（后端按已选集合重新聚合）
    if (profile.value) {
      try {
        sections.value = await friendsApi.fetchProfileSections(profile.value.id)
      } catch {
        // 板块刷新失败不影响标签本身已保存
      }
    }
    ElMessage.success('方向标签已更新')
    return true
  } catch {
    // 提示由拦截器统一处理
    return false
  } finally {
    tagSaving.value = false
  }
}

/** 加一个标签（预设 / 文献标签 / 自定义） */
async function addTag(tag: string): Promise<void> {
  if (!tagCandidates.value) return
  const done = await saveTags([...tagCandidates.value.selected, tag])
  if (done) tagInput.value = ''
}

/** 去掉一个标签 */
async function removeTag(tag: string): Promise<void> {
  if (!tagCandidates.value) return
  await saveTags(tagCandidates.value.selected.filter((item) => item !== tag))
}

/** 提交自定义标签：去空白、长度与去重检查 */
async function submitCustomTag(): Promise<void> {
  const tag = tagInput.value.trim()
  if (!tag) return
  if (tag.length > 50) {
    ElMessage.warning('单个标签最长 50 个字符')
    return
  }
  if (tagCandidates.value?.selected.includes(tag)) {
    ElMessage.warning('这个标签已经在展示列表里了')
    tagInput.value = ''
    return
  }
  await addTag(tag)
}

/** 六维 / 课题组分布条的最大值（画条形宽度用） */
const dimMax = computed(() =>
  Math.max(1, ...(sections.value?.stats?.dimensions.map((dim) => dim.count) ?? [1]))
)
const teamMax = computed(() =>
  Math.max(1, ...(sections.value?.stats?.teams.map((team) => team.count) ?? [1]))
)

// ---------------------------------------------------------------- 资料编辑

const editVisible = ref(false)
const editFormRef = ref<FormInstance>()
const editLoading = ref(false)
const editForm = reactive({
  nickname: '',
  bio: '',
  avatar: '',
  profileVisibility: 'public' as ProfileVisibility,
  profileShowTeams: 1 as ProfileSectionToggle,
  profileShowAchievements: 1 as ProfileSectionToggle,
  profileShowStats: 1 as ProfileSectionToggle,
  profilePortraitVisibility: 'full' as ProfilePortraitVisibility
})

const VISIBILITY_OPTIONS: Array<{ value: ProfileVisibility; label: string; hint: string }> = [
  { value: 'public', label: '所有人可见', hint: '任何登录用户都能查看你的主页与简介' },
  { value: 'friends', label: '仅好友可见', hint: '只有互为好友的用户能查看' },
  { value: 'private', label: '仅自己可见', hint: '除你以外谁都看不到你的主页' }
]

const editRules: FormRules = {
  nickname: [
    { required: true, message: '昵称不能为空', trigger: 'blur' },
    { max: 50, message: '昵称最长 50 个字符', trigger: 'blur' }
  ],
  bio: [{ max: 500, message: '简介最长 500 个字符', trigger: 'blur' }]
}

// ---------------------------------------------------------------- 头像上传

const uploading = ref(false)

/** 头像原始文件大小上限（MB）——评审意见 D2 */
const AVATAR_MAX_SIZE_MB = 2

/** 头像压缩后的边长（像素）——评审意见 D2 */
const AVATAR_TARGET_SIZE = 200

/**
 * 用 canvas 把头像缩放到 AVATAR_TARGET_SIZE 见方。
 *
 * 为什么要压缩（评审意见 D2）：
 *   头像走的是**通用文件上传接口**（上限 50MB），前端不压缩的话，
 *   一张手机原图能有好几 MB。而头像会在顶栏、好友列表、组队广场卡片里
 *   **反复加载**——同一张大图被不同的人反复拉一遍，浪费带宽也拖慢页面。
 *
 * @returns 压缩后的 Blob；压缩失败返回 null（调用方退回原图）
 */
async function shrinkAvatar(file: File): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    canvas.width = AVATAR_TARGET_SIZE
    canvas.height = AVATAR_TARGET_SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    // 居中裁剪成正方形，避免拉伸变形
    const side = Math.min(bitmap.width, bitmap.height)
    const sx = (bitmap.width - side) / 2
    const sy = (bitmap.height - side) / 2
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, AVATAR_TARGET_SIZE, AVATAR_TARGET_SIZE)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.85)
    })
    return blob
  } catch {
    return null // 浏览器不支持 createImageBitmap 等情况，退回原图
  }
}

async function handleAvatarUpload(options: UploadRequestOptions): Promise<void> {
  const raw = options.file

  // 先做大小限制，别让几十 MB 的文件进到上传接口
  if (raw.size > AVATAR_MAX_SIZE_MB * 1024 * 1024) {
    ElMessage.error(`头像不能超过 ${AVATAR_MAX_SIZE_MB}MB，请先压缩后再上传`)
    return
  }

  uploading.value = true
  try {
    // 压缩后再上传
    const blob = await shrinkAvatar(raw)
    const uploadFile = blob
      ? new File([blob], raw.name.replace(/\.\w+$/, '') + '.jpg', {
          type: 'image/jpeg'
        })
      : raw

    const item = await fileApi.uploadFile(uploadFile)
    editForm.avatar = item.url
    ElMessage.success('头像已上传，记得保存')
  } catch {
    // 提示由拦截器统一处理
  } finally {
    uploading.value = false
  }
}

// ---------------------------------------------------------------- 加载

async function loadProfile(): Promise<void> {
  loading.value = true
  notFound.value = false
  sections.value = null
  const profileTask = isSelfView.value
    ? friendsApi.fetchMyProfile()
    : friendsApi.fetchUserProfile(routeUserId.value)
  // 本人视角的 id 要等资料返回；用 then 链让板块请求与资料请求并行
  const sectionsTask = (
    isSelfView.value
      ? profileTask.then((p) => friendsApi.fetchProfileSections(p.id))
      : friendsApi.fetchProfileSections(routeUserId.value)
  ).catch(() => null)
  try {
    const [loadedProfile, loadedSections] = await Promise.all([profileTask, sectionsTask])
    profile.value = loadedProfile
    sections.value = loadedSections
  } catch {
    // 可见范围不足或用户不存在 → 标记为不可见
    notFound.value = true
    profile.value = null
    sections.value = null
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void loadProfile()
  void loadFootprint()
  void loadTagCandidates()
})

/**
 * 切换查看的用户时重新加载。
 *
 * 从 /profile/1 点到 /profile/2 时，路由组件会被复用（不是重新挂载），
 * 只靠 onMounted 的话页面还停在上一个人的资料上。
 */
watch(routeUserId, () => {
  void loadProfile()
  void loadFootprint()
})

// ---------------------------------------------------------------- 编辑

function openEditor(): void {
  if (!profile.value) return
  editForm.nickname = profile.value.nickname
  // 编辑入口只有本人可见；本人视角后端必返回完整字段，兜底仅做类型收窄
  editForm.bio = profile.value.bio ?? ''
  editForm.avatar = profile.value.avatar
  editForm.profileVisibility = profile.value.profileVisibility ?? 'public'
  editForm.profileShowTeams = profile.value.profileShowTeams ?? 1
  editForm.profileShowAchievements = profile.value.profileShowAchievements ?? 1
  editForm.profileShowStats = profile.value.profileShowStats ?? 1
  editForm.profilePortraitVisibility = profile.value.profilePortraitVisibility ?? 'full'
  editVisible.value = true
}

async function handleSave(): Promise<void> {
  if (!editFormRef.value) return
  const valid = await editFormRef.value.validate().catch(() => false)
  if (!valid) return
  editLoading.value = true
  try {
    const updated = await friendsApi.updateMyProfile({
      nickname: editForm.nickname.trim(),
      bio: editForm.bio.trim(),
      avatar: editForm.avatar,
      profileVisibility: editForm.profileVisibility,
      profileShowTeams: editForm.profileShowTeams,
      profileShowAchievements: editForm.profileShowAchievements,
      profileShowStats: editForm.profileShowStats,
      profilePortraitVisibility: editForm.profilePortraitVisibility
    })
    profile.value = updated
    if (sections.value) {
      sections.value = {
        ...sections.value,
        showSettings: {
          teams: updated.profileShowTeams !== 0,
          achievements: updated.profileShowAchievements !== 0,
          stats: updated.profileShowStats !== 0,
          portrait: updated.profilePortraitVisibility ?? 'full'
        }
      }
    }
    // 同步顶栏展示（昵称/头像变了，顶栏要跟着变）
    userStore.setUserInfo({
      ...userStore.userInfo,
      nickname: updated.nickname,
      avatar: updated.avatar
    } as typeof userStore.userInfo)
    editVisible.value = false
    ElMessage.success('资料已保存')
  } catch {
    // 提示由拦截器统一处理
  } finally {
    editLoading.value = false
  }
}

// ---------------------------------------------------------------- 好友操作

const friendLoading = ref(false)

async function handleAddFriend(): Promise<void> {
  if (!profile.value?.publicUid) {
    ElMessage.warning(noUidTip)
    return
  }
  friendLoading.value = true
  try {
    await friendsApi.createFriendRequest(profile.value.publicUid)
    ElMessage.success('好友申请已发送，等待对方同意')
    await loadProfile()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    friendLoading.value = false
  }
}

async function handleRemoveFriend(): Promise<void> {
  if (!profile.value) return
  friendLoading.value = true
  try {
    await friendsApi.removeFriend(profile.value.id)
    ElMessage.success('已删除好友')
    await loadProfile()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    friendLoading.value = false
  }
}

async function handleSendMessage(): Promise<void> {
  if (!profile.value?.publicUid) {
    ElMessage.warning(noUidTip)
    return
  }
  friendLoading.value = true
  try {
    const conv = await conversationsApi.openPrivateConversationByUid(profile.value.publicUid)
    // 跳到消息页并打开该会话（会话 id 通过 query 传递）
    await router.push({ path: '/messages', query: { conversation: conv.id } })
  } catch {
    // 提示由拦截器统一处理
  } finally {
    friendLoading.value = false
  }
}

// ---------------------------------------------------------------- 主页板块

const ROLE_LABELS: Record<string, string> = {
  owner: '组长',
  admin: '管理员',
  member: '成员'
}

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role
}

const ACHIEVEMENT_TYPE_LABELS: Record<string, string> = {
  paper: '论文',
  patent: '专利',
  software: '软件著作权',
  award: '获奖',
  other: '其他'
}

function achievementTypeLabel(type: string): string {
  return ACHIEVEMENT_TYPE_LABELS[type] ?? type
}

/** 成果类型胶囊配色（映射到玻璃色板；原 el-tag 的语义色一一对应） */
const ACHIEVEMENT_TYPE_CHIPS: Record<string, string> = {
  paper: 'gx-chip--cobalt',
  patent: 'gx-chip--amber',
  software: 'gx-chip--teal',
  award: 'gx-chip--coral',
  other: 'gx-chip--neutral'
}

function achievementTypeChip(type: string): string {
  return ACHIEVEMENT_TYPE_CHIPS[type] ?? 'gx-chip--neutral'
}

/** 参与足迹六维在条形上的颜色：与活动分布共用玻璃色板令牌 */
const DIM_COLORS: Record<string, string> = {
  task: 'var(--gx-cobalt)',
  achievement: 'var(--gx-amber)',
  milestone: 'var(--gx-peach)',
  meeting: 'var(--gx-teal)',
  literature: 'var(--gx-sky)',
  discussion: 'var(--gx-violet)'
}

function dimColor(key: string): string {
  return DIM_COLORS[key] ?? 'var(--gx-cobalt)'
}

/**
 * 各板块对他人是否展示（本人视角用于「已对他人隐藏」标记）。
 * 优先取本人主页返回的开关值，其次取板块接口的 showSettings，最后默认展示。
 */
const sectionVisibility = computed(() => {
  const p = profile.value
  const s = sections.value?.showSettings
  return {
    teams: p?.profileShowTeams !== undefined ? p.profileShowTeams === 1 : (s?.teams ?? true),
    achievements:
      p?.profileShowAchievements !== undefined
        ? p.profileShowAchievements === 1
        : (s?.achievements ?? true),
    stats: p?.profileShowStats !== undefined ? p.profileShowStats === 1 : (s?.stats ?? true)
  }
})

/** 资料卡里三个板块开关的展示态 */
const sectionToggleRows = computed(() => [
  { label: '课题组', on: sectionVisibility.value.teams },
  { label: '成果', on: sectionVisibility.value.achievements },
  { label: '参与足迹', on: sectionVisibility.value.stats }
])

const visibilityLabel = computed(
  () =>
    VISIBILITY_OPTIONS.find((opt) => opt.value === (profile.value?.profileVisibility ?? 'public'))
      ?.label ?? ''
)

// ---------------------------------------------------------------- 头部文案

/** 标题下的句柄：本人是登录名；他人视角拿不到登录名，退到 UID */
const handleText = computed(() =>
  profile.value?.isSelf ? (profile.value.username ?? '') : (profile.value?.publicUid ?? '')
)

// ---------------------------------------------------------------- 关系文案

const relationText = computed(() => {
  switch (profile.value?.relation) {
    case 'friends':
      return '已是好友'
    case 'pending_sent':
      return '好友申请已发送，等待对方同意'
    case 'pending_received':
      return '对方已向你发起好友申请'
    default:
      return ''
  }
})

const relationChipTint = computed(() =>
  profile.value?.relation === 'friends'
    ? 'gx-chip--teal'
    : profile.value?.relation === 'pending_received'
      ? 'gx-chip--amber'
      : 'gx-chip--neutral'
)

/** 能否给对方发私信：不能对自己发 */
const canSendMessage = computed(() => !!profile.value && !profile.value.isSelf)

/** 能否加好友：非好友且未申请过 */
const canAddFriend = computed(() => profile.value?.relation === 'none')

/**
 * 对方还没有 UID（存量用户尚未触发分配）时无法加好友 / 发私信。
 * 这两个入口都按 UID 找人，没有 UID 就只能停在这里——
 * 之前是静默返回、点了没反应也不给提示（评审意见 R1）。
 */
const peerHasUid = computed(() => !!profile.value?.publicUid)

/** 对方无 UID 时的禁用提示 */
const noUidTip = '对方还没有 UID，暂时无法加好友或发私信'

/** UID 复制 */
async function copyUid(): Promise<void> {
  if (!profile.value?.publicUid) return
  try {
    await navigator.clipboard.writeText(profile.value.publicUid)
    ElMessage.success('UID 已复制')
  } catch {
    ElMessage.info(profile.value.publicUid)
  }
}
</script>

<template>
  <div class="pg me-page">
    <div v-if="loading" class="pg-skeleton" aria-label="正在加载主页">
      <i v-for="n in 6" :key="n"></i>
    </div>

    <section v-else-if="notFound" class="panel gx-panel">
      <EmptyState
        :icon="User"
        tint="coral"
        title="主页不可见"
        hint="该用户可能设置了「仅好友可见」或「仅自己可见」，或账号不存在"
      >
        <el-button @click="router.back()">返回</el-button>
      </EmptyState>
    </section>

    <template v-else-if="profile">
      <!-- 页面头：大头像 + 名字句柄 + 动作 -->
      <header class="pg-head me-head">
        <UserAvatar
          class="me-avatar"
          :src="profile.avatar"
          :nickname="profile.nickname"
          :public-uid="profile.publicUid"
          :size="64"
        />
        <div class="me-id">
          <div class="me-name">
            <h1 class="pg-title">{{ profile.nickname || profile.publicUid }}</h1>
            <span v-if="profile.isSelf" class="gx-chip gx-chip--cobalt">这是你</span>
            <span v-else-if="relationText" class="gx-chip" :class="relationChipTint">
              {{ relationText }}
            </span>
          </div>
          <div class="me-sub">
            <span v-if="handleText" class="me-handle">@{{ handleText }}</span>
            <span v-if="profile.createdAt" class="me-joined">加入于 {{ profile.createdAt }}</span>
          </div>
        </div>
        <div class="pg-actions">
          <template v-if="profile.isSelf">
            <el-button @click="router.push('/profile/settings')">账号与安全</el-button>
            <el-button type="primary" @click="openEditor">编辑资料</el-button>
          </template>
          <template v-else-if="canAddFriend">
            <el-tooltip :content="noUidTip" :disabled="peerHasUid" placement="top">
              <span>
                <el-button
                  :loading="friendLoading"
                  :disabled="!peerHasUid"
                  @click="handleSendMessage"
                >
                  发私信
                </el-button>
              </span>
            </el-tooltip>
            <el-tooltip :content="noUidTip" :disabled="peerHasUid" placement="top">
              <span>
                <el-button
                  type="primary"
                  :loading="friendLoading"
                  :disabled="!peerHasUid"
                  @click="handleAddFriend"
                >
                  加好友
                </el-button>
              </span>
            </el-tooltip>
          </template>
          <template v-else-if="canSendMessage && profile.relation === 'friends'">
            <el-button :loading="friendLoading" @click="handleRemoveFriend">删除好友</el-button>
            <el-button type="primary" :loading="friendLoading" @click="handleSendMessage">
              发私信
            </el-button>
          </template>
        </div>
      </header>

      <!-- 资料卡：简介 / UID 复制 / 可见范围与板块开关（板块开关仅在编辑弹窗里改） -->
      <section class="panel gx-panel me-card">
        <header class="panel-head">
          <h2>资料卡</h2>
          <span v-if="profile.isSelf" class="gx-chip gx-chip--sky">{{ visibilityLabel }}</span>
        </header>
        <p v-if="profile.bio" class="me-bio">{{ profile.bio }}</p>
        <p v-else-if="!profile.isSelf && profile.relation === 'none'" class="me-bio is-empty-bio">
          简介仅对好友与同课题组可见
        </p>
        <p v-else class="me-bio is-empty-bio">
          {{ profile.isSelf ? '还没有填写简介' : '该用户还没有填写简介' }}
        </p>

        <div class="me-uid">
          <span class="me-label">UID</span>
          <code class="me-uid-value">{{ profile.publicUid || '未分配' }}</code>
          <el-button v-if="profile.publicUid" link type="primary" size="small" @click="copyUid">
            复制
          </el-button>
        </div>

        <div v-if="profile.isSelf" class="me-toggles">
          <div v-for="row in sectionToggleRows" :key="row.label" class="me-toggle">
            <span class="me-toggle-label">{{ row.label }}</span>
            <span class="gx-chip" :class="row.on ? 'gx-chip--teal' : 'gx-chip--neutral'">
              {{ row.on ? '他人可见' : '已对他人隐藏' }}
            </span>
          </div>
        </div>
      </section>

      <!-- 内容板块（Issue #132）：接口返回了该板块才渲染 -->
      <template v-if="sections">
        <section v-if="sections.teams" class="panel gx-panel profile-section">
          <header class="panel-head">
            <h2>加入的课题组</h2>
            <span
              v-if="profile.isSelf && !sectionVisibility.teams"
              class="gx-chip gx-chip--neutral"
            >
              已对他人隐藏
            </span>
          </header>
          <EmptyState
            v-if="sections.teams.length === 0"
            :icon="Users"
            tint="violet"
            title="还没有加入任何课题组"
          />
          <ul v-else class="me-list me-card-grid">
            <li v-for="team in sections.teams" :key="team.id" class="me-team-card">
              <span class="me-team-card__head">
                <b>{{ team.name }}</b>
                <span
                  class="gx-chip"
                  :class="team.role === 'owner' ? 'gx-chip--amber' : 'gx-chip--neutral'"
                >
                  {{ roleLabel(team.role) }}
                </span>
              </span>
              <span class="me-team-card__meta">{{ team.joinedAt }} 加入</span>
            </li>
          </ul>
        </section>

        <section v-if="sections.achievements" class="panel gx-panel profile-section">
          <header class="panel-head">
            <h2>取得的成果</h2>
            <span class="me-count gx-num">共 {{ sections.achievements.total }} 项</span>
            <span
              v-if="profile.isSelf && !sectionVisibility.achievements"
              class="gx-chip gx-chip--neutral"
            >
              已对他人隐藏
            </span>
          </header>
          <EmptyState
            v-if="sections.achievements.list.length === 0"
            :icon="Award"
            tint="peach"
            title="还没有登记的成果"
          />
          <ul v-else class="me-list">
            <li v-for="item in sections.achievements.list" :key="item.id" class="row">
              <span class="row-body">
                <b>{{ item.title }}</b>
                <span>{{ item.projectName }} · {{ item.createdAt }}</span>
              </span>
              <span class="gx-chip" :class="achievementTypeChip(item.type)">
                {{ achievementTypeLabel(item.type) }}
              </span>
            </li>
          </ul>
        </section>

        <section v-if="sections.stats" class="panel gx-panel profile-section">
          <header class="panel-head">
            <h2>参与足迹</h2>
            <span
              v-if="profile.isSelf && !sectionVisibility.stats"
              class="gx-chip gx-chip--neutral"
            >
              已对他人隐藏
            </span>
          </header>
          <!-- 数字与文案必须同行（测试按 textContent 匹配「总活跃天数：2 天」） -->
          <!-- prettier-ignore -->
          <div class="me-stats-overview">
            <span>总活跃天数：<b class="gx-num">{{ sections.stats.activeDays }}</b> 天</span>
            <span>总事件数：<b class="gx-num">{{ sections.stats.totalEvents }}</b></span>
          </div>
          <EmptyState
            v-if="sections.stats.totalEvents === 0"
            :icon="Activity"
            tint="sky"
            title="还没有参与记录"
          />
          <template v-else>
            <div v-if="isSelfView && footprintDays.length" class="me-days">
              <div class="me-days-head">
                <span>近 28 天</span>
                <span class="me-days-axis">
                  <i class="gx-num">{{ footprintDays[0]?.date.slice(5) }}</i>
                  <i class="gx-num">{{ footprintDays[footprintDays.length - 1]?.date.slice(5) }}</i>
                </span>
              </div>
              <div class="me-day-chart">
                <i
                  v-for="day in footprintDays"
                  :key="day.date"
                  :class="{ 'is-zero': day.total === 0 }"
                  :style="{ height: `${Math.max(8, (day.total / footprintMax) * 100)}%` }"
                  :title="`${day.date} · ${day.total} 次`"
                ></i>
              </div>
            </div>
            <div class="me-bars">
              <div v-for="dim in sections.stats.dimensions" :key="dim.key" class="me-bar-row">
                <span class="me-bar-label">{{ dim.label }}</span>
                <span class="me-bar">
                  <i
                    :style="{
                      width: `${(dim.count / dimMax) * 100}%`,
                      background: dimColor(dim.key)
                    }"
                  ></i>
                </span>
                <b class="gx-num">{{ dim.count }}</b>
              </div>
            </div>
            <div v-if="sections.stats.teams.length" class="me-bars me-bars--teams">
              <div v-for="team in sections.stats.teams" :key="team.name" class="me-bar-row">
                <span class="me-bar-label">{{ team.name }}</span>
                <span class="me-bar">
                  <i
                    :style="{
                      width: `${(team.count / teamMax) * 100}%`,
                      background: 'var(--gx-cobalt)'
                    }"
                  ></i>
                </span>
                <b class="gx-num">{{ team.count }}</b>
              </div>
            </div>
          </template>
        </section>

        <!-- 个人画像（2026-12-19）：hidden 档后端不返回该字段 -->
        <section v-if="sections.portrait" class="panel gx-panel profile-section">
          <header class="panel-head">
            <h2>最近活跃</h2>
            <span v-if="sections.portrait.mode === 'full'" class="me-count gx-num">
              过去一年共 {{ sections.portrait.totalEvents }} 次活跃
            </span>
            <span v-else class="gx-chip gx-chip--neutral">仅展示活跃概况</span>
            <span
              v-if="profile.isSelf && portraitVisibility !== 'full'"
              class="gx-chip gx-chip--neutral"
            >
              {{ PORTRAIT_OPTIONS.find((o) => o.value === portraitVisibility)?.label }}
            </span>
          </header>

          <ProfileActivityHeatmap
            :days="sections.portrait.days"
            :months="sections.portrait.months"
            :mode="sections.portrait.mode"
            :select-day="sections.portrait.mode === 'full' ? selectDay : undefined"
          />

          <!-- 按日下钻：点选某天后的当日明细（Issue #131「某天做了什么」） -->
          <div v-if="activeDay" class="me-day-detail">
            <div class="me-day-detail__head">
              <b>{{ activeDay }}</b>
              <span v-if="dayDetail" class="gx-num">{{ dayDetail.count }} 个事件</span>
              <button type="button" class="me-day-detail__close" @click="selectDay(activeDay)">
                收起
              </button>
            </div>
            <p v-if="dayLoading" class="me-day-detail__empty">加载中…</p>
            <template v-else-if="dayDetail">
              <div v-if="Object.keys(dayDetail.counts).length" class="me-day-detail__dims">
                <span
                  v-for="(num, key) in dayDetail.counts"
                  :key="key"
                  class="gx-chip gx-chip--neutral"
                >
                  {{ DIM_LABEL[key] ?? key }} {{ num }}
                </span>
              </div>
              <ul v-if="dayDetail.events.length" class="me-day-detail__list">
                <li v-for="(event, index) in dayDetail.events" :key="index">
                  <em class="gx-num">{{ hhmm(event.at) }}</em>
                  <b>{{ event.title || '（已删除或不可见的对象）' }}</b>
                  <span v-if="event.projectName">{{ event.projectName }}</span>
                </li>
              </ul>
              <p v-else-if="dayDetail.count" class="me-day-detail__empty">
                这一天有 {{ dayDetail.count }} 个事件，但没有可展示的明细。
              </p>
              <p v-else class="me-day-detail__empty">这一天没有活跃记录。</p>
            </template>
          </div>

          <!-- 数字只在 full 档出现 -->
          <div v-if="sections.portrait.mode === 'full'" class="me-stats-overview">
            <span>
              连续活跃：
              <b class="gx-num">{{ sections.portrait.streak ?? 0 }}</b>
              天
            </span>
            <span>
              活跃天数：
              <b class="gx-num">{{ sections.portrait.activeDays ?? 0 }}</b>
            </span>
            <span v-if="sections.portrait.bestDay">
              最活跃：
              <b class="gx-num">{{ sections.portrait.bestDay.date.slice(5) }}</b>
              （{{ sections.portrait.bestDay.count }} 次）
            </span>
          </div>

          <!-- 方向标签：他人视角只读，本人视角可勾选 -->
          <div class="me-portrait-tags">
            <div class="me-portrait-tags__head">
              <span class="me-label">研究方向</span>
              <span v-if="profile.isSelf && tagCandidates" class="me-portrait-tags__hint">
                最多 12 个，可以自己填
              </span>
            </div>

            <!-- 已展示：本人可点掉，他人只读 -->
            <div v-if="shownTags.length" class="me-tag-cloud">
              <button
                v-for="item in shownTags"
                :key="item.tag"
                type="button"
                class="me-tag"
                :class="{ 'is-on': item.selected, 'is-static': !profile.isSelf }"
                :disabled="!profile.isSelf || tagSaving"
                :title="profile.isSelf ? '点击取消展示' : undefined"
                @click="profile.isSelf && removeTag(item.tag)"
              >
                {{ item.tag }}
                <!-- 预设 / 自定义标签背后没有文献，计数 0 时不显示数字 -->
                <i v-if="item.count > 0" class="gx-num">{{ item.count }}</i>
                <i v-else-if="profile.isSelf" class="me-tag-cross">×</i>
              </button>
            </div>
            <p v-else class="me-portrait-empty">
              {{
                profile.isSelf
                  ? '还没有选择方向标签——从下面挑几个，或者自己填一个'
                  : '暂无研究方向标签'
              }}
            </p>

            <template v-if="profile.isSelf && tagCandidates">
              <!-- 可添加：我的文献标签 + 预设清单（不自动填充，由用户自己挑） -->
              <div v-if="addableTags.length" class="me-tag-add">
                <span class="me-tag-add__label">可添加</span>
                <div class="me-tag-cloud">
                  <button
                    v-for="row in addableTags"
                    :key="row.tag"
                    type="button"
                    class="me-tag me-tag--ghost"
                    :disabled="tagSaving || tagRemaining <= 0"
                    @click="addTag(row.tag)"
                  >
                    {{ row.tag }}
                    <i v-if="row.count > 0" class="gx-num">{{ row.count }}</i>
                  </button>
                </div>
              </div>

              <!-- 自定义：预设里没有的方向也能填 -->
              <div class="me-tag-custom">
                <el-input
                  v-model="tagInput"
                  size="small"
                  maxlength="50"
                  placeholder="自定义方向，如 图神经网络"
                  :disabled="tagSaving || tagRemaining <= 0"
                  @keyup.enter="submitCustomTag"
                />
                <el-button
                  size="small"
                  type="primary"
                  :loading="tagSaving"
                  :disabled="!tagInput.trim() || tagRemaining <= 0"
                  @click="submitCustomTag"
                >
                  添加
                </el-button>
              </div>
            </template>
          </div>
        </section>
      </template>

      <!-- 编辑资料弹窗 -->
      <el-dialog v-model="editVisible" title="编辑资料" width="520px">
        <el-form ref="editFormRef" :model="editForm" :rules="editRules" label-width="100px">
          <el-form-item label="头像">
            <div class="avatar-editor">
              <UserAvatar
                :src="editForm.avatar"
                :nickname="editForm.nickname"
                :public-uid="profile.publicUid"
                :size="64"
              />
              <div class="avatar-editor__actions">
                <el-upload
                  :show-file-list="false"
                  :http-request="handleAvatarUpload"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                >
                  <el-button :loading="uploading">上传图片</el-button>
                </el-upload>
                <el-button v-if="editForm.avatar" link type="danger" @click="editForm.avatar = ''">
                  恢复默认头像
                </el-button>
              </div>
            </div>
          </el-form-item>

          <el-form-item label="昵称" prop="nickname">
            <el-input v-model="editForm.nickname" maxlength="50" placeholder="1-50 个字符" />
          </el-form-item>

          <el-form-item label="简介" prop="bio">
            <el-input
              v-model="editForm.bio"
              type="textarea"
              :rows="4"
              maxlength="500"
              show-word-limit
              placeholder="介绍一下你自己吧"
            />
          </el-form-item>

          <el-form-item label="可见范围">
            <el-radio-group v-model="editForm.profileVisibility">
              <el-radio v-for="opt in VISIBILITY_OPTIONS" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </el-radio>
            </el-radio-group>
            <div class="form-hint">
              {{ VISIBILITY_OPTIONS.find((o) => o.value === editForm.profileVisibility)?.hint }}
            </div>
          </el-form-item>

          <el-form-item label="主页板块展示">
            <div class="section-toggles">
              <div class="section-toggles__row">
                <span>加入的课题组</span>
                <el-switch
                  v-model="editForm.profileShowTeams"
                  :active-value="1"
                  :inactive-value="0"
                />
              </div>
              <div class="section-toggles__row">
                <span>取得的成果</span>
                <el-switch
                  v-model="editForm.profileShowAchievements"
                  :active-value="1"
                  :inactive-value="0"
                />
              </div>
              <div class="section-toggles__row">
                <span>参与足迹</span>
                <el-switch
                  v-model="editForm.profileShowStats"
                  :active-value="1"
                  :inactive-value="0"
                />
              </div>
            </div>
            <div class="form-hint">关闭后该板块仅你自己可见，他人查看主页时不展示</div>
          </el-form-item>

          <el-form-item label="画像可见度">
            <el-radio-group v-model="editForm.profilePortraitVisibility">
              <el-radio v-for="opt in PORTRAIT_OPTIONS" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </el-radio>
            </el-radio-group>
            <div class="form-hint">
              {{
                PORTRAIT_OPTIONS.find((o) => o.value === editForm.profilePortraitVisibility)?.hint
              }}
            </div>
          </el-form-item>

          <el-form-item label="UID">
            <span class="fixed-value">{{ profile.publicUid || '未分配' }}</span>
            <div class="form-hint">UID 创建后不可修改，用于被他人搜索与添加</div>
          </el-form-item>

          <el-form-item label="用户名">
            <!-- 登录名只有看自己时后端才返回（评审意见 C2②） -->
            <span class="fixed-value">{{ profile.username ?? '—' }}</span>
          </el-form-item>
        </el-form>

        <template #footer>
          <el-button @click="editVisible = false">取消</el-button>
          <el-button type="primary" :loading="editLoading" @click="handleSave">保存</el-button>
        </template>
      </el-dialog>
    </template>
  </div>
</template>

<style scoped>
.me-page {
  max-width: 880px;
}

/* ---- 页面头 ---- */
.me-head {
  padding-top: 2px;
}
.me-avatar {
  box-shadow:
    0 0 0 3px rgb(255 255 255 / 70%),
    0 12px 26px -14px rgb(30 41 92 / 45%);
}
.me-id {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 2px;
}
.me-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.me-name :deep(.pg-title) {
  font-size: 22px;
}
.me-sub {
  display: flex;
  overflow: hidden;
  gap: 12px;
  align-items: center;
  font-size: 12.5px;
  color: var(--gx-ink-3);
  white-space: nowrap;
}
.me-handle {
  font-weight: 600;
  color: var(--gx-ink-2);
}

/* ---- 资料卡 ---- */
.me-card {
  padding-bottom: 14px;
}
.me-bio {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--gx-ink-2);
  white-space: pre-wrap;
  word-break: break-word;
}
.me-bio.is-empty-bio {
  color: var(--gx-ink-4);
}
.me-uid {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.me-label {
  flex: none;
  font-size: 12px;
  color: var(--gx-ink-3);
}
.me-uid-value {
  padding: 2px 10px;
  border-radius: 8px;
  background: rgb(37 99 235 / 8%);
  font-family: var(--gx-font-display);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: var(--gx-ink);
}
.me-toggles {
  display: grid;
  gap: 6px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgb(95 106 142 / 16%);
}
.me-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  color: var(--gx-ink-2);
}
.me-toggle .gx-chip {
  height: 22px;
  font-size: 12px;
}

/* ---- 板块列表 ---- */
.me-list {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.me-count {
  font-size: 12.5px;
  color: var(--gx-ink-3);
}

/* ---- 画像：课题组卡片网格 ---- */
.me-card-grid {
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}
.me-team-card {
  display: grid;
  gap: 6px;
  padding: 12px 14px;
  border-radius: var(--gx-r-md);
  background: rgb(255 255 255 / 62%);
  box-shadow: inset 0 0 0 1px rgb(95 106 142 / 12%);
  transition:
    background-color 160ms ease,
    box-shadow 160ms ease;
}
.me-team-card:hover {
  background: rgb(255 255 255 / 82%);
  box-shadow: inset 0 0 0 1px rgb(37 99 235 / 22%);
}
.me-team-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.me-team-card__head b {
  overflow: hidden;
  font-size: 13.5px;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.me-team-card__meta {
  font-size: 12px;
  color: var(--gx-ink-3);
}

/* ---- 画像：方向标签 ---- */
.me-portrait-tags {
  margin-top: 12px;
}
.me-portrait-tags__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
.me-portrait-tags__hint {
  font-size: 12px;
  color: var(--gx-ink-3);
}
.me-tag-cloud {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.me-tag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border: 0;
  border-radius: 999px;
  background: rgb(37 99 235 / 8%);
  box-shadow: inset 0 0 0 1px rgb(37 99 235 / 16%);
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-cobalt-deep);
  cursor: pointer;
  transition:
    background-color 160ms ease,
    box-shadow 160ms ease,
    color 160ms ease;
}
.me-tag:hover:not(:disabled) {
  background: rgb(37 99 235 / 16%);
}
/* 已选：实心 */
.me-tag.is-on {
  background: var(--gx-cobalt);
  box-shadow: none;
  color: #fff;
}
.me-tag.is-static,
.me-tag:disabled {
  cursor: default;
}
.me-tag i {
  font-style: normal;
  opacity: 0.72;
}
.me-portrait-empty {
  margin: 0;
  font-size: 12.5px;
  color: var(--gx-ink-3);
}

/* 按日下钻：热力图下方展开的当日明细 */
.me-day-detail {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgb(95 106 142 / 6%);
  font-size: 12.5px;
}
.me-day-detail__head {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--gx-ink);
}
.me-day-detail__close {
  margin-left: auto;
  padding: 0;
  border: none;
  background: none;
  font-size: 12px;
  color: var(--gx-ink-3);
  cursor: pointer;
}
.me-day-detail__close:hover {
  color: var(--gx-ink);
  text-decoration: underline;
}
.me-day-detail__dims {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.me-day-detail__list {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.me-day-detail__list li {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.me-day-detail__list em {
  flex: none;
  font-style: normal;
  color: var(--gx-ink-3);
}
.me-day-detail__list b {
  font-weight: 500;
  color: var(--gx-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.me-day-detail__list span {
  flex: none;
  color: var(--gx-ink-3);
}
.me-day-detail__empty {
  margin: 8px 0 0;
  color: var(--gx-ink-3);
}
/* 已展示标签上的删除叉（计数 0 时替代数字） */
.me-tag-cross {
  font-style: normal;
  opacity: 0.72;
}
/* 可添加：描边幽灵样式，与已展示的实心标签区分 */
.me-tag--ghost {
  background: transparent;
  box-shadow: inset 0 0 0 1px rgb(95 106 142 / 22%);
  color: var(--gx-ink-2);
  font-weight: 500;
}
.me-tag--ghost:hover:not(:disabled) {
  background: rgb(37 99 235 / 10%);
  box-shadow: inset 0 0 0 1px rgb(37 99 235 / 28%);
  color: var(--gx-cobalt-deep);
}
.me-tag-add {
  display: grid;
  gap: 6px;
  margin-top: 12px;
}
.me-tag-add__label {
  font-size: 12px;
  color: var(--gx-ink-3);
}
.me-tag-custom {
  display: flex;
  gap: 8px;
  align-items: center;
  max-width: 380px;
  margin-top: 12px;
}

/* ---- 参与足迹 ---- */
.me-stats-overview {
  display: flex;
  gap: 24px;
  margin-bottom: 12px;
  font-size: 13px;
  color: var(--gx-ink-2);
}
.me-stats-overview b {
  margin: 0 1px;
  font-size: 15px;
  color: var(--gx-ink);
}
.me-days-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  color: var(--gx-ink-3);
}
.me-days-axis {
  display: inline-flex;
  gap: 10px;
  font-style: normal;
}
/* 柱状图：基线是一根发丝线，柱子按当日动作数取高 */
.me-day-chart {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 64px;
  margin-top: 6px;
  border-bottom: 1px solid rgb(95 106 142 / 18%);
}
.me-day-chart i {
  flex: 1;
  min-height: 3px;
  border-radius: 3px 3px 0 0;
  background: linear-gradient(180deg, var(--gx-cobalt), var(--gx-indigo));
}
.me-day-chart i.is-zero {
  min-height: 2px;
  background: rgb(95 106 142 / 14%);
}
.me-bars {
  display: grid;
  gap: 4px;
  margin-top: 12px;
}
.me-bar-row {
  display: grid;
  grid-template-columns: minmax(72px, 96px) minmax(0, 1fr) 28px;
  align-items: center;
  gap: 10px;
  height: 23px;
  font-size: 12.5px;
  color: var(--gx-ink-2);
}
.me-bar-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.me-bar {
  height: 8px;
  overflow: hidden;
  border-radius: 4px;
  background: rgb(95 106 142 / 10%);
}
.me-bar i {
  display: block;
  height: 100%;
  border-radius: 4px;
}
.me-bar-row b {
  font-size: 12.5px;
  color: var(--gx-ink);
}

/* ---- 编辑弹窗 ---- */
.avatar-editor {
  display: flex;
  align-items: center;
  gap: 16px;
}
.avatar-editor__actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: flex-start;
}
.form-hint {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--gx-ink-3);
}
.fixed-value {
  color: var(--gx-ink-3);
}
.section-toggles {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}
.section-toggles__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13.5px;
  color: var(--gx-ink-2);
}

@media (max-width: 900px) {
  .me-name {
    flex-wrap: wrap;
  }
  .me-name :deep(.pg-title) {
    font-size: 18px;
  }
  .me-sub {
    flex-wrap: wrap;
    gap: 4px 12px;
    white-space: normal;
  }
  .me-bar-row {
    grid-template-columns: minmax(64px, 84px) minmax(0, 1fr) 24px;
    gap: 8px;
  }
}
</style>
