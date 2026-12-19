<script setup lang="ts">
import { toRef } from 'vue'
import { CalendarDays, Check, MapPin, Sparkles, SquareKanban } from '@lucide/vue'
import AvatarStack from '@/components/glass/AvatarStack.vue'
import IconTile from '@/components/glass/IconTile.vue'
import { useLoop } from '@/components/glass/useLoop'

// 会议与 AI 纪要：纪要逐行生成，待办飞进任务看板
const props = defineProps<{ active: boolean }>()
const { step, cycle } = useLoop(toRef(props, 'active'), 4, 2100)

const LINES = [
  { key: '主题', text: '端侧推理延迟测量方案的复现结果', at: 0 },
  { key: '主题', text: 'INT8 与 FP16 的延迟、精度对比', at: 0 },
  { key: '结论', text: 'INT8 量化后延迟降低 38%，精度损失小于 1%', at: 1 },
  { key: '待办', text: '补测 3 组基线延迟数据', who: '许知远', at: 2 },
  { key: '待办', text: '更新甘特图并同步组内', who: '林晚晴', at: 2 }
]
</script>

<template>
  <div class="ld-stage meet">
    <span class="ld-word meet-word" aria-hidden="true">meet</span>

    <header class="ld-cap meet-cap gx-rise" style="--i: 0">
      <h2>会议与 AI 纪要</h2>
      <p>纪要分主题、结论、待办；待办一键转成看板任务。</p>
    </header>

    <div class="ld-layer meet-card" style="--d: 90; --z: 2">
      <div class="gx-rise" style="--i: 1">
        <div class="mcard gx-panel">
          <div class="mcard-date">
            <b>周四</b>
            <span>14:00</span>
            <em>12/18</em>
          </div>
          <div class="mcard-body">
            <p class="mcard-title">第 8 次组会</p>
            <div class="mcard-meta">
              <MapPin :size="13" aria-hidden="true" />
              新水 302
            </div>
            <div class="mcard-meta">
              <CalendarDays :size="13" aria-hidden="true" />
              会前 1 小时提醒
            </div>
            <AvatarStack
              :names="['沈一舟', '林晚晴', '周屿', '许知远', '郭清越']"
              :size="22"
              :max="4"
            />
          </div>
        </div>
      </div>
    </div>

    <div class="ld-layer meet-minutes" style="--d: 60; --z: 1">
      <div class="gx-rise" style="--i: 2">
        <div class="minutes gx-panel">
          <header class="ph">
            <IconTile :icon="Sparkles" tint="violet" :size="34" />
            <b>AI 纪要</b>
            <span class="gx-chip gx-chip--violet gx-chip--bare">已生成</span>
          </header>
          <div :key="cycle" class="m-body">
            <div
              v-for="line in LINES"
              :key="line.text"
              class="mline"
              :class="{ 'is-on': step >= line.at }"
            >
              <span class="mkey" :class="`mkey--${line.key}`">{{ line.key }}</span>
              <p class="typed">{{ line.text }}</p>
              <span v-if="line.who" class="mwho">@ {{ line.who }}</span>
            </div>
          </div>
          <footer class="m-foot">
            <Check :size="14" aria-hidden="true" />
            待办可一键转为任务
          </footer>
        </div>
      </div>
    </div>

    <div class="ld-layer meet-board" style="--d: 130; --z: 3">
      <div class="gx-rise" style="--i: 3">
        <div class="mini-board gx-panel">
          <header class="ph">
            <IconTile :icon="SquareKanban" tint="teal" :size="32" />
            <b>任务看板</b>
            <span class="gx-muted">待办</span>
          </header>
          <div class="mb-body">
            <div class="fly" :class="{ 'is-fly': step >= 3 }">
              <span class="gx-chip gx-chip--violet">待办</span>
              <p>补测 3 组基线延迟数据</p>
              <div class="tcard-foot"><span class="mwho">@ 许知远</span></div>
            </div>
            <div class="mb-ghost"></div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.meet-word {
  left: -40px;
  top: -66px;
}
.meet-cap {
  left: 40px;
  bottom: 84px;
}
.meet-card {
  left: 40px;
  top: 130px;
  width: 356px;
}
.meet-minutes {
  left: 410px;
  top: 88px;
  width: 610px;
}
.meet-board {
  right: 16px;
  bottom: 56px;
  width: 300px;
}

