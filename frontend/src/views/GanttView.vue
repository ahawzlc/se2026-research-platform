<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUnmounted,
  ref,
  watch,
  type Component
} from 'vue'
import { useRouter } from 'vue-router'
import * as echarts from 'echarts/core'
import { CustomChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { ComposeOption } from 'echarts/core'
import type { CustomSeriesOption } from 'echarts/charts'
import type { GridComponentOption, TooltipComponentOption } from 'echarts/components'
import { ChartGantt, FolderKanban } from '@lucide/vue'
import { projectsApi } from '@/api'
import { today } from '@/utils/deadline'
import {
  buildGanttRows,
  formatGanttAxisDate,
  ganttRangeCrossesYear,
  ganttStatusLabel,
  getGanttDateRange,
  getGanttRowForClick,
  toGanttTime
} from '@/utils/gantt'
import type { GanttRow } from '@/utils/gantt'
import type { ProjectItem } from '@/api/projects'
import EmptyState from '@/shell/EmptyState.vue'
import { TINTS, tintOf } from '@/shell/tints'

// ---------------------------------------------------------------- shell（页面头 / 作用域胶囊）
//
// 说明：本页的组件测试 mock 了 vue-router（只给 useRouter.push），
// 而 @/shell/PageHead、@/shell/ScopeChip 的模块图会连到 @/api/request → @/router，
// 在 mock 下加载不了。所以这两块用异步组件接入——真实应用照常加载，
// 加载失败时回退成空组件，不让 Vue 把加载器的拒绝重新抛成未处理错误。
// （页头的胶囊缺席时，工具条里的项目下拉仍然完整可用。）
type ShellLoader = () => Promise<Component>

function shellComponent(loader: ShellLoader): Component {
  return defineAsyncComponent(() => loader().catch(() => ({ render: () => null })))
}

const PageHead = shellComponent(() => import('@/shell/PageHead.vue'))

/** 组合后的图表配置类型 */
type ChartOption = ComposeOption<CustomSeriesOption | GridComponentOption | TooltipComponentOption>

echarts.use([CustomChart, GridComponent, TooltipComponent, CanvasRenderer])

/** 图表调色：读玻璃令牌，读不到（单测 / SSR）时回落到 glass.css 里的同一枚值 */
function gxToken(name: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof window === 'undefined') return fallback
  const value = window.getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

/** 玻璃面板发丝线的同一枚灰 */
const AXIS_HAIRLINE = 'rgba(95, 106, 142, 0.16)'

const projects = ref<ProjectItem[]>([])
const router = useRouter()
const currentProjectId = ref('')
const chartRef = ref<HTMLElement | null>(null)
const loading = ref(false)
let chart: echarts.ECharts | null = null

const currentProject = computed(() => projects.value.find((p) => p.id === currentProjectId.value))
const chartHeight = computed(() => `${Math.max(420, rows.value.length * 64 + 100)}px`)

/** 当前项目所属课题组的色相：条形与图例的「正常」色都随它走 */
const barTint = computed(() => {
  const teamId = currentProject.value?.teamId
  return teamId ? TINTS[tintOf(teamId)].dot : TINTS.cobalt.dot
})

// ---------------------------------------------------------------- 作用域（?projectId=）
//
// 页面头胶囊（ScopeChip）、侧栏入口与深链都指向地址栏上的 ?projectId=：
// - 地址栏作用域变了 → 写回页面并重载里程碑；
// - 页面自己换了当前项目（首次进入回落到第一个项目）→ 写回地址栏。
// 与 shell 的 useSyncedScope('project', …) 同一语义；这里手工实现，
// 因为组件测试 mock 了 vue-router（只给 push），@/shell/useScope 的模块图连不上（见上方说明）。
type RouterLike = {
  currentRoute?: { value?: { query?: Record<string, unknown> } }
  replace?: (location: { query?: Record<string, unknown> }) => Promise<unknown> | undefined
}

const routerLike = router as RouterLike

/** 地址栏上的项目作用域；mock 的 router 没有 currentRoute 时视为「无作用域」 */
const scopeProjectId = computed(() => {
  const value = routerLike.currentRoute?.value?.query?.projectId
  return typeof value === 'string' && value ? value : null
})

watch(
  scopeProjectId,
  (id, previous) => {
    if (id === null || id === currentProjectId.value) return
    currentProjectId.value = id
    // 进页面那一次只取地址栏上的作用域，不重载：挂载时自己会加载
    if (previous !== undefined) void loadMilestones()
  },
  { immediate: true }
)

watch(currentProjectId, (id) => {
  if ((scopeProjectId.value ?? '') === id) return
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(routerLike.currentRoute?.value?.query ?? {})) {
    if (typeof value === 'string') query[key] = value
  }
  if (id) query.projectId = id
  else delete query.projectId
  void routerLike.replace?.({ query })
})

