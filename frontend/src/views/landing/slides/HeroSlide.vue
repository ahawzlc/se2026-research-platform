<script setup lang="ts">
import { Award, BookOpen, CalendarDays, CircleCheck, MessageCircle, Sparkles } from '@lucide/vue'
import BrandMark from '@/components/glass/BrandMark.vue'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import IconTile from '@/components/glass/IconTile.vue'

// 首屏：品牌锁字坐在中央玻璃板上，四周是 Labloom 的对象在悬浮
defineProps<{ active: boolean }>()

const RING = 72
const RADIUS = 26
const CIRC = 2 * Math.PI * RADIUS
</script>

<template>
  <div class="ld-stage hero">
    <span class="ld-word hero-word" aria-hidden="true">from lab to bloom</span>

    <div class="ld-layer hero-plate-wrap" style="--d: 24; --z: 3">
      <div class="gx-rise hero-plate gx-panel gx-sheen">
        <BrandMark :size="60" :wordmark="false" />
        <h1 class="gx-display hero-title">Labloom</h1>
        <p class="hero-line">项目、任务、文献、会议与成果，织在一个课题组里。</p>
        <div class="hero-actions">
          <router-link class="gx-btn gx-btn--primary gx-btn--lg" to="/login?mode=register">
            注册
          </router-link>
          <router-link class="gx-btn gx-btn--glass gx-btn--lg" to="/login">登录</router-link>
        </div>
      </div>
    </div>

    <div class="ld-layer sat sat-task" style="--d: 110; --z: 4">
      <div class="gx-rise" style="--i: 1">
        <div
          class="mini gx-panel gx-tight gx-float"
          style="--gx-tilt: -5deg; --gx-float-delay: -1.2s"
        >
          <div class="mini-top">
            <span class="gx-chip gx-chip--cobalt">进行中</span>
            <AvatarFace name="沈一舟" :size="22" />
          </div>
          <p class="mini-title">端侧推理延迟测量</p>
          <div class="mini-foot">
            <CircleCheck :size="14" aria-hidden="true" />
            子任务 2/3 · 今天截止
          </div>
        </div>
      </div>
    </div>

    <div class="ld-layer sat sat-meet" style="--d: 90; --z: 4">
      <div class="gx-rise" style="--i: 2">
        <div
          class="mini mini-meet gx-panel gx-tight gx-float"
          style="--gx-tilt: 4deg; --gx-float-delay: -3s"
        >
          <div class="mini-date">
            <b>周四</b>
            <span>14:00</span>
          </div>
          <div class="mini-body">
            <p class="mini-title">第 8 次组会</p>
            <div class="mini-foot">
              <CalendarDays :size="13" aria-hidden="true" />
              新水 302
            </div>
          </div>
          <span class="gx-chip gx-chip--violet gx-chip--bare meet-chip">
            <Sparkles :size="12" aria-hidden="true" />
            AI 纪要
          </span>
        </div>
      </div>
    </div>

    <div class="ld-layer sat sat-read" style="--d: 130; --z: 4">
      <div class="gx-rise" style="--i: 3">
        <div
          class="mini mini-row gx-panel gx-tight gx-float"
          style="--gx-tilt: 3deg; --gx-float-delay: -5s"
        >
          <IconTile :icon="BookOpen" tint="sky" :size="38" />
          <div class="mini-body">
            <p class="mini-title">EdgeBench: 端侧推理的延迟-精度权衡</p>
            <div class="mini-foot">PDF · 林晚晴 上传</div>
          </div>
          <span class="gx-chip gx-chip--teal">已读</span>
        </div>
      </div>
    </div>

    <div class="ld-layer sat sat-ring" style="--d: 120; --z: 4">
      <div class="gx-rise" style="--i: 4">
        <div
          class="mini mini-ring gx-panel gx-tight gx-float"
          style="--gx-tilt: -4deg; --gx-float-delay: -2s"
        >
          <svg viewBox="0 0 64 64" width="62" height="62" aria-hidden="true">
            <circle
              cx="32"
              cy="32"
              :r="RADIUS"
              fill="none"
              stroke="rgb(79 70 229 / 14%)"
              stroke-width="6"
            />
            <circle
              cx="32"
              cy="32"
              :r="RADIUS"
              fill="none"
              stroke="#4f46e5"
              stroke-width="6"
              stroke-linecap="round"
              :stroke-dasharray="`${(CIRC * RING) / 100} ${CIRC}`"
              transform="rotate(-90 32 32)"
            />
            <text
              x="32"
              y="37"
              text-anchor="middle"
              font-size="16"
              font-weight="700"
              fill="#141a3a"
              font-family="Gabarito, sans-serif"
            >
              {{ RING }}
            </text>
          </svg>
          <div class="mini-body">
            <p class="mini-title">参与度画像</p>
            <div class="mini-foot">仅供参考</div>
          </div>
        </div>
      </div>
    </div>

    <div class="ld-layer sat sat-award" style="--d: 70; --z: 5">
      <div class="gx-rise" style="--i: 5">
        <div
          class="mini mini-row gx-panel gx-tight gx-float"
          style="--gx-tilt: 2deg; --gx-float-delay: -4s"
        >
          <IconTile :icon="Award" tint="amber" :size="38" />
          <div class="mini-body">
            <p class="mini-title">论文投稿</p>
            <span class="gx-chip gx-chip--amber">待审批</span>
          </div>
        </div>
      </div>
    </div>

    <div class="ld-layer sat sat-chat" style="--d: 80; --z: 5">
      <div class="gx-rise" style="--i: 6">
        <div
          class="mini mini-chat gx-panel gx-tight gx-float"
          style="--gx-tilt: -3deg; --gx-float-delay: -6s"
        >
          <AvatarFace name="林晚晴" :size="30" />
          <div class="mini-body">
            <div class="mini-foot">
              <b>林晚晴</b>
              <span>刚刚</span>
            </div>
            <p class="mini-title">甘特图我更新了</p>
          </div>
          <MessageCircle :size="16" class="mini-unread" aria-hidden="true" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hero-plate-wrap {
  left: 50%;
  top: 50%;
  translate: -50% -50%;
}
.hero-plate {
  display: grid;
  justify-items: center;
  gap: 10px;
  width: 620px;
  padding: 30px 44px 30px;
  text-align: center;
  border-radius: var(--gx-r-xl);
}
.hero-title {
  margin-top: 0;
  font-size: 104px;
}
.hero-line {
  margin: 0 0 10px;
  font-size: 16.5px;
  color: var(--gx-ink-2);
}
.hero-actions {
  display: flex;
  gap: 12px;
}
.hero-word {
  left: 50%;
  top: 50%;
  translate: -50% -58%;
}

