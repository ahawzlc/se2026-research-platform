<script setup lang="ts">
import { computed, toRef } from 'vue'
import { Award, BadgeCheck, FileCheck2, Stamp, type LucideIcon } from '@lucide/vue'
import IconTile from '@/components/glass/IconTile.vue'
import { useLoop } from '@/components/glass/useLoop'

// 成果登记与审批：成果卡从一叠摊开，右侧审批走到「已通过」
const props = defineProps<{ active: boolean }>()
const { step } = useLoop(toRef(props, 'active'), 4, 2300)

interface Achievement {
  type: string
  title: string
  state: string
  cls: string
  icon: LucideIcon
  tint: 'amber' | 'coral' | 'teal'
}

const ACH: Achievement[] = [
  {
    type: '论文',
    title: 'EdgeBench: 端侧推理的延迟-精度权衡',
    state: '已投稿',
    cls: 'gx-chip--cobalt',
    icon: FileCheck2,
    tint: 'teal'
  },
  {
    type: '专利',
    title: '一种端侧推理任务的调度方法',
    state: '已受理',
    cls: 'gx-chip--amber',
    icon: Award,
    tint: 'amber'
  },
  {
    type: '软著',
    title: 'Labloom 课题组协作管理软件',
    state: '已登记',
    cls: 'gx-chip--violet',
    icon: BadgeCheck,
    tint: 'coral'
  }
]

const FILL = [0, 0.5, 1, 1]
const fill = computed(() => FILL[step.value] ?? 0)
const STEPS = ['提交上报', '组长审批', '结果']
const current = computed(() => Math.min(step.value, 2))
</script>

<template>
  <div class="ld-stage bloom">
    <span class="ld-word bloom-word" aria-hidden="true">bloom</span>

    <header class="ld-cap bloom-cap gx-rise" style="--i: 0">
      <h2>成果登记与审批</h2>
      <p>成果可提交上报审批；立项同样由课题组审批。</p>
    </header>

    <div class="ld-layer bloom-fan" style="--d: 100; --z: 2">
      <div class="gx-rise" style="--i: 1">
        <div class="fan" :class="{ 'is-open': step >= 1 }">
          <article
            v-for="(item, index) in ACH"
            :key="item.type"
            class="ach gx-panel gx-tight"
            :style="{ '--i': index }"
          >
            <IconTile :icon="item.icon" :tint="item.tint" :size="38" />
            <b>{{ item.type }}</b>
            <p>{{ item.title }}</p>
            <span class="gx-chip" :class="item.cls">{{ item.state }}</span>
          </article>
        </div>
      </div>
    </div>

    <div class="ld-layer bloom-approval" style="--d: 70; --z: 1">
      <div class="gx-rise" style="--i: 2">
        <div class="approval gx-panel" :class="{ 'is-done': step >= 2 }">
          <header class="ph">
            <IconTile :icon="Stamp" tint="teal" :size="34" />
            <b>上报审批</b>
            <span class="gx-muted">沈一舟 提交 · 论文</span>
          </header>
          <div class="steps">
            <div
              v-for="(name, index) in STEPS"
              :key="name"
              class="node"
              :class="{ 'is-on': index <= current, 'is-last': index === 2 }"
            >
              <i></i>
              <span>{{ name }}</span>
            </div>
            <div class="track"><i :style="{ transform: `scaleX(${fill})` }"></i></div>
          </div>
          <div class="result">
            <span class="who">
              <b>周屿</b>
              审批
            </span>
            <span class="stamp">已通过</span>
          </div>
          <footer class="rules">
            <span class="gx-chip gx-chip--bare">不可自审</span>
            <span class="gx-chip gx-chip--bare">跨课题组不可见</span>
            <span class="gx-chip gx-chip--bare">驳回后可重新提交</span>
          </footer>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bloom-word {
  right: -30px;
  bottom: -92px;
}
.bloom-cap {
  left: 0;
  top: 84px;
}
.bloom-fan {
  left: 80px;
  top: 280px;
  width: 620px;
  height: 380px;
}
.bloom-approval {
  right: 0;
  top: 176px;
  width: 450px;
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

.fan {
  position: relative;
  width: 100%;
  height: 100%;
}
.ach {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 252px;
  padding: 18px;
  border-radius: var(--gx-r-lg);
  translate: -50% -50%;
  transform: translate(calc((var(--i) - 1) * 34px), calc((var(--i) - 1) * (var(--i) - 1) * 10px))
    rotate(calc((var(--i) - 1) * 5deg));
  transition: transform 760ms var(--gx-ease);
}
.ach:nth-child(2) {
  z-index: 3;
}
.ach:nth-child(1),
.ach:nth-child(3) {
  z-index: 1;
}
.fan.is-open .ach {
  transform: translate(calc((var(--i) - 1) * 178px), calc((var(--i) - 1) * (var(--i) - 1) * 26px))
    rotate(calc((var(--i) - 1) * 7deg));
}
.ach b {
  display: block;
  margin-top: 12px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-ink-3);
}
.ach p {
  margin: 3px 0 12px;
  min-height: 57px;
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--gx-ink);
}

