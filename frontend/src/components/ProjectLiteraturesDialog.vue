<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { literaturesApi } from '@/api'
import type { LiteratureItem } from '@/api/literatures'
import { formatFileSize } from '@/utils/display'

const props = defineProps<{ projectId: string; projectName: string }>()
const visible = defineModel<boolean>({ default: false })
const list = ref<LiteratureItem[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const failed = ref(false)
const pageSize = 10
let requestId = 0
const statusLabels = { unread: '未读', reading: '阅读中', read: '已读' }

async function load(): Promise<void> {
  const currentRequest = ++requestId
  list.value = []
  failed.value = false
  loading.value = true
  try {
    const result = await literaturesApi.fetchLiteratures({
      projectId: props.projectId,
      page: page.value,
      size: pageSize
    })
    if (currentRequest !== requestId) return
    list.value = result.list
    total.value = result.total
  } catch {
    if (currentRequest === requestId) failed.value = true
  } finally {
    if (currentRequest === requestId) loading.value = false
  }
}

function changePage(value: number): void {
  page.value = value
  void load()
}

watch(
  () => [visible.value, props.projectId] as const,
  () => {
    ++requestId
    list.value = []
    total.value = 0
    failed.value = false
    loading.value = false
    page.value = 1
    if (visible.value && props.projectId) void load()
  },
  { immediate: true }
)
onBeforeUnmount(() => ++requestId)
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="`${projectName} · 项目文献`"
    width="min(960px, 94vw)"
    align-center
    class="project-literatures-dialog"
  >
    <div class="dialog-content">
      <p class="summary">仅展示关联到本项目的文献，共 {{ total }} 篇。</p>
      <el-skeleton v-if="loading" :rows="5" animated />
      <el-result v-else-if="failed" icon="error" title="项目文献加载失败">
        <template #extra><el-button @click="load">重试</el-button></template>
      </el-result>
      <el-empty v-else-if="list.length === 0" description="该项目暂无关联文献" />
      <el-table v-else :data="list" max-height="420">
        <el-table-column label="文献" min-width="240">
          <template #default="{ row }">
            <router-link
              :to="{ path: '/literatures', query: { projectId, id: row.id } }"
              class="literature-link"
            >
              {{ row.title }}
            </router-link>
            <div class="tags">
              <el-tag v-for="tag in row.tags" :key="tag" size="small" type="info">{{ tag }}</el-tag>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="来源" min-width="180">
          <template #default="{ row }">
            <div v-if="row.sourceUrl">
              <a :href="row.sourceUrl" target="_blank" rel="noopener noreferrer">外链</a>
            </div>
            <div v-if="row.fileUrl">
              <a :href="row.fileUrl" :download="row.fileName">
                {{ row.fileName }}（{{ formatFileSize(row.fileSize) }}）
              </a>
            </div>
            <span v-if="!row.sourceUrl && !row.fileUrl">—</span>
          </template>
        </el-table-column>
        <el-table-column label="阅读状态" width="100">
          <template #default="{ row }">
            {{ statusLabels[row.readStatus as keyof typeof statusLabels] }}
          </template>
        </el-table-column>
        <el-table-column prop="uploaderName" label="登记人" width="110" />
        <el-table-column prop="createdAt" label="登记时间" width="170" />
      </el-table>
      <el-pagination
        v-if="!loading && !failed && total > 0"
        class="pager"
        layout="total, prev, pager, next"
        :total="total"
        :page-size="pageSize"
        :current-page="page"
        @current-change="changePage"
      />
    </div>
    <template #footer>
      <router-link :to="{ path: '/literatures', query: { projectId } }" class="literature-link">
        在文献管理中查看本项目
      </router-link>
      <el-button @click="visible = false">关闭</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.dialog-content {
  max-height: 60vh;
  overflow: auto;
}
.summary {
  color: var(--app-text-secondary);
  margin: 0 0 16px;
}
.literature-link,
a {
  color: var(--el-color-primary);
  overflow-wrap: anywhere;
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}
.pager {
  margin-top: 16px;
  justify-content: flex-end;
}
.literature-link + .el-button {
  margin-left: 16px;
}
</style>
