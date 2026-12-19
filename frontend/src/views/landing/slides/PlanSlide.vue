<script setup lang="ts">
import { computed, toRef } from 'vue'
import { ChartGantt, Milestone, SquareKanban } from '@lucide/vue'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import IconTile from '@/components/glass/IconTile.vue'
import { useLoop } from '@/components/glass/useLoop'

// 项目与任务：一张任务卡穿过看板的三列，甘特图压在看板一角
const props = defineProps<{ active: boolean }>()
const { step } = useLoop(toRef(props, 'active'), 3, 2500)

const COLS = [
  { name: '待办', color: '#8b7cf6', cards: ['整理基线模型清单', '标注异常样本'] },
  { name: '进行中', color: '#2563eb', cards: ['训练调度策略小模型'] },
  { name: '已完成', color: '#2dd4bf', cards: ['接入延迟采集脚本', '产出第一版对比表'] }
]
const STATUS = [
  { label: '待办', cls: 'gx-chip--violet' },
  { label: '进行中', cls: 'gx-chip--cobalt' },
  { label: '已完成', cls: 'gx-chip--teal' }
]
const status = computed(() => STATUS[step.value] ?? STATUS[0])

const BARS = [
  { name: '文献调研', from: 0, w: 26, delay: 0 },
  { name: '方案设计', from: 18, w: 24, delay: 120 },
  { name: '延迟测量', from: 36, w: 30, delay: 240 },
  { name: '中期汇报', from: 62, w: 16, delay: 360 }
]
</script>

<template>
  <div class="ld-stage plan">
    <span class="ld-word plan-word" aria-hidden="true">plan</span>

    <header class="ld-cap plan-cap gx-rise" style="--i: 0">
      <h2>项目与任务</h2>
      <p>立项走审批；里程碑、甘特图与看板都在项目里。</p>
    </header>

    <div class="ld-layer plan-board" style="--d: 70; --z: 1">
      <div class="gx-rise" style="--i: 1">
        <div class="board gx-panel">
          <header class="ph">
            <IconTile :icon="SquareKanban" :size="34" />
            <b>任务看板</b>
            <span class="gx-muted">EdgeBench · 端侧推理评测</span>
          </header>
          <div class="cols">
            <div v-for="col in COLS" :key="col.name" class="col">
              <div class="col-h">
                <i :style="{ background: col.color }"></i>
                {{ col.name }}
                <em>{{ col.cards.length + (col.name === status.label ? 1 : 0) }}</em>
              </div>
              <div class="slot" aria-hidden="true"></div>
              <div v-for="card in col.cards" :key="card" class="tcard">{{ card }}</div>
            </div>
            <div class="tcard tcard--fly" :style="{ '--step': step }">
              <span class="gx-chip" :class="status.cls">{{ status.label }}</span>
              <p>补测 3 组延迟数据</p>
              <div class="tcard-foot">
                <AvatarFace name="许知远" :size="20" />
                <span>今天截止</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="ld-layer plan-gantt" style="--d: 130; --z: 3">
      <div class="gx-rise" style="--i: 2">
        <div class="gantt gx-panel">
          <header class="ph">
            <IconTile :icon="ChartGantt" tint="violet" :size="34" />
            <b>里程碑与甘特图</b>
          </header>
          <div class="g-rows">
            <div v-for="bar in BARS" :key="bar.name" class="g-row">
              <span>{{ bar.name }}</span>
              <i
                :style="{ left: `${bar.from}%`, width: `${bar.w}%`, '--delay': `${bar.delay}ms` }"
              ></i>
            </div>
          </div>
          <div class="g-axis">
            <span>11 月</span>
            <span>12 月</span>
            <span>1 月</span>
          </div>
          <footer class="g-foot">
            <Milestone :size="15" aria-hidden="true" />
            <span>里程碑 · 中期汇报 12/26</span>
            <b>今天</b>
          </footer>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.plan-word {
  left: -50px;
  bottom: -76px;
}
.plan-cap {
  left: 0;
  top: 96px;
  max-width: 420px;
}
.plan-board {
  right: 0;
  top: 104px;
  width: 750px;
}
.plan-gantt {
  left: 0;
  bottom: 44px;
  width: 470px;
}

