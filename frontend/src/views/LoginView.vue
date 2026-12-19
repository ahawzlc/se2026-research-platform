<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import {
  ArrowLeft,
  AtSign,
  Check,
  CircleCheck,
  Eye,
  EyeOff,
  LoaderCircle,
  Lock,
  Mail,
  Sparkles,
  User,
  CalendarDays
} from '@lucide/vue'
import { authApi } from '@/api'
import { useUserStore } from '@/store/user'
import BrandMark from '@/components/glass/BrandMark.vue'
import GlassBackdrop from '@/components/glass/GlassBackdrop.vue'
import '@/styles/glass.css'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

// 对外首页的「注册」入口带 ?mode=register，直接落到注册表单
const mode = ref<'login' | 'register'>(route.query.mode === 'register' ? 'register' : 'login')
const loading = ref(false)
const done = ref(false)
const showPassword = ref(false)

const form = reactive({
  username: '',
  password: '',
  nickname: '',
  email: ''
})

const errors = reactive<Record<keyof typeof form, string>>({
  username: '',
  password: '',
  nickname: '',
  email: ''
})

const isLogin = computed(() => mode.value === 'login')
const heading = computed(() => (isLogin.value ? '欢迎回来' : '创建账号'))
const subline = computed(() =>
  isLogin.value ? '登录后回到你的课题组' : '创建账号，加入或创建课题组'
)
// 磨砂卡片后面穿过的花体
const flourish = computed(() => (isLogin.value ? 'welcome back' : 'nice to meet you'))

function validate(): boolean {
  errors.username = form.username.trim() ? '' : '请输入用户名'
  errors.password = form.password ? '' : '请输入密码'
  errors.nickname = ''
  errors.email = ''
  if (!isLogin.value) {
    errors.nickname = form.nickname.trim() ? '' : '请输入昵称'
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()))
      errors.email = '邮箱格式不对，请检查后重试'
  }
  return !errors.username && !errors.password && !errors.nickname && !errors.email
}

function switchMode(next: 'login' | 'register'): void {
  if (mode.value === next) return
  mode.value = next
  ;(Object.keys(errors) as (keyof typeof errors)[]).forEach((key) => {
    errors[key] = ''
  })
}

async function handleSubmit(): Promise<void> {
  if (loading.value || !validate()) return
  loading.value = true
  try {
    const result = isLogin.value
      ? await authApi.login({ username: form.username.trim(), password: form.password })
      : await authApi.register({
          username: form.username.trim(),
          password: form.password,
          nickname: form.nickname.trim(),
          // 可选项：空串不随请求发送（后端也已兼容空串=未提供，Issue #42）
          ...(form.email.trim() ? { email: form.email.trim() } : {})
        })
    userStore.setToken(result.token)
    userStore.setUserInfo(result.user)
    done.value = true
    ElMessage.success(isLogin.value ? '登录成功' : '注册成功')
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/home'
    await new Promise((resolve) => setTimeout(resolve, 420))
    await router.replace(redirect)
  } catch {
    // 错误提示由 Axios 响应拦截器统一处理，此处无需重复提示
  } finally {
    loading.value = false
  }
}

/* ---- 卡片随指针轻微倾斜 ---- */
const card = ref<HTMLElement | null>(null)
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
function onPointer(e: PointerEvent) {
  if (calm() || e.pointerType !== 'mouse' || !card.value) return
  const r = card.value.getBoundingClientRect()
  const x = (e.clientX - r.left) / r.width - 0.5
  const y = (e.clientY - r.top) / r.height - 0.5
  card.value.style.setProperty('--rx', `${(-y * 3.6).toFixed(2)}deg`)
  card.value.style.setProperty('--ry', `${(x * 4.4).toFixed(2)}deg`)
}
function resetTilt() {
  card.value?.style.setProperty('--rx', '0deg')
  card.value?.style.setProperty('--ry', '0deg')
}

const FLOATERS = [
  { icon: CircleCheck, text: '任务已完成 · 补测 3 组延迟数据', cls: 'fl-a' },
  { icon: CalendarDays, text: '第 8 次组会 · 周四 14:00', cls: 'fl-b' },
  { icon: Sparkles, text: 'AI 纪要已生成', cls: 'fl-c' },
  { icon: Mail, text: '林晚晴：甘特图我更新了', cls: 'fl-d' }
]

onMounted(() => window.addEventListener('pointermove', onPointer))
onBeforeUnmount(() => window.removeEventListener('pointermove', onPointer))
</script>