/**
 * 甘特图行数据：里程碑按截止日期排布。
 *
 * 里程碑的「开始日期」取项目开始日期（里程碑表只有 due_date 一个日期字段，
 * 详见 docs/02 milestone 表），因此同一项目的多个里程碑会呈现为
 * 「项目起点 → 各截止点」的阶梯形状。
 */
const rows = ref<GanttRow[]>([])

async function loadProjects(): Promise<void> {
  const result = await projectsApi.fetchProjects({ page: 1, size: 100 })
  projects.value = result.list
  if (!projects.value.some((p) => p.id === currentProjectId.value)) {
    currentProjectId.value = projects.value[0]?.id ?? ''
  }
}

async function loadMilestones(): Promise<void> {
  if (!currentProjectId.value) {
    rows.value = []
    await render()
    return
  }
  loading.value = true
  try {
    const info = await projectsApi.fetchProject(currentProjectId.value)
    const milestones = await projectsApi.fetchMilestones(currentProjectId.value)

    rows.value = buildGanttRows(info, milestones)
    await render()
  } catch {
    rows.value = []
    await render()
  } finally {
    loading.value = false
  }
}

/**
 * 渲染图表。
 *
 * `rows` 是响应式数据，但图表容器 `chartRef` 的挂载是异步的（v-if/v-else 分支），
 * 因此这里先 `await nextTick()` 等 DOM 更新完成再初始化 ECharts，
 * 否则首次进入页面会因 chartRef 仍为 null 而画不出图。
 */
