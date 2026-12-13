<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { authApi } from '@/api'
import { useUserStore } from '@/store/user'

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
    // 忘记密码是公开入口，通常不带 redirect；按卡面约定统一回概览页
    await router.replace('/overview')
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
  <div class="login-page">
    <div class="login-panel">
      <h1 class="login-title">校园科研项目协作与成果管理平台</h1>
      <p class="login-subtitle">
        {{
          step === 1
            ? '输入用户名，我们将向绑定邮箱发送验证码'
            : '请输入邮箱收到的验证码并设置新密码（10 分钟内有效）'
        }}
      </p>

      <el-form
        v-if="step === 1"
        ref="usernameFormRef"
        :model="usernameForm"
        :rules="usernameRules"
        label-position="top"
        size="large"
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

        <el-button type="primary" class="login-submit" :loading="loading" @click="handleSendCode">
          发送验证码
        </el-button>
      </el-form>

      <el-form
        v-else
        ref="resetFormRef"
        :model="resetForm"
        :rules="resetRules"
        label-position="top"
        size="large"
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

        <el-button type="primary" class="login-submit" :loading="loading" @click="handleReset">
          重置密码
        </el-button>
      </el-form>

      <div class="login-switch">
        <template v-if="step === 1">
          <span>想起密码了？</span>
          <el-link type="primary" :underline="false" @click="router.push('/login')">
            返回登录
          </el-link>
        </template>
        <el-link v-else type="primary" :underline="false" @click="backToUsername">
          返回上一步
        </el-link>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background:
    radial-gradient(ellipse at 15% 15%, rgb(37 99 235 / 11%), transparent 32%),
    radial-gradient(ellipse at 85% 85%, rgb(14 165 233 / 9%), transparent 30%), var(--app-bg);
}

.login-panel {
  width: min(420px, 100%);
  padding: 36px;
  background: var(--app-surface);
  border: 1px solid var(--app-border);
  border-radius: 18px;
  box-shadow: 0 20px 55px rgb(30 64 175 / 10%);
}

.login-title {
  margin: 0 0 8px;
  font-size: 21px;
  font-weight: 700;
  color: var(--app-text);
  line-height: 1.5;
}

.login-subtitle {
  margin: 0 0 24px;
  font-size: 13px;
  color: var(--app-text-muted);
}

.login-submit {
  width: 100%;
}

.login-switch {
  margin-top: 16px;
  font-size: 13px;
  color: var(--app-text-muted);
  text-align: center;
}

@media (max-width: 480px) {
  .login-panel {
    padding: 28px 22px;
  }
}
</style>