.mini {
  padding: 14px 16px;
  border-radius: 20px;
  font-size: 13px;
}
.mini-title {
  margin: 8px 0 6px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--gx-ink);
}
.mini-row .mini-title,
.mini-ring .mini-title {
  margin: 0 0 4px;
}
.mini-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--gx-ink-3);
}
.mini-foot b {
  font-weight: 600;
  color: var(--gx-ink-2);
}
.mini-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.mini-body {
  min-width: 0;
}
.sat-task {
  left: 0;
  top: 12%;
  width: 250px;
}
.sat-meet {
  right: 0;
  top: 9%;
  width: 304px;
}
.sat-read {
  left: 2%;
  bottom: 14%;
  width: 320px;
}
.sat-ring {
  right: 4%;
  bottom: 13%;
}
.sat-award {
  left: 17%;
  bottom: 4.5%;
  width: 206px;
}
.sat-chat {
  right: 21%;
  top: 21%;
  width: 258px;
}

.mini-meet,
.mini-row,
.mini-ring,
.mini-chat {
  display: flex;
  align-items: center;
  gap: 12px;
}
.mini-meet {
  position: relative;
  align-items: center;
  flex-wrap: nowrap;
}
.mini-date {
  display: grid;
  justify-items: center;
  flex: none;
  width: 80px;
  padding: 7px 8px;
  border-radius: 12px;
  background: linear-gradient(150deg, rgb(37 99 235 / 14%), rgb(79 70 229 / 12%));
  font-family: var(--gx-font-display);
  line-height: 1.15;
}
.mini-date b {
  font-size: 12px;
  font-weight: 700;
  color: var(--gx-cobalt-deep);
}
.mini-date span {
  font-size: 19px;
  font-weight: 800;
  color: var(--gx-ink);
}
.mini-meet .mini-title {
  margin-top: 0;
  white-space: nowrap;
}
.meet-chip {
  position: absolute;
  left: 14px;
  bottom: -11px;
}
.mini-ring {
  gap: 8px;
}
.mini-ring svg {
  flex: none;
}
.mini-chat {
  align-items: flex-start;
}
.mini-unread {
  margin-top: 4px;
  color: var(--gx-cobalt);
}
.mini-chat .mini-title {
  margin-top: 2px;
}
.sat-award .mini-title {
  white-space: nowrap;
}
.sat-award .mini-body {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: 1;
}

@media (max-width: 900px), (max-height: 600px) {
  .hero-plate-wrap {
    translate: none;
    position: static;
  }
  .hero-plate {
    width: 100%;
    padding: 30px 22px 28px;
  }
  .hero-title {
    font-size: 72px;
  }
  .hero-word {
    top: 150px;
  }
  .sat {
    width: 100%;
    max-width: 340px;
  }
  .sat-meet,
  .sat-ring,
  .sat-award {
    align-self: flex-end;
  }
  .ld-layer :deep(.gx-float) {
    animation: none;
  }
}
</style>
