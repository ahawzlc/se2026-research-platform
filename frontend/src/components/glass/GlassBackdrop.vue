<script setup lang="ts">
withDefaults(
  defineProps<{
    /** 光斑排布：landing=对外首页，app=工作台，auth=登录注册 */
    variant?: 'landing' | 'app' | 'auth'
  }>(),
  { variant: 'landing' }
)
</script>

<template>
  <div class="gx-bg" :class="`gx-bg--${variant}`" aria-hidden="true">
    <i></i>
    <i></i>
    <i></i>
  </div>
</template>
