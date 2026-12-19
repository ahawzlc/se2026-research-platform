<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { ArrowLeft, LoaderCircle } from '@lucide/vue'
import { authApi } from '@/api'
import { useUserStore } from '@/store/user'
import GlassBackdrop from '@/components/glass/GlassBackdrop.vue'
import BrandMark from '@/components/glass/BrandMark.vue'
import '@/styles/glass.css'

/**
 * 忘记密码（Issue #117）：两步表单。
 *
 * 第一步只收用户名并发送验证码；第二步凭验证码设置新密码，
 * 后端重置成功即返回登录态（结构与登录一致），前端就地写入并进站。
 * 两个接口业务失败都是 400，提示由 Axios 响应拦截器统一处理。
 */
const router = useRouter()
const userStore = useUserStore()

const step = ref<1 | 2>(1)
const loading = ref(false)
const usernameFormRef = ref<FormInstance>()
const resetFormRef = ref<FormInstance>()
/** 提交时的确认密码不一致提示，兜住 rules 校验（失焦校验之外再拦一次提交） */
const confirmError = ref('')

const usernameForm = reactive({ username: '' })
const resetForm = reactive({ code: '', newPassword: '', confirmPassword: '' })

const usernameRules: FormRules = {
  username: [
    { required: true, message: '请输入用户名', trigger: 'blur' },
    { max: 50, message: '用户名不能超过 50 个字符', trigger: 'blur' }
  ]
}

const resetRules: FormRules = {
  code: [
    { required: true, message: '请输入验证码', trigger: 'blur' },
    { pattern: /^\d{6}$/, message: '验证码为 6 位数字', trigger: 'blur' }
  ],
  // 与注册页（LoginView register 模式）保持同一套前端口径：只校验必填，
  // 8-32 位字母+数字的强度要求由后端 DTO 兜底
  newPassword: [{ required: true, message: '请输入密码', trigger: 'blur' }],
  confirmPassword: [
    { required: true, message: '请再次输入密码', trigger: 'blur' },
    {
      validator: (_rule: unknown, value: string, callback: (error?: Error) => void) => {
        if (value !== resetForm.newPassword) {
          callback(new Error('两次输入的密码不一致'))
        } else {
          callback()
        }
      },
      trigger: 'blur'
    }
  ]
}

async function handleSendCode(): Promise<void> {
  if (!usernameFormRef.value) return
  // 空用户名不发请求；同时交给 el-form 展示必填提示
  if (!usernameForm.username.trim()) {
    void usernameFormRef.value.validateField('username').catch(() => undefined)
    return
  }
  const valid = await usernameFormRef.value.validate().catch(() => false)
  if (!valid) return

  loading.value = true
  try {
    await authApi.forgotPassword({ username: usernameForm.username })
    ElMessage.success('验证码已发送')
    step.value = 2
  } catch {
    // 错误提示由 Axios 响应拦截器统一处理，此处无需重复提示
  } finally {
    loading.value = false
  }
}

async function handleReset(): Promise<void> {
  if (!resetFormRef.value) return
  // 两次密码不一致时本地拦截，不发重置请求
  if (resetForm.confirmPassword !== resetForm.newPassword) {
    confirmError.value = '两次输入的密码不一致'
    void resetFormRef.value.validateField('confirmPassword').catch(() => undefined)
    return
  }
  confirmError.value = ''

  const valid = await resetFormRef.value.validate().catch(() => false)
  if (!valid) return

  loading.value = true
  try {
    const result = await authApi.resetPassword({
      username: usernameForm.username,
      code: resetForm.code,
      newPassword: resetForm.newPassword
    })
    userStore.setToken(result.token)
    userStore.setUserInfo(result.user)
    ElMessage.success('密码重置成功')
    // 忘记密码是公开入口，通常不带 redirect；与登录 / 注册后的默认页一致，回个人工作台
    await router.replace('/home')
  } catch {
    // 错误提示由 Axios 响应拦截器统一处理，此处无需重复提示
  } finally {
    loading.value = false
  }
}

function backToUsername(): void {
  step.value = 1
  resetForm.code = ''
  resetForm.newPassword = ''
  resetForm.confirmPassword = ''
  confirmError.value = ''
  resetFormRef.value?.clearValidate()
}
</script>

