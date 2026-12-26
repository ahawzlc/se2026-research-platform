<script setup lang="ts">
import { computed, toRef } from 'vue'
import { BookOpen, FileText, Link2, Tags } from '@lucide/vue'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import IconTile from '@/components/glass/IconTile.vue'
import { useLoop } from '@/components/glass/useLoop'

// 文献沉淀：一篇文献的阅读状态流转，上传卡片压在清单一角
const props = defineProps<{ active: boolean }>()
const { step } = useLoop(toRef(props, 'active'), 3, 2400)

const READ = [
  { label: '未读', cls: 'gx-chip--neutral' },
  { label: '阅读中', cls: 'gx-chip--sky' },
  { label: '已读', cls: 'gx-chip--teal' }
]
const read = computed(() => READ[step.value] ?? READ[0])

const ITEMS = [
  {
    title: 'EdgeBench: 端侧推理的延迟-精度权衡',
    meta: '2026 · 预印本',
    tags: ['端侧推理', '基准测试'],
    who: '林晚晴'
  },
  {
    title: '移动端大模型量化方法综述',
    meta: '2025 · 期刊',
    tags: ['量化'],
    who: '许知远'
  },
  {
    title: 'Energy-Aware Scheduling on Heterogeneous SoCs',
    meta: '2024 · 会议',
    tags: ['调度'],
    who: '郭清越'
  },
  {
    title: '校园场景下的无线感知数据集',
    meta: '2024 · 数据集',
    tags: ['数据集', '无线感知'],
    who: '周屿'
  }
]
</script>

<template>
  <div class="ld-stage read">
    <span class="ld-word read-word" aria-hidden="true">read</span>

    <header class="ld-cap read-cap gx-rise" style="--i: 0">
      <h2>文献沉淀</h2>
      <p>文献挂在课题组与项目下，附件或外链，带标签与阅读状态。</p>
    </header>

    <div class="ld-layer read-list" style="--d: 70; --z: 1">
      <div class="gx-rise" style="--i: 1">
        <div class="list gx-panel">
          <header class="ph">
            <IconTile :icon="BookOpen" :size="34" />
            <b>文献</b>
            <span class="gx-muted">EdgeBench · 端侧推理评测</span>
          </header>
          <ul>
            <li v-for="(item, index) in ITEMS" :key="item.title">
              <IconTile
                :icon="index % 2 ? Link2 : FileText"
                :tint="index % 2 ? 'teal' : 'sky'"
                :size="36"
              />
              <div class="it">
                <p>{{ item.title }}</p>
                <div class="it-meta">
                  <span>{{ item.meta }}</span>
                  <span v-for="tag in item.tags" :key="tag" class="tag"># {{ tag }}</span>
                </div>
              </div>
              <div class="it-side">
                <span v-if="index === 0" class="gx-chip read-state" :class="read.cls">
                  {{ read.label }}
                </span>
                <span v-else-if="index === 1" class="gx-chip gx-chip--sky">阅读中</span>
                <span v-else class="gx-chip gx-chip--neutral">未读</span>
                <div class="it-who">
                  <AvatarFace :name="item.who" :size="20" />
                  <span>{{ item.who }}</span>
                </div>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <div class="ld-layer read-upload" style="--d: 130; --z: 3">
      <div class="gx-rise" style="--i: 2">
        <div class="upload gx-panel">
          <IconTile :icon="FileText" tint="peach" :size="40" />
          <div class="up-body">
            <p class="up-title">上传文献</p>
            <p class="up-sub">PDF 附件或外链</p>
            <div class="up-file">
              <span class="up-name">edgebench-2026.pdf</span>
              <span class="up-size">2.4 MB</span>
              <i></i>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="ld-layer read-tags" style="--d: 150; --z: 4">
      <div class="gx-rise" style="--i: 3">
        <div class="tags gx-panel gx-float">
          <Tags :size="15" aria-hidden="true" />
          <span class="gx-chip gx-chip--cobalt gx-chip--bare"># 端侧推理</span>
          <span class="gx-chip gx-chip--violet gx-chip--bare"># 延迟测量</span>
          <span class="gx-chip gx-chip--teal gx-chip--bare"># 基准测试</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.read-word {
  right: -40px;
  top: -78px;
}
.read-cap {
  left: 0;
  bottom: 92px;
  max-width: 310px;
}
.read-list {
  left: 352px;
  top: 104px;
  width: 620px;
}
.read-upload {
  left: 60px;
  top: 64px;
  width: 296px;
}
.read-tags {
  right: 96px;
  bottom: 176px;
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
.list {
  border-radius: var(--gx-r-xl);
}
.list ul {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 4px 18px 18px;
  list-style: none;
}
.list li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 16px;
  background: rgb(255 255 255 / 56%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 78%);
}
.it {
  flex: 1;
  min-width: 0;
}
.it p {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
  color: var(--gx-ink);
}
.it-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--gx-ink-3);
}
.tag {
  padding: 1px 8px;
  border-radius: 999px;
  background: rgb(79 70 229 / 9%);
  font-size: 11.5px;
  font-weight: 600;
  color: #4338ca;
}
.it-side {
  display: grid;
  justify-items: end;
  gap: 5px;
}
.read-state {
  transition:
    background-color 360ms ease,
    color 360ms ease;
}
.it-who {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--gx-ink-3);
}

.upload {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 16px;
  border-radius: var(--gx-r-lg);
}
.up-body {
  flex: 1;
  min-width: 0;
}
.up-title {
  margin: 2px 0 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--gx-ink);
}
.up-sub {
  margin: 0 0 10px;
  font-size: 12.5px;
  color: var(--gx-ink-3);
}
.up-file {
  position: relative;
  display: grid;
  gap: 6px;
  padding: 9px 11px 11px;
  border-radius: 12px;
  background: rgb(255 255 255 / 62%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 85%);
}
.up-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--gx-ink-2);
}
.up-size {
  font-size: 11.5px;
  color: var(--gx-ink-3);
}
.up-file i {
  height: 5px;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--gx-peach), var(--gx-coral));
  transform: scaleX(0.3);
  transform-origin: left center;
  animation: read-upload 5.2s var(--gx-ease-io) infinite;
}
@keyframes read-upload {
  0% {
    transform: scaleX(0.12);
  }
  55%,
  100% {
    transform: scaleX(1);
  }
}

.tags {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px 10px 14px;
  border-radius: 999px;
  color: var(--gx-ink-3);
}

@media (max-width: 900px), (max-height: 600px) {
  .read-list {
    order: 2;
  }
  .read-upload {
    order: 1;
  }
  .read-tags :deep(.gx-float) {
    animation: none;
  }
}
</style>
