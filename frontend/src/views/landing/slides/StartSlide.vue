<script setup lang="ts">
import { FlaskConical, FolderKanban, KeyRound } from '@lucide/vue'
import BrandMark from '@/components/glass/BrandMark.vue'
import IconTile from '@/components/glass/IconTile.vue'

// 末屏：收束回品牌锁字与注册入口
defineProps<{ active: boolean }>()

const STEPS = [
  { icon: FlaskConical, tint: 'teal', label: '创建课题组' },
  { icon: KeyRound, tint: 'violet', label: '邀请码入组' },
  { icon: FolderKanban, tint: 'peach', label: '新建项目' }
] as const
</script>

<template>
  <div class="ld-stage start">
    <span class="ld-word start-word" aria-hidden="true">ready when you are</span>

    <div class="ld-layer start-lock" style="--d: 30; --z: 3">
      <div class="gx-rise start-card gx-panel gx-sheen">
        <BrandMark :size="56" />
        <p class="start-line">创建课题组，邀请同伴，开第一个项目。</p>
        <div class="start-actions">
          <router-link class="gx-btn gx-btn--primary gx-btn--lg" to="/login?mode=register">
            注册
          </router-link>
          <router-link class="gx-btn gx-btn--glass gx-btn--lg" to="/login">登录</router-link>
        </div>
        <ol class="start-steps">
          <li v-for="(item, index) in STEPS" :key="item.label">
            <IconTile :icon="item.icon" :tint="item.tint" :size="38" />
            <b>{{ item.label }}</b>
            <span v-if="index < STEPS.length - 1" class="start-arrow" aria-hidden="true"></span>
          </li>
        </ol>
        <footer class="start-foot">Labloom · 校园科研项目协作与成果管理平台</footer>
      </div>
    </div>
  </div>
</template>

<style scoped>
.start-lock {
  left: 50%;
  top: 50%;
  translate: -50% -50%;
}
.start-word {
  left: 50%;
  top: 50%;
  translate: -50% -60%;
}
.start-card {
  display: grid;
  justify-items: center;
  gap: 18px;
  width: 640px;
  padding: 36px 48px 22px;
  text-align: center;
  border-radius: var(--gx-r-xl);
}
.start-card :deep(.gx-brand-word) {
  font-size: 44px;
}
.start-line {
  margin: 0;
  font-size: 17px;
  color: var(--gx-ink-2);
}
.start-steps {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 46px;
  width: 100%;
  margin: 10px 0 0;
  padding: 18px 12px;
  list-style: none;
  border-radius: var(--gx-r-md);
  background: rgb(255 255 255 / 40%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 78%);
}
.start-steps li {
  position: relative;
  display: grid;
  justify-items: center;
  gap: 8px;
  font-size: 13.5px;
}
.start-steps b {
  font-weight: 600;
  color: var(--gx-ink-2);
}
.start-arrow {
  position: absolute;
  top: 19px;
  left: calc(100% + 14px);
  width: 18px;
  height: 2px;
  border-radius: 2px;
  background: rgb(95 106 142 / 35%);
}
.start-arrow::after {
  content: '';
  position: absolute;
  right: -1px;
  top: -3px;
  width: 6px;
  height: 6px;
  border-top: 2px solid rgb(95 106 142 / 35%);
  border-right: 2px solid rgb(95 106 142 / 35%);
  rotate: 45deg;
}
.start-foot {
  font-size: 12px;
  color: var(--gx-ink-3);
}

@media (max-width: 900px), (max-height: 600px) {
  .start-lock {
    translate: none;
    position: static;
  }
  .start-card {
    width: 100%;
    padding: 28px 20px 18px;
  }
  .start-card :deep(.gx-brand-word) {
    font-size: 34px;
  }
  .start-steps {
    gap: 22px;
  }
  .start-arrow {
    left: calc(100% + 4px);
    width: 14px;
  }
}
</style>
