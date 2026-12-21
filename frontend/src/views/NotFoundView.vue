<script setup lang="ts">
import { computed } from 'vue'
import { ArrowLeft } from '@lucide/vue'
import GlassBackdrop from '@/components/glass/GlassBackdrop.vue'
import BrandMark from '@/components/glass/BrandMark.vue'
import { useUserStore } from '@/store/user'
import '@/styles/glass.css'

// 404：与登录页同一个玻璃世界；已登录回个人首页，未登录回对外首页
const userStore = useUserStore()
const home = computed(() => (userStore.token ? '/home' : '/welcome'))
</script>

<template>
  <div class="gx nf-wrap">
    <GlassBackdrop variant="auth" />
    <section class="nf-card gx-panel gx-sheen">
      <BrandMark :size="34" />
      <span class="gx-script nf-script" aria-hidden="true">not here,</span>
      <b class="nf-code gx-display gx-num">404</b>
      <p class="nf-text">页面不存在或已被移除</p>
      <router-link class="gx-btn gx-btn--primary gx-btn--sm nf-btn" :to="home">
        <ArrowLeft :size="15" aria-hidden="true" />
        返回首页
      </router-link>
    </section>
  </div>
</template>

<style scoped>
.nf-wrap {
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 24px;
}
.nf-card {
  display: grid;
  justify-items: center;
  width: min(360px, 100%);
  padding: 30px 28px 28px;
  border-radius: var(--gx-r-lg);
  text-align: center;
}
.nf-script {
  margin-top: 34px;
  font-size: 54px;
}
.nf-code {
  margin-top: 10px;
  font-size: 52px;
  color: var(--gx-ink);
}
.nf-text {
  margin: 6px 0 20px;
  font-size: 13.5px;
  color: var(--gx-ink-3);
}
.nf-btn {
  text-decoration: none;
}
</style>