.ph {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px 18px 12px;
  font-size: 14px;
}
.ph b {
  font-size: 15px;
  font-weight: 700;
  color: var(--gx-ink);
}
.ph > span:last-child {
  margin-left: auto;
  font-size: 12.5px;
}

.board {
  border-radius: var(--gx-r-xl);
}
.cols {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
  padding: 4px 18px 18px;
}
.col {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: 18px;
  background: rgb(255 255 255 / 40%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 70%);
}
.slot {
  flex: none;
  height: 96px;
}
.col-h {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 21px;
  font-size: 13px;
  font-weight: 600;
  color: var(--gx-ink-2);
}
.col-h i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.col-h em {
  margin-left: auto;
  font-style: normal;
  font-family: var(--gx-font-display);
  font-weight: 700;
  font-size: 13px;
  color: var(--gx-ink-3);
}
.tcard {
  padding: 11px 12px 10px;
  border-radius: 14px;
  background: rgb(255 255 255 / 72%);
  box-shadow:
    0 1px 0 rgb(255 255 255 / 95%) inset,
    0 10px 20px -14px rgb(30 41 92 / 35%);
  font-size: 13px;
  line-height: 1.4;
  color: var(--gx-ink);
}
.tcard p {
  margin: 7px 0 6px;
  font-weight: 600;
}
.tcard .gx-chip {
  height: 22px;
  font-size: 11.5px;
}
.tcard-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--gx-ink-3);
}
.tcard--fly {
  position: absolute;
  z-index: 2;
  top: 47px;
  left: 18px;
  width: calc((100% - 36px - 28px) / 3);
  transform: translateX(calc(var(--step) * (100% + 14px)));
  transition: transform 820ms var(--gx-ease);
  box-shadow:
    0 1px 0 rgb(255 255 255 / 95%) inset,
    0 1px 0 rgb(79 70 229 / 10%),
    0 22px 34px -18px rgb(30 41 92 / 50%);
}

.gantt {
  border-radius: var(--gx-r-lg);
}
.g-rows {
  display: grid;
  gap: 13px;
  padding: 8px 18px 4px 104px;
}
.g-row {
  position: relative;
  display: flex;
  align-items: center;
  height: 22px;
}
.g-row > span {
  position: absolute;
  left: -96px;
  width: 90px;
  font-size: 12.5px;
  color: var(--gx-ink-2);
  white-space: nowrap;
}
.g-row i {
  position: absolute;
  top: 3px;
  height: 16px;
  border-radius: 8px;
  background: linear-gradient(90deg, var(--gx-cobalt), var(--gx-indigo));
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 45%);
  transform: scaleX(0);
  transform-origin: left center;
  transition: transform 900ms var(--gx-ease);
  transition-delay: var(--delay, 0ms);
}
.g-row:nth-child(2) i {
  background: linear-gradient(90deg, #38bdf8, #2563eb);
}
.g-row:nth-child(3) i {
  background: linear-gradient(90deg, #8b7cf6, #4f46e5);
}
.g-row:nth-child(4) i {
  background: linear-gradient(90deg, #fdba74, #fb7185);
}
.is-in .g-row i {
  transform: scaleX(1);
}
.g-axis {
  display: flex;
  justify-content: space-between;
  margin: 8px 18px 0 104px;
  padding-top: 8px;
  border-top: 1px dashed rgb(95 106 142 / 30%);
  font-size: 11.5px;
  color: var(--gx-ink-3);
}
.g-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 18px 14px 18px;
  font-size: 12.5px;
  color: var(--gx-ink-2);
}
.g-foot b {
  margin-left: auto;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgb(37 99 235 / 11%);
  font-size: 11.5px;
  font-weight: 700;
  color: var(--gx-cobalt-deep);
}

@media (max-width: 900px), (max-height: 600px) {
  .cols {
    grid-template-columns: repeat(3, minmax(150px, 1fr));
    overflow-x: auto;
  }
  .tcard--fly {
    transition: none;
  }
  /* 窄屏列更窄，卡片会折成三行，落位相应加高 */
  .slot {
    height: 140px;
  }
  .plan-board .gx-rise,
  .plan-gantt .gx-rise {
    min-width: 0;
  }
}
</style>