.approval {
  position: relative;
  border-radius: var(--gx-r-xl);
}
.steps {
  position: relative;
  display: flex;
  justify-content: space-between;
  margin: 18px 28px 0;
  padding: 0;
  list-style: none;
}
.node {
  position: relative;
  z-index: 1;
  display: grid;
  justify-items: center;
  gap: 7px;
  width: 90px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-ink-3);
  transition: color 300ms ease;
}
.node i {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: rgb(255 255 255 / 70%);
  box-shadow: inset 0 0 0 1.5px rgb(95 106 142 / 35%);
  transition:
    background-color 400ms ease,
    box-shadow 400ms ease;
}
.node.is-on {
  color: var(--gx-ink);
}
.node.is-on i {
  background: linear-gradient(135deg, var(--gx-cobalt), var(--gx-indigo));
  box-shadow:
    0 0 0 4px rgb(79 70 229 / 14%),
    0 6px 12px -6px rgb(37 99 235 / 60%);
}
.node.is-last.is-on i {
  background: linear-gradient(135deg, var(--gx-teal), #0d9488);
  box-shadow:
    0 0 0 4px rgb(45 212 191 / 18%),
    0 6px 12px -6px rgb(13 148 136 / 60%);
}
.track {
  position: absolute;
  left: 45px;
  right: 45px;
  top: 15px;
  height: 3px;
  margin: 0;
  border-radius: 2px;
  background: rgb(95 106 142 / 18%);
  overflow: hidden;
}
.track i {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, var(--gx-cobalt), var(--gx-teal));
  transform-origin: left center;
  transition: transform 700ms var(--gx-ease);
}
.result {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 18px 28px 0;
  padding: 14px 16px;
  border-radius: 16px;
  background: rgb(255 255 255 / 46%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 80%);
}
.who {
  font-size: 13.5px;
  color: var(--gx-ink-2);
}
.who b {
  font-weight: 700;
  color: var(--gx-ink);
}
.stamp {
  padding: 3px 12px;
  border: 2px solid var(--gx-teal);
  border-radius: 9px;
  font-size: 15px;
  font-weight: 800;
  letter-spacing: 0.08em;
  color: #0f766e;
  opacity: 0;
  transform: scale(1.7) rotate(-14deg);
  transition:
    transform 460ms var(--gx-ease),
    opacity 200ms ease;
}
.approval.is-done .stamp {
  opacity: 1;
  transform: scale(1) rotate(-8deg);
}
.rules {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 28px 18px;
}

@media (max-width: 900px), (max-height: 600px) {
  /* 窄屏不做扇面，成果卡竖排 */
  .bloom-fan {
    height: auto;
  }
  .fan {
    display: grid;
    gap: 12px;
    height: auto;
  }
  .ach,
  .fan.is-open .ach {
    position: static;
    translate: none;
    transform: none;
    width: 100%;
  }
  .ach p {
    min-height: 0;
  }
  .bloom-approval {
    width: 100%;
  }
}
</style>
