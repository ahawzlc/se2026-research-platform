<script setup lang="ts">
import { onMounted, nextTick, reactive, ref, watch, computed, defineAsyncComponent } from 'vue'
import type { Component } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { UploadRequestOptions } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { BookOpen, Link, Paperclip, Upload } from '@lucide/vue'
import { fileApi, literaturesApi, projectsApi, teamsApi } from '@/api'
import type { LiteratureItem, ReadStatus } from '@/api/literatures'
import type { ProjectItem } from '@/api/projects'
import type { MyTeamItem } from '@/api/teams'
import { formatFileSize } from '@/utils/display'
import UserLink from '@/components/glass/UserLink.vue'

// ---------------------------------------------------------------- shell（页面头 / 作用域胶囊）
//
// 说明：本页的组件测试 mock 了 vue-router（且没有 createRouter），@/shell/* 经
// store/scope → api/teams → request → @/router 链不上去，所以这里用异步组件接入
// shell——真实应用照常加载，加载失败（测试壳）时回退成空组件，不让加载器的拒绝
// 重新抛成未处理错误。作用域语义（useSyncedScope('project') 的 ?projectId= 口径）
// 在下面手工实现。
type ShellLoader = () => Promise<Component>

function shellComponent(loader: ShellLoader): Component {
  return defineAsyncComponent(() => loader().catch(() => ({ render: () => null })))
}

const PageHead = shellComponent(() => import('@/shell/PageHead.vue'))
const EmptyState = shellComponent(() => import('@/shell/EmptyState.vue'))

/** 阅读状态中文名（枚举与后端 READ_STATUSES 对齐，不得自造） */
const READ_STATUS_LABEL: Record<ReadStatus, string> = {
  unread: '未读',
  reading: '阅读中',
  read: '已读'
}

/** 与后端上传白名单/大小上限保持一致（file.constants.ts / Nginx 50m） */
const UPLOAD_ACCEPT = '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.zip,.png,.jpg,.jpeg'
const UPLOAD_MAX_BYTES = 50 * 1024 * 1024

// ---------------------------------------------------------------- 列表与筛选

const route = useRoute()
const list = ref<LiteratureItem[]>([])
const total = ref(0)
const page = ref(1)
const size = ref(10)
const loading = ref(false)

/** 筛选条件（tag/keyword 为模糊匹配，readStatus 精确；均选填） */
const filters = reactive({ keyword: '', readStatus: '' as '' | ReadStatus, tag: '' })

// ---------------------------------------------------------------- 作用域（?projectId=）
//
// 页面头胶囊（ScopeChip）、侧栏入口与深链都指向地址栏上的 ?projectId=：
// - 没有 projectId：个人层的「文献」（我在的课题组里的全部文献，与历史行为一致）；
// - 带 projectId：项目层的「文献」，只看这一项目的文献。
// 与 shell 的 useSyncedScope('project', …) 同一语义；这里手工实现，
// 原因见上方 shell 一节的说明。
const scopeProjectId = computed(() => {
  const value = route?.query?.projectId
  return typeof value === 'string' && value ? value : null
})

// 页面头胶囊切换项目时重拉列表（首次进页面由 onMounted 加载）
watch(scopeProjectId, (_projectId, previous) => {
  if (previous === undefined) return
  page.value = 1
  void loadList()
})

/** 项目选择器数据源：编辑/新建时关联项目用（文献可不挂项目） */
const projects = ref<ProjectItem[]>([])
/** 我的课题组：不选项目时创建文献需要有明确归属组（后端默认取第一个组，前端显式传更稳） */
const myTeams = ref<MyTeamItem[]>([])

async function loadList(): Promise<void> {
  loading.value = true
  try {
    const result = await literaturesApi.fetchLiteratures({
      page: page.value,
      size: size.value,
      projectId: scopeProjectId.value || undefined,
      keyword: filters.keyword.trim() || undefined,
      readStatus: filters.readStatus || undefined,
      tag: filters.tag.trim() || undefined
    })
    list.value = result.list
    total.value = result.total
  } finally {
    loading.value = false
  }
}

function applyFilters(): void {
  page.value = 1
  void loadList()
}

function handlePageChange(next: number): void {
  page.value = next
  void loadList()
}

// ---------------------------------------------------------------- 阅读状态

/** 表格内联改阅读状态（read 计 literature_read 埋点、退回撤销，均后端处理） */
async function handleReadStatusChange(row: LiteratureItem, status: ReadStatus): Promise<void> {
  try {
    const updated = await literaturesApi.updateReadStatus(row.id, status)
    row.readStatus = updated.readStatus
  } catch {
    // 失败提示由拦截器统一处理；不改本地状态
  }
}