<template>
  <div class="gx auth" @pointerleave="resetTilt">
    <GlassBackdrop variant="auth" />

    <router-link class="auth-back gx-btn gx-btn--glass gx-btn--sm" to="/welcome">
      <ArrowLeft :size="15" aria-hidden="true" />
      返回首页
    </router-link>

    <span class="gx-script auth-word" aria-hidden="true">{{ flourish }}</span>

    <div
      v-for="item in FLOATERS"
      :key="item.cls"
      class="auth-float gx-panel gx-tight gx-float"
      :class="item.cls"
      aria-hidden="true"
    >
      <component :is="item.icon" :size="15" />
      <span>{{ item.text }}</span>
    </div>

    <main class="auth-wrap">
      <div ref="card" class="auth-card gx-panel gx-sheen">
        <h1 class="auth-brand"><BrandMark :size="44" /></h1>

        <div class="auth-tabs" role="tablist">
          <span class="auth-thumb" :class="{ 'is-right': !isLogin }"></span>
          <button
            type="button"
            role="tab"
            :aria-selected="isLogin"
            :class="{ 'is-on': isLogin }"
            @click="switchMode('login')"
          >
            登录
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="!isLogin"
            :class="{ 'is-on': !isLogin }"
            @click="switchMode('register')"
          >
            注册
          </button>
        </div>

        <header class="auth-head">
          <h2>{{ heading }}</h2>
          <p>{{ subline }}</p>
        </header>

        <form novalidate @submit.prevent="handleSubmit">
          <div class="gx-field">
            <label for="auth-username">用户名</label>
            <div class="gx-control" :class="{ 'gx-control--error': errors.username }">
              <User :size="17" aria-hidden="true" />
              <input
                id="auth-username"
                v-model="form.username"
                autocomplete="username"
                placeholder="请输入用户名"
              />
            </div>
            <p class="gx-error">{{ errors.username }}</p>
          </div>

          <div class="gx-field">
            <label for="auth-password">密码</label>
            <div class="gx-control" :class="{ 'gx-control--error': errors.password }">
              <Lock :size="17" aria-hidden="true" />
              <input
                id="auth-password"
                v-model="form.password"
                :type="showPassword ? 'text' : 'password'"
                :autocomplete="isLogin ? 'current-password' : 'new-password'"
                placeholder="请输入密码"
                @keyup.enter="handleSubmit"
              />
              <button
                type="button"
                class="gx-eye"
                :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                @click="showPassword = !showPassword"
              >
                <EyeOff v-if="showPassword" :size="17" aria-hidden="true" />
                <Eye v-else :size="17" aria-hidden="true" />
              </button>
            </div>
            <p class="gx-error">{{ errors.password }}</p>
          </div>

          <div class="auth-extra" :class="{ 'is-open': !isLogin }">
            <div class="auth-extra-inner">
              <div class="gx-field">
                <label for="auth-nickname">昵称</label>
                <div class="gx-control" :class="{ 'gx-control--error': errors.nickname }">
                  <AtSign :size="17" aria-hidden="true" />
                  <input
                    id="auth-nickname"
                    v-model="form.nickname"
                    autocomplete="nickname"
                    placeholder="用于在团队中显示"
                    :tabindex="isLogin ? -1 : 0"
                  />
                </div>
                <p class="gx-error">{{ errors.nickname }}</p>
              </div>
              <div class="gx-field">
                <label for="auth-email">邮箱（可选）</label>
                <div class="gx-control" :class="{ 'gx-control--error': errors.email }">
                  <Mail :size="17" aria-hidden="true" />
                  <input
                    id="auth-email"
                    v-model="form.email"
                    type="email"
                    autocomplete="email"
                    placeholder="example@mail.com"
                    :tabindex="isLogin ? -1 : 0"
                  />
                </div>
                <p class="gx-error">{{ errors.email }}</p>
              </div>
            </div>
          </div>

          <button
            type="submit"
            class="gx-btn gx-btn--primary auth-submit"
            :class="{ 'is-done': done }"
            :disabled="loading || done"
          >
            <LoaderCircle v-if="loading" :size="18" class="auth-spin" aria-hidden="true" />
            <Check v-else-if="done" :size="18" aria-hidden="true" />
            <span>
              {{
                done
                  ? isLogin
                    ? '已登录'
                    : '已创建'
                  : loading
                    ? isLogin
                      ? '登录中…'
                      : '创建中…'
                    : isLogin
                      ? '登录'
                      : '创建账号'
              }}
            </span>
          </button>
        </form>

        <div v-if="isLogin" class="auth-links">
          <router-link to="/forgot-password">忘记密码？</router-link>
        </div>
        <p v-else class="auth-note">注册开放，邮箱可选。</p>
      </div>
    </main>
  </div>
</template>

<style scoped>
.auth {
  position: relative;
  min-height: 100%;
  overflow: hidden;
}
.auth-back {
  position: fixed;
  z-index: 5;
  top: 22px;
  left: 24px;
  text-decoration: none;
}

/* 花体从卡片后面穿过 */
.auth-word {
  position: fixed;
  z-index: 0;
  left: 50%;
  top: 50%;
  translate: -50% -52%;
  font-size: clamp(120px, 21vw, 300px);
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
  opacity: 0.96;
}