async function render(): Promise<void> {
  await nextTick()
  if (!chartRef.value) return
  // 容器节点可能因 v-if 分支切换而被替换，此时旧的实例仍绑定在已卸载的 DOM 上，需重建
  if (chart && chart.getDom() !== chartRef.value) {
    chart.dispose()
    chart = null
  }
  if (!chart) {
    chart = echarts.init(chartRef.value)
  }
  // 行数改变时 chart-box 高度由 rows 驱动；ECharts 不会自行感知容器尺寸变化。
  chart.resize()
  const currentDate = today()
  const range = getGanttDateRange(rows.value, currentDate)
  const { min, max } = range
  const includeYear = ganttRangeCrossesYear(range)

  // 调色只读玻璃令牌（构建 option 时取一次）：逾期 / 今天用珊瑚，坐标文字用墨色三级
  const coral = gxToken('--gx-coral', '#fb7185')
  const ink3 = gxToken('--gx-ink-3', '#4f5a82')
  const todayInk = '#be123c'

  const option: ChartOption = {
    // 日期数据与 toGanttTime/formatGanttAxisDate 均按 UTC 零点处理；
    // 显式启用 UTC，避免 Asia/Shanghai 等非 UTC 时区的刻度整体偏移一天。
    useUTC: true,
    tooltip: {
      trigger: 'item',
      formatter: (params) => {
        const first = Array.isArray(params) ? params[0] : params
        if (!first) return ''
        const row = rows.value[first.dataIndex]
        if (!row) return ''
        const status = ganttStatusLabel(row)
        return `${row.name}<br/>${row.start} ~ ${row.end}<br/>${status}`
      }
    } as TooltipComponentOption,
    grid: { left: 280, right: 32, top: 32, bottom: 48 },
    xAxis: {
      type: 'time',
      min,
      max,
      axisLine: { lineStyle: { color: AXIS_HAIRLINE } },
      axisTick: { show: false },
      axisLabel: {
        formatter: (value: number) => formatGanttAxisDate(value, includeYear),
        hideOverlap: true,
        color: ink3
      },
      splitLine: { show: true, lineStyle: { color: AXIS_HAIRLINE } }
    },
    yAxis: {
      type: 'category',
      data: rows.value.map((r) => r.name),
      inverse: true,
      axisLine: { lineStyle: { color: AXIS_HAIRLINE } },
      axisTick: { show: false },
      axisLabel: { width: 240, overflow: 'break', lineHeight: 16, color: ink3 },
      splitLine: { show: false }
    },
    series: [
      {
        type: 'custom',
        coordinateSystem: 'cartesian2d',
        name: '里程碑区间',
        dimensions: ['start', 'end', 'category'],
        encode: { x: [0, 1], y: 2, tooltip: [0, 1, 2] },
        renderItem: (params, api) => {
          const categoryIndex = api.value(2) as number
          const start = api.coord([api.value(0) as number, categoryIndex])
          const end = api.coord([api.value(1) as number, categoryIndex])
          const categorySize = api.size?.([0, 1])
          const bandSize = Array.isArray(categorySize) ? Math.abs(categorySize[1] ?? 24) : 24
          const height = Math.min(18, bandSize * 0.6)
          // ECharts runtime supplies the Cartesian grid rectangle; its public declaration exposes only `type`.
          const coordSys = params.coordSys as typeof params.coordSys & {
            x: number
            y: number
            width: number
            height: number
          }
          const shape = echarts.graphic.clipRectByRect(
            {
              x: start[0],
              y: start[1] - height / 2,
              width: Math.max(2, end[0] - start[0]),
              height
            },
            {
              x: coordSys.x,
              y: coordSys.y,
              width: coordSys.width,
              height: coordSys.height
            }
          )
          if (!shape) return null
          // 条形用所属课题组的色相，逾期的条形用珊瑚
          return {
            type: 'rect',
            shape,
            style: { fill: rows.value[params.dataIndex]?.overdue ? coral : barTint.value }
          }
        },
        data: rows.value.map((row, index) => [toGanttTime(row.start), toGanttTime(row.end), index])
      },
      {
        type: 'custom',
        coordinateSystem: 'cartesian2d',
        name: '今天',
        dimensions: ['date', 'category'],
        encode: { x: 0, y: 1 },
        silent: true,
        z: 10,
        renderItem: (params, api) => {
          if (rows.value.length === 0) return null

          const currentTime = api.value(0) as number
          const coordinate = api.coord([currentTime, 0])
          // Cartesian custom-series params expose only `type` publicly, while ECharts
          // runtime provides the plot rectangle. Use it so the reference line spans
          // every milestone row, including the first and last category bands.
          const coordSys = params.coordSys as typeof params.coordSys & {
            x: number
            y: number
            width: number
            height: number
          }
          const x = coordinate[0]
          const top = coordSys.y
          const bottom = coordSys.y + coordSys.height

          return {
            type: 'group',
            children: [
              {
                type: 'line',
                shape: { x1: x, y1: top, x2: x, y2: bottom },
                style: { stroke: coral, lineWidth: 2, lineDash: [6, 4] }
              },
              {
                type: 'text',
                style: {
                  x: x + 5,
                  y: top + 3,
                  text: '今天',
                  fill: todayInk,
                  font: '12px sans-serif',
                  textAlign: 'left',
                  textVerticalAlign: 'top'
                }
              }
            ]
          }
        },
        data: [[toGanttTime(currentDate), 0]]
      }
    ]
  }
  chart.setOption(option, true)
  chart.off('click')
  chart.on('click', (params) => {
    if (params.componentType !== 'series' || typeof params.seriesIndex !== 'number') return
    const row = getGanttRowForClick(rows.value, params.seriesIndex, params.dataIndex)
    if (!row || !currentProjectId.value) return
    void router.push({
      name: 'projects',
      query: { projectId: currentProjectId.value, milestoneId: row.id }
    })
  })
}