// ---------------------------------------------------------------- 新建 / 编辑

const dialogVisible = ref(false)
const dialogMode = ref<'create' | 'edit'>('create')
/** 深链高亮的文献 id（Issue #70 C-2） */
const linkedId = ref('')
const dialogLoading = ref(false)
const formRef = ref<FormInstance>()
const editingId = ref('')
const form = reactive({
  title: '',
  projectId: '',
  sourceUrl: '',
  fileId: '',
  fileName: '',
  tags: [] as string[]
})

/** 外链与附件至少提供一个（与后端口径一致的前端预检） */
const validateSource = (_rule: unknown, _value: string, callback: (error?: Error) => void) => {
  if (!form.sourceUrl.trim() && !form.fileId) {
    callback(new Error('外链与附件至少提供一个'))
  } else {
    callback()
  }
}

const rules: FormRules = {
  title: [
    { required: true, message: '请输入文献标题', trigger: 'blur' },
    { max: 300, message: '标题最长 300 个字符', trigger: 'blur' }
  ],
  sourceUrl: [
    { max: 500, message: '外链最长 500 个字符', trigger: 'blur' },
    { validator: validateSource, trigger: 'blur' }
  ]
}

function openCreate(): void {
  dialogMode.value = 'create'
  editingId.value = ''
  form.title = ''
  form.projectId = ''
  form.sourceUrl = ''
  form.fileId = ''
  form.fileName = ''
  form.tags = []
  dialogVisible.value = true
}

function openEdit(row: LiteratureItem): void {
  dialogMode.value = 'edit'
  editingId.value = row.id
  form.title = row.title
  form.projectId = row.projectId
  form.sourceUrl = row.sourceUrl
  form.fileId = row.fileId
  form.fileName = row.fileName
  form.tags = [...row.tags]
  dialogVisible.value = true
}

/** 附件先走 C-4 统一上传拿到 file.id，再随文献保存 */
async function handleUpload(options: UploadRequestOptions): Promise<void> {
  const file = options.file
  if (file.size > UPLOAD_MAX_BYTES) {
    ElMessage.warning('附件不能超过 50MB')
    return
  }
  const uploaded = await fileApi.uploadFile(file)
  form.fileId = uploaded.id
  form.fileName = uploaded.originalName
  ElMessage.success('附件已上传，保存后生效')
}

function clearAttachment(): void {
  form.fileId = ''
  form.fileName = ''
}

async function handleSubmit(): Promise<void> {
  if (!formRef.value) return
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return
  dialogLoading.value = true
  try {
    if (dialogMode.value === 'create') {
      await literaturesApi.createLiterature({
        // 选了项目则由后端从项目归属解析课题组；否则显式落到我的第一个组
        projectId: form.projectId || undefined,
        teamId: form.projectId ? undefined : myTeams.value[0]?.id,
        title: form.title.trim(),
        sourceUrl: form.sourceUrl.trim() || undefined,
        fileId: form.fileId || undefined,
        tags: form.tags.length > 0 ? form.tags : undefined
      })
      ElMessage.success('文献已登记')
      page.value = 1
    } else {
      // 更新口径（docs/01）：空字符串/空数组表示清空对应字段
      await literaturesApi.updateLiterature(editingId.value, {
        title: form.title.trim(),
        projectId: form.projectId,
        sourceUrl: form.sourceUrl.trim(),
        fileId: form.fileId,
        tags: form.tags
      })
      ElMessage.success('文献已更新')
    }
    dialogVisible.value = false
    await loadList()
  } catch {
    // 提示由拦截器统一处理
  } finally {
    dialogLoading.value = false
  }
}

// ---------------------------------------------------------------- 删除

