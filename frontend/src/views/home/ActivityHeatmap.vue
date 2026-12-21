<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ArrowUpRight } from '@lucide/vue'
import IconTile from '@/components/glass/IconTile.vue'
import { ICONS } from '@/components/glass/icons'
import { DIMENSIONS, DIM_TINT } from '@/views/landing/participation'
import type { Footprint } from '@/api/stats'
import type { HeatDayEvent } from './dash'
import { hhmm, weekdayOf } from './format'

// 参与足迹：近一年每天的协作动作次数（GET /stats/footprint，按北京日聚合），
// 格子的深浅即当天的动作数；选中某一天后向个人 dashboard 要这一天的明细。
const props = defineProps<{
  footprint: Footprint
  /** 传入北京日（yyyy-MM-dd），返回这一天里的协作动作；失败时返回空数组走兜底文案 */
  loadDay: (date: string) => Promise<HeatDayEvent[]>
}>()

interface Day {
  key: string
  /** 北京日 yyyy-MM-dd */
  date: string
  count: number
  level: number
  today: boolean
}

const WEEKS = 53
const startOf = (value: Date): Date =>
  new Date(value.getFullYear(), value.getMonth(), value.getDate())
const today = startOf(new Date())
const first = startOf(new Date())
first.setDate(first.getDate() - ((first.getDay() + 6) % 7) - 7 * (WEEKS - 1))

/** 接口只回传有动作的日子：yyyy-MM-dd → 当天的各维度计数 */
const countOfDay = computed(() => {
  const map = new Map<string, { total: number }>()
  for (const day of props.footprint.list) map.set(day.date, day)
  return map
})
const levelOf = (count: number): number =>
  count === 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : count <= 4 ? 3 : 4

