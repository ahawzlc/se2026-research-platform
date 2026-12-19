<script setup lang="ts">
import { toRef } from 'vue'
import { Bell, Handshake, MessageCircle, UserPlus } from '@lucide/vue'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import IconTile from '@/components/glass/IconTile.vue'
import { useLoop } from '@/components/glass/useLoop'

// 组队广场与沟通：招募帖可申请入队，讨论区跟着任务走
const props = defineProps<{ active: boolean }>()
const { step, cycle } = useLoop(toRef(props, 'active'), 4, 2300)

const POSTS = [
  {
    title: '校园碳排放数据可视化',
    need: 5,
    applied: 3,
    tags: ['课程项目', '数据可视化'],
    mine: false
  },
  { title: '端侧 AI 应用开发', need: 4, applied: 1, tags: ['竞赛', '端侧推理'], mine: true }
]

const THREAD = [
  { who: '林晚晴', text: '基线模型的延迟数据补齐了。', kind: 'me' },
  { who: '许知远', text: '收到，我今晚更新甘特图。', kind: 'other' },
  { who: '', text: '许知远 完成了任务「补测 3 组延迟数据」', kind: 'sys' },
  { who: '周屿', text: '中期汇报的材料我周四前过一遍。', kind: 'other' }
]
</script>

<template>
  <div class="ld-stage connect">
    <span class="ld-word connect-word" aria-hidden="true">connect</span>

    <header class="ld-cap connect-cap gx-rise" style="--i: 0">
      <h2>组队广场与沟通</h2>
      <p>发帖招募、申请入队；讨论贴在项目、任务和会议上。</p>
    </header>

    <div class="ld-layer connect-plaza" style="--d: 70; --z: 1">
      <div class="gx-rise" style="--i: 1">
        <div class="plaza gx-panel">
          <header class="ph">
            <IconTile :icon="Handshake" tint="peach" :size="34" />
            <b>组队广场</b>
            <span class="gx-muted">招募中</span>
          </header>
          <article v-for="(post, index) in POSTS" :key="post.title" class="post">
            <p class="post-title">{{ post.title }}</p>
            <div class="post-tags">
              <span v-for="tag in post.tags" :key="tag" class="tag"># {{ tag }}</span>
            </div>
            <div class="post-foot">
              <span class="post-count">招 {{ post.need }} 人 · 已申请 {{ post.applied }}</span>
              <span v-if="post.mine" class="gx-chip gx-chip--violet">已申请</span>
              <span v-else class="gx-btn gx-btn--primary gx-btn--sm post-btn">
                <UserPlus :size="14" aria-hidden="true" />
                申请入队
              </span>
            </div>
            <div v-if="index === 0" class="post-bar"><i></i></div>
          </article>
        </div>
      </div>
    </div>

    <div class="ld-layer connect-chat" style="--d: 100; --z: 2">
      <div class="gx-rise" style="--i: 2">
        <div class="chat gx-panel">
          <header class="ph">
            <IconTile :icon="MessageCircle" tint="teal" :size="34" />
            <b>讨论区</b>
            <span class="gx-muted">任务 · 补测 3 组延迟数据</span>
          </header>
          <div :key="cycle" class="thread">
            <template v-for="(msg, index) in THREAD" :key="msg.text">
              <div v-if="index <= step" class="bub" :class="`bub--${msg.kind}`">
                <AvatarFace v-if="msg.kind !== 'sys'" :name="msg.who" :size="28" />
                <div class="bub-body">
                  <b v-if="msg.kind !== 'sys'">{{ msg.who }}</b>
                  <p>{{ msg.text }}</p>
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>
    </div>

    <div class="ld-layer connect-bell" style="--d: 150; --z: 4">
      <div class="gx-rise" style="--i: 3">
        <div class="bell gx-panel gx-float">
          <span class="bell-icon gx-ping"><Bell :size="16" aria-hidden="true" /></span>
          <span>审批提醒 · 成果上报待你处理</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.connect-word {
  right: -40px;
  top: -80px;
}
.connect-cap {
  left: 0;
  top: 84px;
}
.connect-plaza {
  left: 40px;
  top: 170px;
  width: 440px;
}
.connect-chat {
  left: 520px;
  top: 100px;
  width: 540px;
}
.connect-bell {
  right: 30px;
  bottom: 120px;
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

.plaza {
  border-radius: var(--gx-r-xl);
}
.post {
  position: relative;
  margin: 0 16px 10px;
  padding: 14px 14px 12px;
  border-radius: 16px;
  background: rgb(255 255 255 / 52%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 82%);
  overflow: hidden;
}
.post-title {
  margin: 0 0 8px;
  font-size: 15px;
  font-weight: 700;
  color: var(--gx-ink);
}
.post-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}
.tag {
  padding: 1px 8px;
  border-radius: 999px;
  background: rgb(253 186 116 / 24%);
  font-size: 11.5px;
  font-weight: 600;
  color: #9a3412;
}
.post-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.post-count {
  font-size: 12.5px;
  color: var(--gx-ink-3);
}
.post-btn {
  height: 32px;
  padding: 0 13px;
  font-size: 12.5px;
}
.post-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: rgb(95 106 142 / 10%);
}
.post-bar i {
  position: absolute;
  inset: 0 auto 0 0;
  width: 60%;
  background: linear-gradient(90deg, var(--gx-peach), var(--gx-coral));
}

.chat {
  border-radius: var(--gx-r-xl);
}
.thread {
  display: grid;
  align-content: start;
  gap: 10px;
  min-height: 250px;
  padding: 6px 18px 18px;
}
.bub {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  animation: connect-pop 520ms var(--gx-ease) both;
}
.bub--other {
  align-self: start;
}
.bub--me {
  align-self: end;
  flex-direction: row-reverse;
}
.bub--sys {
  align-self: center;
  justify-self: center;
  padding: 4px 12px;
  border-radius: 999px;
  background: rgb(45 212 191 / 16%);
  font-size: 12px;
  font-weight: 600;
  color: #0f766e;
}
.bub-body {
  max-width: 360px;
  padding: 8px 12px 9px;
  border-radius: 16px;
  background: rgb(255 255 255 / 70%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 90%);
}
.bub--me .bub-body {
  background: linear-gradient(135deg, rgb(37 99 235 / 90%), rgb(79 70 229 / 90%));
  box-shadow: 0 10px 20px -14px rgb(37 99 235 / 70%);
  border-bottom-right-radius: 5px;
}
.bub--other .bub-body {
  border-bottom-left-radius: 5px;
}
.bub-body b {
  display: block;
  margin-bottom: 2px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--gx-ink-3);
}
.bub--me .bub-body b {
  color: rgb(255 255 255 / 78%);
}
.bub-body p {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--gx-ink);
}
.bub--me .bub-body p {
  color: #fff;
}
@keyframes connect-pop {
  from {
    opacity: 0;
    transform: translateY(14px) scale(0.94);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.bell {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 16px 11px 12px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  color: var(--gx-ink-2);
}
.bell-icon {
  position: relative;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  color: #be123c;
  background: rgb(251 113 133 / 16%);
}

@media (max-width: 900px), (max-height: 600px) {
  .connect-plaza,
  .connect-chat {
    width: 100%;
  }
  .connect-bell :deep(.gx-float) {
    animation: none;
  }
  .bub-body {
    max-width: 250px;
  }
}
</style>