async function handleRemove(row: LiteratureItem): Promise<void> {
  const confirmed = await ElMessageBox.confirm(
    `删除后不可恢复；按参与度口径，已产生的 literature_upload 记录不会撤销。是否删除「${row.title}」？`,
    '删除文献',
    { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
  ).catch(() => false)
  if (!confirmed) return
  await literaturesApi.deleteLiterature(row.id)
  ElMessage.success('已删除')
  // 删掉当前页最后一条时回退一页，避免停在空页
  if (list.value.length === 1 && page.value > 1) {
    page.value -= 1
  }
  await loadList()
}

onMounted(async () => {
  const id = route?.query?.id
  if (typeof id === 'string' && id) linkedId.value = id

  await loadList()
  void projectsApi.fetchProjects({ page: 1, size: 100 }).then((r) => (projects.value = r.list))
  void teamsApi.fetchMyTeams().then((r) => (myTeams.value = r))
  // 深链（Issue #70 C-2）：引用卡片在新标签页打开 /literatures?id=<id>，
  // 等首屏列表加载后定位；若目标不在当前页，再按 id 加载后追加到当前视图。
  // 文献没有详情弹窗，列表定位即可。
  if (typeof id === 'string' && id) {
    if (!list.value.some((row) => row.id === id)) {
      try {
        const linked = await literaturesApi.fetchLiterature(id)
        list.value = [...list.value, linked]
      } catch {
        // 不可见或已删除的目标保留正常文献列表，由请求拦截器显示错误。
        return
      }
    }
    await nextTick()
    // 首挂的 el-table 行渲染晚一拍（表内 store 的 data watcher 落在下一个刷新），
    // 多等几拍等行真的出来再定位；找不到就保持列表原样、不滚动。
    const findTarget = () =>
      [...document.querySelectorAll<HTMLElement>('[data-lit-id]')].find(
        (element) => element.dataset.litId === id
      )
    let target = findTarget()
    for (let i = 0; i < 5 && !target; i += 1) {
      await nextTick()
      target = findTarget()
    }
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
})
</script>

<template>
  <div class="pg">
    <PageHead title="文献">
      <template #actions>
        <el-button type="primary" @click="openCreate">上传文献</el-button>
      </template>
    </PageHead>

    <div class="pg-toolbar">
      <el-select
        v-model="filters.readStatus"
        placeholder="阅读状态"
        clearable
        class="filter-status"
        @change="applyFilters"
      >
        <el-option
          v-for="(label, key) in READ_STATUS_LABEL"
          :key="key"
          :label="label"
          :value="key"
        />
      </el-select>
      <el-input
        v-model="filters.tag"
        placeholder="按标签过滤"
        clearable
        class="filter-tag"
        @keyup.enter="applyFilters"
        @clear="applyFilters"
      />
      <span class="pg-spacer"></span>
      <el-input
        v-model="filters.keyword"
        placeholder="按标题搜索"
        clearable
        class="pg-search"
        @keyup.enter="applyFilters"
        @clear="applyFilters"
      />
    </div>

    <section class="panel gx-panel">
      <div v-if="loading && list.length === 0" class="pg-skeleton" aria-label="正在加载文献">
        <i v-for="n in 5" :key="n"></i>
      </div>
      <EmptyState v-else-if="list.length === 0" :icon="BookOpen" tint="sky" title="还没有登记文献">
        <el-button type="primary" @click="openCreate">上传文献</el-button>
      </EmptyState>
      <template v-else>
        <el-table
          :data="list"
          :row-class-name="
            ({ row }: { row: LiteratureItem }) => (row.id === linkedId ? 'lit-linked' : '')
          "
        >
          <el-table-column label="标题" min-width="240">
            <template #default="{ row }">
              <span :data-lit-id="row.id" class="lit-title">{{ row.title }}</span>
              <div v-if="row.tags.length > 0" class="lit-tags">
                <span
                  v-for="tag in row.tags"
                  :key="tag"
                  class="gx-chip gx-chip--neutral gx-chip--bare"
                >
                  {{ tag }}
                </span>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="来源" min-width="220">
            <template #default="{ row }">
              <!-- 外链与附件各自独立展示：同时登记两者时都要可见（Issue #95） -->
              <div v-if="row.sourceUrl" class="source-row">
                <a :href="row.sourceUrl" target="_blank" rel="noopener" class="file-link">
                  <Link :size="13" aria-hidden="true" />
                  外链
                </a>
              </div>
              <div v-if="row.fileUrl" class="source-row">
                <a
                  :href="row.fileUrl"
                  target="_blank"
                  rel="noopener"
                  :download="row.fileName"
                  class="file-link file-download"
                  :title="`点击下载：${row.fileName}（${formatFileSize(row.fileSize)}）`"
                >
                  <Paperclip :size="13" aria-hidden="true" />
                  <span class="file-name">{{ row.fileName }}</span>
                  <span class="file-size">({{ formatFileSize(row.fileSize) }})</span>
                  <span class="file-action">下载</span>
                </a>
              </div>
              <span v-if="!row.sourceUrl && !row.fileUrl" class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="阅读状态" width="130">
            <template #default="{ row }">
              <el-select
                :model-value="row.readStatus"
                size="small"
                class="read-status-select"
                @change="(status: ReadStatus) => handleReadStatusChange(row, status)"
              >
                <el-option
                  v-for="(label, key) in READ_STATUS_LABEL"
                  :key="key"
                  :label="label"
                  :value="key"
                />
              </el-select>
            </template>
          </el-table-column>
          <el-table-column label="登记人" width="120">
            <template #default="{ row }">
              <UserLink :id="row.uploaderId" :name="row.uploaderName">
                <span>{{ row.uploaderName }}</span>
              </UserLink>
            </template>
          </el-table-column>
          <el-table-column prop="createdAt" label="登记时间" width="170" />
          <el-table-column label="操作" width="180" fixed="right">
            <template #default="{ row }">
              <!-- 有附件时提供显式下载入口；download 属性让同源文件按原文件名落盘（Issue #95） -->
              <el-button
                v-if="row.fileId"
                link
                type="primary"
                tag="a"
                :href="row.fileUrl"
                :download="row.fileName"
              >
                下载
              </el-button>
              <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
              <el-button link type="danger" @click="handleRemove(row)">删除</el-button>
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

    <!-- 登记 / 编辑文献 -->
    <el-dialog
      v-model="dialogVisible"
      :title="dialogMode === 'create' ? '登记文献' : '编辑文献'"
      width="560px"
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="80px">
        <el-form-item label="标题" prop="title">
          <el-input
            v-model="form.title"
            maxlength="300"
            placeholder="如：Attention Is All You Need"
          />
        </el-form-item>
        <el-form-item label="关联项目">
          <el-select
            v-model="form.projectId"
            clearable
            filterable
            class="full-width"
            placeholder="选填"
          >
            <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="外链" prop="sourceUrl">
          <el-input
            v-model="form.sourceUrl"
            maxlength="500"
            placeholder="https://…（与附件至少填一个）"
          />
        </el-form-item>
        <el-form-item label="附件">
          <!-- C-4 统一上传：拖拽或点选，文件先传文件接口拿到 id 再随文献保存 -->
          <el-upload
            class="upload-zone"
            drag
            :accept="UPLOAD_ACCEPT"
            :show-file-list="false"
            :disabled="!!form.fileId"
            :http-request="handleUpload"
          >
            <div v-if="form.fileName" class="upload-file" @click.stop>
              <Paperclip :size="14" aria-hidden="true" />
              <span class="upload-name">{{ form.fileName }}</span>
              <el-button link type="danger" @click="clearAttachment">移除</el-button>
            </div>
            <div v-else class="upload-drop">
              <Upload :size="20" aria-hidden="true" />
              <b>点击或拖拽文件到此处</b>
              <span>50MB 以内，白名单格式</span>
            </div>
          </el-upload>
        </el-form-item>
        <el-form-item label="标签">
          <el-select
            v-model="form.tags"
            multiple
            filterable
            allow-create
            default-first-option
            class="full-width"
            placeholder="输入后回车创建，最多 10 个"
          >
            <el-option v-for="tag in form.tags" :key="tag" :label="tag" :value="tag" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="dialogLoading" @click="handleSubmit">
          {{ dialogMode === 'create' ? '登记' : '保存' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.filter-status {
  width: 120px;
}

.filter-tag {
  width: 140px;
}

.lit-title {
  font-weight: 600;
  color: var(--gx-ink);
}

/* 深链高亮行（Issue #70 C-2）：从引用卡片跳进来时定位到的那条 */
:deep(.el-table tr.lit-linked td.el-table__cell) {
  background: rgb(37 99 235 / 10%);
}

.lit-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}
.lit-tags .gx-chip {
  height: 20px;
  padding: 0 8px;
}

.file-link {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  color: var(--gx-cobalt);
  text-decoration: none;
}

.file-link:hover {
  text-decoration: underline;
}

/* 来源列：外链与附件分行展示，避免同时存在时互相挤占 */
.source-row + .source-row {
  margin-top: 4px;
}

.file-download {
  max-width: 100%;
}

.file-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-size {
  flex: none;
  font-size: 12px;
  color: var(--gx-ink-3);
}

/* 「下载」提示：让入口一眼看出是下载而非在线预览 */
.file-action {
  flex: none;
  padding: 0 6px;
  font-size: 12px;
  color: var(--gx-cobalt-deep);
  background: rgb(37 99 235 / 11%);
  border-radius: 9px;
}

.muted {
  font-size: 12px;
  color: var(--gx-ink-3);
}

.read-status-select {
  width: 100px;
}

.full-width {
  width: 100%;
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgb(95 106 142 / 16%);
}

/* 附件上传：面板里的一块浅色拖拽区，不是卡片套卡片 */
.upload-zone {
  width: 100%;
}
.upload-drop {
  display: grid;
  justify-items: center;
  gap: 2px;
  padding: 10px 0;
  color: var(--gx-ink-3);
}
.upload-drop svg {
  color: var(--gx-ink-4);
}
.upload-drop b {
  margin-top: 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--gx-ink-2);
}
.upload-drop span {
  font-size: 12px;
}
.upload-file {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: var(--gx-ink);
}
.upload-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
