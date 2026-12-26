<script setup lang="ts">
import { ref, watch } from 'vue'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import UserLink from '@/components/glass/UserLink.vue'

/**
 * 用户头像（线③ 卡 E-3）。
 *
 * 优先显示 user.avatar（走统一文件上传拿到的 URL）；
 * 没有上传头像时，用昵称首字生成品牌色系的默认头像——
 * 新注册用户默认就有头像，不会出现一片空白。
 *
 * ## 兜底策略
 *
 * 1. **加载失败兜底**（评审建议）：头像地址可能已失效（文件被删、URL 写错），
 *    直接渲染会显示破图。这里监听 `@error`，
 *    把 src 清空、退回首字头像——总比破图好。
 * 2. **不展示登录名**（评审意见 C2②）：后端在他人视角不返回 username，
 *    所以兜底只用昵称与 UID，不再有 username 这一路。
 */
const props = withDefaults(
  defineProps<{
    /** 头像 URL；为空则用首字生成默认头像 */
    src?: string
    /** 昵称，优先用于取首字 */
    nickname?: string
    /** UID，昵称为空时的兜底（后端他人视角不返回 username） */
    publicUid?: string
    /** 头像尺寸（像素） */
    size?: number
    /** 圆角：圆形头像传 true */
    round?: boolean
    /** 这是谁的 userId；传了头像就可点，进个人主页 */
    userId?: string | null
  }>(),
  {
    src: '',
    nickname: '',
    publicUid: '',
    size: 40,
    round: true,
    userId: null
  }
)

/** 当前实际使用的图片地址；加载失败时置空以退回首字头像 */
const imageSrc = ref(props.src)

// src 变化时重置（切换用户 / 重新保存头像后）
watch(
  () => props.src,
  (val) => {
    imageSrc.value = val
  }
)

/** 图片加载失败：退回首字头像，避免破图 */
function handleError(): void {
  imageSrc.value = ''
}
</script>

<template>
  <UserLink
    v-if="userId"
    :id="userId"
    :name="nickname || publicUid || '?'"
    class="user-avatar"
    :title="`${nickname || publicUid || '?'}的个人主页`"
  >
    <img
      v-if="imageSrc"
      class="user-avatar gx-avatar gx-avatar--img"
      :src="imageSrc"
      :alt="nickname"
      :style="{ '--gx-avatar-size': `${size}px`, borderRadius: round ? '50%' : '30%' }"
      @error="handleError"
    />
    <AvatarFace v-else :name="nickname || publicUid || '?'" :size="size" />
  </UserLink>
  <template v-else>
    <img
      v-if="imageSrc"
      class="user-avatar gx-avatar gx-avatar--img"
      :src="imageSrc"
      :alt="nickname"
      :style="{ '--gx-avatar-size': `${size}px`, borderRadius: round ? '50%' : '30%' }"
      @error="handleError"
    />
    <AvatarFace v-else class="user-avatar" :name="nickname || publicUid || '?'" :size="size" />
  </template>
</template>
