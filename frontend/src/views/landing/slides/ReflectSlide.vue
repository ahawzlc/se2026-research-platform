<script setup lang="ts">
import { computed } from 'vue'
import { ListChecks, Radar } from '@lucide/vue'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import IconTile from '@/components/glass/IconTile.vue'
import {
  ACTIVITY_LABEL,
  DEMO_MEMBERS,
  DIMENSIONS,
  DISCLAIMER,
  EXCLUSION_LABEL,
  formatNumber,
  type DimensionKey
} from '../participation'
import { useParticipationDemo } from '../useParticipationDemo'

// 参与度画像：数字来自与后端口径一致的演示模型（participation.ts），可切换成员
defineProps<{ active: boolean }>()

const { result, selected, selectedId, recent } = useParticipationDemo()

// 成员按固定顺序列出，不按数值排序
const members = computed(() =>
  DEMO_MEMBERS.map((m) => result.value.members.find((r) => r.userId === m.userId)).filter(Boolean)
)

const TINT: Record<DimensionKey, string> = {
  task: '#2563eb',
  achievement: '#fbbf24',
  milestone: '#fdba74',
  meeting: '#2dd4bf',
  literature: '#38bdf8',
  discussion: '#8b7cf6'
}

const bars = computed(() =>
  DIMENSIONS.map((d) => {
    const cell = selected.value?.dims[d.key]
    return {
      key: d.key,
      label: d.label,
      pct: Math.round((cell?.normalized ?? 0) * 100),
      raw: cell?.raw ?? 0,
      color: TINT[d.key]
    }
  })
)
const ledger = computed(() => recent.value.slice(0, 4))
const clock = (at: string) => at.slice(11, 16)
</script>

<template>
  <div class="ld-stage reflect">
    <span class="ld-word reflect-word" aria-hidden="true">reflect</span>

    <header class="ld-cap reflect-cap gx-rise" style="--i: 0">
      <h2>参与度画像</h2>
      <p>协作过程自动留痕，汇成仅供参考的参与度画像。</p>
    </header>

    <div class="ld-layer reflect-panel" style="--d: 70; --z: 1">
      <div class="gx-rise" style="--i: 1">
        <div class="profile gx-panel">
          <header class="ph">
            <IconTile :icon="Radar" :size="34" />
            <b>参与度画像</b>
            <span class="gx-chip gx-chip--amber gx-chip--bare">仅供参考</span>
          </header>
          <div class="members">
            <button
              v-for="member in members"
              :key="member!.userId"
              type="button"
              class="member"
              :class="{ 'is-on': member!.userId === selectedId }"
              @click="selectedId = member!.userId"
            >
              <AvatarFace :name="member!.name" :size="24" />
              <span>{{ member!.name }}</span>
            </button>
          </div>
          <ul class="bars">
            <li v-for="bar in bars" :key="bar.key">
              <span class="bar-label">{{ bar.label }}</span>
              <i class="bar-track">
                <b :style="{ width: `${bar.pct}%`, background: bar.color }"></b>
              </i>
              <span class="bar-val gx-num">{{ formatNumber(bar.raw, 1) }}</span>
            </li>
          </ul>
          <p class="disclaimer">{{ DISCLAIMER }}</p>
        </div>
      </div>
    </div>

    <div class="ld-layer reflect-ledger" style="--d: 130; --z: 3">
      <div class="gx-rise" style="--i: 2">
        <div class="ledger gx-panel">
          <header class="ph">
            <IconTile :icon="ListChecks" tint="violet" :size="34" />
            <b>最近留痕</b>
          </header>
          <ul>
            <li v-for="event in ledger" :key="event.id">
              <div class="lg-main">
                <span class="lg-time gx-num">{{ clock(event.at) }}</span>
                <span class="lg-type">{{ ACTIVITY_LABEL[event.type] }}</span>
                <span class="lg-title">{{ event.title }}</span>
              </div>
              <span class="gx-chip" :class="event.counted ? 'gx-chip--teal' : 'gx-chip--coral'">
                {{
                  event.counted
                    ? `计入 +${formatNumber(event.countedWeight, 1)}`
                    : EXCLUSION_LABEL[event.reason ?? 'revoked']
                }}
              </span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.reflect-word {
  left: 40px;
  bottom: -78px;
}
.reflect-cap {
  right: 0;
  top: 96px;
}
.reflect-panel {
  left: 0;
  top: 104px;
  width: 700px;
}
.reflect-ledger {
  right: 0;
  top: 240px;
  width: 360px;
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
  font-size: 12px;
}

.profile {
  border-radius: var(--gx-r-xl);
}
.members {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 2px 18px 4px;
}
.member {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px 0 5px;
  border: 0;
  border-radius: 999px;
  background: rgb(255 255 255 / 44%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 80%);
  font-size: 13px;
  cursor: pointer;
  transition:
    background-color 200ms ease,
    box-shadow 200ms ease;
}
.member em {
  font-style: normal;
  font-size: 11.5px;
  color: var(--gx-ink-3);
}
.member:hover {
  background: rgb(255 255 255 / 70%);
}
.member.is-on {
  background: linear-gradient(135deg, rgb(37 99 235 / 16%), rgb(79 70 229 / 14%));
  box-shadow: inset 0 0 0 1.5px var(--gx-indigo);
}
.bars {
  display: grid;
  gap: 11px;
  margin: 10px 0 0;
  padding: 6px 34px 6px 20px;
  list-style: none;
}
.bars li {
  display: grid;
  grid-template-columns: 84px 1fr 52px;
  align-items: center;
  gap: 12px;
}
.bar-label {
  font-size: 13.5px;
  color: var(--gx-ink-2);
}
.bar-track {
  position: relative;
  height: 12px;
  border-radius: 6px;
  background: rgb(95 106 142 / 12%);
  overflow: hidden;
}
.bar-track b {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: 6px;
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 45%);
  transition: width 640ms var(--gx-ease);
}
.bar-val {
  font-size: 14px;
  text-align: right;
  color: var(--gx-ink);
}
.disclaimer {
  margin: 8px 0 0;
  padding: 10px 18px 14px;
  border-top: 1px dashed rgb(95 106 142 / 26%);
  font-size: 12px;
  line-height: 1.6;
  color: var(--gx-ink-3);
}

.ledger {
  border-radius: var(--gx-r-lg);
}
.ledger ul {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 2px 14px 14px;
  list-style: none;
}
.ledger li {
  display: grid;
  gap: 5px;
  padding: 9px 11px;
  border-radius: 12px;
  background: rgb(255 255 255 / 48%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 80%);
}
.ledger li > .gx-chip {
  justify-self: start;
  height: 21px;
  font-size: 11px;
}
.lg-main {
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
  font-size: 12.5px;
}
.lg-time {
  color: var(--gx-ink-3);
  font-size: 12px;
}
.lg-type {
  flex: none;
  font-weight: 600;
  color: var(--gx-indigo);
}
.lg-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--gx-ink-2);
}

@media (max-width: 900px), (max-height: 600px) {
  .reflect-panel,
  .reflect-ledger {
    width: 100%;
  }
}
</style>
