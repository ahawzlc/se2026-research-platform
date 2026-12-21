import { computed, getCurrentInstance, onScopeDispose, ref, watch, type Ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import type { Router } from 'vue-router'

/** 只保护尚未保存的输入；保存成功后的程序关闭无需再次确认。 */
export function useUnsavedForm(
  visible: Ref<boolean>,
  value: () => unknown,
  busy: () => boolean = () => false
) {
  const baseline = ref('')
  const dirty = computed(() => visible.value && JSON.stringify(value()) !== baseline.value)
  let confirmation: Promise<boolean> | undefined
  watch(
    visible,
    (open) => {
      if (open) baseline.value = JSON.stringify(value())
    },
    { flush: 'sync' }
  )

  async function mayClose(): Promise<boolean> {
    if (busy()) return false
    if (!dirty.value) return true
    // 连续点击关闭、取消或返回，共用一份确认，避免叠弹窗。
    confirmation ??= ElMessageBox.confirm('内容尚未保存，确定放弃本次修改吗？', '未保存的修改', {
      type: 'warning',
      confirmButtonText: '放弃修改',
      cancelButtonText: '继续编辑',
      closeOnClickModal: false,
      closeOnPressEscape: false
    })
      .then(
        () => true,
        () => false
      )
      .finally(() => {
        confirmation = undefined
      })
    return (await confirmation) && !busy()
  }

  async function close(): Promise<void> {
    if (await mayClose()) visible.value = false
  }
  async function beforeClose(done: () => void): Promise<void> {
    if (await mayClose()) done()
  }

  // 使用当前应用的 router，测试/独立挂载没有 router 时仍可保护弹窗。
  const router = getCurrentInstance()?.appContext.config.globalProperties.$router as
    Router | undefined
  const removeGuard = router?.beforeEach(async (to, from) => {
    if (!visible.value || to.fullPath === from.fullPath) return true
    // 深链定位完成后的参数清理仍在同一页面，不是离开表单。
    if (
      to.path === from.path &&
      ['projectId', 'teamId'].every((key) => to.query[key] === from.query[key]) &&
      to.hash === from.hash &&
      Object.keys({ ...to.query, ...from.query }).every(
        (key) =>
          to.query[key] === from.query[key] ||
          (['id', 'taskId', 'meetingId', 'comments'].includes(key) && !(key in to.query))
      )
    )
      return true
    // 打开编辑时页面会同步项目到 URL；未修改表单不应被这次内部导航关掉。
    if (!dirty.value && !busy()) return true
    if (!(await mayClose())) return false
    visible.value = false
    return true
  })
  function beforeUnload(event: BeforeUnloadEvent): void {
    if (!visible.value || (!dirty.value && !busy())) return
    event.preventDefault()
    event.returnValue = ''
  }
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', beforeUnload)
  onScopeDispose(() => {
    removeGuard?.()
    if (typeof window !== 'undefined') window.removeEventListener('beforeunload', beforeUnload)
  })
  return { dirty, close, beforeClose }
}