/* 四角悬浮的小卡片，延续首页的对象 */
.auth-float {
  position: fixed;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 15px 10px 12px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  color: var(--gx-ink-2);
}
.auth-float svg {
  color: var(--gx-indigo);
}
.fl-a {
  left: calc(50% - 560px);
  top: calc(50% - 210px);
  --gx-tilt: -4deg;
}
.fl-b {
  right: calc(50% - 590px);
  top: calc(50% - 150px);
  --gx-tilt: 3deg;
  --gx-float-delay: -2.4s;
}
.fl-c {
  left: calc(50% - 500px);
  top: calc(50% + 150px);
  --gx-tilt: 3deg;
  --gx-float-delay: -4.1s;
}
.fl-d {
  right: calc(50% - 540px);
  top: calc(50% + 196px);
  --gx-tilt: -3deg;
  --gx-float-delay: -1.3s;
}

.auth-wrap {
  position: relative;
  z-index: 2;
  display: grid;
  place-items: center;
  min-height: 100%;
  padding: 76px 20px 28px;
}
.auth-card {
  --rx: 0deg;
  --ry: 0deg;
  width: min(452px, 100%);
  padding: 26px 34px 24px;
  border-radius: var(--gx-r-xl);
  transform: perspective(1200px) rotateX(var(--rx)) rotateY(var(--ry));
  transition: transform 420ms var(--gx-ease);
  animation: auth-in 760ms var(--gx-ease) both;
}
@keyframes auth-in {
  from {
    opacity: 0;
    transform: translate3d(0, 30px, 0) scale(0.98);
    filter: blur(12px);
  }
  to {
    opacity: 1;
    transform: perspective(1200px) rotateX(0deg) rotateY(0deg);
    filter: blur(0);
  }
}

.auth-brand {
  display: flex;
  justify-content: center;
  margin: 0 0 20px;
  line-height: 1;
}

.auth-tabs {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  padding: 4px;
  border-radius: 999px;
  background: rgb(255 255 255 / 38%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 80%);
}
.auth-tabs button {
  position: relative;
  z-index: 1;
  height: 38px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  font-size: 14px;
  font-weight: 600;
  color: var(--gx-ink-3);
  cursor: pointer;
  transition: color 200ms ease;
}
.auth-tabs button.is-on {
  color: var(--gx-ink);
}
.auth-thumb {
  position: absolute;
  z-index: 0;
  top: 4px;
  left: 4px;
  width: calc(50% - 4px);
  height: 38px;
  border-radius: 999px;
  background: linear-gradient(135deg, rgb(255 255 255 / 92%), rgb(255 255 255 / 74%));
  box-shadow:
    0 1px 0 rgb(255 255 255 / 95%) inset,
    0 8px 16px -10px rgb(30 41 92 / 40%);
  transition: transform 420ms var(--gx-ease);
}
.auth-thumb.is-right {
  transform: translateX(100%);
}

.auth-head {
  margin: 18px 0 14px;
}
.auth-head h2 {
  margin: 0 0 4px;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.25;
  color: var(--gx-ink);
}
.auth-head p {
  margin: 0;
  font-size: 14px;
  color: var(--gx-ink-3);
}

form {
  display: grid;
  gap: 0;
}
.auth-extra {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 460ms var(--gx-ease);
}
.auth-extra.is-open {
  grid-template-rows: 1fr;
}
.auth-extra-inner {
  display: grid;
  gap: 2px;
  overflow: hidden;
  min-height: 0;
}
.auth-extra.is-open .auth-extra-inner {
  padding-top: 2px;
}

.auth-submit {
  width: 100%;
  height: 50px;
  margin-top: 10px;
  font-size: 15.5px;
  transition:
    transform var(--gx-dur-2) var(--gx-ease),
    box-shadow var(--gx-dur-2) var(--gx-ease),
    background-color 260ms ease;
}
.auth-submit.is-done {
  background: linear-gradient(135deg, #0d9488, #0f766e);
}
.auth-spin {
  animation: auth-rotate 900ms linear infinite;
}
@keyframes auth-rotate {
  to {
    transform: rotate(360deg);
  }
}

.auth-links {
  margin-top: 16px;
  text-align: center;
}
.auth-links a {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--gx-cobalt-deep);
}
.auth-links a:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.auth-note {
  margin: 16px 0 0;
  text-align: center;
  font-size: 13px;
  color: var(--gx-ink-3);
}

@media (max-width: 1100px) {
  .auth-float {
    display: none;
  }
  .auth-word {
    font-size: 34vw;
  }
  .auth-wrap {
    padding-top: 46px;
  }
  .auth-brand {
    margin-bottom: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .auth-card {
    animation: none;
    transform: none;
    transition: none;
  }
}
</style>
