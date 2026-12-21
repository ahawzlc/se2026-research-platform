<script setup lang="ts">
/**
 * 个人画像的活跃热力图（GitHub 贡献图样式）。
 *
 * 两种档位共用同一套网格，区别只在「给不给数字」：
 *   - full   完全可见：颜色分档 + hover 显示日期与事件数（含六维拆分）+ 图例；
 *   - coarse 仅粗粒度：同样的方格形状与颜色，但**没有**数字、提示与图例。
 *
 * 为什么 coarse 仍保留完整形状：形状是「一眼就能看出来」的信息，
 * 藏不住也没必要藏；真正敏感的是具体计数，所以粗粒度只砍数字。
 *
 * 布局：53 列 × 7 行，列是周、行是周一到周日。
 * 用 CSS grid 的 `grid-auto-flow: column` + `grid-template-rows: repeat(7, 1fr)`
 * 让 days 数组（按日期升序）自然按列填充，不必在模板里手动分组。
 */
import { computed } from 'vue'

export interface HeatmapDay {
  date: string
  level: number
  count?: number
  counts?: Record<string, number>
}

const props = withDefaults(
  defineProps<{
    days: HeatmapDay[]
    months?: { column: number; label: string }[]
    /** full 才给提示与图例 */
    mode?: 'full' | 'coarse'
    /** 选中某天：传入北京日，父组件负责拉明细；不传则不可点选 */
    selectDay?: (date: string) => void
  }>(),
  { mode: 'full', months: () => [] }
)

/** 六维中文名（与参与足迹板块一致） */
const DIM_LABEL: Record<string, string> = {
  task: '任务推进',
  achievement: '成果沉淀',
  milestone: '里程碑',
  meeting: '会议参与',
  literature: '文献积累',
  discussion: '讨论交流'
}

const detailed = computed(() => props.mode === 'full')

/** 一行提示文案：日期 + 事件数 + 六维拆分 */
function tipOf(day: HeatmapDay): string {
  if (!detailed.value) return ''
  const count = day.count ?? 0
  if (count === 0) return `${day.date} · 无活动`
  const parts = Object.entries(day.counts ?? {})
    .filter(([, value]) => value > 0)
    .map(([key, value]) => `${DIM_LABEL[key] ?? key} ${value}`)
  return [`${day.date} · ${count} 个事件`, ...parts].join('｜')
}

/** 顶部月份标签：只在对应列上打标 */
const monthMarks = computed(() => props.months ?? [])

/** 图例的 5 个色块 */
const LEGEND_LEVELS = [0, 1, 2, 3, 4]
</script>

<template>
  <div class="heatmap" :class="`heatmap--${mode}`">
    <div class="heatmap-scroll">
      <div class="heatmap-months" aria-hidden="true">
        <span
          v-for="mark in monthMarks"
          :key="`${mark.column}-${mark.label}`"
          class="heatmap-month"
          :style="{ gridColumnStart: mark.column + 1 }"
        >
          {{ mark.label }}
        </span>
      </div>

      <div class="heatmap-body">
        <div class="heatmap-weekdays" aria-hidden="true">
          <span>一</span>
          <span></span>
          <span>三</span>
          <span></span>
          <span>五</span>
          <span></span>
          <span>日</span>
        </div>

        <div
          class="heatmap-grid"
          role="img"
          :aria-label="
            detailed
              ? `最近一年的活跃热力图，共 ${days.length} 天`
              : '最近一年的活跃热力图（仅显示概况）'
          "
        >
          <el-tooltip
            v-for="day in days"
            :key="day.date"
            :content="tipOf(day)"
            :disabled="!detailed"
            placement="top"
            :show-after="120"
          >
            <span
              class="heatmap-cell"
              :class="{ 'is-clickable': detailed && selectDay }"
              :data-level="day.level"
              :role="detailed && selectDay ? 'button' : undefined"
              :tabindex="detailed && selectDay ? 0 : undefined"
              @click="detailed && selectDay && selectDay(day.date)"
              @keydown.enter="detailed && selectDay && selectDay(day.date)"
            />
          </el-tooltip>
        </div>
      </div>
    </div>

    <div v-if="detailed" class="heatmap-legend" aria-hidden="true">
      <span>少</span>
      <span v-for="level in LEGEND_LEVELS" :key="level" class="heatmap-cell" :data-level="level" />
      <span>多</span>
    </div>
  </div>
</template>

<style scoped>
.heatmap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 100%;
}
.heatmap-scroll {
  overflow-x: auto;
  padding-bottom: 2px;
}

/* 月份标签与方格列对齐：同样是 53 列 */
.heatmap-months {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 12px;
  gap: 3px;
  margin-left: 26px; /* 让出星期列 */
  height: 16px;
  font-size: 11px;
  color: var(--gx-ink-3);
}
.heatmap-month {
  white-space: nowrap;
}

.heatmap-body {
  display: flex;
  gap: 6px;
}
.heatmap-weekdays {
  display: grid;
  grid-template-rows: repeat(7, 12px);
  gap: 3px;
  width: 20px;
  font-size: 10px;
  line-height: 12px;
  color: var(--gx-ink-3);
  text-align: right;
}

/* 7 行 × 自动列：days 按日期升序，正好一列一周 */
.heatmap-grid {
  display: grid;
  grid-template-rows: repeat(7, 12px);
  grid-auto-flow: column;
  grid-auto-columns: 12px;
  gap: 3px;
}

.heatmap-cell {
  width: 12px;
  height: 12px;
  border-radius: 3px;
  background: rgb(95 106 142 / 10%);
  transition: background-color 160ms ease;
}
/* 5 档色阶：与设计令牌的靛蓝主色同族，由浅到深 */
.heatmap-cell[data-level='1'] {
  background: rgb(37 99 235 / 25%);
}
.heatmap-cell[data-level='2'] {
  background: rgb(37 99 235 / 45%);
}
.heatmap-cell[data-level='3'] {
  background: rgb(37 99 235 / 68%);
}
.heatmap-cell[data-level='4'] {
  background: rgb(37 99 235 / 92%);
}

/* 可点选：给一点反馈，键盘聚焦也要看得见 */
.heatmap-cell.is-clickable {
  cursor: pointer;
}
.heatmap-cell.is-clickable:hover,
.heatmap-cell.is-clickable:focus-visible {
  outline: 2px solid rgb(37 99 235 / 55%);
  outline-offset: 1px;
}

.heatmap-legend {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  font-size: 11px;
  color: var(--gx-ink-3);
}

/* 粗粒度：不显示图例（模板里已 v-if），这里再压一下方格的对比度 */
.heatmap--coarse .heatmap-cell[data-level='0'] {
  background: rgb(95 106 142 / 10%);
}
</style>