.ph {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 18px 10px;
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

.mcard {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 18px;
  border-radius: var(--gx-r-lg);
}
.mcard-date {
  display: grid;
  justify-items: center;
  width: 84px;
  padding: 10px 6px;
  border-radius: 16px;
  background: linear-gradient(150deg, rgb(37 99 235 / 14%), rgb(79 70 229 / 14%));
  font-family: var(--gx-font-display);
  line-height: 1.15;
}
.mcard-date b {
  font-size: 12px;
  font-weight: 700;
  color: var(--gx-cobalt-deep);
}
.mcard-date span {
  font-size: 22px;
  font-weight: 800;
  color: var(--gx-ink);
}
.mcard-date em {
  font-style: normal;
  font-size: 12px;
  font-weight: 600;
  color: var(--gx-ink-3);
}
.mcard-title {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 700;
  color: var(--gx-ink);
}
.mcard-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12.5px;
  color: var(--gx-ink-3);
}
.mcard-body .gx-stack {
  margin-top: 10px;
}

.minutes {
  border-radius: var(--gx-r-xl);
}
.m-body {
  display: grid;
  gap: 9px;
  padding: 4px 18px 10px;
}
.mline {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-height: 30px;
  padding: 6px 12px;
  border-radius: 12px;
  background: rgb(255 255 255 / 44%);
  opacity: 0;
  transform: translateY(6px);
  transition:
    opacity 260ms ease,
    transform 360ms var(--gx-ease);
}
.mline.is-on {
  opacity: 1;
  transform: none;
}
.mkey {
  flex: none;
  padding: 1px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--gx-cobalt-deep);
  background: rgb(37 99 235 / 11%);
}
.mkey--结论 {
  color: #0f766e;
  background: rgb(45 212 191 / 16%);
}
.mkey--待办 {
  color: #92400e;
  background: rgb(251 191 36 / 22%);
}
.typed {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: clip;
  font-size: 14px;
  color: var(--gx-ink);
  width: 0;
}
.mline.is-on .typed {
  animation: meet-type 1.1s steps(26, end) forwards;
}
.mline.is-on .typed::after {
  content: '';
  display: inline-block;
  width: 2px;
  height: 1.05em;
  margin-left: 2px;
  background: var(--gx-indigo);
  vertical-align: -0.18em;
  animation: meet-caret 1.1s steps(1, end) forwards;
}
@keyframes meet-type {
  from {
    width: 0;
  }
  to {
    width: 100%;
  }
}
@keyframes meet-caret {
  0%,
  88% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}
.mwho {
  flex: none;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-indigo);
}
.m-foot {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 30px 14px;
  font-size: 12.5px;
  color: var(--gx-ink-3);
}

.mini-board {
  border-radius: var(--gx-r-lg);
}
.mb-body {
  position: relative;
  padding: 4px 16px 16px;
}
.mb-ghost {
  height: 86px;
  border-radius: 14px;
  background: rgb(255 255 255 / 30%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 70%);
}
.fly {
  position: absolute;
  z-index: 2;
  top: 4px;
  left: 16px;
  right: 16px;
  padding: 11px 12px 10px;
  border-radius: 14px;
  background: rgb(255 255 255 / 86%);
  box-shadow:
    0 1px 0 rgb(255 255 255 / 95%) inset,
    0 22px 34px -18px rgb(30 41 92 / 50%);
  opacity: 0;
  transform: translate(-250px, -190px) scale(0.92) rotate(-4deg);
  transition:
    transform 760ms var(--gx-ease),
    opacity 260ms ease;
}
.fly.is-fly {
  opacity: 1;
  transform: none;
}
.fly p {
  margin: 7px 0 6px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--gx-ink);
}
.fly .gx-chip {
  height: 22px;
  font-size: 11.5px;
}

@media (max-width: 900px), (max-height: 600px) {
  .meet-card,
  .meet-minutes,
  .meet-board {
    width: 100%;
  }
  .meet-minutes {
    order: 2;
  }
  .meet-board {
    order: 3;
  }
  .fly {
    transform: translate(0, -40px) scale(0.96);
  }
}
</style>
