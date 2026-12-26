<script setup lang="ts">
/**
 * 引用选择器（Issue #70 C-2）。
 *
 * 用途：在消息输入框里挑一个「项目 / 成果 / 文献 / 任务」挂到这条消息上。
 * 选中的结果通过 `modelValue` 回传（类型 + id + 标题），由调用方拼进发消息请求。
 *
 * 设计要点：
 *   1. **搜索用后端接口**（GET /conversations/refs/search）——
 *      只返回当前用户可见的对象，跨组的东西根本不会出现在候选里；
 *   2. **按类型分组**（项目 / 成果 / 文献 / 任务），避免一坨列表看不出是什么；
 *   3. 选中后可取消（点「取消引用」）。
 */
import { computed, ref, watch } from 'vue'
import { Link2, Search } from '@lucide/vue'
import { conversationsApi } from '@/api'
import type { MessageRefSearchItem, MessageRefType } from '@/api/conversations'
import EmptyState from '@/shell/EmptyState.vue'

/** 选中的引用 */
export type SelectedRef = {
  type: MessageRefType
  id: string
  title: string
  projectName: string
}

withDefaults(
  defineProps<{
    /** 当前选中的引用；null 表示未引用 */
    modelValue: SelectedRef | null
    /** 是否禁用（如讨论区只读时） */
    disabled?: boolean
  }>(),
  { modelValue: null, disabled: false }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: SelectedRef | null): void
}>()

const dialogVisible = ref(false)
const keyword = ref('')
const loading = ref(false)
const candidates = ref<MessageRefSearchItem[]>([])

const TYPE_LABEL: Record<MessageRefType, string> = {
  project: '项目',
  achievement: '成果',
  literature: '文献',
  task: '任务'
}

/** 按类型分组 */
const groups = computed(() => {
  const map = new Map<MessageRefType, MessageRefSearchItem[]>()
  for (const item of candidates.value) {
    if (!map.has(item.type)) map.set(item.type, [])
    map.get(item.type)!.push(item)
  }
  return [...map.entries()].map(([type, items]) => ({
    type,
    label: TYPE_LABEL[type],
    items
  }))
})

async function loadCandidates(): Promise<void> {
  loading.value = true
  try {
    candidates.value = await conversationsApi.fetchMessageRefs({
      keyword: keyword.value.trim() || undefined
    })
  } catch {
    // 提示由拦截器统一处理
  } finally {
    loading.value = false
  }
}

/** 打开对话框 */
function open(): void {
  dialogVisible.value = true
  void loadCandidates()
}

/** 选中一个引用 */
function select(item: MessageRefSearchItem): void {
  emit('update:modelValue', {
    type: item.type,
    id: item.id,
    title: item.title,
    projectName: item.projectName
  })
  dialogVisible.value = false
}

/** 取消引用 */
function clear(): void {
  emit('update:modelValue', null)
}

/** 搜索词变化 → 重新检索（防抖 300ms） */
let timer: ReturnType<typeof setTimeout> | null = null
watch(keyword, () => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    void loadCandidates()
  }, 300)
})

// 关闭时清掉搜索词，下次打开是干净的
watch(dialogVisible, (visible) => {
  if (!visible) {
    keyword.value = ''
  }
})
</script>

<template>
  <div class="ref-picker">
    <!-- 已选中的引用：显示在输入框上方 -->
    <div v-if="modelValue" class="ref-selected">
      <span class="ref-selected-type">{{ TYPE_LABEL[modelValue.type] }}</span>
      <span class="ref-title">{{ modelValue.title }}</span>
      <span v-if="modelValue.projectName" class="ref-project">
        {{ modelValue.projectName }}
      </span>
      <el-button link type="danger" size="small" @click="clear">取消引用</el-button>
    </div>

    <el-button size="small" :disabled="disabled" @click="open">
      <Link2 :size="14" aria-hidden="true" />
      <span>引用</span>
    </el-button>

    <el-dialog v-model="dialogVisible" title="引用项目 / 成果 / 文献 / 任务" width="520px">
      <el-input v-model="keyword" placeholder="搜索名称" clearable>
        <template #prefix><Search :size="14" aria-hidden="true" /></template>
      </el-input>
      <div class="ref-list">
        <div v-if="loading" class="pg-skeleton" aria-label="正在检索">
          <i v-for="n in 5" :key="n"></i>
        </div>
        <EmptyState
          v-else-if="candidates.length === 0"
          :icon="Search"
          tint="violet"
          title="没有找到可引用的内容"
        />
        <template v-else>
          <div v-for="group in groups" :key="group.type" class="ref-group">
            <div class="ref-group-title">{{ group.label }}</div>
            <div
              v-for="item in group.items"
              :key="`${group.type}-${item.id}`"
              class="ref-option"
              @click="select(item)"
            >
              <span class="ref-option-title">{{ item.title }}</span>
              <span v-if="item.projectName" class="ref-option-project">
                {{ item.projectName }}
              </span>
            </div>
          </div>
        </template>
      </div>
    </el-dialog>
  </div>
</template>

<style scoped>
.ref-picker {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
/* 已选中的引用：输入框上方的一块浅色区 */
.ref-selected {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: var(--gx-r-sm);
  background: rgb(37 99 235 / 8%);
  font-size: 12.5px;
}
.ref-selected-type {
  flex: none;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--gx-cobalt-deep);
  background: rgb(37 99 235 / 12%);
}
.ref-title {
  overflow: hidden;
  max-width: 220px;
  font-weight: 600;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ref-project {
  flex: none;
  font-size: 12px;
  color: var(--gx-ink-3);
}

.ref-list {
  max-height: 360px;
  margin-top: 12px;
  overflow-y: auto;
}
.ref-group-title {
  padding: 8px 10px 2px;
  font-size: 12px;
  font-weight: 600;
  color: var(--gx-ink-3);
}
.ref-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
  transition: background-color 160ms ease;
}
.ref-option:hover {
  background: rgb(255 255 255 / 60%);
}
.ref-option-title {
  overflow: hidden;
  font-size: 13.5px;
  color: var(--gx-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ref-option-project {
  flex: none;
  font-size: 12px;
  color: var(--gx-ink-3);
}
</style>