<template>
  <div class="gx auth">
    <GlassBackdrop variant="auth" />

    <router-link class="auth-back gx-btn gx-btn--glass gx-btn--sm" to="/login">
      <ArrowLeft :size="15" aria-hidden="true" />
      返回登录
    </router-link>

    <span class="gx-script auth-word" aria-hidden="true">
      {{ step === 1 ? 'reset,' : 'almost,' }}
    </span>

    <main class="auth-wrap">
      <div class="auth-card gx-panel gx-sheen">
        <h1 class="auth-brand"><BrandMark :size="44" /></h1>
        <header class="auth-head">
          <h2>{{ step === 1 ? '重置密码' : '设置新密码' }}</h2>
          <p>
            {{
              step === 1
                ? '输入用户名，验证码将发送到绑定邮箱'
                : '请输入邮箱收到的验证码并设置新密码（10 分钟内有效）'
            }}
          </p>
        </header>

        <el-form
          v-if="step === 1"
          ref="usernameFormRef"
          :model="usernameForm"
          :rules="usernameRules"
          label-position="top"
          @submit.prevent
        >
          <el-form-item label="用户名" prop="username">
            <el-input
              v-model="usernameForm.username"
              placeholder="请输入用户名"
              maxlength="50"
              clearable
              @keyup.enter="handleSendCode"
            />
          </el-form-item>

          <button
            type="button"
            class="gx-btn gx-btn--primary auth-submit"
            :disabled="loading"
            @click="handleSendCode"
          >
            <LoaderCircle v-if="loading" :size="18" class="auth-spin" aria-hidden="true" />
            <span>{{ loading ? '发送中…' : '发送验证码' }}</span>
          </button>
        </el-form>

        <el-form
          v-else
          ref="resetFormRef"
          :model="resetForm"
          :rules="resetRules"
          label-position="top"
          @submit.prevent
        >
          <el-form-item label="验证码" prop="code">
            <el-input
              v-model="resetForm.code"
              placeholder="邮箱收到的 6 位验证码"
              maxlength="6"
              clearable
            />
          </el-form-item>
          <el-form-item label="新密码" prop="newPassword">
            <el-input
              v-model="resetForm.newPassword"
              type="password"
              placeholder="请输入密码"
              show-password
            />
          </el-form-item>
          <el-form-item label="确认新密码" prop="confirmPassword" :error="confirmError">
            <el-input
              v-model="resetForm.confirmPassword"
              type="password"
              placeholder="请再次输入密码"
              show-password
              @input="confirmError = ''"
              @keyup.enter="handleReset"
            />
          </el-form-item>

          <button
            type="button"
            class="gx-btn gx-btn--primary auth-submit"
            :disabled="loading"
            @click="handleReset"
          >
            <LoaderCircle v-if="loading" :size="18" class="auth-spin" aria-hidden="true" />
            <span>{{ loading ? '重置中…' : '重置密码' }}</span>
          </button>
        </el-form>

        <div v-if="step === 2" class="auth-links">
          <el-link type="primary" :underline="false" @click="backToUsername">返回上一步</el-link>
        </div>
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
.auth-wrap {
  position: relative;
  z-index: 2;
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 76px 20px 28px;
}
.auth-card {
  width: min(452px, 100%);
  padding: 26px 34px 24px;
  border-radius: var(--gx-r-xl);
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
    transform: none;
    filter: blur(0);
  }
}
.auth-brand {
  display: flex;
  justify-content: center;
  margin: 0 0 20px;
  line-height: 1;
}
.auth-head {
  margin: 0 0 18px;
  text-align: center;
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
  font-size: 13.5px;
  color: var(--gx-ink-3);
}
/* Element Plus 表单在玻璃卡片里：与登录页同尺寸的圆角输入框 */
.auth-card :deep(.el-form-item__label) {
  height: 30px;
  font-size: 13px;
  font-weight: 600;
  color: var(--gx-ink-2);
}
.auth-card :deep(.el-input__wrapper) {
  height: 48px;
  padding: 0 14px;
  border-radius: 14px;
  background: rgb(255 255 255 / 62%);
  box-shadow: inset 0 0 0 1px rgb(95 106 142 / 20%);
}
.auth-card :deep(.el-input__wrapper.is-focus) {
  box-shadow:
    inset 0 0 0 1.5px var(--gx-cobalt),
    0 0 0 4px rgb(37 99 235 / 12%);
}
.auth-card :deep(.el-form-item.is-error .el-input__wrapper) {
  box-shadow: inset 0 0 0 1.5px rgb(225 29 72 / 70%);
}
.auth-card :deep(.el-form-item__error) {
  padding-top: 4px;
  font-size: 12px;
}
.auth-submit {
  width: 100%;
  height: 50px;
  margin-top: 4px;
  font-size: 15.5px;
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
.auth-links :deep(.el-link) {
  font-size: 13.5px;
  font-weight: 600;
}

@media (max-width: 1100px) {
  .auth-word {
    font-size: 34vw;
  }
  .auth-wrap {
    padding-top: 70px;
  }
}
@media (max-width: 480px) {
  .auth-card {
    padding: 22px 20px 20px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .auth-card {
    animation: none;
  }
}
</style>
