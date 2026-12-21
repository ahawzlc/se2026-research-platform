import { computed, onMounted, ref } from 'vue'
import { authApi, type UserInfo } from '@/api'

// 外壳与三个 dashboard 共用的「我是谁」：整页只请求一次 GET /api/v1/auth/me
const me = ref<UserInfo | null>(null)
let requested = false

export function useMe() {
  onMounted(async () => {
    if (requested) return
    requested = true
    try {
      me.value = await authApi.fetchMe()
    } catch {
      // 提示与跳转由 Axios 拦截器统一处理
    }
  })
  return {
    me,
    name: computed(() => me.value?.nickname?.trim() || '同学')
  }
}