const grid = computed<{ weeks: (Day | null)[][]; months: { label: string; span: number }[] }>(
  () => {
    const counts = countOfDay.value
    const grid: (Day | null)[][] = []
    /* 月份标签落在「含当月 1 号」的那一列上，宽度按覆盖的周数计 */
    const monthLabels: { label: string; span: number }[] = []
    for (let w = 0; w < WEEKS; w++) {
      const weekStart = new Date(first)
      weekStart.setDate(weekStart.getDate() + w * 7)
      let firstDay: Date | null = null
      for (let d = 0; d < 7; d++) {
        const date = new Date(weekStart)
        date.setDate(date.getDate() + d)
        if (date.getDate() === 1) {
          firstDay = date
          break
        }
      }
      if (firstDay && firstDay <= today) {
        monthLabels.push({ label: `${firstDay.getMonth() + 1}月`, span: 1 })
      } else if (monthLabels.length) {
        monthLabels[monthLabels.length - 1].span += 1
      }
      const column: (Day | null)[] = []
      for (let d = 0; d < 7; d++) {
        const date = new Date(weekStart)
        date.setDate(date.getDate() + d)
        if (date < first || date > today) {
          column.push(null)
          continue
        }
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
          date.getDate()
        ).padStart(2, '0')}`
        const count = counts.get(key)?.total ?? 0
        column.push({
          key,
          date: key,
          count,
          level: levelOf(count),
          today: date.getTime() === today.getTime()
        })
      }
      grid.push(column)
    }
    return { weeks: grid, months: monthLabels }
  }
)
const weeks = computed(() => grid.value.weeks)
const months = computed(() => grid.value.months)
const cells = computed(() => weeks.value.flat())
const last = computed(() => Math.max(0, cells.value.length - 1))

const total = computed(() => props.footprint.total)
const dims = computed(() =>
  DIMENSIONS.map((dim) => ({ ...dim, count: props.footprint.totals?.[dim.key] ?? 0 }))
)
const maxDim = computed(() => Math.max(1, ...dims.value.map((dim) => dim.count)))

const selected = ref<string | null>(null)
const selectedDay = computed(
  () =>
    cells.value.find((cell): cell is Day => cell !== null && cell.key === selected.value) ?? null
)
const dayLabel = (day: Day): string =>
  `${Number(day.date.slice(5, 7))}月${Number(day.date.slice(8, 10))}日 ${weekdayOf(day.date)}`

/* 选中某一天：动作明细按天缓存，接口失败或没有明细时给出兜底文案 */
const dayCache = new Map<string, HeatDayEvent[]>()
const dayLoading = ref(false)
const dayEvents = ref<HeatDayEvent[]>([])
watch(selected, async (key) => {
  const day = selectedDay.value
  dayEvents.value = []
  if (!day) return
  const cached = dayCache.get(day.date)
  if (cached) {
    dayEvents.value = cached
    return
  }
  dayLoading.value = true
  try {
    const events = await props.loadDay(day.date)
    dayCache.set(day.date, events)
    if (selected.value === key) dayEvents.value = events
  } catch {
    dayCache.set(day.date, [])
  } finally {
    dayLoading.value = false
  }
})

/* 漫游焦点：整张图只有一个 Tab 停靠点，方向键在格子间移动 */
const scroller = ref<HTMLElement | null>(null)
const cursor = ref(0)
onMounted(() => {
  cursor.value = last.value
  // 窄屏放不下整年时，停在最近的那几周
  if (scroller.value) scroller.value.scrollLeft = scroller.value.scrollWidth
})
function onKey(event: KeyboardEvent): void {
  const steps: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }
  const step =
    event.key === 'Home' ? -last.value : event.key === 'End' ? last.value : steps[event.key]
  if (step === undefined) return
  event.preventDefault()
  const next = Math.min(last.value, Math.max(0, cursor.value + step))
  cursor.value = next
  ;(event.currentTarget as HTMLElement | null)
    ?.querySelector<HTMLElement>(`[data-i="${next}"]`)
    ?.focus()
}
</script>

<template>
  <section class="panel panel--12 gx-panel hm" aria-labelledby="h-footprint">
    <header class="panel-head">
      <IconTile :icon="ICONS.Radar" :size="34" />
      <h2 id="h-footprint">参与足迹</h2>
      <span class="hm-total">
        近一年
        <b class="gx-num">{{ total }}</b>
        次协作动作
      </span>
      <router-link class="panel-more" to="/contribution">
        参与度分析
        <ArrowUpRight :size="13" aria-hidden="true" />
      </router-link>
    </header>

    <div class="hm-body">
      <div class="hm-main">
        <div ref="scroller" class="hm-scroll">
          <div class="hm-chart">
            <div class="hm-months" aria-hidden="true">
              <span v-for="(month, index) in months" :key="index" :style="{ '--span': month.span }">
                {{ month.label }}
              </span>
            </div>
            <div class="hm-days" aria-hidden="true">
              <span>一</span>
              <span></span>
              <span>三</span>
              <span></span>
              <span>五</span>
              <span></span>
              <span></span>
            </div>
            <div
              class="hm-grid"
              role="group"
              aria-label="近一年每天的协作动作，方向键在格子间移动，回车选中某一天"
              @keydown="onKey"
            >
              <div v-for="(week, w) in weeks" :key="w" class="hm-week">
                <template v-for="(day, d) in week" :key="d">
                  <span v-if="!day" class="hm-blank" aria-hidden="true"></span>
                  <button
                    v-else
                    type="button"
                    class="hm-cell"
                    :class="[
                      `lv-${day.level}`,
                      {
                        'is-today': day.today,
                        'is-selected': day.key === selected,
                        'is-edge': w >= WEEKS - 5
                      }
                    ]"
                    :data-i="w * 7 + d"
                    :data-tip="`${dayLabel(day)} · ${day.count} 次`"
                    :tabindex="w * 7 + d === cursor ? 0 : -1"
                    :aria-pressed="day.key === selected"
                    :aria-label="`${dayLabel(day)}，${day.count} 次协作动作`"
                    @click="selected = selected === day.key ? null : day.key"
                    @focus="cursor = w * 7 + d"
                  ></button>
                </template>
              </div>
            </div>
          </div>
        </div>

        <div class="hm-foot">
          <span class="hm-legend" aria-hidden="true">
            少
            <i class="lv-0"></i>
            <i class="lv-1"></i>
            <i class="lv-2"></i>
            <i class="lv-3"></i>
            <i class="lv-4"></i>
            多
          </span>
        </div>
      </div>

      <aside class="hm-side" aria-live="polite">
        <template v-if="selectedDay">
          <div class="hm-side-head">
            <b>{{ dayLabel(selectedDay) }}</b>
            <button type="button" class="hm-clear" @click="selected = null">返回</button>
          </div>
          <p class="hm-count">
            <b class="gx-num">{{ selectedDay.count }}</b>
            次协作动作
          </p>
          <ul v-if="dayEvents.length" class="hm-events">
            <li v-for="(event, index) in dayEvents" :key="index">
              <span class="row">
                <i
                  class="row-dot"
                  :style="{ background: DIM_TINT[event.dim] }"
                  aria-hidden="true"
                ></i>
                <span class="row-body">
                  <b>{{ event.title }}</b>
                  <span>{{ event.projectName }}</span>
                </span>
                <em class="gx-num">{{ hhmm(event.at) }}</em>
              </span>
            </li>
          </ul>
          <div v-else-if="dayLoading" class="pg-skeleton" aria-hidden="true">
            <i v-for="n in 3" :key="n"></i>
          </div>
          <p v-else class="is-empty">当天 {{ selectedDay.count }} 次协作动作。</p>
        </template>
        <template v-else>
          <b class="hm-side-title">按维度</b>
          <ul class="hm-bars">
            <li v-for="dim in dims" :key="dim.key" :style="{ '--c': DIM_TINT[dim.key] }">
              <span class="hm-bar-label">{{ dim.label }}</span>
              <span class="hm-bar" aria-hidden="true">
                <i :style="{ width: `${(dim.count / maxDim) * 100}%` }"></i>
              </span>
              <b class="gx-num">{{ dim.count }}</b>
            </li>
          </ul>
        </template>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.hm {
  --cell: 12px;
  --gap: 3px;
}
.hm-total {
  font-size: 12.5px;
  color: var(--gx-ink-3);
}
.hm-total b {
  margin: 0 2px;
  font-size: 15px;
  color: var(--gx-ink);
}

.hm-body {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 14px 26px;
}
.hm-main {
  flex: 1 1 600px;
  min-width: 0;
}
/* 悬浮提示画在格子下方，留在滚动容器的内边距里，不会被裁掉 */
.hm-scroll {
  margin: -6px -4px -32px;
  padding: 6px 4px 32px;
  overflow-x: auto;
  scrollbar-width: thin;
  container-type: inline-size;
}
.hm-chart {
  /* 格子随容器收缩：整年刚好放满（留出左边星期列的 12px 与 8px 间隔），窄到 8px 以下才横向滚动 */
  --cell: max(8px, min(13px, calc((100cqi - 21px - var(--gap) * 52) / 53)));
  display: grid;
  grid-template-columns: 12px auto;
  gap: 4px 8px;
  width: max-content;
}
.hm-months {
  display: flex;
  gap: var(--gap);
  grid-column: 2;
}
.hm-months span {
  flex: none;
  width: calc((var(--cell) + var(--gap)) * var(--span) - var(--gap));
  font-size: 12px;
  line-height: 1.3;
  white-space: nowrap;
  color: var(--gx-ink-3);
}
.hm-days {
  display: grid;
  grid-template-rows: repeat(7, var(--cell));
  gap: var(--gap);
  grid-column: 1;
  font-size: 12px;
  line-height: var(--cell);
  color: var(--gx-ink-3);
}
.hm-grid {
  grid-column: 2;
  display: flex;
  gap: var(--gap);
}
.hm-week {
  display: grid;
  grid-template-rows: repeat(7, var(--cell));
  gap: var(--gap);
}
.hm-cell {
  position: relative;
  width: var(--cell);
  height: var(--cell);
  padding: 0;
  border: 0;
  border-radius: 3.5px;
  background: rgb(37 99 235 / 9%);
  cursor: pointer;
  transition:
    transform 140ms var(--gx-ease),
    background-color 140ms ease;
}
.hm-cell:hover {
  transform: scale(1.3);
  z-index: 2;
}
.lv-1 {
  background: rgb(37 99 235 / 30%);
}
.lv-2 {
  background: rgb(37 99 235 / 52%);
}
.lv-3 {
  background: rgb(37 99 235 / 76%);
}
.lv-4 {
  background: linear-gradient(135deg, var(--gx-cobalt), var(--gx-indigo));
}
.hm-cell.is-today {
  box-shadow: inset 0 0 0 1.5px var(--gx-indigo);
}
.hm-cell.is-selected,
.hm-cell:focus-visible {
  outline: 2px solid var(--gx-indigo);
  outline-offset: 1px;
}
.hm-cell::after {
  content: attr(data-tip);
  position: absolute;
  top: calc(100% + 6px);
  left: 50%;
  z-index: 6;
  padding: 4px 9px;
  border-radius: 8px;
  background: rgb(20 26 58 / 88%);
  box-shadow: 0 8px 18px -10px rgb(20 26 58 / 60%);
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
  color: #fff;
  pointer-events: none;
  opacity: 0;
  transform: translateX(-50%);
  transition: opacity 120ms ease;
}
.hm-cell.is-edge::after {
  right: 0;
  left: auto;
  transform: none;
}
.hm-cell:hover::after,
.hm-cell:focus-visible::after {
  opacity: 1;
}

.hm-side {
  flex: 0 1 250px;
  min-width: 220px;
  padding-top: 2px;
}
.hm-side-title,
.hm-side-head b {
  font-size: 13px;
  font-weight: 700;
  color: var(--gx-ink);
}
.hm-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.hm-clear {
  padding: 2px 8px;
  border: 0;
  border-radius: 999px;
  background: rgb(255 255 255 / 56%);
  font-size: 12px;
  font-weight: 600;
  color: var(--gx-ink-2);
  cursor: pointer;
  transition: background-color 160ms ease;
}
.hm-clear:hover {
  background: rgb(255 255 255 / 84%);
  color: var(--gx-ink);
}
.hm-count {
  margin: 4px 0 6px;
  font-size: 12.5px;
  color: var(--gx-ink-3);
}
.hm-count b {
  margin-right: 2px;
  font-size: 15px;
  color: var(--gx-ink);
}
.hm-bars {
  display: grid;
  gap: 3px;
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}
.hm-bars li {
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr) 28px;
  align-items: center;
  gap: 10px;
  height: 23px;
  font-size: 12.5px;
  color: var(--gx-ink-2);
}
.hm-bar-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hm-bar {
  height: 8px;
  overflow: hidden;
  border-radius: 4px;
  background: rgb(95 106 142 / 10%);
}
.hm-bar i {
  display: block;
  height: 100%;
  border-radius: 4px;
  background: var(--c);
  transform-origin: left center;
  animation: hm-grow 520ms var(--gx-ease) both;
}
.hm-bars li b {
  font-size: 12.5px;
  color: var(--gx-ink);
}

.hm-foot {
  display: flex;
  justify-content: flex-end;
  margin-top: 4px;
}
.hm-legend {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 3px;
  margin-top: 2px;
  font-size: 12px;
  color: var(--gx-ink-3);
}
.hm-legend i {
  width: 10px;
  height: 10px;
  border-radius: 3px;
}

@keyframes hm-grow {
  from {
    transform: scaleX(0);
  }
}

@media (max-width: 900px) {
  .hm-side {
    flex-basis: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .hm-cell,
  .hm-bar i {
    animation: none;
    transition: none;
  }
  .hm-cell:hover {
    transform: none;
  }
}
</style>
