<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { authApi } from '@/api'
import { useUserStore } from '@/store/user'
import PageHead from '@/shell/PageHead.vue'
import UserAvatar from '@/components/UserAvatar.vue'

/**
 * 账号与安全（线③ 卡 E-3 的个人主页配套页）。
 *
 * 卡 A-补2 的改密接口与前端校验规则原样复用（同一套后端口径），
 * 改密成功后后端会签发新令牌，这里就地替换本地登录态。
 */
const router = useRouter()
const userStore = useUserStore()

const formRef = ref<FormInstance>()
const loading = ref(false)
const form = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' })

/** 与后端 UpdatePasswordDto 同一条正则：8-32 位且同时包含字母和数字 */
const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d).{8,32}$/

const rules: FormRules = {
  oldPassword: [{ required: true, message: '请输入旧密码', trigger: 'blur' }],
  newPassword: [
    { required: true, message: '请输入新密码', trigger: 'blur' },
    {
      pattern: PASSWORD_PATTERN,
      message: '密码需为 8-32 位且同时包含字母和数字',
      trigger: 'blur'
    }
  ],
  confirmPassword: [
    { required: true, message: '请再次输入新密码', trigger: 'blur' },
    {
      validator: (_rule: unknown, value: string, callback: (error?: Error) => void) => {
        if (value !== form.newPassword) {
          callback(new Error('两次输入的密码不一致'))
        } else {
          callback()
        }
      },
      trigger: 'blur'
    }
  ]
}

async function handleSubmit(): Promise<void> {
  if (!formRef.value) return
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return
  loading.value = true
  try {
    const result = await authApi.changePassword({
      oldPassword: form.oldPassword,
      newPassword: form.newPassword
    })
    // 后端改密后签发新令牌，就地替换本地登录态（旧令牌自然过期）
    userStore.setToken(result.token)
    userStore.setUserInfo(result.user)
    ElMessage.success('密码已修改，登录态已刷新')
    await router.push('/profile')
  } catch {
    // 提示由拦截器统一处理（旧密码错误 → 401 由拦截器弹出）
  } finally {
    loading.value = false
  }
}

/** 账号信息展示行（昵称 / 邮箱 / 头像在个人主页编辑，这里只读） */
const info = computed(() => userStore.userInfo)
</script>

<template>
  <div class="pg settings-page">
    <PageHead />

    <section class="panel gx-panel">
      <!-- 账号信息：只读展示，编辑入口在个人主页 -->
      <header class="panel-head">
        <h2>账号信息</h2>
      </header>
      <div class="acc">
        <UserAvatar
          class="acc-avatar"
          :src="info?.avatar || ''"
          :nickname="info?.nickname || ''"
          :public-uid="info?.publicUid || ''"
          :size="48"
        />
        <div class="acc-body">
          <b>{{ info?.nickname || '—' }}</b>
          <span v-if="info?.username">@{{ info.username }}</span>
        </div>
      </div>
      <ul class="acc-rows">
        <li class="row">
          <span class="acc-label">用户名</span>
          <span class="acc-value">{{ info?.username || '—' }}</span>
        </li>
        <li class="row">
          <span class="acc-label">UID</span>
          <code class="acc-uid">{{ info?.publicUid || '未分配' }}</code>
        </li>
        <li class="row">
          <span class="acc-label">昵称</span>
          <span class="acc-value">{{ info?.nickname || '—' }}</span>
        </li>
        <li class="row">
          <span class="acc-label">邮箱</span>
          <span class="acc-value">{{ info?.email || '未填写' }}</span>
        </li>
      </ul>
      <p class="settings-tip">
        UID 与用户名创建后不可修改；昵称、头像、简介与可见范围可在
        <el-link type="primary" @click="router.push('/profile')">个人主页</el-link>
        修改。
      </p>

      <!-- 修改密码 -->
      <div class="pwd-split" aria-hidden="true"></div>
      <header class="panel-head">
        <h2>修改密码</h2>
      </header>
      <el-form ref="formRef" :model="form" :rules="rules" label-width="110px" @submit.prevent>
        <el-form-item label="旧密码" prop="oldPassword">
          <el-input v-model="form.oldPassword" type="password" show-password />
        </el-form-item>
        <el-form-item label="新密码" prop="newPassword">
          <el-input
            v-model="form.newPassword"
            type="password"
            show-password
            placeholder="8-32 位，须同时包含字母和数字"
          />
        </el-form-item>
        <el-form-item label="确认新密码" prop="confirmPassword">
          <el-input v-model="form.confirmPassword" type="password" show-password />
        </el-form-item>
      </el-form>

      <div class="settings-foot">
        <el-button type="primary" :loading="loading" @click="handleSubmit">保存</el-button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.settings-page {
  max-width: 680px;
}

/* ---- 账号信息 ---- */
.acc {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 10px;
}
.acc-avatar {
  box-shadow:
    0 0 0 3px rgb(255 255 255 / 70%),
    0 10px 22px -12px rgb(30 41 92 / 45%);
}
.acc-body {
  display: grid;
  min-width: 0;
  line-height: 1.35;
}
.acc-body b {
  font-size: 15px;
  font-weight: 700;
  color: var(--gx-ink);
}
.acc-body span {
  font-size: 12.5px;
  color: var(--gx-ink-3);
}
.acc-rows {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.acc-label {
  flex: none;
  width: 72px;
  font-size: 12.5px;
  color: var(--gx-ink-3);
}
.acc-value {
  font-size: 13.5px;
  color: var(--gx-ink-2);
}
.acc-uid {
  padding: 2px 10px;
  border-radius: 8px;
  background: rgb(37 99 235 / 8%);
  font-family: var(--gx-font-display);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: var(--gx-ink);
}
.settings-tip {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--gx-ink-3);
}

/* ---- 修改密码 ---- */
.pwd-split {
  margin: 14px 0;
  border-top: 1px solid rgb(95 106 142 / 16%);
}
.settings-foot {
  display: flex;
  justify-content: flex-end;
  margin-top: 6px;
  padding-top: 10px;
  border-top: 1px solid rgb(95 106 142 / 16%);
}
</style>