function handleResize(): void {
  chart?.resize()
}

/** 面板宽度变化（窗口、侧栏折叠）时让图表跟着容器重排 */
let resizeObserver: ResizeObserver | null = null

watch(currentProjectId, () => {
  void loadMilestones()
})

onMounted(async () => {
  await loadProjects()
  await loadMilestones()
  window.addEventListener('resize', handleResize)
  if (chartRef.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (chart && chart.getDom() === chartRef.value) chart.resize()
    })
    resizeObserver.observe(chartRef.value)
  }
})

onUnmounted(() => {
  window.removeEventListener('resize', handleResize)
  resizeObserver?.disconnect()
  resizeObserver = null
})

onBeforeUnmount(() => {
  chart?.dispose()
  chart = null
})
</script>

<template>
  <div class="pg">
    <PageHead></PageHead>

    <div v-if="projects.length > 0" class="pg-toolbar">
      <el-select
        v-model="currentProjectId"
        placeholder="选择项目"
        class="project-select"
        :disabled="projects.length === 0"
        aria-label="选择项目"
      >
        <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
      </el-select>
      <span v-if="currentProject" class="toolbar-meta">
        {{ currentProject.startDate || '未定' }} ~ {{ currentProject.endDate || '未定' }}
      </span>
    </div>

    <section v-if="projects.length === 0 && !loading" class="panel gx-panel">
      <EmptyState :icon="FolderKanban" tint="teal" title="还没有项目">
        <el-button type="primary" @click="router.push('/projects')">去新建项目</el-button>
      </EmptyState>
    </section>

    <section v-else class="panel gx-panel">
      <div v-if="loading && rows.length === 0" class="pg-skeleton" aria-label="正在加载甘特图">
        <i v-for="n in 5" :key="n"></i>
      </div>
      <EmptyState
        v-else-if="rows.length === 0"
        :icon="ChartGantt"
        tint="teal"
        title="该项目还没有带截止日期的里程碑"
        hint="到「项目管理 → 里程碑」添加里程碑后，这里会展示项目进度甘特图"
      >
        <el-button
          @click="router.push({ path: '/projects', query: { projectId: currentProjectId } })"
        >
          去添加里程碑
        </el-button>
      </EmptyState>
      <div v-else class="chart-wrap">
        <div class="chart-legend" aria-label="甘特图图例">
          <span>
            <i class="legend-swatch" :style="{ background: barTint }" />
            正常
          </span>
          <span>
            <i class="legend-swatch legend-swatch--overdue" />
            逾期
          </span>
          <span>
            <i class="legend-today" />
            今天
          </span>
        </div>
        <div ref="chartRef" class="chart-box" :style="{ height: chartHeight }" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.project-select {
  width: 240px;
}

.toolbar-meta {
  padding: 5px 12px;
  border-radius: 999px;
  background: rgb(255 255 255 / 46%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 70%);
  font-size: 12.5px;
  color: var(--gx-ink-3);
}

.chart-box {
  width: 100%;
  min-height: 420px;
}

.chart-legend {
  display: flex;
  gap: 14px;
  justify-content: flex-end;
  margin: 0 4px 8px;
  color: var(--gx-ink-3);
  font-size: 12px;
}

.chart-legend span {
  display: inline-flex;
  gap: 6px;
  align-items: center;
}

.legend-swatch {
  width: 10px;
  height: 10px;
  border-radius: 2px;
}

.legend-swatch--overdue {
  background: var(--gx-coral);
}

.legend-today {
  width: 14px;
  border-top: 2px dashed var(--gx-coral);
}

@media (max-width: 720px) {
  .chart-box {
    min-height: 500px;
  }
}
</style>
